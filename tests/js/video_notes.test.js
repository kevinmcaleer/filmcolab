const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage } = require('./helpers');

const CUT = {
    id: 7, title: 'Rough cut', status: 'ready', fps_num: 25, fps_den: 1, frame_count: 250, start_timecode: '01:00:00:00',
    duration_seconds: 10, filmstrip_frames: 10, filmstrip_interval: 1, proxy_url: '/p.mp4', poster_url: '/poster.jpg', filmstrip_url: '/s.jpg',
};

const NOTES = [
    { id: 2, start_frame: 120, end_frame: 180, note_type: 'cut', content: 'Remove this section', author_name: 'Sam', author_email: null, mine: false },
    { id: 1, start_frame: 25, end_frame: null, note_type: 'blur', content: 'Blur this person', author_name: 'Kev', author_email: 'kev@example.com', mine: true },
];

async function loadNotes({ notes = NOTES, canDelete } = {}) {
    const window = await loadPage({
        template: 'cut_review.html',
        context: { cut_id: 7 },
        url: 'http://localhost/cuts/7',
        scripts: ['app.js', 'review_player.js', 'video_notes.js'],
    });
    const media = window.HTMLMediaElement.prototype;
    Object.defineProperty(media, 'paused', { configurable: true, get() { return this._paused ?? true; } });
    media.play = function () { this._paused = false; return Promise.resolve(); };
    media.pause = function () { this._paused = true; };
    media.load = () => {};
    const calls = [];
    const flashes = [];
    window.showFlashMessage = (message, type) => flashes.push([type, message]);
    let nextId = 10;
    const api = {
        list: async () => notes.map((n) => ({ ...n })),
        create: async (body) => {
            calls.push(['create', body]);
            return { id: nextId++, ...body, author_name: 'Kev', author_email: null, mine: true };
        },
        remove: async (id) => calls.push(['remove', id]),
        canDelete,
    };
    const player = window.createReviewPlayer(window.document.getElementById('review-player'), CUT);
    const videoNotes = window.createVideoNotes(window.document.getElementById('review-notes'), player, api);
    await videoNotes.load();
    return { window, player, videoNotes, calls, flashes };
}

function press(window, key) {
    window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true }));
}

describe('note anchors', () => {
    test('a frame, or a range from in and out points and the playhead', async () => {
        const { window } = await loadNotes();
        assert.deepEqual({ ...window.noteAnchor(null, null, 40) }, { start_frame: 40, end_frame: null });
        assert.deepEqual({ ...window.noteAnchor(10, 50, 40) }, { start_frame: 10, end_frame: 50 });
        assert.deepEqual({ ...window.noteAnchor(10, null, 40) }, { start_frame: 10, end_frame: 40 });
        assert.deepEqual({ ...window.noteAnchor(null, 5, 40) }, { start_frame: 5, end_frame: 40 });
        assert.deepEqual({ ...window.noteAnchor(40, null, 40) }, { start_frame: 40, end_frame: null });
        assert.ok(window.noteCovers({ start_frame: 10, end_frame: 20 }, 20));
        assert.ok(!window.noteCovers({ start_frame: 10, end_frame: null }, 11));
    });
});

