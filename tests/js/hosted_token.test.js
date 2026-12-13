// Pages hosted by the Final Cut panel sign in with its API token from #token= (issue #338)
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage } = require('./helpers');

function load(url) {
    return loadPage({
        template: 'companion.html',
        context: { storyboard_id: 9 },
        url,
        scripts: ['app.js'],
    });
}

describe('hosted API token', () => {
    test('an fc_ token in the address signs the page in, in memory only', async () => {
        const window = await load('http://localhost/storyboards/9/teleprompter?x=1#token=fc_abc-123');
        assert.equal(window.eval('getAuthToken()'), 'fc_abc-123');
        assert.equal(window.eval('isAuthenticated()'), true);
        assert.equal(window.localStorage.getItem('auth_token'), null);
        assert.equal(window.location.hash, '');
        assert.equal(window.location.search, '?x=1');
    });

    test('anything that is not an API token is ignored and left alone', async () => {
        const window = await load('http://localhost/storyboards/9/teleprompter#token=eyJhbGciOi');
        assert.equal(window.eval('getAuthToken()'), null);
        assert.equal(window.location.hash, '#token=eyJhbGciOi');
    });

    test('without a hosted token the login token is used', async () => {
        const window = await loadPage({
            template: 'companion.html',
            context: { storyboard_id: 9 },
            url: 'http://localhost/storyboards/9/teleprompter',
            scripts: ['app.js'],
            setup: (w) => w.localStorage.setItem('auth_token', 'jwt-token'),
        });
        assert.equal(window.eval('getAuthToken()'), 'jwt-token');
    });
});
