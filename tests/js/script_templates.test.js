const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage } = require('./helpers');

// Script templates (issue 321) on the Projects page: Start from in New
// project, Save as a template in Edit project, and Delete for your own.

const TEMPLATES = [
    { key: 'tutorial', id: null, name: 'Tutorial', description: 'Hook, steps, recap. About 8m.', mine: false },
    { key: 'mine-4', id: 4, name: 'My channel', description: null, mine: true },
];

function fakeBootstrap() {
    const events = [];
    const instance = (el) => ({ show: () => events.push(['show', el.id]), hide: () => events.push(['hide', el.id]) });
    return { events, Modal: { getOrCreateInstance: instance, getInstance: instance } };
}

async function loadProjects({ answer = 'Robot build format', confirm = true } = {}) {
    const window = await loadPage({
        template: 'storyboards.html',
        url: 'http://localhost/storyboards',
        scripts: ['app.js', 'script_templates.js', 'dialogs.js', 'shot_kinds.js', 'shot_thumbnails.js', 'project_actions.js', 'project_folders.js', 'project_covers.js', 'storyboards.js'],
        stubs: { bootstrap: fakeBootstrap() },
        setup: (w) => w.localStorage.setItem('auth_token', 'test-token'),
    });
    const requests = [];
    const flashes = [];
    let templates = TEMPLATES.map(t => ({ ...t }));
    window.apiRequest = async (endpoint, options = {}) => {
        const method = options.method || 'GET';
        const body = options.body ? JSON.parse(options.body) : null;
        requests.push([method, endpoint, body]);
        if (endpoint === '/api/templates' && method === 'GET') return { templates };
        if (endpoint === '/api/templates' && method === 'POST') return { key: 'mine-5', id: 5, name: body.name, mine: true };
        if (endpoint.startsWith('/api/templates/') && method === 'DELETE') {
            templates = templates.filter(t => t.id !== Number(endpoint.split('/').pop()));
            return null;
        }
        if (endpoint === '/api/storyboards' && method === 'POST') return { id: 9, ...body };
        if (endpoint === '/api/folders') return { folders: [] };
        return { storyboards: [] };
    };
    window.showFlashMessage = (message) => flashes.push(message);
    window.askText = async () => answer;
    window.askConfirm = async () => confirm;
    await window.loadTemplateChoices();
    return { window, doc: window.document, requests, flashes };
}

const names = (doc) => [...doc.querySelectorAll('#template-choices .template-option strong')].map(s => s.textContent);

describe('script templates (issue 321)', () => {
    test('New project offers a blank script, FilmColab templates and your own', async () => {
        const { doc } = await loadProjects();
        assert.deepEqual(names(doc), ['A blank script', 'Tutorial', 'My channel']);
        assert.equal(doc.querySelector('input[name="template"]:checked').value, '');
        const own = doc.querySelector('.template-option-row[data-template="mine-4"]');
        assert.equal(own.querySelector('.template-option-about').textContent, 'Your template');
        assert.equal(own.querySelector('button').getAttribute('aria-label'), 'Delete the template "My channel"');
        assert.equal(own.querySelector('label button'), null, 'Delete is not inside the label');
    });

    test('loading again does not repeat the choices', async () => {
        const { window, doc } = await loadProjects();
        await window.loadTemplateChoices();
        assert.deepEqual(names(doc), ['A blank script', 'Tutorial', 'My channel']);
    });

    test('Create sends the chosen template', async () => {
        const { window, doc, requests } = await loadProjects();
        doc.getElementById('storyboard-title').value = 'Pico weather station';
        doc.querySelector('input[name="template"][value="tutorial"]').checked = true;
        doc.getElementById('create-storyboard-form').dispatchEvent(new window.Event('submit', { cancelable: true }));
        await new Promise(resolve => setTimeout(resolve, 0));
        const post = requests.find(([method, endpoint]) => method === 'POST' && endpoint === '/api/storyboards');
        assert.equal(post[2].template, 'tutorial');
        assert.equal(post[2].title, 'Pico weather station');
    });

    test('a blank script sends no template', async () => {
        const { window, doc, requests } = await loadProjects();
        doc.getElementById('storyboard-title').value = 'Blank one';
        doc.getElementById('create-storyboard-form').dispatchEvent(new window.Event('submit', { cancelable: true }));
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.equal(requests.find(([method, endpoint]) => method === 'POST' && endpoint === '/api/storyboards')[2].template, null);
    });

    test('Save as a template in Edit project saves the project under the name given', async () => {
        const { window, doc, requests, flashes } = await loadProjects();
        window.openEditProjectModal({ id: 3, title: 'Robot build', role: 'owner' }, async () => {});
        const button = doc.getElementById('edit-project-save-template');
        assert.equal(button.hidden, false);
        button.click();
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.deepEqual(requests.find(([method]) => method === 'POST'), ['POST', '/api/templates', { storyboard_id: 3, name: 'Robot build format' }]);
        assert.match(flashes.at(-1), /Saved "Robot build format"/);
    });

    test('cancelling the name saves nothing', async () => {
        const { window, requests } = await loadProjects({ answer: null });
        await window.saveProjectAsTemplate({ id: 3, title: 'Robot build' });
        assert.ok(!requests.some(([method]) => method === 'POST'));
    });

    test('Delete removes your own template after asking', async () => {
        const { window, doc, requests } = await loadProjects();
        doc.querySelector('.template-option-delete').click();
        await new Promise(resolve => setTimeout(resolve, 0));
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.ok(requests.some(([method, endpoint]) => method === 'DELETE' && endpoint === '/api/templates/4'));
        assert.deepEqual(names(doc), ['A blank script', 'Tutorial']);
    });
});
