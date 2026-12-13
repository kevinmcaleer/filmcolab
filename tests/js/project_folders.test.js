const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage } = require('./helpers');

function fakeBootstrap() {
    const events = [];
    const instance = (el) => ({
        show: () => events.push(['show', el.id]),
        hide: () => events.push(['hide', el.id]),
    });
    return { events, Modal: { getOrCreateInstance: instance, getInstance: instance } };
}

// Just enough of the storyboards and folders API for the chooser
class FakeApi {
    constructor() {
        this.storyboards = [
            { id: 1, title: 'Robot build', role: 'owner', folder_id: 10, created_at: '2026-10-01T00:00:00Z' },
            { id: 2, title: 'NAS review', role: 'owner', folder_id: null, created_at: '2026-10-02T00:00:00Z' },
            { id: 3, title: 'Arm tutorial', role: 'owner', folder_id: 11, created_at: '2026-10-03T00:00:00Z' },
            { id: 4, title: 'Guest edit', role: 'editor', folder_id: null, created_at: '2026-10-04T00:00:00Z' },
        ];
        this.folders = [
            { id: 10, name: 'YouTube', parent_folder_id: null, position: 0 },
            { id: 11, name: 'Robots', parent_folder_id: 10, position: 0 },
        ];
        this.nextId = 20;
        this.requests = [];
    }

    async request(endpoint, options = {}) {
        const method = options.method || 'GET';
        const body = options.body ? JSON.parse(options.body) : null;
        this.requests.push([method, endpoint, body]);
        if (endpoint === '/api/folders' && method === 'GET') return { folders: this.folders.map(f => ({ ...f })) };
        if (endpoint === '/api/folders' && method === 'POST') {
            const folder = { id: this.nextId++, position: 0, ...body };
            this.folders.push(folder);
            return { ...folder };
        }
        if (endpoint.startsWith('/api/storyboards?')) return { storyboards: this.storyboards.map(s => ({ ...s })) };
        const folderMatch = endpoint.match(/^\/api\/folders\/(\d+)$/);
        if (folderMatch) {
            const id = Number(folderMatch[1]);
            if (method === 'PUT') {
                const folder = this.folders.find(f => f.id === id);
                Object.assign(folder, body);
                return { ...folder };
            }
            if (method === 'DELETE') {
                this.folders = this.folders.filter(f => f.id !== id && f.parent_folder_id !== id);
                this.storyboards.forEach(s => { if (!this.folders.some(f => f.id === s.folder_id)) s.folder_id = null; });
                return null;
            }
        }
        const sbMatch = endpoint.match(/^\/api\/storyboards\/(\d+)$/);
        if (sbMatch && method === 'PUT') {
            const sb = this.storyboards.find(s => s.id === Number(sbMatch[1]));
            Object.assign(sb, body);
            return { ...sb };
        }
        throw new Error(`Unexpected ${method} ${endpoint}`);
    }
}

async function loadChooser({ prefs } = {}) {
    const api = new FakeApi();
    const bootstrap = fakeBootstrap();
    const window = await loadPage({
        template: 'storyboards.html',
        url: 'http://localhost/storyboards',
        scripts: ['app.js', 'dialogs.js', 'shot_kinds.js', 'shot_thumbnails.js', 'project_actions.js', 'project_folders.js', 'project_covers.js', 'storyboards.js'],
        stubs: { bootstrap },
        setup: (w) => {
            w.localStorage.setItem('auth_token', 'test-token');
            if (prefs) w.localStorage.setItem('project_chooser_prefs', JSON.stringify(prefs));
        },
    });
    window.apiRequest = (endpoint, options) => api.request(endpoint, options);
    window.showFlashMessage = () => {};
    // The page bootstrap (DOMContentLoaded) does not run under loadPage
    window.readFolderPrefs();
    window.applyFolderPanelState();
    window.setupFolderDragAndDrop();
    await window.loadStoryboards();
    return { window, doc: window.document, api, bootstrap };
}

const cardIds = (doc) => [...doc.querySelectorAll('#storyboards-container .storyboard-card')].map(c => Number(c.dataset.storyboardId));
const row = (doc, key) => doc.querySelector(`.folder-row[data-folder-key="${key}"]`);

