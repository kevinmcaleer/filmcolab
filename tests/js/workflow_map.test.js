const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, fakeBootstrap } = require('./helpers');

const STEPS = [
    { id: 1, key: 'finish_script', name: 'Finish the script', stage: 'script', kind: 'human', page: 'project',
      status: 'done', done_by: 'kev', completed_at: '2026-12-08T10:00:00Z', note: 'Final <draft>' },
    { id: 2, key: 'read_through', name: 'Read through', stage: 'rehearse', kind: 'human', page: 'teleprompter', status: 'todo' },
    { id: 3, key: 'film', name: 'Film every shot', stage: 'shoot', kind: 'human', page: 'shoot',
      status: 'running', started_at: '2026-12-09T08:00:00Z' },
    { id: 4, key: 'edit', name: 'Edit the video', stage: 'edit', kind: 'human', status: 'waiting',
      output_url: 'https://example.com/cut' },
    { id: 5, key: 'titles', name: 'Suggest titles', stage: 'publish', kind: 'agent', status: 'skipped', done_by: 'Claude Code' },
];

async function loadMap({ role = 'owner', steps = STEPS, hidden = 0, refuse = false } = {}) {
    const window = await loadPage({
        template: 'workflow_map.html',
        context: { storyboard_id: 7 },
        url: 'http://localhost/storyboards/7/workflow',
        scripts: ['app.js', 'dialogs.js', 'workflow_map.js'],
        setup: (w) => w.localStorage.setItem('auth_token', 'test-token'),
    });
    window.bootstrap = fakeBootstrap(window);
    const requests = [];
    const flashes = [];
    window.apiRequest = async (endpoint, options = {}) => {
        const method = options.method || 'GET';
        const body = options.body ? JSON.parse(options.body) : null;
        requests.push([method, endpoint, body]);
        if (endpoint === '/api/storyboards/7') return { id: 7, title: 'Pico arm', role, stage: 'shoot' };
        if (endpoint === '/api/storyboards/7/steps') {
            return { steps: steps.map(s => ({ ...s })), done: 2, total: steps.length, agent_steps_hidden: hidden };
        }
        if (method === 'PUT') {
            if (refuse) throw new Error('Viewers cannot modify this storyboard');
            const id = Number(endpoint.split('/').pop());
            const step = { ...steps.find(s => s.id === id), ...body };
            if (body.status === 'done') Object.assign(step, { done_by: 'kev', completed_at: '2026-12-09T12:00:00Z' });
            if (body.status === 'todo') Object.assign(step, { done_by: null, completed_at: null });
            return step;
        }
        throw new Error(`Unexpected ${method} ${endpoint}`);
    };
    window.showFlashMessage = (message) => flashes.push(message);
    await window.loadWorkflowMap();
    return { window, doc: window.document, requests, flashes };
}

const stepEl = (doc, id) => doc.querySelector(`.wmap-step[data-step-id="${id}"]`);

