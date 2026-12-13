const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { loadStoryboardPage, STORYBOARD_ID } = require('./storyboard_page');

// The page's DOMContentLoaded hooks do not run under jsdom, so start the editor here
async function loadEditor() {
    const { window, api } = await loadStoryboardPage();
    const shown = [];
    window.bootstrap = {
        Modal: {
            getOrCreateInstance: (el) => ({ show: () => shown.push(el.id), hide: () => {} }),
            getInstance: () => ({ hide: () => {} }),
        },
    };
    window.initThumbnailEditor();
    return { window, doc: window.document, api, shown };
}

// How many people a drawn thumbnail shows
function peopleDrawn(svg) {
    return svg.querySelectorAll('.th-layer-subject[data-art="presenter"] > g, .th-layer-subject[data-art="figure"] > g').length;
}

function decodeConfigFromUrl(window, url) {
    const encoded = new URL(url, 'http://localhost').searchParams.get('config');
    const padded = encoded.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - encoded.length % 4) % 4);
    const bytes = Uint8Array.from(window.atob(padded), c => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
}

describe('placeholderImageUrl', () => {
    let window;
    beforeEach(async () => { ({ window } = await loadEditor()); });

    test('uses the camera direction when the card has no config', () => {
        assert.equal(window.placeholderImageUrl({ camera_direction: 'WIDE SHOT' }), '/api/placeholders/image?camera_direction=WIDE%20SHOT');
        assert.equal(window.placeholderImageUrl({}), '/api/placeholders/image');
    });

    test('encodes the config as base64url JSON, including non-ASCII labels', () => {
        const config = { framing: 'wide', label: 'Café ✓ / ?' };
        const url = window.placeholderImageUrl({ placeholder_config: config, camera_direction: 'CU' });
        assert.match(url, /^\/api\/placeholders\/image\?config=[A-Za-z0-9_-]+$/);
        assert.deepEqual(decodeConfigFromUrl(window, url), config);
    });
});

describe('buildThumbnailPanel', () => {
    let window, doc, api;
    beforeEach(async () => { ({ window, doc, api } = await loadEditor()); });

    test('builds one fieldset per group and a control of the right kind per field', () => {
        const container = doc.createElement('div');
        window.buildThumbnailPanel(container, api.placeholderOptions.groups);

        assert.deepEqual(Array.from(container.querySelectorAll('legend'), l => l.textContent), ['Framing', 'People', 'Background', 'Label']);
        const framing = container.querySelector('#thumb-framing');
        assert.equal(framing.tagName, 'SELECT');
        assert.deepEqual(Array.from(framing.options, o => [o.value, o.textContent]), [['wide', 'Wide'], ['medium', 'Medium']]);
        const people = container.querySelector('#thumb-people');
        assert.equal(people.type, 'number');
        assert.equal(people.min, '0');
        assert.equal(people.max, '4');
        assert.equal(container.querySelector('#thumb-sky').type, 'checkbox');
        assert.equal(container.querySelector('#thumb-label').maxLength, 60);
        // Every control has a label pointing at it
        container.querySelectorAll('[data-field]').forEach(input => {
            assert.ok(container.querySelector(`label[for="${input.id}"]`), input.id);
        });
    });

    test('reads back what it was set to, clamping numbers and blank labels', () => {
        const container = doc.createElement('div');
        window.buildThumbnailPanel(container, api.placeholderOptions.groups);
        window.setThumbnailPanel(container, { framing: 'wide', people: 2, sky: true, label: 'Hello' });
        assert.deepEqual({ ...window.readThumbnailPanel(container) }, { framing: 'wide', people: 2, sky: true, label: 'Hello' });

        container.querySelector('#thumb-people').value = '9';
        container.querySelector('#thumb-label').value = '   ';
        const config = window.readThumbnailPanel(container);
        assert.equal(config.people, 4);
        assert.equal(config.label, null);
    });
});

