const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadPage } = require('./helpers');

class FakeWebSocket {
    static OPEN = 1;
    constructor(url, protocols) {
        this.url = url;
        this.protocols = protocols;
        this.readyState = FakeWebSocket.OPEN;
        this.sent = [];
        FakeWebSocket.last = this;
    }
    send(message) { this.sent.push(JSON.parse(message)); }
    close() {}
}

async function loadTeleprompter({ signedIn = true, stubs = {}, url } = {}) {
    return loadPage({
        url,
        template: 'teleprompter.html',
        context: { storyboard_id: 42, app_version: 'test' },
        scripts: ['app.js', 'teleprompter.js'],
        stubs: {
            requestAnimationFrame: () => 1,
            cancelAnimationFrame: () => {},
            WebSocket: FakeWebSocket,
            ...stubs,
        },
        setup: (window) => {
            if (signedIn) {
                window.localStorage.setItem('auth_token', 'test-token');
            }
        },
    });
}

function parse(window, html) {
    const el = window.document.createElement('div');
    el.innerHTML = html;
    return el;
}

describe('page bootstrap', () => {
    test('reads the storyboard id from the body data attribute', async () => {
        const window = await loadTeleprompter();
        assert.equal(window.eval('storyboardId'), 42);
        assert.equal(window.eval('PREFS_KEY'), 'teleprompter_prefs_42');
    });

    test('stops when the user is not authenticated', async () => {
        await assert.rejects(loadTeleprompter({ signedIn: false }), /Not authenticated/);
    });
});

describe('escapeHtml', () => {
    test('escapes markup and quotes', async () => {
        const window = await loadTeleprompter();
        assert.equal(
            window.escapeHtml(`<b class="x">Tom's & Jerry</b>`),
            '&lt;b class=&quot;x&quot;&gt;Tom&#39;s &amp; Jerry&lt;/b&gt;'
        );
    });

    test('treats null and undefined as empty', async () => {
        const window = await loadTeleprompter();
        assert.equal(window.escapeHtml(null), '');
        assert.equal(window.escapeHtml(undefined), '');
    });
});

describe('extractDialogueHTML', () => {
    let window;
    beforeEach(async () => { window = await loadTeleprompter(); });

    test('returns an empty string for empty input', () => {
        assert.equal(window.extractDialogueHTML(''), '');
        assert.equal(window.extractDialogueHTML(null), '');
    });

    test('renders a character cue with its dialogue joined into one line', () => {
        const el = parse(window, window.extractDialogueHTML('@KEV\nHello there.\nHow are you?'));
        assert.equal(el.querySelector('.character-name').textContent, 'KEV');
        assert.equal(el.querySelector('.dialogue-text').textContent, 'Hello there. How are you?');
        assert.equal(el.querySelector('.parenthetical'), null);
    });

    test('renders a parenthetical between cue and dialogue', () => {
        const el = parse(window, window.extractDialogueHTML('@KEV\n(whispering)\nQuiet now.'));
        assert.equal(el.querySelector('.parenthetical').textContent, '(whispering)');
        assert.equal(el.querySelector('.dialogue-text').textContent, 'Quiet now.');
    });

    test('skips headings, shot markers, transitions, comments and notes', () => {
        const markdown = [
            '### INT. KITCHEN - DAY',
            '! WIDE SHOT',
            '>> CUT TO:',
            '// Duration: 5s',
            '> a note',
            '@KEV',
            'Line one.',
        ].join('\n');
        const el = parse(window, window.extractDialogueHTML(markdown));
        assert.equal(el.querySelectorAll('.dialogue-line').length, 1);
        assert.equal(el.querySelector('.dialogue-text').textContent, 'Line one.');
    });

    test('ignores action lines that have no character', () => {
        assert.equal(window.extractDialogueHTML('Kev walks in.\nHe sits down.'), '');
    });

    test('a shot marker ends the current speech', () => {
        const el = parse(window, window.extractDialogueHTML('@A\nFirst.\n! CLOSE UP\nNot dialogue.\n@B\nSecond.'));
        const texts = [...el.querySelectorAll('.dialogue-text')].map(n => n.textContent);
        assert.deepEqual(texts, ['First.', 'Second.']);
    });

    test('reads plain text when the script has no character cues (#323)', () => {
        window.eval('readsPlainText = true');
        const markdown = '# Hook\nEver wanted a robot arm?\nToday we build one.\n\n- show the arm\n(beat)\n// Duration: 5s\nHi robot makers.';
        const el = parse(window, window.extractDialogueHTML(markdown, 3));
        const texts = [...el.querySelectorAll('.dialogue-text')].map(n => n.textContent);
        assert.deepEqual(texts, ['Ever wanted a robot arm? Today we build one.', 'Hi robot makers.']);
        assert.equal(el.querySelector('.character-name'), null);
        assert.equal(el.querySelector('span').dataset.line, '1');
    });

    test('a script reads as plain text only when no card has a character cue', () => {
        assert.equal(window.scriptReadsPlainText([{ markdown_content: '', shots: [{ markdown_content: 'Words.' }] }]), true);
        assert.equal(window.scriptReadsPlainText([{ shots: [{ markdown_content: 'Words.' }, { markdown_content: '@KEV\nHi' }] }]), false);
    });

    test('escapes dialogue content', () => {
        const html = window.extractDialogueHTML('@<b>\n<script>alert(1)</script>');
        assert.ok(!html.includes('<script>'));
        assert.ok(html.includes('&lt;b&gt;'));
    });
});

