const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage } = require('./helpers');

// The page for /invite/{token} (Issue #137)
async function loadInvitePage({ invite, status = 200, loggedIn = false, accept } = {}) {
    const requests = [];
    const window = await loadPage({
        template: 'invite.html',
        context: { token: 'tok123' },
        url: 'http://localhost/invite/tok123',
        scripts: ['app.js'],
        setup: (w) => { if (loggedIn) w.localStorage.setItem('auth_token', 'test-token'); },
    });
    window.fetch = async (url) => {
        requests.push(['GET', url]);
        return { ok: status === 200, json: async () => invite };
    };
    window.apiRequest = async (endpoint, options) => {
        requests.push([options.method, endpoint]);
        return accept(endpoint);
    };
    const script = window.document.createElement('script');
    script.textContent = require('./helpers').readStaticScript('invite.js');
    window.document.body.appendChild(script);
    await new Promise(resolve => setTimeout(resolve, 0));
    return { window, requests };
}

const PENDING = { storyboard_title: 'Robot build', invited_by_username: 'kev', role: 'editor', status: 'pending' };
const visible = (window, id) => !window.document.getElementById(id).classList.contains('d-none');

describe('invitation page', () => {
    test('logged out: shows the invitation with register and login links that come back here', async () => {
        const { window, requests } = await loadInvitePage({ invite: PENDING });
        assert.deepEqual(requests, [['GET', '/api/invitations/tok123']]);
        assert.ok(visible(window, 'invite-pending'));
        assert.equal(window.document.getElementById('invite-heading').textContent, 'kev invited you to "Robot build"');
        assert.match(window.document.getElementById('invite-role').textContent, /^as an editor\./);
        assert.ok(visible(window, 'invite-logged-out'));
        assert.ok(!visible(window, 'invite-logged-in'));
        assert.equal(window.document.getElementById('invite-register-link').getAttribute('href'), '/register?next=%2Finvite%2Ftok123');
        assert.equal(window.document.getElementById('invite-login-link').getAttribute('href'), '/login?next=%2Finvite%2Ftok123');
    });

    test('logged in: one click accepts and opens the storyboard', async () => {
        const { window, requests } = await loadInvitePage({
            invite: PENDING, loggedIn: true, accept: () => ({ storyboard_id: 42 }),
        });
        assert.ok(visible(window, 'invite-logged-in'));
        let opened = null;
        window.openInvitedStoryboard = (id) => { opened = id; };
        await window.acceptInvite();
        assert.deepEqual(requests.at(-1), ['POST', '/api/invitations/tok123/accept']);
        assert.equal(opened, 42);
    });

    test('a failed accept shows why', async () => {
        const { window } = await loadInvitePage({
            invite: PENDING, loggedIn: true, accept: () => { throw new Error('This invitation has expired'); },
        });
        await window.acceptInvite();
        assert.equal(window.document.getElementById('invite-error').textContent, 'This invitation has expired');
    });

    for (const [state, pattern] of [['accepted', /already been used/], ['expired', /expired/]]) {
        test(`an ${state} invitation says so`, async () => {
            const { window } = await loadInvitePage({ invite: { ...PENDING, status: state } });
            assert.ok(visible(window, 'invite-unavailable'));
            assert.match(window.document.getElementById('invite-unavailable-message').textContent, pattern);
        });
    }

    test('an unknown link says it is not valid', async () => {
        const { window } = await loadInvitePage({ status: 404 });
        assert.ok(visible(window, 'invite-unavailable'));
        assert.match(window.document.getElementById('invite-unavailable-message').textContent, /not valid/);
    });
});

describe('?next= after login', () => {
    let window;
    test('only same-site paths are followed', async () => {
        window = await loadPage({ template: 'login.html', scripts: ['app.js'] });
        assert.equal(window.nextPathAfterLogin('?next=/invite/abc'), '/invite/abc');
        assert.equal(window.nextPathAfterLogin('?next=%2Finvite%2Fabc'), '/invite/abc');
        for (const bad of ['//evil.example', 'https://evil.example', 'javascript:alert(1)', '/\\evil.example', '']) {
            assert.equal(window.nextPathAfterLogin(`?next=${encodeURIComponent(bad)}`), '/storyboards', bad);
        }
        assert.equal(window.nextPathAfterLogin(''), '/storyboards');
    });

    test('the register and login links keep next', async () => {
        window = await loadPage({
            template: 'login.html', url: 'http://localhost/login?next=%2Finvite%2Fabc', scripts: ['app.js', 'auth.js'],
        });
        const register = [...window.document.querySelectorAll('a')].find(a => a.getAttribute('href').startsWith('/register'));
        assert.equal(register.getAttribute('href'), '/register?next=%2Finvite%2Fabc');
    });

    test('an unsafe next is dropped from the links', async () => {
        window = await loadPage({
            template: 'login.html', url: 'http://localhost/login?next=%2F%2Fevil.example', scripts: ['app.js', 'auth.js'],
        });
        const register = [...window.document.querySelectorAll('a')].find(a => a.getAttribute('href').startsWith('/register'));
        assert.equal(register.getAttribute('href'), '/register');
    });
});
