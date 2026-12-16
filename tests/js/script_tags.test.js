const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const {
    TAG_KINDS, TAG_STYLE_KINDS, readTagLine, scriptTags, tagMarks, tagAt, wordAt, tagNameFrom,
    addTag, removeTag, shotsTagging, tagKindsInUse, taggableLine,
} = require('../../app/static/js/script_tags.js');
const { loadStoryboardPage, STORYBOARD_ID } = require('./storyboard_page');

const SCRIPT = [
    '### Parts',                                         // 0
    '! TOP DOWN',                                        // 1
    'A Raspberry Pi Pico and two SG90 servos.',          // 2
    '// Part: SG90 servo',                               // 3
    '',                                                  // 4
    '### Build',                                         // 5
    '! CLOSE UP',                                        // 6
    'Kev pushes the servo in with a screwdriver.',       // 7
    '@KEV',                                              // 8
    'The SG90 servo clicks. Servos everywhere.',         // 9
    '',                                                  // 10
].join('\n');
const tinted = (text) => tagMarks(text).map(mark => [text.slice(mark.from, mark.to), mark.tag]);
const at = (text, words) => text.indexOf(words);

describe('tag lines (issue 361)', () => {
    test('every kind has a line word, and each style offers its own kinds', () => {
        assert.deepEqual(TAG_STYLE_KINDS.youtube, ['part', 'tool', 'software', 'prop']);
        assert.deepEqual(TAG_STYLE_KINDS.film, ['prop', 'wardrobe', 'vehicle', 'animal', 'set']);
        for (const kind of [...TAG_STYLE_KINDS.youtube, ...TAG_STYLE_KINDS.film]) assert.ok(TAG_KINDS[kind].word, kind);
        assert.equal(new Set(Object.values(TAG_KINDS).map(kind => kind.colour)).size, Object.keys(TAG_KINDS).length);
    });

    test('reads the kind and the names of a line, plural words and quantities too', () => {
        assert.deepEqual(readTagLine('// Part: Pico - https://example.com/pico').names.map(n => n.name), ['Pico']);
        const props = readTagLine('  // Props: tape, servo x4, 2 x mug');
        assert.equal(props.kind, 'prop');
        assert.deepEqual(props.names.map(n => n.name), ['tape', 'servo', 'mug']);
        assert.deepEqual(props.names.map(n => '  // Props: tape, servo x4, 2 x mug'.slice(n.from, n.to)), ['tape', 'servo', 'mug']);
        assert.equal(readTagLine('// Vehicles: white van').kind, 'vehicle');
        assert.equal(readTagLine('// Wardrobe: red raincoat').kind, 'wardrobe');
        assert.equal(readTagLine('// Note: bring tape'), null);
        assert.equal(readTagLine('Set: the table'), null);
    });

    test('lists a script\'s tags with their shots', () => {
        assert.deepEqual(scriptTags(SCRIPT), [{ name: 'SG90 servo', kind: 'part', shot: '1.1', line: 3 }]);
        assert.deepEqual(shotsTagging(`${SCRIPT}// part: sg90 servo\n`, 'SG90 Servo'), ['1.1', '2.1']);
    });
});

describe('lines that can hold tags (#581)', () => {
    test('action, dialogue and parentheticals can; structure lines cannot', () => {
        for (const line of ['Kev picks up the drill.', 'The servo clicks.', '(holds the crowbar)']) {
            assert.equal(taggableLine(line), true, line);
        }
        for (const line of ['! MCU', '### Hook', '## Cold open', '@KEV', '>> CUT TO:', '---', '// Prop: drill', '', '  ']) {
            assert.equal(taggableLine(line), false, line);
        }
    });
});

