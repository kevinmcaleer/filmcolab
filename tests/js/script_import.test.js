const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { loadStoryboardPage } = require('./storyboard_page');

global.DOMParser = new JSDOM('').window.DOMParser;
const IMPORT_FILE = path.join(__dirname, '../../app/static/js/script_import.js');
const { readFountain, readFdx, partsToScript, importedScript } = require(IMPORT_FILE);

const sample = name => fs.readFileSync(path.join(__dirname, '../fixtures/import', name), 'utf8');

const EXPECTED_FOUNTAIN = [
    '// Title: The Last Delivery',
    '',
    '// Act one',
    '',
    '// Mara takes one more job.',
    '',
    '### INT. KITCHEN - NIGHT',
    '',
    '! SHOT',
    '',
    'A kettle whistles on the stove. MARA, 30s, grabs a chipped mug from the shelf.',
    'She drops a teabag into it.',
    '',
    '@MARA',
    '(quietly)',
    "One more job. Then I'm done.",
    '',
    '// Check the mug prop with the art department',
    '',
    '! CLOSE ON THE ENVELOPE',
    '',
    'She slides a crumpled envelope across the table.',
    '',
    '@JONAH (O.S.)',
    'You said that last time.',
    '',
    '@MARA',
    'I meant it last time.',
    '',
    '>> CUT TO:',
    '',
    '### DOCKS, LATER',
    '',
    '! SHOT',
    '',
    'A white van rolls past stacked shipping containers.',
    '',
    '@MCGREGOR',
    'Stop right there.',
    '',
    '>> FADE OUT.',
    '',
    'THE END',
    '',
].join('\n');

describe('Fountain', () => {
    test('the sample comes across with scenes, characters and dialogue intact', () => {
        const made = importedScript('sample.fountain', sample('sample.fountain'));
        assert.equal(made.markdown, EXPECTED_FOUNTAIN);
        assert.deepEqual([made.scenes, made.shots, made.characters], [2, 3, 3]);
    });

    test('reads the title page, and a script with none', () => {
        assert.equal(readFountain('Title:\n    _**Big Fish**_\nAuthor: J\n\nINT. ROOM\n\nHi.').title, 'Big Fish');
        const bare = readFountain('INT. ROOM - DAY\n\nA chair.');
        assert.equal(bare.title, '');
        assert.deepEqual(bare.parts, [{ type: 'scene', text: 'INT. ROOM - DAY' }, { type: 'action', text: 'A chair.' }]);
    });

    test('capitals are a character only above their lines', () => {
        const { parts } = readFountain('EXT. ROAD\n\nBANG\n\nSAM\nWhat was that?\n\nWindows files (CRLF) work.\r\n');
        assert.deepEqual(parts.map(p => p.type), ['scene', 'action', 'character', 'dialogue', 'action']);
    });

    test('forced lines: action with !, scene with a dot, and two dots are words', () => {
        const { parts } = readFountain('.BINOCULARS POV\n\n!SCANNING THE AISLES\nNot dialogue.\n\n...and then nothing.');
        assert.deepEqual(parts, [
            { type: 'scene', text: 'BINOCULARS POV' },
            { type: 'action', text: 'SCANNING THE AISLES\nNot dialogue.' },
            { type: 'action', text: '...and then nothing.' },
        ]);
    });

    test('a line that would read as script syntax is kept as plain words', () => {
        const made = partsToScript({ title: '', parts: [{ type: 'scene', text: 'Int. Lab' }, { type: 'action', text: '@home with\n// the cat' }] });
        assert.equal(made.markdown, '### INT. LAB\n\n! SHOT\n\nhome with\nthe cat\n');
    });
});

