const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage } = require('./helpers');

const CHAPTERS = [
    { card_id: 5, title: 'Hook', colour: 1, start_frame: 0, end_frame: 99, placed: true },
    { card_id: 6, title: 'Build', colour: 2, start_frame: 100, end_frame: 249, placed: false },
];

const SCENES = {
    scenes: [
        { id: 5, title: 'Hook', shots: [
            { id: 51, title: 'Desk', camera_direction: 'TALKING HEAD', markdown_content: '! TALKING HEAD\n## Desk\n@KEV\nEver wanted a robot arm?\n// On screen: Robot arm' },
        ] },
        { id: 6, title: 'Build', shots: [{ id: 61, title: 'Top down', camera_direction: 'TOP-DOWN', dialogue: 'Bolt the base.' }] },
    ],
};

async function loadScript({ scenes = SCENES } = {}) {
    const window = await loadPage({
        template: 'cut_review.html',
        context: { cut_id: 7 },
        url: 'http://localhost/cuts/7',
        scripts: ['app.js', 'cut_chapters.js', 'shot_thumbnails.js', 'cut_script.js'],
    });
    const listeners = {};
    const seeks = [];
    const player = {
        frame: 0,
        on: (name, fn) => { (listeners[name] = listeners[name] || []).push(fn); },
        seekToFrame: (frame) => { seeks.push(frame); player.frame = frame; listeners.frame.forEach((fn) => fn(frame)); },
    };
    const pane = window.createCutScript(window.document.getElementById('cut-script'), player, {
        load: async () => scenes,
        chapters: () => CHAPTERS,
    });
    await pane.load();
    return { window, doc: window.document, pane, player, seeks };
}

describe('the script beside a cut (issue 434)', () => {
    test('each scene with its shots, pictures and lines', async () => {
        const { doc } = await loadScript();
        const scenes = [...doc.querySelectorAll('.cut-script-scene')];
        assert.deepEqual(scenes.map((s) => s.querySelector('.cut-script-heading').textContent), ['Hook', 'Build']);
        const shot = scenes[0].querySelector('.cut-script-shot');
        assert.ok(shot.querySelector('.cut-script-picture svg.shot-thumb'));
        assert.equal(shot.querySelector('.cut-script-shot-name').textContent, 'TALKING HEAD · Desk');
        assert.deepEqual([...shot.querySelectorAll('.cut-script-shot-body p:not(.cut-script-shot-name)')].map((p) => [p.className, p.textContent]), [
            ['cut-script-character', '@KEV'],
            ['cut-script-line', 'Ever wanted a robot arm?'],
            ['cut-script-cue', '// On screen: Robot arm'],
        ]);
        assert.equal(scenes[1].querySelector('.cut-script-line').textContent, 'Bolt the base.');
    });

    test('follows the playhead scene by scene', async () => {
        const { doc, pane, player } = await loadScript();
        assert.equal(doc.querySelector('.cut-script-scene.is-current').dataset.cardId, '5');
        player.frame = 150;
        pane.follow(150);
        const current = doc.querySelector('.cut-script-scene.is-current');
        assert.equal(current.dataset.cardId, '6');
        assert.equal(current.getAttribute('aria-current'), 'true');
        assert.equal(doc.querySelectorAll('.cut-script-scene.is-current').length, 1);
    });

    test('pressing a scene heading plays from its start', async () => {
        const { doc, seeks } = await loadScript();
        doc.querySelectorAll('.cut-script-heading')[1].click();
        assert.deepEqual(seeks, [100]);
        assert.equal(doc.querySelector('.cut-script-scene.is-current').dataset.cardId, '6');
    });

    test('a scene with no chapter does not seek', async () => {
        const { pane, seeks } = await loadScript();
        pane.seekToScene(99);
        assert.deepEqual(seeks, []);
    });

    test('no scenes says how to get some', async () => {
        const { doc } = await loadScript({ scenes: { scenes: [] } });
        assert.equal(doc.querySelector('.cut-script-empty').hidden, false);
        assert.equal(doc.querySelector('.cut-script-scenes').hidden, true);
    });

    test('the client review page has no script pane', () => {
        const fs = require('node:fs');
        const html = fs.readFileSync(require('node:path').join(__dirname, '../../app/templates/review.html'), 'utf8');
        assert.doesNotMatch(html, /cut_script\.js|id="cut-script"/);
    });
});