describe('thumbnail panel in the card modal', () => {
    let window, doc, api;
    beforeEach(async () => { ({ window, doc, api } = await loadEditor()); });

    test('opens with the camera direction defaults when the card has none', async () => {
        doc.getElementById('card-camera').value = 'MS';
        window.resetThumbnailEditor({ id: 1 });
        assert.equal(doc.getElementById('thumbnail-panel').classList.contains('open'), false);

        await window.openThumbnailPanel();
        const panel = doc.getElementById('thumbnail-panel');
        assert.ok(panel.classList.contains('open'));
        assert.equal(panel.getAttribute('aria-hidden'), 'false');
        assert.equal(doc.getElementById('thumbnail-edit-btn').getAttribute('aria-expanded'), 'true');
        assert.equal(doc.activeElement.id, 'thumb-framing');
        assert.ok(api.requests.some(r => r.endpoint === '/api/placeholders/defaults?camera_direction=MS'));
        assert.equal(doc.getElementById('thumb-framing').value, 'medium');
        // The preview is drawn on the page as layers (issue 376)
        const preview = doc.querySelector('#card-thumbnail-preview svg.shot-thumb');
        assert.equal(preview.getAttribute('aria-label'), 'Shot preview');
        assert.equal(peopleDrawn(preview), api.placeholderDefaults.people);
    });

    test('opens with the card\'s own config and updates the preview as controls change', async () => {
        window.resetThumbnailEditor({ id: 1, placeholder_config: { framing: 'wide', people: 3, sky: true, label: null } });
        await window.openThumbnailPanel();
        assert.equal(doc.getElementById('thumb-people').value, '3');
        assert.equal(doc.getElementById('thumbnail-custom-badge').classList.contains('d-none'), false);

        const framing = doc.getElementById('thumb-framing');
        framing.value = 'medium';
        framing.dispatchEvent(new window.Event('change', { bubbles: true }));
        assert.equal(window.thumbnailConfigForSave().framing, 'medium');

        window.refreshThumbnailPreview();  // the debounced redraw, without waiting
        const preview = doc.querySelector('#card-thumbnail-preview svg.shot-thumb');
        assert.equal(peopleDrawn(preview), 3);
        assert.equal(preview.querySelector('.th-layer-setting').dataset.art, 'outdoors');
        // The panel's own preview, which stays in view while the panel is open
        const inPanel = doc.querySelector('#thumbnail-panel-preview svg.shot-thumb');
        assert.equal(inPanel.getAttribute('aria-label'), 'Thumbnail preview');
        assert.equal(inPanel.innerHTML, preview.innerHTML);
    });

    test('Reset re-derives the config from the camera direction', async () => {
        window.resetThumbnailEditor({ id: 1, placeholder_config: { framing: 'wide', people: 3, sky: true, label: 'x' } });
        await window.openThumbnailPanel();
        doc.getElementById('card-camera').value = 'MEDIUM';
        api.placeholderDefaults = { framing: 'medium', people: 1, sky: false, label: null };
        await window.resetThumbnail();
        assert.deepEqual(window.thumbnailConfigForSave(), api.placeholderDefaults);
        assert.equal(doc.getElementById('thumb-framing').value, 'medium');
    });

    test('Use camera direction drops the custom thumbnail', async () => {
        doc.getElementById('card-camera').value = 'CU';
        window.resetThumbnailEditor({ id: 1, placeholder_config: { framing: 'wide', people: 3, sky: true, label: null } });
        await window.openThumbnailPanel();
        window.clearThumbnail();
        assert.equal(window.thumbnailConfigForSave(), null);
        assert.equal(doc.getElementById('thumbnail-panel').classList.contains('open'), false);
        assert.equal(doc.getElementById('thumbnail-custom-badge').classList.contains('d-none'), true);
        // Back to the picture for a close-up: one person, indoors
        const preview = doc.querySelector('#card-thumbnail-preview svg.shot-thumb');
        assert.equal(peopleDrawn(preview), 1);
        assert.equal(preview.querySelector('.th-layer-setting').dataset.art, 'room');
    });

    test('Esc closes the panel without reaching the modal, and focus returns to Edit', async () => {
        window.resetThumbnailEditor({ id: 1 });
        await window.openThumbnailPanel();
        let reachedModal = false;
        doc.getElementById('cardEditorModal').addEventListener('keydown', () => { reachedModal = true; });

        const event = new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
        doc.getElementById('thumb-framing').dispatchEvent(event);
        assert.equal(doc.getElementById('thumbnail-panel').classList.contains('open'), false);
        assert.equal(reachedModal, false);
        assert.equal(doc.activeElement.id, 'thumbnail-edit-btn');

        // With the panel closed, Esc goes on to the modal as usual
        doc.getElementById('card-title').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        assert.equal(reachedModal, true);
    });

    test('Tab moves on from the panel to the dialog footer (#330)', async () => {
        window.resetThumbnailEditor({ id: 1 });
        await window.openThumbnailPanel();
        const last = Array.from(doc.getElementById('thumbnail-panel').querySelectorAll('button, input, select')).at(-1);
        last.focus();
        const event = new window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
        last.dispatchEvent(event);
        assert.equal(event.defaultPrevented, false);
    });

    test('the dialog widens while the panel is open', async () => {
        window.resetThumbnailEditor({ id: 1 });
        const dialog = doc.querySelector('#cardEditorModal .modal-dialog');
        await window.openThumbnailPanel();
        assert.ok(dialog.classList.contains('thumbnail-open'));
        window.closeThumbnailPanel();
        assert.ok(!dialog.classList.contains('thumbnail-open'));
    });
});