describe('applyRemoteControl', () => {
    let window;
    let doc;
    beforeEach(async () => {
        window = await loadTeleprompter();
        doc = window.document;
    });

    test('speed updates state and slider', () => {
        window.applyRemoteControl('speed', 120);
        assert.equal(window.eval('scrollSpeed'), 120);
        // Shown in words a minute; the slider stops at its fastest
        assert.equal(doc.getElementById('speed-value').textContent, `${window.speedWpm(120)} wpm`);
        assert.equal(doc.getElementById('speed-slider').value, '300');
    });

    test('fontSize updates state, slider and CSS variable', () => {
        window.applyRemoteControl('fontSize', 72);
        assert.equal(window.eval('fontSize'), 72);
        assert.equal(doc.getElementById('font-slider').value, '72');
        assert.equal(doc.getElementById('font-value').textContent, '72 px');
        assert.equal(doc.documentElement.style.getPropertyValue('--font-size'), '72');
    });

    test('shot selects a shot by index and "all" resets', () => {
        window.eval(`allShots = [
            { id: 1, title: 'One', sceneTitle: 'S', markdown_content: '' },
            { id: 2, title: 'Two', sceneTitle: 'S', markdown_content: '' }
        ]; populateShotSelector();`);
        window.applyRemoteControl('shot', '1');
        assert.equal(window.eval('selectedShotIndex'), 1);
        assert.equal(doc.getElementById('shot-selector').value, '1');
        window.applyRemoteControl('shot', 'all');
        assert.equal(window.eval('selectedShotIndex'), -1);
        assert.equal(doc.getElementById('shot-selector').value, 'all');
    });

    test('play starts and stops playback', () => {
        window.applyRemoteControl('play', true);
        assert.equal(window.eval('isPlaying'), true);
        assert.ok(doc.getElementById('btn-play').classList.contains('playing'));
        window.applyRemoteControl('play', false);
        assert.equal(window.eval('isPlaying'), false);
        assert.ok(!doc.getElementById('btn-play').classList.contains('playing'));
    });

    test('restart returns to the top without changing play state', () => {
        window.eval('scrollPosition = 500');
        window.applyRemoteControl('restart', true);
        assert.equal(window.eval('scrollPosition'), 0);
        assert.equal(window.eval('isPlaying'), false);
    });

    test('another device\'s mirror does not mirror this one', () => {
        const content = doc.getElementById('teleprompter-content');
        window.applyRemoteControl('mirror', true);
        assert.ok(!content.classList.contains('mirrored'));
    });

    test('display_mirror is ignored by a controller', () => {
        window.applyRemoteControl('display_mirror', true);
        assert.equal(window.eval('isMirrored'), false);
    });

    test('remote updates are not broadcast back', () => {
        window.connectWebSocket();
        const socket = FakeWebSocket.last;
        window.handleWebSocketMessage({ type: 'teleprompter_control', control: 'speed', value: 80 });
        assert.equal(window.eval('scrollSpeed'), 80);
        assert.equal(socket.sent.length, 0);
        window.updateSpeed(90);
        assert.deepEqual(socket.sent, [{ type: 'control', control: 'speed', value: 90 }]);
    });
});

describe('connection', () => {
    let window;
    beforeEach(async () => { window = await loadTeleprompter(); });

    test('connects to the storyboard teleprompter room with the auth token', () => {
        window.connectWebSocket();
        // The token travels as a subprotocol, never in the URL (#94)
        assert.equal(FakeWebSocket.last.url, 'ws://localhost/ws/teleprompter/42');
        assert.deepEqual([...FakeWebSocket.last.protocols], ['bearer', 'test-token']);
    });

    for (const [code, reason] of [[4001, 'Not signed in'], [4003, 'Access denied'], [4004, 'Project not found']]) {
        test(`stops reconnecting and shows "${reason}" after close code ${code}`, () => {
            window.connectWebSocket();
            FakeWebSocket.last.onclose({ code, reason: '' });
            const indicator = window.document.getElementById('connection-indicator');
            assert.ok(indicator.classList.contains('refused'));
            assert.equal(window.document.getElementById('connection-count').textContent, reason);
            assert.equal(window.eval('wsReconnectTimeout'), null);
        });
    }

    test('reconnects after an ordinary disconnect', () => {
        window.connectWebSocket();
        FakeWebSocket.last.onclose({ code: 1006, reason: '' });
        assert.notEqual(window.eval('wsReconnectTimeout'), null);
        window.clearTimeout(window.eval('wsReconnectTimeout'));
    });
});

describe('shared virtual layout', () => {
    let window;
    let container;
    let content;
    beforeEach(async () => {
        window = await loadTeleprompter();
        container = window.document.getElementById('teleprompter-container');
        content = window.document.getElementById('teleprompter-content');
    });

    function setViewport(width, height) {
        Object.defineProperty(container, 'clientWidth', { value: width, configurable: true });
        Object.defineProperty(container, 'clientHeight', { value: height, configurable: true });
    }

    function setScriptHeight(height) {
        Object.defineProperty(content, 'offsetHeight', { value: height, configurable: true });
    }

    test('the virtual column matches the CSS column width', () => {
        const css = fs.readFileSync(path.join(__dirname, '..', '..', 'app/static/css/teleprompter.css'), 'utf8');
        const rule = css.match(/\.teleprompter-content \{([^}]*)\}/)[1];
        const width = Number(rule.match(/\bwidth:\s*(\d+)px/)[1]);
        assert.equal(window.eval('VIRTUAL_WIDTH'), width);
    });

    test('narrow screens shrink the column to fit their width', () => {
        assert.equal(
            window.stageTransform(450, 1000, 0, false),
            'translateY(400px) scale(0.5, 0.5) translateY(0px)'
        );
    });

    test('wide screens show the column at its natural size', () => {
        assert.equal(
            window.stageTransform(1440, 900, 0, false),
            'translateY(360px) scale(1, 1) translateY(0px)'
        );
    });

    test('the same position puts the same line under the reading guide on any screen', () => {
        // Screen y of virtual y=1000 when position=1000 must equal the guide line
        for (const [width, height] of [[1440, 900], [390, 844], [844, 390]]) {
            const scale = Math.min(1, width / 900);
            const transform = window.stageTransform(width, height, 1000, false);
            const [guideY, , , shift] = transform.match(/-?[\d.]+/g).map(Number);
            assert.equal(guideY + scale * (1000 + shift), height * 0.4);
        }
    });

    test('mirroring flips horizontally without losing the scale', () => {
        assert.equal(
            window.stageTransform(450, 1000, 120, true),
            'translateY(400px) scale(-0.5, 0.5) translateY(-120px)'
        );
    });

    test('toggling mirror re-applies the composed transform', () => {
        setViewport(450, 1000);
        window.toggleMirror();
        assert.equal(content.style.transform, 'translateY(400px) scale(-0.5, 0.5) translateY(0px)');
        assert.ok(content.classList.contains('mirrored'));
    });

    test('scroll position is clamped to the script and applied to the column', () => {
        setViewport(450, 1000);
        setScriptHeight(2000);
        window.setScrollPosition(500);
        assert.equal(window.eval('scrollPosition'), 500);
        assert.equal(content.style.transform, 'translateY(400px) scale(0.5, 0.5) translateY(-500px)');
        window.setScrollPosition(-50);
        assert.equal(window.eval('scrollPosition'), 0);
        window.setScrollPosition(5000);
        assert.equal(window.eval('scrollPosition'), 2000);
    });

    test('changing font size keeps the virtual position', () => {
        setScriptHeight(2000);
        window.setScrollPosition(700);
        window.applyRemoteControl('fontSize', 64);
        assert.equal(window.eval('scrollPosition'), 700);
    });
});

