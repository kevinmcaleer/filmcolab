const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseThings, singularForms, thingCategory, loadThings } = require('../../app/static/js/breakdown_words.js');

const THINGS = parseThings(fs.readFileSync(path.join(__dirname, '../../app/static/data/things.txt'), 'utf8'));
const category = (phrase) => thingCategory(THINGS, phrase)?.category ?? null;

describe('the physical-things word list (issue 357)', () => {
    test('reads one word a line with its category letter', () => {
        const things = parseThings('pcrowbar\nwraincoat\n\nzunknown\nvvan\n');
        assert.deepEqual([...things], [['crowbar', 'props'], ['raincoat', 'wardrobe'], ['van', 'vehicles']]);
    });

    test('knows the things in the sample film scene', () => {
        const props = ['kettle', 'mug', 'teabag', 'envelope', 'car keys', 'sandwich', 'torch', 'battered suitcase',
            'map', 'toolbox', 'crowbar', 'watch', 'walkie-talkie', 'clipboard', 'thermos', 'fake passport', 'bin'];
        for (const prop of props) assert.equal(category(prop), 'props', prop);
        assert.equal(category('red raincoat'), 'wardrobe');
        assert.equal(category('leather gloves'), 'wardrobe');
        assert.equal(category('white van'), 'vehicles');
        assert.equal(category('dog'), 'animals');
        assert.equal(category('seagulls'), 'animals');
        assert.equal(category('table'), 'set');
    });

    test('knows the things in the sample maker script', () => {
        const props = ['jelly bean', 'cup', 'four SG90 servos', 'breadboard', 'jumper wires', 'USB cable',
            'battery pack', '3D printer', 'orange filament', 'small screwdriver', 'craft knife', 'printed bracket',
            'screws', 'soldering iron', 'header pins'];
        for (const prop of props) assert.equal(category(prop), 'props', prop);
    });

    test('leaves out ideas, people, places and parts of the body', () => {
        for (const word of ['idea', 'cost', 'time', 'minutes', 'guard', 'doorway', 'kitchen', 'pocket', 'corner', 'hand', 'angle', 'description']) {
            assert.equal(category(word), null, word);
        }
    });

    test('a whole phrase wins over its last word', () => {
        assert.equal(thingCategory(THINGS, 'a hot soldering iron').match, 'soldering iron');
        assert.equal(thingCategory(THINGS, 'Batteries').match, 'battery');
        assert.equal(thingCategory(THINGS, ''), null);
    });

    test('plurals are tried in the ways English writes them', () => {
        assert.deepEqual(singularForms('batteries'), ['batteries', 'battery', 'batterie']);
        assert.deepEqual(singularForms('boxes'), ['boxes', 'box', 'boxe']);
        assert.deepEqual(singularForms('knives'), ['knives', 'knif', 'knife', 'knive']);
        assert.deepEqual(singularForms('glass'), ['glass']);
    });

    test('the list is fetched once and a failure can be retried', async () => {
        let calls = 0;
        global.fetch = async () => { calls += 1; return calls === 1 ? { ok: false } : { ok: true, text: async () => 'pcrowbar\n' }; };
        await assert.rejects(loadThings());
        const things = await loadThings();
        assert.equal(things.get('crowbar'), 'props');
        await loadThings();
        assert.equal(calls, 2);
        delete global.fetch;
    });
});
