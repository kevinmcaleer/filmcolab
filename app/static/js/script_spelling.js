// Spelling in the script, as in Markdown Studio: a red wavy line under each
// word the Hunspell word list doesn't know, and the right-click menu
// (script_menu.js) offers the closest spellings, Add to dictionary and
// Ignore. Hunspell runs in a worker (spelling_worker.js) with the word lists
// in app/static/vendor/dictionaries, so it works offline and typing never
// waits. The rules are in spelling_core.js.
//
// The editor asks scriptSpellingMarks() for the marks each time it draws.
// Words not yet known go to the worker, and the editor draws again when the
// answers come back. The characters' names, your own dictionary (kept on
// this device) and words you ignore (until you reload) are never marked.

const SPELLING_KEY = 'filmcolab.spelling';
const SPELLING_DICTIONARY_KEY = 'filmcolab.dictionary';
const SPELLING_SUGGEST_AHEAD = 20;

const spelling = {
    worker: null,
    failed: false,
    next: 1,
    pending: new Map(), // ask id -> resolve
    known: new Map(), // language -> Map(word -> true when spelt right)
    asking: new Set(), // words on their way to the worker
    suggested: new Map(), // language + word -> Promise of suggestions
    ready: new Map(), // language + word -> suggestions, once they came
    ignored: new Set(),
    typingAt: null, // the caret's place after typing, so a word isn't marked half typed
    redrawTimer: 0,
};

function spellingOn() {
    try {
        return localStorage.getItem(SPELLING_KEY) !== 'off';
    } catch {
        return true;
    }
}

// British spelling unless the browser says American
function spellingLanguage() {
    const asked = (typeof navigator !== 'undefined' && navigator.language) || '';
    return /^en-US$/i.test(asked) ? 'en-US' : 'en-GB';
}

function readDictionary() {
    try {
        const list = JSON.parse(localStorage.getItem(SPELLING_DICTIONARY_KEY) || '[]');
        return new Set(Array.isArray(list) ? list.filter(w => typeof w === 'string') : []);
    } catch {
        return new Set();
    }
}

let spellingDictionary = readDictionary();

// Another tab added a word
if (typeof window !== 'undefined') {
    window.addEventListener('storage', (event) => {
        if (event.key !== SPELLING_DICTIONARY_KEY && event.key !== SPELLING_KEY) return;
        spellingDictionary = readDictionary();
        redrawSpelling();
    });
}

function addToDictionary(word) {
    spellingDictionary.add(plainWord(word));
    try {
        localStorage.setItem(SPELLING_DICTIONARY_KEY, JSON.stringify([...spellingDictionary].sort()));
    } catch {
        // Private browsing: it lasts until the page closes
    }
    redrawSpelling();
}

function ignoreSpelling(word) {
    spelling.ignored.add(plainWord(word));
    redrawSpelling();
}