describe('rewind and position sync', () => {
    let window;
    let doc;
    let socket;
    beforeEach(async () => {
        window = await loadTeleprompter();
        doc = window.document;
        const container = doc.getElementById('teleprompter-container');
        const content = doc.getElementById('teleprompter-content');
        Object.defineProperty(container, 'clientWidth', { value: 450, configurable: true }); // scale 0.5
        Object.defineProperty(container, 'clientHeight', { value: 800, configurable: true });
        Object.defineProperty(content, 'offsetHeight', { value: 5000, configurable: true });
        window.setupManualScrolling();
        window.setupKeyboardShortcuts();
        window.connectWebSocket();
        socket = FakeWebSocket.last;
        window.setScrollPosition(1000);
    });

    const positions = () => socket.sent.filter(m => m.control === 'position').map(m => m.value);

    function wheel(deltaY, target = doc.getElementById('teleprompter-container'), deltaMode = 0) {
        const event = new window.WheelEvent('wheel', { deltaY, deltaMode, bubbles: true, cancelable: true });
        target.dispatchEvent(event);
        return event;
    }

    function touch(type, clientY, target = doc.getElementById('teleprompter-container')) {
        const event = new window.Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(event, 'touches', { value: [{ clientY }] });
        target.dispatchEvent(event);
        return event;
    }

    function key(keyName, shiftKey = false) {
        doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: keyName, shiftKey, bubbles: true }));
    }

    test('wheel up rewinds in virtual px and broadcasts the position', () => {
        const event = wheel(-100);
        assert.ok(event.defaultPrevented);
        assert.equal(window.eval('scrollPosition'), 800); // 100 screen px at scale 0.5
        assert.deepEqual(positions(), [800]);
    });

    test('wheel down advances, and line-mode wheels are converted', () => {
        wheel(100);
        assert.equal(window.eval('scrollPosition'), 1200);
        wheel(1, undefined, 1); // one line = fontSize * 1.6 = 76.8 virtual px
        assert.equal(window.eval('scrollPosition'), 1200 + 48 * 1.6 / 0.5);
    });

    test('scrolling cannot pass the top or the end', () => {
        wheel(-100000);
        assert.equal(window.eval('scrollPosition'), 0);
        wheel(100000);
        assert.equal(window.eval('scrollPosition'), 5000);
    });

    test('wheel over the control bar is left alone', () => {
        const event = wheel(-100, doc.getElementById('speed-slider'));
        assert.ok(!event.defaultPrevented);
        assert.equal(window.eval('scrollPosition'), 1000);
    });

    test('rewinding while playing pauses on every device', () => {
        window.togglePlay();
        socket.sent.length = 0;
        wheel(-100);
        assert.equal(window.eval('isPlaying'), false);
        assert.deepEqual(socket.sent, [
            { type: 'control', control: 'play', value: false },
            { type: 'control', control: 'position', value: 800 },
        ]);
    });

    test('advancing while playing keeps playing', () => {
        window.togglePlay();
        wheel(100);
        assert.equal(window.eval('isPlaying'), true);
    });

    test('Page Up/Down jump half a screen, Shift+arrows one line', () => {
        key('PageUp');
        assert.equal(window.eval('scrollPosition'), 1000 - 800);   // 400 screen px / 0.5
        key('PageDown');
        assert.equal(window.eval('scrollPosition'), 1000);
        key('ArrowUp', true);
        assert.equal(window.eval('scrollPosition'), 1000 - 48 * 1.6);
        assert.equal(window.eval('scrollSpeed'), 50, 'Shift+Up must not change speed');
    });

    test('touch drag down rewinds and is synced', () => {
        touch('touchstart', 300);
        const move = touch('touchmove', 340);
        assert.ok(move.defaultPrevented);
        assert.equal(window.eval('scrollPosition'), 1000 - 80);
        assert.deepEqual(positions(), [920]);
    });

    test('touches that start on the controls do not scroll', () => {
        touch('touchstart', 300, doc.getElementById('font-slider'));
        touch('touchmove', 340, doc.getElementById('font-slider'));
        assert.equal(window.eval('scrollPosition'), 1000);
    });

    test('a received position moves this device without echoing it back', () => {
        window.handleWebSocketMessage({ type: 'teleprompter_control', control: 'position', value: 2500 });
        assert.equal(window.eval('scrollPosition'), 2500);
        assert.deepEqual(socket.sent, []);
    });

    test('play after a rewind continues from the rewound position', () => {
        window.setScrollPosition(5000);
        wheel(-200);
        window.togglePlay();
        window.scrollStep(1000);
        window.scrollStep(2000); // one second at 50 px/s
        assert.equal(window.eval('scrollPosition'), 4600 + 50);
        assert.equal(window.eval('isPlaying'), true);
    });

    test('the driver broadcasts its position at most every 250 ms while playing', () => {
        window.togglePlay();
        socket.sent.length = 0;
        for (let t = 1000; t <= 2000; t += 50) {
            window.scrollStep(t);
        }
        assert.equal(positions().length, 5); // t = 1000, 1250, 1500, 1750, 2000
    });

    test('a follower scrolls locally but does not broadcast, and stops quietly at the end', () => {
        window.handleWebSocketMessage({ type: 'teleprompter_control', control: 'play', value: true });
        assert.equal(window.eval('isDriver'), false);
        window.handleWebSocketMessage({ type: 'teleprompter_control', control: 'position', value: 4990 });
        window.scrollStep(1000);
        window.scrollStep(1100);
        assert.equal(window.eval('scrollPosition'), 4995);
        window.scrollStep(1500);
        assert.equal(window.eval('isPlaying'), false);
        assert.deepEqual(socket.sent, []);
    });

    test('the driver reading to the end completes the read-through step once', async () => {
        const posted = [];
        window.apiRequest = async (endpoint, options = {}) => { posted.push([options.method, endpoint]); };
        window.setScrollPosition(4990);
        window.togglePlay();
        window.scrollStep(1000);
        window.scrollStep(2000);
        assert.equal(window.eval('isPlaying'), false);
        window.reportReadThrough();
        assert.deepEqual(JSON.stringify(posted), JSON.stringify([['POST', '/api/storyboards/42/steps/read-through']]));
    });

    test('a position sent by the old driver just after a local jump is ignored', () => {
        window.handleWebSocketMessage({ type: 'teleprompter_control', control: 'play', value: true });
        wheel(-100);
        window.handleWebSocketMessage({ type: 'teleprompter_control', control: 'position', value: 3000 });
        assert.equal(window.eval('scrollPosition'), 800);
        assert.equal(window.eval('isDriver'), true);
    });

    test("the driver's own periodic broadcasts do not block another device's jump", () => {
        window.togglePlay();
        window.eval('lastLocalActionAt = -Infinity'); // the Play press was long ago
        window.scrollStep(1000);
        window.scrollStep(1300);
        window.handleWebSocketMessage({ type: 'teleprompter_control', control: 'position', value: 3000 });
        assert.equal(window.eval('scrollPosition'), 3000);
        assert.equal(window.eval('isDriver'), false);
    });

    test('touching a control makes this device the driver again', () => {
        window.handleWebSocketMessage({ type: 'teleprompter_control', control: 'speed', value: 60 });
        assert.equal(window.eval('isDriver'), false);
        wheel(-10);
        assert.equal(window.eval('isDriver'), true);
    });
});

