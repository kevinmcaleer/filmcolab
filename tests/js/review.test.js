const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, fakeBootstrap } = require('./helpers');

const CUT = {
    id: 7, title: 'Rough cut', status: 'ready', fps_num: 25, fps_den: 1, frame_count: 250, start_timecode: '01:00:00:00',
    duration_seconds: 10, filmstrip_frames: 10, filmstrip_interval: 1,
    proxy_url: '/api/cuts/7/media/proxy?token=t', poster_url: '/api/cuts/7/media/poster?token=t', filmstrip_url: '/api/cuts/7/media/filmstrip?token=t',
};

function respond(status, body) {
    return { ok: status < 400, status, json: async () => body };
}

async function loadReviewPage(routes) {
    const window = await loadPage({
        template: 'review.html',
        context: { review_token: 'tok' },
        url: 'http://localhost/review/tok',
        scripts: ['app.js', 'review_player.js', 'video_notes.js', 'review.js'],
        // Live notes would open a real socket; watchNotes has its own tests
        setup: (w) => { w.WebSocket = undefined; },
    });
    const requests = [];
    window.fetch = async (url, options = {}) => {
        const method = options.method || 'GET';
        if (url.endsWith('/notes')) return respond(200, []);
        requests.push([method, url, options.body ? JSON.parse(options.body) : null]);
        return routes(method, url, options);
    };
    window.HTMLMediaElement.prototype.pause = () => {};
    window.HTMLMediaElement.prototype.load = () => {};
    return { window, requests };
}

const visible = (window, id) => !window.document.getElementById(id).hidden;

describe('the review page', () => {
    test('asks a new guest for their name and email, then shows the cut', async () => {
        const { window, requests } = await loadReviewPage((method, url) => {
            if (method === 'GET') return respond(200, { title: 'Rough cut', needs_password: false, reviewer: null, cut: null });
            return respond(200, { title: 'Rough cut', needs_password: false, reviewer: { name: 'Sam', email: 's@example.com' }, cut: CUT });
        });
        await window.initReviewPage();
        assert.ok(visible(window, 'review-join'));
        assert.equal(window.document.getElementById('review-join-title').textContent, 'Review Rough cut');
        assert.equal(window.document.getElementById('review-password-field').hidden, true);

        const form = window.document.getElementById('review-join-form');
        form.elements.name.value = 'Sam';
        form.elements.email.value = 's@example.com';
        await window.submitJoin({ preventDefault() {}, target: form });
        assert.deepEqual(requests[1], ['POST', '/api/review/tok/join', { name: 'Sam', email: 's@example.com', password: null }]);
        assert.ok(visible(window, 'review-main'));
        assert.equal(window.document.getElementById('review-who').textContent, 'Reviewing as Sam');
    });

    test('a returning guest goes straight to the cut', async () => {
        const { window } = await loadReviewPage(() =>
            respond(200, { title: 'Rough cut', needs_password: false, reviewer: { name: 'Sam', email: 's@example.com' }, cut: CUT }));
        await window.initReviewPage();
        assert.ok(visible(window, 'review-main'));
        assert.equal(window.document.getElementById('review-title').textContent, 'Rough cut');
    });

    test('a turned-off link says why', async () => {
        const { window } = await loadReviewPage(() =>
            respond(410, { detail: 'This review link was turned off. Ask the person who sent it for a new one.' }));
        await window.initReviewPage();
        assert.ok(visible(window, 'review-error'));
        assert.match(window.document.getElementById('review-error-message').textContent, /turned off/);
    });

    test('missing fields and a wrong password show under the field', async () => {
        const { window } = await loadReviewPage((method) => method === 'GET'
            ? respond(200, { title: 'Rough cut', needs_password: true, reviewer: null, cut: null })
            : respond(403, { detail: "That passcode isn't right." }));
        await window.initReviewPage();
        const form = window.document.getElementById('review-join-form');
        assert.equal(window.document.getElementById('review-password-field').hidden, false);
        await window.submitJoin({ preventDefault() {}, target: form });
        assert.equal(window.document.getElementById('review-name-error').textContent, 'Enter your name.');

        form.elements.name.value = 'Sam';
        form.elements.email.value = 's@example.com';
        form.elements.password.value = 'nope';
        await window.submitJoin({ preventDefault() {}, target: form });
        assert.equal(window.document.getElementById('review-password-error').textContent, "That passcode isn't right.");
    });
});

