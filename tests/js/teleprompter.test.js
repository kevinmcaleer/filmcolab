const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage } = require('./helpers');

class FakeWebSocket {
    static OPEN = 1;
    constructor(url) {
        this.url = url;
        this.readyState = FakeWebSocket.OPEN;
        this.sent = [];
        FakeWebSocket.last = this;
    }
    send(message) { this.sent.push(JSON.parse(message)); }
    close() {}
}

async function loadTeleprompter({ signedIn = true, stubs = {} } = {}) {
    return loadPage({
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
        assert.equal(doc.getElementById('speed-slider').value, '120');
        assert.equal(doc.getElementById('speed-value').textContent, '120');
    });

    test('fontSize updates state, slider and CSS variable', () => {
        window.applyRemoteControl('fontSize', 72);
        assert.equal(window.eval('fontSize'), 72);
        assert.equal(doc.getElementById('font-slider').value, '72');
        assert.equal(doc.getElementById('font-value').textContent, '72px');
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

    test('mirror toggles the mirrored class to match the value', () => {
        const content = doc.getElementById('teleprompter-content');
        window.applyRemoteControl('mirror', true);
        assert.ok(content.classList.contains('mirrored'));
        window.applyRemoteControl('mirror', true);
        assert.ok(content.classList.contains('mirrored'));
        window.applyRemoteControl('mirror', false);
        assert.ok(!content.classList.contains('mirrored'));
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
        assert.equal(FakeWebSocket.last.url, 'ws://localhost/ws/teleprompter/42?token=test-token');
    });

    for (const [code, reason] of [[4001, 'Not signed in'], [4003, 'Access denied'], [4004, 'Storyboard not found']]) {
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
