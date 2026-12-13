// Publish pack (issue #458): order, required mentions and the Jekyll download
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, fakeBootstrap } = require('./helpers');

function packData(overrides = {}) {
    return {
        items: [
            { kind: 'blog_post', label: 'Blog post', document_id: 4, status: 'draft', words: 300 },
            { kind: 'description', label: 'YouTube description', document_id: 5, status: 'done', words: 80 },
            { kind: 'social_posts', label: 'Social posts', document_id: null, status: 'missing', words: 0 },
            { kind: 'newsletter', label: 'Newsletter', document_id: null, status: 'missing', words: 0 },
        ],
        requirements: [{ id: 1, mention: 'XIAO <RP2350>', places: ['description', 'blog_post', 'social_posts'],
            note: 'First two lines', checks: { description: 'met', blog_post: 'missing', social_posts: 'not_written' },
            met: false }],
        missing: 1, can_edit: true, ...overrides,
    };
}

async function loadPack(data = packData()) {
    const window = await loadPage({
        template: 'project_documents.html',
        context: { storyboard_id: 7 },
        url: 'http://localhost/storyboards/7/documents#publish',
        scripts: ['app.js', 'script_versions.js', 'creative_direction.js', 'publish_pack.js', 'project_documents.js'],
        setup: (w) => w.localStorage.setItem('auth_token', 'test-token'),
    });
    window.bootstrap = fakeBootstrap(window);
    const requests = [];
    const flashes = [];
    let current = JSON.parse(JSON.stringify(data));
    window.apiRequest = async (endpoint, options = {}) => {
        const method = options.method || 'GET';
        const body = options.body ? JSON.parse(options.body) : null;
        requests.push([method, endpoint, body]);
        if (endpoint === '/api/storyboards/7') return { id: 7, title: 'Grover' };
        if (endpoint === '/api/storyboards/7/documents' && method === 'GET') return { documents: [], kinds: [], groups: {}, can_edit: true };
        if (endpoint === '/api/storyboards/7/documents' && method === 'POST') return { id: 9, kind: body.kind, title: 'x', markdown: '' };
        if (endpoint === '/api/storyboards/7/documents/9') return { id: 9, kind: 'social_posts', title: 'x', markdown: '' };
        if (endpoint === '/api/storyboards/7/publish-pack') return current;
        if (endpoint === '/api/storyboards/7/publish-requirements') {
            current = { ...current, requirements: [...current.requirements, { id: 2, mention: body.mention, places: body.places,
                note: body.note, checks: { description: 'met' }, met: true }] };
            return current;
        }
        if (endpoint === '/api/storyboards/7/publish-requirements/1') return { ...current, requirements: [], missing: 0 };
        throw new Error(`Unexpected ${method} ${endpoint}`);
    };
    window.showFlashMessage = (message) => flashes.push(message);
    window.wireDocumentsPage();
    window.wirePublishPack();
    await window.loadDocuments();
    return { window, doc: window.document, requests, flashes };
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

describe('publish pack', () => {
    test('lists the pack in order with state, and each mention checked per place', async () => {
        const { doc } = await loadPack();
        assert.equal(doc.getElementById('publish-pack').hidden, false);
        assert.equal(doc.getElementById('docs-publish-link').getAttribute('aria-current'), 'page');
        const rows = [...doc.querySelectorAll('.publish-pack-item')].map(li => li.textContent.replace(/\s+/g, ' ').trim());
        assert.match(rows[0], /^Blog post Draft Download for Jekyll ?Open$/);
        assert.match(rows[2], /^Social posts Not written Write it$/);
        const requirement = doc.querySelector('.publish-pack-requirement');
        assert.match(requirement.innerHTML, /XIAO &lt;RP2350&gt;/);
        assert.match(requirement.textContent, /Description: Met[\s\S]*Blog post: Missing[\s\S]*Social posts: Not written yet/);
        assert.equal(doc.getElementById('publish-pack-hint').textContent, '1 required mention is missing. Add it before you publish.');
    });

    test('adds and removes a required mention', async () => {
        const { doc, requests, flashes } = await loadPack();
        doc.getElementById('publish-pack-mention').value = 'seeed.cc/xiao';
        doc.getElementById('publish-pack-in-blog_post').checked = false;
        doc.getElementById('publish-pack-in-social_posts').checked = false;
        doc.getElementById('publish-pack-add').dispatchEvent(new doc.defaultView.Event('submit', { cancelable: true }));
        await tick();
        assert.deepEqual(requests.at(-1), ['POST', '/api/storyboards/7/publish-requirements',
            { mention: 'seeed.cc/xiao', places: ['description'], note: null }]);
        assert.equal(doc.querySelectorAll('.publish-pack-requirement').length, 2);
        doc.querySelector('[data-pack-remove="1"]').click();
        await tick();
        assert.equal(doc.querySelectorAll('.publish-pack-requirement').length, 0);
        doc.getElementById('publish-pack-mention').value = 'x';
        doc.querySelectorAll('.publish-pack-places input').forEach(input => { input.checked = false; });
        doc.getElementById('publish-pack-add').dispatchEvent(new doc.defaultView.Event('submit', { cancelable: true }));
        await tick();
        assert.equal(flashes.at(-1), 'Choose at least one place it must appear.');
    });

    test('downloads the blog post under the name the server gives', async () => {
        const { window, doc } = await loadPack();
        let saved = null;
        window.saveDownload = (name, text) => { saved = [name, text]; };
        window.fetch = async (url, options) => {
            assert.equal(url, '/api/storyboards/7/blog-post.md');
            assert.equal(options.headers.Authorization, 'Bearer test-token');
            return { ok: true, text: async () => '---\npublished: false\n---\n',
                     headers: { get: () => 'attachment; filename="2026-12-20-grover.md"' } };
        };
        doc.getElementById('publish-pack-jekyll').click();
        await tick();
        await tick();
        assert.deepEqual(saved, ['2026-12-20-grover.md', '---\npublished: false\n---\n']);
    });

    test('Write it starts the document; viewers get no form', async () => {
        const { doc, requests } = await loadPack();
        doc.querySelector('[data-pack-new="social_posts"]').click();
        await tick();
        assert.deepEqual(requests.find(r => r[0] === 'POST')[2], { kind: 'social_posts' });
        const viewer = await loadPack(packData({ can_edit: false, missing: 0 }));
        assert.equal(viewer.doc.getElementById('publish-pack-add').hidden, true);
        assert.equal(viewer.doc.querySelectorAll('[data-pack-remove]').length, 0);
    });
});

describe('chapters from the final cut (#439)', () => {
    test('hidden without a final cut', async () => {
        const { doc } = await loadPack(packData({ chapters: null }));
        assert.equal(doc.getElementById('publish-pack-chapters').hidden, true);
    });

    test('shows the text, whether the description has it, and copies it', async () => {
        const chapters = { cut_id: 3, cut_title: 'Final', text: '0:00 Hook\n0:20 Parts', problems: ['YouTube needs at least 3 chapters; this list has 2.'], in_description: false };
        const { window, doc, flashes } = await loadPack(packData({ chapters }));
        assert.equal(doc.getElementById('publish-pack-chapters').hidden, false);
        assert.equal(doc.getElementById('publish-pack-chapters-text').value, '0:00 Hook\n0:20 Parts');
        assert.match(doc.getElementById('publish-pack-chapters-hint').textContent, /Paste them into the YouTube description/);
        assert.match(doc.getElementById('publish-pack-chapter-problems').textContent, /at least 3 chapters/);
        const copied = [];
        Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: async (t) => copied.push(t) }, configurable: true });
        doc.getElementById('publish-pack-chapters-copy').click();
        await tick();
        assert.deepEqual(copied, ['0:00 Hook\n0:20 Parts']);
        assert.match(flashes.at(-1), /Chapters copied/);
    });

    test('says when the description already has them', async () => {
        const chapters = { cut_id: 3, cut_title: 'Final', text: '0:00 Hook', problems: [], in_description: true };
        const { doc } = await loadPack(packData({ chapters }));
        assert.match(doc.getElementById('publish-pack-chapters-hint').textContent, /description has them/);
    });
});
