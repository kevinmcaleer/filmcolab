const { test, describe, before } = require('node:test');
const assert = require('node:assert/strict');
const { loadStoryboardPage } = require('./storyboard_page');
const { loadPage } = require('./helpers');

describe('script highlighting', () => {
    let window;
    before(async () => { ({ window } = await loadStoryboardPage()); });

    const classes = (script) => {
        const el = window.document.createElement('div');
        el.innerHTML = window.highlightMarkdown(script);
        return [...el.querySelectorAll('span')].map(span => [span.className, span.textContent]);
    };

    test('each kind of line gets its own class', () => {
        const script = '// Title: Test\n### INT. LAB - DAY\n! WIDE SHOT\n## Kettle boils\n@KEV\n(to camera)\nHello.\n---';
        assert.deepEqual(classes(script), [
            ['hl-comment', '// Title: Test'],
            ['hl-scene', '### INT. LAB - DAY'],
            ['hl-shot', '! WIDE SHOT'],
            ['hl-shot-title', '## Kettle boils'],
            ['hl-character', '@KEV'],
            ['hl-parenthetical', '(to camera)'],
            ['hl-separator', '---'],
        ]);
    });

    test('brackets inside a sentence are not a parenthetical', () => {
        assert.deepEqual(classes('### INT. LAB\n! WIDE\nHe waves (twice) and leaves.'), [
            ['hl-scene', '### INT. LAB'],
            ['hl-shot', '! WIDE'],
        ]);
    });

    test('a story beat is drawn as a label, not as one more comment', () => {
        const script = '### Hook\n// Beat: Turning point \n// a note\n//beats:\n! SHOT';
        assert.deepEqual(classes(script), [
            ['hl-scene', '### Hook'],
            ['hl-comment hl-beat', '// Beat: Turning point '],
            ['hl-beat-mark', '// Beat: '],
            ['hl-beat-name', 'Turning point'],
            ['hl-comment', '// a note'],
            ['hl-comment hl-beat', '//beats:'],
            ['hl-shot', '! SHOT'],
        ]);
        // Every character is still there, in order, so the caret lines up
        const el = window.document.createElement('div');
        el.innerHTML = window.highlightMarkdown(script);
        assert.equal(el.textContent, `${script}\n`);
    });

    test('a line the script cannot place stays an error, brackets or not', () => {
        assert.deepEqual(classes('### INT. LAB\n(to camera)').at(-1), ['hl-error', '(to camera)']);
    });
});

describe('slash menu', () => {
    test('each item names its command, so its icon can wear the script colour', async () => {
        const window = await loadPage({
            template: 'storyboard_detail.html',
            scripts: ['slash_menu.js'],
        });
        const source = require('./helpers').readStaticScript('slash_menu.js');
        assert.match(source, /item\.dataset\.command = command\.id/);
        assert.ok(window);
    });
});