describe('moving a project (issue #473)', () => {
    test('the tile moves before the server answers', async () => {
        const { window, doc } = await loadChooser();
        const moving = window.moveProject(2, 10);
        assert.equal(row(doc, 10).querySelector('.folder-count').textContent, '2');
        await moving;
    });

    test('a move the server refuses goes back and says so', async () => {
        const { window, doc, api } = await loadChooser();
        const flashes = [];
        window.showFlashMessage = (message) => flashes.push(message);
        window.apiRequest = async (endpoint, options = {}) => {
            if (options.method === 'PUT') throw new Error('Folder not found');
            return api.request(endpoint, options);
        };
        await window.moveProject(2, 10);
        assert.equal(row(doc, 10).querySelector('.folder-count').textContent, '1');
        assert.equal(flashes[0], 'Couldn\'t move "NAS review". Folder not found');
    });
});

describe('folder tree', () => {
    test('shows folders nested with their counts, and shared projects apart', async () => {
        const { doc } = await loadChooser();
        const youtube = doc.querySelector('[data-folder-node="10"]');
        assert.match(youtube.querySelector('.folder-name').textContent, /YouTube/);
        const robots = youtube.querySelector('[data-folder-node="11"]');
        assert.ok(robots, 'Robots is nested inside YouTube');
        assert.equal(row(doc, 11).querySelector('.folder-count').textContent, '1');
        assert.equal(row(doc, 10).querySelector('.folder-count').textContent, '1');
        assert.equal(row(doc, 'shared').querySelector('.folder-count').textContent, '1');
        assert.doesNotMatch(doc.getElementById('folder-tree').textContent, /Robot build|Guest edit/, 'projects are on the tiles only');
    });

    test('All projects shows every card; a folder shows only its own projects', async () => {
        const { window, doc } = await loadChooser();
        assert.deepEqual(cardIds(doc), [1, 2, 3, 4]);
        window.selectFolder(10);
        assert.deepEqual(cardIds(doc), [1]);
        assert.equal(doc.getElementById('folder-heading').textContent, 'YouTube');
        assert.ok(row(doc, 10).classList.contains('active'));
        window.selectFolder('shared');
        assert.deepEqual(cardIds(doc), [4]);
    });

    test('the selected folder and collapsed panel are remembered', async () => {
        const first = await loadChooser();
        first.window.selectFolder(11);
        first.window.toggleFolderPanel();
        const saved = JSON.parse(first.window.localStorage.getItem('project_chooser_prefs'));
        assert.deepEqual(saved, { selectedFolder: 11, collapsed: true });

        const { doc } = await loadChooser({ prefs: saved });
        assert.deepEqual(cardIds(doc), [3]);
        assert.ok(doc.getElementById('chooser-layout').classList.contains('folders-collapsed'));
    });

    test('a remembered folder that no longer exists falls back to All projects', async () => {
        const { doc } = await loadChooser({ prefs: { selectedFolder: 999 } });
        assert.deepEqual(cardIds(doc).sort(), [1, 2, 3, 4]);
    });

    test('an empty folder says how to fill it', async () => {
        const { window, doc, api } = await loadChooser();
        api.storyboards.find(s => s.id === 1).folder_id = null;
        await window.loadStoryboards();
        window.selectFolder(10);
        assert.equal(doc.getElementById('folder-empty').hidden, false);
        assert.equal(cardIds(doc).length, 0);
        assert.ok(doc.querySelector('#storyboards-container .project-new-episode'), 'and offers to start one there');
    });

    test('folder and project names are escaped', async () => {
        const { window, doc, api } = await loadChooser();
        api.folders[0].name = '<img src=x>';
        api.storyboards[1].title = '<img src=y>';
        await window.loadStoryboards();
        assert.equal(doc.querySelector('#folder-tree img'), null);
    });
});

