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
        scripts: ['app.js', 'dialogs.js', 'shot_kinds.js', 'shot_thumbnails.js', 'project_actions.js', 'project_folders.js', 'project_covers.js', 'storyboards.js'],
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
        assert.match(card(doc, 2).textContent, /Can edit/);
    });

    test('a project with no role (old API) gets no owner actions', async () => {
        const { window } = await loadChooser();
        assert.equal(window.canManageProject({ id: 3 }), false);
        assert.equal(window.canManageProject({ id: 3, role: 'owner' }), true);
    });

    test('Edit details opens the modal filled in and updates the card without a reload', async () => {
        const { window, doc, requests, bootstrap } = await loadChooser();
        window.editStoryboardModal(1);
        const form = doc.getElementById('edit-project-form');
        assert.deepEqual(bootstrap.events, [['show', 'editProjectModal']]);
        assert.equal(form.elements.title.value, 'Robot build');
        assert.equal(form.elements.description.value, 'Episode 3');

        form.elements.title.value = '  Robot arm build ';
        await form.onsubmit(new window.Event('submit'));
        assert.deepEqual(requests.at(-1), ['PUT', '/api/storyboards/1', {
            title: 'Robot arm build', description: 'Episode 3', video_format: null, series: null, tags: [],
            target_seconds: null, hook_style: null, target_publish_date: null, writing_style: null, build_stage: null,
        }]);
        assert.deepEqual(bootstrap.events.at(-1), ['hide', 'editProjectModal']);
        assert.match(card(doc, 1).querySelector('.project-tile-name').textContent, /Robot arm build/);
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

    test('Delete takes the tile away at once and offers Undo; nothing is deleted until the toast ends (#473)', async () => {
        const { window, doc, requests, bootstrap } = await loadChooser();
        window.deleteProjectFromTile(1);
        assert.equal(card(doc, 1), null);
        assert.ok(card(doc, 2));
        assert.deepEqual(bootstrap.events, [], 'no dialog');
        assert.match(doc.querySelector('.undo-toast').textContent, /Deleted "Robot build"/);
        assert.ok(!requests.some(([method]) => method === 'DELETE'), 'nothing deleted yet');

        await window.finishPendingUndoToasts();
        assert.ok(requests.some(([method, endpoint]) => method === 'DELETE' && endpoint === '/api/storyboards/1'));
        assert.equal(card(doc, 1), null);
        assert.equal(requests.filter(([method, endpoint]) => method === 'GET' && endpoint.startsWith('/api/storyboards')).length, 1, 'the list is not reloaded');
    });

    test('Undo puts a deleted tile back where it was and deletes nothing', async () => {
        const { window, doc, requests } = await loadChooser();
        window.deleteProjectFromTile(1);
        doc.querySelector('.undo-toast-action').click();
        assert.deepEqual([...doc.querySelectorAll('.storyboard-card')].map(c => c.dataset.storyboardId), ['1', '2']);
        await window.finishPendingUndoToasts();
        assert.ok(!requests.some(([method]) => method === 'DELETE'));
    });

    test('a delete the server refuses puts the tile back and says so', async () => {
        const { window, doc } = await loadChooser();
        const flashes = [];
        window.showFlashMessage = (message) => flashes.push(message);
        const api = window.apiRequest;
        window.apiRequest = async (endpoint, options = {}) => {
            if (options.method === 'DELETE') throw new Error('Only the owner can do that');
            return api(endpoint, options);
        };
        window.deleteProjectFromTile(1);
        await window.finishPendingUndoToasts();
        assert.ok(card(doc, 1));
        assert.equal(flashes[0], 'Couldn\'t delete "Robot build". Only the owner can do that');
    });

    test('deleting a project frees a place on the plan at once', async () => {
        const { window, doc } = await loadChooser();
        window.showProjects({
            storyboards: [{ ...OWNED }], folders: [],
            plan: { account_type: 'free', storyboard_limit: 1, storyboard_count: 1, can_create: false },
        });
        window.deleteProjectFromTile(1);
        assert.equal(doc.getElementById('plan-count').textContent, '0 of 1 on the Free plan');
        doc.querySelector('.undo-toast-action').click();
        assert.equal(doc.getElementById('plan-count').textContent, '1 of 1 on the Free plan');
    });

    test('project titles are escaped in the card actions', async () => {
        const { doc } = await loadChooser([{ ...OWNED, title: '"><img src=x>' }]);
        assert.equal(doc.querySelector('img:not(.app-bar-logo)'), null);
    });
});

