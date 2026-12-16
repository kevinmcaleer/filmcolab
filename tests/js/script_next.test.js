const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { loadStoryboardPage } = require('./storyboard_page');

const SCRIPT = [
    '// Title: Walking Duck robot', // 0
    '',                             // 1
    '### Hook',                     // 2
    '',                             // 3
    '! MCU',                        // 4
    '',                             // 5
    '@KEVIN',                       // 6
    '(to camera)',                  // 7
    "This robot won't stop shaking.", // 8
    '',                             // 9
    'It walks into the wall.',      // 10
    '',                             // 11
].join('\n');
const lineStart = (line) => SCRIPT.split('\n').slice(0, line).reduce((sum, l) => sum + l.length + 1, 0);
const lineEnd = (line) => lineStart(line) + SCRIPT.split('\n')[line].length;

describe('what each script line is (#580)', () => {
    let window;
    beforeEach(async () => { ({ window } = await loadStoryboardPage()); });

    test('reads each line on its own', () => {
        const kinds = ['', '### Hook', '## Cold open', '! MCU', '// note', '>> CUT TO:', '---', '@KEVIN', '(quietly)', 'Words.', '@KEV waves.']
            .map(line => window.scriptLineKind(line));
        assert.deepEqual(kinds, ['blank', 'scene', 'shot-title', 'shot', 'comment', 'transition', 'separator', 'character', 'parenthetical', 'text', 'text']);
    });

    test('tells dialogue under a cue from action after a blank line', () => {
        const lines = SCRIPT.split('\n');
        const at = (index) => ({ ...window.scriptElementAt(lines, index) });
        assert.deepEqual(at(6), { kind: 'character', speaker: 'KEVIN' });
        assert.deepEqual(at(7), { kind: 'parenthetical', speaker: 'KEVIN' });
        assert.deepEqual(at(8), { kind: 'dialogue', speaker: 'KEVIN' });
        assert.deepEqual(at(10), { kind: 'action', speaker: null });
    });

    test('a blank line follows the element above it, past comments', () => {
        const lines = SCRIPT.split('\n');
        assert.equal(window.scriptElementBefore(lines, 1).kind, 'start');
        assert.equal(window.scriptElementBefore(lines, 3).kind, 'scene');
        assert.equal(window.scriptElementBefore(lines, 5).kind, 'shot');
        assert.equal(window.scriptElementBefore(lines, 9).kind, 'dialogue');
    });
});

describe('what Tab offers (#580)', () => {
    let window;
    beforeEach(async () => { ({ window } = await loadStoryboardPage()); });
    const offered = (window, caret, options = { style: 'youtube', characters: ['Kevin', 'Sam'] }) => {
        const next = window.tabNextAt(SCRIPT, caret, caret, options);
        return next && { hint: next.hint, labels: Array.from(next.commands, c => c.label), blankLine: next.blankLine };
    };

    test('after a section, the shot types', () => {
        assert.deepEqual(offered(window, lineStart(3)), {
            hint: 'shot', blankLine: true,
            labels: ['Talking head', 'Screen recording', 'B-roll', 'Top-down', 'Close-up', 'Other shot'],
        });
        // A film script offers film shots
        const film = offered(window, lineStart(3), { style: 'film', characters: [] });
        assert.deepEqual(film.labels, ['Wide shot', 'Medium shot', 'Close-up', 'Over the shoulder', 'Other shot']);
    });

    test('after a shot, who speaks or action', () => {
        assert.deepEqual(offered(window, lineStart(5)).labels, ['KEVIN', 'SAM', 'Action', 'New presenter']);
    });

    test('at the end of a cue, just the dialogue line', () => {
        assert.deepEqual(offered(window, lineEnd(6)), { hint: 'dialogue', labels: ['Dialogue'], blankLine: false });
    });

    test('after dialogue, the other speaker first, then action, a shot or a section', () => {
        assert.deepEqual(offered(window, lineStart(9)).labels, ['SAM', 'KEVIN', 'Action', 'New shot', 'New section']);
    });

    test('at the top of an empty script, a section or scene heading', () => {
        assert.deepEqual(Array.from(window.tabNextAt('', 0, 0, { style: 'youtube' }).commands, c => c.label), ['Section']);
        assert.deepEqual(Array.from(window.tabNextAt('', 0, 0, { style: 'film' }).commands, c => c.label), ['Scene heading']);
    });

    test('a selection or a caret inside words leaves Tab alone', () => {
        assert.equal(window.tabNextAt(SCRIPT, lineStart(8), lineEnd(8), {}), null);
        assert.equal(window.tabNextAt(SCRIPT, lineStart(8) + 3, lineStart(8) + 3, {}), null);
        assert.equal(window.tabNextAt(SCRIPT, lineEnd(0), lineEnd(0), {}), null);
    });
});