describe('managing folders', () => {
    function typeInto(window, input, text, key = 'Enter') {
        input.value = text;
        input.dispatchEvent(new window.KeyboardEvent('keydown', { key }));
    }
    const settle = () => new Promise((resolve) => setImmediate(resolve));

    test('New folder is created inside the selected folder', async () => {
        const { window, doc, api } = await loadChooser();
        window.selectFolder(10);
        window.startNewFolder();
        const input = doc.querySelector('.folder-group[data-parent="10"] .folder-name-input');
        assert.ok(input, 'inline name field inside YouTube');
        typeInto(window, input, ' Shorts ');
        await settle();
        assert.deepEqual(api.requests.at(-1), ['POST', '/api/folders', { name: 'Shorts', parent_folder_id: 10 }]);
        assert.match(doc.querySelector('[data-folder-node="10"]').textContent, /Shorts/);
    });

    test('New folder goes to the top level when All projects is selected; Escape cancels', async () => {
        const { window, doc, api } = await loadChooser();
        window.startNewFolder();
        const input = doc.querySelector('.folder-group[data-parent=""] .folder-name-input');
        typeInto(window, input, 'Ignored', 'Escape');
        await settle();
        assert.ok(!api.requests.some(([method]) => method === 'POST'));
        assert.equal(doc.querySelector('.folder-name-input'), null);
    });

    test('a folder is renamed inline', async () => {
        const { window, doc, api } = await loadChooser();
        window.startRenameFolder(11);
        const input = doc.querySelector('.folder-row[data-folder-id="11"] .folder-name-input');
        assert.equal(input.value, 'Robots');
        typeInto(window, input, 'Robot arms');
        await settle();
        assert.deepEqual(api.requests.at(-1), ['PUT', '/api/folders/11', { name: 'Robot arms' }]);
        assert.match(row(doc, 11).textContent, /Robot arms/);
    });

    test('deleting a folder happens at once with Undo, and its projects return to All projects', async () => {
        const { window, doc, api } = await loadChooser();
        window.selectFolder(10);
        const toast = window.deleteFolder(10);
        assert.equal(doc.querySelector('[data-folder-node="10"]'), null);
        assert.deepEqual(cardIds(doc), [1, 2, 3, 4], 'back on All projects with nothing lost');
        assert.match(doc.querySelector('.undo-toast').textContent, /Folder "YouTube" deleted\. Its 2 projects are in All projects\./);
        assert.ok(!api.requests.some(([method]) => method === 'DELETE'), 'nothing sent while Undo shows');
        await toast.finish();
        assert.ok(api.requests.some(([method, endpoint]) => method === 'DELETE' && endpoint === '/api/folders/10'));
    });

    test('Undo puts the folder, its subfolders and its projects back', async () => {
        const { window, doc, api } = await loadChooser();
        window.selectFolder(11);
        const toast = window.deleteFolder(10);
        toast.undo();
        assert.ok(doc.querySelector('[data-folder-node="10"] [data-folder-node="11"]'));
        assert.deepEqual(cardIds(doc), [3], 'Robots is selected again with its project');
        assert.ok(!api.requests.some(([method]) => method === 'DELETE'));
    });

    test('a delete the server refuses comes back and says so', async () => {
        const { window, doc, api } = await loadChooser();
        const flashes = [];
        window.showFlashMessage = (message) => flashes.push(message);
        window.apiRequest = async (endpoint, options = {}) => {
            if (options.method === 'DELETE') throw new Error('Folder not found');
            return api.request(endpoint, options);
        };
        await window.deleteFolder(10).finish();
        assert.ok(doc.querySelector('[data-folder-node="10"]'));
        assert.equal(flashes[0], 'Couldn\'t delete "YouTube". Folder not found');
    });

    test('double-click and F2 rename; Delete deletes', async () => {
        const { window, doc } = await loadChooser();
        row(doc, 11).dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true }));
        assert.equal(doc.querySelector('.folder-name-input').value, 'Robots');
        window.renderFolderTree();
        row(doc, 10).dispatchEvent(new window.KeyboardEvent('keydown', { key: 'F2' }));
        assert.equal(doc.querySelector('.folder-name-input').value, 'YouTube');
        window.renderFolderTree();
        row(doc, 11).dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Delete' }));
        assert.equal(row(doc, 11), null);
        assert.ok(doc.querySelector('.undo-toast'));
    });
});

