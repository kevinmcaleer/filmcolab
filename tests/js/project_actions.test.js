const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage } = require('./helpers');
const { loadStoryboardPage, STORYBOARD_ID } = require('./storyboard_page');

// Bootstrap's modal API, recording which modals were shown and hidden
function fakeBootstrap() {
    const events = [];
    const instance = (el) => ({
        show: () => events.push(['show', el.id]),
        hide: () => events.push(['hide', el.id]),
    });
    return { events, Modal: { getOrCreateInstance: instance, getInstance: instance } };
}

const OWNED = { id: 1, title: 'Robot build', description: 'Episode 3', role: 'owner', created_at: '2026-10-01T00:00:00Z' };
const SHARED = { id: 2, title: 'Kev\'s review', description: null, role: 'editor', created_at: '2026-10-02T00:00:00Z' };

async function loadChooser(storyboards = [OWNED, SHARED]) {
    const bootstrap = fakeBootstrap();
    const window = await loadPage({
        template: 'storyboards.html',
        url: 'http://localhost/storyboards',
        scripts: ['app.js', 'project_actions.js', 'project_folders.js', 'storyboards.js'],
        stubs: { bootstrap },
        setup: (w) => w.localStorage.setItem('auth_token', 'test-token'),
    });
    const requests = [];
    let list = storyboards.map(sb => ({ ...sb }));
    window.apiRequest = async (endpoint, options = {}) => {
        const method = options.method || 'GET';
        const body = options.body ? JSON.parse(options.body) : null;
        requests.push([method, endpoint, body]);
        if (endpoint === '/api/folders') return { folders: [] };
        if (endpoint.startsWith('/api/storyboards?') || endpoint === '/api/storyboards') {
            const all = endpoint.includes('include_archived=true');
            return { storyboards: list.filter(sb => all || !sb.archived_at) };
        }
        const archive = endpoint.match(/\/api\/storyboards\/(\d+)\/(archive|unarchive)$/);
        if (archive) {
            const sb = list.find(x => x.id === Number(archive[1]));
            sb.archived_at = archive[2] === 'archive' ? '2026-10-24T22:00:00Z' : null;
            return { ...sb };
        }
        const id = Number(endpoint.split('/').pop());
        if (method === 'PUT') return { ...list.find(sb => sb.id === id), ...body };
        if (method === 'DELETE') {
            list = list.filter(sb => sb.id !== id);
            return null;
        }
        throw new Error(`Unexpected ${method} ${endpoint}`);
    };
    window.showFlashMessage = () => {};
    await window.loadStoryboards();
    return { window, doc: window.document, requests, bootstrap };
}

const card = (doc, id) => doc.querySelector(`.storyboard-card[data-storyboard-id="${id}"]`);

describe('project chooser', () => {
    test('owned projects have Rename and Delete; shared ones show the role instead', async () => {
        const { doc } = await loadChooser();
        assert.ok(card(doc, 1).querySelector('.storyboard-actions'));
        assert.equal(card(doc, 2).querySelector('.storyboard-actions'), null);
        assert.match(card(doc, 2).textContent, /editor/);
    });

    test('a project with no role (old API) gets no owner actions', async () => {
        const { window } = await loadChooser();
        assert.equal(window.canManageProject({ id: 3 }), false);
        assert.equal(window.canManageProject({ id: 3, role: 'owner' }), true);
    });

    test('Rename opens the modal filled in and updates the card without a reload', async () => {
        const { window, doc, requests, bootstrap } = await loadChooser();
        window.editStoryboardModal(1);
        const form = doc.getElementById('edit-project-form');
        assert.deepEqual(bootstrap.events, [['show', 'editProjectModal']]);
        assert.equal(form.elements.title.value, 'Robot build');
        assert.equal(form.elements.description.value, 'Episode 3');

        form.elements.title.value = '  Robot arm build ';
        await form.onsubmit(new window.Event('submit'));
        assert.deepEqual(requests.at(-1), ['PUT', '/api/storyboards/1', { title: 'Robot arm build', description: 'Episode 3' }]);
        assert.deepEqual(bootstrap.events.at(-1), ['hide', 'editProjectModal']);
        assert.match(card(doc, 1).querySelector('.card-title').textContent, /Robot arm build/);
        assert.equal(requests.filter(([, endpoint]) => endpoint.startsWith('/api/storyboards?')).length, 1, 'no reload');
    });

    test('a refused rename keeps the modal open and shows the reason', async () => {
        const { window, doc, bootstrap } = await loadChooser();
        window.apiRequest = async () => { throw new Error('Only the owner can do that'); };
        window.editStoryboardModal(1);
        await doc.getElementById('edit-project-form').onsubmit(new window.Event('submit'));
        assert.equal(doc.getElementById('edit-project-error').textContent, 'Only the owner can do that');
        assert.deepEqual(bootstrap.events, [['show', 'editProjectModal']]);
    });

    test('Delete asks in a modal naming the project, then refreshes the list', async () => {
        const { window, doc, requests, bootstrap } = await loadChooser();
        window.deleteStoryboardConfirm(1);
        assert.equal(doc.getElementById('delete-project-name').textContent, 'Robot build');
        assert.deepEqual(bootstrap.events, [['show', 'deleteProjectModal']]);
        assert.ok(!requests.some(([method]) => method === 'DELETE'), 'nothing deleted before confirming');

        await doc.getElementById('delete-project-confirm').onclick();
        assert.ok(requests.some(([method, endpoint]) => method === 'DELETE' && endpoint === '/api/storyboards/1'));
        assert.equal(card(doc, 1), null);
        assert.ok(card(doc, 2));
    });

    test('project titles are escaped in the card actions', async () => {
        const { doc } = await loadChooser([{ ...OWNED, title: '"><img src=x>' }]);
        assert.equal(doc.querySelector('img'), null);
    });
});

