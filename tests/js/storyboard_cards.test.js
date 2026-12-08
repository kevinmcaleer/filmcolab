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

describe('shot card footer', () => {
    let window;
    let doc;
    beforeEach(async () => {
        ({ window } = await loadStoryboardPage());
        doc = window.document;
    });

    function card(shot) {
        const el = doc.createElement('div');
        el.innerHTML = window.createShotCardHTML({ id: 9, card_type: 'shot', parent_card_id: 1, ...shot }, 1);
        return el;
    }

    test('shows only the duration', () => {
        const el = card({ title: 'WIDE SHOT', camera_direction: 'WIDE SHOT', duration: 65 });
        const meta = el.querySelector('.shot-card-meta');
        assert.equal(meta.textContent.trim(), '1m 5s');
        assert.ok(meta.querySelector('.bi-clock'));
        assert.equal(meta.querySelector('.bi-camera-video'), null);
    });

    test('the title appears once per card', () => {
        const el = card({ title: 'WIDE SHOT', camera_direction: 'WIDE SHOT', duration: 4 });
        assert.equal(el.textContent.split('WIDE SHOT').length - 1, 1);
    });

    test('a shot with no duration shows the timeline default, muted', () => {
        const meta = card({ title: 'CLOSE', camera_direction: 'CLOSE' }).querySelector('.shot-card-meta');
        const span = meta.querySelector('.shot-duration-default');
        assert.ok(span);
        assert.equal(span.textContent.trim(), window.formatDuration(window.eval('DEFAULT_SHOT_SECONDS')));
    });

    test('the actions are in one menu that is always on the card', () => {
        const el = card({ title: 'WIDE SHOT', camera_direction: 'WIDE SHOT' });
        const button = el.querySelector('.shot-card-menu-button');
        assert.equal(button.getAttribute('aria-label'), 'More for WIDE SHOT');
        const labels = [...el.querySelectorAll('.shot-card-menu .dropdown-item')].map(b => b.textContent.trim());
        assert.deepEqual(labels, ['Edit', 'Edit thumbnail', 'Delete']);
        assert.equal(el.querySelector('.shot-card-overlay .btn'), null, 'no buttons that only show on hover');
    });

    test('a scene takes one of the eight scene colours by its position', () => {
        assert.equal(window.sceneColourClass(0), 'scene-colour-1');
        assert.equal(window.sceneColourClass(7), 'scene-colour-8');
        assert.equal(window.sceneColourClass(8), 'scene-colour-1');
    });

    test('the missing ! marker badge stays on the image, not in the footer', () => {
        const el = card({ title: 'Untitled' });
        assert.ok(el.querySelector('.shot-card-overlay .shot-warning-badge'));
        assert.equal(el.querySelector('.shot-card-meta .shot-warning-badge'), null);
    });
});

describe('scene and card styles', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const read = (file) => fs.readFileSync(path.join(__dirname, '../../app/static', file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const css = read('css/storyboard.css');
    const script = read('js/storyboard_detail.js');
    const rule = (selector) => (css.match(new RegExp(`(?:^|\\})\\s*${selector.replace(/[.:]/g, '\\$&')}\\s*\\{([^}]*)\\}`)) || [])[1];

    test('scene colours come from the tokens, never from hsl in the script', () => {
        assert.doesNotMatch(script, /hsla?\(/);
        assert.match(rule('.scene-marker-line'), /var\(--scene/);
        assert.match(rule('.scene-shots-group'), /color-mix\(in srgb, var\(--scene/);
        assert.match(rule('.timeline-segment'), /background:\s*var\(--scene/);
        assert.match(rule('.timeline-segment'), /color:\s*var\(--fc-color-on-scene\)/);
    });

    test('cards do not lift on hover', () => {
        assert.doesNotMatch(rule('.shot-card:hover'), /transform|box-shadow/);
        assert.doesNotMatch(read('css/style.css'), /\.card:hover/);
    });

    test('the shot length is small with tabular numerals', () => {
        assert.match(rule('.shot-card-meta'), /font-variant-numeric:\s*tabular-nums/);
        assert.match(rule('.shot-card-meta'), /var\(--fc-type-micro-size\)/);
    });
});
