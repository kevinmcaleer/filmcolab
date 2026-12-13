const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const nlp = require('../../app/static/vendor/compromise-two.js');
const { breakdownLines, scanScript } = require('../../app/static/js/breakdown_scan.js');
const { findNames } = require('../../app/static/js/breakdown_names.js');
const { parseThings } = require('../../app/static/js/breakdown_words.js');
const {
    BREAKDOWN_KNOWN_NAMES, scriptShots, scriptCues, addCueLines, removeCueLines, classifyCandidate, buildBreakdown, breakdownWhere, cueForGroup,
} = require('../../app/static/js/breakdown.js');

const things = parseThings(fs.readFileSync(path.join(__dirname, '../../app/static/data/things.txt'), 'utf8'));
const fixture = (name) => fs.readFileSync(path.join(__dirname, '../fixtures/breakdown', `${name}.md`), 'utf8');

function breakdownOf(markdown, style, { characters = [], choices = {}, screenShots = [] } = {}) {
    const candidates = scanScript(nlp, markdown, { characters });
    const names = findNames(breakdownLines(markdown), { characters, known: BREAKDOWN_KNOWN_NAMES });
    return buildBreakdown({ candidates, names, things, style, markdown, screenShots, choices });
}
const group = (breakdown, id) => (breakdown.groups.find(g => g.id === id) || { items: [] }).items;
const namesIn = (breakdown, id) => group(breakdown, id).map(item => item.name);
const item = (breakdown, name) => breakdown.groups.flatMap(g => g.items).find(i => i.name === name);

const SCRIPT = [
    '### Parts', '! TOP DOWN', 'A Raspberry Pi Pico and two SG90 servos on the bench.', '',
    '@KEV', 'You need a breadboard.', '',
    '### Build', '! CLOSE UP', 'Kev pushes the servo into the breadboard.', '',
    '! SCREEN RECORDING', 'Thonny opens main.py.', '',
].join('\n');

describe('script shots and cue lines (issue 359)', () => {
    test('shots are numbered by section as the scanner numbers them', () => {
        assert.deepEqual(scriptShots(SCRIPT).map(s => [s.label, s.direction, s.section]), [
            ['1.1', 'TOP DOWN', 'Parts'], ['2.1', 'CLOSE UP', 'Build'], ['2.2', 'SCREEN RECORDING', 'Build'],
        ]);
    });

    test('reads part and prop lines with the shot they sit in', () => {
        const text = '### A\n! WIDE\n// Part: Pico - https://example.com/pico\n// Props: tape, servo x4\n! CLOSE\n// prop: 2 x mug';
        assert.deepEqual(scriptCues(text).map(c => [c.name, c.cue, c.shot]), [
            ['Pico', 'part', '1.1'], ['tape', 'prop', '1.1'], ['servo', 'prop', '1.1'], ['mug', 'prop', '1.2'],
        ]);
    });

    test('adds one line after the words of each shot named, and none where there is one', () => {
        const once = addCueLines(SCRIPT, 'Breadboard', 'part', ['1.1', '2.1']);
        assert.deepEqual(once.added, ['1.1', '2.1']);
        const lines = once.markdown.split('\n');
        assert.equal(lines[lines.indexOf('You need a breadboard.') + 1], '// Part: Breadboard');
        assert.equal(lines[lines.indexOf('Kev pushes the servo into the breadboard.') + 1], '// Part: Breadboard');
        const twice = addCueLines(once.markdown, 'breadboard', 'part', ['1.1', '2.1', '2.2']);
        assert.deepEqual(twice.added, ['2.2']);
    });

    test('takes a name out, leaving the others on a shared line', () => {
        const text = '! WIDE\n// Part: Pico\n// Props: tape, servo x4\nWords.';
        assert.equal(removeCueLines(text, 'pico').markdown, '! WIDE\n// Props: tape, servo x4\nWords.');
        assert.equal(removeCueLines(text, 'Servo').markdown, '! WIDE\n// Part: Pico\n// Props: tape\nWords.');
        assert.equal(removeCueLines(text, 'mug').removed, 0);
    });

    test('each group is written as a line of its own kind', () => {
        assert.deepEqual(['parts', 'software', 'tools', 'props', 'wardrobe', 'vehicles'].map(cueForGroup), ['part', 'software', 'tool', 'prop', 'wardrobe', 'vehicle']);
    });
});