describe('project tiles', () => {
    const FULL = { ...OWNED, scene_shots: [2, 2, 1], duration_seconds: 59, edited_at: new Date(Date.now() - 2 * 86400000).toISOString() };

    test('a tile says how big the project is and when it was last edited', async () => {
        const { doc } = await loadChooser([FULL]);
        const meta = [...card(doc, 1).querySelectorAll('.project-tile-meta')].map(p => p.textContent.replace(/\s+/g, ' ').trim());
        assert.deepEqual(meta, ['Script · 3 scenes, 5 shots, 0:59', 'Edited 2 days ago']);
    });

    test('the strip has one block per scene, in the scene colours, sized by its shots', async () => {
        const { doc } = await loadChooser([FULL]);
        const blocks = [...card(doc, 1).querySelectorAll('.project-strip-scene')];
        assert.deepEqual(blocks.map(b => b.className.match(/scene-colour-\d/)[0]), ['scene-colour-1', 'scene-colour-2', 'scene-colour-3']);
        assert.deepEqual(blocks.map(b => b.style.flexGrow), ['2', '2', '1']);
    });

    test('scene colours repeat after eight, and an empty project has an empty strip', async () => {
        const { doc } = await loadChooser([{ ...FULL, scene_shots: Array(9).fill(1) }, { ...OWNED, id: 5, title: 'New' }]);
        assert.ok(card(doc, 1).querySelectorAll('.project-strip-scene')[8].classList.contains('scene-colour-1'));
        assert.equal(card(doc, 5).querySelectorAll('.project-strip-scene').length, 0);
        assert.match(card(doc, 5).textContent, /No shots yet/);
    });

    test('the name is a link to the project, and the actions are in one menu', async () => {
        const { doc } = await loadChooser([FULL]);
        assert.equal(card(doc, 1).querySelector('.project-tile-name').getAttribute('href'), '/storyboards/1');
        const labels = [...card(doc, 1).querySelectorAll('.dropdown-item')].map(b => b.textContent.trim());
        assert.deepEqual(labels, ['Pin to Home', 'Edit details', 'Move to series or folder', 'Archive', 'Delete']);
        assert.equal(card(doc, 1).querySelector('.project-menu-button').getAttribute('aria-label'), 'More for Robot build');
    });

    test('a project with a main video links to it on YouTube', async () => {
        const video = { video_id: 'dQw4w9WgXcQ', title: 'Robot arm build', thumbnail_url: 'https://i.ytimg.com/a.jpg', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' };
        const { doc } = await loadChooser([{ ...FULL, main_video: video }, { ...OWNED, id: 5, title: 'New' }]);
        const link = card(doc, 1).querySelector('.project-tile-video');
        assert.equal(link.getAttribute('href'), video.url);
        assert.equal(card(doc, 1).querySelector('.project-cover img').getAttribute('src'), video.thumbnail_url, 'its thumbnail is the cover (#479)');
        assert.match(link.textContent, /Robot arm build/);
        assert.equal(card(doc, 5).querySelector('.project-tile-video'), null);
    });

    test('with no projects the page shows one sentence and New project', async () => {
        const { doc } = await loadChooser([]);
        assert.equal(doc.getElementById('storyboards-empty').hidden, false);
        assert.equal(doc.getElementById('chooser-layout').hidden, true);
        assert.match(doc.querySelector('#storyboards-empty .btn-primary').textContent, /New project/);
    });
});

describe('video attributes', () => {
    const PICO = { ...OWNED, video_format: 'tutorial', series: 'Pico', tags: ['micropython', 'robots'],
        target_seconds: 480, hook_style: 'Result first', target_publish_date: '2026-12-20' };
    const ARDUINO = { ...OWNED, id: 3, title: 'Arduino', video_format: 'review', series: 'Arduino', tags: ['robots'] };

    test('the dialog shows the attributes and sends them back', async () => {
        const { window, doc, requests } = await loadChooser([PICO]);
        window.editStoryboardModal(1);
        const form = doc.getElementById('edit-project-form');
        assert.equal(form.elements.video_format.value, 'tutorial');
        assert.equal(form.elements.tags.value, 'micropython, robots');
        assert.equal(form.elements.target_length.value, '8:00');
        assert.equal(form.elements.target_publish_date.value, '2026-12-20');
        form.elements.tags.value = 'pico, , servo ';
        form.elements.target_length.value = '10:30';
        form.elements.series.value = '';
        await form.onsubmit(new window.Event('submit'));
        const body = requests.at(-1)[2];
        assert.deepEqual(body.tags, ['pico', 'servo']);
        assert.equal(body.target_seconds, 630);
        assert.equal(body.series, null);
        assert.equal(body.hook_style, 'Result first');
    });

    test('a length that is not minutes:seconds is refused before saving', async () => {
        const { window, doc, requests } = await loadChooser([PICO]);
        window.editStoryboardModal(1);
        const form = doc.getElementById('edit-project-form');
        form.elements.target_length.value = 'eight minutes';
        await form.onsubmit(new window.Event('submit'));
        assert.match(doc.getElementById('edit-project-error').textContent, /minutes:seconds/);
        assert.ok(!requests.some(([method]) => method === 'PUT'));
    });

    test('target lengths parse as minutes or minutes:seconds', async () => {
        const { window } = await loadChooser([]);
        assert.equal(window.parseTargetLength(''), null);
        assert.equal(window.parseTargetLength('8'), 480);
        assert.equal(window.parseTargetLength(' 1:05 '), 65);
        assert.throws(() => window.parseTargetLength('1:75'));
        assert.throws(() => window.parseTargetLength('0'));
    });

    test('a tile shows format, series, plan and topic tags', async () => {
        const { doc } = await loadChooser([PICO]);
        const tile = card(doc, 1);
        assert.deepEqual([...tile.querySelectorAll('.project-tile-tags .project-tile-tag')].map(t => t.textContent), ['Tutorial', 'Pico']);
        assert.deepEqual([...tile.querySelectorAll('.project-topic')].map(t => t.textContent), ['micropython', 'robots']);
        assert.match(tile.textContent, /8:00 planned, publish by Dec 20, 2026/);
    });

    test('typing in Find narrows the tiles by name, series, tag or format (issue #483)', async () => {
        const { window, doc } = await loadChooser([PICO, ARDUINO, SHARED]);
        const shown = () => [...doc.querySelectorAll('.storyboard-card')].map(c => Number(c.dataset.storyboardId)).sort();
        const find = doc.getElementById('project-find');
        const type = (text) => {
            find.value = text;
            find.dispatchEvent(new window.Event('input', { bubbles: true }));
        };
        type('robots');
        assert.deepEqual(shown(), [1, 3], 'by tag');
        assert.equal(doc.getElementById('folder-heading').textContent, '2 projects found');
        type('TUTORIAL');
        assert.deepEqual(shown(), [1], 'by format, whatever the capitals');
        type('pico');
        assert.deepEqual(shown(), [1], 'by series');
        type('kev');
        assert.deepEqual(shown(), [2], 'by name, shared projects too');
        type('robots tutorial');
        assert.deepEqual(shown(), [1], 'every word has to match');
        type('#micropython');
        assert.deepEqual(shown(), [1]);
        type('nothing like this');
        assert.equal(doc.getElementById('filter-empty').hidden, false);
        assert.equal(doc.getElementById('folder-heading').textContent, 'No projects found');
        find.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }));
        assert.equal(find.value, '');
        assert.deepEqual(shown(), [1, 2, 3], 'Esc clears');
    });

    test('keys: / finds, arrows move between tiles, P pins the one in focus', async () => {
        const { window, doc, requests } = await loadChooser([PICO, ARDUINO]);
        const press = (key, target = doc.body) => target.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
        const focused = () => Number(doc.activeElement.closest('.storyboard-card')?.dataset.storyboardId);
        press('/');
        assert.equal(doc.activeElement, doc.getElementById('project-find'));
        press('ArrowDown', doc.getElementById('project-find'));
        assert.equal(focused(), 1, 'down from the field goes to the first tile');
        press('ArrowRight', doc.activeElement);
        assert.equal(focused(), 3);
        press('ArrowLeft', doc.activeElement);
        assert.equal(focused(), 1);
        press('p', doc.activeElement);
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.ok(requests.some(([method, endpoint]) => method === 'PUT' && endpoint === '/api/storyboards/1/pin'));
        assert.equal(focused(), 1, 'focus stays on the tile');
    });

    test('typing a letter in the field is not a key', async () => {
        const { window, doc } = await loadChooser([PICO]);
        const find = doc.getElementById('project-find');
        find.focus();
        find.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'n', bubbles: true }));
        assert.equal(doc.getElementById('create-storyboard-form').hidden, true);
    });

    test('the series field suggests series already in use', async () => {
        const { doc } = await loadChooser([PICO, ARDUINO]);
        assert.deepEqual([...doc.querySelectorAll('#project-series-options option')].map(o => o.value), ['Arduino', 'Pico']);
    });
});

