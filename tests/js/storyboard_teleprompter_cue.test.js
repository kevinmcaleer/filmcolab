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

    test('a cue message moves the playhead and highlights the row', () => {
        window.handleWebSocketMessage({ type: 'teleprompter_cue', cue: { card_id: 3, line: 0 } });
        assert.deepEqual({ ...window.eval('playheadCue') }, { card_id: 3, line: 0 });
        const band = doc.querySelector('.editor-highlight-wrapper .editor-teleprompter-line');
        assert.ok(band);
        assert.equal(band.hidden, false);
        // Drawn behind the highlighted text
        assert.equal(band.parentElement.firstElementChild, band);
    });

    test('the row sits in the layer that scrolls with the text, so it keeps up as you scroll', () => {
        window.eval('measureEditorLineTop = (editor, offset) => offset');
        const highlight = doc.getElementById('markdown-highlight');
        editor.scrollTop = 40;
        window.handleWebSocketMessage({ type: 'teleprompter_cue', cue: { card_id: 3, line: 0 } });
        const band = doc.querySelector('.editor-teleprompter-line');
        assert.equal(band.parentElement, highlight);
        // Placed where its line is in the script, not where it is on screen
        assert.equal(band.style.top, `${SCRIPT.indexOf('@SAM')}px`);
        // Redrawing the text keeps it
        window.updateHighlight();
        assert.equal(highlight.firstElementChild, band);
    });

    test('closing the teleprompter leaves the playhead where it was', () => {
        window.handleWebSocketMessage({ type: 'teleprompter_cue', cue: { card_id: 3, line: 0 } });
        window.handleWebSocketMessage({ type: 'teleprompter_cue', cue: null });
        assert.equal(window.eval('playheadCue.card_id'), 3);
        assert.equal(doc.querySelector('.editor-teleprompter-line').hidden, false);
    });

    test('with no teleprompter the playhead starts at the first scene', () => {
        window.renderFilmstrip();
        assert.deepEqual({ ...window.eval('playheadCue') }, { card_id: 1, line: -1 });
        assert.ok(doc.querySelector('.filmstrip-name[data-scene-id="1"]').classList.contains('playhead-current'));
    });

    test('a deleted card sends the playhead back to the first scene', () => {
        window.setPlayheadCue({ card_id: 3, line: 0 });
        window.eval('scenes[0].shots.pop(); cards = flattenScenes(scenes)');
        window.renderFilmstrip();
        assert.deepEqual({ ...window.eval('playheadCue') }, { card_id: 1, line: -1 });
    });

    test('the playhead\'s shot is highlighted in the storyboard', () => {
        window.renderSwimlanes();
        window.setPlayheadCue({ card_id: 3, line: 0 });
        const current = [...doc.querySelectorAll('.playhead-current')];
        assert.equal(current.length, 1);
        assert.equal(current[0].dataset.cardId, '3');

        // A scene heading highlights the scene marker
        window.setPlayheadCue({ card_id: 1, line: -1 });
        assert.equal(doc.querySelector('.playhead-current').dataset.sceneId, '1');

        // The highlight survives the storyboard being redrawn
        window.setPlayheadCue({ card_id: 2, line: 1 });
        window.renderSwimlanes();
        assert.equal(doc.querySelector('.playhead-current').dataset.cardId, '2');
    });

});

