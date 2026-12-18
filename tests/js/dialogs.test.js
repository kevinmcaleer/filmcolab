const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, fakeBootstrap, settle } = require('./helpers');
const { loadStoryboardPage } = require('./storyboard_page');

async function loadDialogs() {
    const window = await loadPage({ template: 'index.html', scripts: ['app.js', 'dialogs.js'] });
    window.bootstrap = fakeBootstrap(window);
    return window;
}

const dialogOf = (window) => window.document.getElementById('app-dialog');

describe('askConfirm', () => {
    test('says what will happen and resolves true when confirmed', async () => {
        const window = await loadDialogs();
        const answer = window.askConfirm({ title: 'Delete scene 2 and its 3 shots?', body: 'INT. LAB', confirmLabel: 'Delete scene' });
        const dialog = dialogOf(window);
        assert.equal(dialog.querySelector('#app-dialog-title').textContent, 'Delete scene 2 and its 3 shots?');
        assert.equal(dialog.querySelector('#app-dialog-text').textContent, 'INT. LAB');
        const confirm = dialog.querySelector('#app-dialog-confirm');
        assert.equal(confirm.textContent, 'Delete scene');
        assert.ok(confirm.classList.contains('btn-danger'));
        assert.equal(dialog.querySelector('.app-dialog-field').hidden, true);
        confirm.click();
        assert.equal(await answer, true);
    });

    test('resolves false when cancelled, and focus returns to the opener', async () => {
        const window = await loadDialogs();
        const opener = window.document.createElement('button');
        window.document.body.appendChild(opener);
        opener.focus();
        const answer = window.askConfirm({ title: 'Delete?' });
        // A delete is never the default: focus starts on Cancel
        const cancel = dialogOf(window).querySelector('[data-bs-dismiss="modal"]');
        assert.equal(window.document.activeElement, cancel);
        cancel.click();
        assert.equal(await answer, false);
        assert.equal(window.document.activeElement, opener);
    });

    test('text is shown as text, not markup', async () => {
        const window = await loadDialogs();
        const answer = window.askConfirm({ title: '<img src=x>', body: '<b>bold</b>' });
        const dialog = dialogOf(window);
        assert.equal(dialog.querySelector('img'), null);
        assert.equal(dialog.querySelector('b'), null);
        dialog.querySelector('[data-bs-dismiss="modal"]').click();
        await answer;
    });

    test('the one dialog is reused, and an earlier answer does not leak into the next', async () => {
        const window = await loadDialogs();
        const first = window.askConfirm({ title: 'One?' });
        dialogOf(window).querySelector('#app-dialog-confirm').click();
        assert.equal(await first, true);
        const second = window.askConfirm({ title: 'Two?' });
        assert.equal(window.document.querySelectorAll('#app-dialog').length, 1);
        dialogOf(window).querySelector('[data-bs-dismiss="modal"]').click();
        assert.equal(await second, false);
    });
});

describe('askText', () => {
    test('starts from the current value and resolves the trimmed text', async () => {
        const window = await loadDialogs();
        const answer = window.askText({ title: 'Edit comment', label: 'Comment', value: 'Old', multiline: true });
        const dialog = dialogOf(window);
        const textarea = dialog.querySelector('#app-dialog-textarea');
        assert.equal(textarea.hidden, false);
        assert.equal(dialog.querySelector('#app-dialog-input').hidden, true);
        assert.equal(textarea.value, 'Old');
        assert.equal(window.document.activeElement, textarea);
        assert.ok(dialog.querySelector('#app-dialog-confirm').classList.contains('btn-primary'));
        textarea.value = '  New text  ';
        dialog.querySelector('#app-dialog-confirm').click();
        assert.equal(await answer, 'New text');
    });

    test('an empty field keeps the dialog open; cancel resolves null', async () => {
        const window = await loadDialogs();
        const answer = window.askText({ title: 'Name', label: 'Name' });
        const dialog = dialogOf(window);
        dialog.querySelector('#app-dialog-input').value = '   ';
        dialog.querySelector('#app-dialog-confirm').click();
        assert.ok(dialog.classList.contains('show'));
        dialog.querySelector('[data-bs-dismiss="modal"]').click();
        assert.equal(await answer, null);
    });
});