describe('archiving from the chooser', () => {
    const ARCHIVED = { id: 3, title: 'Finished', role: 'owner', archived_at: '2026-10-01T00:00:00Z', created_at: '2026-09-01T00:00:00Z' };

    test('archived projects are hidden until Show archived is on, then dimmed', async () => {
        const { window, doc, requests } = await loadChooser([OWNED, ARCHIVED]);
        assert.equal(card(doc, 3), null);
        await window.toggleShowArchived(true);
        assert.ok(requests.some(([, endpoint]) => endpoint === '/api/storyboards?page_size=100&include_archived=true'));
        assert.ok(card(doc, 3).classList.contains('storyboard-archived'));
        assert.match(card(doc, 3).textContent, /Archived/);
        assert.ok(!card(doc, 1).classList.contains('storyboard-archived'));
    });

    test('Archive on a card archives it and drops it from the list', async () => {
        const { window, doc, requests } = await loadChooser();
        assert.ok(card(doc, 1).querySelector('[title="Archive"]'));
        await window.archiveStoryboard(1, true);
        assert.ok(requests.some(([method, endpoint]) => method === 'POST' && endpoint === '/api/storyboards/1/archive'));
        assert.equal(card(doc, 1), null);
    });

    test('Unarchive brings it back', async () => {
        const { window, doc } = await loadChooser([ARCHIVED]);
        await window.toggleShowArchived(true);
        assert.ok(card(doc, 3).querySelector('[title="Unarchive"]'));
        await window.archiveStoryboard(3, false);
        await window.toggleShowArchived(false);
        assert.ok(card(doc, 3));
    });

    test('the delete dialog offers Archive instead, only for unarchived projects', async () => {
        const { window, doc, requests } = await loadChooser([OWNED, ARCHIVED]);
        window.deleteStoryboardConfirm(1);
        const archiveBtn = doc.getElementById('delete-project-archive');
        assert.ok(!archiveBtn.classList.contains('d-none'));
        await archiveBtn.onclick();
        assert.ok(requests.some(([method, endpoint]) => method === 'POST' && endpoint === '/api/storyboards/1/archive'));
        assert.ok(!requests.some(([method]) => method === 'DELETE'));
        assert.equal(card(doc, 1), null);

        await window.toggleShowArchived(true);
        window.deleteStoryboardConfirm(3);
        assert.ok(archiveBtn.classList.contains('d-none'));
    });
});

describe('editor Options menu', () => {
    let window;
    let api;
    beforeEach(async () => {
        ({ window, api } = await loadStoryboardPage());
        window.bootstrap = fakeBootstrap();
        window.showFlashMessage = () => {};
    });

    async function loadAs(role) {
        const request = api.request.bind(api);
        window.apiRequest = async (endpoint, options = {}) => {
            if (endpoint === `/api/storyboards/${STORYBOARD_ID}`) {
                if ((options.method || 'GET') === 'PUT') return { id: STORYBOARD_ID, role, ...JSON.parse(options.body) };
                return { id: STORYBOARD_ID, title: 'Old title', description: '', role };
            }
            return request(endpoint, options);
        };
        await window.loadStoryboard();
    }

    const hidden = (id) => window.document.getElementById(id).closest('li').classList.contains('d-none');

    test('collaborators do not see Edit Details, Archive or Delete', async () => {
        await loadAs('viewer');
        assert.ok(hidden('edit-project-item'));
        assert.ok(hidden('archive-project-item'));
        assert.ok(hidden('delete-project-item'));
    });

    test('Archive in the Options menu toggles to Unarchive', async () => {
        await loadAs('owner');
        const label = () => window.document.querySelector('#archive-project-item span').textContent;
        assert.equal(label(), 'Archive');
        window.apiRequest = async (endpoint, options) => {
            assert.equal(options.method, 'POST');
            return { archived_at: endpoint.endsWith('/archive') ? '2026-10-24T22:00:00Z' : null };
        };
        await window.toggleArchiveStoryboard();
        assert.equal(label(), 'Unarchive');
        await window.toggleArchiveStoryboard();
        assert.equal(label(), 'Archive');
    });

    test('Edit Details renames the project and the page title in place', async () => {
        await loadAs('owner');
        assert.ok(!hidden('edit-project-item'));
        window.editStoryboard();
        const form = window.document.getElementById('edit-project-form');
        assert.equal(form.elements.title.value, 'Old title');
        form.elements.title.value = 'New title';
        await form.onsubmit(new window.Event('submit'));
        assert.equal(window.document.getElementById('storyboard-title').textContent, 'New title');
    });
});
