// Hunspell, off the main thread: loading a word list takes a moment and
// suggestions are slow to work out. The page (script_spelling.js) sends
// { id, type: 'check', words, language } or { id, type: 'suggest', word, language }
// and gets { id, wrong } or { id, suggestions } back, or { id, error }.
// The word lists are static files, so the service worker keeps them once seen.
const SPELLING_VERSION = new URL(self.location.href).searchParams.get('v') || '';
const SPELLING_LANGUAGES = ['en-GB', 'en-US'];

importScripts(`/static/vendor/nspell.js?v=${SPELLING_VERSION}`, `/static/js/spelling_core.js?v=${SPELLING_VERSION}`);

const spellers = new Map();

function dictionaryFile(language, kind) {
    return fetch(`/static/vendor/dictionaries/${language}.${kind}?v=${SPELLING_VERSION}`)
        .then(r => (r.ok ? r.text() : Promise.reject(new Error(`${language}.${kind}: ${r.status}`))));
}

function spellerFor(language) {
    const name = SPELLING_LANGUAGES.includes(language) ? language : 'en-GB';
    let found = spellers.get(name);
    if (!found) {
        found = Promise.all([dictionaryFile(name, 'aff'), dictionaryFile(name, 'dic')])
            .then(([aff, dic]) => createSpeller(self.nspell, aff, dic));
        // Let the next ask try again
        found.catch(() => spellers.delete(name));
        spellers.set(name, found);
    }
    return found;
}

self.onmessage = async (event) => {
    const ask = event.data;
    let answer;
    try {
        const speller = await spellerFor(ask.language);
        answer = ask.type === 'check'
            ? { id: ask.id, wrong: ask.words.filter(word => !isSpeltRight(speller, word)) }
            : { id: ask.id, suggestions: spellingSuggestions(speller, ask.word) };
    } catch (error) {
        answer = { id: ask.id, error: String((error && error.message) || error) };
    }
    self.postMessage(answer);
};