describe('joining a room', () => {
    let window;
    let socket;
    beforeEach(async () => {
        window = await loadTeleprompter();
        const content = window.document.getElementById('teleprompter-content');
        Object.defineProperty(content, 'offsetHeight', { value: 5000, configurable: true });
        window.eval(`allShots = [1, 2, 3, 4].map(n => ({ id: n, title: 'Shot ' + n, sceneTitle: 'S', markdown_content: '' }));
            populateShotSelector();`);
        window.apiRequest = async () => ({ scenes: [] });
        window.connectWebSocket();
        socket = FakeWebSocket.last;
    });

    test('a late joiner takes the room state: shot, font, speed, position and playback', async () => {
        await window.applyTeleprompterState({ shot: '2', fontSize: 72, speed: 90, mirror: true, position: 1200, play: true });
        assert.equal(window.eval('selectedShotIndex'), 2);
        assert.equal(window.eval('fontSize'), 72);
        assert.equal(window.eval('scrollSpeed'), 90);
        assert.equal(window.eval('isMirrored'), false, 'mirroring stays per device');
        assert.equal(window.eval('scrollPosition'), 1200, 'position survives the shot re-render');
        assert.equal(window.eval('isPlaying'), true);
        assert.equal(window.eval('isDriver'), false);
        assert.deepEqual(socket.sent, [], 'nothing is echoed back');
    });

    test('the room state replaces this device\'s saved preferences', async () => {
        window.localStorage.setItem('teleprompter_prefs_42', JSON.stringify({ scrollSpeed: 30, fontSize: 40, selectedShotIndex: 0 }));
        await window.applyTeleprompterState({ speed: 90, fontSize: 72, shot: 'all' });
        const saved = JSON.parse(window.localStorage.getItem('teleprompter_prefs_42'));
        assert.deepEqual(saved, { scrollSpeed: 90, fontSize: 72, selectedShotIndex: -1, mirror: false, face: 'serif' });
    });

    test('the first device seeds an empty room with its own preferences', async () => {
        window.eval('scrollSpeed = 70; fontSize = 64; selectedShotIndex = 1;');
        await window.applyTeleprompterState({});
        assert.deepEqual(socket.sent.map(m => [m.control, m.value]), [
            ['names', true], ['directions', false], ['speed', 70], ['fontSize', 64], ['shot', 1],
        ]);
        assert.equal(window.eval('isDriver'), true);
    });

    test('the snapshot message is handled', async () => {
        window.handleWebSocketMessage({ type: 'teleprompter_state', state: { speed: 110 } });
        await new Promise((resolve) => setImmediate(resolve));
        assert.equal(window.eval('scrollSpeed'), 110);
    });
});

describe('per-device mirroring', () => {
    const content = (w) => w.document.getElementById('teleprompter-content');

    // The page bootstrap does not run under loadPage, so start mirroring by hand
    async function open(url) {
        const window = await loadTeleprompter({ url });
        window.loadUserPreferences();
        window.setupMirror();
        return window;
    }

    test('a scanned phone opens mirrored with no taps', async () => {
        const window = await open('http://localhost/storyboards/42/teleprompter?mode=display&mirror=1');
        assert.ok(content(window).classList.contains('mirrored'));
        assert.ok(window.document.getElementById('btn-display-mirror').classList.contains('active'));
    });

    test('display mode is mirrored by default, the controller is not', async () => {
        const display = await open('http://localhost/storyboards/42/teleprompter?mode=display');
        const controller = await open('http://localhost/storyboards/42/teleprompter');
        assert.ok(content(display).classList.contains('mirrored'));
        assert.ok(!content(controller).classList.contains('mirrored'));
    });

    test('?mirror=0 and a saved choice override the default', async () => {
        const { initialMirror } = await loadTeleprompter();
        assert.equal(initialMirror('?mode=display&mirror=0', true, null), false);
        assert.equal(initialMirror('?mode=display', true, false), false);
        assert.equal(initialMirror('?mirror=1', false, false), true);
        assert.equal(initialMirror('', false, true), true);
    });

    test('mirroring this screen is saved and not sent to other devices', async () => {
        const window = await loadTeleprompter();
        window.connectWebSocket();
        const socket = FakeWebSocket.last;
        window.toggleMirror();
        assert.ok(content(window).classList.contains('mirrored'));
        assert.deepEqual(socket.sent.filter(m => m.control === 'mirror'), []);
        assert.equal(JSON.parse(window.localStorage.getItem('teleprompter_prefs_42')).mirror, true);
    });

    test('the controller flips paired displays with display_mirror', async () => {
        const window = await loadTeleprompter();
        window.connectWebSocket();
        const socket = FakeWebSocket.last;
        window.toggleDisplaysMirror();
        assert.deepEqual(socket.sent.map(m => [m.control, m.value]), [['display_mirror', false]]);
        assert.ok(!content(window).classList.contains('mirrored'), 'the controller itself is unchanged');
        assert.ok(!window.document.getElementById('btn-mirror-displays').classList.contains('active'));
    });

    test('a display follows display_mirror', async () => {
        const window = await open('http://localhost/storyboards/42/teleprompter?mode=display&mirror=1');
        window.applyRemoteControl('display_mirror', false);
        assert.ok(!content(window).classList.contains('mirrored'));
        window.applyRemoteControl('display_mirror', true);
        assert.ok(content(window).classList.contains('mirrored'));
    });
});

