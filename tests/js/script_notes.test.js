// Notes kept in the script as `//` lines under `// Notes` (issue #27)
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { scriptNotes, withScriptNotes, withNotesAtEnd, notesLines } = require('../../app/static/js/script_props.js');
const { loadStoryboardPage } = require('./storyboard_page');

const SCRIPT = '// Title: Robot arm\n\n### Hook\n\n! WIDE\n\nThis arm cost under 30 pounds.\n';

describe('notes in the script', () => {
    test('a script without notes has none', () => {
        assert.equal(scriptNotes(SCRIPT), '');
        assert.equal(scriptNotes(''), '');
    });

    test('notes go at the end of the script, after a blank line', () => {
        const text = withScriptNotes(SCRIPT, '- Mention the kit\n\n- Sponsor read');
        assert.equal(text, '// Title: Robot arm\n\n### Hook\n\n! WIDE\n\nThis arm cost under 30 pounds.\n\n// Notes\n// - Mention the kit\n//\n// - Sponsor read\n');
        assert.equal(scriptNotes(text), '- Mention the kit\n\n- Sponsor read');
    });

    test('notes in an empty script, and under a script that ends without a newline', () => {
        assert.equal(withScriptNotes('', 'One'), '// Notes\n// One\n');
        assert.equal(withScriptNotes('### Hook', 'One'), '### Hook\n\n// Notes\n// One\n');
        assert.equal(withScriptNotes('### Hook\n\n\n', 'One'), '### Hook\n\n// Notes\n// One\n');
    });

    test('notes written at the top move to the end once', () => {
        const top = '// Title: Robot arm\n\n// Notes\n// old\n\n### Hook\n\n! WIDE\nHi.\n';
        const moved = withNotesAtEnd(top);
        assert.equal(moved, '// Title: Robot arm\n\n### Hook\n\n! WIDE\nHi.\n\n// Notes\n// old\n');
        assert.equal(withNotesAtEnd(moved), moved);
        assert.equal(withNotesAtEnd(SCRIPT), SCRIPT);
    });

    test('changing the notes rewrites the block where it is', () => {
        const moved = '### Hook\n\n! WIDE\nHi.\n\n// Notes\n// old\n\n! CLOSE\nBye.\n';
        assert.equal(scriptNotes(moved), 'old');
        assert.equal(withScriptNotes(moved, 'new\n  indented'), '### Hook\n\n! WIDE\nHi.\n\n// Notes\n// new\n//   indented\n\n! CLOSE\nBye.\n');
        assert.equal(scriptNotes(withScriptNotes(moved, 'new\n  indented')), 'new\n  indented');
    });

    test('clearing the notes takes the block and its blank line out', () => {
        assert.equal(withScriptNotes(withScriptNotes(SCRIPT, 'Gone soon'), ''), '// Title: Robot arm\n\n### Hook\n\n! WIDE\n\nThis arm cost under 30 pounds.\n');
        assert.equal(withScriptNotes(SCRIPT, '   \n'), SCRIPT);
        assert.equal(withScriptNotes('### Hook\n\n// Notes\n// x\n', ''), '### Hook\n');
    });

    test('blank lines at either end are not kept; the heading is any case', () => {
        assert.deepEqual(notesLines('\n\nOne  \n\n'), ['// Notes', '// One']);
        assert.equal(scriptNotes('//   NOTES\n//One\n//\n'), 'One');
    });
});

describe('notes never become script', () => {
    test('no shot, no words and no time come from the notes', async () => {
        const { window } = await loadStoryboardPage();
        const withNotes = withScriptNotes(SCRIPT, 'Mention the kit\nDuration: 99\nNote: not a shot note');
        const plain = window.parseMarkdownToScenes(SCRIPT).cards;
        const parsed = window.parseMarkdownToScenes(withNotes).cards;
        assert.deepEqual(parsed.map(c => [c.type, c.title, c.content, c.duration]), plain.map(c => [c.type, c.title, c.content, c.duration]));
        assert.equal(window.countSpokenWords(withNotes), window.countSpokenWords(SCRIPT));
        assert.equal(window.insertMissingShotMarkers(withNotes).insertions.length, 0);
    });
});

describe('the Notes panel', () => {
    async function loadWithScript(script, storyboard = {}) {
        const { window, api } = await loadStoryboardPage();
        api.script = script;
        api.writeScript(script);
        window.eval('storyboard = ' + JSON.stringify({ id: 7, title: 'Test', can_edit: true, ...storyboard }));
        await window.loadCards(true);
        window.initializeNotesSave();
        return { window, api, doc: window.document, editor: window.document.getElementById('markdown-editor'), notes: window.document.getElementById('notes-textarea') };
    }

    test('shows the notes in the script', async () => {
        const { window, notes } = await loadWithScript(withScriptNotes(SCRIPT, 'Talk about servos'));
        window.loadNotes();
        assert.equal(notes.disabled, false);
        assert.equal(notes.value, 'Talk about servos');
    });

    test('typing a note writes it into the script and keeps your place there', async () => {
        const { window, editor, notes } = await loadWithScript(SCRIPT);
        window.loadNotes();
        const caret = editor.value.indexOf('under 30');
        editor.setSelectionRange(caret, caret);
        notes.focus();
        notes.value = 'Sponsor read';
        notes.dispatchEvent(new window.Event('input'));
        assert.equal(scriptNotes(editor.value), 'Sponsor read');
        assert.equal(editor.value.slice(editor.selectionStart, editor.selectionStart + 8), 'under 30');
        assert.equal(window.document.activeElement, notes);
        // It saves like typing in the script
        await new Promise(resolve => setTimeout(resolve, 1200));
    });

    test('typing in the script shows in the panel', async () => {
        const { window, editor, notes } = await loadWithScript(SCRIPT);
        window.loadNotes();
        editor.value = withScriptNotes(editor.value, 'From the script');
        editor.dispatchEvent(new window.Event('input', { bubbles: true }));
        assert.equal(notes.value, 'From the script');
    });

    test('waits for the script before it can be typed in', async () => {
        const { window } = await loadStoryboardPage();
        window.eval('savedScript = null');
        window.loadNotes();
        assert.equal(window.document.getElementById('notes-textarea').disabled, true);
        assert.equal(window.setScriptNotes('Lost'), false);
    });

    test('notes kept on the project before move into the script once', async () => {
        const { window, api, editor, notes } = await loadWithScript(SCRIPT, { notes: 'Old note' });
        window.loadNotes();
        assert.equal(scriptNotes(editor.value), 'Old note');
        assert.equal(notes.value, 'Old note');
        const cleared = api.requests.find(r => r.method === 'PUT' && r.endpoint === '/api/storyboards/7');
        assert.deepEqual(cleared.body, { notes: '' });
        window.loadNotes();
        assert.equal(scriptNotes(editor.value), 'Old note');
    });
});
