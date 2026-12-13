const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { isPictureFile, pictureFromTransfer, pictureProblem, CARD_PICTURE_MAX_BYTES } = require('../../app/static/js/card_pictures.js');
const { loadStoryboardPage } = require('./storyboard_page');

describe('your own picture on a shot (issue 329): files', () => {
    const png = { type: 'image/png', size: 1000, name: 'shot.png' };

    test('takes the first picture from a paste or a drop', () => {
        assert.equal(pictureFromTransfer({ files: [{ type: 'text/plain' }, png] }), png);
        const fromItem = { type: 'image/jpeg' };
        assert.equal(pictureFromTransfer({ files: [], items: [{ kind: 'string', type: 'text/plain' }, { kind: 'file', type: 'image/jpeg', getAsFile: () => fromItem }] }), fromItem);
        assert.equal(pictureFromTransfer({ files: [{ type: 'application/pdf' }], items: [] }), null);
        assert.equal(pictureFromTransfer(null), null);
    });

    test('says what is wrong before sending', () => {
        assert.equal(isPictureFile(png), true);
        assert.equal(pictureProblem(png), null);
        assert.match(pictureProblem({ type: 'application/pdf', size: 10 }), /JPEG, PNG/);
        assert.match(pictureProblem({ type: 'image/png', size: CARD_PICTURE_MAX_BYTES + 1 }), /too big/);
    });
});

