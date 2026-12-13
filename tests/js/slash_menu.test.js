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

    test('writes a character picked from the "@" list as a dialogue cue', () => {
        const { result, edit } = apply('Hello.\n@k', window.characterMentionCommand('Kev'), 7);
        assert.equal(result, 'Hello.\n\n@KEV\n');
        assert.equal(edit.selectionStart, result.length);
    });

    test('keeps a character picked mid-line as an inline mention', () => {
        assert.equal(apply('Kev waves at @s', window.characterMentionCommand('Sam'), 13).result, 'Kev waves at @SAM');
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
        assert.deepEqual({ ...next('/sh', 3) }, { trigger: '/', from: 0, query: 'sh', selected: 0 });
    });

    test('tracks the query typed after an "@"', () => {
        const at = { trigger: '@', from: 5, query: '', selected: 0 };
        const state = window.nextSlashMenuState(at, 'Hi.\n\n@ke', 8, 8, []);
        assert.deepEqual({ ...state }, { trigger: '@', from: 5, query: 'ke', selected: 0 });
        assert.equal(window.nextSlashMenuState(at, 'Hi.\n\n/ke', 8, 8, []), null);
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

    test('"@" lists the characters and filters as you type', () => {
        window.eval("characters = [{ id: 1, name: 'Kev' }, { id: 2, name: 'Sam' }, { id: 3, name: 'Kate' }]");
        editor.value = '';
        type('@');
        assert.equal(menu().hidden, false);
        assert.equal(menu().getAttribute('aria-label'), 'Choose a character');
        assert.deepEqual(options(), ['KEV', 'SAM', 'KATE']);
        type('k');
        assert.deepEqual(options(), ['KEV', 'KATE']);
        key('ArrowDown');
        key('Enter');
        assert.equal(editor.value, '@KATE\n');
        assert.equal(editor.selectionStart, editor.value.length);
    });

    test('"@" also offers dialogue cues already in the script', () => {
        editor.value = '@SAM (V.O.)\nHi.\n\n';
        editor.setSelectionRange(editor.value.length, editor.value.length);
        type('@');
        assert.deepEqual(options(), ['KEV', 'SAM']);
    });

    test('"@" hides when no character matches, so a new name can be typed', () => {
        editor.value = '';
        type('@zo');
        assert.equal(menu().hidden, true);
        assert.equal(key('Enter').defaultPrevented, false);
        assert.equal(editor.value, '@zo');
    });

    test('"@" stays plain text inside a word or with no characters', () => {
        editor.value = '';
        type('me@kev');
        assert.equal(menu().hidden, true);
        window.eval('characters = []');
        editor.value = '';
        type('@');
        assert.equal(menu().hidden, true);
    });

    test('Dialogue from the "/" menu opens the character list', () => {
        editor.value = 'Kev walks in.\n';
        editor.setSelectionRange(editor.value.length, editor.value.length);
        type('/dia');
        key('Enter');
        assert.equal(editor.value, 'Kev walks in.\n\n@');
        assert.equal(menu().hidden, false);
        assert.deepEqual(options(), ['KEV']);
        key('Enter');
        assert.equal(editor.value, 'Kev walks in.\n\n@KEV\n');
    });

    test('Dialogue keeps its placeholder when there are no characters', () => {
        window.eval('characters = []');
        editor.value = '';
        type('/dia');
        key('Enter');
        assert.equal(editor.value, '@CHARACTER\n');
        assert.equal(menu().hidden, true);
    });

    test('also works in the card editor script field', () => {
        const field = window.document.getElementById('card-content');
        assert.equal(field.dataset.slashMenu, 'on');
    });
});

describe('saving while the "/" menu is open', () => {
    let window;
    let api;
    let editor;
    beforeEach(async () => {
        ({ window, api } = await loadStoryboardPage());
        window.eval("storyboard = { id: 7, title: 'Test' }");
        window.initializeMarkdownEditor();
        editor = window.document.getElementById('markdown-editor');
        editor.focus();
    });

    const wait = (ms) => new Promise(resolve => window.setTimeout(resolve, ms));
    const saves = () => api.requests.filter(r => r.method === 'PUT' && r.endpoint.endsWith('/markdown'));

    test('waits for the menu to close, so no "! SHOT" line appears above the "/"', async () => {
        editor.value = '### Intro\n\n';
        editor.setSelectionRange(editor.value.length, editor.value.length);
        editor.setRangeText('/', editor.selectionStart, editor.selectionEnd, 'end');
        editor.dispatchEvent(new window.InputEvent('input', { bubbles: true, inputType: 'insertText', data: '/' }));
        assert.equal(window.document.querySelector('.slash-menu').hidden, false);

        await wait(1300);
        assert.equal(editor.value, '### Intro\n\n/');
        assert.equal(saves().length, 0);

        // Escape leaves the "/" as text, which is then saved
        editor.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        await wait(1300);
        assert.equal(saves().length, 1);
    });
});
