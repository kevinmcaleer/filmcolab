const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { loadStoryboardPage } = require('./storyboard_page');

const commandById = (window, id) => window.eval('SLASH_COMMANDS').find(c => c.id === id);

describe('filterSlashCommands', () => {
    let window;
    beforeEach(async () => { ({ window } = await loadStoryboardPage()); });
    // Arrays from the page's realm are copied so deepEqual compares values only
    const labels = (query, commands) => Array.from(window.filterSlashCommands(query, commands), c => c.label);

    test('offers every md2script element for an empty query', () => {
        assert.deepEqual(labels(''), Array.from(window.eval('SLASH_COMMANDS'), c => c.label));
        for (const label of ['Scene heading', 'Shot', 'Action', 'Dialogue', 'Parenthetical', 'Comment', 'Transition']) {
            assert.ok(labels('').includes(label), label);
        }
    });

    test('ranks a label prefix first', () => {
        assert.equal(labels('sh')[0], 'Shot');
        assert.equal(labels('dia')[0], 'Dialogue');
    });

    test('finds commands by keyword and by their md2script marker', () => {
        assert.equal(labels('int')[0], 'Scene heading');
        assert.equal(labels('@')[0], 'Dialogue');
        assert.equal(labels('!')[0], 'Shot');
        assert.equal(labels('parenthesis')[0], 'Parenthetical');
        assert.ok(labels('dialog').includes('Dialogue'));
    });

    test('returns nothing when nothing matches', () => {
        assert.deepEqual(labels('zzz'), []);
    });

    test('finds a character dialogue command by name', () => {
        const commands = [...window.eval('SLASH_COMMANDS'), window.characterSlashCommand('Kev')];
        assert.equal(labels('kev', commands)[0], 'Dialogue: KEV');
    });
});

describe('slashCommandEdit', () => {
    let window;
    beforeEach(async () => { ({ window } = await loadStoryboardPage()); });
    const apply = (text, id, from, to = text.length) => {
        const command = typeof id === 'string' ? commandById(window, id) : id;
        const edit = window.slashCommandEdit(text, command, from, to);
        const result = text.slice(0, edit.from) + edit.insert + text.slice(edit.to);
        return { result, selected: result.slice(edit.selectionStart, edit.selectionEnd), edit };
    };

    test('replaces "/query" with a scene heading and selects its placeholder', () => {
        const { result, selected } = apply('/sce', 'scene', 0);
        assert.equal(result, '### INT. LOCATION - DAY');
        assert.equal(selected, 'INT. LOCATION - DAY');
    });

    test('inserts a shot marker, the syntax the parser reads as a shot', () => {
        const { result, selected } = apply('### A\n\n/', 'shot', 7);
        assert.equal(result, '### A\n\n! WIDE SHOT');
        assert.equal(selected, 'WIDE SHOT');
    });

    test('adds a blank line above an element that needs one to end the dialogue', () => {
        const { result } = apply('@KEV\nHello.\n/', 'action', 12);
        assert.equal(result, '@KEV\nHello.\n\nDescribe what happens.');
    });

    test('keeps a parenthetical inside the dialogue block', () => {
        const { result, selected } = apply('@KEV\n/', 'parenthetical', 5);
        assert.equal(result, '@KEV\n(quietly)\n');
        assert.equal(selected, 'quietly');
    });

    test('starts dialogue with a character cue and a line for the speech', () => {
        const { result, selected } = apply('/', 'dialogue', 0);
        assert.equal(result, '@CHARACTER\n');
        assert.equal(selected, 'CHARACTER');
    });

    test('puts the cursor after a comment marker when there is no placeholder', () => {
        const { result, edit } = apply('Action.\n/', 'comment', 8);
        assert.equal(result, 'Action.\n// ');
        assert.equal(edit.selectionStart, edit.selectionEnd);
        assert.equal(edit.selectionStart, result.length);
    });

    test('moves a block element to its own line when typed mid-line', () => {
        assert.equal(apply('Kev walks in. /', 'comment', 14).result, 'Kev walks in. \n// ');
        assert.equal(apply('Kev walks in. /', 'shot', 14).result, 'Kev walks in. \n\n! WIDE SHOT');
    });

    test('writes a character dialogue command with the cursor on the speech line', () => {
        const { result, edit } = apply('/kev', window.characterSlashCommand('Kev'), 0);
        assert.equal(result, '@KEV\n');
        assert.equal(edit.selectionStart, result.length);
    });

    test('keeps the text after the query', () => {
        assert.equal(apply('/tra\nMore.', 'transition', 0, 4).result, '>> CUT TO:\nMore.');
    });
});

