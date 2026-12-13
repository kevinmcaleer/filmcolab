// A project's documents (issue #454)
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, fakeBootstrap, settle } = require('./helpers');

const KINDS = [
    { key: 'brief', label: 'Brief', group: 'develop', number: 7 },
    { key: 'hook', label: 'Hook', group: 'develop', number: 9 },
    { key: 'note', label: 'Note', group: 'notes', number: 19 },
];
const GROUPS = { develop: 'Develop', notes: 'Notes' };

function summary(doc) {
    return { kind_label: doc.kind === 'note' ? 'Note' : 'Brief', group: doc.kind === 'note' ? 'notes' : 'develop',
        status: 'draft', summary: '', words: 1, updated_by: 'kev', updated_source: 'person',
        updated_at: '2026-12-13T10:00:00Z', versions: 0, ...doc };
}

async function loadDocs({ canEdit = true, hash = '' } = {}) {
    const window = await loadPage({
        template: 'project_documents.html',
        context: { storyboard_id: 7 },
        url: `http://localhost/storyboards/7/documents${hash}`,
        scripts: ['app.js', 'script_versions.js', 'creative_direction.js', 'project_documents.js'],
        setup: (w) => w.localStorage.setItem('auth_token', 'test-token'),
    });
    window.bootstrap = fakeBootstrap(window);
    const requests = [];
    const flashes = [];
    const store = {
        1: summary({ id: 1, kind: 'brief', title: 'Brief', markdown: '# Brief\n\n> A rover.', summary: 'A rover.' }),
    };
    window.apiRequest = async (endpoint, options = {}) => {
        const method = options.method || 'GET';
        const body = options.body ? JSON.parse(options.body) : null;
        requests.push([method, endpoint, body]);
        const base = '/api/storyboards/7/documents';
        if (endpoint === '/api/storyboards/7') return { id: 7, title: 'Grover' };
        if (endpoint === base && method === 'GET') {
            return { documents: Object.values(store), kinds: KINDS, groups: GROUPS, can_edit: canEdit };
        }
        if (endpoint === base && method === 'POST') {
            store[2] = summary({ id: 2, kind: body.kind, title: 'Note', markdown: '' });
            return store[2];
        }
        if (endpoint === `${base}/1/versions`) return [{ id: 5, created_at: '2026-12-12T09:00:00Z', author: 'Claude', lines: 1 }];
        if (endpoint === `${base}/1/versions/5`) return { id: 5, markdown: '# Brief\n\nOld line', author: 'Claude' };
        if (endpoint === `${base}/1/versions/5/restore`) {
            store[1] = { ...store[1], markdown: '# Brief\n\nOld line' };
            return store[1];
        }
        const match = endpoint.match(/\/documents\/(\d+)$/);
        if (match && method === 'GET') return store[match[1]];
        if (match && method === 'PUT') {
            store[match[1]] = { ...store[match[1]], ...body };
            return store[match[1]];
        }
        if (match && method === 'DELETE') {
            delete store[match[1]];
            return null;
        }
        throw new Error(`Unexpected ${method} ${endpoint}`);
    };
    window.showFlashMessage = (message) => flashes.push(message);
    window.askConfirm = async () => true;
    window.wireDocumentsPage();
    await window.loadDocuments();
    return { window, doc: window.document, requests, flashes, store };
}

describe('pure helpers', () => {
    test('a byline names an assistant as one', async () => {
        const { window } = await loadDocs();
        const line = window.docByline({ updated_by: 'Claude pipeline', updated_source: 'assistant', updated_at: new Date().toISOString() });
        assert.match(line, /^Claude pipeline \(your assistant\) · /);
    });

    test('kinds already written are not offered again, notes always are', async () => {
        const { window } = await loadDocs();
        const keys = window.missingKinds([{ kind: 'brief' }, { kind: 'note' }], KINDS).map(kind => kind.key);
        assert.deepEqual(keys, ['hook', 'note']);
    });

    test('Read drops front matter and embeds and keeps link words', async () => {
        const { window } = await loadDocs();
        const text = window.readableMarkdown('---\ntags: x\n---\n![[Nav - Grover]]\nSee [[Snakie]] and [[Grove|the Grove kit]].');
        assert.equal(text.trim(), 'See Snakie and the Grove kit.');
    });

    test('Read shows imported pictures through their signed links', async () => {
        const { window } = await loadDocs();
        const text = window.readableMarkdown('![w](fc-picture:pictures/1/doc-a.jpg) ![x](fc-picture:pictures/1/doc-b.jpg)',
            { 'pictures/1/doc-a.jpg': '/api/pictures/pictures/1/doc-a.jpg?e=1&s=2' });
        assert.equal(text, '![w](/api/pictures/pictures/1/doc-a.jpg?e=1&s=2) ![x](fc-picture:pictures/1/doc-b.jpg)');
    });
});

