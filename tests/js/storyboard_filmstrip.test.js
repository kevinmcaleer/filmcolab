const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadStoryboardPage, scriptWithScenes } = require('./storyboard_page');

describe('duration helpers', () => {
    let window;
    beforeEach(async () => { ({ window } = await loadStoryboardPage()); });

    test('a scene lasts as long as its own duration or its shots, whichever is longer', () => {
        assert.equal(window.getSceneDuration({ duration: 20, shots: [{ duration: 4 }] }), 20);
        assert.equal(window.getSceneDuration({ duration: 2, shots: [{ duration: 4 }, { duration: 6 }] }), 10);
    });

    test('missing durations fall back to 5 s per scene and 3 s per shot', () => {
        assert.equal(window.getSceneDuration({}), 5);
        assert.equal(window.getSceneDuration({ shots: [{}, {}] }), 6);
        assert.equal(window.getTotalDuration([{}, { shots: [{}, {}] }]), 11);
    });
});

// Folded under the script, the storyboard is one row of the shots' pictures
// (issue 372). It took the place of the timeline band.
describe('the filmstrip', () => {
    let window;
    let doc;
    let editor;
    beforeEach(async () => {
        ({ window } = await loadStoryboardPage());
        doc = window.document;
        window.eval(`
            scenes = [
                { id: 1, title: 'Hook', duration: 5, shots: [
                    { id: 2, card_type: 'shot', title: 'Wide <b>', camera_direction: 'WIDE SHOT', duration: 4, markdown_content: 'Hello there.' },
                    { id: 3, card_type: 'shot', title: '', camera_direction: 'CLOSE UP', duration: 6, markdown_content: 'Hi.' },
                ] },
                { id: 4, title: 'Outro', shots: [] },
            ];
            cards = flattenScenes(scenes);
            projectView = 'script';
        `);
        editor = doc.getElementById('markdown-editor');
        editor.value = '### Hook\n\n## Wide <b>\n! WIDE SHOT\nHello there.\n\n! CLOSE UP\nHi.\n\n### Outro\n';
        window.renderFilmstrip();
    });

    const groups = () => [...doc.querySelectorAll('#filmstrip .filmstrip-group')];

    test('has one group for each section, with its name, time and colour', () => {
        assert.deepEqual(groups().map(g => g.querySelector('.filmstrip-title').textContent), ['Hook', 'Outro']);
        assert.deepEqual(groups().map(g => g.querySelector('.filmstrip-time').textContent), ['0:10', '0:05']);
        assert.ok(groups()[0].classList.contains('scene-colour-1'));
        assert.ok(groups()[1].classList.contains('scene-colour-2'));
        assert.deepEqual(groups().map(g => g.getAttribute('aria-label')), ['Hook', 'Outro']);
    });

    test('has one picture for each shot, named by its title', () => {
        const shots = [...groups()[0].querySelectorAll('.filmstrip-shot')];
        assert.deepEqual(shots.map(s => s.dataset.cardId), ['2', '3']);
        assert.deepEqual(shots.map(s => s.getAttribute('aria-label')), ['Wide <b>', 'Shot 2']);
        assert.equal(shots[0].querySelector('img').getAttribute('alt'), '');
        // Titles are text, never markup
        assert.equal(doc.querySelector('#filmstrip b'), null);
        assert.equal(groups()[1].querySelector('.filmstrip-none').textContent, 'No shots');
    });

    test('a press on a picture moves the playhead and the script to that shot', () => {
        const sent = [];
        window.sentMessages = sent;
        window.eval('websocket = { readyState: WebSocket.OPEN, send: (m) => window.sentMessages.push(JSON.parse(m)) }');
        const shown = [];
        window.scrollMarkdownToCard = (id) => shown.push(id);
        doc.querySelector('.filmstrip-shot[data-card-id="3"]').click();
        assert.deepEqual({ ...window.eval('playheadCue') }, { card_id: 3, line: -1 });
        assert.deepEqual(JSON.parse(JSON.stringify(sent)), [{ type: 'teleprompter_seek', card_id: 3, line: -1 }]);
        assert.deepEqual(shown, [3]);
        const current = doc.querySelector('.filmstrip-shot.playhead-current');
        assert.equal(current.dataset.cardId, '3');
        assert.equal(current.getAttribute('aria-current'), 'true');
    });

    test('a press on a section name goes to its heading', () => {
        const shown = [];
        window.scrollMarkdownToScene = (id) => shown.push(id);
        doc.querySelector('.filmstrip-name[data-scene-id="4"]').click();
        assert.deepEqual(shown, [4]);
        assert.ok(doc.querySelector('.filmstrip-name[data-scene-id="4"]').classList.contains('playhead-current'));
        assert.equal(doc.querySelectorAll('#filmstrip [aria-current]').length, 1);
    });

    test('the outline follows the playhead and survives a redraw', () => {
        window.setPlayheadCue({ card_id: 2, line: 0 });
        assert.equal(doc.querySelector('.filmstrip-shot.playhead-current').dataset.cardId, '2');
        window.renderFilmstrip();
        assert.equal(doc.querySelector('.filmstrip-shot.playhead-current').dataset.cardId, '2');
    });

    test('folded, a cue scrolls the filmstrip to its picture; open, the storyboard', () => {
        window.renderSwimlanes();
        const scrolled = [];
        window.Element.prototype.scrollIntoView = function () { scrolled.push(this.className.split(' ')[0]); };
        doc.getElementById('workspace').dataset.sheet = 'min';
        window.setPlayheadCue({ card_id: 3, line: 0 });
        doc.getElementById('workspace').dataset.sheet = 'open';
        window.setPlayheadCue({ card_id: 2, line: 0 });
        assert.deepEqual(scrolled, ['filmstrip-shot', 'shot-card']);
    });

    test('with no sections it says how to make one', () => {
        window.eval('scenes = []; cards = []');
        window.renderFilmstrip();
        assert.equal(groups().length, 0);
        assert.match(doc.querySelector('.filmstrip-empty').textContent, /^No shots yet\./);
    });
});