describe('plan count and limit', () => {
    test('the count names the plan', async () => {
        const { window } = await loadChooser();
        assert.equal(window.planCountText({ account_type: 'free', storyboard_limit: 1, storyboard_count: 1 }), '1 of 1 on the Free plan');
        assert.equal(window.planCountText({ account_type: 'pro', storyboard_limit: -1, storyboard_count: 12 }), '12 projects on the Pro plan');
    });

    test('at the limit the count stays quiet until New project is pressed (#320)', async () => {
        const { window, doc } = await loadChooser();
        const notice = doc.getElementById('plan-limit-message');
        const button = doc.getElementById('new-storyboard-btn');
        window.updatePlanInfo({ account_type: 'free', storyboard_limit: 1, storyboard_count: 1, can_create: false, upgrade_message: 'Upgrade to Premium to add more.' });
        assert.equal(notice.hidden, true);
        assert.equal(doc.getElementById('plan-count').textContent, '1 of 1 on the Free plan');

        const click = new window.MouseEvent('click', { bubbles: true, cancelable: true });
        button.dispatchEvent(click);
        assert.ok(click.defaultPrevented);
        assert.equal(notice.hidden, false);
        assert.match(notice.textContent, /You have used every project on your plan\. Upgrade to Premium to add more\./);
        assert.equal(notice.querySelector('a').getAttribute('href'), '/billing');

        window.updatePlanInfo({ account_type: 'premium', storyboard_limit: 10, storyboard_count: 1, can_create: true });
        assert.equal(notice.hidden, true);
        const open = new window.MouseEvent('click', { bubbles: true, cancelable: true });
        button.dispatchEvent(open);
        assert.equal(doc.getElementById('create-storyboard-form').hidden, false, 'with room, the name tile opens (#474)');
        assert.equal(doc.getElementById('plan-count').textContent, '1 of 10 on the Premium plan');
    });
});