describe('Final Draft', () => {
    test('the sample comes across with scenes, characters and dialogue intact', () => {
        const made = importedScript('sample.fdx', sample('sample.fdx'));
        assert.equal(made.markdown, [
            '// Title: The Last Delivery',
            '',
            '### INT. KITCHEN - NIGHT',
            '',
            '! SHOT',
            '',
            'A kettle whistles on the stove. MARA, 30s, grabs a chipped mug.',
            '',
            '@MARA',
            '(quietly)',
            "One more job. Then I'm done.",
            '',
            '! CLOSE ON THE ENVELOPE',
            '',
            'She slides a crumpled envelope across the table.',
            '',
            '@JONAH (O.S.)',
            'You said that last time.',
            '',
            '>> CUT TO:',
            '',
            '### EXT. DOCKS - DAWN',
            '',
            '! SHOT',
            '',
            'A white van rolls past stacked shipping containers.',
            '',
        ].join('\n'));
        assert.deepEqual([made.scenes, made.shots, made.characters], [2, 3, 2]);
    });

    test('a file that is not Final Draft, or has nothing in it, is refused', () => {
        assert.equal(readFdx('<html><body>Hi</body></html>'), null);
        assert.deepEqual(importedScript('x.fdx', 'not xml at all <'), { error: 'not-read' });
        assert.deepEqual(importedScript('x.fountain', '\n\n'), { error: 'empty' });
        assert.deepEqual(importedScript('x.fountain', 'a'.repeat(1000001)), { error: 'too-long' });
    });

    test('Final Draft is known by what is in the file as well as its name', () => {
        assert.equal(importedScript('script.txt', sample('sample.fdx')).scenes, 2);
    });
});

describe('importing on the project page', () => {
    async function page() {
        const { window, api } = await loadStoryboardPage();
        window.eval("storyboard = { id: 7, title: 'Test' }");
        window.eval(fs.readFileSync(IMPORT_FILE, 'utf8'));
        window.initializeMarkdownEditor();
        const asked = [];
        window.askConfirm = async (options) => {
            asked.push(options);
            return window.answer;
        };
        const file = (name, text) => ({ name, text: async () => text });
        return { window, api, asked, file, editor: window.document.getElementById('markdown-editor') };
    }

    test('an empty project takes the script after one question', async () => {
        const { window, api, asked, file, editor } = await page();
        editor.value = '';
        window.answer = true;
        await window.importScriptFile(file('sample.fountain', sample('sample.fountain')));
        assert.equal(asked[0].title, 'Import “sample.fountain”?');
        assert.match(asked[0].body, /^Found 2 scenes, 3 shots and 3 characters\. The script goes into this project\.$/);
        assert.equal(asked[0].confirmLabel, 'Import');
        assert.equal(editor.value, EXPECTED_FOUNTAIN);
        await window.saveScriptNow(editor);
        assert.deepEqual(api.hierarchy().scenes.map(s => s.shots.length), [2, 1]);
    });

    test('over a script it asks first, and the save keeps the old one as a version', async () => {
        const { window, api, asked, file, editor } = await page();
        editor.value = '### Old\n\n! WIDE\n\nWords.\n';
        await window.saveScriptNow(editor);
        window.answer = false;
        await window.importScriptFile(file('sample.fdx', sample('sample.fdx')));
        assert.match(asked[0].body, /replaces the script you have now/);
        assert.equal(asked[0].confirmLabel, 'Replace the script');
        assert.equal(editor.value, '### Old\n\n! WIDE\n\nWords.\n');

        window.answer = true;
        await window.importScriptFile(file('sample.fdx', sample('sample.fdx')));
        assert.ok(editor.value.includes('### EXT. DOCKS - DAWN'));
        await window.saveScriptNow(editor);
        const saves = api.requests.filter(r => r.method === 'PUT' && r.endpoint.endsWith('/markdown'));
        assert.equal(saves.at(-1).body.keep_version, true);
        editor.value += '\nMore.\n';
        await window.saveScriptNow(editor);
        const later = api.requests.filter(r => r.method === 'PUT' && r.endpoint.endsWith('/markdown')).at(-1);
        assert.equal(later.body.keep_version, undefined);
    });

    test('a file with no script in it changes nothing', async () => {
        const { window, asked, file, editor } = await page();
        const before = editor.value;
        await window.importScriptFile(file('empty.fountain', '   \n'));
        assert.equal(asked.length, 0);
        assert.equal(editor.value, before);
        assert.match(window.document.body.textContent, /No scenes or lines were found/);
    });

    test('the menu has Import a script for editors', async () => {
        const { window } = await page();
        const item = window.document.getElementById('import-script-item');
        assert.equal(item.textContent.trim(), 'Import a script');
        assert.ok(item.classList.contains('editor-only'));
    });
});
