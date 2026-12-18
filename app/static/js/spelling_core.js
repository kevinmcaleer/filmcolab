// Spelling rules shared by the spelling worker (spelling_worker.js) and the
// page (script_spelling.js), ported from Markdown Studio's spell checker so
// the two apps underline the same words: which words are worth checking, how
// a Hunspell answer is softened for real writing (names with 's, curly
// apostrophes, a capital at the start of a sentence), and how suggestions are
// ranked. No page code here; tests/js/spelling_core.test.js covers it.

// Words makers and video makers write that the Hunspell lists don't know.
// Mixed-case names (WiFi, iPhone, FilmColab) and acronyms (GPIO) aren't
// checked at all, so they don't need to be here.
const SPELLING_EXTRA_WORDS = [
    // From Markdown Studio: boards, parts, tools and shops
    'Wifi', 'wifi', 'Wi', 'Fi',
    'Pico', 'Picos', 'Arduinos', 'MicroPython', 'CircuitPython', 'microcontroller', 'microcontrollers',
    'devboard', 'devboards', 'Picozero', 'Neopixel', 'Neopixels', 'neopixel', 'neopixels',
    'Dupont', 'dupont', 'perfboard', 'stripboard', 'multimeter', 'multimeters', 'heatsink', 'heatsinks',
    'potentiometer', 'potentiometers', 'mosfet', 'mosfets', 'lipo', 'pinout', 'pinouts', 'gearmotor',
    'gearmotors', 'lidar', 'crimper', 'microSD',
    'hexapod', 'hexapods', 'cyberdeck', 'cyberdecks', 'desolder', 'desoldering', 'unsolder', 'subfolder',
    'subfolders', 'toolchain', 'bootloader',
    'Kevsrobots', 'Thonny', 'Tinkercad', 'Onshape', 'Wokwi', 'Prusa', 'Bambu', 'Cura', 'Github',
    'Pimoroni', 'Adafruit', 'SparkFun', 'Qwiic', 'Elegoo', 'Freenove', 'Waveshare', 'Seeed', 'Snakie',
    // Making videos
    'voiceover', 'voiceovers', 'timelapse', 'timelapses', 'teleprompter', 'teleprompters',
    'storyboard', 'storyboards', 'storyboarding', 'vlog', 'vlogs', 'vlogger', 'livestream', 'livestreams',
    'outro', 'outros', 'unboxing', 'screencast', 'screencasts', 'lav', 'lavs', 'gimbal', 'gimbals',
    'Youtuber', 'Youtubers', 'youtuber', 'youtubers', 'Patreon', 'Kickstarter',
];

const SPELLING_KEYBOARD = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];

