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

async function loadNotes({ notes = NOTES, canDelete, onlyMe } = {}) {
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
        onlyMe,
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

    test('notes show as Final Cut markers coloured by status, and a marker goes to its note', async () => {
        const replies = [{ id: 9, content: 'Done', author_name: 'Kev' }];
        const { window, player } = await loadNotes({
            notes: [
                { ...NOTES[0], status: 'done', replies },
                NOTES[1],
                { id: 3, start_frame: 200, end_frame: null, note_type: 'fix', content: 'Skip', author_name: 'Sam', status: 'wont_do' },
            ],
        });
        const marks = [...window.document.querySelectorAll('.player-scrub-marks .note-mark[data-note-id]')];
        const kinds = Object.fromEntries(marks.map((m) => [m.dataset.noteId,
            ['todo', 'done', 'standard'].find((k) => m.classList.contains(`marker-${k}`))]));
        assert.deepEqual(JSON.parse(JSON.stringify(kinds)), { 1: 'todo', 2: 'done', 3: 'standard' });
        assert.equal(window.markerKind({}), 'todo');
        const done = marks.find((m) => m.dataset.noteId === '2');
        assert.match(done.getAttribute('aria-label'), /^Cut \(Done\): Remove this section · 1 reply$/);
        done.click();
        assert.equal(player.frame, 120);
        assert.ok(done.classList.contains('is-current'));
        // The done note was filtered out of the list, so the list shows all
        assert.equal(window.document.querySelector('.note-filter').value, 'all');
    });

    test('pointing at a marker shows its note; on a touch screen the first tap does', async () => {
        const { window, player } = await loadNotes();
        const doc = window.document;
        const pointer = (el, type, pointerType) => {
            const event = new window.MouseEvent(type, { bubbles: type !== 'pointerenter' && type !== 'pointerleave' });
            Object.defineProperty(event, 'pointerType', { value: pointerType });
            el.dispatchEvent(event);
        };
        const pop = doc.querySelector('.player-scrub .marker-pop');
        const mark = doc.querySelector('.note-mark[data-note-id="2"]');
        assert.equal(pop.hidden, true);
        pointer(mark, 'pointerenter', 'mouse');
        assert.equal(pop.hidden, false);
        assert.ok(pop.classList.contains('marker-todo'));
        assert.equal(pop.querySelector('.marker-pop-type').textContent, 'Cut');
        assert.equal(pop.querySelector('.marker-pop-time').textContent, '01:00:04:20 – 01:00:07:05');
        assert.equal(pop.querySelector('.marker-pop-text').textContent, 'Remove this section');
        assert.equal(pop.querySelector('.marker-pop-foot').textContent, 'Sam');
        assert.ok(doc.querySelector('.player-scrub').classList.contains('is-showing-marker'));
        pointer(mark, 'pointerleave', 'mouse');
        assert.equal(pop.hidden, true);

        // Touch: the first tap shows the note, the second goes to it
        const blur = doc.querySelector('.note-mark[data-note-id="1"]');
        pointer(blur, 'pointerdown', 'touch');
        blur.click();
        assert.equal(pop.hidden, false);
        assert.equal(pop.querySelector('.marker-pop-text').textContent, 'Blur this person');
        assert.equal(player.frame, 0);
        pointer(blur, 'pointerdown', 'touch');
        blur.click();
        assert.equal(player.frame, 25);
        assert.equal(pop.hidden, true);

        // A tap elsewhere puts it away
        pointer(blur, 'pointerdown', 'touch');
        blur.click();
        pointer(doc.body, 'pointerdown', 'touch');
        assert.equal(pop.hidden, true);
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

describe('notes on the picture', () => {
    // A 1000×500 screen showing a 9:16 portrait clip: the picture is 281.25 wide, centred
    function layOut(window, player, { videoWidth = 1080, videoHeight = 1920 } = {}) {
        const box = { left: 0, top: 0, width: 1000, height: 500, right: 1000, bottom: 500 };
        player.screen.getBoundingClientRect = () => box;
        player.video.getBoundingClientRect = () => box;
        Object.defineProperty(player.video, 'videoWidth', { configurable: true, value: videoWidth });
        Object.defineProperty(player.video, 'videoHeight', { configurable: true, value: videoHeight });
    }

    function clickAt(window, player, x, y) {
        player.video.dispatchEvent(new window.MouseEvent('click', { clientX: x, clientY: y, bubbles: true }));
    }

    test('the picture is fitted both ways, so a portrait clip shows its whole height', async () => {
        const { window } = await loadNotes();
        assert.deepEqual({ ...window.fittedRect(1000, 500, 1080, 1920) }, { left: 359.375, top: 0, width: 281.25, height: 500 });
        assert.deepEqual({ ...window.fittedRect(1000, 1000, 1920, 1080) }, { left: 0, top: 218.75, width: 1000, height: 562.5 });
        assert.deepEqual({ ...window.fittedRect(400, 300, 0, 0) }, { left: 0, top: 0, width: 400, height: 300 });
    });

    test('a bubble sits right and below, and flips near the edges', async () => {
        const { window } = await loadNotes();
        assert.deepEqual({ ...window.calloutPlacement(100, 100, 1000, 500, 260, 160) }, { left: 112, top: 112, side: 'below-right' });
        assert.deepEqual({ ...window.calloutPlacement(900, 450, 1000, 500, 260, 160) }, { left: 628, top: 278, side: 'above-left' });
    });

    test('clicking the paused picture opens a callout there; Enter adds the note at that spot', async () => {
        const { window, player, videoNotes, calls } = await loadNotes({ notes: [] });
        layOut(window, player);
        player.seekToFrame(50);
        clickAt(window, player, 500, 250); // the middle of the picture
        assert.ok(videoNotes.composer);
        assert.equal(player.playing, false);
        const bubble = window.document.querySelector('.frame-composer');
        assert.equal(bubble.querySelector('.frame-composer-time').textContent, '01:00:02:00');
        assert.equal(window.document.querySelector('.frame-pin-new').style.left, '500px');
        bubble.querySelector('label.note-type-blur input').checked = true;
        const box = bubble.querySelector('textarea');
        box.value = 'Blur this face';
        box.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        await new Promise((r) => setTimeout(r, 0));
        assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), ['create', {
            start_frame: 50, end_frame: null, note_type: 'blur', content: 'Blur this face', pos_x: 0.5, pos_y: 0.5,
        }]);
        assert.equal(videoNotes.composer, null);
        // The new note shows as a pin and bubble on its frame, and as a marker on the scrub bar
        const pin = window.document.querySelector('.frame-note.frame-pin');
        assert.ok(pin.classList.contains('note-type-blur'));
        assert.equal(window.document.querySelector('.frame-callout-text').textContent, 'Blur this face');
        assert.equal(window.document.querySelectorAll('.note-mark-frame').length, 1);
        pin.click();
        assert.equal(window.document.querySelector('.frame-callout-note').hidden, true);
    });

    test('an empty callout is not sent; Escape and Cancel close it', async () => {
        const { window, player, videoNotes, calls } = await loadNotes({ notes: [] });
        layOut(window, player);
        clickAt(window, player, 500, 100);
        const bubble = window.document.querySelector('.frame-composer');
        bubble.dispatchEvent(new window.Event('submit', { cancelable: true }));
        await new Promise((r) => setTimeout(r, 0));
        assert.equal(calls.length, 0);
        assert.equal(window.document.getElementById('frame-note-content-error').textContent, 'Write what you would like changed.');
        bubble.querySelector('textarea').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        assert.equal(videoNotes.composer, null);
        clickAt(window, player, 500, 100);
        window.document.querySelector('.frame-composer [data-action="cancel"]').click();
        assert.equal(window.document.querySelector('.frame-composer'), null);
    });

    test('clicking while playing pauses; clicking beside the picture plays; moving on closes the callout', async () => {
        const { window, player, videoNotes } = await loadNotes({ notes: [] });
        layOut(window, player);
        player.play();
        assert.equal(player.playing, true);
        clickAt(window, player, 500, 250);
        assert.equal(player.playing, false);
        assert.equal(videoNotes.composer, null);
        clickAt(window, player, 100, 250); // the black bar beside a portrait clip
        assert.equal(player.playing, true);
        player.pause();
        clickAt(window, player, 500, 250);
        assert.ok(videoNotes.composer);
        clickAt(window, player, 100, 250); // off the picture closes it, and doesn't play
        assert.equal(videoNotes.composer, null);
        assert.equal(player.playing, false);
        clickAt(window, player, 500, 250);
        player.seekToFrame(80);
        assert.equal(videoNotes.composer, null);
    });

    test('pins show only on their frames, and not while playing', async () => {
        const notes = [
            { id: 3, start_frame: 10, end_frame: 20, pos_x: 0.2, pos_y: 0.8, note_type: 'text', content: 'Fix the caption', author_name: 'Sam', mine: false },
            { id: 4, start_frame: 10, end_frame: null, note_type: 'general', content: 'No spot', author_name: 'Sam', mine: false },
        ];
        const { window, player } = await loadNotes({ notes });
        layOut(window, player);
        assert.equal(window.document.querySelectorAll('.frame-note.frame-pin').length, 0);
        player.seekToFrame(15);
        const pins = window.document.querySelectorAll('.frame-note.frame-pin');
        assert.equal(pins.length, 1);
        assert.equal(pins[0].style.left, `${359.375 + 0.2 * 281.25}px`);
        assert.equal(pins[0].style.top, '400px');
        player.play();
        player.video.dispatchEvent(new window.Event('play'));
        assert.equal(window.document.querySelectorAll('.frame-note').length, 0);
    });
});

describe('replies and status', () => {
    const THREAD = {
        id: 5, start_frame: 30, end_frame: null, note_type: 'general', content: 'Too dark', author_name: 'Sam', mine: false,
        status: 'open', replies: [{ id: 6, parent_id: 5, content: 'Which part?', author_name: 'Kev', author_email: 'kev@example.com', mine: true }],
    };
    const DONE = { id: 7, start_frame: 90, end_frame: null, note_type: 'cut', content: 'Trim', author_name: 'Sam', mine: false, status: 'done', resolved_by: 'Kev', replies: [] };

    async function loadThreads({ canResolve = true, reply = true } = {}) {
        const page = await loadNotes({ notes: [] });
        page.videoNotes.destroy();
        const calls = [];
        let threads = [structuredClone(THREAD), structuredClone(DONE)];
        const api = {
            list: async () => threads,
            create: async () => ({}),
            remove: async (id) => calls.push(['remove', id]),
            canResolve: () => canResolve,
            resolve: async (id, resolution) => {
                calls.push(['resolve', id, resolution]);
                return { ...threads.find((t) => t.id === id), status: resolution, resolved_by: 'Kev' };
            },
            reopen: async (id) => {
                calls.push(['reopen', id]);
                return { ...threads.find((t) => t.id === id), status: 'open', resolved_by: null };
            },
        };
        if (reply) {
            api.reply = async (id, content) => {
                calls.push(['reply', id, content]);
                const thread = threads.find((t) => t.id === id);
                return { ...thread, replies: [...thread.replies, { id: 99, parent_id: id, content, author_name: 'Kev', mine: true }] };
            };
        }
        const notes = page.window.createVideoNotes(page.window.document.getElementById('review-notes'), page.player, api);
        await notes.load();
        return { ...page, notes, calls, setThreads: (next) => { threads = next; } };
    }

    const names = (window) => [...window.document.querySelectorAll('.note-item > .note-go .note-text')].map((n) => n.textContent);

    test('open notes show by default; the filter shows done, won\'t do or all', async () => {
        const { window, notes } = await loadThreads();
        assert.deepEqual(names(window), ['Too dark']);
        // The timeline keeps a marker for every note; only the list filters
        assert.equal(window.document.querySelectorAll('.note-mark').length, 2);
        notes.setFilter('done');
        assert.deepEqual(names(window), ['Trim']);
        assert.equal(window.document.querySelector('.note-status').textContent, 'Done · Kev');
        notes.setFilter('wont_do');
        assert.equal(window.document.querySelector('.note-empty').textContent, "No won't do notes. Choose All to see every note.");
        assert.equal(window.document.querySelector('.note-empty').hidden, false);
        const select = window.document.querySelector('.note-filter');
        select.value = 'all';
        select.dispatchEvent(new window.Event('change'));
        assert.deepEqual(names(window), ['Too dark', 'Trim']);
    });

    test('replies show under their note, with delete on your own', async () => {
        const { window, calls } = await loadThreads();
        const reply = window.document.querySelector('.note-reply');
        assert.equal(reply.querySelector('.note-text').textContent, 'Which part?');
        assert.equal(reply.querySelector('.note-author').textContent, 'Kev (kev@example.com)');
        reply.querySelector('.note-delete').click();
        await new Promise((r) => setTimeout(r, 0));
        assert.deepEqual(calls, [['remove', 6]]);
        assert.equal(window.document.querySelectorAll('.note-reply').length, 0);
        assert.equal(window.document.querySelectorAll('.note-item').length, 1);
    });

    test('Reply opens a box that sends; an empty reply is refused; Cancel closes it', async () => {
        const { window, calls } = await loadThreads();
        const replyButton = [...window.document.querySelectorAll('.note-action')].find((b) => b.textContent === 'Reply');
        replyButton.click();
        const form = window.document.querySelector('.note-reply-form');
        form.dispatchEvent(new window.Event('submit', { cancelable: true }));
        await new Promise((r) => setTimeout(r, 0));
        assert.equal(window.document.getElementById('note-reply-5-error').textContent, 'Write a reply first.');
        const box = form.querySelector('textarea');
        box.value = 'The sky';
        box.dispatchEvent(new window.Event('input'));
        box.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
        await new Promise((r) => setTimeout(r, 0));
        assert.deepEqual(calls, [['reply', 5, 'The sky']]);
        assert.equal(window.document.querySelector('.note-reply-form'), null);
        assert.equal(window.document.querySelectorAll('.note-reply').length, 2);

        [...window.document.querySelectorAll('.note-action')].find((b) => b.textContent === 'Reply').click();
        window.document.querySelector('.note-reply-form [data-action="cancel"]').click();
        assert.equal(window.document.querySelector('.note-reply-form'), null);
    });

    test('a reply being written survives a reload from someone else\'s change', async () => {
        const { window, notes } = await loadThreads();
        notes.openReply(5);
        const box = window.document.querySelector('.note-reply-form textarea');
        box.value = 'Half writ';
        box.dispatchEvent(new window.Event('input'));
        await notes.load();
        assert.equal(window.document.querySelector('.note-reply-form textarea').value, 'Half writ');
        assert.equal(window.document.activeElement, window.document.querySelector('.note-reply-form textarea'));
    });

    test('editors mark notes done or won\'t do, and reopen them', async () => {
        const { window, calls, notes } = await loadThreads();
        const labels = () => [...window.document.querySelectorAll('.note-item:first-child .note-action')].map((b) => b.textContent);
        assert.deepEqual(labels(), ['Reply', 'Done', "Won't do"]);
        [...window.document.querySelectorAll('.note-action')].find((b) => b.textContent === 'Done').click();
        await new Promise((r) => setTimeout(r, 0));
        assert.deepEqual(calls.at(-1), ['resolve', 5, 'done']);
        // Done notes leave the open list
        assert.deepEqual(names(window), []);
        notes.setFilter('all');
        const done = window.document.querySelector('.note-item.is-resolved');
        assert.ok(done);
        [...done.querySelectorAll('.note-action')].find((b) => b.textContent === 'Reopen').click();
        await new Promise((r) => setTimeout(r, 0));
        assert.deepEqual(calls.at(-1), ['reopen', 5]);
        await notes.setStatus({ id: 5 }, 'wont_do');
        assert.deepEqual(calls.at(-1), ['resolve', 5, 'wont_do']);
    });

    test('clients reply but see no status buttons; a failed change says so', async () => {
        const client = await loadThreads({ canResolve: false });
        assert.deepEqual([...client.window.document.querySelectorAll('.note-action')].map((b) => b.textContent), ['Reply']);
        const noReply = await loadThreads({ canResolve: false, reply: false });
        assert.equal(noReply.window.document.querySelectorAll('.note-actions').length, 0);

        const { notes, flashes, window } = await loadThreads();
        const failing = window.createVideoNotes(window.document.getElementById('review-notes'), notes && (await loadNotes()).player, {
            list: async () => [], create: async () => ({}), remove: async () => {},
            resolve: async () => { throw new Error('Offline.'); },
            reply: async () => { throw new Error('Offline.'); },
        });
        assert.equal(await failing.setStatus({ id: 1 }, 'done'), null);
        const box = window.document.createElement('textarea');
        box.value = 'x';
        assert.equal(await failing.sendReply({ id: 1 }, box), null);
        assert.ok(flashes.some(([, m]) => m === "Couldn't change the note. Offline."));
        assert.ok(flashes.some(([, m]) => m === "Couldn't send the reply. Offline."));
    });
});

describe('live notes', () => {
    class FakeSocket {
        constructor(url) {
            this.url = url;
            this.sent = [];
            this.readyState = 1;
            FakeSocket.all.push(this);
        }
        send(message) { this.sent.push(JSON.parse(message)); }
        close() { this.closed = true; }
    }

    test('a change reloads once, other messages are ignored, and a drop reconnects', async (t) => {
        t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
        const { window } = await loadNotes({ notes: [] });
        FakeSocket.all = [];
        let reloads = 0;
        const watch = window.watchNotes('ws://x/ws/cuts/7/notes', () => { reloads += 1; }, { WebSocketClass: FakeSocket });
        const socket = FakeSocket.all[0];
        assert.equal(socket.url, 'ws://x/ws/cuts/7/notes');
        socket.onopen();
        t.mock.timers.tick(25000);
        assert.deepEqual(socket.sent, [{ type: 'ping' }]);
        socket.onmessage({ data: '{"type":"notes_changed"}' });
        socket.onmessage({ data: '{"type":"notes_changed"}' });
        socket.onmessage({ data: '{"type":"pong"}' });
        socket.onmessage({ data: 'not json' });
        t.mock.timers.tick(200);
        assert.equal(reloads, 1);

        socket.onclose({ code: 1006 });
        t.mock.timers.tick(1000);
        assert.equal(FakeSocket.all.length, 2);
        // Refused: no more tries
        FakeSocket.all[1].onclose({ code: 4003 });
        t.mock.timers.tick(60000);
        assert.equal(FakeSocket.all.length, 2);
        watch.close();
        assert.ok(FakeSocket.all[1].closed);
    });

    test('no WebSocket, no watching; the socket URL follows the page', async () => {
        const { window } = await loadNotes({ notes: [] });
        assert.doesNotThrow(() => window.watchNotes('ws://x', () => {}, { WebSocketClass: null }).close());
        assert.equal(window.notesSocketUrl('/ws/review/tok/notes'), 'ws://localhost/ws/review/tok/notes');
    });
});

describe('notes to self (issue 433)', () => {
    test('a guest gets no Only me box', async () => {
        const { window } = await loadNotes();
        assert.equal(window.document.getElementById('note-only-me'), null);
    });

    test('a member can tick Only me, and the note says so', async () => {
        const { window, calls } = await loadNotes({ onlyMe: true });
        const doc = window.document;
        doc.getElementById('note-only-me').checked = true;
        doc.getElementById('note-content').value = 'Fix my hair';
        doc.querySelector('.note-composer').dispatchEvent(new window.Event('submit', { cancelable: true }));
        await new Promise((resolve) => setTimeout(resolve, 0));
        assert.equal(calls[0][1].only_me, true);
        const chip = doc.querySelector('.note-item[data-note-id="10"] .note-only-me-chip');
        assert.match(chip.textContent, /Only me/);
    });

    test("left unticked, a member's note goes to everyone", async () => {
        const { window, calls } = await loadNotes({ onlyMe: true });
        window.document.getElementById('note-content').value = 'Louder';
        window.document.querySelector('.note-composer').dispatchEvent(new window.Event('submit', { cancelable: true }));
        await new Promise((resolve) => setTimeout(resolve, 0));
        assert.equal(calls[0][1].only_me, false);
    });
});