describe('moving projects', () => {
    function dropOn(window, target, data) {
        const event = new window.Event('drop', { bubbles: true, cancelable: true });
        Object.defineProperty(event, 'dataTransfer', { value: { getData: (type) => data[type] || '' } });
        target.dispatchEvent(event);
    }
    const settle = () => new Promise((resolve) => setImmediate(resolve));

    test('dropping a project card on a folder moves it there', async () => {
        const { window, doc, api } = await loadChooser();
        dropOn(window, row(doc, 11), { 'application/x-filmcolab-project': '2' });
        await settle();
        assert.deepEqual(api.requests.at(-1), ['PUT', '/api/storyboards/2', { folder_id: 11 }]);
        window.selectFolder(11);
        assert.deepEqual(cardIds(doc), [2, 3]);
    });

    test('dropping on All projects moves it to the top level', async () => {
        const { window, doc, api } = await loadChooser();
        dropOn(window, row(doc, 'all'), { 'application/x-filmcolab-project': '1' });
        await settle();
        assert.deepEqual(api.requests.at(-1), ['PUT', '/api/storyboards/1', { folder_id: null }]);
    });

    test('dropping a folder on another folder nests it', async () => {
        const { window, doc, api } = await loadChooser();
        await window.createFolder('Archive', null);
        dropOn(window, row(doc, 20), { 'application/x-filmcolab-folder': '10' });
        await settle();
        assert.deepEqual(api.requests.at(-1), ['PUT', '/api/folders/10', { parent_folder_id: 20 }]);
        assert.ok(doc.querySelector('[data-folder-node="20"] [data-folder-node="10"]'));
    });

    test('only owned projects can be dragged', async () => {
        const { doc } = await loadChooser();
        assert.equal(doc.querySelector('.storyboard-card[data-storyboard-id="1"]').getAttribute('draggable'), 'true');
        assert.equal(doc.querySelector('.storyboard-card[data-storyboard-id="4"]').getAttribute('draggable'), null);
        assert.equal(row(doc, 'shared').dataset.dropFolder, undefined, 'Shared with me is not a drop target');
    });

    test('Move to folder lists nested folders and moves the project', async () => {
        const { window, doc, api, bootstrap } = await loadChooser();
        window.openMoveProjectModal(2);
        const select = doc.getElementById('move-project-folder');
        assert.deepEqual([...select.options].map(o => o.textContent), ['No series or folder', 'YouTube', '  Robots']);
        assert.deepEqual(bootstrap.events, [['show', 'moveProjectModal']]);
        select.value = '10';
        await doc.getElementById('move-project-confirm').onclick();
        assert.deepEqual(api.requests.at(-1), ['PUT', '/api/storyboards/2', { folder_id: 10 }]);
    });
});

describe('series and seasons (issue #480)', () => {
    async function loadSeries() {
        const page = await loadChooser();
        const { window, api } = page;
        api.folders = [
            { id: 10, name: 'Rover', parent_folder_id: null, position: 0, kind: 'series', colour: 4 },
            { id: 11, name: 'Season 2', parent_folder_id: 10, position: 0, kind: 'series', colour: null },
            { id: 12, name: 'Client work', parent_folder_id: null, position: 1, kind: 'folder', colour: null },
        ];
        api.storyboards[0].series_colour = 4;
        api.storyboards[0].series = 'Rover';
        await window.loadStoryboards();
        return page;
    }
    const cover = (doc, id) => doc.querySelector(`.storyboard-card[data-storyboard-id="${id}"] .project-cover`);

    test('a series has a dot in its colour, and a plain folder a folder', async () => {
        const { doc } = await loadSeries();
        assert.ok(row(doc, 10).querySelector('.series-dot.scene-colour-4'));
        assert.ok(row(doc, 12).querySelector('.bi-folder'));
        assert.equal(row(doc, 12).querySelector('.series-dot'), null);
    });

    test('covers in a series take its colour', async () => {
        const { doc } = await loadSeries();
        assert.ok(cover(doc, 1).classList.contains('scene-colour-4'));
    });

    test('the button makes a series, a season inside a series, a folder inside a plain folder', async () => {
        const { window, doc } = await loadSeries();
        const label = () => doc.getElementById('new-folder-label').textContent;
        assert.equal(label(), 'New series');
        window.selectFolder(10);
        assert.equal(label(), 'New season');
        window.selectFolder(12);
        assert.equal(label(), 'New folder');
    });

    test('a project moved into a season takes the series\' name and colour at once', async () => {
        const { window, doc } = await loadSeries();
        const moving = window.moveProject(2, 11);
        assert.ok(cover(doc, 2).classList.contains('scene-colour-4'));
        assert.equal(window.findStoryboard(2).series, 'Rover');
        await moving;
    });

    test('a project moved out of a series loses the name', async () => {
        const { window } = await loadSeries();
        await window.moveProject(1, null);
        assert.equal(window.findStoryboard(1).series, null);
        assert.equal(window.findStoryboard(1).series_colour, null);
    });

    test('choosing a colour recolours the covers before the server answers', async () => {
        const { window, doc, api } = await loadSeries();
        const changing = window.setSeriesColour(10, 7);
        assert.ok(cover(doc, 1).classList.contains('scene-colour-7'));
        await changing;
        assert.deepEqual(api.requests.at(-1), ['PUT', '/api/folders/10', { colour: 7 }]);
    });

    test('a series made a plain folder keeps the name on its projects', async () => {
        const { window, doc } = await loadSeries();
        await window.setFolderKind(10, 'folder');
        assert.ok(row(doc, 10).querySelector('.bi-folder'));
        assert.equal(window.findStoryboard(1).series, 'Rover');
        assert.equal(window.findStoryboard(1).series_colour, null);
    });

    test('a change the server refuses goes back and says so', async () => {
        const { window, doc, api } = await loadSeries();
        const flashes = [];
        window.showFlashMessage = (message) => flashes.push(message);
        window.apiRequest = async (endpoint, options = {}) => {
            if (options.method === 'PUT') throw new Error('Folder not found');
            return api.request(endpoint, options);
        };
        await window.setSeriesColour(10, 7);
        assert.ok(row(doc, 10).querySelector('.series-dot.scene-colour-4'));
        assert.equal(flashes[0], 'Couldn\'t change "Rover". Folder not found');
    });

    test('a click on a row\'s menu does not select the row', async () => {
        const { window, doc } = await loadSeries();
        row(doc, 10).querySelector('.series-swatch').dispatchEvent(new window.Event('click', { bubbles: true }));
        assert.equal(doc.getElementById('folder-heading').textContent, 'Home');
    });

    test('an empty series says so in its own word', async () => {
        const { window, doc } = await loadSeries();
        window.selectFolder(12);
        assert.equal(doc.getElementById('folder-empty').hidden, false);
        assert.equal(doc.getElementById('folder-empty-word').textContent, 'folder');
    });
});