describe('workflow map', () => {
    test('shows the stages that have steps, in order, with the current one marked', async () => {
        const { doc } = await loadMap();
        const stages = [...doc.querySelectorAll('.wmap-stage')].map(s => s.dataset.stage);
        assert.equal(stages.join(','), 'script,rehearse,shoot,edit,publish');
        assert.ok(doc.querySelector('.wmap-stage[data-stage="shoot"]').classList.contains('is-current'));
        assert.ok(doc.querySelector('.wmap-stage[data-stage="script"]').classList.contains('is-finished'));
        assert.equal(doc.getElementById('wmap-project').textContent, 'Pico arm');
        assert.equal(doc.getElementById('wmap-summary').textContent, '2 of 5 steps done · In Shoot');
        assert.equal(doc.getElementById('wmap-hint').hidden, true);
    });

    test('each step says who did it, when, and links to its result or page', async () => {
        const { doc } = await loadMap();
        assert.match(stepEl(doc, 1).querySelector('.wmap-step-meta').textContent, /^Done by kev · Dec 8, 2026$/);
        assert.equal(stepEl(doc, 1).querySelector('.wmap-step-note').textContent, 'Final <draft>');
        assert.equal(stepEl(doc, 1).querySelector('.wmap-link').getAttribute('href'), '/storyboards/7');
        assert.equal(stepEl(doc, 2).querySelector('.wmap-link').getAttribute('href'), '/storyboards/7/teleprompter');
        assert.match(stepEl(doc, 3).textContent, /Running since Dec 9, 2026/);
        assert.match(stepEl(doc, 4).textContent, /Waiting for you/);
        const result = stepEl(doc, 4).querySelector('.wmap-link');
        assert.equal(result.getAttribute('href'), 'https://example.com/cut');
        assert.equal(result.getAttribute('target'), '_blank');
        assert.ok(stepEl(doc, 5).classList.contains('is-agent'));
        assert.match(stepEl(doc, 5).textContent, /Skipped by Claude Code/);
    });

    test('the page link for videos opens the dialog on the project page', async () => {
        const { window } = await loadMap();
        assert.equal(window.stepPageURL({ page: 'videos' }), '/storyboards/7#videos');
        assert.equal(window.stepPageURL({ page: null }), '');
    });

    test('hidden agent steps are explained', async () => {
        const { doc } = await loadMap({ hidden: 9 });
        assert.equal(doc.getElementById('wmap-hint').hidden, false);
        assert.match(doc.getElementById('wmap-hint').textContent, /^9 agent steps will show here/);
    });

    test('the tick marks a step done, and again reopens it', async () => {
        const { window, doc, requests } = await loadMap();
        stepEl(doc, 2).querySelector('.wmap-tick').click();
        await new Promise(r => setTimeout(r, 0));
        assert.equal(JSON.stringify(requests.at(-1)), JSON.stringify(['PUT', '/api/storyboards/7/steps/2', { status: 'done' }]));
        assert.ok(stepEl(doc, 2).classList.contains('is-done'));
        assert.equal(doc.getElementById('wmap-summary').textContent, '3 of 5 steps done · In Shoot');
        await window.setStepStatus(2, 'todo');
        assert.ok(stepEl(doc, 2).classList.contains('is-todo'));
    });

    test('the menu offers the other statuses, a link and a note', async () => {
        const { doc } = await loadMap();
        const labels = [...stepEl(doc, 4).querySelectorAll('.dropdown-item')].map(b => b.textContent.trim());
        assert.equal(labels.join('|'), 'Mark as to do|Start|Skip|Change the link|Remove the link|Add a note');
    });

    test('adding a note and a link go through the text dialog', async () => {
        const { window, requests } = await loadMap();
        window.askText = async ({ label }) => (label === 'Note' ? 'Take 2' : 'https://youtu.be/x');
        await window.editStepNote(2);
        assert.equal(requests.at(-1)[2].note, 'Take 2');
        await window.editStepLink(2);
        assert.equal(requests.at(-1)[2].output_url, 'https://youtu.be/x');
        window.askText = async () => null;
        const count = requests.length;
        await window.editStepNote(2);
        assert.equal(requests.length, count);
    });

    test('a refused change says why', async () => {
        const { window, flashes } = await loadMap({ refuse: true });
        await window.setStepStatus(2, 'done');
        assert.equal(flashes[0], `Couldn't change "Read through". Viewers cannot modify this storyboard`);
    });

    test('viewers see the map without controls', async () => {
        const { window, doc, requests } = await loadMap({ role: 'viewer' });
        assert.equal(doc.querySelector('button.wmap-tick'), null);
        assert.equal(doc.querySelector('.wmap-step-menu'), null);
        await window.setStepStatus(2, 'done');
        assert.equal(requests.filter(r => r[0] === 'PUT').length, 0);
    });

    test('a project with no steps says so, and a failed load says what to do', async () => {
        const { window, doc, flashes } = await loadMap({ steps: [] });
        assert.equal(doc.getElementById('wmap-summary').textContent, 'No steps');
        window.apiRequest = async () => { throw new Error('offline'); };
        await window.loadWorkflowMap();
        assert.equal(flashes.at(-1), "Couldn't load the workflow. Check your connection and try again.");
    });
});