describe('exit button', () => {
    const css = fs.readFileSync(path.join(__dirname, '../../app/static/css/teleprompter.css'), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '');

    // Declarations of every rule whose selector list includes `selector` exactly
    function rulesFor(selector) {
        return [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
            .filter(([, selectors]) => selectors.split(',').map(x => x.trim()).includes(selector))
            .map(([, , body]) => body);
    }

    test('Exit is the last item of the controls bar', async () => {
        const window = await loadTeleprompter();
        const exit = window.document.querySelector('.btn-exit');
        assert.equal(exit.parentElement.id, 'controls-panel');
        assert.equal(window.document.getElementById('controls-panel').lastElementChild, exit);
    });

    test('Exit is laid out with the bar, not fixed over it', () => {
        for (const body of rulesFor('.btn-exit')) {
            assert.doesNotMatch(body, /position\s*:\s*fixed/);
        }
        assert.match(rulesFor('.controls-panel').join(''), /flex-wrap\s*:\s*wrap/);
    });

    test('only the display overlay is fixed to the top-right corner', () => {
        const topRight = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
            .filter(([, , body]) => /position\s*:\s*fixed/.test(body) && /\btop\s*:/.test(body) && /\bright\s*:\s*1rem/.test(body))
            .map(([, selectors]) => selectors.trim());
        assert.deepEqual(topRight, ['.display-overlay']);
    });
});

describe('display mode', () => {
    async function loadDisplay(stubs = {}) {
        const window = await loadTeleprompter({
            url: 'http://localhost/storyboards/42/teleprompter?mode=display',
            stubs,
        });
        window.setupDisplayMode();
        window.setupKeyboardShortcuts();
        window.connectWebSocket();
        return window;
    }

    test('?mode=display hides the controls and shows only the script', async () => {
        const window = await loadDisplay();
        assert.equal(window.eval('isDisplayMode'), true);
        assert.ok(window.document.body.classList.contains('display-mode'));
        assert.ok(!window.document.body.classList.contains('show-cursor'));
    });

    test('the controller page is not in display mode', async () => {
        const window = await loadTeleprompter();
        assert.equal(window.eval('isDisplayMode'), false);
    });

    test('a tap reveals the Exit overlay', async () => {
        const window = await loadDisplay();
        window.document.body.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
        assert.ok(window.document.body.classList.contains('overlay-revealed'));
        window.clearTimeout(window.eval('displayOverlayTimeout'));
    });

    test('keyboard shortcuts other than Esc are ignored', async () => {
        const window = await loadDisplay();
        window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: ' ', bubbles: true }));
        window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
        assert.equal(window.eval('isPlaying'), false);
        assert.equal(window.eval('scrollSpeed'), 50);
    });

    test('a display never broadcasts its clock', async () => {
        const window = await loadDisplay();
        const content = window.document.getElementById('teleprompter-content');
        Object.defineProperty(content, 'offsetHeight', { value: 5000, configurable: true });
        window.handleWebSocketMessage({ type: 'teleprompter_control', control: 'play', value: true });
        window.eval('isDriver = true');
        window.scrollStep(1000);
        window.scrollStep(1500);
        assert.deepEqual(FakeWebSocket.last.sent, []);
    });

    test('playing keeps the screen awake and pausing lets it sleep', async () => {
        const requests = [];
        let released = 0;
        const window = await loadDisplay();
        Object.defineProperty(window.navigator, 'wakeLock', {
            value: { request: async (type) => { requests.push(type); return { release: async () => { released++; } }; } },
        });
        window.setPlaying(true);
        await new Promise((resolve) => setImmediate(resolve));
        assert.deepEqual(requests, ['screen']);
        window.setPlaying(false);
        assert.equal(released, 1);
    });

    test('without the Wake Lock API playback still works', async () => {
        const window = await loadDisplay();
        window.setPlaying(true);
        assert.equal(window.eval('isPlaying'), true);
    });

    test('the controller never takes a wake lock', async () => {
        const window = await loadTeleprompter();
        const requests = [];
        Object.defineProperty(window.navigator, 'wakeLock', { value: { request: async (t) => { requests.push(t); } } });
        window.setPlaying(true);
        await new Promise((resolve) => setImmediate(resolve));
        assert.deepEqual(requests, []);
    });
});

describe('phone pairing', () => {
    const PAIR_URL = 'http://localhost/storyboards/42/teleprompter?mode=display&pair=abc123';

    function pairResponse(ok, body) {
        return async (url, options) => {
            pairResponse.calls.push({ url, body: JSON.parse(options.body) });
            return { ok, status: ok ? 200 : 400, json: async () => body };
        };
    }
    beforeEach(() => { pairResponse.calls = []; });

    test('a logged-out phone with a pairing code is not sent to the login page', async () => {
        const window = await loadTeleprompter({ signedIn: false, url: PAIR_URL });
        assert.equal(window.eval('pairingCode'), 'abc123');
    });

    test('the code is swapped for a display token that the page then uses', async () => {
        const window = await loadTeleprompter({
            signedIn: false,
            url: PAIR_URL,
            stubs: { fetch: pairResponse(true, { access_token: 'display-token', expires_in: 3600 }) },
        });
        assert.equal(await window.completePairing('abc123'), true);
        assert.deepEqual(pairResponse.calls.map(c => [c.url, c.body.code]), [['/api/teleprompter/pair', 'abc123']]);
        assert.equal(window.teleprompterToken(), 'display-token');
        assert.equal(window.location.search, '?mode=display', 'the used code is dropped from the URL');
        const saved = JSON.parse(window.localStorage.getItem('teleprompter_display_token_42'));
        assert.equal(saved.token, 'display-token');

        window.connectWebSocket();
        assert.equal(FakeWebSocket.last.url, 'ws://localhost/ws/teleprompter/42');
        assert.deepEqual([...FakeWebSocket.last.protocols], ['bearer', 'display-token']);

        const requests = [];
        window.apiRequest = async (endpoint, options) => { requests.push(options.headers.Authorization); return { scenes: [] }; };
        await window.loadDialogue();
        assert.deepEqual(requests, ['Bearer display-token']);
    });

    test('a used or expired code says so instead of loading', async () => {
        const window = await loadTeleprompter({
            signedIn: false,
            url: PAIR_URL,
            stubs: { fetch: pairResponse(false, { detail: 'expired' }) },
        });
        assert.equal(await window.completePairing('abc123'), false);
        assert.match(window.document.getElementById('teleprompter-content').textContent, /expired or was already used/);
    });

    test('a saved display token lets the phone reload without the code', async () => {
        const reloaded = await loadPage({
            template: 'teleprompter.html',
            context: { storyboard_id: 42, app_version: 'test' },
            url: 'http://localhost/storyboards/42/teleprompter?mode=display',
            scripts: ['app.js', 'teleprompter.js'],
            stubs: { requestAnimationFrame: () => 1, cancelAnimationFrame: () => {}, WebSocket: FakeWebSocket },
            setup: (w) => w.localStorage.setItem('teleprompter_display_token_42',
                JSON.stringify({ token: 'saved-token', expiresAt: Date.now() + 60000 })),
        });
        assert.equal(reloaded.teleprompterToken(), 'saved-token');
    });

    test('an expired saved display token is discarded', async () => {
        await assert.rejects(loadPage({
            template: 'teleprompter.html',
            context: { storyboard_id: 42, app_version: 'test' },
            url: 'http://localhost/storyboards/42/teleprompter?mode=display',
            scripts: ['app.js', 'teleprompter.js'],
            setup: (w) => w.localStorage.setItem('teleprompter_display_token_42',
                JSON.stringify({ token: 'old-token', expiresAt: Date.now() - 1 })),
        }), /Not authenticated/);
    });

    test('Pair phone shows the server-drawn QR code and the absolute link', async () => {
        const window = await loadTeleprompter();
        const expires = new Date(Date.now() + 10 * 60000).toISOString();
        const fullUrl = 'https://markdownfilm.com/storyboards/42/teleprompter?mode=display&pair=abc';
        window.apiRequest = async (endpoint, options) => {
            assert.equal(endpoint, '/api/storyboards/42/teleprompter/pairing');
            assert.equal(options.method, 'POST');
            return {
                code: 'abc',
                url: '/storyboards/42/teleprompter?mode=display&pair=abc',
                absolute_url: fullUrl,
                qr_svg: '<svg id="qr-svg"></svg>',
                expires_at: expires,
            };
        };
        await window.showPairingCode();
        const doc = window.document;
        assert.ok(doc.getElementById('pair-modal').classList.contains('visible'));
        assert.ok(doc.getElementById('qr-svg'));
        assert.equal(doc.getElementById('pair-link').href, fullUrl);
        assert.equal(doc.getElementById('pair-link').textContent, fullUrl);
        assert.match(doc.getElementById('pair-expiry').textContent, /10 minutes/);
        window.hidePairingCode();
        assert.ok(!doc.getElementById('pair-modal').classList.contains('visible'));
    });

    test('a server error is shown in the dialog word for word', async () => {
        const window = await loadTeleprompter();
        window.apiRequest = async () => { throw new Error('teleprompter_pairings table may be missing'); };
        await window.showPairingCode();
        assert.equal(window.document.getElementById('pair-qr').innerHTML, '');
        assert.equal(window.document.getElementById('pair-link').textContent,
            'Could not create a pairing code: teleprompter_pairings table may be missing');
    });

    test('the page loads no QR library from a CDN', () => {
        const html = fs.readFileSync(path.join(__dirname, '../../app/templates/teleprompter.html'), 'utf8');
        assert.doesNotMatch(html, /qrcode/);
    });
});

