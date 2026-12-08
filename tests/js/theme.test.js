const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage } = require('./helpers');

const KEY = 'filmcolab.theme';

// Loads a page with the theme script. `system` is the device's setting,
// `saved` the choice in localStorage and `profile` the one on the account.
async function loadTheme({ system = 'light', saved, profile, signedIn = false } = {}) {
    const requests = [];
    const media = { matches: system === 'dark', listeners: [] };
    media.addEventListener = (_, listener) => media.listeners.push(listener);
    const window = await loadPage({
        template: 'index.html',
        scripts: ['app.js', 'theme.js'],
        setup: (w) => {
            if (saved !== undefined) w.localStorage.setItem(KEY, saved);
            if (signedIn) w.localStorage.setItem('auth_token', 'token');
            w.matchMedia = () => media;
            w.fetch = async (url, options = {}) => {
                requests.push({ url, method: options.method || 'GET', body: options.body });
                return {
                    ok: true,
                    status: 200,
                    headers: { get: (name) => (name === 'content-type' ? 'application/json' : null) },
                    text: async () => JSON.stringify({ theme: profile ?? null }),
                };
            };
        },
    });
    await window.eval('initThemePicker()');
    return { window, requests, media };
}

const theme = (window) => window.document.documentElement.dataset.theme;
const checked = (window) => [...window.document.querySelectorAll('[data-theme-choice][aria-checked="true"]')]
    .map(item => item.dataset.themeChoice);

describe('theme', () => {
    test('with no choice the page follows the device', async () => {
        const light = await loadTheme({ system: 'light' });
        assert.equal(theme(light.window), 'light');
        const dark = await loadTheme({ system: 'dark' });
        assert.equal(theme(dark.window), 'dark');
        assert.equal(dark.window.document.documentElement.dataset.bsTheme, 'dark');
        assert.deepEqual(checked(dark.window), ['system']);
    });

    test('a saved choice wins over the device', async () => {
        const { window } = await loadTheme({ system: 'light', saved: 'dark' });
        assert.equal(theme(window), 'dark');
        assert.deepEqual(checked(window), ['dark']);
    });

    test('a garbled saved value falls back to System', async () => {
        const { window } = await loadTheme({ system: 'dark', saved: 'purple' });
        assert.equal(theme(window), 'dark');
        assert.deepEqual(checked(window), ['system']);
    });

    test('picking a theme paints it, ticks it and stores it', async () => {
        const { window, requests } = await loadTheme({ system: 'light' });
        window.document.querySelector('[data-theme-choice="dark"]').click();
        assert.equal(theme(window), 'dark');
        assert.deepEqual(checked(window), ['dark']);
        assert.equal(window.localStorage.getItem(KEY), 'dark');
        assert.deepEqual(requests, []); // signed out: nothing to save to
    });

    test('a signed-in pick is saved on the profile', async () => {
        const { window, requests } = await loadTheme({ signedIn: true, saved: 'light' });
        await window.eval("chooseTheme('dark')");
        const put = requests.find(r => r.method === 'PUT');
        assert.match(put.url, /\/api\/auth\/me$/);
        assert.deepEqual(JSON.parse(put.body), { theme: 'dark' });
    });

    test('an unknown choice is ignored', async () => {
        const { window } = await loadTheme({ saved: 'dark' });
        await window.eval("chooseTheme('sepia')");
        assert.equal(theme(window), 'dark');
        assert.equal(window.localStorage.getItem(KEY), 'dark');
    });

    test('a browser with no choice takes the profile\'s', async () => {
        const { window } = await loadTheme({ system: 'light', signedIn: true, profile: 'dark' });
        assert.equal(theme(window), 'dark');
        assert.equal(window.localStorage.getItem(KEY), 'dark');
        assert.deepEqual(checked(window), ['dark']);
    });

    test('a local choice is not replaced by the profile\'s', async () => {
        const { window, requests } = await loadTheme({ saved: 'light', signedIn: true, profile: 'dark' });
        assert.equal(theme(window), 'light');
        assert.deepEqual(requests, []);
    });

    test('System follows the device when it changes', async () => {
        const { window, media } = await loadTheme({ system: 'light' });
        media.matches = true;
        media.listeners.forEach(listener => listener());
        assert.equal(theme(window), 'dark');
    });

    test('a fixed choice ignores device changes', async () => {
        const { window, media } = await loadTheme({ system: 'light', saved: 'light' });
        media.matches = true;
        media.listeners.forEach(listener => listener());
        assert.equal(theme(window), 'light');
    });
});
