const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage } = require('./helpers');

class FakeWebSocket {
    static OPEN = 1;
    constructor() { this.readyState = FakeWebSocket.OPEN; this.sent = []; }
    send(message) { this.sent.push(JSON.parse(message)); }
    close() {}
}

async function open({ scenes, wpm = 150, saved = null } = {}) {
    const window = await loadPage({
        template: 'teleprompter.html',
        context: { storyboard_id: 42, app_version: 'test' },
        scripts: ['app.js', 'teleprompter.js'],
        stubs: { requestAnimationFrame: () => 1, cancelAnimationFrame: () => {}, WebSocket: FakeWebSocket },
        setup: (w) => {
            w.localStorage.setItem('auth_token', 'test-token');
            if (saved) w.localStorage.setItem('teleprompter_reading', JSON.stringify(saved));
        },
    });
    window.apiRequest = async () => ({ scenes, words_per_minute: wpm });
    window.setupControls();
    window.loadUserPreferences();
    const socket = new FakeWebSocket();
    window.ws = socket;
    window.eval('ws = window.ws');
    await window.loadDialogue();
    return { window, doc: window.document, socket };
}

const SOLO = [{ id: 1, title: 'Hook', markdown_content: '', shots: [
    { id: 2, title: 'TALKING HEAD', markdown_content: '@KEV\nToday we build a robot arm.\n\nHold up the arm to the camera.\n(smiles)' },
    { id: 3, title: 'TOP DOWN', markdown_content: '@KEV (V.O.)\nHere are the parts.' },
] }];

const TWO = [{ id: 1, title: 'INT. KITCHEN - NIGHT', markdown_content: '', shots: [
    { id: 2, title: 'WIDE', markdown_content: 'MARA grabs a mug.\n\n@MARA\nOne more job.\n\n@JONAH\nSure.' },
] }];

const content = (doc) => doc.getElementById('teleprompter-content');

describe('teleprompter for one presenter (issue 333)', () => {
    test('one speaker: no names, a quiet heading, and directions as small cues', async () => {
        const { doc } = await open({ scenes: SOLO });
        assert.equal(content(doc).querySelectorAll('.character-name').length, 0);
        assert.ok(content(doc).querySelector('.scene-heading.is-quiet'));
        const directions = [...content(doc).querySelectorAll('.direction')].map(el => el.textContent);
        assert.deepEqual(directions, ['Hold up the arm to the camera.', '(smiles)']);
        // The words to say are only what Kev says
        const said = [...content(doc).querySelectorAll('.dialogue-text')].map(el => el.textContent);
        assert.deepEqual(said, ['Today we build a robot arm.', 'Here are the parts.']);
        assert.equal(doc.getElementById('btn-names').getAttribute('aria-pressed'), 'false');
        assert.equal(doc.getElementById('btn-directions').getAttribute('aria-pressed'), 'true');
        assert.ok(doc.body.classList.contains('one-presenter'));
    });

    test('several speakers: names shown, directions left out, as before', async () => {
        const { doc } = await open({ scenes: TWO });
        const names = [...content(doc).querySelectorAll('.character-name')].map(el => el.textContent);
        assert.deepEqual(names, ['MARA', 'JONAH']);
        assert.equal(content(doc).querySelectorAll('.direction').length, 0);
        assert.ok(!content(doc).querySelector('.scene-heading.is-quiet'));
    });

    test('a plain-text script shows lists as directions', async () => {
        const scenes = [{ id: 1, title: 'Hook', markdown_content: '', shots: [
            { id: 2, title: 'SHOT', markdown_content: 'Today we build an arm.\n- show the servo\n! CLOSE ON\n// note to self' },
        ] }];
        const { doc } = await open({ scenes });
        assert.deepEqual([...content(doc).querySelectorAll('.direction')].map(el => el.textContent), ['- show the servo']);
    });

    test('names switched on are shown, remembered for the person and told to the room', async () => {
        const { window, doc, socket } = await open({ scenes: SOLO });
        await window.chooseReadingSetting('names', true);
        assert.deepEqual([...content(doc).querySelectorAll('.character-name')].map(el => el.textContent), ['KEV', 'KEV (V.O.)']);
        assert.equal(JSON.parse(window.localStorage.getItem('teleprompter_reading')).names, true);
        assert.deepEqual(socket.sent.filter(m => m.control === 'names').map(m => m.value), [true]);
        // A pick saved earlier applies on the next visit
        const next = await open({ scenes: SOLO, saved: { names: true, directions: false } });
        assert.equal(content(next.doc).querySelectorAll('.character-name').length, 2);
        assert.equal(content(next.doc).querySelectorAll('.direction').length, 0);
    });

    test('another device hiding directions hides them here without changing this person\'s pick', async () => {
        const { window, doc } = await open({ scenes: SOLO });
        window.handleWebSocketMessage({ type: 'teleprompter_control', control: 'directions', value: false });
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.equal(content(doc).querySelectorAll('.direction').length, 0);
        assert.equal(window.localStorage.getItem('teleprompter_reading'), null);
    });

    test('speed starts at the reader\'s words a minute and is set in words a minute', async () => {
        const { window, doc, socket } = await open({ scenes: SOLO, wpm: 120 });
        assert.equal(window.speedWpm(), 120);
        assert.equal(doc.getElementById('speed-value').textContent, '120 wpm');
        window.updateSpeedWpm(200);
        assert.equal(window.speedWpm(), 200);
        assert.equal(JSON.parse(window.localStorage.getItem('teleprompter_reading')).wpm, 200);
        assert.equal(socket.sent.filter(m => m.control === 'speed').length, 1);
        // A bigger text size keeps the words a minute
        window.updateFontSize(72);
        assert.equal(window.speedWpm(), 200);
    });

    test('time read and time left follow the scroll position', async () => {
        const { window, doc } = await open({ scenes: SOLO });
        window.eval('maxScrollPosition = () => 1200; scrollSpeed = 10;');
        window.setScrollPosition(300);
        assert.equal(doc.getElementById('reading-times').textContent, '0:30 · 1:30 left');
        window.setScrollPosition(1200);
        assert.equal(doc.getElementById('reading-times').textContent, '2:00 · 0:00 left');
    });

    test('the section being read is shown in the corner', async () => {
        const { window, doc } = await open({ scenes: SOLO });
        window.eval(`cueAtReadingGuide = () => ({ cardId: 3, line: 0 })`);
        window.showSection();
        const label = doc.getElementById('prompter-section');
        assert.equal(label.textContent, 'Hook');
        assert.equal(label.hidden, false);
    });
});
