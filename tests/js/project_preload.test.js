const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage } = require('./helpers');

// The projects page with a fetch that records what was asked for
async function loadWith({ url = 'http://localhost/storyboards', warm = null } = {}) {
    const asked = [];
    const window = await loadPage({
        template: 'storyboards.html',
        url,
        scripts: ['app.js', 'project_preload.js'],
        setup: (win) => {
            win.localStorage.setItem('auth_token', 'token');
            if (warm) win.sessionStorage.setItem('filmcolab.warm', JSON.stringify(warm));
            win.fetch = async (endpoint) => {
                asked.push(endpoint);
                return {
                    ok: true, status: 200,
                    headers: { get: (name) => (name === 'content-type' ? 'application/json' : null) },
                    text: async () => JSON.stringify({ from: endpoint }),
                };
            };
        },
    });
    return { window, asked };
}

// Objects made inside the page belong to its window, so compare them as text
const same = (actual, expected) => assert.equal(JSON.stringify(actual), JSON.stringify(expected));

const FIVE = [
    '/api/storyboards/7', '/api/storyboards/7/characters', '/api/locations',
    '/api/storyboards/7/cards/hierarchy', '/api/script/storyboards/7/markdown',
];

describe('asking ahead (issue #471)', () => {
    test('the project page asks for everything at once, and each request takes its answer', async () => {
        const { window, asked } = await loadWith({ url: 'http://localhost/storyboards/7' });
        assert.deepEqual(asked, FIVE);
        const cards = await window.apiRequest('/api/storyboards/7/cards/hierarchy');
        same(cards, { from: '/api/storyboards/7/cards/hierarchy' });
        assert.equal(asked.length, 5, 'the answer was already on its way');
        await window.apiRequest('/api/storyboards/7/cards/hierarchy');
        assert.equal(asked.length, 6, 'a later request asks the server again');
    });

    test('a save is never answered from an answer asked for ahead', async () => {
        const { window, asked } = await loadWith({ url: 'http://localhost/storyboards/7' });
        await window.apiRequest('/api/script/storyboards/7/markdown', { method: 'PUT', body: '{}' });
        assert.equal(asked.length, 6);
    });

    test('the projects page asks for nothing until a tile is warmed', async () => {
        const { window, asked } = await loadWith();
        assert.deepEqual(asked, []);
        await window.warmProject(7);
        assert.equal(asked[0], '/api/storyboards/7?peek=true', 'warming does not count as opening');
        const warm = JSON.parse(window.sessionStorage.getItem('filmcolab.warm'));
        assert.equal(warm.id, 7);
        assert.equal(warm.answers.length, 5);
        await window.warmProject(7);
        assert.equal(asked.length, 5, 'a project that is still warm is not fetched again');
    });

    test('the project page uses a fresh warm copy and marks the project opened', async () => {
        const answers = FIVE.map((endpoint) => ({ warm: endpoint }));
        const { window, asked } = await loadWith({
            url: 'http://localhost/storyboards/7', warm: { id: 7, at: Date.now(), answers },
        });
        assert.deepEqual(asked, ['/api/storyboards/7']);
        same(await window.apiRequest('/api/locations'), { warm: '/api/locations' });
        same(await window.apiRequest('/api/storyboards/7'), { warm: '/api/storyboards/7' });
        assert.equal(window.sessionStorage.getItem('filmcolab.warm'), null);
    });

    test('an old warm copy, or one for another project, is not used', async () => {
        const answers = FIVE.map(() => ({}));
        const old = await loadWith({
            url: 'http://localhost/storyboards/7', warm: { id: 7, at: Date.now() - 60000, answers },
        });
        assert.deepEqual(old.asked, FIVE);
        const other = await loadWith({
            url: 'http://localhost/storyboards/7', warm: { id: 8, at: Date.now(), answers },
        });
        assert.deepEqual(other.asked, FIVE);
    });

    test('resting the pointer on a tile warms it, pressing warms it at once', async () => {
        const { window, asked } = await loadWith();
        const container = window.document.getElementById('storyboards-container');
        container.innerHTML = '<article data-storyboard-id="7"><a id="name">Robot</a></article>';
        window.warmProjectsOnHover(container);
        const name = window.document.getElementById('name');
        name.dispatchEvent(new window.Event('pointerdown', { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 10));
        assert.equal(asked.length, 5);
    });
});
