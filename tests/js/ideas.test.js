// Ideas bank (issue #453) and the quick idea in the top bar
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, settle } = require('./helpers');

function idea(fields) {
    return { body: '', status: 'open', rating: null, priority: null, rank: null, starred: false, topics: [],
        pillar: null, audience: null, difficulty: null, series: null, idea_date: null, storyboard_id: null,
        project_title: null, created_at: '2026-12-13T10:00:00Z', updated_at: '2026-12-13T10:00:00Z', ...fields };
}

async function loadIdeasPage({ ideas, prefs } = {}) {
    const window = await loadPage({
        template: 'ideas.html',
        url: 'http://localhost/ideas',
        scripts: ['app.js', 'ideas.js'],
        setup: (w) => {
            w.localStorage.setItem('auth_token', 'test-token');
            if (prefs) w.localStorage.setItem('filmcolab.ideas', JSON.stringify(prefs));
        },
    });
    const requests = [];
    const flashes = [];
    const offcanvas = { shown: 0, hidden: 0 };
    window.bootstrap = { Offcanvas: { getOrCreateInstance: () => ({ show: () => offcanvas.shown++, hide: () => offcanvas.hidden++ }) } };
    const store = ideas || [
        idea({ id: 1, title: 'Pico W arm', rating: 5, priority: 'high', starred: true, topics: ['Robots'] }),
        idea({ id: 2, title: 'Pi <tips>', rating: 4, status: 'draft', storyboard_id: 9, project_title: 'Pi tips' }),
    ];
    window.apiRequest = async (endpoint, options = {}) => {
        const method = options.method || 'GET';
        const body = options.body ? JSON.parse(options.body) : null;
        requests.push([method, endpoint, body]);
        if (endpoint.startsWith('/api/ideas?')) {
            return { ideas: store, counts: { best: 2, open: 1, drafts: 1, done: 0, all: 2 }, topics: ['Robots'], series: [] };
        }
        const match = endpoint.match(/^\/api\/ideas\/(\d+)(\/start)?$/);
        if (match && match[2]) return { storyboard_id: 12, idea: store[0] };
        if (match && method === 'GET') return store.find(item => item.id === Number(match[1]));
        if (match && method === 'PUT') return { ...store.find(item => item.id === Number(match[1])), ...body };
        if (match && method === 'DELETE') return null;
        if (endpoint === '/api/ideas' && method === 'POST') return idea({ id: 3, ...body, status: 'draft' });
        throw new Error(`Unexpected ${method} ${endpoint}`);
    };
    window.showFlashMessage = (message) => flashes.push(message);
    window.askConfirm = async () => true;
    window.wireIdeasPage();
    await window.loadIdeas();
    return { window, doc: window.document, requests, flashes, offcanvas };
}

