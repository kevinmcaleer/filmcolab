const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, settle, fakeBootstrap } = require('./helpers');

const PROJECTS = [
    { id: 1, title: 'Pico arm', role: 'owner', stage: 'shoot', video_format: 'build', series: 'Robots', folder_id: 10,
      target_publish_date: '2026-12-20', scene_shots: [2, 1], duration_seconds: 13,
      stage_due: '2026-12-14', stage_late: true, embargo_until: '2026-12-19T09:00:00Z' },
    { id: 2, title: 'MicroPython', role: 'owner', stage: 'script', video_format: 'tutorial', folder_id: 11, scene_shots: [] },
    { id: 3, title: "Sam's review", role: 'viewer', stage: 'edit', video_format: 'review', series: 'Robots', folder_id: null },
];
const FOLDERS = [{ id: 10, name: 'Builds', parent_folder_id: null }, { id: 11, name: 'Basics', parent_folder_id: 10 }];

const TEMPLATE = [
    { key: 'research', name: 'Research', stage: 'develop', kind: 'agent', auto: null, page: null },
    { key: 'finish_script', name: 'Finish the script', stage: 'script', kind: 'human', auto: null, page: 'project' },
    { key: 'film', name: 'Film every shot', stage: 'shoot', kind: 'human', auto: 'all_shots_filmed', page: 'shoot' },
    { key: 'upload', name: 'Upload', stage: 'publish', kind: 'human', auto: 'video_linked', page: 'videos' },
];

