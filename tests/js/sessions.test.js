// Sessions (#94): apiRequest renews an expired login token from the refresh
// cookie once, and only a full login token is ever refreshed.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage } = require('./helpers');

function fakeJwt(claims) {
    const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
    return `${part({ alg: 'HS256' })}.${part(claims)}.signature`;
}

const LATER = Math.floor(Date.now() / 1000) + 3600;

function jsonResponse(status, body) {
    return { ok: status < 400, status, headers: { get: () => 'application/json' }, json: async () => body, text: async () => JSON.stringify(body) };
}

async function loadWithToken(token, routes) {
    const calls = [];
    const window = await loadPage({
        template: 'login.html',
        scripts: ['app.js'],
        setup: (w) => {
            w.localStorage.setItem('auth_token', token);
            w.fetch = async (url) => {
                calls.push(url);
                return routes(url, calls);
            };
        },
    });
    return { window, calls };
}

describe('session refresh', () => {
    test('a 401 refreshes once and retries with the new token', async () => {
        const fresh = fakeJwt({ sub: 'kev', tv: 0, exp: LATER });
        const { window, calls } = await loadWithToken(fakeJwt({ sub: 'kev', tv: 0, exp: LATER }), (url) => {
            if (url === '/api/auth/refresh') return jsonResponse(200, { access_token: fresh });
            const retried = calls.filter((c) => c === '/api/thing').length > 1;
            return retried ? jsonResponse(200, { ok: true }) : jsonResponse(401, { detail: 'expired' });
        });
        try {
            assert.equal(JSON.stringify(await window.apiRequest('/api/thing')), '{"ok":true}');
            assert.deepEqual([...calls], ['/api/thing', '/api/auth/refresh', '/api/thing']);
            assert.equal(window.localStorage.getItem('auth_token'), fresh);
        } finally {
            window.close();
        }
    });

    test('a display token is never refreshed', async () => {
        const { window, calls } = await loadWithToken(fakeJwt({ sub: 'kev', scope: 'teleprompter:display', exp: LATER }),
            () => jsonResponse(401, { detail: 'expired' }));
        window.eval('window.location.assign = () => {}');
        assert.equal(await window.refreshSession(), false);
        assert.equal(calls.length, 0);
        window.close();
    });

    test('tokenClaims reads a login token and rejects anything else', async () => {
        const { window } = await loadWithToken('not-a-jwt', () => jsonResponse(200, {}));
        assert.equal(window.tokenClaims(fakeJwt({ sub: 'kev' })).sub, 'kev');
        assert.equal(window.tokenClaims('fc_abc'), null);
        window.close();
    });
});
