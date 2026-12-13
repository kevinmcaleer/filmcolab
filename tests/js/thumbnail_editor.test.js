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

// The layer list (issue 378)
function rows(doc) {
    return Array.from(doc.querySelectorAll('#thumbnail-controls .thumbnail-layer')).map(row => ({
        row,
        name: row.querySelector('.thumbnail-layer-name b').textContent,
        slot: row.querySelector('.thumbnail-layer-name span').textContent,
        eye: row.querySelector('.thumbnail-layer-eye'),
        open: row.querySelector('.thumbnail-layer-open'),
    }));
}
function rowFor(doc, slot) {
    return rows(doc).find(r => r.slot.startsWith(slot));
}
function click(window, el) {
    el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
}
function fillShot(doc, { title = '', content = '', camera = '' }) {
    doc.getElementById('card-title').value = title;
    doc.getElementById('card-content').value = content;
    doc.getElementById('card-camera').value = camera;
}

describe('placeholderImageUrl with layers', () => {
    test('the still is asked for by its settings, without the layers', async () => {
        const { window } = await loadEditor();
        const url = window.placeholderImageUrl({ placeholder_config: { framing: 'wide', layers: [{ slot: 'setting', art: 'bench' }] } });
        assert.deepEqual(decodeConfigFromUrl(window, url), { framing: 'wide' });
    });
});

