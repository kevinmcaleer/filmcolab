const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { loadStoryboardPage, STORYBOARD_ID } = require('./storyboard_page');

const BASE = `/api/storyboards/${STORYBOARD_ID}`;

// The sharing API behind the dialog, in memory
class FakeShareApi {
    constructor(me) {
        this.me = me;
        this.people = [
            { user_id: 1, username: 'kev', full_name: 'Kev', role: 'owner' },
            { user_id: 2, username: 'sam', full_name: null, role: 'editor' },
        ];
        this.users = { ana: 3 };
        this.invites = [];
        this.emailConfigured = false;
        this.requests = [];
    }

    fail(detail) {
        throw new Error(detail);
    }

    async request(endpoint, options = {}) {
        const method = options.method || 'GET';
        const body = options.body ? JSON.parse(options.body) : null;
        this.requests.push([method, endpoint, body]);
        if (endpoint === `${BASE}/collaborators`) {
            if (method === 'GET') return this.people.map(p => ({ ...p }));
            const userId = this.users[body.username] || (body.email === 'ana@example.com' && 3);
            if (!userId) this.fail('User not found');
            this.people.push({ user_id: userId, username: 'ana', role: body.role });
            return this.people.at(-1);
        }
        const person = endpoint.match(/collaborators\/(\d+)$/);
        if (person) {
            const id = Number(person[1]);
            if (method === 'PATCH') this.people.find(p => p.user_id === id).role = body.role;
            if (method === 'DELETE') this.people = this.people.filter(p => p.user_id !== id);
            return null;
        }
        if (endpoint === `${BASE}/invitations`) {
            if (method === 'GET') return this.invites;
            const invite = {
                id: this.invites.length + 1, email: body.email, role: body.role, expired: false,
                expires_at: '2026-11-24T00:00:00Z', invite_url: `http://localhost/invite/tok${this.invites.length + 1}`,
            };
            this.invites.push(invite);
            return { ...invite, email_sent: this.emailConfigured };
        }
        const revoke = endpoint.match(/invitations\/(\d+)$/);
        if (revoke) {
            this.invites = this.invites.filter(i => i.id !== Number(revoke[1]));
            return null;
        }
        throw new Error(`unexpected ${method} ${endpoint}`);
    }
}