describe('reordering folders (issue #481)', () => {
    async function loadThree() {
        const page = await loadChooser();
        page.api.folders = [
            { id: 10, name: 'A', parent_folder_id: null, position: 0 },
            { id: 11, name: 'B', parent_folder_id: null, position: 1 },
            { id: 12, name: 'C', parent_folder_id: null, position: 2 },
            { id: 13, name: 'Inside A', parent_folder_id: 10, position: 0 },
        ];
        page.api.request = ((request) => async (endpoint, options = {}) => {
            if (endpoint === '/api/folders/order') {
                page.api.requests.push(['PUT', endpoint, JSON.parse(options.body)]);
                return { folders: [] };
            }
            return request.call(page.api, endpoint, options);
        })(page.api.request);
        await page.window.loadStoryboards();
        return page;
    }
    const topLevel = (doc) => [...doc.querySelectorAll('.folder-group[data-parent=""] > li > .folder-row .folder-name')].map(n => n.textContent);

    test('Move down swaps with the next one at once and tells the server the order', async () => {
        const { window, doc, api } = await loadThree();
        const moving = window.moveFolderBy(10, 1);
        assert.deepEqual(topLevel(doc), ['B', 'A', 'C']);
        await moving;
        assert.deepEqual(api.requests.at(-1), ['PUT', '/api/folders/order', { parent_folder_id: null, folder_ids: [11, 10, 12] }]);
    });

    test('the first cannot move up, and its menu says so', async () => {
        const { window, doc, api } = await loadThree();
        await window.moveFolderBy(10, -1);
        assert.ok(!api.requests.some(([, endpoint]) => endpoint === '/api/folders/order'));
        const items = [...row(doc, 10).querySelectorAll('.dropdown-item')];
        assert.equal(items.find(i => /Move up/.test(i.textContent)).disabled, true);
        assert.equal(items.find(i => /Move down/.test(i.textContent)).disabled, false);
    });

    test('Alt and the down arrow moves the focused row', async () => {
        const { window, doc } = await loadThree();
        row(doc, 11).dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true }));
        assert.deepEqual(topLevel(doc), ['A', 'C', 'B']);
    });

    test('a folder dropped after another lands there, leaving its old parent', async () => {
        const { window, doc, api } = await loadThree();
        await window.placeFolder(13, 11, 'after');
        assert.deepEqual(topLevel(doc), ['A', 'B', 'Inside A', 'C']);
        assert.deepEqual(api.requests.at(-1), ['PUT', '/api/folders/order', { parent_folder_id: null, folder_ids: [10, 11, 13, 12] }]);
    });

    test('a folder cannot be placed inside itself', async () => {
        const { window, api } = await loadThree();
        await window.placeFolder(10, 13, 'before');
        assert.ok(!api.requests.some(([, endpoint]) => endpoint === '/api/folders/order'));
    });

    test('a drop on the top quarter of a row goes before it, the middle goes inside', async () => {
        const { window, doc } = await loadThree();
        const target = row(doc, 12);
        target.getBoundingClientRect = () => ({ top: 100, height: 32 });
        const drag = (clientY) => ({ clientY, dataTransfer: { types: ['application/x-filmcolab-folder'] } });
        assert.equal(window.folderDropSide(target, drag(102)), 'before');
        assert.equal(window.folderDropSide(target, drag(116)), null);
        assert.equal(window.folderDropSide(target, drag(130)), 'after');
        assert.equal(window.folderDropSide(target, { clientY: 102, dataTransfer: { types: ['application/x-filmcolab-project'] } }), null);
    });
});