describe('teleprompter cue', () => {
    let window;
    let doc;
    beforeEach(async () => {
        window = await loadTeleprompter();
        doc = window.document;
    });

    // Lay out tagged lines at fixed screen positions, the container's top at y=0
    function layOut(bottoms) {
        const content = doc.getElementById('teleprompter-content');
        content.innerHTML = bottoms.map((bottom, i) =>
            `<div data-card-id="${10 + i}" data-line="${i}"></div>`).join('');
        [...content.children].forEach((el, i) => {
            el.getBoundingClientRect = () => ({ top: bottoms[i] - 20, bottom: bottoms[i] });
        });
        const container = doc.getElementById('teleprompter-container');
        container.getBoundingClientRect = () => ({ top: 0, bottom: 600 });
        Object.defineProperty(container, 'clientHeight', { value: 600, configurable: true });
    }

    test('dialogue remembers the card and markdown line it came from', () => {
        const el = parse(window, window.extractDialogueHTML('@KEV\n\nHello there.\nHow are you?', 7));
        assert.equal(el.querySelector('.character-name').dataset.line, '0');
        const spans = [...el.querySelectorAll('.dialogue-text [data-line]')];
        assert.deepEqual(spans.map(s => [s.dataset.cardId, s.dataset.line]), [['7', '2'], ['7', '3']]);
        assert.equal(el.querySelector('.dialogue-text').textContent, 'Hello there. How are you?');
    });

    test('dialogue without a card is not tagged', () => {
        const el = parse(window, window.extractDialogueHTML('@KEV\nHello.'));
        assert.equal(el.querySelector('[data-line]'), null);
    });

    test('the line being read is the last one to reach the reading guide', () => {
        // The guide is 240 px down (40% of 600); lines start 20 px above their bottoms
        layOut([100, 200, 270, 330]);
        assert.deepEqual({ ...window.cueAtReadingGuide() }, { cardId: 11, line: 1 });
        layOut([100, 200, 260, 330]);
        assert.deepEqual({ ...window.cueAtReadingGuide() }, { cardId: 12, line: 2 }, 'a line exactly on the guide counts');
        layOut([300, 400]);
        assert.deepEqual({ ...window.cueAtReadingGuide() }, { cardId: 10, line: 0 }, 'before any line reaches it');
    });

    test('the driver sends the cue once each time it changes', () => {
        const socket = new FakeWebSocket('x');
        window.ws = socket;
        window.eval('ws = window.ws');
        layOut([-10, 30]);
        window.reportCue();
        window.reportCue();
        layOut([-10, -5, 30]);
        window.reportCue();
        const cues = socket.sent.filter(m => m.type === 'cue');
        assert.deepEqual(cues, [
            { type: 'cue', card_id: 11, line: 1 },
            { type: 'cue', card_id: 12, line: 2 },
        ]);
    });

    test('a device that is following does not send the cue', () => {
        const socket = new FakeWebSocket('x');
        window.ws = socket;
        window.eval('ws = window.ws; isDriver = false');
        layOut([30]);
        window.reportCue();
        assert.equal(socket.sent.filter(m => m.type === 'cue').length, 0);
    });
});

describe('seeking from the storyboard page', () => {
    let window;
    let doc;
    beforeEach(async () => {
        window = await loadTeleprompter();
        doc = window.document;
        const content = doc.getElementById('teleprompter-content');
        content.innerHTML = [
            '<div data-card-id="1" data-line="-1">Scene</div>',
            '<div data-card-id="3" data-line="0">KEV</div>',
            '<span data-card-id="3" data-line="2">Hello</span>',
            '<span data-card-id="3" data-line="4">Again</span>',
        ].join('');
        window.eval('renderedCardOrder = [1, 2, 3]');
    });

    const lineOf = (el) => el && [el.dataset.cardId, el.dataset.line];

    test('finds the rendered line at or before the requested one', () => {
        assert.deepEqual(lineOf(window.elementForCue(3, 3)), ['3', '2']);
        assert.deepEqual(lineOf(window.elementForCue(3, 4)), ['3', '4']);
        assert.deepEqual(lineOf(window.elementForCue(1, -1)), ['1', '-1']);
    });

    test('a line before any rendered one is the card\'s first', () => {
        assert.deepEqual(lineOf(window.elementForCue(3, -1)), ['3', '0']);
    });

    test('a card with no dialogue falls through to the next card', () => {
        assert.deepEqual(lineOf(window.elementForCue(2, 5)), ['3', '0']);
    });

    test('a card not on screen is ignored', () => {
        assert.equal(window.elementForCue(99, 0), null);
    });

    test('seeking puts the line on the reading guide without reporting back', async () => {
        const socket = new FakeWebSocket('x');
        window.ws = socket;
        window.eval('ws = window.ws; scrollPosition = 100');
        const container = doc.getElementById('teleprompter-container');
        Object.defineProperty(container, 'clientWidth', { value: 900, configurable: true });
        Object.defineProperty(container, 'clientHeight', { value: 600, configurable: true });
        container.getBoundingClientRect = () => ({ top: 0, bottom: 600 });
        const target = doc.querySelector('[data-line="4"]');
        target.getBoundingClientRect = () => ({ top: 250, bottom: 290 });
        window.eval('maxScrollPosition = () => 10000');
        await window.seekToCue(3, 4);
        // The guide is 240 px down (40% of 600), so the line moves up 10 px
        assert.equal(window.eval('scrollPosition'), 110);
        assert.equal(socket.sent.filter(m => m.type === 'cue').length, 0);
    });

    test('a laptop and a phone sent to the same line end up at the same position', () => {
        const container = doc.getElementById('teleprompter-container');
        container.getBoundingClientRect = () => ({ top: 0 });
        const target = doc.querySelector('[data-line="4"]');
        const positionOn = (width, height) => {
            Object.defineProperty(container, 'clientWidth', { value: width, configurable: true });
            Object.defineProperty(container, 'clientHeight', { value: height, configurable: true });
            // The line is 500 virtual px down the column; the script is at 100
            const scale = Math.min(1, width / 900);
            target.getBoundingClientRect = () => ({ top: height * 0.4 + (500 - 100) * scale });
            window.eval('scrollPosition = 100');
            return window.positionAtReadingGuide(target);
        };
        assert.equal(positionOn(900, 600), 500);
        assert.equal(positionOn(450, 800), 500);
    });
});

