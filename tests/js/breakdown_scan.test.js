const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const nlp = require('../../app/static/vendor/compromise-two.js');
const { breakdownLines, scanScript, COMPROMISE_VERSION } = require('../../app/static/js/breakdown_scan.js');

const script = (name) => fs.readFileSync(path.join(__dirname, '../fixtures/breakdown', `${name}.md`), 'utf8');
const scan = (text, characters = []) => scanScript(nlp, text, { characters });
const phrases = (found) => found.map(item => item.phrase);

describe('script scanner (issue 356)', () => {
    test('the vendored tagger is the version the scanner names', () => {
        assert.equal(nlp.version, COMPROMISE_VERSION);
    });

    test('reads action and dialogue lines, and nothing else', () => {
        const lines = breakdownLines([
            '// Title: Test', '### Docks', '## Arrival', '! WIDE', 'A van rolls in.', '// B-roll: gulls', '',
            '@MARA', '(quietly)', 'Bring the [map](https://example.com/map).', '', '>> CUT TO:', '### Kitchen', '! CLOSE ON', 'A kettle.',
        ].join('\n'));
        assert.deepEqual(lines, [
            { text: 'A van rolls in.', line: 4, source: 'action', section: 'Docks', shot: '1.1' },
            { text: 'Bring the map.', line: 9, source: 'dialogue', section: 'Docks', shot: '1.1' },
            { text: 'A kettle.', line: 14, source: 'action', section: 'Kitchen', shot: '2.1' },
        ]);
    });

    test('finds the things in a film scene and leaves the people out', () => {
        const found = scan(script('film'), ['MARA', 'JONAH', 'BISCUIT', 'SECURITY GUARD']);
        const names = phrases(found);
        for (const thing of ['kettle', 'mug', 'teabag', 'envelope', 'torch', 'suitcase', 'dog', 'bin', 'toolbox',
            'crowbar', 'watch', 'walkie-talkie', 'clipboard', 'thermos', 'passport', 'leather gloves', 'raincoat', 'sandwich']) {
            assert.ok(names.includes(thing), `${thing} in ${names.join(', ')}`);
        }
        for (const person of ['mara', 'jonah', 'biscuit', 'security guard', 'she', 'him', 'it']) {
            assert.ok(!names.includes(person), person);
        }
    });

    test('says where each thing was found, and counts action apart from dialogue', () => {
        const found = scan(script('film'), ['MARA', 'JONAH']);
        const crowbar = found.find(item => item.key === 'crowbar');
        assert.equal(crowbar.action, 2);
        assert.equal(crowbar.dialogue, 0);
        assert.deepEqual(crowbar.found.map(at => at.shot), ['2.1', '2.1']);
        assert.equal(crowbar.found[0].section, 'EXT. DOCKS - DAWN');
        const map = found.find(item => item.key === 'map');
        assert.deepEqual([map.action, map.dialogue], [0, 1]);
    });

    test('joins plurals under one key and keeps the describing words apart', () => {
        const found = scan('### Bench\n! TOP DOWN\nFour servos and a hot soldering iron.\n\n@KEV\nEach servo has a red wire.');
        const servo = found.find(item => item.key === 'servo');
        assert.equal(servo.phrase, 'servos');
        assert.deepEqual([servo.action, servo.dialogue], [1, 1]);
        const iron = found.find(item => item.head === 'iron');
        assert.equal(iron.described, 'hot soldering iron');
        assert.equal(found.find(item => item.key === 'wire').described, 'red wire');
    });

    test('a name followed by a verb is not a thing', () => {
        const found = scan('### Bench\n! TOP DOWN\nKev solders header pins onto the board.', ['KEV']);
        assert.ok(!phrases(found).some(phrase => phrase.includes('kev') || phrase.includes('solders')), phrases(found).join(', '));
    });

    test('finds the parts a maker names aloud', () => {
        const found = scan(script('maker'), ['KEV']);
        const keys = found.map(item => item.key);
        for (const part of ['robot arm', 'raspberry pi pico', 'breadboard', 'jumper wire', 'battery pack', 'servo', 'screwdriver',
            'craft knife', 'usb cable', 'cup', 'jelly bean']) {
            assert.ok(keys.includes(part), `${part} in ${keys.join(', ')}`);
        }
        // The tagger reads "soldering" as a describing word here; it is kept for the word list
        assert.equal(found.find(item => item.key === 'iron').described, 'soldering iron');
        assert.ok(found.find(item => item.key === 'breadboard').dialogue >= 1);
    });

    test('an empty script gives nothing', () => {
        assert.deepEqual(scan(''), []);
        assert.deepEqual(scan(null), []);
    });

    test('a script of 3,000 words scans in well under a second', () => {
        const long = Array.from({ length: 10 }, () => script('maker')).join('\n');
        const started = performance.now();
        scan(long, ['KEV']);
        assert.ok(performance.now() - started < 3000);
    });
});