describe('tints on tagged words (issue 361)', () => {
    test('every place the script says a tagged name is tinted, plurals too', () => {
        assert.deepEqual(tinted(SCRIPT), [['SG90 servos', 'part'], ['SG90 servo', 'part'], ['SG90 servo', 'part']]);
    });

    test('a longer name wins, and a word inside another word is left alone', () => {
        const text = '! WIDE\nThe servo driver board and a servo. Servomotors hum.\n// Part: servo\n// Tool: servo driver board\n';
        assert.deepEqual(tinted(text), [['servo driver board', 'tool'], ['servo', 'part'], ['servo', 'part'], ['servo driver board', 'tool']]);
    });

    test('headings, shot lines, cues and other comments are not tinted', () => {
        const text = '### The van\n! VAN ARRIVES\n@VAN\n// B-roll: the van\nThe van stops.\n// Vehicle: van\n';
        assert.deepEqual(tinted(text), [['van', 'vehicle'], ['van', 'vehicle']]);
    });

    test('a script with no tags has no tints', () => {
        assert.deepEqual(tagMarks('### A\n! WIDE\nA van.\n'), []);
    });

    test('finds the tinted name under the caret, and the word there otherwise', () => {
        assert.equal(tagAt(SCRIPT, at(SCRIPT, 'SG90 servos') + 3).name, 'SG90 servo');
        assert.equal(tagAt(SCRIPT, at(SCRIPT, 'screwdriver') + 2), null);
        const word = wordAt(SCRIPT, at(SCRIPT, 'screwdriver') + 2);
        assert.equal(SCRIPT.slice(word.from, word.to), 'screwdriver');
        assert.equal(wordAt('a  b', 2), null);
    });

    test('the legend lists the kinds in use, the style\'s own first', () => {
        const text = '! WIDE\n// Wardrobe: coat\n// Part: Pico\n// Prop: mug\n';
        assert.deepEqual(tagKindsInUse(text, 'youtube'), ['part', 'prop', 'wardrobe']);
        assert.deepEqual(tagKindsInUse(text, 'film'), ['prop', 'wardrobe', 'part']);
        assert.deepEqual(tagKindsInUse('! WIDE\nWords.', 'film'), []);
    });
});

describe('tagging and untagging (issue 361)', () => {
    test('selected words become a name, without the punctuation around them', () => {
        assert.equal(tagNameFrom(' "crowbar", '), 'crowbar');
        assert.equal(tagNameFrom('walkie-talkie.'), 'walkie-talkie');
        assert.equal(tagNameFrom('two\nlines'), '');
        assert.equal(tagNameFrom('tape, glue'), '');
        assert.equal(tagNameFrom('   '), '');
    });

    test('a tag is a line after the words of the shot the selection is in', () => {
        const made = addTag(SCRIPT, at(SCRIPT, 'screwdriver'), 'screwdriver', 'tool');
        assert.equal(made.shot, '2.1');
        const lines = made.text.split('\n');
        assert.equal(lines[10], '// Tool: screwdriver');
        assert.equal(lines[9], 'The SG90 servo clicks. Servos everywhere.');
        assert.equal(lines.length, SCRIPT.split('\n').length + 1);
    });

    test('tagging the same words the same way again changes nothing', () => {
        assert.equal(addTag(SCRIPT, at(SCRIPT, 'SG90 servos'), 'sg90 servo', 'part'), null);
    });

    test('tagging them as another kind moves the tag in that shot only', () => {
        const both = addTag(SCRIPT, at(SCRIPT, 'The SG90'), 'SG90 servo', 'part').text;
        const moved = addTag(both, at(both, 'The SG90'), 'SG90 servo', 'tool').text;
        assert.deepEqual(scriptTags(moved).map(tag => [tag.kind, tag.shot]), [['part', '1.1'], ['tool', '2.1']]);
    });

    test('a name that shares a line is moved without the others', () => {
        const text = '! WIDE\nTape and glue.\n// Props: tape, glue x2\n';
        const moved = addTag(text, 3, 'tape', 'tool').text;
        assert.equal(moved, '! WIDE\nTape and glue.\n// Props: glue x2\n// Tool: tape\n');
    });

    test('words above the first shot cannot be tagged', () => {
        assert.deepEqual(addTag('// Title: Test\nSome words.\n! WIDE\n', 14, 'words', 'prop'), { error: 'no-shot' });
    });

    test('removing a tag in a shot leaves the other shots\' tags', () => {
        const both = addTag(SCRIPT, at(SCRIPT, 'The SG90'), 'SG90 servo', 'part').text;
        const taken = removeTag(both, 'sg90 servo', at(both, 'The SG90'));
        assert.deepEqual([taken.removed, taken.shots], [1, ['2.1']]);
        assert.equal(taken.text, SCRIPT);
        assert.equal(removeTag(SCRIPT, 'SG90 servo', at(SCRIPT, 'screwdriver')).removed, 0);
    });

    test('removing it everywhere takes every line', () => {
        const both = addTag(SCRIPT, at(SCRIPT, 'The SG90'), 'SG90 servo', 'part').text;
        const taken = removeTag(both, 'SG90 servo');
        assert.deepEqual([taken.removed, taken.shots], [2, ['1.1', '2.1']]);
        assert.deepEqual(scriptTags(taken.text), []);
    });
});

