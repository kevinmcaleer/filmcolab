// Which nouns name a physical thing, and what kind (issue 357).
// The list is app/static/data/things.txt, built from WordNet by
// scripts/build_things.py: one word or phrase a line, its category letter first.

const THING_CATEGORIES = {
    p: 'props',
    w: 'wardrobe',
    v: 'vehicles',
    a: 'animals',
    s: 'set',
};
const THINGS_URL = '/static/data/things.txt';
const THING_PHRASE_WORDS = 3; // the longest phrase looked up: "raspberry pi pico"

// "pcrowbar\nwraincoat" -> Map { crowbar => 'props', raincoat => 'wardrobe' }
function parseThings(text) {
    const things = new Map();
    for (const line of String(text || '').split('\n')) {
        const category = THING_CATEGORIES[line[0]];
        if (category && line.length > 1) things.set(line.slice(1), category);
    }
    return things;
}

let thingsLoading = null;

// The word list, fetched once however many times it is asked for
function loadThings(url = THINGS_URL) {
    if (!thingsLoading) {
        thingsLoading = fetch(url)
            .then(response => {
                if (!response.ok) throw new Error('The word list did not load');
                return response.text();
            })
            .then(parseThings)
            .catch(error => {
                thingsLoading = null; // let the next ask try again
                throw error;
            });
    }
    return thingsLoading;
}

// Ways a plural might be written in the list: "batteries" -> battery, "boxes" -> box
function singularForms(word) {
    const forms = [word];
    if (word.endsWith('ies') && word.length > 4) forms.push(word.slice(0, -3) + 'y');
    if (word.endsWith('ves') && word.length > 4) forms.push(word.slice(0, -3) + 'f', word.slice(0, -3) + 'fe');
    if (/(?:s|x|z|ch|sh)es$/.test(word)) forms.push(word.slice(0, -2));
    if (word.endsWith('s') && !word.endsWith('ss')) forms.push(word.slice(0, -1));
    return forms;
}

function tidyPhrase(phrase) {
    return String(phrase || '').toLowerCase().replace(/[^a-z0-9' -]+/g, ' ').replace(/\s+/g, ' ').trim();
}

// The category of what a phrase names, or null when it is not a thing.
// The whole phrase is tried first, then its last words: "leather gloves" is
// found as "gloves", "soldering iron" as itself, never as "iron" the metal.
function thingCategory(things, phrase) {
    const words = tidyPhrase(phrase).split(' ').filter(Boolean);
    for (let take = Math.min(words.length, THING_PHRASE_WORDS); take >= 1; take--) {
        const tail = words.slice(-take);
        for (const last of singularForms(tail[tail.length - 1])) {
            const candidate = [...tail.slice(0, -1), last].join(' ');
            if (things.has(candidate)) return { category: things.get(candidate), match: candidate };
        }
    }
    return null;
}

if (typeof module !== 'undefined') {
    module.exports = { THING_CATEGORIES, parseThings, loadThings, singularForms, thingCategory };
}
