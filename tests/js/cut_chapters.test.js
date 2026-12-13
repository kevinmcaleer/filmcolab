const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage } = require('./helpers');

const CUT = {
    id: 7, title: 'Rough cut', status: 'ready', fps_num: 25, fps_den: 1, frame_count: 250, start_timecode: '01:00:00:00',
    duration_seconds: 10, filmstrip_frames: 10, filmstrip_interval: 1, proxy_url: '/p.mp4', poster_url: '/poster.jpg', filmstrip_url: '/s.jpg',
};

const CHAPTERS = [
    { card_id: 11, title: 'Intro', colour: 1, start_frame: 0, end_frame: 99, placed: false },
    { card_id: 12, title: 'Build', colour: 2, start_frame: 100, end_frame: 199, placed: true },
    { card_id: 13, title: 'Outro', colour: 3, start_frame: 200, end_frame: 249, placed: false },
];

async function loadChapters({ chapters = CHAPTERS, canEdit = true, notes = [] } = {}) {
    const window = await loadPage({
        template: 'cut_review.html',
        context: { cut_id: 7 },
        url: 'http://localhost/cuts/7',
        scripts: ['app.js', 'review_player.js', 'video_notes.js', 'cut_chapters.js'],
    });
    const media = window.HTMLMediaElement.prototype;
    Object.defineProperty(media, 'paused', { configurable: true, get() { return this._paused ?? true; } });
    media.play = function () { this._paused = false; return Promise.resolve(); };
    media.pause = function () { this._paused = true; };
    media.load = () => {};
    const calls = [];
    const flashes = [];
    window.showFlashMessage = (message, type) => flashes.push([type, message]);
    let current = chapters.map((c) => ({ ...c }));
    // As the server does: sort by start, each ends where the next begins
    const settle = (list) => {
        const sorted = [...list].sort((a, b) => a.start_frame - b.start_frame);
        return sorted.map((c, i) => ({ ...c, end_frame: i + 1 < sorted.length ? Math.max(c.start_frame, sorted[i + 1].start_frame - 1) : 249 }));
    };
    const api = {
        list: async () => current,
        place: async (cardId, frame) => {
            calls.push(['place', cardId, frame]);
            current = settle(current.map((c) => (c.card_id === cardId ? { ...c, start_frame: frame, placed: true } : c)));
            return current;
        },
        reset: async (cardId) => {
            calls.push(['reset', cardId]);
            current = current.map((c) => (c.card_id === cardId ? { ...c, placed: false } : c));
            return current;
        },
    };
    const player = window.createReviewPlayer(window.document.getElementById('review-player'), CUT);
    let videoNotes = null;
    const sceneChapters = window.createCutChapters(window.document.getElementById('cut-chapters'), player, api, {
        canEdit, onChange: () => videoNotes?.refresh(),
    });
    videoNotes = window.createVideoNotes(window.document.getElementById('review-notes'), player, {
        list: async () => notes, create: async () => ({}), remove: async () => {},
    }, { sceneAt: (frame) => sceneChapters.sceneAt(frame) });
    await sceneChapters.load();
    await videoNotes.load();
    return { window, player, sceneChapters, videoNotes, calls, flashes, api };
}

function press(window, key) {
    window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true }));
}

describe('chapter lookups', () => {
    test('the chapter at a frame and the starts either side', async () => {
        const { window } = await loadChapters();
        assert.equal(window.chapterAt(CHAPTERS, 150).title, 'Build');
        assert.equal(window.chapterAt(CHAPTERS, 249).title, 'Outro');
        assert.equal(window.chapterAt(CHAPTERS, 300), null);
        assert.equal(window.nextChapterStart(CHAPTERS, 100), 200);
        assert.equal(window.nextChapterStart(CHAPTERS, 220), null);
        assert.equal(window.previousChapterStart(CHAPTERS, 150), 100);
        assert.equal(window.previousChapterStart(CHAPTERS, 100), 0);
        assert.equal(window.previousChapterStart(CHAPTERS, 110, 25), 0);
        assert.equal(window.previousChapterStart(CHAPTERS, 0), null);
    });
});

