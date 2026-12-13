const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage } = require('./helpers');

const PROJECT = (id, title) => ({ id, title, role: 'owner', folder_id: null, created_at: '2026-10-01T00:00:00Z' });
const PLAN = { account_type: 'pro', storyboard_limit: -1, storyboard_count: 1, can_create: true };

// The projects page with a server that answers only when told to
async function loadChooser({ kept = null, token = 'a-test-token-0123456789', server }) {
    let answer;
    const waiting = new Promise((resolve) => { answer = resolve; });
    const window = await loadPage({
        template: 'storyboards.html',
        url: 'http://localhost/storyboards',
        scripts: ['app.js', 'dialogs.js', 'shot_kinds.js', 'shot_thumbnails.js', 'project_actions.js', 'project_folders.js', 'project_covers.js', 'storyboards.js'],
        stubs: { bootstrap: { Modal: { getOrCreateInstance: () => ({ show() {}, hide() {} }) } } },
        setup: (w) => {
            w.localStorage.setItem('auth_token', token);
            if (kept) w.localStorage.setItem('filmcolab.projects', JSON.stringify(kept));
        },
    });
    window.showFlashMessage = () => {};
    window.apiRequest = async (endpoint) => {
        await waiting;
        if (server === 'down') throw new Error('offline');
        return endpoint === '/api/folders' ? { folders: [] } : { storyboards: server, plan: PLAN };
    };
    const loading = window.loadStoryboards();
    return { window, doc: window.document, answer, loading };
}

const names = (doc) => [...doc.querySelectorAll('.project-tile-name')].map((el) => el.textContent);
const owner = 'a-test-token-0123456789'.slice(-16);

describe('the projects page draws at once (issue #470)', () => {
    test('a first visit shows the spinner, then the tiles, and keeps the list', async () => {
        const { window, doc, answer, loading } = await loadChooser({ server: [PROJECT(1, 'Robot build')] });
        assert.equal(doc.getElementById('storyboards-loading').hidden, false);
        answer(); await loading;
        assert.deepEqual(names(doc), ['Robot build']);
        const kept = JSON.parse(window.localStorage.getItem('filmcolab.projects'));
        assert.equal(kept.storyboards[0].title, 'Robot build');
        assert.equal(kept.owner, owner);
    });

    test('a return visit shows the kept tiles before the server answers', async () => {
        const kept = { owner, storyboards: [PROJECT(1, 'Robot build')], folders: [], plan: PLAN };
        const { doc, answer, loading } = await loadChooser({ kept, server: [PROJECT(1, 'Robot build'), PROJECT(2, 'New one')] });
        assert.deepEqual(names(doc), ['Robot build']);
        assert.equal(doc.getElementById('storyboards-loading').hidden, true);
        answer(); await loading;
        assert.deepEqual(names(doc), ['Robot build', 'New one'], 'the list from the server replaces it');
    });

    test('tiles are left alone when the server sends the same list', async () => {
        const list = [PROJECT(1, 'Robot build')];
        const { doc, answer, loading } = await loadChooser({ kept: { owner, storyboards: list, folders: [], plan: PLAN }, server: list });
        const tile = doc.querySelector('.project-tile');
        answer(); await loading;
        assert.equal(doc.querySelector('.project-tile'), tile, 'not drawn again');
    });

    test('a list kept by another login is not shown', async () => {
        const kept = { owner: 'someone-else', storyboards: [PROJECT(9, 'Not yours')], folders: [], plan: PLAN };
        const { doc, answer, loading } = await loadChooser({ kept, server: [] });
        assert.deepEqual(names(doc), []);
        answer(); await loading;
        assert.deepEqual(names(doc), []);
    });

    test('with the server down the kept tiles stay on screen', async () => {
        const kept = { owner, storyboards: [PROJECT(1, 'Robot build')], folders: [], plan: PLAN };
        const { doc, answer, loading } = await loadChooser({ kept, server: 'down' });
        answer(); await loading;
        assert.deepEqual(names(doc), ['Robot build']);
    });

    test('logging out drops the kept list', async () => {
        const { window, answer, loading } = await loadChooser({ server: [PROJECT(1, 'Robot build')] });
        answer(); await loading;
        window.removeAuthToken();
        assert.equal(window.localStorage.getItem('filmcolab.projects'), null);
    });
});