describe('the notes panel', () => {
    test('lists notes in time order with type, timecode and author', async () => {
        const { window } = await loadNotes();
        const items = [...window.document.querySelectorAll('.note-item')];
        assert.equal(items.length, 2);
        assert.equal(items[0].querySelector('.note-time').textContent, '01:00:01:00');
        assert.match(items[0].querySelector('.note-type-badge').textContent, /Blur/);
        assert.equal(items[0].querySelector('.note-author').textContent, 'Kev (kev@example.com)');
        assert.equal(items[1].querySelector('.note-time').textContent, '01:00:04:20 – 01:00:07:05');
        assert.ok(items[1].classList.contains('note-type-cut'));
        assert.equal(window.document.querySelector('.note-count').textContent, '(2)');
        assert.equal(window.document.querySelectorAll('.player-scrub-marks .note-mark').length, 2);
        assert.equal(window.document.querySelectorAll('.note-mark-range').length, 1);
    });

    test('only your own notes can be deleted, unless you can delete any', async () => {
        const own = await loadNotes();
        assert.equal(own.window.document.querySelectorAll('.note-delete').length, 1);
        const editor = await loadNotes({ canDelete: () => true });
        assert.equal(editor.window.document.querySelectorAll('.note-delete').length, 2);
        editor.window.document.querySelector('.note-delete').click();
        await new Promise((r) => setTimeout(r, 0));
        assert.deepEqual(editor.calls, [['remove', 1]]);
        assert.equal(editor.window.document.querySelectorAll('.note-item').length, 1);
    });

    test('clicking a note goes to its first frame and highlights it', async () => {
        const { window, player } = await loadNotes();
        window.document.querySelectorAll('.note-go')[1].click();
        assert.equal(player.frame, 120);
        const items = window.document.querySelectorAll('.note-item');
        assert.ok(items[1].classList.contains('is-current'));
        assert.ok(!items[0].classList.contains('is-current'));
    });

    test('C pauses and starts a note at the current frame', async () => {
        const { window, player, videoNotes, calls } = await loadNotes({ notes: [] });
        assert.equal(window.document.querySelector('.note-empty').hidden, false);
        player.seekToFrame(48);
        player.play();
        press(window, 'c');
        assert.equal(player.playing, false);
        assert.equal(window.document.activeElement, window.document.querySelector('.note-content'));
        assert.equal(window.document.querySelector('.note-anchor-time').textContent, '01:00:01:23');

        window.document.querySelector('.note-content').value = 'Blur the car plate';
        window.document.querySelector('input[value="blur"]').checked = true;
        await videoNotes.submit();
        assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), ['create', { start_frame: 48, end_frame: null, note_type: 'blur', content: 'Blur the car plate' }]);
        assert.equal(window.document.querySelectorAll('.note-item').length, 1);
        assert.equal(window.document.querySelector('.note-content').value, '');
    });

    test('I and O make a range note, and clear range goes back to a frame', async () => {
        const { window, player, videoNotes, calls } = await loadNotes({ notes: [] });
        player.seekToFrame(100);
        press(window, 'i');
        player.seekToFrame(150);
        press(window, 'o');
        assert.equal(window.document.querySelector('.note-anchor-label').textContent, 'From');
        assert.equal(window.document.querySelector('.note-anchor-time').textContent, '01:00:04:00 – 01:00:06:00');
        assert.equal(window.document.querySelectorAll('.note-mark-point').length, 2);
        assert.equal(window.document.querySelector('.note-clear-range').hidden, false);

        window.document.querySelector('.note-content').value = 'Remove this up to the next marker';
        window.document.querySelector('input[value="cut"]').checked = true;
        await videoNotes.submit();
        assert.deepEqual(JSON.parse(JSON.stringify(calls[0][1])), { start_frame: 100, end_frame: 150, note_type: 'cut', content: 'Remove this up to the next marker' });
        assert.equal(window.document.querySelector('.note-anchor-label').textContent, 'At');

        press(window, 'i');
        window.document.querySelector('.note-clear-range').click();
        assert.equal(window.document.querySelector('.note-clear-range').hidden, true);
    });

    test('an empty note is not sent, and typing doesn\'t trigger the keys', async () => {
        const { window, videoNotes, calls } = await loadNotes({ notes: [] });
        assert.equal(await videoNotes.submit(), null);
        assert.equal(calls.length, 0);
        assert.equal(window.document.getElementById('note-content-error').textContent, 'Write what you would like changed.');

        const textarea = window.document.querySelector('.note-content');
        textarea.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'i', bubbles: true }));
        assert.equal(window.document.querySelector('.note-clear-range').hidden, true);
    });

    test('Ctrl+Enter sends; a failed send says so', async () => {
        const { window, calls } = await loadNotes({ notes: [] });
        const textarea = window.document.querySelector('.note-content');
        textarea.value = 'Too loud';
        textarea.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
        await new Promise((r) => setTimeout(r, 0));
        assert.equal(calls.length, 1);

        const failing = await loadNotes({ notes: [] });
        failing.videoNotes.destroy();
        const api = { list: async () => [], create: async () => { throw new Error('No connection.'); }, remove: async () => {} };
        const notes = failing.window.createVideoNotes(failing.window.document.getElementById('review-notes'), failing.player, api);
        failing.window.document.querySelector('.note-content').value = 'x';
        assert.equal(await notes.submit(), null);
        assert.match(failing.flashes[0][1], /Couldn't add the note\. No connection\./);
    });
});