describe('seeking to a line that is not on screen', () => {
    let window;
    let hierarchyLoads;
    const scenes = [
        { id: 1, title: 'KITCHEN', shots: [
            { id: 2, title: 'WIDE', markdown_content: '@KEV\nOne.' },
            { id: 3, title: 'CLOSE', markdown_content: '@KEV\nTwo.' },
        ] },
        { id: 4, title: 'GARDEN', shots: [
            { id: 5, title: 'WIDE', markdown_content: '@SAM\nThree.' },
        ] },
    ];
    beforeEach(async () => {
        window = await loadTeleprompter();
        hierarchyLoads = 0;
        window.apiRequest = async () => { hierarchyLoads++; return { scenes }; };
        await window.loadDialogue();
        hierarchyLoads = 0;
    });

    const shownCards = () => [...window.document.querySelectorAll('#teleprompter-content [data-card-id]')]
        .map(el => Number(el.dataset.cardId));

    test('a device showing one shot switches to the cued shot', async () => {
        await window.showShotLocally(0);
        assert.deepEqual([...new Set(shownCards())], [2]);
        await window.seekToCue(5, 1);
        assert.equal(window.eval('selectedShotIndex'), 2);
        assert.deepEqual([...new Set(shownCards())], [5]);
        assert.equal(window.document.getElementById('shot-selector').value, '2');
    });

    test('a scene heading switches to the scene\'s first shot', async () => {
        await window.showShotLocally(0);
        await window.seekToCue(4, -1);
        assert.equal(window.eval('selectedShotIndex'), 2);
    });

    test('switching shots is not broadcast to the other devices', async () => {
        const socket = new FakeWebSocket('x');
        window.ws = socket;
        window.eval('ws = window.ws');
        await window.showShotLocally(0);
        await window.seekToCue(5, 1);
        assert.equal(socket.sent.filter(m => m.type === 'control').length, 0);
    });

    test('a card added since the script loaded reloads it', async () => {
        scenes[1].shots.push({ id: 6, title: 'CLOSE', markdown_content: '@SAM\nFour.' });
        await window.seekToCue(6, 1);
        assert.equal(hierarchyLoads, 1);
        assert.ok(shownCards().includes(6));
        scenes[1].shots.pop();
    });

    test('a card already on screen does not reload the script', async () => {
        await window.seekToCue(3, 1);
        assert.equal(hierarchyLoads, 0);
    });

    test('the shot it switched to is shared with the room for devices that join later', async () => {
        const socket = new FakeWebSocket('x');
        window.ws = socket;
        window.eval('ws = window.ws');
        await window.showShotLocally(0);
        await window.seekToCue(5, 1);
        const places = socket.sent.filter(m => m.type === 'place');
        assert.equal(places.length, 1);
        assert.equal(places[0].shot, 2);
        assert.ok('position' in places[0]);
        assert.deepEqual({ ...places[0].cue }, { card_id: 5, line: 1 });
    });

    test('a device joining after a seek seeks to the same line', async () => {
        await window.showShotLocally(0);
        await window.applyTeleprompterState({ shot: 0, position: 0, seek: { card_id: 5, line: 1 } });
        assert.equal(window.eval('selectedShotIndex'), 2);
        assert.deepEqual([...new Set(shownCards())], [5]);
    });

    test('a device opened after a line was picked with no teleprompter open starts there', async () => {
        const socket = new FakeWebSocket('x');
        window.ws = socket;
        window.eval('ws = window.ws');
        await window.showShotLocally(0);
        socket.sent.length = 0;
        await window.applyTeleprompterState({}, { card_id: 5, line: 1 });
        assert.equal(window.eval('selectedShotIndex'), 2);
        assert.deepEqual(socket.sent.filter(m => m.type === 'control').map(m => m.control),
            ['names', 'directions', 'speed', 'fontSize', 'shot']);
        assert.deepEqual(socket.sent.filter(m => m.type === 'place').map(m => m.shot), [2]);
        assert.equal(socket.sent.filter(m => m.type === 'cue').length, 0,
            'the storyboard page already shows that line');
    });
});

describe('reloading the script after an edit', () => {
    let window;
    let scenes;
    beforeEach(async () => {
        window = await loadTeleprompter();
        scenes = [
            { id: 1, title: 'KITCHEN', shots: [
                { id: 2, title: 'WIDE', markdown_content: '@KEV\nOne.' },
                // Two speakers, so their names are shown
                { id: 3, title: 'CLOSE', markdown_content: '@MARA\nTwo.' },
            ] },
        ];
        window.apiRequest = async () => ({ scenes });
        await window.loadDialogue();
    });

    const text = () => window.document.getElementById('teleprompter-content').textContent;

    test('a script_changed message reloads once the edits settle', async () => {
        scenes[0].shots[0].markdown_content = '@KEV\nOne, edited.';
        window.handleWebSocketMessage({ type: 'script_changed' });
        window.handleWebSocketMessage({ type: 'script_changed' });
        assert.ok(!text().includes('edited'));
        await new Promise(resolve => setTimeout(resolve, window.eval('SCRIPT_RELOAD_DELAY_MS') + 50));
        assert.ok(text().includes('One, edited.'));
    });

    test('a single-shot view stays on its shot when one is added before it', async () => {
        await window.showShotLocally(1); // CLOSE (id 3)
        scenes[0].shots.unshift({ id: 9, title: 'NEW', markdown_content: '@KEV\nNew.' });
        await window.reloadScriptKeepingPlace();
        assert.equal(window.eval('allShots[selectedShotIndex].id'), 3);
        assert.ok(text().includes('Two.'));
    });

    test('the line being read stays where it is', async () => {
        // Each rendered line sits 100 px below the last, offset by the scroll
        window.eval(`
            maxScrollPosition = () => 10000;
            document.getElementById('teleprompter-container').getBoundingClientRect = () => ({ top: 0, bottom: 600 });
            Object.defineProperty(document.getElementById('teleprompter-container'), 'clientWidth', { value: 900, configurable: true });
            window.layOut = () => document.querySelectorAll('#teleprompter-content [data-line]').forEach((el, i) => {
                el.getBoundingClientRect = () => ({ top: i * 100 - scrollPosition, bottom: i * 100 + 80 - scrollPosition });
            });
        `);
        window.layOut();
        window.eval('scrollPosition = 310'); // KEV of shot 3 (4th element) is at the top, 10 px up
        window.layOut();
        assert.deepEqual({ ...window.cueAtReadingGuide() }, { cardId: 3, line: 0 });

        // An edit adds a line to shot 2, pushing shot 3 down
        scenes[0].shots[0].markdown_content = '@KEV\nOne.\nMore.';
        const realLoad = window.loadDialogue;
        window.loadDialogue = async (...args) => { await realLoad(...args); window.layOut(); };
        window.eval('loadDialogue = window.loadDialogue');
        await window.reloadScriptKeepingPlace();
        window.layOut();
        assert.deepEqual({ ...window.cueAtReadingGuide() }, { cardId: 3, line: 0 });
        assert.equal(window.eval('scrollPosition'), 410);
    });

    test('the shot kept after a reload is shared with the room', async () => {
        const socket = new FakeWebSocket('x');
        window.ws = socket;
        window.eval('ws = window.ws');
        await window.showShotLocally(1); // CLOSE (id 3)
        scenes[0].shots.unshift({ id: 9, title: 'NEW', markdown_content: '@KEV\nNew.' });
        await window.reloadScriptKeepingPlace();
        const places = socket.sent.filter(m => m.type === 'place');
        assert.deepEqual(places.map(m => m.shot), [2]);
        assert.equal(places[0].cue, null, 'a reload keeps an offset, so there is no line to seek to');
    });
});

