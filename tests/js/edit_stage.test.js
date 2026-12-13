const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, fakeBootstrap } = require('./helpers');

const READY = { id: 7, storyboard_id: 3, title: 'Rough cut', status: 'ready', progress: 100, size_bytes: 10, received_bytes: 10, chunk_size: 4, open_notes: 0 };

async function loadEditPage({ cuts = [], role = 'owner', exportStep = { auto: 'fcpxml_exported', status: 'todo' } } = {}) {
    const window = await loadPage({
        template: 'edit.html',
        context: { storyboard_id: 3 },
        url: 'http://localhost/storyboards/3/edit',
        scripts: ['app.js', 'dialogs.js', 'cuts.js', 'edit_stage.js'],
        setup: (w) => w.localStorage.setItem('auth_token', 'test-token'),
    });
    const flashes = [];
    const opened = [];
    window.bootstrap = fakeBootstrap(window);
    window.showFlashMessage = (message, type) => flashes.push([type, message]);
    window.open = (...args) => opened.push(args);
    window.apiRequest = async (endpoint) => {
        if (endpoint === '/api/storyboards/3') return { id: 3, title: 'Launch film', role };
        if (endpoint === '/api/storyboards/3/cuts') return cuts;
        if (endpoint === '/api/storyboards/3/steps?include_hidden=true') return { steps: exportStep ? [exportStep] : [] };
        return null;
    };
    await window.initCutsPage();
    await window.initEditStage();
    return { window, doc: window.document, flashes, opened };
}

const primary = (el) => el.classList.contains('btn-primary');

describe('what to do next on the Edit page (issue 432)', () => {
    test('editNextStep: export first, then upload, then open notes', async () => {
        const { window } = await loadEditPage();
        assert.equal(window.editNextStep({ cuts: [], exported: false }).key, 'export');
        assert.equal(window.editNextStep({ cuts: [], exported: true }).key, 'upload');
        assert.equal(window.editNextStep({ cuts: [READY], exported: true }), null);
        const noted = { ...READY, open_notes: 2 };
        const next = window.editNextStep({ cuts: [READY, noted], exported: false });
        assert.equal(next.key, 'notes');
        assert.equal(next.text, '2 open notes on "Rough cut".');
    });

    test('with nothing sent yet the export is the primary button', async () => {
        const { doc } = await loadEditPage();
        assert.equal(doc.getElementById('edit-next').hidden, false);
        assert.match(doc.getElementById('edit-next-text').textContent, /Send the shots to Final Cut Pro/);
        assert.ok(primary(doc.getElementById('edit-export-button')));
        assert.ok(!primary(doc.getElementById('cut-upload-button')));
        assert.equal(doc.getElementById('edit-fcp-state').textContent, 'Not sent to Final Cut Pro yet.');
    });

    test('after an export the upload is the primary button', async () => {
        const { doc } = await loadEditPage({ exportStep: { auto: 'fcpxml_exported', status: 'done', completed_at: '2026-12-10T10:00:00Z' } });
        assert.match(doc.getElementById('edit-next-text').textContent, /upload it here as a cut/);
        assert.ok(primary(doc.getElementById('cut-upload-button')));
        assert.ok(!primary(doc.getElementById('edit-export-button')));
        assert.match(doc.getElementById('edit-fcp-state').textContent, /^Sent to Final Cut Pro on /);
    });

    test('a cut with open notes links to them', async () => {
        const { doc } = await loadEditPage({ cuts: [{ ...READY, open_notes: 1 }] });
        assert.match(doc.getElementById('edit-next-text').textContent, /1 open note on "Rough cut"/);
        assert.equal(doc.querySelector('#edit-next-text a').getAttribute('href'), '/cuts/7');
        assert.match(doc.querySelector('.cut-status').textContent, /1 open note$/);
    });

    test('nothing to say once a cut is up and its notes are done', async () => {
        const { doc } = await loadEditPage({ cuts: [READY] });
        assert.equal(doc.getElementById('edit-next').hidden, true);
    });

    test('a viewer can export but not upload', async () => {
        const { doc } = await loadEditPage({ role: 'viewer', exportStep: { auto: 'fcpxml_exported', status: 'done' } });
        assert.equal(doc.getElementById('cut-upload-button').hidden, true);
        assert.ok(primary(doc.getElementById('edit-export-button')));
    });

    test('the page is titled Edit and the companion opens in a narrow window', async () => {
        const { doc, opened } = await loadEditPage();
        assert.equal(doc.title, 'Edit - Launch film - FilmColab');
        doc.getElementById('edit-companion-button').click();
        assert.equal(opened[0][0], '/storyboards/3/companion');
    });
});

describe('the Final Cut Pro download', () => {
    test('downloads the zip and reads the steps again', async () => {
        const { window, flashes } = await loadEditPage();
        let fetched = null;
        window.fetch = async (url) => {
            fetched = url;
            return { ok: true, headers: { get: () => 'attachment; filename="Launch_fcpxml.zip"' }, blob: async () => new window.Blob(['x']) };
        };
        window.URL.createObjectURL = () => 'blob:x';
        window.URL.revokeObjectURL = () => {};
        let refreshed = false;
        window.refreshStageBar = () => { refreshed = true; };
        await window.downloadFinalCutFile();
        assert.equal(fetched, '/api/export/storyboards/3/fcpxml');
        assert.equal(flashes[0][0], 'success');
        assert.ok(refreshed);
    });

    test('says so when the export fails', async () => {
        const { window, flashes } = await loadEditPage();
        window.fetch = async () => ({ ok: false, headers: { get: () => null } });
        await window.downloadFinalCutFile();
        assert.deepEqual(flashes[0], ['danger', "Couldn't build the Final Cut Pro file. Try again."]);
        assert.equal(window.document.getElementById('edit-export-button').disabled, false);
    });

    test('downloadName falls back to a plain name', async () => {
        const { window } = await loadEditPage();
        assert.equal(window.downloadName({ headers: { get: () => null } }), 'project_fcpxml.zip');
    });
});
