const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { sceneHint, makeScenesFromHeadings } = require('../../app/static/js/script_headings.js');
const { loadStoryboardPage } = require('./storyboard_page');

const PLAIN = [
    '# Hook',
    'Ever wanted a robot arm on your desk? Today we build one.',
    '',
    '# Intro',
    'Hi robot makers, Kev here.',
    '',
    '- show the finished arm',
    '- b-roll of servos',
    '',
    'First, the parts.',
].join('\n');

describe('sceneHint', () => {
    test('offers to make scenes when the script has words and plain headings but no scene', () => {
        assert.deepEqual(sceneHint(PLAIN), { text: "This text isn't in a scene yet.", canMakeScenes: true });
        assert.equal(sceneHint(`! SHOT\n\n${PLAIN}`).canMakeScenes, true);
    });

    test('suggests a scene heading when there are no headings to use', () => {
        const hint = sceneHint('Just some words.');
        assert.equal(hint.canMakeScenes, false);
        assert.match(hint.text, /### Intro/);
    });

    test('says nothing for a script with a scene, or with no words', () => {
        assert.equal(sceneHint('### Hook\n\n! WIDE\nHi'), null);
        assert.equal(sceneHint('// Title: Arm\n'), null);
        assert.equal(sceneHint(''), null);
        assert.equal(sceneHint('! SHOT\n'), null);
    });
});

describe('makeScenesFromHeadings', () => {
    test('turns # headings into scenes and paragraphs into shots, keeping lists with their shot', () => {
        const made = makeScenesFromHeadings(PLAIN);
        assert.equal(made.markdown, [
            '### Hook',
            '',
            '! SHOT',
            '',
            'Ever wanted a robot arm on your desk? Today we build one.',
            '',
            '### Intro',
            '',
            '! SHOT',
            '',
            'Hi robot makers, Kev here.',
            '',
            '- show the finished arm',
            '- b-roll of servos',
            '',
            '! SHOT',
            '',
            'First, the parts.',
        ].join('\n'));
        assert.deepEqual([made.scenes, made.shots], [2, 3]);
    });

    test('takes out the shot marker the save added above the first heading', () => {
        const made = makeScenesFromHeadings(`// Title: Arm\n! SHOT\n\n${PLAIN}`);
        assert.ok(made.markdown.startsWith('// Title: Arm\n### Hook\n'));
    });

    test('uses ## headings when there are no # headings', () => {
        const made = makeScenesFromHeadings('## Hook\nWords.\n## Outro\nBye.');
        assert.equal(made.markdown, '### Hook\n\n! SHOT\n\nWords.\n### Outro\n\n! SHOT\n\nBye.');
    });

    test('leaves a section that already has a shot marker as written', () => {
        const made = makeScenesFromHeadings('# Hook\n! CLOSE ON\nWords.\n\nMore words.');
        assert.equal(made.markdown, '### Hook\n! CLOSE ON\nWords.\n\nMore words.');
        assert.equal(made.shots, 0);
    });

    test('gives null when there are no headings', () => {
        assert.equal(makeScenesFromHeadings('Just words.'), null);
    });
});

describe('the editor with a plainly written script', () => {
    test('says the text is in no scene and makes scenes from headings on request', async () => {
        const { window, api } = await loadStoryboardPage();
        window.eval("storyboard = { id: 7, title: 'Test' }");
        window.initializeMarkdownEditor();
        const editor = window.document.getElementById('markdown-editor');
        const action = window.document.getElementById('status-bar-action');
        editor.value = PLAIN;
        await window.saveScriptNow(editor);
        assert.match(window.document.getElementById('status-bar-text').textContent, /isn't in a scene yet/);
        assert.equal(action.hidden, false);
        assert.equal(api.hierarchy().scenes.length, 1);

        action.click();
        assert.ok(editor.value.startsWith('### Hook'));
        await window.saveScriptNow(editor);
        window.renderFromScript();
        const { scenes } = api.hierarchy();
        assert.deepEqual(scenes.map(s => s.title), ['Hook', 'Intro']);
        assert.deepEqual(scenes.map(s => s.shots.length), [1, 2]);
        assert.equal(action.hidden, true);
        assert.match(window.document.getElementById('status-bar-text').textContent, /2 scenes, 3 shots/);
    });
});
