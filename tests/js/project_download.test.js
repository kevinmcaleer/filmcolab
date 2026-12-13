// Download as notes (issue #462)
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage } = require('./helpers');

async function load(response) {
    const window = await loadPage({
        template: 'storyboards.html',
        scripts: ['app.js', 'project_download.js'],
        setup: (w) => w.localStorage.setItem('auth_token', 'test-token'),
    });
    window.storyboardId = 7;
    const calls = [];
    window.fetch = async (url, options) => { calls.push([url, options.headers.Authorization]); return response; };
    window.URL.createObjectURL = () => 'blob:zip';
    window.URL.revokeObjectURL = () => {};
    const flashes = [];
    window.showFlashMessage = (message) => flashes.push(message);
    return { window, calls, flashes };
}

describe('download as notes', () => {
    test('fetches the zip with the token and saves it under its own name', async () => {
        const headers = new Map([['content-disposition', `attachment; filename="Grover _.zip"; filename*=UTF-8''Grover%20%F0%9F%A4%96.zip`]]);
        const { window, calls } = await load({ ok: true, headers: { get: (k) => headers.get(k) }, blob: async () => 'zip' });
        let saved = null;
        window.HTMLAnchorElement.prototype.click = function () { saved = this.download; };
        await window.downloadProjectNotes();
        assert.deepEqual(calls, [['/api/storyboards/7/download/notes', 'Bearer test-token']]);
        assert.equal(saved, 'Grover 🤖.zip');
    });

    test('a refusal is shown', async () => {
        const { window, flashes } = await load({ ok: false, headers: { get: () => null } });
        await window.downloadProjectNotes();
        assert.deepEqual(flashes, ["Couldn't make the notes. Try again."]);
    });
});

describe('Download as notes on the project page', () => {
    test('fetches the download code only when asked', () => {
        const fs = require('node:fs');
        const path = require('node:path');
        const page = fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'templates', 'storyboard_detail.html'), 'utf8');
        assert.ok(!page.includes('project_download.js'), 'not loaded with the page');
        assert.match(page, /data-page-action="downloadNotesFolder"/);
        const detail = fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'static', 'js', 'storyboard_detail.js'), 'utf8');
        assert.match(detail, /\/static\/js\/project_download\.js/);
    });
});