describe('moving the teleprompter from the storyboard page', () => {
    let window;
    let doc;
    let editor;
    let sent;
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
        sent = [];
        window.eval('websocket = { readyState: WebSocket.OPEN, send: (m) => window.sentMessages.push(JSON.parse(m)) }');
        window.sentMessages = sent;
        window.eval("storyboard = { id: 7, title: 'Test' }");
        window.initializeMarkdownEditor();
        editor = doc.getElementById('markdown-editor');
        editor.value = SCRIPT;
    });

    test('maps an editor row back to its cue', () => {
        const cueAt = (line) => ({ ...window.cueForEditorLine(SCRIPT, line) });
        assert.deepEqual(cueAt(0), { card_id: 1, line: -1 });
        assert.deepEqual(cueAt(2), { card_id: 2, line: -1 });
        assert.deepEqual(cueAt(6), { card_id: 2, line: 1 });
        // A comment or blank row belongs to the line above it
        assert.deepEqual(cueAt(5), { card_id: 2, line: 0 });
        assert.deepEqual(cueAt(7), { card_id: 2, line: 1 });
        assert.deepEqual(cueAt(11), { card_id: 3, line: 1 });
    });

    test('clicking a row sends the teleprompter there and highlights it', () => {
        window.setPlayheadCue({ card_id: 2, line: 0 });
        const offset = SCRIPT.indexOf('Hi.');
        editor.setSelectionRange(offset, offset);
        editor.dispatchEvent(new window.Event('click'));
        assert.deepEqual(JSON.parse(JSON.stringify(sent)), [{ type: 'teleprompter_seek', card_id: 3, line: 1 }]);
        assert.equal(window.eval('playheadCue.card_id'), 3);
        assert.equal(window.eval('cueLineCache.line'), 11);
    });

    test('clicking moves the playhead with no teleprompter open too', () => {
        const offset = SCRIPT.indexOf('Hello');
        editor.setSelectionRange(offset, offset);
        editor.dispatchEvent(new window.Event('click'));
        assert.deepEqual({ ...window.eval('playheadCue') }, { card_id: 2, line: 1 });
        assert.equal(window.eval('cueLineCache.line'), 6);
    });

    test('while you write, the highlighted row is the caret\'s own, even a blank new line (#582)', async () => {
        // jsdom has no layout: measure a row by its character offset instead
        window.eval('measureEditorLineTop = (editor, offset) => offset');
        window.requestAnimationFrame = (callback) => setTimeout(callback, 0);
        const lineStart = (line) => SCRIPT.split('\n').slice(0, line).reduce((sum, l) => sum + l.length + 1, 0);
        const band = () => doc.querySelector('.editor-highlight-wrapper .editor-teleprompter-line');
        editor.focus();
        editor.setSelectionRange(lineStart(7), lineStart(7));
        editor.dispatchEvent(new window.Event('keyup'));
        await new Promise(resolve => setTimeout(resolve, 5));
        assert.equal(band().style.top, `${lineStart(7)}px`);
        // The playhead stays on the script line above the blank one
        assert.deepEqual({ ...window.eval('playheadCue') }, { card_id: 2, line: 1 });
        // Leaving the editor puts the row back on the playhead's line
        editor.blur();
        assert.equal(band().style.top, `${lineStart(6)}px`);
    });
});

// The storyboard is a sheet under the script that scrolls itself, so the
// playhead is followed at every width unless the sheet is folded away.
describe('following the playhead on a small screen', () => {
    let window;
    let doc;
    let scrolled;
    const useLayout = (stacked) => {
        window.matchMedia = (query) => ({ matches: stacked && query === '(max-width: 992px)', media: query });
    };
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
        window.renderSwimlanes();
        scrolled = [];
        window.Element.prototype.scrollIntoView = function () { scrolled.push(this); };
        doc.getElementById('markdown-editor').value = SCRIPT;
    });

    test('on a wide screen a cue scrolls the storyboard to the shot', () => {
        useLayout(false);
        window.setPlayheadCue({ card_id: 3, line: 0 });
        assert.deepEqual(scrolled.map(el => el.dataset.cardId), ['3']);
    });

    test('on a narrow screen a cue scrolls the sheet to the shot', () => {
        useLayout(true);
        window.setPlayheadCue({ card_id: 3, line: 0 });
        assert.deepEqual(scrolled.map(el => el.dataset.cardId), ['3']);
    });

    test('with the sheet folded a cue highlights the shot without scrolling the storyboard', () => {
        useLayout(true);
        doc.getElementById('workspace').dataset.sheet = 'min';
        window.setPlayheadCue({ card_id: 3, line: 0 });
        assert.equal(doc.querySelector('.shot-card.playhead-current').dataset.cardId, '3');
        assert.deepEqual(scrolled, []);
    });

    test('without matchMedia the page behaves as a wide screen', () => {
        delete window.matchMedia;
        window.setPlayheadCue({ card_id: 3, line: 0 });
        assert.equal(scrolled.length, 1);
    });

    test('tapping a shot card on a narrow screen scrolls the script without opening the keyboard', () => {
        useLayout(true);
        const editor = doc.getElementById('markdown-editor');
        window.scrollMarkdownToCard(3);
        assert.notEqual(doc.activeElement, editor);
        assert.deepEqual(scrolled, []);
    });

    test('clicking a shot card on a wide screen focuses and selects its line', () => {
        useLayout(false);
        const editor = doc.getElementById('markdown-editor');
        window.scrollMarkdownToCard(3);
        assert.equal(doc.activeElement, editor);
        assert.equal(editor.value.slice(editor.selectionStart, editor.selectionEnd), '! CLOSE UP');
    });
});