describe('the layer list', () => {
    let window, doc, api;
    beforeEach(async () => { ({ window, doc, api } = await loadEditor()); });

    test('lists the automatic picture front to back, with what is off ready to switch on', () => {
        fillShot(doc, { title: 'Replacing the wire', content: 'Swap the wire on the servo.', camera: 'TALKING HEAD' });
        window.resetThumbnailEditor({ id: 2 });
        assert.equal(doc.getElementById('thumbnail-panel').classList.contains('open'), false);
        window.openThumbnailPanel();

        const panel = doc.getElementById('thumbnail-panel');
        assert.ok(panel.classList.contains('open'));
        assert.equal(panel.getAttribute('aria-hidden'), 'false');
        assert.equal(doc.getElementById('thumbnail-edit-btn').getAttribute('aria-expanded'), 'true');
        assert.deepEqual(rows(doc).map(r => r.slot), ['On-screen text', 'Subject', 'Setting', 'Badge, hidden']);
        assert.equal(rowFor(doc, 'On-screen text').name, 'Replacing the wire');
        assert.equal(rowFor(doc, 'Subject').name, 'Presenter');
        assert.equal(rowFor(doc, 'Badge').name, 'Talking head');
        assert.match(doc.querySelector('.thumbnail-layers-note').textContent, /Chosen from the script/);
        // Focus lands on the first layer; no request is needed to build the list
        assert.equal(doc.activeElement, rows(doc)[0].open);
        assert.equal(api.requests.filter(r => r.endpoint.startsWith('/api/placeholders')).length, 0);
        // Looking changes nothing: the picture is still automatic
        assert.equal(window.thumbnailConfigForSave(), null);
        assert.equal(doc.getElementById('thumbnail-custom-badge').classList.contains('d-none'), true);
        const preview = doc.querySelector('#card-thumbnail-preview svg.shot-thumb');
        assert.equal(preview.getAttribute('aria-label'), 'Shot preview');
        assert.equal(peopleDrawn(preview), 1);
    });

    test('a prop named in the script is a layer, and Add a prop adds another', () => {
        fillShot(doc, { content: '// B-roll: the servo on the bench', camera: 'B-ROLL' });
        window.resetThumbnailEditor({ id: 3 });
        window.openThumbnailPanel();
        assert.equal(rowFor(doc, 'Prop').name, 'Servo');

        click(window, doc.querySelector('[data-action="add-prop"]'));
        const props = rows(doc).filter(r => r.slot === 'Prop');
        assert.equal(props.length, 2);
        // The new prop opens, ready to be swapped
        assert.ok(props[1].row.classList.contains('is-open'));
        assert.ok(props[1].row.querySelectorAll('.thumbnail-pick').length > 10);
        assert.equal(window.thumbnailConfigForSave().layers.filter(l => l.slot === 'props').length, 2);

        click(window, props[1].row.querySelector('[data-action="remove"]'));
        assert.equal(rows(doc).filter(r => r.slot === 'Prop').length, 1);
    });

    test('there is room for three props, then Add a prop goes', () => {
        fillShot(doc, { camera: 'B-ROLL' });
        window.resetThumbnailEditor({ id: 3 });
        window.openThumbnailPanel();
        click(window, doc.querySelector('[data-action="add-prop"]'));
        click(window, doc.querySelector('[data-action="add-prop"]'));
        assert.equal(rows(doc).filter(r => r.slot === 'Prop').length, 3);
        assert.equal(doc.querySelector('[data-action="add-prop"]'), null);
    });

    test('the eye hides and shows a layer, in the picture and in what is saved', () => {
        fillShot(doc, { camera: 'TALKING HEAD' });
        window.resetThumbnailEditor({ id: 2 });
        window.openThumbnailPanel();
        const subject = rowFor(doc, 'Subject');
        assert.equal(subject.eye.getAttribute('aria-pressed'), 'true');
        assert.equal(subject.eye.getAttribute('aria-label'), 'Show Presenter');

        subject.eye.focus();
        click(window, subject.eye);
        assert.equal(rowFor(doc, 'Subject').eye.getAttribute('aria-pressed'), 'false');
        assert.equal(rowFor(doc, 'Subject').slot, 'Subject, hidden');
        assert.equal(peopleDrawn(doc.querySelector('#thumbnail-panel-preview svg.shot-thumb')), 0);
        const saved = window.thumbnailConfigForSave();
        assert.equal(saved.layers.find(l => l.slot === 'subject').hidden, true);
        // The grey still for Final Cut follows: nobody in shot
        assert.equal(saved.people, 0);
        assert.equal(doc.getElementById('thumbnail-custom-badge').classList.contains('d-none'), false);
        assert.match(doc.querySelector('.thumbnail-layers-note').textContent, /Set by you/);
        // The keyboard stays on the eye that was pressed
        assert.equal(doc.activeElement, rowFor(doc, 'Subject').eye);

        click(window, rowFor(doc, 'Badge').eye);
        assert.ok(doc.querySelector('#thumbnail-panel-preview .th-layer-badge'));
    });

    test('a layer opens to swap its drawing and set its framing, side and people', () => {
        fillShot(doc, { camera: 'TALKING HEAD' });
        window.resetThumbnailEditor({ id: 2 });
        window.openThumbnailPanel();
        click(window, rowFor(doc, 'Subject').open);
        let subject = rowFor(doc, 'Subject');
        assert.equal(subject.open.getAttribute('aria-expanded'), 'true');
        // Opening a layer is not a change
        assert.equal(window.thumbnailConfigForSave(), null);
        const pressed = (key) => subject.row.querySelector(`[data-key="${key}"][aria-pressed="true"]`).textContent;
        assert.equal(pressed('framing'), 'Close');
        assert.equal(pressed('side'), 'Right');
        assert.equal(pressed('count'), '1');
        assert.equal(subject.row.querySelector('.thumbnail-pick[aria-pressed="true"] .thumbnail-pick-name').textContent, 'Presenter');

        click(window, subject.row.querySelector('[data-key="framing"][data-value="very_close"]'));
        let layer = window.thumbnailConfigForSave().layers.find(l => l.slot === 'subject');
        assert.equal(layer.framing, 'very_close');
        assert.equal(layer.scale, 1.5);
        assert.equal(layer.side, 'right');

        subject = rowFor(doc, 'Subject');
        click(window, subject.row.querySelector('[data-key="count"][data-value="3"]'));
        layer = window.thumbnailConfigForSave().layers.find(l => l.slot === 'subject');
        assert.equal(layer.count, 3);
        assert.equal(peopleDrawn(doc.querySelector('#thumbnail-panel-preview svg.shot-thumb')), 3);
        assert.equal(window.thumbnailConfigForSave().people, 3);
        // Three people fill the frame, so there is no side to pick
        assert.equal(rowFor(doc, 'Subject').row.querySelector('[data-key="side"]'), null);

        click(window, rowFor(doc, 'Subject').row.querySelector('.thumbnail-pick[data-value="hands"]'));
        assert.equal(rowFor(doc, 'Subject').name, 'Hands');
        assert.equal(rowFor(doc, 'Subject').row.querySelector('[data-key="framing"]'), null);
        assert.equal(doc.querySelector('#thumbnail-panel-preview .th-layer-subject').dataset.art, 'hands');
    });

    test('the setting swaps from a picker of every setting', () => {
        fillShot(doc, { camera: 'TALKING HEAD' });
        window.resetThumbnailEditor({ id: 2 });
        window.openThumbnailPanel();
        click(window, rowFor(doc, 'Setting').open);
        const picks = Array.from(rowFor(doc, 'Setting').row.querySelectorAll('.thumbnail-pick'));
        assert.equal(picks.length, window.thumbnailArtList().filter(item => item.slot === 'setting').length);
        click(window, picks.find(p => p.dataset.value === 'outdoors'));
        assert.equal(rowFor(doc, 'Setting').name, 'Outdoors');
        assert.equal(doc.querySelector('#card-thumbnail-preview .th-layer-setting').dataset.art, 'outdoors');
        assert.equal(window.thumbnailConfigForSave().background, 'exterior');
    });

    test('typing the on-screen text shows it and keeps the field in hand', () => {
        fillShot(doc, { camera: 'B-ROLL' });
        window.resetThumbnailEditor({ id: 3 });
        window.openThumbnailPanel();
        assert.equal(rowFor(doc, 'On-screen text').name, 'No text');
        click(window, rowFor(doc, 'On-screen text').open);
        const input = rowFor(doc, 'On-screen text').row.querySelector('input[data-key="text"]');
        input.focus();
        input.value = 'Step 1';
        input.dispatchEvent(new window.Event('input', { bubbles: true }));
        // The field is not redrawn under the typing
        assert.equal(doc.activeElement, input);
        const layer = window.thumbnailConfigForSave().layers.find(l => l.slot === 'text');
        assert.equal(layer.text, 'Step 1');
        assert.ok(!layer.hidden);
        assert.equal(window.thumbnailConfigForSave().label, 'Step 1');
        window.refreshThumbnailPreview();
        assert.match(doc.querySelector('#thumbnail-panel-preview .th-layer-text').textContent, /Step 1/);

        input.dispatchEvent(new window.Event('change', { bubbles: true }));
        assert.equal(rowFor(doc, 'On-screen text').name, 'Step 1');
    });

    test('an automatic picture follows the shot as it is typed; a set one stays', () => {
        fillShot(doc, { camera: 'B-ROLL' });
        window.resetThumbnailEditor({ id: 3 });
        window.openThumbnailPanel();
        assert.equal(rowFor(doc, 'Prop').name, 'Things on a bench');
        doc.getElementById('card-content').value = 'The multimeter reads five volts.';
        doc.getElementById('card-content').dispatchEvent(new window.Event('input', { bubbles: true }));
        assert.equal(rowFor(doc, 'Prop').name, 'Multimeter');

        click(window, rowFor(doc, 'Setting').eye);
        doc.getElementById('card-content').value = 'The robot walks.';
        doc.getElementById('card-content').dispatchEvent(new window.Event('input', { bubbles: true }));
        assert.equal(rowFor(doc, 'Prop').name, 'Multimeter');
    });

    test('Reset to automatic goes back to the script\'s choice', () => {
        fillShot(doc, { camera: 'TALKING HEAD' });
        window.resetThumbnailEditor({ id: 2, placeholder_config: { framing: 'medium', people: 1, layers: [{ slot: 'setting', art: 'outdoors' }] } });
        window.openThumbnailPanel();
        assert.deepEqual(rows(doc).map(r => r.name), ['Outdoors']);
        assert.equal(doc.getElementById('thumbnail-custom-badge').classList.contains('d-none'), false);

        window.resetThumbnail();
        assert.equal(window.thumbnailConfigForSave(), null);
        assert.equal(doc.getElementById('thumbnail-custom-badge').classList.contains('d-none'), true);
        assert.equal(rowFor(doc, 'Subject').name, 'Presenter');
        // The panel stays open, so the automatic layers can be seen
        assert.ok(doc.getElementById('thumbnail-panel').classList.contains('open'));
        assert.equal(doc.querySelector('.thumbnail-panel-footer').textContent.trim(), 'Reset to automatic');
    });

    test('a thumbnail from the old editor opens as layers and is kept until something changes', () => {
        const old = { framing: 'wide', people: 3, sky: true, label: null };
        window.resetThumbnailEditor({ id: 1, placeholder_config: old });
        window.openThumbnailPanel();
        assert.equal(rowFor(doc, 'Setting').name, 'Outdoors');
        assert.equal(rowFor(doc, 'Subject').name, 'Person');
        assert.equal(JSON.stringify(window.thumbnailConfigForSave()), JSON.stringify(old));
        assert.equal(doc.getElementById('thumbnail-custom-badge').classList.contains('d-none'), false);
        assert.equal(peopleDrawn(doc.querySelector('#card-thumbnail-preview svg.shot-thumb')), 3);

        click(window, rowFor(doc, 'Subject').eye);
        assert.ok(Array.isArray(window.thumbnailConfigForSave().layers));
        // The panel's own preview shows the same picture as the form's
        assert.equal(doc.querySelector('#thumbnail-panel-preview svg.shot-thumb').innerHTML,
            doc.querySelector('#card-thumbnail-preview svg.shot-thumb').innerHTML);
    });

    test('every control in the list has a name', () => {
        fillShot(doc, { title: 'Wire it up', content: 'The servo.', camera: 'TALKING HEAD' });
        window.resetThumbnailEditor({ id: 2 });
        window.openThumbnailPanel();
        rows(doc).forEach((_, i) => {
            click(window, rows(doc)[i].open);
            doc.querySelectorAll('#thumbnail-controls button').forEach(button => {
                const visible = button.textContent.trim();
                const label = button.getAttribute('aria-label');
                assert.ok(visible || label, 'a button has no name');
                // A button named by its text carries no second, different name (the accessibility check's rule)
                if (visible) assert.equal(label, null);
            });
            doc.querySelectorAll('#thumbnail-controls input').forEach(input => {
                assert.ok(doc.querySelector(`label[for="${input.id}"]`));
            });
            doc.querySelectorAll('#thumbnail-controls [role="group"]').forEach(group => {
                assert.ok(doc.getElementById(group.getAttribute('aria-labelledby')));
            });
        });
    });

    test('Esc closes the panel without reaching the modal, and focus returns to Edit', () => {
        window.resetThumbnailEditor({ id: 1 });
        window.openThumbnailPanel();
        let reachedModal = false;
        doc.getElementById('cardEditorModal').addEventListener('keydown', () => { reachedModal = true; });

        const event = new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
        rows(doc)[0].open.dispatchEvent(event);
        assert.equal(doc.getElementById('thumbnail-panel').classList.contains('open'), false);
        assert.equal(reachedModal, false);
        assert.equal(doc.activeElement.id, 'thumbnail-edit-btn');

        // With the panel closed, Esc goes on to the modal as usual
        doc.getElementById('card-title').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        assert.equal(reachedModal, true);
    });

    test('Tab moves on from the panel to the dialog footer (#330)', () => {
        window.resetThumbnailEditor({ id: 1 });
        window.openThumbnailPanel();
        const last = Array.from(doc.getElementById('thumbnail-panel').querySelectorAll('button, input, select')).at(-1);
        last.focus();
        const event = new window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
        last.dispatchEvent(event);
        assert.equal(event.defaultPrevented, false);
    });

    test('the dialog widens while the panel is open', () => {
        window.resetThumbnailEditor({ id: 1 });
        const dialog = doc.querySelector('#cardEditorModal .modal-dialog');
        window.openThumbnailPanel();
        assert.ok(dialog.classList.contains('thumbnail-open'));
        window.closeThumbnailPanel();
        assert.ok(!dialog.classList.contains('thumbnail-open'));
    });
});