describe('the Scenes list and the scrub bar', () => {
    test('one coloured segment and one row a scene', async () => {
        const { window, player } = await loadChapters();
        const segments = [...player.scrubChapters.children];
        assert.equal(segments.length, 3);
        assert.ok(segments[1].classList.contains('scene-colour-2'));
        assert.equal(segments[1].style.left, '40%');
        assert.equal(segments[1].style.width, '40%');
        const rows = [...window.document.querySelectorAll('.cut-chapter')];
        assert.deepEqual(rows.map((r) => r.querySelector('.cut-chapter-name').textContent), ['Intro', 'Build', 'Outro']);
        assert.equal(rows[1].querySelector('.cut-chapter-time').textContent, '01:00:04:00');
        assert.equal(rows[0].querySelector('.cut-chapter-estimate').textContent, 'Estimated');
        assert.equal(rows[1].querySelector('.cut-chapter-estimate'), null);
        assert.equal(window.document.querySelector('.cut-chapters-count').textContent, '(3)');
        assert.ok(!window.document.querySelector('.cut-chapters-hint').hidden);
    });

    test('the scene under the playhead is marked', async () => {
        const { window, player } = await loadChapters();
        assert.equal(window.document.querySelector('.cut-chapter[aria-current]').dataset.cardId, '11');
        player.seekToFrame(150);
        assert.equal(window.document.querySelector('.cut-chapter[aria-current]').dataset.cardId, '12');
        assert.ok(player.scrubChapters.children[1].classList.contains('is-current'));
        assert.ok(!player.scrubChapters.children[0].classList.contains('is-current'));
    });

    test('clicking a scene goes to its start', async () => {
        const { window, player } = await loadChapters();
        window.document.querySelectorAll('.cut-chapter-go')[2].click();
        assert.equal(player.frame, 200);
    });

    test('the hover preview names the scene', async () => {
        const { window, player } = await loadChapters();
        const scrub = window.document.querySelector('.player-scrub');
        scrub.getBoundingClientRect = () => ({ left: 0, width: 249, top: 0, height: 28 });
        const move = new window.MouseEvent('pointermove', { clientX: 120, bubbles: true });
        Object.defineProperty(move, 'pointerType', { value: 'mouse' });
        scrub.dispatchEvent(move);
        const label = window.document.querySelector('.player-preview-chapter');
        assert.equal(label.textContent, 'Build');
        assert.ok(!label.hidden);
        assert.ok(player);
    });

    test('a project with no scenes says so', async () => {
        const { window, player } = await loadChapters({ chapters: [] });
        assert.ok(!window.document.querySelector('.cut-chapters-empty').hidden);
        assert.equal(player.scrubChapters.children.length, 0);
        assert.equal(window.document.querySelector('.cut-chapters-count').textContent, '');
    });
});

describe('placing scenes', () => {
    test('Start here places the scene at the playhead', async () => {
        const { window, player, calls } = await loadChapters();
        player.seekToFrame(210);
        window.document.querySelectorAll('.cut-chapter-place')[2].click();
        await new Promise((resolve) => setTimeout(resolve, 0));
        assert.deepEqual(calls, [['place', 13, 210]]);
        const outro = window.document.querySelector('.cut-chapter[data-card-id="13"]');
        assert.equal(outro.querySelector('.cut-chapter-time').textContent, '01:00:08:10');
        assert.ok(outro.querySelector('.cut-chapter-reset'));
    });

    test('Reset only shows on placed scenes and sends the scene back', async () => {
        const { window, calls } = await loadChapters();
        const resets = window.document.querySelectorAll('.cut-chapter-reset');
        assert.equal(resets.length, 1);
        resets[0].click();
        await new Promise((resolve) => setTimeout(resolve, 0));
        assert.deepEqual(calls, [['reset', 12]]);
        assert.equal(window.document.querySelectorAll('.cut-chapter-reset').length, 0);
    });

    test('viewers see the scenes but no buttons', async () => {
        const { window } = await loadChapters({ canEdit: false });
        assert.equal(window.document.querySelectorAll('.cut-chapter-place').length, 0);
        assert.ok(window.document.querySelector('.cut-chapters-hint').hidden);
    });

    test('a failed save says so', async () => {
        const { window, api, flashes } = await loadChapters();
        api.place = async () => { throw new Error('Nope.'); };
        window.document.querySelector('.cut-chapter-place').click();
        await new Promise((resolve) => setTimeout(resolve, 0));
        assert.deepEqual(flashes, [['danger', "Couldn't move the scene. Nope."]]);
    });
});

describe('keys', () => {
    test('] and [ jump between scenes', async () => {
        const { window, player } = await loadChapters();
        press(window, ']');
        assert.equal(player.frame, 100);
        press(window, ']');
        assert.equal(player.frame, 200);
        press(window, ']');
        assert.equal(player.frame, 200);
        player.seekToFrame(150);
        press(window, '[');
        assert.equal(player.frame, 100);
        press(window, '[');
        assert.equal(player.frame, 0);
    });

    test('typing in the note box leaves the keys alone', async () => {
        const { window, player } = await loadChapters();
        const box = window.document.getElementById('note-content');
        box.dispatchEvent(new window.KeyboardEvent('keydown', { key: ']', bubbles: true }));
        assert.equal(player.frame, 0);
    });
});