describe('your own picture on a shot (issue 329): the page', () => {
    async function page() {
        const loaded = await loadStoryboardPage();
        const { window } = loaded;
        window.URL.createObjectURL = () => 'blob:local-picture';
        window.URL.revokeObjectURL = () => {};
        // Scripts load after DOMContentLoaded here, so start what the page would
        window.initThumbnailEditor();
        window.initCardPictures();
        const sent = [];
        window.fetch = async (url, options) => {
            sent.push({ url, method: options.method, body: options.body, auth: options.headers.Authorization });
            return { ok: true, json: async () => ({ id: 5, picture_url: '/api/pictures/pictures/7/5-a.jpg?e=1&s=x' }) };
        };
        const deletes = [];
        const request = window.apiRequest;
        window.apiRequest = (endpoint, options = {}) => {
            if (endpoint.endsWith('/picture') && options.method === 'DELETE') { deletes.push(endpoint); return Promise.resolve({}); }
            return request(endpoint, options);
        };
        return { ...loaded, sent, deletes };
    }

    test('a shot with a picture draws it in place of the layers', async () => {
        const { window } = await page();
        const svg = window.shotThumbnailSvg({ title: 'Servo', camera_direction: 'TOP DOWN', picture_url: '/api/pictures/x.jpg?e=1&s=a&b' }, { label: 'Shot 1' });
        assert.match(svg, /<image href="\/api\/pictures\/x\.jpg\?e=1&amp;s=a&amp;b"/);
        assert.match(svg, /aria-label="Shot 1"/);
        assert.doesNotMatch(svg, /th-layer-subject/);
        assert.match(window.shotThumbnailSvg({ title: 'Servo', camera_direction: 'TOP DOWN' }), /th-layer/);
    });

    test('the editor offers your own picture, and a chosen one is sent when the shot is saved', async () => {
        const { window, sent } = await page();
        const doc = window.document;
        window.resetThumbnailEditor({ id: 5, title: 'Servo', camera_direction: 'TOP DOWN' });
        window.openThumbnailPanel();
        const choose = doc.querySelector('#thumbnail-controls [data-action="choose-picture"]');
        assert.match(choose.textContent, /Use your own picture/);
        assert.match(doc.getElementById('thumbnail-controls').textContent, /paste a screenshot/);
        assert.ok(doc.querySelector('.thumbnail-layers'));

        const file = new window.File(['x'], 'bench.jpg', { type: 'image/jpeg' });
        window.useThumbnailPicture(file);
        assert.match(doc.getElementById('thumbnail-panel-preview').innerHTML, /blob:local-picture/);
        assert.equal(doc.querySelector('.thumbnail-layers'), null);
        assert.match(doc.getElementById('thumbnail-controls').textContent, /Remove picture/);
        assert.equal(doc.getElementById('thumbnail-custom-badge').classList.contains('d-none'), false);
        assert.equal(sent.length, 0, 'nothing goes until Save');

        await window.saveThumbnailPicture(5);
        assert.equal(sent.length, 1);
        assert.equal(sent[0].method, 'PUT');
        assert.match(sent[0].url, /\/api\/storyboards\/\d+\/cards\/5\/picture$/);
        assert.equal(sent[0].auth, 'Bearer test-token');
        assert.equal(sent[0].body.get('file').name, 'bench.jpg');
    });

    test('removing a saved picture brings the drawing back and is sent on Save; Reset removes it too', async () => {
        const { window, deletes } = await page();
        const doc = window.document;
        const card = { id: 5, title: 'Servo', camera_direction: 'TOP DOWN', picture_url: '/api/pictures/p.jpg' };
        window.resetThumbnailEditor(card);
        assert.match(doc.getElementById('card-thumbnail-preview').innerHTML, /p\.jpg/);
        window.openThumbnailPanel();
        doc.querySelector('#thumbnail-controls [data-action="remove-picture"]').click();
        assert.doesNotMatch(doc.getElementById('card-thumbnail-preview').innerHTML, /p\.jpg/);
        assert.ok(doc.querySelector('.thumbnail-layers'));
        await window.saveThumbnailPicture(5);
        assert.deepEqual(deletes.length, 1);

        window.resetThumbnailEditor(card);
        window.resetThumbnail();
        assert.doesNotMatch(doc.getElementById('card-thumbnail-preview').innerHTML, /p\.jpg/);
    });

    test('a picture pasted in the dialog is taken; a paste of text is left alone', async () => {
        const { window } = await page();
        const doc = window.document;
        window.resetThumbnailEditor({ id: 5, title: 'Servo' });
        const modal = doc.getElementById('cardEditorModal');
        const paste = (clipboardData) => {
            const event = new window.Event('paste', { bubbles: true, cancelable: true });
            event.clipboardData = clipboardData;
            modal.dispatchEvent(event);
            return event;
        };
        assert.equal(paste({ files: [], items: [{ kind: 'string', type: 'text/plain' }] }).defaultPrevented, false);
        const file = new window.File(['x'], 'shot.png', { type: 'image/png' });
        assert.equal(paste({ files: [file], items: [] }).defaultPrevented, true);
        assert.match(doc.getElementById('card-thumbnail-preview').innerHTML, /blob:local-picture/);
    });

    test('a picture pasted on the board goes to the shot under the pointer', async () => {
        const { window, sent } = await page();
        const doc = window.document;
        window.eval(`storyboard = { id: 7, title: 'Test' }; cards = [{ id: 9, card_type: 'shot', title: 'Hook' }]`);
        const board = doc.getElementById('scenes-container');
        board.innerHTML = '<div class="shot-card" data-card-id="9"><div class="shot-card-image"></div></div>';
        const card = board.querySelector('.shot-card');
        card.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }));
        const event = new window.Event('paste', { bubbles: true, cancelable: true });
        event.clipboardData = { files: [new window.File(['x'], 'screen.png', { type: 'image/png' })], items: [] };
        doc.body.dispatchEvent(event);
        assert.equal(event.defaultPrevented, true);
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.equal(sent.length, 1);
        assert.match(sent[0].url, /\/cards\/9\/picture$/);
    });

    test('a paste in the script editor is left to the editor', async () => {
        const { window, sent } = await page();
        const doc = window.document;
        const editor = doc.getElementById('markdown-editor');
        const event = new window.Event('paste', { bubbles: true, cancelable: true });
        event.clipboardData = { files: [new window.File(['x'], 'screen.png', { type: 'image/png' })], items: [] };
        editor.dispatchEvent(event);
        assert.equal(event.defaultPrevented, false);
        assert.equal(sent.length, 0);
    });
});