describe('ideas page', () => {
    test('helpers', async () => {
        const { window } = await loadIdeasPage();
        assert.equal(window.ideaStars(4), '★★★★☆');
        assert.equal(window.ideaStars(null), '');
        assert.deepEqual(JSON.parse(JSON.stringify(window.ideaTopicList('MicroPython, , #Robots'))), ['MicroPython', 'Robots']);
    });

    test('lists ideas with their facts, counts and the best view first', async () => {
        const { doc, requests } = await loadIdeasPage();
        assert.equal(requests[0][1], '/api/ideas?view=best&sort=rating');
        const rows = doc.querySelectorAll('.ideas-row');
        assert.equal(rows.length, 2);
        assert.match(rows[0].textContent, /Pico W arm/);
        assert.match(rows[0].textContent, /High priority/);
        assert.equal(rows[0].querySelector('[data-star]').getAttribute('aria-pressed'), 'true');
        assert.ok(doc.querySelector('.ideas-project[href="/storyboards/9"]'));
        assert.match(doc.getElementById('ideas-list').innerHTML, /Pi &lt;tips&gt;/);
        assert.equal(doc.querySelector('[data-count="best"]').textContent, '2');
        assert.match(doc.getElementById('ideas-summary').textContent, /2 ideas, 2 rated 4 or more/);
        assert.equal(doc.querySelector('[data-view="best"]').getAttribute('aria-pressed'), 'true');
    });

    test('views, sort and filters ask again and remember the view', async () => {
        const { window, doc, requests } = await loadIdeasPage();
        doc.querySelector('[data-view="drafts"]').click();
        await settle();
        assert.equal(requests.at(-1)[1], '/api/ideas?view=drafts&sort=rating');
        const sort = doc.getElementById('ideas-sort');
        sort.value = 'date';
        sort.dispatchEvent(new window.Event('change'));
        await settle();
        assert.equal(requests.at(-1)[1], '/api/ideas?view=drafts&sort=date');
        const topic = doc.getElementById('ideas-topic');
        topic.value = 'Robots';
        topic.dispatchEvent(new window.Event('change'));
        await settle();
        assert.equal(requests.at(-1)[1], '/api/ideas?view=drafts&sort=date&topic=Robots');
        assert.deepEqual(JSON.parse(window.localStorage.getItem('filmcolab.ideas')), { view: 'drafts', sort: 'date' });
    });

    test('an empty view says what fills it', async () => {
        const { doc } = await loadIdeasPage({ ideas: [] });
        assert.equal(doc.getElementById('ideas-empty').hidden, false);
        assert.match(doc.getElementById('ideas-empty').textContent, /Rate an idea/);
    });

    test('typing an idea and Enter adds a draft', async () => {
        const { doc, requests, flashes } = await loadIdeasPage();
        doc.getElementById('ideas-add-title').value = ' Egg-cup robot ';
        doc.getElementById('ideas-add').dispatchEvent(new doc.defaultView.Event('submit', { cancelable: true }));
        await settle();
        await settle();
        assert.deepEqual(requests.find(([method]) => method === 'POST'), ['POST', '/api/ideas', { title: 'Egg-cup robot' }]);
        assert.equal(doc.getElementById('ideas-add-title').value, '');
        assert.deepEqual(flashes, ['Saved "Egg-cup robot" in Drafts.']);
    });

    test('the star toggles', async () => {
        const { doc, requests } = await loadIdeasPage();
        doc.querySelector('[data-star="1"]').click();
        await settle();
        assert.deepEqual(requests.find(([method]) => method === 'PUT'), ['PUT', '/api/ideas/1', { starred: false }]);
    });

    test('an idea opens in the panel and each field saves', async () => {
        const { window, doc, requests, offcanvas } = await loadIdeasPage();
        doc.querySelector('[data-open="1"]').click();
        await settle();
        assert.equal(offcanvas.shown, 1);
        assert.equal(doc.getElementById('idea-title').value, 'Pico W arm');
        assert.equal(doc.getElementById('idea-topics').value, 'Robots');
        assert.equal(doc.querySelectorAll('.ideas-star-pick.is-on').length, 5);
        assert.equal(doc.getElementById('idea-start').hidden, false);
        const topics = doc.getElementById('idea-topics');
        topics.value = 'Robots, Servos';
        topics.dispatchEvent(new window.Event('change', { bubbles: true }));
        await settle();
        assert.deepEqual(requests.at(-2)[2] || requests.at(-1)[2], { topics: ['Robots', 'Servos'] });
        const rank = doc.getElementById('idea-rank');
        rank.value = '';
        rank.dispatchEvent(new window.Event('change', { bubbles: true }));
        await settle();
        assert.ok(requests.some(([, , body]) => body && body.rank === null));
        doc.querySelector('[data-rate="5"]').click();
        await settle();
        assert.ok(requests.some(([, , body]) => body && 'rating' in body && body.rating === null), 'the same star clears it');
    });

    test('a started idea links to its project instead', async () => {
        const { doc } = await loadIdeasPage();
        doc.querySelector('[data-open="2"]').click();
        await settle();
        assert.equal(doc.getElementById('idea-start').hidden, true);
        assert.equal(doc.getElementById('idea-project').getAttribute('href'), '/storyboards/9');
    });

    test('Start a project opens its documents', async () => {
        const { window, doc, requests } = await loadIdeasPage();
        await window.openIdea(1);
        let went = null;
        window.goToStartedProject = (id) => { went = `/storyboards/${id}/documents`; };
        await window.startIdeaProject();
        assert.deepEqual(requests.at(-1).slice(0, 2), ['POST', '/api/ideas/1/start']);
        assert.equal(went, '/storyboards/12/documents');
    });

    test('Delete asks and closes the panel', async () => {
        const { window, requests, offcanvas } = await loadIdeasPage();
        await window.openIdea(1);
        await window.deleteIdea();
        assert.ok(requests.some(([method, endpoint]) => method === 'DELETE' && endpoint === '/api/ideas/1'));
        assert.equal(offcanvas.hidden, 1);
    });
});

describe('quick idea', () => {
    test('one line from the top bar makes a draft', async () => {
        const window = await loadPage({
            template: 'workflow.html',
            url: 'http://localhost/workflow',
            scripts: ['app.js', 'quick_idea.js'],
            setup: (w) => w.localStorage.setItem('auth_token', 'test-token'),
        });
        const requests = [];
        window.apiRequest = async (endpoint, options) => { requests.push([endpoint, JSON.parse(options.body)]); return {}; };
        window.showIdeaNav();
        const doc = window.document;
        assert.equal(doc.getElementById('nav-quick-idea').hidden, false);
        assert.equal(doc.getElementById('nav-ideas').hidden, false);
        let added = 0;
        doc.addEventListener('filmcolab:idea-added', () => added++);
        doc.getElementById('quick-idea-title').value = 'Servo tester';
        await window.saveQuickIdea({ preventDefault() {} });
        assert.deepEqual(requests, [['/api/ideas', { title: 'Servo tester' }]]);
        assert.equal(doc.getElementById('quick-idea-status').textContent, 'Saved "Servo tester" as a draft.');
        assert.equal(added, 1);
        window.apiRequest = async () => { throw new Error('offline'); };
        doc.getElementById('quick-idea-title').value = 'Again';
        await window.saveQuickIdea({ preventDefault() {} });
        assert.match(doc.getElementById('quick-idea-status').textContent, /Couldn't save/);
        assert.equal(doc.getElementById('quick-idea-title').value, 'Again');
    });
});