describe('the filmstrip after an editor sync', () => {
    test('a pasted script shows every section and shot', async () => {
        const { window } = await loadStoryboardPage();
        const editor = window.document.getElementById('markdown-editor');
        editor.value = scriptWithScenes(8);
        await window.syncMarkdownToCardsRealtime();
        assert.equal(window.document.querySelectorAll('#filmstrip .filmstrip-group').length, 8);
        assert.equal(window.document.querySelectorAll('#filmstrip .filmstrip-shot').length, 8);
        editor.value = scriptWithScenes(3, 'OTHER');
        await window.syncMarkdownToCardsRealtime();
        const titles = [...window.document.querySelectorAll('.filmstrip-title')].map(n => n.textContent);
        assert.deepEqual(titles, ['OTHER 1', 'OTHER 2', 'OTHER 3']);
    });
});

describe('the filmstrip replaced the timeline band', () => {
    const read = (file) => fs.readFileSync(path.join(__dirname, '../../app', file), 'utf8');
    const template = read('templates/storyboard_detail.html');
    const css = read('static/css/storyboard.css').replace(/\/\*[\s\S]*?\*\//g, '');
    const script = read('static/js/storyboard_detail.js') + read('static/js/storyboard_sheet.js');

    test('the band, its zoom buttons and its switches are gone', () => {
        for (const gone of ['mini-timeline', 'timelineZoom', 'toggleTimeline', 'timeline-toggle-btn', 'sheet-timeline-btn']) {
            assert.doesNotMatch(template, new RegExp(gone), gone);
            assert.doesNotMatch(script, new RegExp(gone), gone);
        }
        assert.doesNotMatch(css, /\.mini-timeline|\.timeline-/);
    });

    test('the row shows only while the sheet is folded in the Script view, and not on a phone', () => {
        assert.match(css, /\.filmstrip\s*\{[^}]*display:\s*none/);
        const wide = css.slice(css.indexOf('@media (min-width: 768px)', css.indexOf('.filmstrip-empty')));
        assert.match(wide, /\.workspace\[data-sheet="min"\]:not\(\[data-project-view="storyboard"\]\) \.filmstrip\s*\{\s*display:\s*flex/);
        assert.match(wide, /\[data-sheet="min"\]:not\(\[data-project-view="storyboard"\]\) \.cards-pane,[^{]*\.side-panel\s*\{\s*display:\s*none/);
    });

    test('a section keeps its colour as a line under its group', () => {
        assert.match(css, /\.filmstrip-group\s*\{[^}]*border-bottom:\s*2px solid var\(--scene\)/);
    });
});
