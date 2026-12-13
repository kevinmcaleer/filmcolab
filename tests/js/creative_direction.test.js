// Creative direction (issue #455) and the channel profile
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, settle } = require('./helpers');

const LABELS = {
    working_title: 'Working title', ab_title: 'A/B title', title_shortlist: 'Title shortlist', pillar: 'Pillar',
    audience: 'Audience', tone: 'Tone', mention_limits: 'Mention limits', hook: 'Hook',
    thumbnail: 'Thumbnail concept', notes: 'Notes',
};

function directionData(overrides = {}) {
    return {
        fields: { working_title: 'Mapped the room', ab_title: null, title_shortlist: ['A', 'B'], pillar: null,
            audience: null, tone: null, mention_limits: null, hook: null, thumbnail: null, notes: null },
        labels: LABELS, locked: ['working_title'],
        defaults: { voice: 'Plain', pillars: ['Hero'], audiences: [], notes: null },
        decisions: [{ id: 3, decision: 'Locked the working title: Mapped the room', why: null, decided_by: 'kev',
            source: 'person', decided_at: '2026-12-13T10:00:00Z' }],
        can_edit: true,
        ...overrides,
    };
}

async function loadDirection(data = directionData()) {
    const window = await loadPage({
        template: 'project_documents.html',
        context: { storyboard_id: 7 },
        url: 'http://localhost/storyboards/7/documents#direction',
        scripts: ['app.js', 'script_versions.js', 'creative_direction.js', 'project_documents.js'],
        setup: (w) => w.localStorage.setItem('auth_token', 'test-token'),
    });
    const requests = [];
    let current = JSON.parse(JSON.stringify(data));
    window.apiRequest = async (endpoint, options = {}) => {
        const method = options.method || 'GET';
        const body = options.body ? JSON.parse(options.body) : null;
        requests.push([method, endpoint, body]);
        if (endpoint === '/api/storyboards/7') return { id: 7, title: 'Grover' };
        if (endpoint === '/api/storyboards/7/documents') return { documents: [], kinds: [], groups: {}, can_edit: true };
        if (endpoint === '/api/storyboards/7/direction' && method === 'GET') return current;
        if (endpoint === '/api/storyboards/7/direction' && method === 'PUT') {
            const { lock = [], unlock = [], ...fields } = body;
            current = { ...current, fields: { ...current.fields, ...fields },
                locked: current.locked.filter(name => !unlock.includes(name)).concat(lock) };
            return current;
        }
        if (endpoint === '/api/storyboards/7/direction/decisions') {
            return { id: 9, ...body, decided_by: 'kev', source: 'person', decided_at: '2026-12-13T11:00:00Z' };
        }
        if (method === 'DELETE') return null;
        throw new Error(`Unexpected ${method} ${endpoint}`);
    };
    window.showFlashMessage = () => {};
    window.wireCreativeDirection();
    window.wireDocumentsPage();
    await window.loadDocuments();
    return { window, doc: window.document, requests };
}

