const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage } = require('./helpers');

const WORDS = [
    { word: 'Hello', start: 0, end: 0.4 }, { word: 'and', start: 0.5, end: 0.6 }, { word: 'welcome.', start: 0.6, end: 1.6 },
    { word: 'Today', start: 3, end: 3.3 }, { word: 'we', start: 3.3, end: 3.4 }, { word: 'build', start: 3.4, end: 3.8 },
    { word: 'a', start: 3.8, end: 3.9 }, { word: 'robot.', start: 3.9, end: 4.5 }, { word: 'Robots', start: 6, end: 6.5 },
];
const READY = { status: 'ready', progress: 100, available: true, words: WORDS };

async function setup({ canEdit = true, states = [READY], onCompare = null } = {}) {
    const window = await loadPage({
        template: 'cut_review.html',
        context: { cut_id: 4 },
        url: 'http://localhost/cuts/4',
        scripts: ['app.js', 'cut_transcript.js'],
    });
    const flashes = [];
    window.showFlashMessage = (message, type) => flashes.push([type, message]);
    const listeners = {};
    const seeks = [];
    const player = { frame: 0, fps: 25, seekToFrame: (f) => seeks.push(f), on: (name, fn) => { listeners[name] = fn; } };
    let calls = 0;
    const api = {
        get: async () => states[Math.min(calls++, states.length - 1)],
        start: async () => ({ status: 'queued', progress: 0, available: true, words: [] }),
        captionsUrl: (kind) => `/api/cuts/4/transcript.${kind}`,
    };
    const container = window.document.getElementById('cut-transcript');
    container.hidden = false;
    const pane = window.createCutTranscript(container, player, api, { canEdit, cutTitle: 'Final', onCompare });
    await pane.load();
    return { window, container, pane, seeks, listeners, flashes };
}

describe('the cut transcript (issue 440)', () => {
    test('findPhrase finds whole phrases and a word being typed', async () => {
        const { window } = await setup();
        assert.deepEqual([...window.findPhrase(WORDS, 'robot')], [7, 8]);
        assert.deepEqual([...window.findPhrase(WORDS, 'build a rob')], [5]);
        assert.deepEqual([...window.findPhrase(WORDS, 'WELCOME')], [2]);
        assert.deepEqual([...window.findPhrase(WORDS, '  ')], []);
        assert.equal(window.wordAt(WORDS, 3.35), 4);
        assert.equal(window.wordAt(WORDS, 2), 2);
        assert.equal(window.wordAt(WORDS, -1), -1);
    });

    test('words show, follow the playhead, and a click plays from a word', async () => {
        const { container, seeks, listeners } = await setup();
        const words = [...container.querySelectorAll('.cut-word')];
        assert.equal(words.length, 9);
        listeners.frame(25 * 3.5);
        assert.equal(container.querySelector('.is-current').textContent, 'build');
        words[3].click();
        assert.deepEqual(seeks, [75]);
    });

    test('search marks the places and Enter steps through them', async () => {
        const { window, container, seeks } = await setup();
        const search = container.querySelector('#cut-transcript-search');
        search.value = 'robot';
        search.dispatchEvent(new window.Event('input'));
        assert.equal(container.querySelectorAll('.is-match').length, 2);
        assert.equal(container.querySelector('.cut-transcript-count').textContent, '2 places');
        search.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter' }));
        search.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter' }));
        search.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', shiftKey: true }));
        assert.deepEqual(seeks, [Math.round(3.9 * 25), 150, Math.round(3.9 * 25)]);
    });

    test('editors can start a transcript; it then shows progress', async () => {
        const none = { status: 'none', progress: 0, available: true, words: [] };
        const { container, pane } = await setup({ states: [none] });
        assert.match(container.textContent, /No transcript yet/);
        container.querySelector('button').click();
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.match(container.textContent, /Waiting to transcribe/);
        pane.stop();
    });

    test('viewers and switched-off servers get no start button', async () => {
        const none = { status: 'none', progress: 0, available: true, words: [] };
        const viewer = await setup({ canEdit: false, states: [none] });
        assert.equal(viewer.container.querySelector('button'), null);
        const off = await setup({ states: [{ ...none, available: false }] });
        assert.match(off.container.textContent, /turned off on this server/);
    });

    test('running shows the percentage; a failure offers to try again', async () => {
        const running = await setup({ states: [{ status: 'running', progress: 40, available: true, words: [] }] });
        assert.match(running.container.textContent, /Transcribing… 40%/);
        running.pane.stop();
        const failed = await setup({ states: [{ status: 'failed', progress: 0, available: true, error: 'No sound.', words: [] }] });
        assert.match(failed.container.textContent, /No sound\./);
        assert.equal(failed.container.querySelector('button').textContent, 'Try again');
    });

    test('captions download with the token', async () => {
        const { window, container } = await setup();
        const fetched = [];
        window.fetch = async (url, options) => { fetched.push([url, options.headers.Authorization]); return { ok: true, blob: async () => new window.Blob(['x']) }; };
        window.URL.createObjectURL = () => 'blob:x';
        window.URL.revokeObjectURL = () => {};
        container.querySelector('[data-captions="srt"]').click();
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.equal(fetched[0][0], '/api/cuts/4/transcript.srt');
        assert.ok(container.querySelector('.cut-transcript-again'));
    });

    test('Compare with the script opens the comparison (issue 441)', async () => {
        let opened = 0;
        const { container } = await setup({ onCompare: () => { opened += 1; } });
        container.querySelector('.cut-transcript-compare').click();
        assert.equal(opened, 1);
        const without = await setup();
        assert.equal(without.container.querySelector('.cut-transcript-compare'), null);
    });
});
