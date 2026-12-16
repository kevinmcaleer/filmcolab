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
    describe('quiet markers', () => {
        const script = '### Hook\n! MCU\n## Cold open\n@KEV\n(to camera)\nHello @ANA, today.\n\n---\nAfter.';
        const draw = (options, marks = []) => {
            const el = window.document.createElement('div');
            el.innerHTML = window.highlightMarkdown(script, marks, { quiet: true, ...options });
            return el;
        };

        test('every character stays, in order, so the caret lines up', () => {
            assert.equal(draw({}).textContent, `${script}\n`);
            assert.equal(draw({ rawLines: { from: 0, to: 8 } }).textContent, `${script}\n`);
        });

        test('the markers go see-through and each element gets its look', () => {
            const el = draw({});
            const markers = [...el.querySelectorAll('.hl-marker')].map(span => span.textContent);
            assert.deepEqual(markers, ['### ', '! ', '## ', '@', '(', ')']);
            assert.equal(el.querySelector('.hl-scene-number').dataset.number, '1');
            assert.equal(el.querySelector('.hl-shot-name').textContent, 'MCU');
            assert.ok(el.querySelector('.hl-shot-title.hl-quiet-title'));
            assert.equal(el.querySelector('.hl-cue').textContent, '@KEV');
            assert.equal(el.querySelector('.hl-dialogue').textContent, 'Hello @ANA, today.');
            assert.equal(el.querySelector('.hl-rule').textContent, '---');
            // The blank line ends the dialogue
            assert.equal(el.querySelectorAll('.hl-dialogue').length, 1);
        });

        test("the caret's lines show their markdown", () => {
            const el = draw({ rawLines: { from: 0, to: 1 } });
            assert.equal(el.querySelector('.hl-scene').className, 'hl-scene');
            assert.equal(el.querySelector('.hl-shot .hl-marker'), null);
            assert.ok(el.querySelector('.hl-title-mark'));
        });

        test('a comment pin inside a quiet heading keeps its mark', () => {
            const el = draw({}, [{ id: 7, from: 4, to: 8, active: false }]);
            assert.equal(el.querySelector('.hl-quiet-scene mark.comment-mark').textContent, 'Hook');
        });

        test('a beat away from the caret is its number and name, its characters kept', () => {
            const text = '### Hook\n// Beat: Hook\n! WIDE\n### Stakes\n// Beat: Stakes "big"\n! MCU';
            const el = window.document.createElement('div');
            el.innerHTML = window.highlightMarkdown(text, [], { quiet: true, rawLines: { from: 4, to: 4 } });
            const chips = [...el.querySelectorAll('.beat-chip')];
            assert.deepEqual(chips.map(c => [c.dataset.number, c.dataset.name, c.textContent]), [['1', 'Hook', '// Beat: Hook']]);
            assert.ok(chips[0].classList.contains('beat-c1'));
            assert.equal(el.querySelector('.hl-beat-name:not(.beat-chip)').textContent, 'Stakes "big"');
            assert.equal(el.textContent, `${text}\n`);
        });

        test('section numbers count every heading', () => {
            const el = window.document.createElement('div');
            el.innerHTML = window.highlightMarkdown('### One\n! A\n### Two\n! B', [], { quiet: true, rawLines: { from: 0, to: 0 } });
            assert.deepEqual([...el.querySelectorAll('.hl-scene-number')].map(s => s.dataset.number), ['2']);
        });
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
