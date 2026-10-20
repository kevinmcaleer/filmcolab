const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { loadStoryboardPage } = require('./storyboard_page');

describe('flattenScenes', () => {
    let window;
    beforeEach(async () => { ({ window } = await loadStoryboardPage()); });

    test('lists each scene followed by its shots, linked to the scene', () => {
        const flat = window.flattenScenes([
            { id: 1, title: 'INT. LAB', duration: 10, created_at: 'c', updated_at: 'u', shots: [{ id: 2, title: 'WIDE' }, { id: 3, title: 'CLOSE' }] },
            { id: 4, title: 'EXT. ROOF' },
        ]);
        assert.deepEqual(Array.from(flat, c => c.id), [1, 2, 3, 4]);
        assert.equal(flat[0].card_type, 'scene');
        assert.equal(flat[0].updated_at, 'u');
        assert.equal(flat[1].parent_card_id, 1);
        assert.equal(flat[2].title, 'CLOSE');
        assert.equal(flat[3].parent_card_id, undefined);
    });
});

describe('legacy flat-card view', () => {
    test('is gone, leaving one definition of formatDuration', async () => {
        const { window } = await loadStoryboardPage();
        for (const name of ['renderCards', 'createCardElement', 'initializeSortable', 'insertCardAtPosition', 'addCard', 'addCardFromButton', 'syncMarkdownToCards']) {
            assert.equal(typeof window[name], 'undefined', name);
        }
        assert.equal(window.formatDuration(45), '45s');
        assert.equal(window.formatDuration(65), '1m 5s');
    });

    test('loading the page builds the flat cards list from the hierarchy', async () => {
        const { window, api } = await loadStoryboardPage();
        api.cards = [
            { id: 1, title: 'INT. LAB', card_type: 'scene', position: 1, parent_card_id: null },
            { id: 2, title: 'WIDE', card_type: 'shot', position: 1, parent_card_id: 1 },
        ];
        await window.loadCards(true);
        assert.deepEqual(Array.from(window.eval('cards'), c => c.id), [1, 2]);
    });
});
