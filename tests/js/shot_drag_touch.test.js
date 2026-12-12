const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadStoryboardPage } = require('./storyboard_page');

const css = fs.readFileSync(path.join(__dirname, '../../app/static/css/storyboard.css'), 'utf8');

// Shot cards on a touch screen (#213): a swipe scrolls, a press and hold drags
async function loadWithShots() {
    const { window, api } = await loadStoryboardPage();
    const created = [];
    window.Sortable = class { constructor(el, options) { created.push({ el, options }); } destroy() {} };
    api.cards.push(
        { id: 1, card_type: 'scene', title: 'One', parent_card_id: null, position: 0 },
        { id: 2, card_type: 'shot', title: 'A', parent_card_id: 1, position: 0 },
        { id: 3, card_type: 'shot', title: 'B', parent_card_id: 1, position: 1 },
        { id: 4, card_type: 'scene', title: 'Two', parent_card_id: null, position: 1 },
    );
    await window.loadCards(true);
    api.requests.length = 0;
    const writes = () => api.requests.filter(r => r.method !== 'GET').map(r => `${r.method} ${r.endpoint}`);
    return { window, doc: window.document, api, created, writes };
}

describe('dragging shot cards on a touch screen', () => {
    test('a finger must press and hold before a card is picked up; a mouse drags at once', async () => {
        const { created } = await loadWithShots();
        assert.ok(created.length >= 1);
        for (const { options } of created) {
            assert.equal(options.delay, 250);
            assert.equal(options.delayOnTouchOnly, true);
            assert.equal(options.touchStartThreshold, 5);
            assert.equal(options.chosenClass, 'shot-card-picked');
        }
    });

    test('a card put back where it was picked up sends nothing', async () => {
        const { window, doc, created, writes } = await loadWithShots();
        const group = created[0].el;
        const item = doc.querySelector('.shot-card[data-card-id="2"]');
        await created[0].options.onEnd({ item, from: group, to: group, oldIndex: 0, newIndex: 0 });
        assert.deepEqual(writes(), []);
    });

    test('a card moved within its scene is still saved', async () => {
        const { doc, created, writes } = await loadWithShots();
        const group = created[0].el;
        const item = doc.querySelector('.shot-card[data-card-id="2"]');
        await created[0].options.onEnd({ item, from: group, to: group, oldIndex: 0, newIndex: 1 });
        assert.deepEqual(writes(), ['PUT /api/storyboards/7/cards/2/reorder']);
    });

    test('a card dropped at the same index of another scene is still moved', async () => {
        const { doc, created, writes } = await loadWithShots();
        const item = doc.querySelector('.shot-card[data-card-id="2"]');
        await created[0].options.onEnd({ item, from: created[0].el, to: created[1].el, oldIndex: 0, newIndex: 0 });
        assert.deepEqual(writes(), ['POST /api/storyboards/7/cards/2/move']);
    });

    test('a picked-up card is outlined, and a hold does not select its text on touch', () => {
        assert.match(css, /\.shot-card\.shot-card-picked\s*\{[^}]*box-shadow/);
        assert.match(css, /@media \(pointer: coarse\)\s*\{\s*\.shot-card\s*\{[^}]*user-select:\s*none[^}]*-webkit-touch-callout:\s*none/);
    });
});