async function loadBoard({ projects = PROJECTS, refuse = false } = {}) {
    const window = await loadPage({
        template: 'workflow.html',
        url: 'http://localhost/workflow',
        scripts: ['app.js', 'workflow.js', 'workflow_template.js'],
        setup: (w) => w.localStorage.setItem('auth_token', 'test-token'),
    });
    const requests = [];
    const flashes = [];
    window.apiRequest = async (endpoint, options = {}) => {
        const method = options.method || 'GET';
        requests.push([method, endpoint, options.body ? JSON.parse(options.body) : null]);
        if (endpoint.startsWith('/api/storyboards?')) {
            const all = endpoint.includes('include_archived=true');
            return { storyboards: projects.filter(p => all || !p.archived_at).map(p => ({ ...p })) };
        }
        if (method === 'POST' && /\/(un)?archive$/.test(endpoint)) {
            if (refuse) throw new Error('Only the owner can do that');
            return { archived_at: endpoint.endsWith('/archive') ? '2026-12-09T11:20:00Z' : null };
        }
        if (endpoint === '/api/folders') return { folders: FOLDERS };
        if (endpoint === '/api/workflow-template') {
            if (method === 'GET') return { steps: TEMPLATE.map(s => ({ ...s })), is_default: true };
            if (method === 'DELETE') return { steps: TEMPLATE.slice(0, 1), is_default: true };
            if (refuse) throw new Error('Give the step a name');
            return { steps: JSON.parse(options.body).steps, is_default: false };
        }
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
    test('a Build column only when a project has the Build stage (issue 460)', async () => {
        const { doc } = await loadBoard();
        assert.equal(column(doc, 'build'), null);
        const { doc: withBuild } = await loadBoard({ projects: [...PROJECTS, { id: 4, title: 'Arm', role: 'owner', stage: 'build',
            has_build_stage: true, scene_shots: [] }] });
        const stages = [...withBuild.querySelectorAll('.workflow-column')].map(c => c.dataset.stage);
        assert.deepEqual(stages.slice(2, 5), ['storyboard', 'build', 'rehearse']);
        assert.deepEqual(names(withBuild, 'build'), ['Arm']);
    });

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
        assert.match(tile.querySelector('.workflow-date.late').textContent, /Shoot was due Dec 14, 2026/);
        assert.match(tile.textContent, /Embargo until Dec 19, 2026/);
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
        const options = [...menu.querySelectorAll('.dropdown-item[onclick^="moveProject"]')].map(b => b.textContent);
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

describe('steps for new projects', () => {
    async function openEditor(options) {
        const board = await loadBoard(options);
        board.window.bootstrap = fakeBootstrap(board.window);
        await board.window.openStepTemplate();
        return board;
    }
    const rows = (doc, stage) => [...doc.querySelectorAll(`.step-template-stage[data-stage="${stage}"] .step-template-row input`)].map(i => i.value);
    const lastPut = (requests) => requests.filter(r => r[0] === 'PUT').at(-1)[2].steps;

    test('opens with every stage and its steps', async () => {
        const { doc } = await openEditor();
        assert.ok(doc.getElementById('stepTemplateModal').classList.contains('show'));
        assert.equal(doc.querySelectorAll('.step-template-stage').length, 9);
        assert.equal(rows(doc, 'script').join('|'), 'Finish the script');
        assert.equal(rows(doc, 'edit').length, 0);
        assert.equal(doc.querySelector('.step-template-stage[data-stage="develop"] select').value, 'agent');
    });

    test('rename, add, reorder and remove, then save in stage order', async () => {
        const { window, doc, requests } = await openEditor();
        const input = doc.querySelector('.step-template-stage[data-stage="shoot"] input');
        input.value = 'Film it all';
        input.dispatchEvent(new window.Event('input'));
        window.addTemplateStep('shoot');
        const added = doc.querySelector('.step-template-stage[data-stage="shoot"] .step-template-row:last-child input');
        added.value = 'Order parts';
        added.dispatchEvent(new window.Event('input'));
        window.moveTemplateStep(Number(added.closest('.step-template-row').dataset.index), -1);
        assert.equal(rows(doc, 'shoot').join('|'), 'Order parts|Film it all');
        window.addTemplateStep('edit');
        const edit = doc.querySelector('.step-template-stage[data-stage="edit"] input');
        edit.value = ' Edit ';
        edit.dispatchEvent(new window.Event('input'));
        window.removeTemplateStep(0);
        await window.saveStepTemplate();
        const saved = lastPut(requests);
        assert.equal(saved.map(s => `${s.stage}:${s.name}`).join('|'),
            'script:Finish the script|shoot:Order parts|shoot:Film it all|edit:Edit|publish:Upload');
        assert.equal(saved[2].key, 'film');
        assert.equal(saved[1].key, null);
        assert.equal(doc.getElementById('stepTemplateModal').classList.contains('show'), false);
    });

    test('a step with no name or no steps at all is not saved', async () => {
        const { window, doc, requests } = await openEditor();
        window.addTemplateStep('learn');
        await window.saveStepTemplate();
        assert.equal(doc.getElementById('step-template-error').textContent, 'Give every step a name, or remove it.');
        window.eval('stepTemplateDraft = []');
        await window.saveStepTemplate();
        assert.equal(doc.getElementById('step-template-error').textContent, 'Keep at least one step.');
        assert.equal(requests.filter(r => r[0] === 'PUT').length, 0);
    });

    test('moving past the end of a stage does nothing', async () => {
        const { window, doc } = await openEditor();
        window.moveTemplateStep(1, -1);
        assert.equal(rows(doc, 'script').join('|'), 'Finish the script');
        assert.ok(doc.querySelector('.step-template-stage[data-stage="script"] [aria-label^="Move Finish the script up"]').disabled);
    });

    test('use the default steps', async () => {
        const { window, doc, flashes } = await openEditor();
        await window.resetStepTemplate();
        assert.equal(doc.querySelectorAll('.step-template-row').length, 1);
        assert.equal(flashes.at(-1), 'New projects will use the default steps.');
    });

    test('a refused save says why', async () => {
        const { window, doc } = await openEditor({ refuse: true });
        await window.saveStepTemplate();
        assert.equal(doc.getElementById('step-template-error').textContent, "Couldn't save the steps. Give the step a name");
    });

    test('a tile links to its workflow map with the steps done', async () => {
        const { doc } = await loadBoard({ projects: [{ ...PROJECTS[0], steps_done: 2, steps_total: 8 }] });
        const link = doc.querySelector('.workflow-steps-link');
        assert.equal(link.getAttribute('href'), '/storyboards/1/workflow');
        assert.equal(link.textContent, '2 of 8 steps done');
    });

    test('an owner archives a finished project: it leaves the board', async () => {
        const { window, doc, requests, flashes } = await loadBoard();
        const menu = column(doc, 'shoot').querySelector('.workflow-tile-menu');
        const archive = [...menu.querySelectorAll('.dropdown-item')].find(b => b.textContent.trim() === 'Archive');
        archive.click();
        await settle();
        assert.deepEqual(requests.at(-1).slice(0, 2), ['POST', '/api/storyboards/1/archive']);
        assert.deepEqual(names(doc, 'shoot'), []);
        assert.equal(doc.getElementById('workflow-count').textContent, '2 projects');
        assert.match(flashes.at(-1), /Archived "Pico arm"\. Turn on Show archived/);
        // Viewers never get Archive
        assert.equal(column(doc, 'edit').querySelector('.workflow-tile-menu'), null);
    });

    test('Show archived lists archived projects dimmed, and Unarchive brings one back', async () => {
        const projects = [...PROJECTS, { id: 4, title: 'Old build', role: 'owner', stage: 'learn', archived_at: '2026-11-01T00:00:00Z', scene_shots: [] }];
        const { window, doc, requests, flashes } = await loadBoard({ projects });
        assert.deepEqual(names(doc, 'learn'), []);
        window.toggleWorkflowArchived(true);
        await settle();
        assert.match(requests.find(([, e]) => e.includes('include_archived=true'))[1], /include_archived=true/);
        const tile = column(doc, 'learn').querySelector('.workflow-tile');
        assert.ok(tile.classList.contains('is-archived'));
        assert.equal(tile.getAttribute('draggable'), null, 'archived projects are not dragged');
        assert.match(tile.textContent, /Archived/);
        const items = [...tile.querySelectorAll('.dropdown-item')].map(b => b.textContent.trim());
        assert.ok(items.includes('Unarchive') && !items.includes('Archive'));
        await window.archiveProject(4, false);
        assert.deepEqual(requests.at(-1).slice(0, 2), ['POST', '/api/storyboards/4/unarchive']);
        assert.equal(column(doc, 'learn').querySelector('.workflow-tile').classList.contains('is-archived'), false);
        assert.match(flashes.at(-1), /"Old build" is back on the board/);
        // Archiving while Show archived is on keeps the tile, dimmed
        await window.archiveProject(4, true);
        assert.ok(column(doc, 'learn').querySelector('.workflow-tile').classList.contains('is-archived'));
    });

    test('a refused archive says why and changes nothing', async () => {
        const { window, doc, flashes } = await loadBoard({ refuse: true });
        await window.archiveProject(1, true);
        assert.deepEqual(names(doc, 'shoot'), ['Pico arm']);
        assert.match(flashes.at(-1), /Couldn't archive "Pico arm"\. Only the owner can do that/);
        await window.archiveProject(99, true);
    });
});