describe('notes', () => {
    test('each note shows the scene it starts in, and follows when a scene moves', async () => {
        const notes = [{ id: 1, start_frame: 150, end_frame: null, note_type: 'general', content: 'Tighten', author_name: 'Kev', mine: true }];
        const { window, player, sceneChapters } = await loadChapters({ notes });
        assert.equal(window.document.querySelector('.note-scene').textContent, 'Build');
        player.seekToFrame(140);
        await sceneChapters.placeAtPlayhead(CHAPTERS[2]);
        assert.equal(window.document.querySelector('.note-scene').textContent, 'Outro');
    });
});

describe('mark chapters as you watch (issue 435)', () => {
    const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

    test('only owners and editors get Mark chapters', async () => {
        let page = await loadChapters();
        assert.equal(page.window.document.querySelector('.cut-chapters-mark').hidden, false);
        page = await loadChapters({ canEdit: false });
        assert.equal(page.window.document.querySelector('.cut-chapters-mark').hidden, true);
        page = await loadChapters({ chapters: [] });
        assert.equal(page.window.document.querySelector('.cut-chapters-mark').hidden, true);
    });

    test('S places each scene in turn at the playhead, without the mouse', async () => {
        const { window, player, sceneChapters, calls } = await loadChapters();
        const doc = window.document;
        doc.querySelector('.cut-chapters-mark').click();
        assert.equal(player.frame, 0);
        assert.ok(player.playing, 'the cut plays');
        assert.equal(doc.querySelector('.cut-chapters-marking').hidden, false);
        assert.equal(doc.querySelector('.cut-chapters-next').textContent, 'Next: Intro (1 of 3). Press S where it starts.');
        press(window, 's');
        await tick();
        player.seekToFrame(80);
        press(window, 'S');
        await tick();
        assert.equal(doc.querySelector('.cut-chapters-next').textContent, 'Next: Outro (3 of 3). Press S where it starts.');
        player.seekToFrame(180);
        press(window, 's');
        await tick();
        assert.deepEqual(calls, [['place', 11, 0], ['place', 12, 80], ['place', 13, 180]]);
        assert.match(doc.querySelector('.cut-chapters-next').textContent, /^Every scene has its start/);
        assert.ok(sceneChapters.chapters.every((c) => c.placed));
        press(window, 's');
        await tick();
        assert.equal(calls.length, 3, 'nothing left to place');
    });

    test('Backspace undoes the last one: back to its old start, or to the estimate', async () => {
        const { window, player, sceneChapters, calls } = await loadChapters();
        sceneChapters.startMarking();
        press(window, 's');
        await tick();
        player.seekToFrame(90);
        press(window, 's');
        await tick();
        press(window, 'Backspace');
        await tick();
        assert.deepEqual(calls.at(-1), ['place', 12, 100], 'Build was placed before, so it goes back to 100');
        press(window, 'Backspace');
        await tick();
        assert.deepEqual(calls.at(-1), ['reset', 11], 'Intro was an estimate, so it goes back to one');
        assert.equal(sceneChapters.marking.index, 0);
        press(window, 'Backspace');
        await tick();
        assert.equal(calls.length, 4, 'nothing more to undo');
    });

    test('the bar buttons work too, and Esc or Done stops', async () => {
        const { window, sceneChapters, calls } = await loadChapters();
        const doc = window.document;
        sceneChapters.startMarking();
        doc.querySelector('[data-mark="place"]').click();
        await tick();
        doc.querySelector('[data-mark="undo"]').click();
        await tick();
        assert.deepEqual(calls, [['place', 11, 0], ['reset', 11]]);
        doc.querySelector('[data-mark="stop"]').click();
        assert.equal(sceneChapters.marking, null);
        assert.equal(doc.querySelector('.cut-chapters-marking').hidden, true);
        sceneChapters.startMarking();
        press(window, 'Escape');
        assert.equal(sceneChapters.marking, null);
        press(window, 's');
        await tick();
        assert.equal(calls.length, 2, 'S does nothing outside marking');
    });

    test('a failed place says so and stays on the same scene', async () => {
        const { window, sceneChapters, api, flashes } = await loadChapters();
        api.place = async () => { throw new Error('Offline.'); };
        sceneChapters.startMarking();
        await sceneChapters.markNext();
        assert.equal(sceneChapters.marking.index, 0);
        assert.match(flashes[0][1], /^Couldn't start the scene here/);
    });
});