describe('breakdown of a script (issue 359)', () => {
    test('a run the tagger joined to a verb falls back to the thing in it', () => {
        const sorted = classifyCandidate({ phrase: 'van rolls past', described: 'white van rolls past' }, things);
        assert.deepEqual([sorted.category, sorted.name], ['vehicles', 'van']);
        assert.equal(classifyCandidate({ phrase: 'idea', described: 'good idea' }, things), null);
    });

    test('a YouTube script is sorted into parts, tools and software', () => {
        const breakdown = breakdownOf(SCRIPT, 'youtube', { characters: ['Kev'], screenShots: ['2.2'] });
        assert.deepEqual(namesIn(breakdown, 'parts').sort(), ['Breadboard', 'Raspberry Pi Pico', 'SG90 servos']);
        assert.deepEqual(namesIn(breakdown, 'software'), ['Thonny', 'main.py']);
        assert.equal(breakdown.total, 5);
    });

    test('a thing named again by its last word is one thing, in every shot that names it', () => {
        const breakdown = breakdownOf(SCRIPT, 'youtube', { characters: ['Kev'] });
        assert.deepEqual(item(breakdown, 'SG90 servos').shots, ['1.1', '2.1']);
        assert.equal(breakdownWhere(item(breakdown, 'Breadboard')), 'Shots 1.1, 2.1 · said aloud');
    });

    test('the maker script finds its parts and tools', () => {
        const breakdown = breakdownOf(fixture('maker'), 'youtube', { characters: ['Kev'] });
        for (const name of ['Raspberry Pi Pico', 'SG90 servos', 'Breadboard', 'Jumper wires', 'USB cable', 'Battery pack']) {
            assert.ok(namesIn(breakdown, 'parts').includes(name), name);
        }
        for (const name of ['3D printer', 'Screwdriver', 'Soldering iron', 'Craft knife']) {
            assert.ok(namesIn(breakdown, 'tools').includes(name), name);
        }
        assert.ok(namesIn(breakdown, 'software').includes('main.py'));
        assert.ok(!namesIn(breakdown, 'parts').includes('Raspberry'), 'part of a longer name is not its own row');
    });

    test('the film script is sorted by department, things only talked about last', () => {
        const breakdown = breakdownOf(fixture('film'), 'film', { characters: ['MARA', 'JONAH'] });
        assert.deepEqual(breakdown.groups.map(g => g.id).slice(0, 3), ['props', 'wardrobe', 'vehicles']);
        for (const name of ['Kettle', 'Crowbar', 'Walkie-talkie', 'Passport']) assert.ok(namesIn(breakdown, 'props').includes(name), name);
        assert.ok(namesIn(breakdown, 'wardrobe').includes('Raincoat'));
        assert.ok(namesIn(breakdown, 'vehicles').includes('Van'));
        const props = group(breakdown, 'props');
        const firstSaid = props.findIndex(i => i.saidOnly);
        assert.ok(firstSaid > 0 && props.slice(firstSaid).every(i => i.saidOnly));
    });

    test('a line in the script marks the thing as there, however it is written', () => {
        const added = addCueLines(SCRIPT, 'SG90 servos', 'part', ['1.1']).markdown;
        const breakdown = breakdownOf(added, 'youtube', { characters: ['Kev'] });
        assert.equal(item(breakdown, 'SG90 servos').inScript, true);
        assert.equal(item(breakdown, 'Breadboard').inScript, false);
    });

    test('a line written by hand is listed in the group of its kind', () => {
        const breakdown = breakdownOf(`${SCRIPT}\n// Part: Googly eyes\n// Prop: Hot glue gun`, 'youtube', { characters: ['Kev'] });
        assert.deepEqual([item(breakdown, 'Googly eyes').group, item(breakdown, 'Googly eyes').byHand], ['parts', true]);
        assert.equal(item(breakdown, 'Hot glue gun').group, 'props');
        assert.equal(breakdownWhere(item(breakdown, 'Googly eyes')), 'Shot 2.2 · added by hand');
    });

    test('dismissed things leave the list until brought back', () => {
        const breakdown = breakdownOf(SCRIPT, 'youtube', { characters: ['Kev'], choices: { dismissed: ['breadboard'] } });
        assert.ok(!namesIn(breakdown, 'parts').includes('Breadboard'));
        assert.deepEqual(breakdown.dismissed.map(i => i.name), ['Breadboard']);
        assert.equal(breakdown.total, 4);
    });

    test('a rename shows the new name, and the name of another thing merges the two', () => {
        const renamed = breakdownOf(SCRIPT, 'youtube', { characters: ['Kev'], choices: { names: { breadboard: 'Half-size breadboard' } } });
        assert.ok(namesIn(renamed, 'parts').includes('Half-size breadboard'));
        const merged = breakdownOf(SCRIPT, 'youtube', { characters: ['Kev'], choices: { names: { thonny: 'main.py' } } });
        assert.deepEqual(namesIn(merged, 'software'), ['main.py']);
        assert.deepEqual(item(merged, 'main.py').keys.sort(), ['main.py', 'thonny']);
    });

    test('a thing moved to another group stays there', () => {
        const breakdown = breakdownOf(SCRIPT, 'youtube', { characters: ['Kev'], choices: { groups: { breadboard: 'tools' } } });
        assert.deepEqual(namesIn(breakdown, 'tools'), ['Breadboard']);
    });
});