describe('shelves (issue #482)', () => {
    async function loadShelves() {
        const page = await loadChooser();
        const { window, api } = page;
        api.folders = [
            { id: 10, name: 'Rover', parent_folder_id: null, position: 0, kind: 'series', colour: 4 },
            { id: 11, name: 'Season 2', parent_folder_id: 10, position: 0, kind: 'series', colour: null },
            { id: 12, name: 'Client work', parent_folder_id: null, position: 1, kind: 'folder', colour: null },
            { id: 13, name: 'Shorts', parent_folder_id: null, position: 2, kind: 'series', colour: 2 },
        ];
        api.storyboards = [
            { id: 1, title: 'Part 1', role: 'owner', folder_id: 10, series_position: 1 },
            { id: 2, title: 'Part 2', role: 'owner', folder_id: 10, series_position: 0 },
            { id: 3, title: 'Part 3', role: 'owner', folder_id: 11, series_position: null },
            { id: 4, title: 'Loose', role: 'owner', folder_id: null },
            { id: 5, title: 'Guest edit', role: 'editor', folder_id: null },
        ];
        api.request = ((request) => async (endpoint, options = {}) => {
            if (endpoint === '/api/storyboards/order') {
                api.requests.push(['PUT', endpoint, JSON.parse(options.body)]);
                return null;
            }
            return request.call(api, endpoint, options);
        })(api.request);
        await window.loadStoryboards();
        window.selectFolder('all');
        return page;
    }
    const shelf = (doc, key) => doc.querySelector(`.project-shelf[data-section="${key}"]`);
    const onShelf = (doc, key) => [...shelf(doc, key).querySelectorAll('.storyboard-card')].map(c => Number(c.dataset.storyboardId));
    const shelfNames = (doc) => [...doc.querySelectorAll('.project-shelf')].map(el => el.dataset.section);

    test('All projects is a shelf per series, season and folder in use, then the rest', async () => {
        const { doc } = await loadShelves();
        assert.deepEqual(shelfNames(doc), ['folder-10', 'folder-11', 'folder-13', 'loose', 'shared']);
        assert.match(shelf(doc, 'folder-11').querySelector('.project-shelf-name').textContent, /Rover, Season 2/);
        assert.match(shelf(doc, 'folder-13').textContent, /No projects yet/, 'an empty series still shows');
        assert.equal(shelf(doc, 'folder-12'), null, 'an empty plain folder does not');
    });

    test('a shelf is in episode order and says how many it holds', async () => {
        const { doc } = await loadShelves();
        assert.deepEqual(onShelf(doc, 'folder-10'), [2, 1]);
        assert.match(shelf(doc, 'folder-10').querySelector('.project-shelf-count').textContent, /2 projects/);
    });

    test('Move later reorders at once and tells the server the order', async () => {
        const { window, doc, api } = await loadShelves();
        const moving = window.moveEpisodeBy(2, 1);
        assert.deepEqual(onShelf(doc, 'folder-10'), [1, 2]);
        await moving;
        assert.deepEqual(api.requests.at(-1), ['PUT', '/api/storyboards/order', { folder_id: 10, storyboard_ids: [1, 2] }]);
    });

    test('a tile dropped on another shelf is filed there, in that place', async () => {
        const { window, doc, api } = await loadShelves();
        const to = shelf(doc, 'folder-10').querySelector('.project-grid');
        const item = doc.querySelector('.storyboard-card[data-storyboard-id="4"]');
        to.insertBefore(item, to.children[1]);
        await window.shelfDropped({ to, from: shelf(doc, 'loose').querySelector('.project-grid'), item, oldIndex: 0, newIndex: 1 });
        assert.deepEqual(api.requests.at(-1), ['PUT', '/api/storyboards/order', { folder_id: 10, storyboard_ids: [2, 4, 1] }]);
        assert.equal(window.findStoryboard(4).series, 'Rover');
        assert.deepEqual(onShelf(doc, 'folder-10'), [2, 4, 1]);
    });

    test('a tile dropped on Not in a series leaves its series', async () => {
        const { window, doc, api } = await loadShelves();
        const to = shelf(doc, 'loose').querySelector('.project-grid');
        const item = doc.querySelector('.storyboard-card[data-storyboard-id="1"]');
        to.append(item);
        await window.shelfDropped({ to, from: shelf(doc, 'folder-10').querySelector('.project-grid'), item, oldIndex: 1, newIndex: 1 });
        assert.deepEqual(api.requests.at(-1), ['PUT', '/api/storyboards/1', { folder_id: null }]);
    });

    test('an order the server refuses goes back and says so', async () => {
        const { window, doc, api } = await loadShelves();
        const flashes = [];
        window.showFlashMessage = (message) => flashes.push(message);
        window.apiRequest = async (endpoint, options = {}) => {
            if (endpoint === '/api/storyboards/order') throw new Error('Folder not found');
            return api.request(endpoint, options);
        };
        await window.orderShelf(10, [1, 2, 4]);
        assert.deepEqual(onShelf(doc, 'folder-10'), [2, 1]);
        assert.deepEqual(onShelf(doc, 'loose'), [4]);
        assert.equal(flashes[0], 'Couldn\'t move the project. Folder not found');
    });

    test('New episode names a project at the end of its shelf and makes it in that series', async () => {
        const { window, doc, api } = await loadShelves();
        api.request = ((request) => async (endpoint, options = {}) => {
            if (endpoint === '/api/storyboards' && options.method === 'POST') {
                api.requests.push(['POST', endpoint, JSON.parse(options.body)]);
                throw new Error('stop before leaving the page');
            }
            return request(endpoint, options);
        })(api.request);
        window.chosenTemplate = () => null; // script_templates.js is not loaded here
        const button = shelf(doc, 'folder-10').querySelector('.project-new-episode');
        assert.match(button.textContent, /New episode/);
        button.click();
        const form = doc.getElementById('create-storyboard-form');
        assert.equal(form.hidden, false);
        assert.equal(form.parentElement, shelf(doc, 'folder-10').querySelector('.project-grid'));
        assert.equal(form.nextElementSibling, null, 'last on the shelf');
        doc.getElementById('storyboard-title').value = 'Part 4';
        form.dispatchEvent(new window.Event('submit', { cancelable: true }));
        await new Promise((resolve) => setImmediate(resolve));
        assert.equal(api.requests.find(([method, endpoint]) => method === 'POST' && endpoint === '/api/storyboards')[2].folder_id, 10);
    });

    test('a plain folder offers New project, and one series alone shows its episodes in order', async () => {
        const { window, doc } = await loadShelves();
        window.selectFolder(12);
        assert.match(doc.querySelector('.project-new-episode').textContent, /New project/);
        window.selectFolder(10);
        assert.deepEqual(cardIds(doc), [2, 1]);
        assert.equal(doc.getElementById('storyboards-container').dataset.shelf, '10');
    });

    test('tiles in a folder can move earlier and later from their menu', async () => {
        const { doc } = await loadShelves();
        const labels = (id) => [...doc.querySelectorAll(`.storyboard-card[data-storyboard-id="${id}"] .dropdown-item`)].map(b => b.textContent.trim());
        assert.ok(labels(1).includes('Move earlier') && labels(1).includes('Move later'));
        assert.ok(!labels(4).includes('Move earlier'));
    });
});