describe('Tab in the script editor (#580)', () => {
    let window;
    let doc;
    let editor;
    const press = (key, init = {}) => {
        const event = new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
        editor.dispatchEvent(event);
        return event;
    };
    const menuLabels = () => [...doc.querySelectorAll('.slash-menu:not([hidden]) .slash-menu-item')].map(el => el.firstChild.nextSibling.textContent);
    beforeEach(async () => {
        ({ window } = await loadStoryboardPage());
        doc = window.document;
        window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
        editor = doc.getElementById('markdown-editor');
        window.initializeSlashMenus();
        window.initScriptNext();
        editor.focus();
    });

    test('with one thing to write, Tab writes it', () => {
        editor.value = '@KEVIN';
        editor.setSelectionRange(6, 6);
        const event = press('Tab');
        assert.equal(event.defaultPrevented, true);
        assert.equal(editor.value, '@KEVIN\n');
        assert.equal(editor.selectionStart, 7);
    });

    test('with several, Tab opens a numbered list and a number picks', () => {
        editor.value = '### Hook\n\n';
        editor.setSelectionRange(10, 10);
        press('Tab');
        assert.deepEqual(menuLabels().slice(0, 2), ['Wide shot', 'Medium shot']);
        assert.equal(doc.querySelector('.slash-menu .slash-menu-title').textContent, 'Shot type');
        const pick = press('3');
        assert.equal(pick.defaultPrevented, true);
        assert.equal(editor.value, '### Hook\n\n! CLOSE-UP\n\n');
        assert.deepEqual(menuLabels(), []);
    });

    test('New shot leads on to the shot types', () => {
        editor.value = '### Hook\n\n! MCU\n\nIt walks.';
        editor.setSelectionRange(editor.value.length, editor.value.length);
        press('Tab');
        const newShot = menuLabels().indexOf('New shot') + 1;
        press(String(newShot));
        assert.equal(editor.value, '### Hook\n\n! MCU\n\nIt walks.\n\n');
        assert.equal(doc.querySelector('.slash-menu .slash-menu-title').textContent, 'Shot type');
        press('Enter');
        assert.equal(editor.value, '### Hook\n\n! MCU\n\nIt walks.\n\n! WIDE SHOT\n\n');
    });

    test('Tab inside a line, with Shift, or on a phone is left alone', async () => {
        editor.value = 'It walks.';
        editor.setSelectionRange(3, 3);
        assert.equal(press('Tab').defaultPrevented, false);
        editor.setSelectionRange(9, 9);
        assert.equal(press('Tab', { shiftKey: true }).defaultPrevented, false);
        const phone = await loadStoryboardPage();
        phone.window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
        phone.window.initScriptNext();
        assert.equal(phone.window.document.getElementById('markdown-editor').dataset.tabNext, undefined);
    });

    test('a name from the list has its dialogue straight under it, even where the browser types a line break twice', () => {
        // Safari types a line break at the end of a line as two
        doc.execCommand = (command, showUi, text) => {
            const at = editor.selectionStart;
            editor.setRangeText(text.replace(/\n$/, '\n\n'), at, editor.selectionEnd, 'end');
            return true;
        };
        editor.value = '### Hook\n\n! MCU\n\n@KEVIN\nHi.\n\n';
        editor.setSelectionRange(editor.value.length, editor.value.length);
        press('Tab');
        assert.equal(menuLabels()[0], 'KEVIN');
        press('1');
        assert.equal(editor.value, '### Hook\n\n! MCU\n\n@KEVIN\nHi.\n\n@KEVIN\n');
        assert.equal(editor.selectionStart, editor.value.length);
    });

    test('an empty line shows a faint hint of what Tab offers', () => {
        window.eval('measureEditorLineTop = () => 0');
        editor.value = '### Hook\n\n';
        editor.setSelectionRange(10, 10);
        window.updateTabHint();
        const hint = doc.querySelector('.editor-highlight-wrapper .script-tab-hint');
        assert.equal(hint.hidden, false);
        assert.equal(hint.textContent, 'Tab shot');
        assert.equal(hint.getAttribute('aria-hidden'), 'true');
        editor.value = '### Hook';
        editor.setSelectionRange(8, 8);
        window.updateTabHint();
        assert.equal(hint.hidden, true);
    });
});
