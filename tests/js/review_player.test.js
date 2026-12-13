const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage } = require('./helpers');

const CUT = {
    id: 7, title: 'Rough cut', status: 'ready', fps_num: 25, fps_den: 1, frame_count: 250, start_timecode: '01:00:00:00',
    duration_seconds: 10, filmstrip_frames: 10, filmstrip_interval: 1,
    proxy_url: '/p.mp4', poster_url: '/poster.jpg', filmstrip_url: '/strip.jpg',
};

async function loadPlayer(cut = CUT) {
    const window = await loadPage({
        template: 'cut_review.html',
        context: { cut_id: 7 },
        url: 'http://localhost/cuts/7',
        scripts: ['app.js', 'review_player.js'],
    });
    const media = window.HTMLMediaElement.prototype;
    const state = { plays: 0, pauses: 0 };
    Object.defineProperty(media, 'paused', { configurable: true, get() { return this._paused ?? true; } });
    media.play = function () { this._paused = false; state.plays += 1; this.dispatchEvent(new window.Event('play')); return Promise.resolve(); };
    media.pause = function () { this._paused = true; state.pauses += 1; this.dispatchEvent(new window.Event('pause')); };
    media.load = () => {};
    const player = window.createReviewPlayer(window.document.getElementById('review-player'), cut);
    return { window, player, state };
}

function press(window, key, extra = {}) {
    window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, ...extra }));
}

describe('timecode', () => {
    test('non-drop-frame at 25 and 24 fps', async () => {
        const { window } = await loadPlayer();
        assert.equal(window.framesToTimecode(0, 25), '00:00:00:00');
        assert.equal(window.framesToTimecode(25 * 3600 + 26, 25), '01:00:01:01');
        assert.equal(window.timecodeToFrames('01:00:01:01', 25), 25 * 3600 + 26);
        assert.equal(window.framesToTimecode(24 * 60, 24), '00:01:00:00');
    });

    test('drop-frame at 29.97 skips frames 0 and 1 each minute but every tenth', async () => {
        const { window } = await loadPlayer();
        const fps = 30000 / 1001;
        assert.equal(window.framesToTimecode(1799, fps, true), '00:00:59;29');
        assert.equal(window.framesToTimecode(1800, fps, true), '00:01:00;02');
        assert.equal(window.framesToTimecode(17982, fps, true), '00:10:00;00');
        assert.equal(window.framesToTimecode(107892, fps, true), '01:00:00;00');
        for (const frames of [0, 1800, 17981, 17982, 50000, 107892]) {
            assert.equal(window.timecodeToFrames(window.framesToTimecode(frames, fps, true), fps), frames);
        }
    });

    test('drop-frame at 59.94 drops four', async () => {
        const { window } = await loadPlayer();
        const fps = 60000 / 1001;
        assert.equal(window.framesToTimecode(3600, fps, true), '00:01:00;04');
    });

    test('a cut counts from its start timecode', async () => {
        const { window } = await loadPlayer();
        assert.equal(window.cutTimecode(CUT, 30), '01:00:01:05');
        assert.equal(window.cutTimecode({ ...CUT, fps_num: 30000, fps_den: 1001, start_timecode: '00:59:59;28' }, 2), '01:00:00;00');
        assert.equal(window.timecodeToFrames('junk', 25), 0);
    });

    test('frames and times', async () => {
        const { window } = await loadPlayer();
        assert.equal(window.frameAtTime(0.04, 25), 1);
        assert.equal(window.frameAtTime(window.timeOfFrame(99, 25), 25), 99);
        assert.equal(window.filmstripTile(CUT, 3.5), 3);
        assert.equal(window.filmstripTile(CUT, 99), 9);
        assert.equal(window.lastFrame({ fps_num: 25, fps_den: 1, duration_seconds: 2 }), 49);
    });
});

describe('keys', () => {
    test('map to actions and leave form fields alone', async () => {
        const { window } = await loadPlayer();
        const action = (key, extra = {}) => window.playerKeyAction({ key, target: window.document.body, ...extra });
        assert.equal(action(' '), 'toggle');
        assert.equal(action('j'), 'reverse');
        assert.equal(action('K'), 'pause');
        assert.equal(action('l'), 'forward');
        assert.equal(action('ArrowRight'), 'frame-forward');
        assert.equal(action(','), 'frame-back');
        assert.equal(action('ArrowLeft', { shiftKey: true }), 'second-back');
        assert.equal(action('f'), 'fullscreen');
        assert.equal(action('l', { metaKey: true }), null);
        const input = window.document.createElement('textarea');
        window.document.body.append(input);
        assert.equal(action('l', { target: input }), null);
        const button = window.document.createElement('button');
        window.document.body.append(button);
        assert.equal(action(' ', { target: button }), null);
    });
});

