// Finds the things a script names (issue 356): the nouns in its action lines,
// shot lines and dialogue, each with where it was found. It decides nothing
// about what is a prop; the word list (issue 357) and the panel (359) do that.
//
// The tagger is compromise (app/static/vendor), loaded only when a scan is
// asked for and run in a worker (breakdown_worker.js) so typing never waits.

const COMPROMISE_URL = '/static/vendor/compromise-two.js';
const COMPROMISE_VERSION = '14.21.0';
const BREAKDOWN_WORKER_URL = '/static/js/breakdown_worker.js';

// Nouns that are never a thing to bring
const BREAKDOWN_STOP_WORDS = new Set(('thing things stuff way ways lot lots bit bits kind kinds sort sorts part parts '
    + 'time times day days today tonight tomorrow yesterday week weeks month months year years moment moments '
    + 'second seconds minute minutes hour hours one ones back front side top bottom end rest middle '
    + 'something everything anything nothing someone everyone anyone nobody people person '
    + 'idea ideas job jobs cost costs reason reasons problem problems question questions answer answers '
    + 'video videos channel description comment comments link links').split(' '));

// The lines of a script worth scanning, each with where it sits.
// `source` is "action" (action and the lines under a shot marker) or "dialogue".
function breakdownLines(markdown) {
    const lines = [];
    let section = '';
    let sectionNumber = 0;
    let shotNumber = 0;
    let speaking = false;
    String(markdown || '').replace(/\r\n/g, '\n').split('\n').forEach((raw, index) => {
        const line = raw.trim();
        if (!line) { speaking = false; return; }
        if (line.startsWith('###')) {
            section = line.replace(/^###\s*/, '').trim();
            sectionNumber += 1;
            shotNumber = 0;
            speaking = false;
            return;
        }
        if (line.startsWith('!') && line.length > 1) { shotNumber += 1; speaking = false; return; }
        if (line.startsWith('@')) { speaking = true; return; }
        if (line.startsWith('//') || line.startsWith('#') || line.startsWith('>>') || line === '---') return;
        if (/^\(.*\)$/.test(line)) return;
        lines.push({
            text: line.replace(/\[([^\]\n]+)\]\((?:https?:\/\/)[^)\s]+\)/g, '$1'),
            line: index,
            source: speaking ? 'dialogue' : 'action',
            section,
            shot: shotNumber ? `${Math.max(sectionNumber, 1)}.${shotNumber}` : '',
        });
    });
    return lines;
}

function hasTag(term, tag) {
    return term.tags.includes(tag);
}

function isThingWord(term) {
    return hasTag(term, 'Noun') && !['Pronoun', 'Possessive', 'Gerund', 'Verb'].some(tag => hasTag(term, tag)) && /[a-z0-9]/i.test(term.text);
}

