const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, fakeBootstrap } = require('./helpers');

const READY = { id: 7, storyboard_id: 3, title: 'Rough cut', status: 'ready', progress: 100, size_bytes: 10, received_bytes: 10, chunk_size: 4, open_notes: 0 };

async function loadEditPage({ cuts = [], role = 'owner', exportStep = { auto: 'fcpxml_exported', status: 'todo' }, checklist = { items: [], count: 0 }, fail = null } = {}) {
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
    const requests = [];
    window.apiRequest = async (endpoint, options = {}) => {
        requests.push([options.method || 'GET', endpoint, options.body ? JSON.parse(options.body) : null]);
        if (fail && endpoint === fail) throw new Error('No.');
        if (endpoint === '/api/storyboards/3/edit-checklist') return checklist;
        if (endpoint === '/api/storyboards/3') return { id: 3, title: 'Launch film', role };
        if (endpoint === '/api/storyboards/3/cuts') return cuts;
        if (endpoint === '/api/storyboards/3/steps?include_hidden=true') return { steps: exportStep ? [exportStep] : [] };
        return null;
    };
    await window.initCutsPage();
    await window.initEditStage();
    return { window, doc: window.document, flashes, opened, requests, setChecklist: (c) => { checklist = c; } };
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

const ITEMS = {
    items: [
        { kind: 'note', id: 4, label: 'Louder here', detail: 'Rough cut at 1:07 · Sam', url: '/cuts/7' },
        { kind: 'pickup', id: 9, label: 'Close up', detail: 'Out of focus', url: '/storyboards/3/shoot' },
    ],
    count: 2,
};

describe('the Edit checklist (issue 436)', () => {
    test('hidden while there is nothing left to do', async () => {
        const { doc } = await loadEditPage();
        assert.equal(doc.getElementById('edit-checklist').hidden, true);
    });

    test('lists notes and pickups, each linking to its place', async () => {
        const { doc } = await loadEditPage({ checklist: ITEMS });
        assert.equal(doc.getElementById('edit-checklist').hidden, false);
        assert.equal(doc.getElementById('edit-checklist-count').textContent, '(2)');
        const rows = [...doc.querySelectorAll('.edit-checklist-item')];
        assert.equal(rows.length, 2);
        assert.equal(rows[0].querySelector('a').getAttribute('href'), '/cuts/7');
        assert.match(rows[0].querySelector('.edit-checklist-detail').textContent, /Note · Rough cut at 1:07 · Sam/);
        assert.match(rows[1].querySelector('.edit-checklist-detail').textContent, /Pickup · Out of focus/);
        assert.equal(rows[0].querySelector('input').getAttribute('aria-label'), 'Mark done: Louder here');
    });

    test('ticking a note marks it done, and a pickup marks the shot filmed', async () => {
        const { window, doc, requests, setChecklist } = await loadEditPage({ checklist: ITEMS });
        setChecklist({ items: [ITEMS.items[1]], count: 1 });
        await window.tickChecklistItem(ITEMS.items[0], doc.querySelector('.edit-checklist-item input'));
        assert.ok(requests.some(([m, e, b]) => m === 'POST' && e === '/api/video-notes/4/resolve' && b.resolution === 'done'));
        assert.equal(doc.querySelectorAll('.edit-checklist-item').length, 1);
        await window.tickChecklistItem(ITEMS.items[1], doc.querySelector('.edit-checklist-item input'));
        assert.ok(requests.some(([m, e, b]) => m === 'PUT' && e === '/api/storyboards/3/cards/9' && b.shot_status === 'filmed'));
    });

    test('a failed tick unticks the box and says so', async () => {
        const { window, doc, flashes } = await loadEditPage({ checklist: ITEMS, fail: '/api/video-notes/4/resolve' });
        const box = doc.querySelector('.edit-checklist-item input');
        box.checked = true;
        await window.tickChecklistItem(ITEMS.items[0], box);
        assert.equal(box.checked, false);
        assert.equal(box.disabled, false);
        assert.match(flashes[0][1], /^Couldn't tick that off\./);
    });

    test('a viewer sees the list without tick boxes', async () => {
        const { doc } = await loadEditPage({ checklist: ITEMS, role: 'viewer' });
        assert.equal(doc.querySelectorAll('.edit-checklist-item input').length, 0);
    });

    test('the list goes when it cannot be read', async () => {
        const { doc } = await loadEditPage({ checklist: ITEMS, fail: '/api/storyboards/3/edit-checklist' });
        assert.equal(doc.getElementById('edit-checklist').hidden, true);
    });
});
