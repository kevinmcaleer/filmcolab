const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, fakeBootstrap, settle } = require('./helpers');

const TOKENS = [
    { id: 2, name: 'Claude MCP', prefix: 'fc_abcdefg', created_at: '2026-10-24T10:00:00Z', last_used_at: null, revoked_at: null },
    { id: 1, name: 'Old laptop', prefix: 'fc_zyxwvut', created_at: '2026-10-01T10:00:00Z', last_used_at: '2026-10-02T10:00:00Z', revoked_at: '2026-10-03T10:00:00Z' },
];

async function loadProfile() {
    const window = await loadPage({
        template: 'profile.html',
        url: 'http://localhost/profile',
        scripts: ['app.js', 'dialogs.js', 'api_tokens.js'],
        setup: (w) => w.localStorage.setItem('auth_token', 'test-token'),
    });
    const requests = [];
    const flashes = [];
    let tokens = TOKENS.map(t => ({ ...t }));
    window.bootstrap = fakeBootstrap(window);
    window.showFlashMessage = (message, type) => flashes.push([type, message]);
    window.apiRequest = async (endpoint, options = {}) => {
        const method = options.method || 'GET';
        const body = options.body ? JSON.parse(options.body) : null;
        requests.push([method, endpoint, body]);
        if (method === 'GET') return { tokens };
        if (method === 'POST') {
            const created = { id: 3, name: body.name, prefix: 'fc_newtoke', created_at: '2026-10-24T12:00:00Z', last_used_at: null, revoked_at: null };
            tokens = [created, ...tokens];
            return { ...created, token: 'fc_newtoken-secret' };
        }
        const id = Number(endpoint.split('/').pop());
        tokens = tokens.map(t => t.id === id ? { ...t, revoked_at: '2026-10-24T13:00:00Z' } : t);
        return tokens.find(t => t.id === id);
    };
    window.initApiTokens();
    await new Promise(r => setTimeout(r, 0));
    return { window, requests, flashes };
}

function rows(window) {
    return [...window.document.querySelectorAll('#api-token-list tr')].map(tr =>
        [...tr.cells].map(td => td.textContent.trim()));
}

describe('API tokens on the profile page', () => {
    test('lists tokens with their prefix and a revoke button for active ones', async () => {
        const { window } = await loadProfile();
        const [active, revoked] = rows(window);
        assert.equal(active[0], 'Claude MCP');
        assert.equal(active[1], 'fc_abcdefg…');
        assert.equal(active[3], 'Never');
        assert.equal(active[4], 'Revoke');
        assert.equal(revoked[4], 'Revoked');
        assert.equal(window.document.querySelectorAll('#api-token-list button').length, 1);
    });

    test('shows an empty state', async () => {
        const { window } = await loadProfile();
        window.renderApiTokens([]);
        assert.deepEqual(rows(window), [['No tokens yet']]);
    });

    test('creating a token shows it once and refreshes the list', async () => {
        const { window, requests } = await loadProfile();
        const box = window.document.getElementById('api-token-new');
        assert.equal(box.hidden, true);
        window.document.getElementById('api-token-name').value = '  Agent  ';
        window.document.getElementById('api-token-form').dispatchEvent(new window.Event('submit', { cancelable: true }));
        await new Promise(r => setTimeout(r, 0));
        assert.deepEqual(requests[1], ['POST', '/api/auth/tokens', { name: 'Agent' }]);
        assert.equal(box.hidden, false);
        assert.equal(window.document.getElementById('api-token-value').value, 'fc_newtoken-secret');
        assert.equal(window.document.getElementById('api-token-name').value, '');
        assert.equal(rows(window)[0][0], 'Agent');
    });

    test('names the token in text, never as HTML', async () => {
        const { window } = await loadProfile();
        window.renderApiTokens([{ ...TOKENS[0], name: '<img src=x onerror=alert(1)>' }]);
        assert.equal(window.document.querySelector('#api-token-list img'), null);
    });

    test('revoking asks first, then marks the token revoked', async () => {
        const { window, requests, flashes } = await loadProfile();
        window.document.querySelector('#api-token-list button').click();
        await settle();
        const dialog = window.document.getElementById('app-dialog');
        assert.equal(dialog.querySelector('#app-dialog-title').textContent, 'Revoke "Claude MCP"?');
        assert.equal(dialog.querySelector('#app-dialog-confirm').textContent, 'Revoke');
        dialog.querySelector('#app-dialog-confirm').click();
        await settle();
        assert.deepEqual(requests[1], ['DELETE', '/api/auth/tokens/2', null]);
        assert.equal(rows(window)[0][4], 'Revoked');
        // The row says Revoked: no toast repeats it
        assert.deepEqual(flashes, []);
    });

    test('cancelling the dialog keeps the token', async () => {
        const { window, requests } = await loadProfile();
        window.document.querySelector('#api-token-list button').click();
        await settle();
        window.document.querySelector('#app-dialog [data-bs-dismiss="modal"]').click();
        await settle();
        assert.equal(requests.length, 1);
    });
});
