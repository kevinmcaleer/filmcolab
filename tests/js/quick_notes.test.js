// Quick notes (issue #456): saving, the offline queue, placing and ticking off
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, settle, fakeBootstrap } = require('./helpers');

const PLACES = {
    sections: [{ line: 2, text: '### Hook', label: 'Hook' }, { line: 7, text: '### The build', label: 'The build' }],
    shots: [{ line: 3, text: '! TALKING HEAD', label: 'Hook: TALKING HEAD' }],
};

async function loadNotes({ offline = false, queued = [], notes = [] } = {}) {
    const window = await loadPage({
        template: 'shoot.html',
        context: { storyboard_id: 7, stage_page: 'shoot' },
        url: 'http://localhost/storyboards/7/shoot',
        scripts: ['app.js', 'stage_bar.js', 'quick_notes.js'],
        setup: (w) => {
            w.localStorage.setItem('auth_token', 'test-token');
            if (queued.length) w.localStorage.setItem('filmcolab.quickNotes', JSON.stringify(queued));
        },
    });
    window.bootstrap = fakeBootstrap(window);
    const state = { offline, notes: notes.map(n => ({ ...n })), requests: [], flashes: [] };
    window.apiRequest = async (endpoint, options = {}) => {
        const method = options.method || 'GET';
        const body = options.body ? JSON.parse(options.body) : null;
        state.requests.push([method, endpoint, body]);
        if (state.offline) throw new window.TypeError('Failed to fetch');
        if (endpoint.endsWith('/quick-notes') && method === 'POST') {
            const note = { id: state.notes.length + 1, text: body.text, target: body.target, status: 'open',
                target_label: body.target === 'build_log' ? 'Build log' : 'Script notes' };
            state.notes.unshift(note);
            return note;
        }
        if (endpoint.endsWith('/quick-notes')) return { notes: state.notes, places: PLACES, can_edit: true };
        if (endpoint.endsWith('/place')) {
            const id = Number(endpoint.split('/').slice(-2)[0]);
            state.notes = state.notes.map(n => n.id === id ? { ...n, status: 'placed', placed_as: body.placed_as, placed_at: body.text } : n);
            return { notes: state.notes, places: PLACES, can_edit: true };
        }
        if (method === 'PUT') {
            if (body.status === 'done') throw new Error('Note not found');
            return {};
        }
        return { steps: [], done: 0, total: 0 };
    };
    window.showFlashMessage = (message) => state.flashes.push(message);
    window.refreshStageBar = () => {};
    window.wireQuickNotes();
    await settle();
    return { window, doc: window.document, state };
}

const queue = (window) => JSON.parse(window.localStorage.getItem('filmcolab.quickNotes') || '[]');