describe('documents page', () => {
    test('the overview lists each document with its summary', async () => {
        const { doc } = await loadDocs();
        assert.equal(doc.getElementById('docs-project').textContent, 'Grover');
        assert.match(doc.getElementById('docs-hint').textContent, /1 document, 0 done/);
        assert.match(doc.getElementById('docs-cards').textContent, /A rover\./);
        assert.equal(doc.getElementById('docs-editor').hidden, true);
    });

    test('a document opens from its link and saves as you type', async () => {
        const { window, doc, requests, store } = await loadDocs({ hash: '#doc-1' });
        assert.equal(doc.getElementById('docs-editor').hidden, false);
        assert.equal(doc.getElementById('doc-title').value, 'Brief');
        const text = doc.getElementById('doc-text');
        text.value = '# Brief\n\nA rover that maps.';
        text.dispatchEvent(new window.Event('input'));
        assert.equal(doc.getElementById('doc-status').textContent, 'Editing…');
        window.flushDocumentSave();
        await settle();
        assert.deepEqual(requests.at(-1), ['PUT', '/api/storyboards/7/documents/1', { markdown: '# Brief\n\nA rover that maps.' }]);
        assert.equal(store[1].markdown, '# Brief\n\nA rover that maps.');
        assert.equal(doc.getElementById('doc-status').textContent, 'Saved');
    });

    test('Done and the title save straight away', async () => {
        const { window, doc, requests } = await loadDocs({ hash: '#doc-1' });
        const done = doc.getElementById('doc-done');
        done.checked = true;
        done.dispatchEvent(new window.Event('change'));
        await settle();
        assert.deepEqual(requests.at(-1)[2], { status: 'done' });
        const title = doc.getElementById('doc-title');
        title.value = 'Brief v2';
        title.dispatchEvent(new window.Event('change'));
        await settle();
        assert.deepEqual(requests.at(-1)[2], { title: 'Brief v2' });
    });

    test('New document makes one of the kind and opens it', async () => {
        const { doc, requests } = await loadDocs();
        const note = doc.querySelector('[data-new-kind="note"]');
        assert.ok(note);
        assert.equal(doc.querySelector('[data-new-kind="brief"]'), null);
        note.click();
        await settle();
        await settle();
        assert.deepEqual(requests.find(([method]) => method === 'POST')[2], { kind: 'note' });
        assert.equal(doc.getElementById('docs-editor').hidden, false);
    });

    test('Read shows the markdown as a page', async () => {
        const { doc } = await loadDocs({ hash: '#doc-1' });
        doc.getElementById('doc-show-read').click();
        assert.equal(doc.getElementById('doc-text').hidden, true);
        assert.equal(doc.getElementById('doc-read').hidden, false);
        assert.match(doc.getElementById('doc-read').textContent, /A rover\./);
    });

    test('History shows what changed and restores a version', async () => {
        const { window, doc, flashes } = await loadDocs({ hash: '#doc-1' });
        await window.openDocumentHistory();
        const pick = doc.querySelector('[data-version-id="5"]');
        pick.click();
        await settle();
        assert.match(doc.getElementById('doc-version-diff').textContent, /\+ Old line/);
        doc.getElementById('doc-restore').click();
        await settle();
        assert.equal(doc.getElementById('doc-text').value, '# Brief\n\nOld line');
        assert.match(flashes.at(-1), /Version restored/);
    });

    test('Delete asks, then goes back to the overview', async () => {
        const { window, doc, store } = await loadDocs({ hash: '#doc-1' });
        await window.deleteOpenDocument();
        assert.equal(store[1], undefined);
        assert.equal(doc.getElementById('docs-editor').hidden, true);
    });

    test('viewers read and cannot write', async () => {
        const { doc } = await loadDocs({ canEdit: false, hash: '#doc-1' });
        assert.equal(doc.getElementById('doc-text').readOnly, true);
        assert.equal(doc.getElementById('doc-read').hidden, false);
        assert.equal(doc.querySelector('[data-new-kind]'), null);
        assert.ok(doc.getElementById('docs').classList.contains('view-only'));
    });

    test('a save that fails says so and keeps the text', async () => {
        const { window, doc } = await loadDocs({ hash: '#doc-1' });
        window.apiRequest = async () => { throw new Error('offline'); };
        await window.updateOpenDocument({ markdown: 'x' });
        assert.match(doc.getElementById('doc-status').textContent, /Couldn't save/);
    });
});
