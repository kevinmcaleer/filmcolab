const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage } = require('./helpers');

const PROJECTS = [
    { id: 1, title: 'Rover: motors and encoders', role: 'owner', series: 'Rover', series_colour: 4, stage: 'edit', tags: ['robotics'] },
    { id: 2, title: 'MQTT in ten minutes', role: 'owner', series: 'MicroPython Basics', stage: 'script' },
    { id: 3, title: 'Rover: lidar mapping', role: 'owner', series: 'Rover', series_colour: 4, stage: 'script' },
    { id: 4, title: 'Old one', role: 'owner', archived_at: '2026-01-01T00:00:00Z' },
];
const FOLDERS = [
    { id: 10, name: 'Rover', parent_folder_id: null, kind: 'series', colour: 4 },
    { id: 11, name: 'Rover extras', parent_folder_id: null, kind: 'folder', colour: null },
];

async function loadAnyPage({ url = 'http://localhost/profile', fail = false, signedIn = true } = {}) {
    const window = await loadPage({
        template: 'base.html',
        url,
        scripts: ['app.js', 'quick_switcher.js'],
        stubs: { bootstrap: {} },
        setup: (w) => signedIn && w.localStorage.setItem('auth_token', 'test-token'),
    });
    const requests = [];
    const flashes = [];
    window.showFlashMessage = (message) => flashes.push(message);
    window.apiRequest = async (endpoint, options = {}) => {
        requests.push([options.method || 'GET', endpoint, options.body ? JSON.parse(options.body) : null]);
        if (endpoint === '/api/folders') return { folders: FOLDERS };
        if (options.method === 'POST') {
            if (fail) throw new Error('Your plan is full');
            return { id: 99 };
        }
        return { storyboards: PROJECTS };
    };
    const doc = window.document;
    const press = (key, target = doc.body) => target.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
    const input = () => doc.querySelector('.switcher-input');
    const type = (text) => {
        input().value = text;
        input().dispatchEvent(new window.Event('input', { bubbles: true }));
    };
    const rows = () => [...doc.querySelectorAll('.switcher-row')].map(row => row.querySelector('strong').textContent);
    // jsdom does not navigate: record where the page would go
    const went = [];
    window.switcherGo = (href) => went.push(href);
    return { window, doc, press, settle, input, type, rows, requests, flashes, went };
}

describe('quick switcher (issue #476)', () => {
    test('B opens a list of recent projects from any page, without the archived ones', async () => {
        const { doc, press, settle, rows, input } = await loadAnyPage();
        press('b');
        await settle();
        assert.equal(doc.querySelector('.switcher').hidden, false);
        assert.equal(doc.activeElement, input());
        assert.deepEqual(rows(), ['Rover: motors and encoders', 'MQTT in ten minutes', 'Rover: lidar mapping']);
        assert.equal(doc.querySelector('.switcher-row.is-chosen strong').textContent, 'Rover: motors and encoders');
        assert.equal(input().getAttribute('aria-activedescendant'), 'switcher-row-0');
    });

    test('the list this browser kept shows before the server answers', async () => {
        const { window, press, rows } = await loadAnyPage();
        window.localStorage.setItem('filmcolab.projects', JSON.stringify({ owner: 'test-token', storyboards: [PROJECTS[1]], folders: [] }));
        press('b');
        assert.deepEqual(rows(), ['MQTT in ten minutes']);
    });

    test('typing narrows, offers matching series and a new project with that name', async () => {
        const { doc, press, settle, type, rows } = await loadAnyPage();
        press('b');
        await settle();
        type('rov');
        assert.deepEqual(rows(), ['Rover: motors and encoders', 'Rover: lidar mapping', 'Rover', 'New project called “rov”']);
        assert.deepEqual([...doc.querySelectorAll('.switcher-head')].map(h => h.textContent), ['Projects', 'Series', 'Do']);
        assert.match(doc.querySelectorAll('.switcher-row')[2].textContent, /2 projects in this series/);
    });

    test('the arrows move, wrapping at the ends, and Enter opens the chosen project', async () => {
        const { doc, press, settle, input, went } = await loadAnyPage();
        press('b');
        await settle();
        press('ArrowDown', input());
        assert.equal(doc.querySelector('.is-chosen strong').textContent, 'MQTT in ten minutes');
        press('ArrowUp', input());
        press('ArrowUp', input());
        assert.equal(doc.querySelector('.is-chosen strong').textContent, 'Rover: lidar mapping');
        press('Enter', input());
        assert.deepEqual(went, ['/storyboards/3']);
    });

    test('a series opens the projects page on that series', async () => {
        const { window, doc, press, settle, type, went } = await loadAnyPage();
        press('b');
        await settle();
        type('rover');
        doc.querySelectorAll('.switcher-row')[2].click();
        assert.deepEqual(went, ['/storyboards']);
        assert.equal(JSON.parse(window.localStorage.getItem('project_chooser_prefs')).selectedFolder, 10);
    });

    test('the last row makes a project with the name typed and opens its script', async () => {
        const { press, settle, type, input, requests, went } = await loadAnyPage();
        press('b');
        await settle();
        type('Zebra crossing bot');
        press('Enter', input());
        await settle();
        assert.deepEqual(requests.at(-1), ['POST', '/api/storyboards', { title: 'Zebra crossing bot' }]);
        assert.deepEqual(went, ['/storyboards/99?start=1']);
    });

    test('a project that cannot be made says why', async () => {
        const { doc, press, settle, type, input, flashes } = await loadAnyPage({ fail: true });
        press('b');
        await settle();
        type('One too many');
        press('Enter', input());
        await settle();
        assert.equal(flashes[0], 'Couldn\'t start "One too many". Your plan is full');
        assert.equal(doc.querySelector('.switcher').hidden, true);
    });

    test('Esc closes and gives focus back; B while typing is a letter', async () => {
        const { doc, press, settle, input } = await loadAnyPage();
        const button = doc.getElementById('quick-switcher-button');
        button.focus();
        button.click();
        await settle();
        assert.equal(doc.querySelector('.switcher').hidden, false, 'the top bar button opens it too');
        press('b', input());
        assert.equal(doc.querySelector('.switcher').hidden, false);
        press('Escape', input());
        assert.equal(doc.querySelector('.switcher').hidden, true);
        assert.equal(doc.activeElement, button);
    });

    test('the project you are on is left out, and nothing opens when signed out', async () => {
        const onProject = await loadAnyPage({ url: 'http://localhost/storyboards/1' });
        onProject.press('b');
        await onProject.settle();
        assert.deepEqual(onProject.rows(), ['MQTT in ten minutes', 'Rover: lidar mapping']);
        const signedOut = await loadAnyPage({ signedIn: false });
        signedOut.press('b');
        assert.equal(signedOut.doc.querySelector('.switcher'), null);
    });
});