describe('review links on the cuts page', () => {
    async function loadCuts() {
        const window = await loadPage({
            template: 'cuts.html',
            context: { storyboard_id: 3 },
            url: 'http://localhost/storyboards/3/cuts',
            scripts: ['app.js', 'dialogs.js', 'cuts.js', 'review_links.js'],
            setup: (w) => w.localStorage.setItem('auth_token', 'test-token'),
        });
        const requests = [];
        const flashes = [];
        let links = [
            { id: 2, label: 'Acme', url: 'http://x/review/b', has_password: true, expires_at: '2027-01-09T00:00:00Z', revoked_at: null, reviewers: [{ name: 'Sam' }, { name: 'Alex' }] },
            { id: 1, label: '', url: 'http://x/review/a', has_password: false, expires_at: null, revoked_at: '2026-12-01T00:00:00Z', reviewers: [] },
        ];
        window.bootstrap = fakeBootstrap(window);
        window.showFlashMessage = (message, type) => flashes.push([type, message]);
        window.askConfirm = async () => true;
        window.askText = async () => 'client@example.com';
        Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: async (text) => requests.push(['COPY', text]) } });
        window.apiRequest = async (endpoint, options = {}) => {
            const method = options.method || 'GET';
            requests.push([method, endpoint, options.body ? JSON.parse(options.body) : null]);
            if (endpoint.endsWith('/review-links') && method === 'GET') return { links, email_enabled: true };
            if (endpoint.endsWith('/review-links') && method === 'POST') {
                const link = { id: 3, label: 'New', url: 'http://x/review/c', has_password: false, expires_at: null, revoked_at: null, reviewers: [] };
                links = [link, ...links];
                return link;
            }
            return {};
        };
        return { window, requests, flashes };
    }

    test('lists links with what has happened to them', async () => {
        const { window } = await loadCuts();
        await window.openReviewLinks({ id: 7, title: 'Rough cut' });
        const rows = [...window.document.querySelectorAll('.review-link')];
        assert.equal(rows[0].querySelector('.review-link-title').textContent, 'Acme');
        assert.match(rows[0].querySelector('.review-link-facts').textContent, /^Works until .* · Passcode · Opened by Sam, Alex$/);
        assert.equal(rows[1].querySelector('.review-link-title').textContent, 'Link 1');
        assert.equal(rows[1].querySelector('.review-link-facts').textContent, 'Turned off · Not opened yet');
        assert.equal(rows[1].querySelectorAll('button').length, 0);
        assert.deepEqual([...rows[0].querySelectorAll('button')].map((b) => b.textContent), ['Copy', 'Email', 'Turn off']);
    });

    test('making a link sends the settings and copies it', async () => {
        const { window, requests } = await loadCuts();
        await window.openReviewLinks({ id: 7, title: 'Rough cut' });
        const form = window.document.getElementById('review-link-form');
        form.elements.label.value = 'New';
        form.elements.expires_in_days.value = '7';
        form.elements.password.value = 'pw';
        await window.createReviewLink({ preventDefault() {}, target: form });
        assert.ok(requests.some(([m, e, b]) => m === 'POST' && e === '/api/cuts/7/review-links'
            && b.label === 'New' && b.expires_in_days === 7 && b.password === 'pw'));
        assert.ok(requests.some(([m, text]) => m === 'COPY' && text === 'http://x/review/c'));
    });

    test('Make one fills in a six-digit passcode, and the flash says to send it', async () => {
        const { window, flashes } = await loadCuts();
        await window.openReviewLinks({ id: 7, title: 'Rough cut' });
        window.document.getElementById('review-link-passcode-generate').click();
        const form = window.document.getElementById('review-link-form');
        const code = form.elements.password.value;
        assert.match(code, /^\d{6}$/);
        await window.createReviewLink({ preventDefault() {}, target: form });
        assert.deepEqual(flashes.at(-1), ['success', `Link copied. Send the passcode ${code} separately.`]);
    });

    test('email and turn off', async () => {
        const { window, requests, flashes } = await loadCuts();
        await window.openReviewLinks({ id: 7, title: 'Rough cut' });
        const [email, off] = [...window.document.querySelectorAll('.review-link')[0].querySelectorAll('button')].slice(1);
        email.click();
        await new Promise((r) => setTimeout(r, 0));
        assert.ok(requests.some(([m, e, b]) => m === 'POST' && e === '/api/review-links/2/email' && b.email === 'client@example.com'));
        assert.deepEqual(flashes.at(-1), ['success', 'Link sent to client@example.com.']);
        off.click();
        await new Promise((r) => setTimeout(r, 0));
        assert.ok(requests.some(([m, e]) => m === 'POST' && e === '/api/review-links/2/revoke'));
    });
});