describe('creative direction', () => {
    test('shows each field, its lock and the log', async () => {
        const { doc } = await loadDirection();
        assert.equal(doc.getElementById('direction').hidden, false);
        assert.equal(doc.getElementById('docs-overview').hidden, true);
        assert.equal(doc.getElementById('direction-working_title').value, 'Mapped the room');
        assert.equal(doc.getElementById('direction-title_shortlist').value, 'A\nB');
        assert.equal(doc.querySelector('[data-lock="working_title"]').getAttribute('aria-pressed'), 'true');
        assert.equal(doc.querySelector('[data-lock="hook"]').getAttribute('aria-pressed'), 'false');
        assert.match(doc.getElementById('direction-pillar').placeholder, /Hero \(from your channel profile\)/);
        assert.match(doc.getElementById('direction-log-rows').textContent, /Locked the working title/);
    });

    test('a field saves when you leave it, and only when changed', async () => {
        const { window, doc, requests } = await loadDirection();
        const hook = doc.getElementById('direction-hook');
        hook.value = 'Open on the map';
        hook.dispatchEvent(new window.Event('change', { bubbles: true }));
        await settle();
        assert.deepEqual(requests.at(-1), ['PUT', '/api/storyboards/7/direction', { hook: 'Open on the map' }]);
        const count = requests.length;
        const shortlist = doc.getElementById('direction-title_shortlist');
        shortlist.value = 'A\n\nB ';
        shortlist.dispatchEvent(new window.Event('change', { bubbles: true }));
        await settle();
        assert.equal(requests.length, count);
    });

    test('the lock sends what is typed with it', async () => {
        const { doc, requests } = await loadDirection();
        doc.getElementById('direction-hook').value = 'Map';
        doc.querySelector('[data-lock="hook"]').click();
        await settle();
        assert.deepEqual(requests.at(-1)[2], { lock: ['hook'], hook: 'Map' });
        doc.querySelector('[data-lock="working_title"]').click();
        await settle();
        assert.deepEqual(requests.at(-1)[2], { unlock: ['working_title'], working_title: 'Mapped the room' });
    });

    test('add and remove decisions', async () => {
        const { doc, requests } = await loadDirection();
        doc.getElementById('direction-add-decision').value = 'Snakie after the demo';
        doc.getElementById('direction-add-why').value = 'Rover first';
        doc.getElementById('direction-add').dispatchEvent(new doc.defaultView.Event('submit', { cancelable: true }));
        await settle();
        assert.deepEqual(requests.at(-1)[2], { decision: 'Snakie after the demo', why: 'Rover first' });
        assert.match(doc.getElementById('direction-log-rows').textContent, /Snakie after the demo/);
        doc.querySelector('[data-remove-decision="3"]').click();
        await settle();
        assert.deepEqual(requests.at(-1).slice(0, 2), ['DELETE', '/api/storyboards/7/direction/decisions/3']);
        assert.doesNotMatch(doc.getElementById('direction-log-rows').textContent, /Locked the working title/);
    });

    test('viewers see locks but no buttons', async () => {
        const { doc } = await loadDirection(directionData({ can_edit: false }));
        assert.equal(doc.getElementById('direction-working_title').readOnly, true);
        assert.equal(doc.querySelector('[data-lock]'), null);
        assert.ok(doc.querySelector('.direction-locked-mark'));
        assert.equal(doc.querySelector('[data-remove-decision]'), null);
    });

    test('an empty log says how one starts', async () => {
        const { doc } = await loadDirection(directionData({ decisions: [] }));
        assert.equal(doc.getElementById('direction-log-empty').hidden, false);
        assert.equal(doc.getElementById('direction-log').hidden, true);
    });
});

describe('channel profile', () => {
    async function loadProfile() {
        const window = await loadPage({
            template: 'profile.html',
            url: 'http://localhost/profile',
            scripts: ['app.js', 'channel_profile.js'],
            setup: (w) => w.localStorage.setItem('auth_token', 'test-token'),
        });
        const requests = [];
        const flashes = [];
        window.apiRequest = async (endpoint, options = {}) => {
            requests.push([options.method || 'GET', endpoint, options.body ? JSON.parse(options.body) : null]);
            return { voice: 'Plain', pillars: ['Hero', 'Hub'], audiences: ['Makers'], notes: null };
        };
        window.showFlashMessage = (message) => flashes.push(message);
        return { window, doc: window.document, requests, flashes };
    }

    test('loads and saves the lists as words split on commas', async () => {
        const { window, doc, requests, flashes } = await loadProfile();
        await window.loadChannelProfile();
        assert.equal(doc.getElementById('channel-pillars').value, 'Hero, Hub');
        doc.getElementById('channel-audiences').value = 'Makers, , kids ';
        await window.saveChannelProfile({ preventDefault() {} });
        assert.deepEqual(requests.at(-1)[2], { voice: 'Plain', pillars: ['Hero', 'Hub'], audiences: ['Makers', 'kids'], notes: '' });
        assert.deepEqual(flashes, ['Channel profile saved.']);
    });
});
