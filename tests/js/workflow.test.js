const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, settle } = require('./helpers');

const PROJECTS = [
    { id: 1, title: 'Pico arm', role: 'owner', stage: 'shoot', video_format: 'build', series: 'Robots', folder_id: 10,
      target_publish_date: '2026-12-20', scene_shots: [2, 1], duration_seconds: 13 },
    { id: 2, title: 'MicroPython', role: 'owner', stage: 'script', video_format: 'tutorial', folder_id: 11, scene_shots: [] },
    { id: 3, title: "Sam's review", role: 'viewer', stage: 'edit', video_format: 'review', series: 'Robots', folder_id: null },
];
const FOLDERS = [{ id: 10, name: 'Builds', parent_folder_id: null }, { id: 11, name: 'Basics', parent_folder_id: 10 }];

async function loadBoard({ projects = PROJECTS, refuse = false } = {}) {
    const window = await loadPage({
        template: 'workflow.html',
        url: 'http://localhost/workflow',
        scripts: ['app.js', 'workflow.js'],
        setup: (w) => w.localStorage.setItem('auth_token', 'test-token'),
    });
    const requests = [];
    const flashes = [];
    window.apiRequest = async (endpoint, options = {}) => {
        const method = options.method || 'GET';
        requests.push([method, endpoint, options.body ? JSON.parse(options.body) : null]);
        if (endpoint.startsWith('/api/storyboards?')) return { storyboards: projects.map(p => ({ ...p })) };
        if (endpoint === '/api/folders') return { folders: FOLDERS };
        if (method === 'PUT') {
            if (refuse) throw new Error('Viewers cannot modify this storyboard');
            return {};
        }
        throw new Error(`Unexpected ${method} ${endpoint}`);
    };
    window.showFlashMessage = (message) => flashes.push(message);
    await window.loadWorkflow();
    return { window, doc: window.document, requests, flashes };
}

const column = (doc, stage) => doc.querySelector(`.workflow-column[data-stage="${stage}"]`);
const names = (doc, stage) => [...column(doc, stage).querySelectorAll('.workflow-tile-name')].map(a => a.textContent);

