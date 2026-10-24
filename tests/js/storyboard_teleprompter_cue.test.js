const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { loadStoryboardPage } = require('./storyboard_page');

const SCRIPT = [
    '### INT. KITCHEN - DAY',   // 0
    '',                         // 1
    '! WIDE SHOT',              // 2
    '',                         // 3
    '@KEV',                     // 4
    '// aside',                 // 5
    'Hello there.',             // 6
    '',                         // 7
    '! CLOSE UP',               // 8
    '',                         // 9
    '@SAM',                     // 10
    'Hi.',                      // 11
].join('\n');

describe('parseMarkdownToScenes source lines', () => {
    let window;
    beforeEach(async () => { ({ window } = await loadStoryboardPage()); });

    test('records each card heading line and the editor line of each content line', () => {
        const { cards } = window.parseMarkdownToScenes(SCRIPT);
        assert.deepEqual([...cards.map(c => c.headerLine)], [0, 2, 8]);
        // Comments are left out of the content, so they are left out here too
        assert.equal(cards[1].content, '@KEV\nHello there.');
        assert.deepEqual([...cards[1].sourceLines], [4, 6]);
        assert.deepEqual([...cards[2].sourceLines], [10, 11]);
    });
});

describe('cueTimelineSeconds', () => {
    let window;
    beforeEach(async () => { ({ window } = await loadStoryboardPage()); });
    const sceneList = [
        { id: 1, duration: 10, shots: [] },
        { id: 2, duration: 5, shots: [
            { id: 3, duration: 4, markdown_content: 'a\nb\nc\nd' },
            { id: 4, duration: 6, markdown_content: 'e\nf' },
        ] },
    ];

    test('a scene heading is the start of the scene', () => {
        assert.equal(window.cueTimelineSeconds({ card_id: 2, line: -1 }, sceneList), 10);
    });

    test('a shot line sits its share of the way through the shot', () => {
        assert.equal(window.cueTimelineSeconds({ card_id: 3, line: -1 }, sceneList), 10);
        assert.equal(window.cueTimelineSeconds({ card_id: 3, line: 2 }, sceneList), 12);
        assert.equal(window.cueTimelineSeconds({ card_id: 4, line: 1 }, sceneList), 17);
    });

    test('an unknown card or no cue has no position', () => {
        assert.equal(window.cueTimelineSeconds({ card_id: 99, line: 0 }, sceneList), null);
        assert.equal(window.cueTimelineSeconds(null, sceneList), null);
    });
});

describe('showing the teleprompter cue', () => {
    let window;
    let doc;
    let editor;
    beforeEach(async () => {
        ({ window } = await loadStoryboardPage());
        doc = window.document;
        window.eval(`
            scenes = [{ id: 1, title: 'INT. KITCHEN - DAY', duration: 5, shots: [
                { id: 2, card_type: 'shot', title: 'WIDE SHOT', camera_direction: 'WIDE SHOT', duration: 3, markdown_content: '@KEV\\nHello there.' },
                { id: 3, card_type: 'shot', title: 'CLOSE UP', camera_direction: 'CLOSE UP', duration: 3, markdown_content: '@SAM\\nHi.' },
            ] }];
            cards = flattenScenes(scenes);
        `);
        editor = doc.getElementById('markdown-editor');
        editor.value = SCRIPT;
    });

    test('maps a cue to its row in the editor', () => {
        assert.equal(window.editorLineForCue({ card_id: 2, line: 1 }, SCRIPT), 6);
        assert.equal(window.editorLineForCue({ card_id: 3, line: 0 }, SCRIPT), 10);
        assert.equal(window.editorLineForCue({ card_id: 3, line: -1 }, SCRIPT), 8);
        assert.equal(window.editorLineForCue({ card_id: 1, line: -1 }, SCRIPT), 0);
        assert.equal(window.editorLineForCue({ card_id: 42, line: 0 }, SCRIPT), -1);
    });

    test('a cue message shows the playhead and highlights the row', () => {
        window.handleWebSocketMessage({ type: 'teleprompter_cue', cue: { card_id: 3, line: 0 } });
        const playhead = doc.getElementById('timeline-playhead');
        assert.ok(playhead);
        assert.equal(playhead.hidden, false);
        const band = doc.querySelector('.editor-highlight-wrapper .editor-teleprompter-line');
        assert.ok(band);
        assert.equal(band.hidden, false);
        // Drawn behind the highlighted text
        assert.equal(band.parentElement.firstElementChild, band);
    });

    test('a cleared cue hides both markers', () => {
        window.handleWebSocketMessage({ type: 'teleprompter_cue', cue: { card_id: 3, line: 0 } });
        window.handleWebSocketMessage({ type: 'teleprompter_cue', cue: null });
        assert.equal(doc.getElementById('timeline-playhead').hidden, true);
        assert.equal(doc.querySelector('.editor-teleprompter-line').hidden, true);
    });

    test('the playhead survives a timeline redraw', () => {
        window.setTeleprompterCue({ card_id: 2, line: 0 });
        window.updateTimeline();
        assert.equal(doc.getElementById('timeline-playhead').hidden, false);
    });
});