describe('showUndoToast', () => {
    test('Undo runs undo and never commit', async () => {
        const window = await loadDialogs();
        const calls = [];
        window.showUndoToast('Shot deleted', { undo: () => calls.push('undo'), commit: () => calls.push('commit') });
        const toast = window.document.querySelector('.undo-toast');
        assert.equal(toast.querySelector('span').textContent, 'Shot deleted');
        toast.querySelector('button').click();
        await window.finishPendingUndoToasts();
        assert.deepEqual(calls, ['undo']);
        assert.equal(window.document.querySelector('.undo-toast'), null);
    });

    test('leaving the page commits what is pending, once', async () => {
        const window = await loadDialogs();
        const calls = [];
        window.showUndoToast('Comment deleted', { undo: () => calls.push('undo'), commit: () => calls.push('commit') });
        window.dispatchEvent(new window.Event('pagehide'));
        window.dispatchEvent(new window.Event('pagehide'));
        assert.deepEqual(calls, ['commit']);
    });
});

describe('naming and deleting on the project page', () => {
    let window;
    let api;
    let doc;
    beforeEach(async () => {
        ({ window, api } = await loadStoryboardPage());
        window.bootstrap = fakeBootstrap(window);
        doc = window.document;
        api.cards = [
            { id: 1, title: 'INT. LAB', card_type: 'scene', position: 1, parent_card_id: null },
            { id: 2, title: 'WIDE', card_type: 'shot', position: 1, parent_card_id: 1, markdown_content: '@KEV\nHello.', camera_direction: 'SHOT', duration: 3 },
            { id: 3, title: 'CLOSE', card_type: 'shot', position: 2, parent_card_id: 1, camera_direction: 'SHOT', duration: 3 },
            { id: 4, title: 'EXT. ROOF', card_type: 'scene', position: 2, parent_card_id: null },
        ];
        api.nextId = 5;
        await window.loadCards(true);
        api.requests.length = 0;
    });

    const deletes = () => api.requests.filter(r => r.method === 'DELETE').map(r => Number(r.endpoint.split('/').pop()));
    const shotIds = () => [...doc.querySelectorAll('.shot-card')].map(el => Number(el.dataset.cardId));

    test('a new scene appears at once with a field to name it', async () => {
        await window.addSceneFromButton();
        const created = api.cards.find(c => c.id === 5);
        assert.equal(created.title, 'INT. NEW SCENE - DAY');
        const input = doc.querySelector('.scene-marker[data-scene-id="5"] .inline-rename');
        assert.equal(input.value, 'INT. NEW SCENE - DAY');
        assert.equal(input.getAttribute('aria-label'), 'Scene title');
        input.value = 'INT. KITCHEN - NIGHT';
        input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        await settle();
        const titles = () => api.cards.filter(c => c.card_type === 'scene').map(c => c.title);
        assert.deepEqual(titles(), ['INT. LAB', 'EXT. ROOF', 'INT. KITCHEN - NIGHT', 'INT. NEW SCENE - DAY']);
        // Enter started the next scene, with its own field (issue #475)
        const next = doc.querySelector('.inline-rename');
        assert.equal(next.value, 'INT. NEW SCENE - DAY');
        assert.equal(next.closest('.scene-group'), doc.querySelectorAll('.scene-group')[3]);
        next.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await settle();
        assert.equal(doc.querySelector('.inline-rename'), null, 'Esc stops');
        assert.deepEqual(titles(), ['INT. LAB', 'EXT. ROOF', 'INT. KITCHEN - NIGHT'], 'and takes the scene it started away');
    });

    test('the name field of a new shot is there before the server answers (issue #475)', async () => {
        // Hold the save until the test lets it through
        let release;
        const held = new Promise((resolve) => { release = resolve; });
        const request = window.apiRequest;
        window.apiRequest = async (endpoint, options = {}) => {
            if (options.method === 'PUT') await held;
            return request(endpoint, options);
        };
        const adding = window.addShotToScene(4);
        await new Promise((resolve) => setImmediate(resolve));
        const input = doc.querySelector('.scene-group:nth-child(2) .shot-card .inline-rename');
        assert.ok(input, 'the field is open on the new card');
        assert.equal(api.cards.length, 4, 'and nothing is saved yet');
        release();
        await adding;
        assert.equal(api.cards.length, 5);
        assert.equal(doc.querySelector('.shot-card[data-card-id="5"] .inline-rename').value, 'WIDE SHOT', 'the field moved to the saved card');
    });

    test('Enter on a new shot saves its name and starts the next in the same scene', async () => {
        await window.addShotToScene(4);
        const input = doc.querySelector('.inline-rename');
        input.value = 'DRONE OVER ROOF';
        input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        await settle();
        const shots = api.cards.filter(c => c.parent_card_id === 4).map(c => c.title);
        assert.deepEqual(shots, ['DRONE OVER ROOF', 'WIDE SHOT']);
        const next = doc.querySelector('.inline-rename');
        assert.equal(next.closest('.shot-card'), doc.querySelectorAll('.scene-group')[1].querySelectorAll('.shot-card')[1]);
        // One save for the name and the next shot together
        assert.equal(api.requests.filter(r => r.method === 'PUT').length, 2);
    });

    test('a new shot is named on its card; Esc keeps the starting title', async () => {
        await window.addShotToScene(4);
        const input = doc.querySelector('.shot-card[data-card-id="5"] .shot-card-title .inline-rename');
        assert.equal(input.value, 'WIDE SHOT');
        input.value = 'Something else';
        input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await settle();
        assert.equal(api.cards.find(c => c.id === 5).title, 'WIDE SHOT');
        assert.equal(doc.querySelector('.inline-rename'), null);
        // Only the save that added the shot to the script
        assert.deepEqual(api.requests.filter(r => r.method === 'PUT').map(r => r.endpoint), ['/api/script/storyboards/7/markdown']);
    });

    test('renaming a scene saves when the field is left', async () => {
        const input = window.editSceneTitle(1);
        input.value = 'INT. LAB - LATER';
        input.dispatchEvent(new window.Event('blur'));
        await settle();
        assert.equal(api.cards.find(c => c.id === 1).title, 'INT. LAB - LATER');
    });

    test('a title being typed survives the cards being redrawn', async () => {
        const input = window.editSceneTitle(1);
        input.value = 'INT. LAB - NIG';
        await window.loadCards(true);
        const again = doc.querySelector('.scene-marker[data-scene-id="1"] .inline-rename');
        assert.notEqual(again, input);
        assert.equal(again.value, 'INT. LAB - NIG');
        assert.equal(window.document.activeElement, again);
        assert.equal(api.requests.filter(r => r.method === 'PUT').length, 0);
        again.value = 'INT. LAB - NIGHT';
        again.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        await settle();
        assert.equal(api.cards.find(c => c.id === 1).title, 'INT. LAB - NIGHT');
    });

    const puts = () => api.requests.filter(r => r.method === 'PUT');
    const script = () => doc.getElementById('markdown-editor').value;

    test('a shot leaves the script and the storyboard at once and is deleted when the Undo time is up', async () => {
        await window.deleteCardDirect(2);
        assert.deepEqual(shotIds(), [3]);
        assert.doesNotMatch(script(), /Hello/, 'its text is out of the script on screen too');
        assert.deepEqual(puts(), [], 'nothing is saved while Undo is offered');
        assert.equal(doc.querySelector('.undo-toast span').textContent, 'Shot deleted');
        await window.finishPendingUndoToasts();
        assert.equal(puts().length, 1, 'the script is saved without it');
        assert.deepEqual(api.cards.map(c => c.id), [1, 3, 4], 'which deletes the card');
        assert.deepEqual(shotIds(), [3]);
    });

    test('Undo puts the shot back where it was and nothing is saved', async () => {
        const before = script();
        await window.deleteCardDirect(2);
        doc.querySelector('.undo-toast button').click();
        await settle();
        assert.equal(script(), before);
        assert.deepEqual(shotIds(), [2, 3], 'the same card, with its picture');
        assert.deepEqual(deletes(), []);
        assert.deepEqual(api.cards.map(c => c.id), [1, 2, 3, 4]);
    });

    test('typing while Undo is offered waits, then saves with the shot gone', async () => {
        await window.deleteCardDirect(2);
        const editor = doc.getElementById('markdown-editor');
        editor.value += '\nMore words.\n';
        editor.dispatchEvent(new window.Event('input', { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 1100));
        assert.deepEqual(puts(), [], 'the save waits for the toast');
        await window.finishPendingUndoToasts();
        await settle();
        assert.match(api.script, /More words/);
        assert.doesNotMatch(api.script, /Hello/);
        assert.ok(!api.cards.some(c => c.id === 2), 'the shot is deleted');
        assert.ok(api.cards.some(c => c.id === 3), 'and its neighbour kept');
    });

    test('a hidden shot stays hidden when the cards reload, and leaves the script once deleted', async () => {
        await window.deleteCardDirect(2);
        await window.loadCards(true);
        assert.deepEqual(shotIds(), [3]);
        await window.finishPendingUndoToasts();
        assert.doesNotMatch(script(), /Hello/);
    });

    test('Enter on a shot added between two starts the next one straight after it', async () => {
        await window.addShotToScene(1, { after: 2 });
        const input = doc.querySelector('.inline-rename');
        input.value = 'test';
        input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        await settle();
        const titles = () => [...doc.querySelectorAll('.scene-group')[0].querySelectorAll('.shot-card-title')].map(el => el.firstChild?.textContent?.trim() || el.querySelector('input')?.value);
        assert.deepEqual(titles(), ['WIDE', 'test', 'Wide shot', 'CLOSE']);
        assert.equal(doc.querySelector('.inline-rename').closest('.shot-card'), doc.querySelectorAll('.scene-group')[0].querySelectorAll('.shot-card')[2]);
    });

    test('clicking away from the shot Enter started, unnamed, takes it away', async () => {
        await window.addShotToScene(1, { after: 2 });
        const input = doc.querySelector('.inline-rename');
        input.value = 'test';
        input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        await settle();
        doc.querySelector('.inline-rename').dispatchEvent(new window.Event('blur'));
        await settle();
        assert.equal(doc.querySelector('.inline-rename'), null);
        assert.deepEqual(api.cards.filter(c => c.parent_card_id === 1).map(c => c.title), ['WIDE', 'test', 'CLOSE']);
    });

    test('Enter again on the shot Enter started, unnamed, stops there', async () => {
        await window.addShotToScene(4);
        const input = doc.querySelector('.inline-rename');
        input.value = 'DRONE';
        input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        await settle();
        doc.querySelector('.inline-rename').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        await settle();
        assert.equal(doc.querySelector('.inline-rename'), null);
        assert.deepEqual(api.cards.filter(c => c.parent_card_id === 4).map(c => c.title), ['DRONE']);
    });

    test('a shot just named keeps its name when you click away', async () => {
        await window.addShotToScene(4);
        doc.querySelector('.inline-rename').dispatchEvent(new window.Event('blur'));
        await settle();
        assert.deepEqual(api.cards.filter(c => c.parent_card_id === 4).map(c => c.title), ['WIDE SHOT'], 'the shot you asked for stays');
    });

    test('a scene with shots asks first, naming the scene and how many shots go', async () => {
        const deleting = window.deleteScene(1);
        await settle();
        const dialog = doc.getElementById('app-dialog');
        assert.equal(dialog.querySelector('#app-dialog-title').textContent, 'Delete scene 1 and its 2 shots?');
        assert.equal(dialog.querySelector('#app-dialog-text').textContent, 'INT. LAB');
        dialog.querySelector('#app-dialog-confirm').click();
        await deleting;
        assert.deepEqual(deletes(), [2, 3, 1]);
        assert.equal(doc.querySelector('.undo-toast'), null);
    });

    test('cancelling keeps the scene', async () => {
        const deleting = window.deleteScene(1);
        await settle();
        doc.querySelector('#app-dialog [data-bs-dismiss="modal"]').click();
        await deleting;
        assert.deepEqual(deletes(), []);
    });

    test('an empty scene goes at once, with Undo', async () => {
        await window.deleteScene(4);
        assert.equal(doc.getElementById('app-dialog'), null);
        assert.equal(doc.querySelector('.scene-marker[data-scene-id="4"]'), null);
        assert.equal(doc.querySelector('.undo-toast span').textContent, 'Scene deleted');
    });

    test('counts the shots a character speaks in', () => {
        assert.equal(window.characterShotCount('Kev'), 1);
        assert.equal(window.characterShotCount('K.'), 0);
        assert.equal(window.characterShotCount('Sam'), 0);
    });
});

describe('no browser boxes', () => {
    test('scripts and pages never call alert, confirm or prompt', () => {
        const fs = require('node:fs');
        const path = require('node:path');
        const root = path.resolve(__dirname, '..', '..', 'app');
        const files = [
            ...fs.readdirSync(path.join(root, 'static', 'js'), { recursive: true }).filter(f => f.endsWith('.js')).map(f => path.join(root, 'static', 'js', f)),
            ...fs.readdirSync(path.join(root, 'templates'), { recursive: true })
                .filter(f => f.endsWith('.html')).map(f => path.join(root, 'templates', f)),
        ];
        const found = files.flatMap(file => fs.readFileSync(file, 'utf8').split('\n')
            .filter(line => /(^|[^.\w])(alert|confirm|prompt)\(/.test(line))
            .map(line => `${path.basename(file)}: ${line.trim()}`));
        assert.deepEqual(found, []);
    });
});