describe('the player', () => {
    test('shows the start timecode and the length', async () => {
        const { window } = await loadPlayer();
        const doc = window.document;
        assert.equal(doc.querySelector('.player-timecode').textContent, '01:00:00:00');
        assert.equal(doc.querySelector('.player-duration').textContent, '01:00:09:24');
        assert.equal(doc.querySelector('.player-video').getAttribute('src'), '/p.mp4');
        assert.equal(doc.querySelector('.player-speed').options.length, 6);
    });

    test('arrow keys step one frame and report it', async () => {
        const { window, player } = await loadPlayer();
        const frames = [];
        player.on('frame', (n) => frames.push(n));
        press(window, 'ArrowRight');
        press(window, 'ArrowRight');
        press(window, 'ArrowLeft');
        assert.deepEqual(frames, [1, 2, 1]);
        assert.equal(player.frame, 1);
        assert.equal(window.document.querySelector('.player-timecode').textContent, '01:00:00:01');
        press(window, 'ArrowRight', { shiftKey: true });
        assert.equal(player.frame, 26);
        press(window, 'End');
        assert.equal(player.frame, 249);
        press(window, 'ArrowRight');
        assert.equal(player.frame, 249);
        press(window, 'Home');
        assert.equal(player.frame, 0);
    });

    test('space plays and pauses, settling on a whole frame', async () => {
        const { window, player, state } = await loadPlayer();
        press(window, ' ');
        assert.equal(state.plays, 1);
        assert.equal(player.playing, true);
        assert.equal(window.document.querySelector('[data-action="toggle"]').getAttribute('aria-label'), 'Pause (Space)');
        player.video.currentTime = 2.03;
        press(window, ' ');
        assert.equal(player.playing, false);
        assert.equal(player.frame, 50);
    });

    test('L speeds up, K stops, J plays backwards', async () => {
        const { window, player } = await loadPlayer();
        press(window, 'l');
        assert.equal(player.video.playbackRate, 1);
        press(window, 'l');
        assert.equal(player.video.playbackRate, 2);
        press(window, 'k');
        assert.equal(player.playing, false);
        assert.equal(player.video.playbackRate, 1);

        player.seekToFrame(100);
        const ticks = [];
        window.setInterval = (fn) => { ticks.push(fn); return 1; };
        window.clearInterval = () => {};
        press(window, 'j');
        assert.equal(player.playing, true);
        ticks[0]();
        ticks[0]();
        assert.equal(player.frame, 98);
        press(window, 'j');
        ticks[1]();
        assert.equal(player.frame, 96);
        press(window, 'l');
        assert.equal(player.playing, false);
    });

    test('reverse stops at the start', async () => {
        const { window, player } = await loadPlayer();
        player.seekToFrame(1);
        let tick = null;
        window.setInterval = (fn) => { tick = fn; return 1; };
        window.clearInterval = () => {};
        press(window, 'j');
        tick();
        assert.equal(player.frame, 0);
        assert.equal(player.playing, false);
    });

    test('speed, volume and mute', async () => {
        const { window, player } = await loadPlayer();
        const doc = window.document;
        const speed = doc.querySelector('.player-speed');
        speed.value = '1.5';
        speed.dispatchEvent(new window.Event('change'));
        assert.equal(player.video.playbackRate, 1.5);
        press(window, 'm');
        assert.equal(player.video.muted, true);
        assert.equal(doc.querySelector('[data-action="mute"]').getAttribute('aria-label'), 'Unmute (M)');
        const volume = doc.querySelector('.player-volume');
        volume.value = '0.5';
        volume.dispatchEvent(new window.Event('input'));
        assert.equal(player.video.volume, 0.5);
        assert.equal(player.video.muted, false);
    });

    test('buttons step frames and the screen toggles play', async () => {
        const { window, player } = await loadPlayer();
        window.document.querySelector('[data-action="frame-forward"]').click();
        assert.equal(player.frame, 1);
        window.document.querySelector('.player-screen').click();
        assert.equal(player.playing, true);
    });

    test('hovering the scrub bar shows the filmstrip tile and timecode; dragging seeks', async () => {
        const { window, player } = await loadPlayer();
        const scrub = window.document.querySelector('.player-scrub');
        // jsdom has no PointerEvent; a MouseEvent carrying pointer fields stands in
        window.PointerEvent = class extends window.MouseEvent {
            constructor(type, init = {}) {
                super(type, init);
                this.pointerType = init.pointerType || 'mouse';
                this.pointerId = init.pointerId || 1;
            }
        };
        scrub.getBoundingClientRect = () => ({ left: 0, width: 1000 });
        scrub.dispatchEvent(new window.PointerEvent('pointermove', { clientX: 500, pointerType: 'mouse' }));
        const preview = window.document.querySelector('.player-preview');
        assert.equal(preview.hidden, false);
        assert.equal(preview.querySelector('.player-preview-time').textContent, '01:00:05:00');
        assert.match(preview.querySelector('.player-preview-frame').style.backgroundPosition, /^55\.5+\d*% 0/);
        scrub.dispatchEvent(new window.PointerEvent('pointerleave'));
        assert.equal(preview.hidden, true);

        scrub.dispatchEvent(new window.PointerEvent('pointerdown', { clientX: 250, pointerId: 1 }));
        assert.equal(player.frame, 62);
        scrub.dispatchEvent(new window.PointerEvent('pointermove', { clientX: 1200, pointerType: 'touch' }));
        assert.equal(player.frame, 249);
        scrub.dispatchEvent(new window.PointerEvent('pointerup'));
        assert.equal(scrub.getAttribute('aria-valuenow'), '249');
    });

    test('keys stop after destroy', async () => {
        const { window, player } = await loadPlayer();
        player.destroy();
        press(window, 'ArrowRight');
        assert.equal(player.frame, 0);
    });
});