describe('quick notes', () => {
    test('the button opens the note box and Enter saves to the chosen document', async () => {
        const { window, doc, state } = await loadNotes();
        assert.equal(doc.getElementById('quick-note-button').getAttribute('aria-label'), 'Quick note');
        doc.getElementById('quick-note-build').checked = true;
        doc.getElementById('quick-note-text').value = 'Soldered the wires for speed';
        doc.getElementById('quick-note-text').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        await settle();
        const post = state.requests.find(([m]) => m === 'POST');
        assert.equal(post[1], '/api/storyboards/7/quick-notes');
        assert.equal(post[2].target, 'build_log');
        assert.ok(post[2].client_key);
        assert.equal(doc.getElementById('quick-note-status').textContent, 'Saved to Build log.');
        assert.equal(doc.getElementById('quick-note-text').value, '');
        assert.equal(window.localStorage.getItem('filmcolab.quickNoteTarget'), 'build_log');
        assert.match(doc.getElementById('quick-note-list').textContent, /Soldered the wires for speed/);
        assert.deepEqual(queue(window), []);
    });

    test('with no signal the note waits on the device and goes when the connection returns', async () => {
        const { window, doc, state } = await loadNotes({ offline: true });
        doc.getElementById('quick-note-text').value = 'Explain the read only code';
        await window.saveQuickNote();
        assert.equal(queue(window).length, 1);
        assert.match(doc.getElementById('quick-note-status').textContent, /No connection/);
        assert.match(doc.querySelector('.quick-note-item.waiting').textContent, /Waiting for a connection/);
        state.offline = false;
        window.dispatchEvent(new window.Event('online'));
        await settle();
        await settle();
        assert.deepEqual(queue(window), []);
        assert.equal(state.notes[0].text, 'Explain the read only code');
        assert.equal(doc.querySelector('.quick-note-item.waiting'), null);
    });

    test('a refused note is not kept forever', async () => {
        const queued = [{ storyboard_id: 7, text: 'x', target: 'script_notes', client_key: 'a' }];
        const { window, state } = await loadNotes({ queued });
        state.requests.length = 0;
        window.apiRequest = async () => { throw new Error('Viewers cannot modify this storyboard'); };
        window.localStorage.setItem('filmcolab.quickNotes', JSON.stringify(queued));
        await window.flushQuickNotes();
        assert.deepEqual(queue(window), []);
    });

    test('a note goes into the script as a to-do in a chosen section', async () => {
        const notes = [{ id: 1, text: 'check the clock speed', target: 'script_notes', target_label: 'Script notes', status: 'open' }];
        const { window, doc, state } = await loadNotes({ notes });
        let changed = 0;
        doc.addEventListener('filmcolab:script-changed', () => { changed += 1; });
        await window.loadQuickNotes();
        doc.querySelector('[data-qn-place="todo"]').click();
        const select = doc.getElementById('qn-place-1');
        assert.deepEqual([...select.options].map(o => o.textContent), ['Hook', 'The build']);
        select.value = '1';
        doc.querySelector('[data-qn-put="1"]').click();
        await settle();
        const place = state.requests.find(([, e]) => e.endsWith('/place'));
        assert.deepEqual(place[2], { placed_as: 'todo', line: 7, text: '### The build' });
        assert.match(doc.querySelector('.quick-note-item.closed').textContent, /a to-do under ### The build/);
        assert.equal(changed, 1);
    });

    test('Done ticks a note off and a refusal is shown', async () => {
        const notes = [{ id: 1, text: 'one', target: 'script_notes', target_label: 'Script notes', status: 'open' }];
        const { window, doc, state } = await loadNotes({ notes });
        await window.loadQuickNotes();
        doc.querySelector('[data-qn-done="1"]').click();
        await settle();
        assert.ok(state.requests.some(([m, e, b]) => m === 'PUT' && e === '/api/storyboards/7/quick-notes/1' && b.status === 'done'));
        assert.deepEqual(state.flashes, ['Note not found']);
        assert.equal(doc.getElementById('quick-note-count').textContent, '1');
    });
});

describe('quick notes load when needed', () => {
    async function page(queued = []) {
        const window = await loadPage({
            template: 'shoot.html',
            context: { storyboard_id: 7, stage_page: 'shoot' },
            url: 'http://localhost/storyboards/7/shoot',
            scripts: ['app.js', 'stage_bar.js'],
            setup: (w) => {
                w.localStorage.setItem('auth_token', 'test-token');
                if (queued.length) w.localStorage.setItem('filmcolab.quickNotes', JSON.stringify(queued));
            },
        });
        window.bootstrap = fakeBootstrap(window);
        window.apiRequest = async () => ({ steps: [], done: 0, total: 0 });
        window.initQuickNoteButton();
        return window;
    }
    const loaded = (window) => [...window.document.querySelectorAll('script[src]')]
        .filter(s => s.getAttribute('src').startsWith('/static/js/quick_notes.js')).length;

    test('the page does not fetch the note code until the pencil is pressed', async () => {
        const window = await page();
        assert.equal(loaded(window), 0);
        window.document.getElementById('quick-note-button').click();
        window.document.getElementById('quick-note-button').click();
        assert.equal(loaded(window), 1);
    });

    test('notes still waiting from an offline moment fetch it straight away', async () => {
        const window = await page([{ text: 'Waiting', target: 'script_notes', client_key: 'k1' }]);
        assert.equal(loaded(window), 1);
    });
});
