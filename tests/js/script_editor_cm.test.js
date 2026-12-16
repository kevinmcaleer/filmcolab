// The new script editor (script_editor_cm.js): what each line is drawn as,
// and the stand-in that lets the page treat CodeMirror as its textarea
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadPage, readStaticScript } = require('./helpers');

const { scriptLineKinds } = require('../../app/static/js/script_editor_cm.js');

describe('script line kinds', () => {
    test('each element is known, with how much markdown starts it', () => {
        const script = '### Hook\n// Beat: Hook\n! MCU\n## Cold open\n@KEV\n(to camera)\nHello.\n\n---\n// a note\nAfter.';
        const kinds = scriptLineKinds(script).map(({ kind, marker }) => `${kind}:${marker}`);
        assert.deepEqual(kinds, [
            'scene:4', 'beat:9', 'shot:2', 'title:3', 'cue:1', 'aside:1', 'dialogue:0', 'blank:0', 'rule:3', 'comment:0', 'text:0',
        ]);
    });

    test('sections and beats are numbered, and a line before a shot is an error', () => {
        const kinds = scriptLineKinds('### One\nloose\n! A\n### Two\n// Beat: Stakes');
        assert.equal(kinds[0].number, 1);
        assert.equal(kinds[1].kind, 'error');
        assert.equal(kinds[3].number, 2);
        assert.deepEqual([kinds[4].kind, kinds[4].beat, kinds[4].number], ['beat', 'Stakes', 1]);
    });
});

describe('the textarea stand-in', () => {
    const vendor = fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'static', 'vendor', 'codemirror.js'), 'utf8');

    const open = async () => {
        const window = await loadPage({
            template: 'storyboard_detail.html',
            scripts: ['script_editor_cm.js'],
            setup: (w) => {
                // jsdom has no layout or frames; CodeMirror only needs these to exist
                w.requestAnimationFrame = (callback) => setTimeout(callback, 0);
                w.cancelAnimationFrame = (id) => clearTimeout(id);
                w.document.createRange().constructor.prototype.getClientRects = () => [];
                w.document.createRange().constructor.prototype.getBoundingClientRect = () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 });
                const script = w.document.createElement('script');
                script.textContent = vendor;
                w.document.head.appendChild(script);
            },
        });
        window.document.getElementById('markdown-editor').value = '### Hook\n! MCU\nHello.';
        assert.equal(await window.upgradeScriptEditor(), true);
        return window;
    };

    test('takes the id and answers like a textarea', async () => {
        const window = await open();
        const editor = window.document.getElementById('markdown-editor');
        assert.ok(editor.cmView);
        assert.equal(editor.tagName, 'DIV');
        assert.equal(editor.value, '### Hook\n! MCU\nHello.');
        editor.setSelectionRange(4, 8);
        assert.deepEqual([editor.selectionStart, editor.selectionEnd], [4, 8]);
        editor.setRangeText('Intro', 4, 8, 'end');
        assert.equal(editor.value, '### Intro\n! MCU\nHello.');
        assert.deepEqual([editor.selectionStart, editor.selectionEnd], [9, 9]);
        editor.value = 'New';
        assert.equal(editor.value, 'New');
        editor.readOnly = true;
        assert.equal(editor.readOnly, true);
        assert.equal(editor.cmView.state.readOnly, true);
    });

    test("the page's own edits fire no input; typing for it does", async () => {
        const window = await open();
        const editor = window.document.getElementById('markdown-editor');
        const seen = [];
        editor.addEventListener('input', (event) => seen.push(event.type));
        editor.setRangeText('X', 0, 0);
        await new Promise((resolve) => setTimeout(resolve, 0));
        assert.deepEqual(seen, []);
        editor.focus();
        editor.setSelectionRange(0, 0);
        assert.equal(window.document.execCommand('insertText', false, 'Y'), true);
        assert.deepEqual(seen, ['input']);
        assert.ok(editor.value.startsWith('YX'));
    });

    test('keys reach the page before the editor', async () => {
        const window = await open();
        const editor = window.document.getElementById('markdown-editor');
        let heard = false;
        editor.addEventListener('keydown', (event) => {
            heard = true;
            event.preventDefault();
        });
        editor.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        assert.equal(heard, true);
        assert.equal(editor.value, '### Hook\n! MCU\nHello.');
    });

    test('is a script the page can read', () => {
        assert.match(readStaticScript('script_editor_cm.js'), /function upgradeScriptEditor/);
    });
});