describe('Share dialog', () => {
    let window;
    let api;
    let shown;

    async function open(role, me = role === 'owner' ? 'kev' : 'sam') {
        ({ window } = await loadStoryboardPage());
        api = new FakeShareApi(me);
        shown = [];
        window.bootstrap = { Modal: { getOrCreateInstance: (el) => ({ show: () => shown.push(el.id), hide: () => {} }) } };
        window.localStorage.setItem('current_user', JSON.stringify({ username: me }));
        window.apiRequest = (endpoint, options) => api.request(endpoint, options);
        window.askConfirm = async () => true;
        window.eval(`storyboard = ${JSON.stringify({ id: STORYBOARD_ID, title: 'Robot build', role })}`);
        await window.shareStoryboard();
    }

    const doc = () => window.document;
    const people = () => [...doc().querySelectorAll('#share-people li')].map(li => li.textContent.replace(/\s+/g, ' ').trim());
    const invite = async (who, role = 'editor') => {
        const form = doc().getElementById('share-invite-form');
        form.elements.who.value = who;
        form.elements.role.value = role;
        await form.onsubmit(new window.Event('submit'));
    };
    const settle = () => new Promise(resolve => setTimeout(resolve, 0));

    test('Share opens the dialog instead of "coming soon"', async () => {
        await open('owner');
        assert.deepEqual(shown, ['shareModal']);
        assert.equal(doc().getElementById('shareModalLabel').textContent, 'Share "Robot build"');
        assert.match(people()[0], /Kev @kev you owner/);
        assert.match(people()[1], /^sam/);
    });

    test('the owner adds someone by username', async () => {
        await open('owner');
        await invite('@ana', 'viewer');
        assert.deepEqual(api.requests.find(r => r[0] === 'POST'), ['POST', `${BASE}/collaborators`, { username: 'ana', role: 'viewer' }]);
        assert.equal(people().length, 3);
        assert.equal(doc().getElementById('share-invite-who').value, '');
    });

    test('an unknown username shows the error in the dialog', async () => {
        await open('owner');
        await invite('nobody');
        assert.equal(doc().getElementById('share-error').textContent, 'User not found');
        assert.equal(people().length, 2);
    });

    test('an email with no account gets an invitation link to copy', async () => {
        await open('owner');
        await invite('new@example.com', 'viewer');
        assert.deepEqual(api.requests.filter(r => r[0] === 'POST').map(r => r[1]), [`${BASE}/collaborators`, `${BASE}/invitations`]);
        assert.ok(!doc().getElementById('share-invites-section').classList.contains('d-none'));
        assert.match(doc().getElementById('share-invites').textContent, /new@example\.com/);
        assert.match(doc().getElementById('share-notice').textContent, /copy their invite link/);
        assert.equal(doc().getElementById('share-error').textContent, '');
    });

    test('says when the invitation was emailed', async () => {
        await open('owner');
        api.emailConfigured = true;
        await invite('new@example.com');
        assert.match(doc().getElementById('share-notice').textContent, /Invitation emailed to new@example\.com/);
    });

    test('copy link writes the invite URL to the clipboard', async () => {
        await open('owner');
        await invite('new@example.com');
        let copied = null;
        Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: async (t) => { copied = t; } }, configurable: true });
        doc().querySelector('[data-copy]').click();
        await settle();
        assert.equal(copied, 'http://localhost/invite/tok1');
        assert.equal(doc().getElementById('share-notice').textContent, 'Invite link copied.');
    });

    test('without clipboard access the link is shown to copy by hand', async () => {
        await open('owner');
        await invite('new@example.com');
        Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: async () => { throw new Error('denied'); } }, configurable: true });
        doc().querySelector('[data-copy]').click();
        await settle();
        assert.match(doc().getElementById('share-notice').textContent, /http:\/\/localhost\/invite\/tok1/);
    });

    test('revoke removes a pending invitation', async () => {
        await open('owner');
        await invite('new@example.com');
        doc().querySelector('[data-revoke]').click();
        await settle(); await settle();
        assert.deepEqual(api.invites, []);
        assert.ok(doc().getElementById('share-invites-section').classList.contains('d-none'));
    });

    test('the owner changes a role and removes someone', async () => {
        await open('owner');
        const select = doc().querySelector('select[data-user-id="2"]');
        select.value = 'viewer';
        select.dispatchEvent(new window.Event('change', { bubbles: true }));
        await settle(); await settle();
        assert.deepEqual(api.requests.find(r => r[0] === 'PATCH'), ['PATCH', `${BASE}/collaborators/2`, { role: 'viewer' }]);
        assert.equal(doc().querySelector('select[data-user-id="2"]').value, 'viewer');

        doc().querySelector('[data-remove="2"]').click();
        await settle(); await settle();
        assert.deepEqual(people().length, 1);
    });

    test('collaborators see the list without controls and can leave', async () => {
        await open('editor');
        assert.ok(doc().getElementById('share-invite-form').classList.contains('d-none'));
        assert.equal(doc().querySelector('#share-people select'), null);
        assert.equal(doc().querySelector('[data-remove]'), null);
        assert.ok(api.requests.every(r => !r[1].endsWith('/invitations')));
        const leave = doc().getElementById('share-leave-btn');
        assert.ok(!leave.classList.contains('d-none'));
        let left = false;
        api.request = async (endpoint, options) => { left = options?.method === 'DELETE' && endpoint.endsWith('/collaborators/2'); };
        await leave.onclick();
        assert.ok(left);
    });

    test('the owner has no Leave button', async () => {
        await open('owner');
        assert.ok(doc().getElementById('share-leave-btn').classList.contains('d-none'));
    });

    test('names are escaped', async () => {
        ({ window } = await loadStoryboardPage());
        await open('owner');
        api.people.push({ user_id: 9, username: '<img src=x onerror=alert(1)>', role: 'viewer' });
        await window.refreshShareDialog();
        assert.equal(doc().querySelector('#share-people img'), null);
    });
});
