const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, fakeBootstrap, settle } = require('./helpers');

async function loadWorkspace(url = 'http://localhost/storyboards/7') {
    const window = await loadPage({
        template: 'storyboards.html',
        url,
        scripts: ['app.js', 'settings_dialog.js'],
    });
    window.bootstrap = { ...fakeBootstrap(window), Dropdown: { getOrCreateInstance: () => ({ hide() {} }) } };
    return { window, document: window.document };
}

// Clicks, then lets the dialog open (app.js waits for its script first)
async function click(window, element, options = {}) {
    const event = new window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...options });
    element.dispatchEvent(event);
    await settle();
    return event;
}

function profileLink(document) {
    return document.querySelector('#nav-user-menu a[href="/profile"]');
}

describe('Profile in the account menu', () => {
    test('opens a dialog over the page instead of leaving it', async () => {
        const { window, document } = await loadWorkspace();
        const event = await click(window, profileLink(document));
        assert.equal(event.defaultPrevented, true);
        assert.equal(window.location.pathname, '/storyboards/7');
        const dialog = document.getElementById('settings-dialog');
        assert.ok(dialog.classList.contains('show'));
        assert.equal(dialog.querySelector('iframe').getAttribute('src'), '/profile?embed=1');
        assert.equal(document.getElementById('settings-dialog-title').textContent, 'Profile');
    });

    test('Billing opens in the same dialog, and a hash is kept', async () => {
        const { window, document } = await loadWorkspace();
        await click(window, document.querySelector('#nav-user-menu a[href="/billing"]'));
        assert.equal(document.getElementById('settings-dialog-title').textContent, 'Billing');
        const link = document.createElement('a');
        link.href = '/profile#ai-coach';
        document.body.append(link);
        await click(window, link);
        assert.equal(document.querySelector('#settings-dialog iframe').getAttribute('src'), '/profile?embed=1#ai-coach');
    });

    test('a click with a modifier key, or on the profile page itself, still follows the link', async () => {
        const { window, document } = await loadWorkspace();
        assert.equal((await click(window, profileLink(document), { metaKey: true })).defaultPrevented, false);
        const onProfile = await loadWorkspace('http://localhost/profile');
        assert.equal((await click(onProfile.window, profileLink(onProfile.document))).defaultPrevented, false);
    });

    test('closing after a save tells the page; closing without one does not', async () => {
        const { window, document } = await loadWorkspace();
        let changed = 0;
        window.addEventListener('filmcolab:settings-changed', () => { changed += 1; });
        const dialog = () => document.getElementById('settings-dialog');
        const say = (action, origin = 'http://localhost') => window.dispatchEvent(new window.MessageEvent('message', {
            origin, data: { type: 'filmcolab:settings', action },
        }));

        await click(window, profileLink(document));
        say('close');
        assert.equal(dialog().classList.contains('show'), false);
        assert.equal(changed, 0);
        assert.equal(dialog().querySelector('iframe').getAttribute('src'), 'about:blank');

        await click(window, profileLink(document));
        say('saved', 'http://elsewhere.example');
        say('saved');
        say('close');
        assert.equal(changed, 1);
    });
});

describe('inside the dialog', () => {
    test('a change sent to the API counts as a save; reading does not', async () => {
        const { window } = await loadWorkspace('http://localhost/profile?embed=1');
        const told = [];
        window.tellSettingsParent = (action) => told.push(action);
        window.apiRequest = async () => ({});
        window.watchEmbeddedSaves();
        await window.apiRequest('/api/auth/me');
        assert.deepEqual(told, []);
        await window.apiRequest('/api/auth/me', { method: 'PUT', body: '{}' });
        await settle();
        assert.deepEqual(told, ['saved']);
    });

    test('the way back from OpenRouter only goes to a page on this site', async () => {
        const window = await loadPage({ template: 'openrouter_return.html', url: 'http://localhost/profile/openrouter', scripts: ['app.js', 'ai_settings.js'] });
        const key = 'filmcolab.settings.return';
        assert.equal(window.openRouterReturnPage(), '/profile#ai-coach');
        window.sessionStorage.setItem(key, JSON.stringify({ page: '/storyboards/7', reopen: { path: '/profile', hash: '#ai-coach' } }));
        assert.equal(window.openRouterReturnPage(), '/storyboards/7');
        window.sessionStorage.setItem(key, JSON.stringify({ page: '//elsewhere.example/' }));
        assert.equal(window.openRouterReturnPage(), '/profile#ai-coach');
    });

    test('back on the page it was opened over, the dialog opens again', async () => {
        const window = await loadPage({
            template: 'storyboards.html',
            url: 'http://localhost/storyboards/7',
            scripts: [],
        });
        window.bootstrap = fakeBootstrap(window);
        window.sessionStorage.setItem('filmcolab.settings.return', JSON.stringify({
            page: '/storyboards/7', reopen: { path: '/profile', hash: '#ai-coach' },
        }));
        const element = window.document.createElement('script');
        element.textContent = require('./helpers').readStaticScript('settings_dialog.js');
        window.document.body.append(element);
        const dialog = window.document.getElementById('settings-dialog');
        assert.ok(dialog.classList.contains('show'));
        assert.equal(dialog.querySelector('iframe').getAttribute('src'), '/profile?embed=1#ai-coach');
        assert.equal(window.sessionStorage.getItem('filmcolab.settings.return'), null);
    });
});