describe('saving a card with its thumbnail', () => {
    test('sends placeholder_config with the card and shows it on the shot card', async () => {
        const { window, doc, api, shown } = await loadEditor();
        api.cards = [
            { id: 1, title: 'INT. LAB', card_type: 'scene', position: 1, parent_card_id: null },
            { id: 2, title: 'WIDE', card_type: 'shot', position: 1, parent_card_id: 1, camera_direction: 'WIDE' },
        ];
        await window.loadCards();

        await window.editCardThumbnail(2);
        assert.deepEqual(shown, ['cardEditorModal']);
        await window.openThumbnailPanel();
        const people = doc.getElementById('thumb-people');
        people.value = '2';
        people.dispatchEvent(new window.Event('input', { bubbles: true }));

        doc.getElementById('card-editor-form').dispatchEvent(new window.Event('submit', { cancelable: true }));
        await new Promise(resolve => setTimeout(resolve, 50));
        const put = api.requests.find(r => r.method === 'PUT' && r.endpoint === `/api/storyboards/${STORYBOARD_ID}/cards/2`);
        assert.equal(put.body.placeholder_config.people, 2);

        await window.loadCards();
        const picture = doc.querySelector('.shot-card[data-card-id="2"] .shot-card-image svg.shot-thumb');
        assert.equal(peopleDrawn(picture), 2);
        assert.equal(doc.querySelector('.shot-card[data-card-id="2"] .shot-card-image img'), null);
        assert.match(doc.querySelector('.shot-card[data-card-id="2"] .shot-card-menu .dropdown-menu').textContent, /Edit thumbnail/);
    });

    test('an untouched picture is not sent; the fields go into the script', async () => {
        const { window, doc, api } = await loadEditor();
        api.cards = [
            { id: 1, title: 'INT. LAB', card_type: 'scene', position: 1, parent_card_id: null },
            { id: 2, title: 'WIDE', card_type: 'shot', position: 1, parent_card_id: 1 },
        ];
        await window.loadCards();
        await window.editCard(2);
        doc.getElementById('card-content').value = 'New words.';
        doc.getElementById('card-editor-form').dispatchEvent(new window.Event('submit', { cancelable: true }));
        await new Promise(resolve => setTimeout(resolve, 50));
        assert.equal(api.requests.filter(r => r.method === 'PUT' && r.endpoint.includes('/cards/')).length, 0);
        assert.match(api.script, /New words\./);
        assert.equal(api.cards.find(c => c.id === 2).markdown_content, 'New words.');
    });
});