describe('workflow board', () => {
    test('one column per stage, in order, each project in its stage', async () => {
        const { doc } = await loadBoard();
        const stages = [...doc.querySelectorAll('.workflow-column')].map(c => c.dataset.stage);
        assert.deepEqual(stages, ['develop', 'script', 'storyboard', 'rehearse', 'shoot', 'edit', 'publish', 'learn']);
        assert.deepEqual(names(doc, 'shoot'), ['Pico arm']);
        assert.deepEqual(names(doc, 'script'), ['MicroPython']);
        assert.match(column(doc, 'shoot').querySelector('.workflow-column-count').textContent, /1/);
        assert.ok(column(doc, 'develop').classList.contains('is-empty'));
        assert.equal(doc.getElementById('workflow-count').textContent, '3 projects');
    });

    test('a tile shows format, publish date and progress', async () => {
        const { doc } = await loadBoard();
        const tile = column(doc, 'shoot').querySelector('.workflow-tile');
        assert.match(tile.textContent, /Build/);
        assert.match(tile.textContent, /Publish by Dec 20, 2026/);
        assert.match(tile.textContent, /3 shots, 0:13/);
        assert.equal(tile.querySelectorAll('.workflow-strip-scene').length, 2);
    });

    test('viewers get no drag and no Move to menu', async () => {
        const { doc } = await loadBoard();
        const viewerTile = column(doc, 'edit').querySelector('.workflow-tile');
        assert.equal(viewerTile.getAttribute('draggable'), null);
        assert.equal(viewerTile.querySelector('.workflow-tile-menu'), null);
        assert.equal(column(doc, 'shoot').querySelector('.workflow-tile').getAttribute('draggable'), 'true');
    });

    test('Move to lists the other stages and moves the project', async () => {
        const { window, doc, requests } = await loadBoard();
        const menu = column(doc, 'script').querySelector('.workflow-tile-menu');
        const options = [...menu.querySelectorAll('.dropdown-item')].map(b => b.textContent);
        assert.equal(options.length, 7);
        assert.ok(!options.includes('Script'));
        menu.querySelector('.dropdown-item').click();
        await settle();
        assert.deepEqual(requests.at(-1), ['PUT', '/api/storyboards/2/stage', { stage: 'develop' }]);
        assert.deepEqual(names(doc, 'develop'), ['MicroPython']);
    });

    test('a refused move goes back and says why', async () => {
        const { window, doc, flashes } = await loadBoard({ refuse: true });
        await window.moveProject(1, 'publish');
        assert.deepEqual(names(doc, 'shoot'), ['Pico arm']);
        assert.match(flashes[0], /Couldn't move "Pico arm" to Publish/);
    });

    test('dragging a tile onto a column moves it', async () => {
        const { window, doc, requests } = await loadBoard();
        const tile = column(doc, 'shoot').querySelector('.workflow-tile');
        const dataTransfer = { setData() {}, effectAllowed: '' };
        const fire = (target, type) => {
            const event = new window.Event(type, { bubbles: true, cancelable: true });
            event.dataTransfer = dataTransfer;
            target.dispatchEvent(event);
            return event;
        };
        fire(tile, 'dragstart');
        const over = fire(column(doc, 'edit').querySelector('.workflow-list'), 'dragover');
        assert.equal(over.defaultPrevented, true);
        assert.ok(column(doc, 'edit').classList.contains('is-target'));
        fire(column(doc, 'edit'), 'drop');
        await settle();
        assert.deepEqual(requests.at(-1), ['PUT', '/api/storyboards/1/stage', { stage: 'edit' }]);
        assert.deepEqual(names(doc, 'edit').sort(), ['Pico arm', "Sam's review"]);
        assert.equal(doc.querySelectorAll('.is-target').length, 0);
    });

    test('filters by format, series and folder (with folders inside it)', async () => {
        const { window, doc } = await loadBoard();
        const options = (id) => [...doc.getElementById(id).options].map(o => o.textContent);
        assert.deepEqual(options('workflow-filter-format'), ['All formats', 'Build', 'Review', 'Tutorial']);
        assert.deepEqual(options('workflow-filter-folder'), ['All folders', 'Builds', 'Basics', 'Shared with me']);

        window.setWorkflowFilter('series', 'Robots');
        assert.equal(doc.getElementById('workflow-count').textContent, '2 of 3 projects');
        window.setWorkflowFilter('series', '');
        window.setWorkflowFilter('folder', '10');
        assert.deepEqual(names(doc, 'script'), ['MicroPython']);
        assert.deepEqual(names(doc, 'edit'), []);
        window.setWorkflowFilter('folder', 'shared');
        assert.deepEqual(names(doc, 'edit'), ["Sam's review"]);
        assert.deepEqual(names(doc, 'shoot'), []);
    });

    test('with no projects the page says how to start one', async () => {
        const { doc } = await loadBoard({ projects: [] });
        assert.equal(doc.getElementById('workflow-empty').hidden, false);
        assert.equal(doc.getElementById('workflow-board').hidden, true);
    });

    test('titles are escaped', async () => {
        const { doc } = await loadBoard({ projects: [{ ...PROJECTS[0], title: '<img src=x>' }] });
        assert.equal(doc.querySelector('.workflow-board img'), null);
    });
});

describe('workflow progress', () => {
    test('says how many shots are filmed once any are', async () => {
        const { window } = await loadBoard();
        assert.equal(window.workflowProgress({ scene_shots: [2, 1], shots_filmed: 1, duration_seconds: 13 }), '1 of 3 shots filmed');
        assert.equal(window.workflowProgress({ scene_shots: [2, 1], shots_filmed: 0, duration_seconds: 13 }), '3 shots, 0:13');
        assert.equal(window.workflowProgress({ scene_shots: [] }), 'No shots yet');
    });
});
