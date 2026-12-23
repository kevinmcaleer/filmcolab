const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadStoryboardPage } = require('./storyboard_page');
const { settle } = require('./helpers');

// Issue 393: an optional outline of sections and shots beside the script
describe('the outline beside the script', () => {
    let window;
    let doc;
    let outline;
    beforeEach(async () => {
        ({ window } = await loadStoryboardPage());
        doc = window.document;
        window.localStorage.clear();
        window.eval(`
            scenes = [
                { id: 1, title: 'Hook <i>', duration: 5, shots: [
                    { id: 2, card_type: 'shot', title: 'TALKING HEAD', camera_direction: 'TALKING HEAD', duration: 4, markdown_content: 'Hello there.' },
                    { id: 3, card_type: 'shot', title: '', camera_direction: 'CLOSE UP', markdown_content: 'Hi.' },
                ] },
                { id: 4, title: 'Outro', shots: [] },
                { id: 5, title: '', duration: 15, shots: [
                    { id: 6, card_type: 'shot', title: 'Wave', camera_direction: 'WIDE', duration: 15, markdown_content: 'Bye.' },
                ] },
            ];
            cards = flattenScenes(scenes);
            projectView = 'script';
        `);
        doc.getElementById('markdown-editor').value = '### Hook\n\n! TALKING HEAD\nHello there.\n\n! CLOSE UP\nHi.\n\n### Outro\n\n###\n\n## Wave\n! WIDE\nBye.\n';
        window.initScriptOutline();
        outline = doc.getElementById('script-outline');
    });

    const toggle = () => doc.getElementById('outline-toggle');
    const rows = () => [...outline.querySelectorAll('.outline-row')];
    const names = () => rows().map(r => r.querySelector('.outline-name').textContent);
    const key = (el, k, extra = {}) => el.dispatchEvent(new window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...extra }));
    const open = () => { toggle().click(); };

    test('is closed until asked for', () => {
        assert.equal(outline.hidden, true);
        assert.equal(toggle().getAttribute('aria-pressed'), 'false');
        assert.equal(toggle().textContent.trim(), 'Outline');
        assert.equal(toggle().getAttribute('aria-controls'), 'script-outline');
        assert.equal(doc.querySelector('.editor-content').classList.contains('outline-open'), false);
        // Closed, it draws nothing
        window.renderFilmstrip();
        assert.equal(rows().length, 0);
    });

    test('the button on the status line opens and closes it, and the choice is remembered', () => {
        open();
        assert.equal(outline.hidden, false);
        assert.equal(toggle().getAttribute('aria-pressed'), 'true');
        assert.ok(doc.querySelector('.editor-content').classList.contains('outline-open'));
        assert.equal(window.localStorage.getItem('filmcolab.outline'), 'open');
        open();
        assert.equal(outline.hidden, true);
        assert.equal(window.localStorage.getItem('filmcolab.outline'), 'closed');
    });

    test('opens by itself next time when it was left open', async () => {
        const again = await loadStoryboardPage();
        again.window.localStorage.setItem('filmcolab.outline', 'open');
        again.window.initScriptOutline();
        assert.equal(again.window.document.getElementById('script-outline').hidden, false);
    });

    test('stays closed on a narrow window even if it was left open', async () => {
        const again = await loadStoryboardPage();
        again.window.localStorage.setItem('filmcolab.outline', 'open');
        again.window.matchMedia = () => ({ matches: false });
        again.window.initScriptOutline();
        assert.equal(again.window.document.getElementById('script-outline').hidden, true);
        // The saved choice is kept for a wider window
        assert.equal(again.window.localStorage.getItem('filmcolab.outline'), 'open');
    });

    test('Alt+O opens it and moves to its tree, and closes it again', () => {
        key(doc.body, 'o', { code: 'KeyO', altKey: true });
        assert.equal(outline.hidden, false);
        assert.ok(doc.activeElement.classList.contains('outline-row'));
        key(doc.body, 'o', { code: 'KeyO', altKey: true });
        assert.equal(outline.hidden, true);
    });

    test('is a tree: a row for each section with its shots under it', () => {
        open();
        const tree = doc.getElementById('script-outline-tree');
        assert.equal(tree.getAttribute('role'), 'tree');
        assert.deepEqual(names(), ['Hook <i>', 'Talking head', 'Shot 2', 'Outro', 'Untitled', 'Wave']);
        assert.deepEqual(rows().map(r => r.getAttribute('aria-level')), ['1', '2', '2', '1', '1', '2']);
        assert.ok(rows().every(r => r.tagName === 'BUTTON' && r.getAttribute('role') === 'treeitem'));
        assert.deepEqual(rows().map(r => r.querySelector('.outline-time').textContent), ['0:07', '0:04', '0:03', '0:05', '0:15', '0:15']);
        // A section with shots can fold; one without has nothing to fold
        assert.deepEqual(rows().map(r => r.getAttribute('aria-expanded')), ['true', null, null, null, 'true', null]);
        // An empty section still has its list, so a shot can be dragged into it (issue 592)
        assert.equal(outline.querySelectorAll('ul[role="group"]').length, 3);
        assert.equal(outline.querySelector('.outline-section[data-scene-id="4"] ul[role="group"]').children.length, 0);
        assert.ok(outline.querySelector('.outline-section[data-scene-id="4"]').classList.contains('scene-colour-2'));
        assert.equal(doc.getElementById('script-outline-total').textContent, '0:27');
        // Names are text, never markup, and a row is named by its own text
        assert.equal(tree.querySelector('i:not(.bi)'), null);
        assert.ok(rows().every(r => !r.hasAttribute('aria-label')));
    });

    test('a section named in capitals is shown in sentence case', () => {
        window.eval(`scenes[1].title = 'GETTING THE WIRING RIGHT'; scenes[2].title = 'Servo bus jumpers';`);
        open();
        assert.deepEqual(names().filter((_, i) => [3, 4].includes(i)), ['Getting the wiring right', 'Servo bus jumpers']);
    });

    test('says so when the script has no sections yet', () => {
        window.eval('scenes = []; cards = [];');
        open();
        assert.equal(rows().length, 0);
        assert.equal(doc.getElementById('script-outline-empty').hidden, false);
        assert.equal(doc.getElementById('script-outline-total').textContent, '');
    });

    test('redraws as the script changes, without a save', () => {
        open();
        window.eval(`scenes[1].shots.push({ id: 9, card_type: 'shot', title: 'New one', camera_direction: 'WIDE', markdown_content: '' }); cards = flattenScenes(scenes);`);
        window.renderFilmstrip();
        assert.ok(names().includes('New one'));
        assert.equal(outline.querySelector('.outline-section-row[data-scene-id="4"]').getAttribute('aria-expanded'), 'true');
    });

    test('marks the row where the playhead is and follows it', () => {
        open();
        window.setPlayheadCue({ card_id: 3, line: 1 });
        const current = () => rows().filter(r => r.getAttribute('aria-current') === 'true');
        assert.deepEqual(current().map(r => r.dataset.cardId), ['3']);
        assert.ok(current()[0].classList.contains('is-current'));
        window.setPlayheadCue({ card_id: 4, line: -1 });
        assert.deepEqual(current().map(r => r.dataset.sceneId), ['4']);
    });

    test('a folded section is marked when the playhead is on one of its shots', () => {
        open();
        window.setPlayheadCue({ card_id: 3, line: -1 });
        outline.querySelector('.outline-section-row[data-scene-id="1"] .outline-chevron').click();
        assert.deepEqual(names(), ['Hook <i>', 'Outro', 'Untitled', 'Wave']);
        assert.equal(rows()[0].getAttribute('aria-expanded'), 'false');
        assert.equal(rows()[0].getAttribute('aria-current'), 'true');
        // Folding does not move the playhead
        assert.equal(window.eval('playheadCue').card_id, 3);
    });

    test('a press on a row moves the script and the playhead there', () => {
        open();
        const shown = [];
        window.scrollMarkdownToCard = (id) => shown.push(`card ${id}`);
        window.scrollMarkdownToScene = (id) => shown.push(`scene ${id}`);
        outline.querySelector('.outline-shot[data-card-id="6"]').click();
        assert.equal(window.eval('playheadCue').card_id, 6);
        outline.querySelector('.outline-section-row[data-scene-id="4"] .outline-name').click();
        assert.equal(window.eval('playheadCue').card_id, 4);
        assert.deepEqual(shown, ['card 6', 'scene 4']);
    });

    test('the arrow keys walk the tree, fold and unfold', () => {
        open();
        rows()[0].focus();
        key(rows()[0], 'ArrowDown');
        assert.equal(doc.activeElement, rows()[1]);
        assert.deepEqual(rows().map(r => r.tabIndex), [-1, 0, -1, -1, -1, -1]);
        // Left on a shot goes to its section; Left again folds it
        key(rows()[1], 'ArrowLeft');
        assert.equal(doc.activeElement, rows()[0]);
        key(rows()[0], 'ArrowLeft');
        assert.equal(rows()[0].getAttribute('aria-expanded'), 'false');
        assert.equal(doc.activeElement, rows()[0]);
        assert.equal(rows().length, 4);
        // Right unfolds, Right again goes to the first shot
        key(rows()[0], 'ArrowRight');
        assert.equal(rows()[0].getAttribute('aria-expanded'), 'true');
        key(rows()[0], 'ArrowRight');
        assert.equal(doc.activeElement, rows()[1]);
        key(rows()[1], 'End');
        assert.equal(doc.activeElement, rows()[5]);
        key(rows()[5], 'ArrowDown');
        assert.equal(doc.activeElement, rows()[5]);
        key(rows()[5], 'Home');
        assert.equal(doc.activeElement, rows()[0]);
    });

    test('keeps the focused row through a redraw', () => {
        open();
        rows()[3].focus();
        window.renderFilmstrip();
        assert.equal(doc.activeElement, rows()[3]);
    });

    test('moving a section in the outline sends the new order, as the storyboard does', async () => {
        const sent = [];
        window.flushScriptSave = async () => {};
        window.loadCards = async () => {};
        window.apiRequest = async (endpoint, options) => { sent.push([endpoint, options.method, JSON.parse(options.body)]); };
        await window.reorderScenes([4, 1, 5]);
        assert.equal(sent.length, 1);
        assert.match(sent[0][0], /\/scenes\/reorder$/);
        assert.equal(sent[0][1], 'PUT');
        assert.deepEqual(sent[0][2], { scene_order: [4, 1, 5] });
    });

    describe('styles', () => {
        const css = fs.readFileSync(path.join(__dirname, '../../app/static/css/storyboard.css'), 'utf8');

        test('sits over the left margin and the script keeps clear of it', () => {
            assert.match(css, /\.script-outline \{[^}]*position: absolute;[^}]*inset: 0 auto 0 0/);
            assert.match(css, /\.editor-content\.outline-open \.editor-highlight-wrapper \{\s*--script-gutter-left: max\(var\(--script-gutter\), 17\.5rem\)/);
            assert.match(css, /#markdown-editor\s*\{[^}]*padding: 1rem var\(--script-gutter-right, var\(--script-gutter\)\) 1rem var\(--script-gutter-left, var\(--script-gutter\)\)/);
            assert.match(css, /\.editor-highlight\s*\{[^}]*padding: 1rem var\(--script-gutter-right, var\(--script-gutter\)\) 1rem var\(--script-gutter-left, var\(--script-gutter\)\)/);
        });

        test('is not offered under 1100px', () => {
            assert.match(css, /@media \(max-width: 1099\.98px\) \{\s*\.script-outline,\s*\.outline-toggle \{\s*display: none/);
        });
    });
});

// Issue 592: sketching a video in the outline, written into the script
describe('writing in the outline', () => {
    let window;
    let doc;
    let api;
    let editor;
    const SCRIPT = '### Hook\n\n! TALKING HEAD\n\nHello there.\n\n! CLOSE UP\n\n## Bench\n\nHi.\n\n### Outro\n\n! WIDE\n\nBye.\n';
    beforeEach(async () => {
        ({ window, api } = await loadStoryboardPage());
        doc = window.document;
        window.localStorage.clear();
        editor = doc.getElementById('markdown-editor');
        editor.value = SCRIPT;
        await window.syncMarkdownToCardsRealtime();
        await window.loadCards(true);
        window.eval("projectView = 'script'");
        window.initScriptOutline();
        doc.getElementById('outline-toggle').click();
    });

    const outline = () => doc.getElementById('script-outline');
    const rows = () => [...outline().querySelectorAll('.outline-row')];
    const field = () => outline().querySelector('.outline-field');
    const key = (el, k, extra = {}) => el.dispatchEvent(new window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...extra }));
    const type = async (text, k = 'Enter', extra = {}) => {
        field().value = text;
        field().dispatchEvent(new window.Event('input', { bubbles: true }));
        key(field(), k, extra);
        for (let i = 0; i < 5; i++) await settle();
    };
    const shotRow = (group, shot) => outline().querySelector(`.outline-shot[data-group="${group}"][data-shot="${shot}"]`);
    const sectionRow = (group) => outline().querySelector(`.outline-section-row[data-group="${group}"]`);
    const keysShown = () => [...doc.querySelectorAll('#script-outline-keys > span')].filter(el => !el.hidden).map(el => el.textContent.trim());

    test('F2 renames a shot in place and writes its name line', async () => {
        key(shotRow(0, 0), 'F2');
        assert.equal(field().value, 'Talking head');
        assert.equal(field().getAttribute('aria-label'), 'Shot name');
        assert.equal(doc.activeElement, field());
        assert.deepEqual(keysShown(), ['Enter next', 'Esc stop']);
        await type('Robot on the desk', 'Escape');
        assert.equal(editor.value, SCRIPT, 'Esc keeps the script as it was');
        key(shotRow(0, 0), 'F2');
        await type('Robot on the desk');
        assert.match(editor.value, /! TALKING HEAD\n\n## Robot on the desk\n\nHello there\./);
        assert.equal(api.script, editor.value, 'and it is saved');
    });

    test('a double-click renames a section heading as written', async () => {
        sectionRow(1).dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true }));
        assert.equal(field().value, 'Outro');
        await type('Wrap up', 'Escape');
        sectionRow(1).dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true }));
        field().value = 'Wrap up';
        field().dispatchEvent(new window.Event('blur'));
        for (let i = 0; i < 5; i++) await settle();
        assert.match(editor.value, /### Wrap up\n\n! WIDE/);
    });

    test('Enter after a name starts the next shot, and names typed one after another become shots', async () => {
        key(shotRow(0, 0), 'F2');
        await type('Robot on the desk');
        // The new row sits after the one renamed
        assert.ok(field(), 'a new row is open');
        assert.equal(field().closest('li').previousElementSibling.querySelector('.outline-shot').dataset.shot, '0');
        assert.deepEqual(keysShown(), ['Enter next', 'Shift+Tab make it a section', 'Esc stop', 'Backspace on an empty name removes it']);
        await type('Parts laid out');
        await type('Printing');
        key(field(), 'Escape');
        await settle();
        assert.equal(field(), null);
        assert.match(editor.value, /Hello there\.\n\n! WIDE SHOT\n\n## Parts laid out\n\n! WIDE SHOT\n\n## Printing\n\n! CLOSE UP\n\n## Bench/);
        assert.deepEqual(Array.from(window.eval('scenes')[0].shots, s => s.title), ['Robot on the desk', 'Parts laid out', 'Printing', 'Bench']);
    });

    test('a new row is not in the script until it is named, and Esc or Backspace leaves nothing', async () => {
        sectionRow(1).querySelector('.outline-add').click();
        assert.ok(field());
        assert.equal(editor.value, SCRIPT);
        key(field(), 'Backspace');
        await settle();
        assert.equal(field(), null);
        assert.equal(editor.value, SCRIPT);
        // Enter on an empty name does nothing
        sectionRow(1).querySelector('.outline-add').click();
        await type('');
        assert.ok(field());
        assert.equal(editor.value, SCRIPT);
    });

    test('the + on a section adds a shot at its end', async () => {
        sectionRow(0).querySelector('.outline-add').click();
        await type('Close on the gripper', 'Escape');
        assert.equal(editor.value, SCRIPT, 'Esc drops what was typed');
        sectionRow(0).querySelector('.outline-add').click();
        await type('Close on the gripper');
        assert.match(editor.value, /Hi\.\n\n! WIDE SHOT\n\n## Close on the gripper\n\n### Outro/);
    });

    test('Add section types a new section at the end, then its shots', async () => {
        const add = doc.getElementById('outline-add-section');
        assert.equal(add.hidden, false);
        add.click();
        assert.equal(add.hidden, true, 'hidden while a name is typed');
        assert.equal(field().getAttribute('aria-label'), 'Scene heading');
        await type('Wiring');
        await type('Servo wiring');
        await type('Pico pinout');
        key(field(), 'Escape');
        await settle();
        assert.ok(editor.value.endsWith('Bye.\n\n### Wiring\n\n! WIDE SHOT\n\n## Servo wiring\n\n! WIDE SHOT\n\n## Pico pinout\n\n'));
        assert.deepEqual(Array.from(window.eval('scenes'), s => s.title), ['Hook', 'Outro', 'Wiring']);
    });

    test('Shift+Tab makes a new shot a section, taking the shots after it', async () => {
        key(shotRow(0, 0), 'F2');
        await type('Talking head');
        // Unchanged names are not written
        assert.equal(editor.value, SCRIPT);
        key(field(), 'Tab', { shiftKey: true });
        await settle();
        assert.equal(field().closest('.outline-editing').getAttribute('aria-level'), '1');
        assert.deepEqual(keysShown(), ['Enter next', 'Tab make it a shot', 'Esc stop', 'Backspace on an empty name removes it']);
        await type('What you need', 'Escape');
        key(shotRow(0, 0), 'F2');
        await type('Talking head');
        key(field(), 'Tab', { shiftKey: true });
        await type('What you need');
        key(field(), 'Escape');
        await settle();
        assert.match(editor.value, /Hello there\.\n\n### What you need\n\n! CLOSE UP\n\n## Bench/);
        assert.deepEqual(Array.from(window.eval('scenes'), s => [s.title, s.shots.length]), [['Hook', 1], ['What you need', 1], ['Outro', 1]]);
    });

    test('Tab makes a new section a shot again', async () => {
        doc.getElementById('outline-add-section').click();
        key(field(), 'Tab');
        await settle();
        assert.equal(field().getAttribute('aria-label'), 'Shot name');
        await type('Goodbye wave');
        key(field(), 'Escape');
        await settle();
        assert.match(editor.value, /Bye\.\n\n! WIDE SHOT\n\n## Goodbye wave\n/);
    });

    test('the field and what is typed in it survive a redraw', () => {
        key(shotRow(0, 1), 'F2');
        field().value = 'Bench wid';
        field().dispatchEvent(new window.Event('input', { bubbles: true }));
        window.renderFilmstrip();
        assert.equal(field().value, 'Bench wid');
        assert.equal(doc.activeElement, field());
    });

    test('a folded section opens to show a new shot', () => {
        outline().querySelector('.outline-section-row[data-group="0"] .outline-chevron').click();
        assert.equal(shotRow(0, 0), null);
        sectionRow(0).querySelector('.outline-add').click();
        assert.ok(field());
        assert.ok(shotRow(0, 0));
    });

    test('nothing can be written in a view-only project', () => {
        window.eval("storyboard = { ...(storyboard || {}), role: 'viewer' }");
        window.renderFilmstrip();
        assert.equal(outline().querySelector('.outline-add'), null);
        assert.equal(doc.getElementById('outline-add-section').hidden, true);
        key(shotRow(0, 0), 'F2');
        assert.equal(field(), null);
    });
});

describe('dragging in the outline', () => {
    let window;
    let editor;
    const SCRIPT = '### Hook\n\n! TALKING HEAD\n\nHello there.\n\n! CLOSE UP\n\nHi.\n\n### Outro\n\n! WIDE\n\nBye.\n';
    beforeEach(async () => {
        ({ window } = await loadStoryboardPage());
        editor = window.document.getElementById('markdown-editor');
        editor.value = SCRIPT;
        await window.syncMarkdownToCardsRealtime();
        await window.loadCards(true);
        window.initScriptOutline();
        window.document.getElementById('outline-toggle').click();
    });

    test('a shot dropped in another section moves there in the script', async () => {
        await window.moveOutlineShot(0, 1, 1, 1);
        assert.equal(editor.value, '### Hook\n\n! TALKING HEAD\n\nHello there.\n\n### Outro\n\n! WIDE\n\nBye.\n\n! CLOSE UP\n\nHi.\n');
        const shots = [...window.document.querySelectorAll('#script-outline .outline-shots[data-group="1"] .outline-shot')];
        assert.equal(shots.length, 2);
    });

    test('a section dropped above another moves with its shots, as one edit', async () => {
        window.noteScriptEdit(editor);
        await window.moveOutlineSection(1, 0);
        assert.match(editor.value, /^### Outro\n\n! WIDE\n\nBye\.\n\n### Hook/);
        window.scriptHistory('undo');
        assert.equal(editor.value, SCRIPT);
    });
});