// A word: letters, marks, digits and underscores, with apostrophes inside (don't, Kev's)
const SPELLING_TOKEN = /[\p{L}\p{M}\p{N}_]+(?:['’][\p{L}\p{M}]+)*/gu;

/** Curly apostrophes are how most people type, but the word lists use straight ones. */
function plainWord(word) {
    return word.replace(/[‘’ʼ]/g, "'");
}

/** Whether a word is checked at all. Acronyms, words with digits and mixed-case names (iPhone) aren't. */
function checkableWord(word) {
    if (word.length < 2 || /[\d_]/.test(word)) return false;
    if (word === word.toUpperCase()) return false;
    return !/\p{Lu}/u.test(word.slice(1));
}

/** A Hunspell speller from nspell with FilmColab's extra words in it. */
function createSpeller(nspell, aff, dic) {
    const speller = nspell(aff, dic);
    for (const word of SPELLING_EXTRA_WORDS) speller.add(word);
    return speller;
}

function isSpeltRight(speller, raw) {
    const word = plainWord(raw);
    if (speller.correct(word)) return true;
    // Possessives and plurals of names: Kev's, the Smiths'
    if (/'s$/i.test(word) && speller.correct(word.slice(0, -2))) return true;
    if (word.endsWith("'") && speller.correct(word.slice(0, -1))) return true;
    // A capital at the start of a sentence
    const lower = word.charAt(0).toLowerCase() + word.slice(1);
    return lower !== word && speller.correct(lower);
}

/** Damerau-Levenshtein distance (with adjacent swaps, so "teh" is 1 from "the"). */
function spellingDistance(a, b) {
    const rows = a.length + 1;
    const cols = b.length + 1;
    const d = Array.from({ length: rows }, (_, i) => Array.from({ length: cols }, (__, j) => (i === 0 ? j : j === 0 ? i : 0)));
    for (let i = 1; i < rows; i++) {
        for (let j = 1; j < cols; j++) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
            if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
        }
    }
    return d[a.length][b.length];
}

/** Next to each other on a QWERTY keyboard. */
function keysTouch(a, b) {
    const row = (c) => SPELLING_KEYBOARD.findIndex(keys => keys.includes(c));
    const [ra, rb] = [row(a), row(b)];
    if (ra < 0 || rb < 0 || Math.abs(ra - rb) > 1) return false;
    return Math.abs(SPELLING_KEYBOARD[ra].indexOf(a) - SPELLING_KEYBOARD[rb].indexOf(b)) <= 1;
}

/** How likely `a` is a slip for `b`: 0 for letters swapped, 1 for the key next door, 2 for neither. */
function slipOfTheFinger(a, b) {
    if (a.length !== b.length) return 2;
    if ([...a].sort().join('') === [...b].sort().join('')) return 0;
    const diff = [...a].flatMap((c, i) => (c === b[i] ? [] : [i]));
    return diff.length === 1 && keysTouch(a[diff[0]], b[diff[0]]) ? 1 : 2;
}

/** Up to `limit` suggestions, closest first, in the same case as the word. */
function spellingSuggestions(speller, raw, limit = 5) {
    const word = plainWord(raw);
    const lower = word.toLowerCase();
    const capital = word.charAt(0) !== word.charAt(0).toLowerCase();
    const seen = new Set();
    return speller.suggest(word)
        // An acronym is rarely what someone meant by a lower-case word
        .filter(s => capital || s !== s.toUpperCase() || s.length < 2)
        .map((s, i) => ({ s, i, d: spellingDistance(lower, s.toLowerCase()), near: slipOfTheFinger(lower, s.toLowerCase()) }))
        // Ties go to a likely slip of the finger (teh -> the), then Hunspell's order
        .sort((a, b) => a.d - b.d || a.near - b.near || a.i - b.i)
        .map(({ s }) => (capital && s.charAt(0) === s.charAt(0).toLowerCase() ? s.charAt(0).toUpperCase() + s.slice(1) : s))
        .filter(s => !seen.has(s) && seen.add(s))
        .slice(0, limit);
}

/** Keeps the replaced word's capitals: "Quick" -> "Fast", "QUICK" -> "FAST". */
function matchCase(original, replacement) {
    if (original.length > 1 && original === original.toUpperCase() && original !== original.toLowerCase()) return replacement.toUpperCase();
    if (original[0] && original[0] !== original[0].toLowerCase()) return replacement[0].toUpperCase() + replacement.slice(1);
    return replacement;
}

// Runs in a line that aren't prose: `code`, links' addresses and bare web addresses
const SPELLING_SKIP = /`[^`]*`|\]\([^)]*\)|\b(?:https?:\/\/|www\.)\S+/g;

/** Part of a path, an email, a handle or a file name: a/b, kev@x, @KEV, #tag, notes.md. */
function looksLikeCode(text, from, to) {
    const before = text.slice(Math.max(0, from - 2), from);
    const after = text.slice(to, to + 2);
    return /[@#/\\$]$|\w\.$/.test(before) || /^([/\\@]|\.\w)/.test(after);
}

/**
 * The words worth checking in a script, as { from, to, word } in script
 * offsets. The marks that start a line (###, !, ##, //) aren't words, so only
 * code, addresses, @cues and file names need leaving out.
 */
function scriptSpellingWords(text) {
    const out = [];
    let lineStart = 0;
    for (const line of String(text || '').split('\n')) {
        const skipped = [];
        for (const m of line.matchAll(SPELLING_SKIP)) skipped.push([m.index, m.index + m[0].length]);
        for (const m of line.matchAll(SPELLING_TOKEN)) {
            const [from, to] = [m.index, m.index + m[0].length];
            if (skipped.some(([a, b]) => from < b && to > a)) continue;
            if (!checkableWord(m[0]) || looksLikeCode(line, from, to)) continue;
            out.push({ from: lineStart + from, to: lineStart + to, word: m[0] });
        }
        lineStart += line.length + 1;
    }
    return out;
}

/** The word at a place in the text, as { from, to, word }, or null. */
function spellingWordAt(text, offset) {
    const source = String(text || '');
    const from = source.lastIndexOf('\n', Math.max(0, offset) - 1) + 1;
    const end = source.indexOf('\n', offset);
    const line = source.slice(from, end === -1 ? source.length : end);
    for (const m of line.matchAll(SPELLING_TOKEN)) {
        const start = from + m.index;
        const stop = start + m[0].length;
        if (start <= offset && offset <= stop) return { from: start, to: stop, word: m[0] };
    }
    return null;
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        SPELLING_EXTRA_WORDS, plainWord, checkableWord, createSpeller, isSpeltRight, spellingDistance,
        spellingSuggestions, matchCase, scriptSpellingWords, spellingWordAt,
    };
}