describe('the editor cut page', () => {
    test('loads the cut into the player', async () => {
        const window = await loadPage({
            template: 'cut_review.html',
            context: { cut_id: 7 },
            url: 'http://localhost/cuts/7',
            scripts: ['app.js', 'review_player.js', 'video_notes.js', 'cut_chapters.js', 'shot_thumbnails.js', 'cut_script.js', 'cut_review.js'],
            setup: (w) => {
                w.localStorage.setItem('auth_token', 't');
                w.WebSocket = undefined;
            },
        });
        window.HTMLMediaElement.prototype.load = () => {};
        const requests = [];
        window.apiRequest = async (endpoint, options = {}) => {
            requests.push([options.method || 'GET', endpoint, options.body]);
            if (endpoint === '/api/cuts/7') return { ...CUT, storyboard_id: 3 };
            if (endpoint === '/api/storyboards/3') return { id: 3, role: 'editor' };
            if (endpoint.startsWith('/api/cuts/7/chapters')) {
                return [{ card_id: 5, title: 'Intro', colour: 1, start_frame: 0, end_frame: 249, placed: false }];
            }
            if (endpoint === '/api/storyboards/3/cards/hierarchy') return { scenes: [{ id: 5, title: 'Intro', shots: [] }] };
            return [];
        };
        const player = await window.initCutReview();
        assert.ok(player);
        assert.equal(window.document.querySelector('.cut-chapter-name').textContent, 'Intro');
        assert.equal(window.document.querySelector('.cut-script-scene.is-current .cut-script-heading').textContent, 'Intro');
        // Notes or the script in the side column (issue 434), remembered; C brings the notes back
        const doc = window.document;
        assert.equal(doc.getElementById('cut-script').hidden, true);
        doc.getElementById('cut-tab-script').click();
        assert.equal(doc.getElementById('cut-script').hidden, false);
        assert.equal(doc.getElementById('review-notes').hidden, true);
        assert.equal(doc.getElementById('cut-tab-script').getAttribute('aria-selected'), 'true');
        assert.equal(window.localStorage.getItem('filmcolab.cutSide'), 'script');
        doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'c', bubbles: true }));
        assert.equal(doc.getElementById('review-notes').hidden, false);
        assert.equal(doc.getElementById('cut-tab-notes').getAttribute('aria-selected'), 'true');
        window.document.querySelector('.cut-chapter-place').click();
        await new Promise((resolve) => setTimeout(resolve, 0));
        assert.deepEqual(requests.at(-1), ['PUT', '/api/cuts/7/chapters/5', '{"start_frame":0}']);
        window.document.querySelector('.cut-chapters').innerHTML = '';
        await window.chaptersApi(7).reset(5);
        assert.deepEqual(requests.at(-1), ['DELETE', '/api/cuts/7/chapters/5', undefined]);
        assert.equal(window.document.getElementById('cut-back-link').getAttribute('href'), '/storyboards/3/edit');
        assert.equal(window.document.getElementById('cut-facts').textContent, '25 fps · starts at 01:00:00:00');

        window.apiRequest = async () => ({ ...CUT, status: 'processing', storyboard_id: 3 });
        assert.equal(await window.initCutReview(), null);
    });
});
