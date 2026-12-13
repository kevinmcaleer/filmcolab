const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { loadStoryboardPage, STORYBOARD_ID } = require('./storyboard_page');

// Viewers get a read-only storyboard page (Issue #138)
describe('view-only storyboard page', () => {
    let window;
    let api;
    let flashes;
    beforeEach(async () => {
        ({ window, api } = await loadStoryboardPage());
        flashes = [];
        window.showFlashMessage = (text, type) => flashes.push([type, text]);
    });

    async function loadAs(role) {
        const request = api.request.bind(api);
        window.apiRequest = async (endpoint, options = {}) => {
            if (endpoint === `/api/storyboards/${STORYBOARD_ID}` && (options.method || 'GET') === 'GET') {
                return { id: STORYBOARD_ID, title: 'Shared', role };
            }
            return request(endpoint, options);
        };
        await window.loadStoryboard();
    }

    const doc = () => window.document;
    const writes = () => api.requests.filter(r => r.method !== 'GET');

    test('a viewer sees View only and cannot type in the script or notes', async () => {
        await loadAs('viewer');
        assert.ok(doc().body.classList.contains('view-only'));
        assert.ok(!doc().getElementById('view-only-badge').classList.contains('d-none'));
        assert.equal(doc().getElementById('markdown-editor').readOnly, true);
        assert.equal(doc().getElementById('notes-textarea').readOnly, true);
    });

    test('an editor keeps the editable page', async () => {
        await loadAs('editor');
        assert.ok(!doc().body.classList.contains('view-only'));
        assert.ok(doc().getElementById('view-only-badge').classList.contains('d-none'));
        assert.equal(doc().getElementById('markdown-editor').readOnly, false);
    });

    test('a viewer gets no drag and drop', async () => {
        await loadAs('viewer');
        let created = 0;
        window.Sortable = class { constructor() { created++; } destroy() {} };
        api.cards.push({ id: 1, card_type: 'scene', title: 'Scene', parent_card_id: null, position: 0 });
        await window.loadCards(true);
        assert.equal(created, 0);
    });

    test('a viewer typing in the script sends no writes', async () => {
        await loadAs('viewer');
        window.initializeMarkdownEditor();
        const editor = doc().getElementById('markdown-editor');
        editor.value = '### NEW SCENE\n\n! WIDE\n';
        editor.dispatchEvent(new window.Event('input'));
        await new Promise(resolve => setTimeout(resolve, 1100));
        assert.deepEqual(writes(), []);
    });

    test('a viewer cannot open the card or character editors', async () => {
        await loadAs('viewer');
        let prompted = false;
        window.prompt = () => { prompted = true; return 'x'; };
        api.cards.push({ id: 1, card_type: 'scene', title: 'Scene', parent_card_id: null, position: 0 });
        await window.loadCards(true);
        window.editSceneTitle(1);
        await window.editCard(1);
        window.editCharacterModal(1);
        assert.equal(prompted, false);
        assert.equal(doc().getElementById('card-id').value, '');
    });

    // Notes are kept in the script (issue #27), so they save, and fail, as the script does
    test('an editor\'s note goes into the script; a viewer\'s goes nowhere', async () => {
        await loadAs('viewer');
        await window.loadCards(true);
        window.initializeNotesSave();
        const notes = doc().getElementById('notes-textarea');
        notes.value = 'Bring a tripod';
        notes.dispatchEvent(new window.Event('input'));
        assert.doesNotMatch(doc().getElementById('markdown-editor').value, /tripod/);

        await loadAs('editor');
        notes.dispatchEvent(new window.Event('input'));
        assert.match(doc().getElementById('markdown-editor').value, /\/\/ Notes\n\/\/ Bring a tripod/);
    });
});