describe('tagging on the project page (issue 361)', () => {
    async function page({ role = 'owner', style = 'youtube', script = SCRIPT } = {}) {
        const { window } = await loadStoryboardPage();
        const doc = window.document;
        const flashes = [];
        window.showFlashMessage = (text, type) => flashes.push([type, text]);
        window.textareaCaretCoordinates = () => ({ top: 10, left: 10, height: 20 });
        const editor = doc.getElementById('markdown-editor');
        window.rewriteScriptText = async (transform) => {
            const text = transform(editor.value);
            if (text === null || text === undefined || text === editor.value) return false;
            editor.value = text;
            window.updateHighlight();
            return true;
        };
        window.eval(`storyboard = ${JSON.stringify({ id: STORYBOARD_ID, title: 'Robot arm', role, effective_writing_style: style })};`);
        window.localStorage.removeItem('filmcolab.tags');
        window.initScriptTags();
        editor.value = script;
        window.updateHighlight();
        const select = (words) => {
            editor.focus();
            const from = editor.value.indexOf(words);
            editor.setSelectionRange(from, from + words.length);
        };
        const settle = () => new Promise(resolve => setTimeout(resolve, 0));
        const menuItems = () => [...doc.querySelectorAll('#tag-menu .tag-menu-item')].map(el => el.textContent.replace(/\s+/g, ' ').trim());
        return { window, doc, editor, flashes, select, settle, menuItems, highlight: doc.getElementById('markdown-highlight') };
    }
    const altT = (window) => new window.KeyboardEvent('keydown', { key: 't', code: 'KeyT', altKey: true, bubbles: true, cancelable: true });

    test('tagged words are tinted in the script, and the legend names their kind', async () => {
        const { doc, highlight } = await page();
        assert.deepEqual([...highlight.querySelectorAll('.script-tag-part')].map(el => el.textContent), ['SG90 servos', 'SG90 servo', 'SG90 servo']);
        assert.equal(doc.getElementById('tags-toggle').hidden, false);
        assert.equal(doc.getElementById('tag-legend').textContent.trim(), 'Parts');
    });

    test('the Tags switch hides the tints and remembers it', async () => {
        const { window, doc, highlight } = await page();
        doc.getElementById('tags-toggle').click();
        assert.equal(highlight.querySelectorAll('.script-tag').length, 0);
        assert.equal(doc.getElementById('tags-toggle').getAttribute('aria-pressed'), 'false');
        assert.equal(doc.getElementById('tag-legend').hidden, true);
        assert.equal(window.localStorage.getItem('filmcolab.tags'), 'off');
        doc.getElementById('tags-toggle').click();
        assert.equal(highlight.querySelectorAll('.script-tag').length, 3);
    });

    test('a script with no tags shows neither the switch nor the legend', async () => {
        const { doc } = await page({ script: '### A\n! WIDE\nA van.\n' });
        assert.equal(doc.getElementById('tags-toggle').hidden, true);
        assert.equal(doc.getElementById('tag-legend').hidden, true);
    });

    test('selecting words offers Tag as, and Alt+T opens the menu of the style\'s kinds', async () => {
        const { window, doc, editor, select, menuItems } = await page();
        select('screwdriver');
        editor.dispatchEvent(new window.Event('select', { bubbles: true }));
        assert.equal(doc.getElementById('tag-chip').hidden, false);
        const key = altT(window);
        editor.dispatchEvent(key);
        assert.equal(key.defaultPrevented, true);
        assert.equal(doc.getElementById('tag-menu').hidden, false);
        assert.equal(doc.querySelector('.tag-menu-name').textContent, 'screwdriver');
        assert.deepEqual(menuItems(), ['Part 1', 'Tool 2', 'Software or file 3', 'Prop 4', 'New category…']);
        assert.equal(doc.getElementById('tag-chip').hidden, true);
    });

    test('a shot line, heading or character cue offers no Tag as (#581)', async () => {
        const { window, doc, editor, select } = await page();
        for (const words of ['CLOSE UP', 'Build', 'KEV']) {
            select(words);
            editor.dispatchEvent(new window.Event('select', { bubbles: true }));
            assert.equal(doc.getElementById('tag-chip').hidden, true, words);
            editor.dispatchEvent(altT(window));
            assert.notEqual(doc.getElementById('tag-menu')?.hidden, false, words);
        }
        // The name on a tag line is still offered, to change or remove it
        const onTagLine = editor.value.indexOf('// Part: SG90 servo') + '// Part: '.length;
        editor.setSelectionRange(onTagLine, onTagLine + 'SG90 servo'.length);
        editor.dispatchEvent(new window.Event('select', { bubbles: true }));
        assert.equal(doc.getElementById('tag-chip').hidden, false);
    });

    test('choosing a kind writes the line, tints the words and says so', async () => {
        const { window, doc, editor, select, settle, flashes, highlight } = await page();
        select('screwdriver');
        window.openTagMenu();
        doc.querySelector('#tag-menu [data-kind="tool"]').click();
        await settle();
        assert.ok(editor.value.includes('servo clicks. Servos everywhere.\n// Tool: screwdriver'));
        assert.deepEqual([...highlight.querySelectorAll('.script-tag-tool')].map(el => el.textContent), ['screwdriver', 'screwdriver']);
        assert.deepEqual(flashes.at(-1), ['success', 'Tagged screwdriver as a tool in shot 2.1. Undo takes it out.']);
        assert.equal(doc.getElementById('tag-menu').hidden, true);
        assert.equal(doc.getElementById('tag-legend').textContent.replace(/\s+/g, ' ').trim(), 'PartsTools');
    });

    test('a number key picks a kind and Escape closes the menu', async () => {
        const { window, doc, editor, select, settle } = await page({ style: 'film', script: '### INT. DOCKS\n! WIDE\nMara lifts a crowbar.\n' });
        select('crowbar');
        window.openTagMenu();
        const menu = doc.getElementById('tag-menu');
        menu.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        assert.equal(menu.hidden, true);
        select('crowbar');
        window.openTagMenu();
        menu.dispatchEvent(new window.KeyboardEvent('keydown', { key: '1', bubbles: true, cancelable: true }));
        await settle();
        assert.ok(editor.value.endsWith('Mara lifts a crowbar.\n// Prop: crowbar\n'));
    });

    test('with the caret in a tinted name the menu offers to remove the tag', async () => {
        const { window, doc, editor, settle, menuItems, flashes } = await page();
        const inFirstShot = editor.value.indexOf('SG90 servos') + 2;
        editor.focus();
        editor.setSelectionRange(inFirstShot, inFirstShot);
        window.openTagMenu();
        assert.equal(doc.querySelector('.tag-menu-name').textContent, 'SG90 servo');
        assert.equal(doc.querySelector('#tag-menu [aria-current="true"]').dataset.kind, 'part');
        assert.equal(menuItems().at(-1), 'Remove the tag from this shot');
        doc.querySelector('#tag-menu [data-remove]').click();
        await settle();
        assert.ok(!editor.value.includes('// Part:'));
        assert.deepEqual(flashes.at(-1), ['success', 'Removed the tag from SG90 servo. Undo puts it back.']);
    });

    test('a tinted name in a shot with no line of its own offers to remove it where it is tagged', async () => {
        const { window, doc, editor, menuItems } = await page();
        const inSecondShot = editor.value.indexOf('The SG90 servo') + 6;
        editor.focus();
        editor.setSelectionRange(inSecondShot, inSecondShot);
        window.openTagMenu();
        assert.equal(menuItems().at(-1), 'Remove the tag (shot 1.1)');
    });

    test('Tag every mention puts a line in each shot that says the name, and is remembered', async () => {
        const script = '### A\n! WIDE\nA crowbar here.\n! MCU\nThe crowbar again.\n### B\n! CU\nNo mention.\n';
        const { window, doc, editor, select, settle, flashes } = await page({ style: 'film', script });
        window.localStorage.removeItem('filmcolab.tagEvery');
        select('crowbar');
        window.openTagMenu();
        const every = doc.querySelector('#tag-menu [data-every]');
        assert.equal(every.getAttribute('aria-checked'), 'false');
        assert.match(every.textContent, /Tag every mention\s+2 shots/);
        every.click();
        assert.equal(every.getAttribute('aria-checked'), 'true');
        assert.equal(doc.getElementById('tag-menu').hidden, false);
        doc.querySelector('#tag-menu [data-kind="prop"]').click();
        await settle();
        assert.equal(editor.value, '### A\n! WIDE\nA crowbar here.\n// Prop: crowbar\n! MCU\nThe crowbar again.\n// Prop: crowbar\n### B\n! CU\nNo mention.\n');
        assert.deepEqual(flashes.at(-1), ['success', 'Tagged crowbar as a prop in 2 shots. Undo takes it out.']);
        assert.equal(window.localStorage.getItem('filmcolab.tagEvery'), 'on');
        window.localStorage.removeItem('filmcolab.tagEvery');
    });

    test('words outside a shot say where tags go', async () => {
        const { window, doc, select, settle, flashes, editor } = await page({ script: 'Loose words here.\n' });
        select('words');
        window.openTagMenu();
        doc.querySelector('#tag-menu [data-kind="part"]').click();
        await settle();
        assert.equal(flashes.at(-1)[0], 'warning');
        assert.equal(editor.value, 'Loose words here.\n');
    });

    test('a viewer sees the tints but gets no menu', async () => {
        const { window, doc, editor, select, highlight } = await page({ role: 'viewer' });
        assert.equal(highlight.querySelectorAll('.script-tag').length, 3);
        select('screwdriver');
        editor.dispatchEvent(new window.Event('select', { bubbles: true }));
        assert.equal(doc.getElementById('tag-chip').hidden, true);
        assert.equal(window.openTagMenu(), false);
    });
});
