// The Build stage page (issue #460)
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, settle, fakeBootstrap } = require('./helpers');

async function loadBuildPage({ has = true, role = 'owner', canEdit = true } = {}) {
    const window = await loadPage({
        template: 'build.html',
        context: { storyboard_id: 7, stage_page: 'build' },
        url: 'http://localhost/storyboards/7/build',
        scripts: ['app.js', 'quick_notes.js', 'build.js'],
        setup: (w) => w.localStorage.setItem('auth_token', 'test-token'),
    });
    window.bootstrap = fakeBootstrap(window);
    const state = { has, requests: [], flashes: [], items: [
        { id: 1, text: 'The arm lifts a can', needed: true, done: false },
        { id: 2, text: 'Bluetooth <remote>', needed: false, done: false },
    ] };
    const answer = () => ({ items: state.items, has_build_stage: state.has, needed_left: 1, can_edit: canEdit });
    window.apiRequest = async (endpoint, options = {}) => {
        const method = options.method || 'GET';
        const body = options.body ? JSON.parse(options.body) : null;
        state.requests.push([method, endpoint, body]);
        if (endpoint === '/api/storyboards/7' && method === 'PUT') { state.has = true; return {}; }
        if (endpoint === '/api/storyboards/7') return { id: 7, title: 'Robot arm', role };
        if (endpoint === '/api/storyboards/7/steps') return { steps: [
            { id: 11, key: 'film', name: 'Film', stage: 'shoot', status: 'todo' },
            { id: 12, key: 'electronics', name: 'Build the electronics', stage: 'build', status: 'done' },
            { id: 13, key: 'code', name: 'Write the code', stage: 'build', status: 'todo' },
        ] };
        if (endpoint === '/api/storyboards/7/build') return answer();
        if (endpoint.startsWith('/api/storyboards/7/build/items') && method === 'POST') {
            state.items = [...state.items, { id: 3, text: body.text, needed: body.needed, done: false }];
            return answer();
        }
        if (endpoint === '/api/storyboards/7/build/items/1' && method === 'PUT') {
            state.items = state.items.map(i => i.id === 1 ? { ...i, ...body } : i);
            return answer();
        }
        if (endpoint === '/api/storyboards/7/steps/13') return { id: 13, status: body.status };
        if (endpoint.startsWith('/api/lists/')) return { items: [{ name: 'MG90S servo', url: 'https://example.com/servo', detail: '' }] };
        if (endpoint === '/api/storyboards/7/documents') return { documents: [{ id: 4, kind: 'build_log' }] };
        if (endpoint === '/api/storyboards/7/documents/4') return { id: 4, markdown: '- Soldered the wires for speed' };
        return {};
    };
    window.showFlashMessage = (message) => state.flashes.push(message);
    window.refreshStageBar = () => {};
    window.wireBuild();
    await settle();
    await settle();
    return { window, doc: window.document, state };
}

describe('build page', () => {
    test('shows the build steps, needed against nice to have, parts and the log', async () => {
        const { doc } = await loadBuildPage();
        assert.ok(doc.getElementById('build-off').hidden);
        assert.equal(doc.getElementById('build-project').textContent, 'Robot arm');
        const steps = [...doc.querySelectorAll('#build-steps label')].map(l => l.textContent);
        assert.deepEqual(steps, ['Build the electronics', 'Write the code']);
        assert.ok(doc.getElementById('build-step-12').checked);
        assert.match(doc.getElementById('build-needed').textContent, /The arm lifts a can/);
        assert.match(doc.getElementById('build-nice').textContent, /Bluetooth <remote>/);
        assert.equal(doc.getElementById('build-summary').textContent, '1 step to go, 1 of 1 needed for the video still to do.');
        assert.equal(doc.querySelector('#build-parts a').getAttribute('href'), 'https://example.com/servo');
        assert.match(doc.getElementById('build-log').textContent, /Soldered the wires/);
        assert.equal(doc.getElementById('build-log-open').getAttribute('href'), '/storyboards/7/documents#doc-4');
    });

    test('ticking a step and an item, and adding one', async () => {
        const { window, doc, state } = await loadBuildPage();
        const step = doc.getElementById('build-step-13');
        step.checked = true;
        step.dispatchEvent(new window.Event('change', { bubbles: true }));
        await settle();
        assert.ok(state.requests.some(([m, e, b]) => m === 'PUT' && e === '/api/storyboards/7/steps/13' && b.status === 'done'));
        const item = doc.getElementById('build-item-1');
        item.checked = true;
        item.dispatchEvent(new window.Event('change', { bubbles: true }));
        await settle();
        assert.ok(doc.querySelector('#build-needed .build-check').classList.contains('done'));
        doc.getElementById('build-add-text').value = 'Paint it';
        doc.getElementById('build-add-needed').value = 'nice';
        doc.getElementById('build-add-form').dispatchEvent(new window.Event('submit', { cancelable: true }));
        await settle();
        assert.deepEqual(state.requests.find(([m, e]) => m === 'POST')[2], { text: 'Paint it', needed: false });
        assert.match(doc.getElementById('build-nice').textContent, /Paint it/);
    });

    test('a project without the stage offers to turn it on', async () => {
        const { doc, state } = await loadBuildPage({ has: false });
        assert.ok(!doc.getElementById('build-off').hidden);
        assert.ok(doc.getElementById('build-grid').hidden);
        doc.getElementById('build-turn-on').click();
        await settle();
        await settle();
        assert.deepEqual(state.requests.find(([m, e]) => m === 'PUT' && e === '/api/storyboards/7')[2], { build_stage: true });
        assert.ok(!doc.getElementById('build-grid').hidden);
    });

    test('viewers see it without controls', async () => {
        const { doc } = await loadBuildPage({ role: 'viewer', canEdit: false });
        assert.ok(doc.getElementById('build-item-1').disabled);
        assert.ok(doc.getElementById('build-add-form').hidden);
        assert.equal(doc.querySelector('[data-build-remove]'), null);
    });
});