describe('control bar', () => {
    async function open() {
        const window = await loadTeleprompter();
        window.setupControls();
        window.setupKeyboardShortcuts();
        window.connectWebSocket();
        return { window, doc: window.document, socket: FakeWebSocket.last };
    }
    const key = (window, name) =>
        window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: name, bubbles: true }));

    test('the page has no inline handlers and every button says what it is', async () => {
        const html = fs.readFileSync(path.join(__dirname, '../../app/templates/teleprompter.html'), 'utf8');
        assert.doesNotMatch(html, /\son[a-z]+=/);
        const { doc } = await open();
        for (const button of doc.querySelectorAll('button, a.btn')) {
            assert.ok(button.textContent.trim() || button.getAttribute('aria-label'), button.id);
        }
        assert.equal(doc.querySelectorAll('.btn-primary').length, 1, 'Play is the only primary');
        assert.equal(doc.querySelector('.btn-primary').id, 'btn-play');
    });

    test('Play is wired by script and names its shortcut', async () => {
        const { window, doc, socket } = await open();
        const play = doc.getElementById('btn-play');
        assert.equal(play.title, 'Play (Space)');
        play.click();
        assert.equal(window.eval('isPlaying'), true);
        assert.equal(play.title, 'Pause (Space)');
        assert.equal(play.querySelector('span').textContent, 'Pause');
        assert.deepEqual(socket.sent.map(m => [m.control, m.value]), [['play', true]]);
        window.setPlaying(false);
        window.clearTimeout(window.eval('mouseTimeout'));
    });

    test('sliders show their value with a unit', async () => {
        const { window, doc } = await open();
        const speed = doc.getElementById('speed-slider');
        speed.value = '180';
        speed.dispatchEvent(new window.Event('input', { bubbles: true }));
        assert.equal(doc.getElementById('speed-value').textContent, '180 wpm');
        assert.equal(window.speedText(window.speedForWpm(120)), '120 wpm');
        assert.equal(window.fontSizeText(48), '48 px');
    });

    test('mirror toggles say whether they are pressed', async () => {
        const { doc } = await open();
        const mirror = doc.getElementById('btn-mirror');
        const phones = doc.getElementById('btn-mirror-displays');
        assert.equal(mirror.getAttribute('aria-pressed'), 'false');
        assert.equal(phones.getAttribute('aria-pressed'), 'true');
        mirror.click();
        phones.click();
        assert.equal(mirror.getAttribute('aria-pressed'), 'true');
        assert.equal(phones.getAttribute('aria-pressed'), 'false');
    });

    test('the reading typeface is a saved choice between serif and sans', async () => {
        const { window, doc } = await open();
        assert.ok(doc.body.classList.contains('face-serif'));
        doc.querySelector('[data-face="sans"]').click();
        assert.ok(doc.body.classList.contains('face-sans'));
        assert.ok(!doc.body.classList.contains('face-serif'));
        assert.equal(doc.querySelector('[data-face="sans"]').getAttribute('aria-pressed'), 'true');
        assert.equal(doc.querySelector('[data-face="serif"]').getAttribute('aria-pressed'), 'false');
        assert.equal(JSON.parse(window.localStorage.getItem('teleprompter_prefs_42')).face, 'sans');

        const again = await loadTeleprompter();
        again.localStorage.setItem('teleprompter_prefs_42', JSON.stringify({ face: 'sans' }));
        again.loadUserPreferences();
        assert.ok(again.document.body.classList.contains('face-sans'));
    });

    test('the More menu opens, and Esc closes it without leaving the page', async () => {
        const { window, doc } = await open();
        const more = doc.getElementById('btn-more');
        const menu = doc.getElementById('more-menu');
        more.click();
        assert.equal(menu.hidden, false);
        assert.equal(more.getAttribute('aria-expanded'), 'true');
        key(window, 'Escape');
        assert.equal(menu.hidden, true);
        assert.equal(more.getAttribute('aria-expanded'), 'false');
        assert.equal(window.location.pathname, '/');
    });

    test('a click outside the More menu closes it', async () => {
        const { doc } = await open();
        doc.getElementById('btn-more').click();
        doc.getElementById('teleprompter-container').click();
        assert.equal(doc.getElementById('more-menu').hidden, true);
    });

    test('? opens the shortcuts sheet, which holds the keys until it is closed', async () => {
        const { window, doc } = await open();
        const sheet = doc.getElementById('shortcuts-sheet');
        key(window, '?');
        assert.ok(sheet.classList.contains('visible'));
        key(window, ' ');
        assert.equal(window.eval('isPlaying'), false, 'Space does not play behind the sheet');
        key(window, 'Escape');
        assert.ok(!sheet.classList.contains('visible'));
        doc.getElementById('btn-shortcuts').click();
        assert.ok(sheet.classList.contains('visible'));
        doc.getElementById('btn-shortcuts-close').click();
        assert.ok(!sheet.classList.contains('visible'));
    });

    test('the bar stays while playing if its menu is open, and fades otherwise', async () => {
        const { window, doc } = await open();
        const bar = doc.getElementById('controls-panel');
        window.eval('isPlaying = true');
        doc.getElementById('btn-more').click();
        window.hideControls();
        assert.ok(bar.classList.contains('visible'));
        window.setMoreMenuOpen(false);
        window.hideControls();
        assert.ok(!bar.classList.contains('visible'));
        assert.ok(!doc.body.classList.contains('show-cursor'));
        window.showControls();
        assert.ok(bar.classList.contains('visible'));
    });

    test('the first and last shot switch off Previous and Next', async () => {
        const { window, doc } = await open();
        window.eval(`allShots = [1, 2].map(n => ({ id: n, title: 'Shot ' + n, sceneTitle: 'S', markdown_content: '' }));
            selectedShotIndex = 0; updateNavButtons();`);
        assert.equal(doc.getElementById('btn-prev-shot').disabled, true);
        assert.equal(doc.getElementById('btn-next-shot').disabled, false);
    });
});