// Runs of nouns in one sentence, as lists of terms. A run ends at punctuation
// and at any word that is not a noun; "walkie-talkie" stays one word.
function nounRuns(terms) {
    const runs = [];
    let run = [];
    const close = () => { if (run.length) runs.push(run); run = []; };
    for (const term of terms) {
        if (isThingWord(term)) run.push(term);
        else close();
        if (/[,.;:!?()"]/.test(term.post || '') && !/^-/.test(term.post || '')) close();
    }
    close();
    return runs;
}

// The describing words just before a run: "soldering" for "iron", so the word
// list can know "soldering iron" where "iron" alone is a metal
function leadingAdjectives(terms, firstTerm) {
    const at = terms.indexOf(firstTerm);
    const words = [];
    for (let i = at - 1; i >= 0 && hasTag(terms[i], 'Adjective') && !/[,.;:!?]/.test(terms[i].post || ''); i--) {
        words.unshift(terms[i]);
    }
    return words;
}

function wordOf(term) {
    return term.text.replace(/[^A-Za-z0-9'.+#-]/g, '');
}

// Words as one phrase; a hyphen in the script stays a hyphen ("walkie-talkie")
function joinWords(terms, words = terms.map(wordOf)) {
    return words.reduce((phrase, word, i) => phrase + word + (i === words.length - 1 ? '' : (terms[i].post || '').startsWith('-') ? '-' : ' '), '');
}

// One noun run as a candidate, or null when it names a character or nothing
function candidateFrom(run, terms, characters) {
    let words = run;
    // "Kev solders header pins": a name, then a verb the tagger read as a plural noun
    if (characters.has(wordOf(words[0]).toLowerCase())) {
        words = words.slice(hasTag(words[1] || { tags: [] }, 'Plural') ? 2 : 1);
    }
    if (!words.length) return null;
    const written = words.map(wordOf);
    const phrase = joinWords(words).toLowerCase();
    if (!phrase || characters.has(phrase)) return null;
    // A name in capitals is someone being introduced, not a thing
    if (written.length > 1 && written.every(word => word === word.toUpperCase() && /[A-Z]{2}/.test(word))) return null;
    const last = words[words.length - 1];
    const head = (hasTag(last, 'Plural') && last.root ? last.root : wordOf(last)).toLowerCase();
    if (BREAKDOWN_STOP_WORDS.has(head) || BREAKDOWN_STOP_WORDS.has(wordOf(last).toLowerCase()) || head.length < 2) return null;
    const described = joinWords([...leadingAdjectives(terms, words[0]), ...words]).toLowerCase();
    const key = joinWords(words, [...written.slice(0, -1), head]).toLowerCase();
    return { key, phrase, described, head };
}

// Every thing a script names: [{ key, phrase, described, head, action, dialogue, found: [{line, section, shot, source}] }]
// `key` joins plurals ("servo" for "servos"); `phrase` is as first written.
// `characters` are names to leave out. `nlp` is compromise.
function scanScript(nlp, markdown, { characters = [] } = {}) {
    const names = new Set();
    for (const name of characters) {
        const lower = String(name || '').toLowerCase().trim();
        if (!lower) continue;
        names.add(lower);
        lower.split(/\s+/).forEach(word => names.add(word));
    }
    const candidates = new Map();
    for (const line of breakdownLines(markdown)) {
        const doc = nlp(line.text);
        doc.compute('root');
        for (const sentence of doc.json()) {
            for (const run of nounRuns(sentence.terms)) {
                const candidate = candidateFrom(run, sentence.terms, names);
                if (!candidate) continue;
                if (!candidates.has(candidate.key)) candidates.set(candidate.key, { ...candidate, action: 0, dialogue: 0, found: [] });
                const known = candidates.get(candidate.key);
                known[line.source] += 1;
                known.found.push({ line: line.line, section: line.section, shot: line.shot, source: line.source });
            }
        }
    }
    return [...candidates.values()];
}

let breakdownWorker = null;
let breakdownAsk = 0;

// Scan in the background. Resolves with scanScript's list; a newer scan
// started before this one finishes makes this one resolve with null.
function scanScriptInBackground(markdown, { characters = [], version = '' } = {}) {
    if (!breakdownWorker) breakdownWorker = new Worker(`${BREAKDOWN_WORKER_URL}?v=${encodeURIComponent(version)}`);
    const ask = ++breakdownAsk;
    return new Promise((resolve, reject) => {
        const worker = breakdownWorker;
        const done = (event) => {
            if (event.data.ask !== ask) return;
            worker.removeEventListener('message', done);
            if (event.data.error) reject(new Error(event.data.error));
            else resolve(ask === breakdownAsk ? event.data.candidates : null);
        };
        worker.addEventListener('message', done);
        worker.addEventListener('error', () => reject(new Error('The script scanner did not load')), { once: true });
        worker.postMessage({ ask, markdown, characters });
    });
}

if (typeof module !== 'undefined') {
    module.exports = { COMPROMISE_URL, COMPROMISE_VERSION, breakdownLines, nounRuns, scanScript, scanScriptInBackground };
}
