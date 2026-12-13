const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage } = require('./helpers');

const PLAN = { account_type: 'pro', storyboard_limit: -1, storyboard_count: 1, can_create: true };
const PROJECT = { id: 1, title: 'Robot build', role: 'owner', folder_id: null, created_at: '2026-10-01T00:00:00Z' };

async function loadChooser({ storyboards = [PROJECT], url = 'http://localhost/storyboards', fail = false } = {}) {
    const requests = [];
    const window = await loadPage({
        template: 'storyboards.html',
        url,
        scripts: ['app.js', 'script_templates.js', 'dialogs.js', 'shot_kinds.js', 'shot_thumbnails.js', 'project_actions.js', 'project_folders.js', 'project_covers.js', 'storyboards.js'],
        stubs: { bootstrap: { Modal: { getOrCreateInstance: () => ({ show() {}, hide() {} }) } } },
        setup: (w) => w.localStorage.setItem('auth_token', 'test-token'),
    });
    const flashes = [];
    window.showFlashMessage = (message) => flashes.push(message);
    window.apiRequest = async (endpoint, options = {}) => {
        const method = options.method || 'GET';
        requests.push([method, endpoint, options.body ? JSON.parse(options.body) : null]);
        if (endpoint === '/api/folders') return { folders: [{ id: 10, name: 'Rover', parent_folder_id: null, position: 0 }] };
        if (endpoint === '/api/templates') return { templates: [{ key: 'tutorial', name: 'Tutorial', description: 'Hook, steps, recap' }] };
        if (method === 'POST' && endpoint === '/api/storyboards') {
            if (fail) throw new Error('offline');
            return { id: 99 };
        }
        return { storyboards, plan: { ...PLAN, storyboard_count: storyboards.length } };
    };
    await window.loadStoryboards();
    const doc = window.document;
    const press = (key, target = doc.body) => {
        const event = new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
        target.dispatchEvent(event);
        return event;
    };
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
    return { window, doc, requests, flashes, press, settle, form: doc.getElementById('create-storyboard-form'), title: doc.getElementById('storyboard-title') };
}

const posted = (requests) => requests.find(([method, endpoint]) => method === 'POST' && endpoint === '/api/storyboards');

describe('new project in place (issue #474)', () => {
    test('New project puts a name tile first in the grid, with the cursor in it', async () => {
        const { doc, form, title } = await loadChooser();
        assert.equal(form.hidden, true);
        doc.getElementById('new-storyboard-btn').dispatchEvent(new doc.defaultView.MouseEvent('click', { bubbles: true, cancelable: true }));
        assert.equal(form.hidden, false);
        assert.equal(doc.getElementById('storyboards-container').firstElementChild, form);
        assert.equal(doc.activeElement, title);
    });

    test('the N key opens it, but not while typing somewhere else', async () => {
        const { doc, form, press, window } = await loadChooser();
        const field = doc.createElement('input');
        doc.body.append(field);
        press('n', field);
        assert.equal(form.hidden, true);
        assert.ok(press('n').defaultPrevented);
        assert.equal(form.hidden, false);
    });

    test('Enter makes the project with the name and the chosen template', async () => {
        const { window, form, title, requests, settle, doc } = await loadChooser();
        window.startNewProject();
        await settle();
        title.value = '  Rover part 4  ';
        const tutorial = form.querySelector('input[name="template"][value="tutorial"]');
        tutorial.checked = true;
        tutorial.dispatchEvent(new window.Event('change', { bubbles: true }));
        assert.equal(doc.getElementById('new-project-template-name').textContent, 'Tutorial');
        form.dispatchEvent(new window.Event('submit', { cancelable: true }));
        await settle();
        assert.deepEqual(JSON.parse(JSON.stringify(posted(requests)[2])), { title: 'Rover part 4', template: 'tutorial', folder_id: null });
        assert.equal(window.localStorage.getItem('filmcolab.newProjectTemplate'), 'tutorial');
    });

    test('the template chosen last time is chosen again', async () => {
        const { window, form, settle, doc } = await loadChooser();
        window.localStorage.setItem('filmcolab.newProjectTemplate', 'tutorial');
        window.startNewProject();
        await settle(); await settle();
        assert.equal(form.querySelector('input[name="template"]:checked').value, 'tutorial');
        assert.equal(doc.getElementById('new-project-template-name').textContent, 'Tutorial');
    });

    test('a project made while a folder is open starts in that folder', async () => {
        const { window, form, title, requests, settle } = await loadChooser();
        window.selectFolder(10);
        window.startNewProject();
        title.value = 'Rover part 5';
        form.dispatchEvent(new window.Event('submit', { cancelable: true }));
        await settle();
        assert.equal(posted(requests)[2].folder_id, 10);
    });

    test('an empty name makes nothing, and Enter twice makes one project', async () => {
        const { window, form, title, requests, settle } = await loadChooser();
        window.startNewProject();
        title.value = '   ';
        form.dispatchEvent(new window.Event('submit', { cancelable: true }));
        await settle();
        assert.equal(posted(requests), undefined);
        title.value = 'Once';
        form.dispatchEvent(new window.Event('submit', { cancelable: true }));
        form.dispatchEvent(new window.Event('submit', { cancelable: true }));
        await settle();
        assert.equal(requests.filter(([method, endpoint]) => method === 'POST' && endpoint === '/api/storyboards').length, 1);
    });

    test('Esc puts the tile away and clears the name', async () => {
        const { window, form, title, press } = await loadChooser();
        window.startNewProject();
        title.value = 'Never mind';
        press('Escape', title);
        assert.equal(form.hidden, true);
        assert.equal(title.value, '');
    });

    test('the tile and what was typed survive the list being drawn again', async () => {
        const { window, doc, form, title } = await loadChooser();
        window.startNewProject();
        title.value = 'Half typed';
        window.renderStoryboards();
        assert.equal(doc.getElementById('storyboards-container').firstElementChild, form);
        assert.equal(title.value, 'Half typed');
        assert.equal(doc.activeElement, title);
        assert.equal(doc.querySelectorAll('.project-tile-name').length, 1, 'the other tiles are still there');
    });

    test('with no projects yet the tile takes the place of the empty state', async () => {
        const { window, doc, form } = await loadChooser({ storyboards: [] });
        assert.equal(doc.getElementById('storyboards-empty').hidden, false);
        window.startNewProject();
        assert.equal(doc.getElementById('storyboards-empty').hidden, true);
        assert.equal(form.hidden, false);
        assert.equal(doc.getElementById('chooser-layout').hidden, false);
    });

    test('when it cannot be made the name stays and a message says so', async () => {
        const { window, form, title, flashes, settle } = await loadChooser({ fail: true });
        window.startNewProject();
        title.value = 'Keep me';
        form.dispatchEvent(new window.Event('submit', { cancelable: true }));
        await settle();
        assert.equal(title.value, 'Keep me');
        assert.equal(title.readOnly, false);
        assert.match(flashes[0], /Couldn't create the project/);
    });
});
