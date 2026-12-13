// A pastel behind a shot card, picked from its menu or Edit shot (issue #22)
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadStoryboardPage, STORYBOARD_ID } = require('./storyboard_page');

async function loadShots() {
    const { window, api } = await loadStoryboardPage();
    window.bootstrap = {
        Modal: {
            getOrCreateInstance: () => ({ show: () => {}, hide: () => {} }),
            getInstance: () => ({ hide: () => {} }),
        },
    };
    api.cards = [
        { id: 1, title: 'INT. LAB', card_type: 'scene', position: 1, parent_card_id: null },
        { id: 2, title: 'Intro', card_type: 'shot', position: 1, parent_card_id: 1, camera_direction: 'WIDE', colour: 'mint' },
        { id: 3, title: 'Servo', card_type: 'shot', position: 2, parent_card_id: 1, camera_direction: 'CLOSE' },
    ];
    await window.loadCards(true);
    return { window, api, doc: window.document };
}

const puts = (api, id) => api.requests.filter(r => r.method === 'PUT' && r.endpoint === `/api/storyboards/${STORYBOARD_ID}/cards/${id}`);
const card = (doc, id) => doc.querySelector(`.shot-card[data-card-id="${id}"]`);

describe('shot colours', () => {
    test('a colour the app offers becomes a class; anything else is none', async () => {
        const { window } = await loadStoryboardPage();
        assert.equal(window.shotColourClass('rose'), ' shot-colour-rose');
        assert.equal(window.shotColourClass('red'), '');
        assert.equal(window.shotColourClass(null), '');
    });

    test('the swatches are no colour and eight pastels, the current one pressed', async () => {
        const { window } = await loadStoryboardPage();
        const holder = window.document.createElement('div');
        holder.innerHTML = window.shotColourSwatchesHTML('sky', colour => `pick(${colour})`);
        const buttons = [...holder.querySelectorAll('.shot-colour-swatch')];
        assert.deepEqual(buttons.map(b => b.getAttribute('aria-label')),
            ['No colour', 'Rose', 'Peach', 'Lemon', 'Mint', 'Aqua', 'Sky', 'Lavender', 'Sand']);
        assert.deepEqual(buttons.filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.title), ['Sky']);
        holder.innerHTML = window.shotColourSwatchesHTML(undefined, () => '');
        assert.equal(holder.querySelector('[aria-pressed="true"]').title, 'No colour');
    });

    test('a shot card wears its colour', async () => {
        const { doc } = await loadShots();
        assert.ok(card(doc, 2).classList.contains('shot-colour-mint'));
        assert.ok(![...card(doc, 3).classList].some(name => name.startsWith('shot-colour-')));
    });

    test('the card menu changes the colour', async () => {
        const { window, api, doc } = await loadShots();
        // The menu is placed fixed, so the storyboard's scrolling lane does not cut it off
        assert.equal(card(doc, 3).querySelector('.shot-card-menu-button').dataset.bsPopperConfig, '{"strategy":"fixed"}');
        const rose = card(doc, 3).querySelector('.shot-card-menu .shot-colour-swatch[data-colour="rose"]');
        rose.click();
        await new Promise(resolve => setTimeout(resolve, 20));
        assert.deepEqual(puts(api, 3).map(r => r.body), [{ colour: 'rose' }]);
        assert.ok(card(doc, 3).classList.contains('shot-colour-rose'));
        card(doc, 3).querySelector('.shot-card-menu .shot-colour-swatch[data-colour=""]').click();
        await new Promise(resolve => setTimeout(resolve, 20));
        assert.deepEqual(puts(api, 3).at(-1).body, { colour: null });
        assert.equal(window.shotColourClass(api.cards.find(c => c.id === 3).colour), '');
    });

    test('a failed change says what happened', async () => {
        const { window } = await loadShots();
        const flashes = [];
        window.showFlashMessage = (message) => flashes.push(message);
        window.apiRequest = async () => { throw new Error('You are offline.'); };
        await window.setShotColour(2, 'sky');
        assert.deepEqual(flashes, ["Couldn't change the shot's colour. You are offline."]);
    });
});

describe('colour in Edit shot', () => {
    async function save(window, doc) {
        doc.getElementById('card-editor-form').dispatchEvent(new window.Event('submit', { cancelable: true }));
        await new Promise(resolve => setTimeout(resolve, 50));
    }

    test('shows the shot colour pressed, and saves a new pick', async () => {
        const { window, api, doc } = await loadShots();
        await window.editCard(2);
        assert.equal(doc.getElementById('card-colour-field').hidden, false);
        assert.equal(doc.getElementById('card-colour').value, 'mint');
        assert.equal(doc.querySelector('#card-colour-swatches [aria-pressed="true"]').title, 'Mint');
        doc.querySelector('#card-colour-swatches [data-colour="lavender"]').click();
        assert.equal(doc.querySelector('#card-colour-swatches [aria-pressed="true"]').title, 'Lavender');
        await save(window, doc);
        assert.deepEqual(puts(api, 2).map(r => r.body), [{ colour: 'lavender' }]);
    });

    test('an unchanged colour is not sent', async () => {
        const { window, api, doc } = await loadShots();
        await window.editCard(2);
        doc.getElementById('card-content').value = 'New words.';
        await save(window, doc);
        assert.equal(puts(api, 2).length, 0);
    });

    test('is hidden for a scene', async () => {
        const { window, doc } = await loadShots();
        await window.editCard(1);
        assert.equal(doc.getElementById('card-colour-field').hidden, true);
    });
});
