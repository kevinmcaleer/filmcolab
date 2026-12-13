const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage } = require('./helpers');

const PROJECT = (id, extra = {}) => ({ id, title: `Project ${id}`, role: 'owner', folder_id: null, stage: 'script', created_at: '2026-10-01T00:00:00Z', ...extra });
const MANY = [1, 2, 3, 4, 5, 6, 7, 8].map(id => PROJECT(id));

async function loadChooser(storyboards, { prefs, fail = false } = {}) {
    const requests = [];
    const flashes = [];
    const window = await loadPage({
        template: 'storyboards.html',
        url: 'http://localhost/storyboards',
        scripts: ['app.js', 'dialogs.js', 'shot_kinds.js', 'shot_thumbnails.js', 'project_actions.js', 'project_folders.js', 'project_covers.js', 'storyboards.js'],
        stubs: { bootstrap: { Modal: { getOrCreateInstance: () => ({ show() {}, hide() {} }) } } },
        setup: (w) => {
            w.localStorage.setItem('auth_token', 'test-token');
            if (prefs) w.localStorage.setItem('project_chooser_prefs', JSON.stringify(prefs));
        },
    });
    window.showFlashMessage = (message) => flashes.push(message);
    window.apiRequest = async (endpoint, options = {}) => {
        requests.push([options.method || 'GET', endpoint, options.body ? JSON.parse(options.body) : null]);
        if (endpoint === '/api/folders') return { folders: [{ id: 10, name: 'Rover', parent_folder_id: null, position: 0 }] };
        if (endpoint.endsWith('/pin')) {
            if (fail) throw new Error('offline');
            return {};
        }
        return { storyboards: storyboards.map(sb => ({ ...sb })) };
    };
    window.readFolderPrefs();
    await window.loadStoryboards();
    const doc = window.document;
    const ids = (key) => [...doc.querySelectorAll(`[data-section="${key}"] .storyboard-card`)].map(c => Number(c.dataset.storyboardId));
    const titles = () => [...doc.querySelectorAll('.project-section-title')].map(h => h.textContent.trim());
    return { window, doc, requests, flashes, ids, titles };
}

describe('Home (issue #478)', () => {
    test('the page opens on Home, first in the rail', async () => {
        const { doc } = await loadChooser(MANY);
        assert.equal(doc.getElementById('folder-heading').textContent, 'Home');
        assert.match(doc.querySelector('#folder-tree .folder-row').textContent, /Home/);
        assert.ok(doc.querySelector('#folder-tree .folder-row').classList.contains('active'));
    });

    test('Home shows Pinned, then the five opened last, then the rest', async () => {
        const { ids, titles } = await loadChooser([PROJECT(1), PROJECT(2, { pinned: true }), ...MANY.slice(2)]);
        assert.deepEqual(titles(), ['Pinned', 'Recent', 'More projects']);
        assert.deepEqual(ids('pinned'), [2]);
        assert.deepEqual(ids('recent'), [1, 3, 4, 5, 6]);
        assert.deepEqual(ids('more'), [7, 8]);
    });

    test('with no pins and only a few projects there are no rows', async () => {
        const { doc, titles } = await loadChooser(MANY.slice(0, 4));
        assert.deepEqual(titles(), []);
        assert.equal(doc.querySelectorAll('#storyboards-container > .storyboard-card').length, 4);
    });

    test('a folder, and All projects, stay one plain grid', async () => {
        const { window, doc, titles } = await loadChooser([PROJECT(1, { pinned: true }), ...MANY.slice(1)]);
        window.selectFolder('all');
        assert.deepEqual(titles(), []);
        assert.equal(doc.querySelectorAll('#storyboards-container > .storyboard-card').length, 8);
        assert.ok(doc.getElementById('storyboards-container').classList.contains('project-grid'));
    });

    test('someone who chose All projects before still lands there', async () => {
        const { doc } = await loadChooser(MANY, { prefs: { selectedFolder: 'all' } });
        assert.equal(doc.getElementById('folder-heading').textContent, 'All projects');
    });
});

describe('pins (issue #478)', () => {
    test('the pin on a tile moves it to Pinned at once and tells the server', async () => {
        const { window, doc, requests, ids } = await loadChooser(MANY);
        const pin = doc.querySelector('.storyboard-card[data-storyboard-id="7"] .project-pin');
        assert.equal(pin.getAttribute('aria-pressed'), 'false');
        assert.equal(pin.getAttribute('aria-label'), 'Pin Project 7');
        const saving = window.togglePin(7);
        assert.deepEqual(ids('pinned'), [7]);
        await saving;
        assert.deepEqual(requests.at(-1), ['PUT', '/api/storyboards/7/pin', { pinned: true }]);
        const pinned = doc.querySelector('.storyboard-card[data-storyboard-id="7"] .project-pin');
        assert.ok(pinned.classList.contains('is-pinned'));
        assert.equal(pinned.getAttribute('aria-pressed'), 'true');
    });

    test('unpinning puts it back among the others', async () => {
        const { window, ids, requests } = await loadChooser([PROJECT(1, { pinned: true }), ...MANY.slice(1)]);
        await window.togglePin(1);
        assert.deepEqual(ids('pinned'), []);
        assert.deepEqual(requests.at(-1)[2], { pinned: false });
    });

    test('a project shared with you can be pinned too', async () => {
        const { doc } = await loadChooser([PROJECT(1, { role: 'editor' })]);
        assert.ok(doc.querySelector('.storyboard-card[data-storyboard-id="1"] .project-pin'));
    });

    test('the menu offers Pin to Home, or Unpin once pinned', async () => {
        const { doc } = await loadChooser([PROJECT(1), PROJECT(2, { pinned: true })]);
        const first = (id) => doc.querySelector(`.storyboard-card[data-storyboard-id="${id}"] .dropdown-item`).textContent.trim();
        assert.equal(first(1), 'Pin to Home');
        assert.equal(first(2), 'Unpin');
    });

    test('a pin the server refuses goes back and says so', async () => {
        const { window, ids, flashes } = await loadChooser(MANY, { fail: true });
        await window.togglePin(7);
        assert.deepEqual(ids('pinned'), []);
        assert.equal(flashes[0], 'Couldn\'t pin "Project 7". offline');
    });

    test('on Home a new project tile leads the Recent row', async () => {
        const { window, doc } = await loadChooser([PROJECT(1, { pinned: true }), ...MANY.slice(1)]);
        window.startNewProject();
        assert.equal(doc.querySelector('[data-section="recent"] .project-grid').firstElementChild.id, 'create-storyboard-form');
    });
});