describe('saving a card with its thumbnail', () => {
    async function loadShots() {
        const loaded = await loadEditor();
        loaded.api.cards = [
            { id: 1, title: 'INT. LAB', card_type: 'scene', position: 1, parent_card_id: null },
            { id: 2, title: 'Meet the robot', card_type: 'shot', position: 1, parent_card_id: 1, camera_direction: 'TALKING HEAD' },
        ];
        await loaded.window.loadCards();
        return loaded;
    }
    async function save(window, doc) {
        doc.getElementById('card-editor-form').dispatchEvent(new window.Event('submit', { cancelable: true }));
        await new Promise(resolve => setTimeout(resolve, 50));
    }

    test('sends the layers with the card and draws them on the shot card', async () => {
        const { window, doc, api, shown } = await loadShots();
        await window.editCardThumbnail(2);
        assert.deepEqual(shown, ['cardEditorModal']);
        window.openThumbnailPanel();
        // The preview wears the section's colour, as the card does
        assert.ok(doc.getElementById('card-thumbnail-preview').classList.contains('scene-colour-1'));
        click(window, rowFor(doc, 'Subject').open);
        click(window, rowFor(doc, 'Subject').row.querySelector('[data-key="count"][data-value="2"]'));

        await save(window, doc);
        const put = api.requests.find(r => r.method === 'PUT' && r.endpoint === `/api/storyboards/${STORYBOARD_ID}/cards/2`);
        assert.equal(put.body.placeholder_config.people, 2);
        assert.equal(put.body.placeholder_config.layers.find(l => l.slot === 'subject').count, 2);

        await window.loadCards();
        const picture = doc.querySelector('.shot-card[data-card-id="2"] .shot-card-image svg.shot-thumb');
        assert.equal(peopleDrawn(picture), 2);
        // The title is under the card already, so its text stays out of the card's picture...
        assert.equal(picture.querySelector('.th-layer-text'), null);
        // ...and shows where there is no title beside it, following a rename
        const shot = window.eval('cards').find(c => c.id === 2);
        shot.title = 'Meet the duck';
        assert.match(window.shotThumbnailSvg(shot), /Meet the duck/);
        assert.match(doc.querySelector('.shot-card[data-card-id="2"] .shot-card-menu .dropdown-menu').textContent, /Edit thumbnail/);
    });

    test('an untouched picture is not sent; the fields go into the script', async () => {
        const { window, doc, api } = await loadShots();
        await window.editCard(2);
        doc.getElementById('card-content').value = 'New words.';
        await save(window, doc);
        assert.equal(api.requests.filter(r => r.method === 'PUT' && r.endpoint.includes('/cards/')).length, 0);
        assert.match(api.script, /New words\./);
        assert.equal(api.cards.find(c => c.id === 2).markdown_content, 'New words.');
    });
});
