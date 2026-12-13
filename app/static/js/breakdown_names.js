// Finds the product, software and file names a script mentions (issue 358):
// "Raspberry Pi Pico", "SG90", "main.py", "GitHub". No dictionary has these,
// so they are found by how they are written: a capital in the middle of a
// sentence, letters mixed with digits, or a file ending.
//
// It reads the lines the script scanner picks (breakdown_scan.js gives
// [{ text, line, source, section, shot }]) and decides nothing about category.

const NAME_FILE = /^[\w-]+\.(?:py|js|ts|json|md|txt|csv|stl|ino|cpp|c|h|yaml|yml|toml|html|css|sh|uf2|gcode|3mf|fcpxml)$/i;
const NAME_MIXED = /^(?=.*[A-Za-z])(?=.*\d)[A-Za-z0-9-]+$/;          // SG90, ESP32, BME280, M3
const NAME_CAPITAL = /^[A-Z][A-Za-z0-9+#]*$/;                        // Raspberry, Pico, GitHub
const NAME_INNER_CAPITAL = /[a-z][A-Z]/;                              // GitHub, MicroPython
const NAME_SIZE = /^\d+[A-Z]$/;                                       // 3D
// Capitalised words that are not names
const NAME_NOT = new Set(('I Im Ive Ill Id OK Okay Yes No Mr Mrs Ms Dr '
    + 'Monday Tuesday Wednesday Thursday Friday Saturday Sunday '
    + 'January February March April May June July August September October November December '
    + 'INT EXT CUT V.O O.S').split(' '));

function nameWord(raw) {
    return raw.replace(/^[("'“‘\[]+/, '').replace(/[)"'”’\],.;:!?]+$/, '').replace(/['’]s$/, '');
}

function endsPhrase(raw) {
    return /[,.;:!?)]$/.test(raw);
}

// What kind of name-word this is, or null. `first` is true for a sentence's
// first word, whose capital says nothing.
function nameWordKind(word, first) {
    if (!word || NAME_NOT.has(word)) return null;
    if (NAME_FILE.test(word)) return 'file';
    if (NAME_SIZE.test(word)) return 'size';
    if (NAME_MIXED.test(word) && /[A-Z]/.test(word)) return 'name';
    if (!NAME_CAPITAL.test(word)) return null;
    if (NAME_INNER_CAPITAL.test(word)) return 'name';
    if (word.length > 1 && word === word.toUpperCase()) return 'acronym';
    return first ? 'opener' : 'name';
}

// The names in one line of script, in order: [{ name, kind }] with kind "file" or "name".
// `knownNames` are words seen as names elsewhere, lower case: they let a
// sentence's first word count ("Thonny opens." once "in Thonny" has been read).
function namesInLine(text, isCharacter = () => false, knownNames = new Set()) {
    const names = [];
    for (const sentence of String(text || '').split(/(?<=[.!?])\s+/)) {
        const raws = sentence.split(/\s+/).filter(Boolean);
        let run = [];
        const close = () => {
            // A first word's capital says nothing: it counts only when it is a name elsewhere
            if (run.length && run[0].kind === 'opener') {
                if (knownNames.has(run[0].word.toLowerCase())) run[0].kind = 'name';
                else run.shift();
            }
            // "the 3D printer" is a thing; "you can 3D print it" is not
            if (run.length && run[0].kind === 'size' && !run[0].named) run = [];
            // "USB" alone is an abbreviation; "Pico W" beside a name is part of it
            const solid = run.some(part => part.kind === 'name' || part.kind === 'file');
            const name = run.map(part => part.word).join(' ');
            if (solid && run.length && !isCharacter(name)) {
                names.push({ name, kind: run.length === 1 && run[0].kind === 'file' ? 'file' : 'name' });
            }
            run = [];
        };
        raws.forEach((raw, index) => {
            const word = nameWord(raw);
            let kind = nameWordKind(word, index === 0);
            // "3D printer": a size names a thing with the word after it
            const previous = run[run.length - 1];
            if (!kind && previous && previous.kind === 'size' && /^[a-z]+$/.test(word)) kind = 'name';
            const named = index > 0 && /^(?:a|an|the|my|your|our|this|that|his|her|their)$/i.test(nameWord(raws[index - 1]));
            if (kind && !isCharacter(word)) run.push({ word, kind, named });
            else close();
            if (endsPhrase(raw)) close();
        });
        close();
    }
    return names;
}

// "Pico" is the "Raspberry Pi Pico" already named: the longer name that ends or starts with it
function fullerName(name, all) {
    const lower = name.toLowerCase();
    return all.find(other => other.length > name.length
        && (other.toLowerCase().endsWith(' ' + lower) || other.toLowerCase().startsWith(lower + ' '))) || name;
}

// Every name the lines mention:
// [{ name, kind, action, dialogue, found: [{ line, section, shot, source }] }], in script order.
// `characters` are people's names to leave out. `known` are names to find even
// where a capital proves nothing, at the start of a sentence: "Thonny opens".
function findNames(lines, { characters = [], known = [] } = {}) {
    const people = new Set();
    for (const person of characters) {
        const lower = String(person || '').toLowerCase().trim();
        if (!lower) continue;
        people.add(lower);
        lower.split(/\s+/).forEach(word => people.add(word));
    }
    const isCharacter = (name) => people.has(name.toLowerCase());
    // First pass: the words written as names in the middle of a sentence
    const knownNames = new Set();
    for (const name of known) String(name).toLowerCase().split(/\s+/).filter(Boolean).forEach(word => knownNames.add(word));
    for (const line of lines || []) {
        for (const found of namesInLine(line.text, isCharacter)) {
            if (found.kind === 'name') found.name.split(' ').forEach(word => knownNames.add(word.toLowerCase()));
        }
    }
    const mentions = [];
    for (const line of lines || []) {
        for (const found of namesInLine(line.text, isCharacter, knownNames)) mentions.push({ ...found, line });
    }
    const longestFirst = [...new Set(mentions.map(m => m.name))].sort((a, b) => b.length - a.length);
    const names = new Map();
    for (const mention of mentions) {
        const name = fullerName(mention.name, longestFirst);
        const key = name.toLowerCase();
        if (!names.has(key)) names.set(key, { name, kind: mention.kind, action: 0, dialogue: 0, found: [] });
        const known = names.get(key);
        known[mention.line.source === 'dialogue' ? 'dialogue' : 'action'] += 1;
        known.found.push({ line: mention.line.line, section: mention.line.section, shot: mention.line.shot, source: mention.line.source });
    }
    return [...names.values()];
}

if (typeof module !== 'undefined') {
    module.exports = { namesInLine, findNames };
}