// The words of the characters' names, which a script says all the time
function characterNameWords() {
    const list = typeof characters !== 'undefined' && Array.isArray(characters) ? characters : [];
    const words = new Set();
    for (const c of list) for (const w of String(c.name || '').split(/[^\p{L}'’]+/u)) if (w) words.add(plainWord(w).toLowerCase());
    return words;
}

function wordAllowed(word, names) {
    const plain = plainWord(word);
    const bare = plain.replace(/'s?$/i, '');
    return spellingDictionary.has(plain) || spelling.ignored.has(plain) || names.has(bare.toLowerCase());
}

// ---- The worker ----

function spellingAsk(body) {
    if (spelling.failed || typeof Worker === 'undefined') return Promise.resolve({ error: 'unavailable' });
    if (!spelling.worker) {
        const own = document.querySelector('script[src*="/js/script_spelling.js"]');
        const version = own ? new URL(own.src).searchParams.get('v') || '' : '';
        try {
            spelling.worker = new Worker(`/static/js/spelling_worker.js?v=${encodeURIComponent(version)}`);
        } catch (error) {
            spelling.failed = true;
            return Promise.resolve({ error: 'unavailable' });
        }
        spelling.worker.onmessage = (event) => {
            const resolve = spelling.pending.get(event.data.id);
            spelling.pending.delete(event.data.id);
            if (resolve) resolve(event.data);
        };
        spelling.worker.onerror = () => {
            spelling.failed = true;
            for (const resolve of spelling.pending.values()) resolve({ error: 'unavailable' });
            spelling.pending.clear();
        };
    }
    const id = spelling.next++;
    return new Promise((resolve) => {
        spelling.pending.set(id, resolve);
        spelling.worker.postMessage({ ...body, id, language: spellingLanguage() });
    });
}

function knownWords(language = spellingLanguage()) {
    if (!spelling.known.has(language)) spelling.known.set(language, new Map());
    return spelling.known.get(language);
}

async function checkWords(words) {
    const language = spellingLanguage();
    const known = knownWords(language);
    const fresh = [...new Set(words)].filter(w => !known.has(w) && !spelling.asking.has(w));
    if (!fresh.length) return;
    fresh.forEach(w => spelling.asking.add(w));
    const answer = await spellingAsk({ type: 'check', words: fresh });
    fresh.forEach(w => spelling.asking.delete(w));
    // If the word list can't load, nothing is marked rather than everything
    const wrong = new Set(answer.error ? [] : answer.wrong);
    for (const w of fresh) known.set(w, !wrong.has(w));
    if (wrong.size) {
        redrawSpelling();
        // Ready for the right-click menu
        [...wrong].slice(0, SPELLING_SUGGEST_AHEAD).forEach(w => spellingSuggestionsFor(w));
    }
}

/** The closest spellings of a word, from the worker; the same word is asked once. */
function spellingSuggestionsFor(word) {
    const key = `${spellingLanguage()}\u0000${word}`;
    let found = spelling.suggested.get(key);
    if (!found) {
        found = spellingAsk({ type: 'suggest', word }).then((answer) => {
            const list = answer.suggestions || [];
            spelling.ready.set(key, list);
            return list;
        });
        spelling.suggested.set(key, found);
    }
    return found;
}

/** The suggestions if they have come already, else null. */
function spellingSuggestionsNow(word) {
    return spelling.ready.get(`${spellingLanguage()}\u0000${word}`) || null;
}

// ---- Marks ----

function spellingEditor() {
    return document.getElementById('markdown-editor');
}

function spellingEditable(editor) {
    if (!editor || editor.readOnly) return false;
    return !(typeof storyboard !== 'undefined' && storyboard && typeof isViewOnlyProject === 'function' && isViewOnlyProject(storyboard));
}

/** The misspelt words in the script, as marks for the highlight layer: { from, to, spelling: true, word }. */
function scriptSpellingMarks(text) {
    const editor = spellingEditor();
    if (!spellingOn() || !spellingEditable(editor)) return [];
    const found = scriptSpellingWords(text);
    const known = knownWords();
    const unknown = found.filter(w => !known.has(w.word)).map(w => w.word);
    if (unknown.length) checkWords(unknown);
    const names = characterNameWords();
    const typing = spelling.typingAt !== null && document.activeElement === editor && editor.selectionStart === spelling.typingAt
        ? spelling.typingAt : null;
    return found
        .filter(w => known.get(w.word) === false && !wordAllowed(w.word, names) && w.to !== typing)
        .map(w => ({ from: w.from, to: w.to, spelling: true, word: w.word }));
}

/** The misspelt word at a place in the script, or null. */
function scriptSpellingAt(text, offset) {
    return scriptSpellingMarks(text).find(m => m.from <= offset && offset <= m.to) || null;
}

function redrawSpelling() {
    clearTimeout(spelling.redrawTimer);
    spelling.redrawTimer = setTimeout(() => {
        if (typeof redrawScriptHighlight === 'function') redrawScriptHighlight();
    }, 0);
}

// Puts a spelling in the word's place, as one undoable edit
function useSpelling(mark, replacement) {
    const editor = spellingEditor();
    if (!editor || editor.value.slice(mark.from, mark.to) !== mark.word) return;
    editor.focus({ preventScroll: true });
    if (!insertEditorText(editor, mark.from, mark.to, replacement)) editor.dispatchEvent(new Event('input', { bubbles: true }));
}

// The project menu's "Check spelling", kept on this device
function showSpellingSwitch() {
    const item = document.getElementById('spelling-item');
    if (!item) return;
    item.setAttribute('aria-pressed', String(spellingOn()));
    const tick = item.querySelector('.new-editor-tick');
    if (tick) tick.hidden = !spellingOn();
}

function toggleSpelling() {
    try {
        localStorage.setItem(SPELLING_KEY, spellingOn() ? 'off' : 'on');
    } catch {
        return;
    }
    showSpellingSwitch();
    redrawSpelling();
}

// A word isn't marked while it's being typed: the caret sits at its end
// after typing, and the word is checked once the caret moves on
function initScriptSpelling() {
    showSpellingSwitch();
    const editor = spellingEditor();
    if (!editor) return;
    // Capture, so it is noted before the editor draws for the same keystroke
    editor.addEventListener('input', () => {
        spelling.typingAt = editor.selectionStart;
    }, true);
    const moved = () => {
        if (spelling.typingAt === null) return;
        if (document.activeElement === editor && editor.selectionStart === spelling.typingAt) return;
        spelling.typingAt = null;
        redrawSpelling();
    };
    // Browsers fire it on the text box, or on the document, or both
    editor.addEventListener('selectionchange', moved);
    document.addEventListener('selectionchange', moved);
    editor.addEventListener('blur', () => {
        if (spelling.typingAt === null) return;
        spelling.typingAt = null;
        redrawSpelling();
    });
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { spellingLanguage, wordAllowed, scriptSpellingMarks };
}