describe('archiving from the chooser', () => {
    const ARCHIVED = { id: 3, title: 'Finished', role: 'owner', archived_at: '2026-10-01T00:00:00Z', created_at: '2026-09-01T00:00:00Z' };

    test('archived projects are in the Archive row, fetched when it is first opened (issue #483)', async () => {
        const { window, doc, requests } = await loadChooser([OWNED, ARCHIVED]);
        assert.equal(card(doc, 3), null);
        const row = () => doc.querySelector('.folder-row[data-folder-key="archive"]');
        assert.equal(row().querySelector('.folder-count').textContent, '', 'no count before it is fetched');
        await window.openArchive();
        assert.ok(requests.some(([, endpoint]) => endpoint === '/api/storyboards?page_size=100&include_archived=true'));
        assert.equal(doc.getElementById('folder-heading').textContent, 'Archive');
        assert.ok(card(doc, 3).classList.contains('storyboard-archived'));
        assert.equal(card(doc, 1), null, 'only archived projects are here');
        assert.equal(row().querySelector('.folder-count').textContent, '1');
        window.selectFolder('all');
        assert.ok(card(doc, 1));
        assert.equal(card(doc, 3), null, 'and they stay out of every other row');
    });

    test('Archive on a card drops it from the list at once and tells the server', async () => {
        const { window, doc, requests } = await loadChooser();
        assert.match(card(doc, 1).querySelector('.dropdown-menu').textContent, /Archive/);
        const done = window.archiveStoryboard(1, true);
        assert.equal(card(doc, 1), null, 'gone before the server answers');
        await done;
        assert.ok(requests.some(([method, endpoint]) => method === 'POST' && endpoint === '/api/storyboards/1/archive'));
        assert.equal(requests.filter(([method, endpoint]) => method === 'GET' && endpoint.startsWith('/api/storyboards')).length, 1, 'the list is not reloaded');
    });

    test('Undo after Archive brings the tile back and unarchives it', async () => {
        const { window, doc, requests } = await loadChooser();
        await window.archiveStoryboard(1, true);
        assert.match(doc.querySelector('.undo-toast').textContent, /Archived "Robot build"/);
        doc.querySelector('.undo-toast-action').click();
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.ok(card(doc, 1));
        assert.ok(requests.some(([method, endpoint]) => method === 'POST' && endpoint === '/api/storyboards/1/unarchive'));
    });

    test('an archive the server refuses puts the tile back', async () => {
        const { window, doc } = await loadChooser();
        const api = window.apiRequest;
        window.apiRequest = async (endpoint, options = {}) => {
            if (endpoint.endsWith('/archive')) throw new Error('Only the owner can do that');
            return api(endpoint, options);
        };
        await window.archiveStoryboard(1, true);
        assert.ok(card(doc, 1));
        assert.ok(!card(doc, 1).classList.contains('storyboard-archived'));
    });

    test('Unarchive in the Archive row sends it back to the other rows', async () => {
        const { window, doc } = await loadChooser([ARCHIVED]);
        await window.openArchive();
        assert.match(card(doc, 3).querySelector('.dropdown-menu').textContent, /Unarchive/);
        await window.archiveStoryboard(3, false);
        assert.equal(card(doc, 3), null, 'gone from the archive at once');
        assert.equal(doc.getElementById('archive-empty').hidden, false);
        window.selectFolder('all');
        assert.ok(!card(doc, 3).classList.contains('storyboard-archived'));
    });

    test('a project archived while the archive is loaded shows there', async () => {
        const { window, doc } = await loadChooser();
        await window.openArchive();
        window.selectFolder('all');
        await window.archiveStoryboard(1, true);
        assert.equal(card(doc, 1), null);
        window.selectFolder('archive');
        assert.ok(card(doc, 1).classList.contains('storyboard-archived'));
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
