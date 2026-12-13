// Undo and redo in the script that survive other people's changes (issue #299)
const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { ScriptHistory, scriptSplice, SCRIPT_UNDO_PAUSE_MS } = require('../../app/static/js/script_history.js');
const { loadStoryboardPage } = require('./storyboard_page');

describe('scriptSplice', () => {
    test('finds the replaced part', () => {
        assert.deepEqual(scriptSplice('abcdef', 'abXYef'), { at: 2, removed: 'cd', inserted: 'XY' });
    });

    test('is null when nothing changed', () => {
        assert.equal(scriptSplice('same', 'same'), null);
    });
});

describe('ScriptHistory', () => {
    let history;
    let now;
    // Types `text` one key at a time at `at`, with no pause
    const type = (at, text) => {
        for (const ch of text) {
            history.record(history.text.slice(0, at) + ch + history.text.slice(at), now);
            at++;
            now += 10;
        }
    };
    beforeEach(() => {
        history = new ScriptHistory();
        history.reset('Hello');
        now = 1000;
    });

    test('a burst of typing is one step', () => {
        type(5, ' there');
        assert.deepEqual(history.undo(), { text: 'Hello', caret: 5 });
        assert.equal(history.canUndo, false);
    });

    test('a pause starts a new step', () => {
        type(5, ' a');
        now += SCRIPT_UNDO_PAUSE_MS + 1;
        type(7, ' b');
        assert.equal(history.undo().text, 'Hello a');
        assert.equal(history.undo().text, 'Hello');
    });

    test('a new line starts a new step', () => {
        type(5, '\nNext');
        assert.equal(history.undo().text, 'Hello\n');
        assert.equal(history.undo().text, 'Hello');
    });

    test('backspacing into your typing is part of it', () => {
        type(5, ' abc');
        history.record('Hello ab', now);
        assert.equal(history.undoStack.length, 1);
        assert.equal(history.undo().text, 'Hello');
    });

    test('redo puts back what undo took', () => {
        type(5, '!');
        history.undo();
        assert.deepEqual(history.redo(), { text: 'Hello!', caret: 6 });
        assert.equal(history.canRedo, false);
    });

    test('a new edit clears redo', () => {
        type(5, '!');
        history.undo();
        now += SCRIPT_UNDO_PAUSE_MS + 1;
        type(5, '?');
        assert.equal(history.canRedo, false);
    });

    test("someone else's change above your typing moves it, and undo keeps theirs", () => {
        type(5, ' world');
        assert.equal(history.rebase('// Theirs\nHello world'), 0);
        assert.deepEqual(history.undo(), { text: '// Theirs\nHello', caret: 15 });
    });

    test("someone else's change below your typing leaves it where it is", () => {
        type(0, 'Oh. ');
        history.rebase('Oh. Hello\nTheirs');
        assert.equal(history.undo().text, 'Hello\nTheirs');
    });

    test('their change between two of your steps keeps both', () => {
        history.reset('A\n\nB');
        type(1, '1');
        now += SCRIPT_UNDO_PAUSE_MS + 1;
        type(5, '2');
        history.rebase('A1\nmid\nB2');
        assert.equal(history.undo().text, 'A1\nmid\nB');
        assert.equal(history.undo().text, 'A\nmid\nB');
    });

    test('their change over your typing drops it and everything older', () => {
        type(5, ' one');
        now += SCRIPT_UNDO_PAUSE_MS + 1;
        type(9, ' two');
        history.rebase('Hello onX two');
        assert.equal(history.canUndo, true);
        assert.equal(history.undo().text, 'Hello onX');
        assert.equal(history.canUndo, false);
    });

    test('their change clears redo', () => {
        type(5, '!');
        history.undo();
        history.rebase('Hello, you');
        assert.equal(history.canRedo, false);
    });
});

describe('undo in the script editor', () => {
    let window;
    let api;
    let editor;
    beforeEach(async () => {
        ({ window, api } = await loadStoryboardPage());
        editor = window.document.getElementById('markdown-editor');
        await window.initializeMarkdownEditor();
        await window.updateMarkdownFromCards({ force: true });
    });
    const typeAtEnd = (text) => {
        editor.setRangeText(text, editor.value.length, editor.value.length, 'end');
        editor.dispatchEvent(new window.Event('input', { bubbles: true }));
    };

    test("undo takes back your typing and keeps another person's change", async () => {
        const start = editor.value;
        // A comment: plain text would also get a `! SHOT` line when saved (#323)
        typeAtEnd('\n// My line');
        await window.flushScriptSave();
        api.script = '// From someone else\n' + editor.value;
        await window.updateMarkdownFromCards({ force: true });
        assert.ok(editor.value.startsWith('// From someone else\n'));

        window.scriptHistory('undo');
        assert.equal(editor.value, '// From someone else\n' + start);
        await window.flushScriptSave();
        assert.equal(api.script, editor.value);

        window.scriptHistory('redo');
        assert.equal(editor.value, '// From someone else\n' + start + '\n// My line');
    });

    test('Ctrl+Z and Ctrl+Shift+Z use the same history', () => {
        const start = editor.value;
        typeAtEnd('!');
        const key = (shiftKey) => editor.dispatchEvent(new window.KeyboardEvent('keydown', { key: shiftKey ? 'Z' : 'z', ctrlKey: true, shiftKey, bubbles: true, cancelable: true }));
        assert.equal(key(false), false);
        assert.equal(editor.value, start);
        key(true);
        assert.equal(editor.value, start + '!');
    });

    test('the buttons are off until there is something to undo or redo', () => {
        const undo = window.document.getElementById('script-undo');
        const redo = window.document.getElementById('script-redo');
        assert.equal(undo.disabled, true);
        assert.equal(redo.disabled, true);
        typeAtEnd('!');
        assert.equal(undo.disabled, false);
        window.scriptHistory('undo');
        assert.equal(undo.disabled, true);
        assert.equal(redo.disabled, false);
    });
});
