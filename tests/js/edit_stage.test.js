const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, fakeBootstrap } = require('./helpers');

const READY = { id: 7, storyboard_id: 3, title: 'Rough cut', status: 'ready', progress: 100, size_bytes: 10, received_bytes: 10, chunk_size: 4, open_notes: 0 };

async function loadEditPage({ cuts = [], role = 'owner', exportStep = { auto: 'fcpxml_exported', status: 'todo' }, checklist = { items: [], count: 0 }, footage = null, fail = null } = {}) {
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
        if (endpoint === '/api/storyboards/3/footage/summary') return footage;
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

const FOOTAGE = {
    has_summary: true, clip_count: 28, unsorted_count: 3, filmed_seconds: 12660, keeper_seconds: 250.4,
    covered: 2, partly: 1, not_found: 2, updated_at: '2026-12-20T10:00:00Z',
    scenes: [
        { card_id: 1, title: 'Hook', covered: 2, partly: 0, not_found: 0, takes: 5, keeper_seconds: 40.2, shots: [
            { card_id: 11, title: 'Hello', coverage: 'covered', takes: 3, keeper_seconds: 20 },
            { card_id: 12, title: 'Wave', coverage: 'covered', takes: 2, keeper_seconds: 20.2 },
        ] },
        { card_id: 2, title: 'Wiring', covered: 0, partly: 1, not_found: 2, takes: 1, keeper_seconds: 0, shots: [
            { card_id: 21, title: 'Pins', coverage: 'partly', takes: 1, keeper_seconds: 0 },
            { card_id: 22, title: 'Close up', coverage: 'not_found', takes: 0, keeper_seconds: 0 },
            { card_id: 23, title: 'Solder', coverage: 'not_found', takes: 0, keeper_seconds: 0 },
        ] },
    ],
};

describe('footage coverage from the Final Cut panel (issue 615)', () => {
    test('hidden until the panel has sent a summary', async () => {
        const none = await loadEditPage();
        assert.equal(none.doc.getElementById('edit-footage').hidden, true);
        const empty = await loadEditPage({ footage: { has_summary: false, scenes: [] } });
        assert.equal(empty.doc.getElementById('edit-footage').hidden, true);
        const failed = await loadEditPage({ footage: FOOTAGE, fail: '/api/storyboards/3/footage/summary' });
        assert.equal(failed.doc.getElementById('edit-footage').hidden, true);
    });

    test('shows the totals and each scene, naming the shots not found', async () => {
        const { doc } = await loadEditPage({ footage: FOOTAGE });
        assert.equal(doc.getElementById('edit-footage').hidden, false);
        const totals = doc.getElementById('edit-footage-totals').textContent;
        assert.match(totals, /^28 clips, 3 unsorted, 211:00 filmed, 4:10 of keepers\. Sorted in the Final Cut panel on /);
        const rows = [...doc.querySelectorAll('.edit-footage-item')];
        assert.equal(rows.length, 2);
        assert.equal(rows[0].querySelector('.edit-footage-scene').textContent, 'Hook');
        assert.equal(rows[0].querySelector('.edit-footage-detail').textContent, '2 of 2 shots covered · 0:40 of keepers');
        assert.equal(rows[0].querySelector('.edit-footage-missing'), null);
        assert.equal(rows[1].querySelector('.edit-footage-detail').textContent, '0 of 3 shots covered, 1 partly, 2 not found');
        assert.equal(rows[1].querySelector('.edit-footage-missing').textContent, 'Not found: Close up, Solder');
    });

    test('the next step points at shots with no footage, after open notes', async () => {
        const { window, doc } = await loadEditPage({ footage: FOOTAGE });
        assert.equal(window.footageShotsNotFound(FOOTAGE).length, 2);
        assert.equal(window.footageShotsNotFound(null).length, 0);
        assert.match(doc.getElementById('edit-next-text').textContent, /^No footage found for "Close up" and 1 more\. Film them/);
        const one = { ...FOOTAGE, scenes: [{ ...FOOTAGE.scenes[1], shots: FOOTAGE.scenes[1].shots.slice(0, 2) }] };
        const next = window.editNextStep({ cuts: [], exported: false, footage: one });
        assert.equal(next.key, 'footage');
        assert.equal(next.text, 'No footage found for "Close up". Film it, or file a clip under it in the Final Cut panel.');
        const noted = { ...READY, open_notes: 1 };
        assert.equal(window.editNextStep({ cuts: [noted], exported: true, footage: FOOTAGE }).key, 'notes');
        assert.equal(window.editNextStep({ cuts: [READY], exported: true, footage: FOOTAGE }), null);
        const covered = { ...FOOTAGE, scenes: [FOOTAGE.scenes[0]] };
        assert.equal(window.editNextStep({ cuts: [], exported: false, footage: covered }).key, 'export');
    });

    test('a shot with no footage is listed without a tick box', async () => {
        const checklist = { items: [{ kind: 'footage', id: 22, label: 'Close up', detail: 'No footage found · Wiring', url: '/storyboards/3/shoot' }], count: 1 };
        const { doc } = await loadEditPage({ checklist });
        const row = doc.querySelector('.edit-checklist-item');
        assert.equal(row.querySelector('input'), null);
        assert.match(row.querySelector('.edit-checklist-detail').textContent, /Footage · No footage found · Wiring/);
        assert.ok(row.querySelector('.bi-film'));
        assert.equal(row.querySelector('a').getAttribute('href'), '/storyboards/3/shoot');
    });
});