describe('syncing a pasted script keeps shots in order', () => {
    test('shots are created one at a time, in script order', async () => {
        const { window, api } = await loadStoryboardPage();
        window.eval("storyboard = { id: 7, title: 'Test' }");
        // The first shot's create is slow, as a real request can be
        const request = api.request.bind(api);
        window.apiRequest = async (endpoint, options = {}) => {
            const body = options.body ? JSON.parse(options.body) : {};
            if (options.method === 'POST' && body.title === 'WIDE SHOT') {
                await new Promise(resolve => setTimeout(resolve, 30));
            }
            return request(endpoint, options);
        };
        const editor = window.document.getElementById('markdown-editor');
        editor.value = '### A\n\n! WIDE SHOT\n\n@KEV\nOne.\n\n! CLOSE UP\n\n@KEV\nTwo.';
        await window.syncMarkdownToCardsRealtime();
        const { scenes } = api.hierarchy();
        assert.deepEqual(scenes[0].shots.map(s => s.title), ['WIDE SHOT', 'CLOSE UP']);
    });
});

describe('clicking a shot shows it in the script', () => {
    // Three shots named by the same "! SHOT" line, and two sections with one name
    const SHOTS = ['### PROBLEMS', '', '! SHOT', 'First.', '', '! SHOT', 'Second.', '', '### PROBLEMS', '', '! SHOT', 'Third.'].join('\n');
    let window, doc, editor;
    const selectedLine = () => editor.value.slice(0, editor.selectionStart).split('\n').length - 1;
    beforeEach(async () => {
        ({ window } = await loadStoryboardPage());
        doc = window.document;
        window.matchMedia = (query) => ({ matches: false, media: query });
        window.Element.prototype.scrollIntoView = function () {};
        window.eval(`
            scenes = [
                { id: 1, card_type: 'scene', title: 'PROBLEMS', shots: [
                    { id: 2, card_type: 'shot', title: 'SHOT', camera_direction: 'SHOT', parent_card_id: 1, markdown_content: 'First.' },
                    { id: 3, card_type: 'shot', title: 'SHOT', camera_direction: 'SHOT', parent_card_id: 1, markdown_content: 'Second.' },
                ] },
                { id: 4, card_type: 'scene', title: 'PROBLEMS', shots: [
                    { id: 5, card_type: 'shot', title: 'SHOT', camera_direction: 'SHOT', parent_card_id: 4, markdown_content: 'Third.' },
                ] },
            ];
            cards = flattenScenes(scenes);
        `);
        editor = doc.getElementById('markdown-editor');
        editor.value = SHOTS;
        window.renderSwimlanes();
        window.renderFilmstrip();
    });

    test('a click on a shot card moves the highlight to that shot and selects its own line', () => {
        doc.querySelector('.shot-card[data-card-id="5"] .shot-card-title').click();
        assert.deepEqual({ ...window.eval('playheadCue') }, { card_id: 5, line: -1 });
        // The third "! SHOT", not the first one that says the same
        assert.equal(selectedLine(), 10);
        assert.equal(doc.querySelector('.shot-card.playhead-current').dataset.cardId, '5');

        doc.querySelector('.shot-card[data-card-id="3"] .shot-card-title').click();
        assert.equal(window.eval('playheadCue').card_id, 3);
        assert.equal(selectedLine(), 5);
    });

    test('a click on a filmstrip picture does the same', () => {
        doc.querySelector('.filmstrip-shot[data-card-id="5"]').click();
        assert.equal(window.eval('playheadCue').card_id, 5);
        assert.equal(selectedLine(), 10);
        doc.querySelector('.filmstrip-shot[data-card-id="2"]').click();
        assert.equal(selectedLine(), 2);
    });

    test('a second click on the same shot still goes back to its line', () => {
        doc.querySelector('.filmstrip-shot[data-card-id="5"]').click();
        editor.setSelectionRange(0, 0);
        doc.querySelector('.filmstrip-shot[data-card-id="5"]').click();
        assert.equal(selectedLine(), 10);
    });

    test('a section with the same name as another goes to its own heading', () => {
        doc.querySelector('.scene-group[data-scene-id="4"] .scene-marker-line, .scene-marker[data-scene-id="4"] .scene-marker-line').click();
        assert.equal(window.eval('playheadCue').card_id, 4);
        assert.equal(selectedLine(), 8);
    });

    test('the card\'s menu does not move the highlight', () => {
        doc.querySelector('.shot-card[data-card-id="5"] .shot-card-menu-button').click();
        assert.notEqual(window.eval('playheadCue')?.card_id, 5);
    });
});

