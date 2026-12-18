// Spelling rules ported from Markdown Studio (spelling_core.js), with the real
// Hunspell word lists the app ships
const { test, describe, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const core = require('../../app/static/js/spelling_core.js');

const vendor = path.join(__dirname, '..', '..', 'app', 'static', 'vendor');

function loadNspell() {
    const sandbox = { self: {} };
    vm.runInNewContext(fs.readFileSync(path.join(vendor, 'nspell.js'), 'utf8'), sandbox);
    return sandbox.self.nspell;
}

function speller(language) {
    const read = (kind) => fs.readFileSync(path.join(vendor, 'dictionaries', `${language}.${kind}`), 'utf8');
    return core.createSpeller(loadNspell(), read('aff'), read('dic'));
}

describe('which words are checked', () => {
    test('acronyms, words with digits and mixed-case names are left alone', () => {
        assert.equal(core.checkableWord('GPIO'), false);
        assert.equal(core.checkableWord('SG90'), false);
        assert.equal(core.checkableWord('iPhone'), false);
        assert.equal(core.checkableWord('FilmColab'), false);
        assert.equal(core.checkableWord('a'), false);
        assert.equal(core.checkableWord('Robot'), true);
    });

    test('a script gives its prose words, not cues, code, addresses or file names', () => {
        const script = '### Hook\n\n! TALKING HEAD\n\n@KEV\nTeh robot uses `servo_kit` and main.py, see https://kevsrobots.com.\n// Beat: Hook';
        const words = core.scriptSpellingWords(script).map(w => w.word);
        assert.deepEqual(words, ['Hook', 'Teh', 'robot', 'uses', 'and', 'see', 'Beat', 'Hook']);
    });

    test('words keep their place in the script', () => {
        const script = '## One\nTeh end';
        const teh = core.scriptSpellingWords(script).find(w => w.word === 'Teh');
        assert.equal(script.slice(teh.from, teh.to), 'Teh');
    });

    test("apostrophes stay inside a word: don't, Kev’s", () => {
        assert.deepEqual(core.scriptSpellingWords("don't Kev’s").map(w => w.word), ["don't", 'Kev’s']);
    });

    test('the word at a place', () => {
        assert.deepEqual(core.spellingWordAt('one teh two', 5), { from: 4, to: 7, word: 'teh' });
        assert.equal(core.spellingWordAt('one  two', 4), null);
    });
});

describe('Hunspell answers', () => {
    let gb;
    before(() => {
        gb = speller('en-GB');
    });

    test('real words pass, slips do not', () => {
        assert.equal(core.isSpeltRight(gb, 'colour'), true);
        assert.equal(core.isSpeltRight(gb, 'robot'), true);
        assert.equal(core.isSpeltRight(gb, 'teh'), false);
    });

    test('a capital at the start of a sentence, curly apostrophes and possessives', () => {
        assert.equal(core.isSpeltRight(gb, 'Robot'), true);
        assert.equal(core.isSpeltRight(gb, 'doesn’t'), true);
        assert.equal(core.isSpeltRight(gb, "robot's"), true);
    });

    test("makers' and video words are known", () => {
        for (const word of ['MicroPython', 'neopixels', 'voiceover', 'timelapse', 'teleprompter', 'outro']) {
            assert.equal(core.isSpeltRight(gb, word), true, word);
        }
    });

    test('suggestions put the slip of the finger first and keep the capital', () => {
        assert.equal(core.spellingSuggestions(gb, 'teh')[0], 'the');
        assert.equal(core.spellingSuggestions(gb, 'Recieve')[0], 'Receive');
        assert.ok(core.spellingSuggestions(gb, 'teh').length <= 5);
    });

    test('British and American lists differ', () => {
        const us = speller('en-US');
        assert.equal(core.isSpeltRight(us, 'color'), true);
        assert.equal(core.isSpeltRight(gb, 'color'), false);
    });
});

describe('helpers', () => {
    test('matchCase keeps the capitals of the word it replaces', () => {
        assert.equal(core.matchCase('Quick', 'fast'), 'Fast');
        assert.equal(core.matchCase('QUICK', 'fast'), 'FAST');
        assert.equal(core.matchCase('quick', 'fast'), 'fast');
    });

    test('distance counts a swap as one', () => {
        assert.equal(core.spellingDistance('teh', 'the'), 1);
        assert.equal(core.spellingDistance('kitten', 'sitting'), 3);
    });
});
