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
        // The picture is decoration here: the button carries the name
        assert.equal(shots[0].querySelector('svg.shot-thumb').getAttribute('aria-hidden'), 'true');
        assert.equal(shots[0].querySelector('img'), null);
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

    test('a section is as wide as its pictures, so the row has no gaps', () => {
        const group = css.match(/\.filmstrip-group\s*\{([^}]*)\}/)[1];
        assert.doesNotMatch(group, /min-width/);
        // Only a section with no shots keeps room for its name
        assert.match(css, /\.filmstrip-group:not\(:has\(\.filmstrip-shot\)\)\s*\{\s*min-width:\s*9rem/);
        // The name is cut to the section, it never widens it
        assert.match(css, /\.filmstrip-name\s*\{[^}]*width:\s*0;\s*min-width:\s*100%/);
    });
});

// The timeline came back as a thin rail under the script (epic 381): each
// section as wide as its share of the time, the playhead as a tick. It grows
// into a labelled band under the pointer, on focus, or after a tap on a
// touch screen.
describe('the time rail', () => {
    let window;
    let doc;
    let rail;
    beforeEach(async () => {
        ({ window } = await loadStoryboardPage());
        doc = window.document;
        window.eval(`
            scenes = [
                { id: 1, title: 'Hook <i>', duration: 5, shots: [
                    { id: 2, card_type: 'shot', title: 'Wide', camera_direction: 'WIDE SHOT', duration: 4, markdown_content: 'Hello there.' },
                    { id: 3, card_type: 'shot', title: '', camera_direction: 'CLOSE UP', duration: 6, markdown_content: 'Hi.' },
                ] },
                { id: 4, title: 'Outro', shots: [] },
                { id: 5, title: '', duration: 15, shots: [] },
            ];
            cards = flattenScenes(scenes);
            projectView = 'script';
        `);
        doc.getElementById('markdown-editor').value = '### Hook\n\n## Wide\n! WIDE SHOT\nHello there.\n\n! CLOSE UP\nHi.\n\n### Outro\n\n###\n';
        window.initTimeRail();
        window.renderFilmstrip();
        rail = doc.getElementById('time-rail');
    });

    const parts = () => [...rail.querySelectorAll('.time-rail-part')];
    const touchScreen = (yes) => { window.matchMedia = (q) => ({ matches: yes && q === '(hover: none)' }); };

    test('sits in the script pane, under the status line', () => {
        assert.ok(rail.closest('.editor-pane'));
        assert.equal(rail.hidden, false);
    });

    test('has one part for each section, as wide as its share of the time', () => {
        assert.deepEqual(parts().map(p => p.dataset.sceneId), ['1', '4', '5']);
        assert.deepEqual(parts().map(p => p.style.flexGrow), ['10', '5', '15']);
        assert.deepEqual(parts().map(p => p.querySelector('.time-rail-name').textContent), ['Hook <i>', 'Outro', 'Untitled']);
        assert.deepEqual(parts().map(p => p.querySelector('.time-rail-time').textContent), ['0:10', '0:05', '0:15']);
        // Named by its own text, so the spoken name holds what is on show
        assert.deepEqual(parts().map(p => p.getAttribute('aria-label')), [null, null, null]);
        assert.deepEqual(parts().map(p => p.textContent), ['Hook <i> 0:10', 'Outro 0:05', 'Untitled 0:15']);
        assert.ok(parts()[0].classList.contains('scene-colour-1'));
        assert.ok(parts()[1].classList.contains('scene-colour-2'));
        // Names are text, never markup
        assert.equal(rail.querySelector('i'), null);
    });

    test('shows the planned length of the whole video', () => {
        assert.equal(doc.getElementById('time-rail-total').textContent, '0:30');
    });

    test('is hidden while the script has no sections', () => {
        window.eval('scenes = []; cards = [];');
        window.renderFilmstrip();
        assert.equal(rail.hidden, true);
        assert.equal(parts().length, 0);
    });

    test('the tick stands where the playhead is in time', () => {
        const tick = doc.getElementById('time-rail-playhead');
        window.setPlayheadCue({ card_id: 3, line: -1 });
        // The second shot starts 4 s into a 30 s plan
        assert.equal(tick.hidden, false);
        assert.equal(tick.style.left, '13.33%');
        window.setPlayheadCue({ card_id: 2, line: -1 });
        assert.equal(parseFloat(tick.style.left), 0);
    });

    test('a press on a part moves the script and the playhead to that section', () => {
        const shown = [];
        window.scrollMarkdownToScene = (id) => shown.push(id);
        window.scrollMarkdownToCard = (id) => shown.push(`card ${id}`);
        parts()[1].click();
        assert.deepEqual({ ...window.eval('playheadCue') }, { card_id: 4, line: -1 });
        assert.deepEqual(shown, [4]);
        // 10 s into a 30 s plan
        assert.equal(doc.getElementById('time-rail-playhead').style.left, '33.33%');
    });

    test('one part is in the Tab order and the arrow keys move along the rail', () => {
        assert.deepEqual(parts().map(p => p.tabIndex), [0, -1, -1]);
        const key = (el, k) => el.dispatchEvent(new window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
        parts()[0].focus();
        key(parts()[0], 'ArrowRight');
        assert.equal(doc.activeElement, parts()[1]);
        assert.deepEqual(parts().map(p => p.tabIndex), [-1, 0, -1]);
        key(parts()[1], 'End');
        assert.equal(doc.activeElement, parts()[2]);
        key(parts()[2], 'ArrowRight');
        assert.equal(doc.activeElement, parts()[2]);
        key(parts()[2], 'Home');
        assert.equal(doc.activeElement, parts()[0]);
        key(parts()[0], 'Escape');
        assert.notEqual(doc.activeElement, parts()[0]);
    });

    test('keeps the focused part through a redraw', () => {
        parts()[1].focus();
        window.renderFilmstrip();
        assert.equal(doc.activeElement, parts()[1]);
        assert.equal(parts()[1].tabIndex, 0);
    });

    test('with a mouse, a press jumps at once and nothing is held open', () => {
        touchScreen(false);
        parts()[1].click();
        assert.equal(rail.classList.contains('is-open'), false);
    });

    test('on a touch screen the first tap only opens the rail', () => {
        touchScreen(true);
        const before = JSON.stringify(window.eval('playheadCue'));
        parts()[0].click();
        assert.equal(rail.classList.contains('is-open'), true);
        assert.equal(JSON.stringify(window.eval('playheadCue')), before);
    });

    test('on a touch screen a tap on a part of the open rail jumps there and closes it', () => {
        touchScreen(true);
        window.scrollMarkdownToScene = () => {};
        window.scrollMarkdownToCard = () => {};
        parts()[0].click();
        parts()[2].click();
        assert.equal(window.eval('playheadCue').card_id, 5);
        assert.equal(rail.classList.contains('is-open'), false);
    });

    test('a tap anywhere else closes the open rail', () => {
        touchScreen(true);
        parts()[0].click();
        doc.getElementById('markdown-editor').dispatchEvent(new window.Event('pointerdown', { bubbles: true }));
        assert.equal(rail.classList.contains('is-open'), false);
    });

    test('a tap inside the open rail does not close it before the press lands', () => {
        touchScreen(true);
        parts()[0].click();
        parts()[1].dispatchEvent(new window.Event('pointerdown', { bubbles: true }));
        assert.equal(rail.classList.contains('is-open'), true);
    });

    describe('styles', () => {
        const css = fs.readFileSync(path.join(__dirname, '../../app/static/css/storyboard.css'), 'utf8');
        const block = css.slice(css.indexOf('/* Time rail'), css.indexOf('/* Filmstrip'));

        test('rests at 6px and takes no more room when it grows', () => {
            assert.match(block, /\.time-rail \{[^}]*height: 6px/);
            assert.match(block, /\.time-rail-track \{[^}]*position: absolute/);
        });

        test('grows under a pointer only where there is one to hover with', () => {
            const hover = block.slice(block.indexOf('@media (hover: hover)'), block.indexOf('@media (hover: none)'));
            assert.match(hover, /\.time-rail:hover \.time-rail-track/);
            assert.equal(block.slice(0, block.indexOf('@media (hover: hover)')).includes(':hover'), false);
        });

        test('grows on keyboard focus and when tapped open', () => {
            assert.match(block, /\.time-rail:focus-within \.time-rail-track,\s*\.time-rail\.is-open \.time-rail-track/);
        });

        test('has a bigger tap target on a touch screen and respects reduced motion', () => {
            assert.match(block, /@media \(hover: none\) \{\s*\.time-rail::before/);
            assert.match(block, /prefers-reduced-motion/);
        });
    });
});