describe('nextSlashMenuState', () => {
    let window;
    beforeEach(async () => { ({ window } = await loadStoryboardPage()); });
    const menu = { from: 0, query: '', selected: 2 };
    const next = (text, caret) => window.nextSlashMenuState(menu, text, caret, caret, window.eval('SLASH_COMMANDS'));

    test('tracks the query typed after the slash', () => {
        assert.deepEqual({ ...next('/sh', 3) }, { from: 0, query: 'sh', selected: 0 });
    });

    test('keeps the selection while the query is unchanged', () => {
        assert.equal(next('/', 1).selected, 2);
    });

    test('closes when the slash is deleted, the caret leaves or a line ends', () => {
        assert.equal(next('', 0), null);
        assert.equal(next('/sh', 0), null);
        assert.equal(next('/sh\n', 4), null);
    });

    test('closes after a space when nothing matches', () => {
        assert.equal(next('/and so ', 8), null);
        assert.ok(next('/scene ', 7));
    });

    test('only opens at the start of a line or after a space', () => {
        assert.equal(window.slashAllowed('/', 0), true);
        assert.equal(window.slashAllowed('a /', 2), true);
        assert.equal(window.slashAllowed('a\n/', 2), true);
        assert.equal(window.slashAllowed('https:/', 6), false);
    });
});

describe('slash menu in the script editor', () => {
    let window;
    let editor;
    beforeEach(async () => {
        ({ window } = await loadStoryboardPage());
        window.eval("characters = [{ id: 1, name: 'Kev' }]");
        window.initializeMarkdownEditor();
        editor = window.document.getElementById('markdown-editor');
        editor.focus();
    });

    const type = (text) => {
        for (const ch of text) {
            const at = editor.selectionStart;
            editor.setRangeText(ch, at, editor.selectionEnd, 'end');
            editor.dispatchEvent(new window.InputEvent('input', { bubbles: true, inputType: 'insertText', data: ch }));
        }
    };
    const key = (name) => {
        const event = new window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
        editor.dispatchEvent(event);
        return event;
    };
    const menu = () => window.document.querySelector('.slash-menu');
    const options = () => [...menu().querySelectorAll('.slash-menu-item')].map(el => el.textContent);
    const selectedOption = () => menu().querySelector('[aria-selected="true"]').textContent;

    test('opens on "/" at the start of a line and lists the elements and characters', () => {
        editor.value = '';
        type('/');
        assert.equal(menu().hidden, false);
        assert.equal(options()[0], 'Scene heading');
        assert.ok(options().includes('Dialogue: KEV'));
        assert.ok(menu().querySelectorAll('.slash-menu-divider').length > 0);
    });

    test('does not open on a slash inside a word', () => {
        editor.value = '';
        type('and/or');
        assert.equal(menu().hidden, true);
    });

    test('filters as you type, moves with the arrows and inserts on Enter', () => {
        editor.value = '';
        type('/s');
        assert.equal(selectedOption(), 'Scene heading');
        assert.equal(key('ArrowDown').defaultPrevented, true);
        assert.equal(selectedOption(), 'Shot');
        assert.equal(key('Enter').defaultPrevented, true);
        assert.equal(editor.value, '! WIDE SHOT');
        assert.equal(editor.value.slice(editor.selectionStart, editor.selectionEnd), 'WIDE SHOT');
        assert.equal(menu().hidden, true);
    });

    test('Tab picks a character, ready for their line', () => {
        editor.value = '! WIDE\n\n';
        editor.setSelectionRange(8, 8);
        type('/kev');
        key('Tab');
        assert.equal(editor.value, '! WIDE\n\n@KEV\n');
        assert.equal(editor.selectionStart, editor.value.length);
    });

    test('Escape closes the menu and leaves the text', () => {
        editor.value = '';
        type('/co');
        assert.equal(key('Escape').defaultPrevented, true);
        assert.equal(menu().hidden, true);
        assert.equal(editor.value, '/co');
        assert.equal(key('Enter').defaultPrevented, false);
    });

    test('clicking an item inserts it', () => {
        editor.value = '';
        type('/par');
        menu().querySelector('.slash-menu-item').click();
        assert.equal(editor.value, '(quietly)\n');
    });

    test('also works in the card editor script field', () => {
        const field = window.document.getElementById('card-content');
        assert.equal(field.dataset.slashMenu, 'on');
    });
});
