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
            ['hl-dialogue', 'Hello.'],
            ['hl-separator', '---'],
        ]);
    });

    test('a line under a cue is dialogue, to a blank line; any other line is action', () => {
        const script = '### INT. LAB\n! WIDE\nKev walks in.\n@KEV\nHello.\nStill talking.\n\nHe sits.\n! MCU\nA smile.';
        assert.deepEqual(classes(script), [
            ['hl-scene', '### INT. LAB'],
            ['hl-shot', '! WIDE'],
            ['hl-action', 'Kev walks in.'],
            ['hl-character', '@KEV'],
            ['hl-dialogue', 'Hello.'],
            ['hl-dialogue', 'Still talking.'],
            ['hl-action', 'He sits.'],
            ['hl-shot', '! MCU'],
            ['hl-action', 'A smile.'],
        ]);
        // The same in the quiet look
        const el = window.document.createElement('div');
        el.innerHTML = window.highlightMarkdown(script, [], { quiet: true });
        assert.deepEqual([...el.querySelectorAll('.hl-action, .hl-dialogue')].map(s => [s.className, s.textContent]), [
            ['hl-action', 'Kev walks in.'],
            ['hl-dialogue', 'Hello.'],
            ['hl-dialogue', 'Still talking.'],
            ['hl-action', 'He sits.'],
            ['hl-action', 'A smile.'],
        ]);
    });

    test('brackets inside a sentence are not a parenthetical', () => {
        assert.deepEqual(classes('### INT. LAB\n! WIDE\nHe waves (twice) and leaves.'), [
            ['hl-scene', '### INT. LAB'],
            ['hl-shot', '! WIDE'],
            ['hl-action', 'He waves (twice) and leaves.'],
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

        test('away from the caret each line is drawn from the left edge, its characters kept', () => {
            const el = draw({});
            const drawn = [...el.querySelectorAll('.hl-drawn')].map(span => [span.className, span.dataset.label, span.textContent]);
            assert.deepEqual(drawn, [
                ['hl-scene hl-quiet-scene hl-no-number hl-drawn', 'Hook', '### Hook'],
                ['hl-shot hl-quiet-shot hl-drawn', 'MCU', '! MCU'],
                ['hl-shot-title hl-quiet-title hl-drawn', 'Cold open', '## Cold open'],
                ['hl-character hl-cue hl-drawn', 'KEV', '@KEV'],
                ['hl-parenthetical hl-drawn', 'to camera', '(to camera)'],
            ]);
            assert.equal(el.querySelector('.hl-quiet-scene').dataset.number, '');
            assert.equal(el.querySelector('.hl-dialogue').textContent, 'Hello @ANA, today.');
            assert.equal(el.querySelector('.hl-rule').textContent, '---');
            // The blank line ends the dialogue
            assert.equal(el.querySelectorAll('.hl-dialogue').length, 1);
        });

        test("the caret's lines show their markdown", () => {
            const el = draw({ rawLines: { from: 0, to: 2 } });
            assert.equal(el.querySelector('.hl-scene').className, 'hl-scene');
            assert.equal(el.querySelector('.hl-shot').className, 'hl-shot');
            assert.equal(el.querySelector('.hl-shot-title').className, 'hl-shot-title');
            assert.ok(el.querySelector('.hl-cue.hl-drawn'));
        });

        test('a comment pin inside a quiet heading keeps its mark', () => {
            const el = draw({}, [{ id: 7, from: 4, to: 8, active: false }]);
            assert.equal(el.querySelector('.hl-scene mark.comment-mark').textContent, 'Hook');
            assert.equal(el.querySelector('.hl-scene.hl-drawn'), null);
            assert.equal(el.textContent, `${script}\n`);
        });

        test('a beat away from the caret is its number and name, its characters kept', () => {
            const text = '### Open\n// Beat: Hook\n! WIDE\n### Stakes\n// Beat: Stakes "big"\n! MCU';
            const el = window.document.createElement('div');
            el.innerHTML = window.highlightMarkdown(text, [], { quiet: true, rawLines: { from: 4, to: 4 } });
            const chips = [...el.querySelectorAll('.beat-chip')];
            assert.deepEqual(chips.map(c => [c.dataset.number, c.dataset.label, c.textContent]), [['1', 'Hook', '// Beat: Hook']]);
            // A section only takes a number from a beat of its own name
            assert.equal(el.querySelector('.hl-quiet-scene').dataset.number, '');
            assert.ok(chips[0].classList.contains('beat-c1'));
            assert.equal(el.querySelector('.hl-beat-name').textContent, 'Stakes "big"');
            assert.equal(el.textContent, `${text}\n`);
        });

        test('a section takes the colour of its story beat, as the outline does', () => {
            const text = '### Open\n! A\n### Hook\n// Beat: Hook\n! B\n### More\n! C\n### Stakes\n// Beat: Stakes\n! D';
            assert.deepEqual([...window.scriptSectionBeats(text)], [0, 1, 1, 2]);
            // A beat just over a heading belongs to that section
            assert.deepEqual([...window.scriptSectionBeats('### Stakes\n// Beat: Stakes\n! A\n// Beat: Setback\n\n### Problems\n! B')], [1, 2]);
            const el = window.document.createElement('div');
            el.innerHTML = window.highlightMarkdown(text, [], { quiet: true });
            const sections = [...el.querySelectorAll('.hl-quiet-scene')].map(s => s.className.replace('hl-scene hl-quiet-scene', '').trim());
            assert.deepEqual(sections, ['hl-no-number hl-drawn', 'has-beat beat-c1 hl-drawn', 'hl-no-number has-beat beat-c1 hl-drawn', 'has-beat beat-c2 hl-drawn']);
        });

        test('only beats are numbered: a beat next to its section of the same name reads as one line', () => {
            const text = '### Hook\n\n// Beat: Hook\n\n! A\n// Beat: Setback\n### Problems\n! B\n// Beat: Stakes\n### stakes\n! C';
            const pairs = window.scriptBeatPairs(text);
            assert.deepEqual(JSON.parse(JSON.stringify([...pairs.sections.entries()])), [[0, 1], [9, 3]]);
            assert.deepEqual(JSON.parse(JSON.stringify([...pairs.beats])), [2, 8]);
            const el = window.document.createElement('div');
            el.innerHTML = window.highlightMarkdown(text, [], { quiet: true });
            assert.deepEqual([...el.querySelectorAll('.hl-quiet-scene')].map(s => s.dataset.number), ['1', '', '3']);
            assert.deepEqual([...el.querySelectorAll('.beat-chip')].map(c => c.dataset.label), ['Setback']);
            assert.equal(el.querySelectorAll('.hl-merged').length, 2);
            assert.equal(el.textContent, `${text}\n`);
            // On the caret's line the beat shows its markdown again
            el.innerHTML = window.highlightMarkdown(text, [], { quiet: true, rawLines: { from: 2, to: 2 } });
            assert.equal(el.querySelectorAll('.hl-merged').length, 1);
        });

        test('a beat beside its section of the same name reads as a label, never a blank line', () => {
            const text = '### Hook\n// Beat: Hook\n! A';
            const el = window.document.createElement('div');
            el.innerHTML = window.highlightMarkdown(text, [], { quiet: true });
            const label = el.querySelector('.hl-merged');
            assert.equal(label.dataset.label, 'Story beat · Hook');
            assert.ok(label.classList.contains('beat-label'));
            assert.ok(label.classList.contains('beat-c1'));
            assert.equal(el.textContent, `${text}\n`);
            // Every line away from the caret shows words
            assert.ok([...el.querySelectorAll('.hl-drawn')].every(span => span.dataset.label));
        });

        test("a shot's name lines are paired with their type for the new editor", () => {
            assert.deepEqual(JSON.parse(JSON.stringify([...window.scriptFolds('### S\n! MCU\n## Money spent\nWords.')])), [[1, 2]]);
            // A blank line or two between the type and its name still pairs them
            assert.deepEqual(JSON.parse(JSON.stringify([...window.scriptFolds('### S\n! MCU\n\n\n## Money spent\nWords.')])), [[1, 4]]);
            // Anything else between them does not
            assert.deepEqual([...window.scriptFolds('! MCU\nWords.\n## Later')], []);
            assert.deepEqual([...window.scriptFolds('! MCU\n\n### Next section')], []);
        });
    });
});

describe('screenplay layout', () => {
    test('the switch is kept on this device and only changes the look', async () => {
        const { window } = await loadStoryboardPage();
        const doc = window.document;
        const host = doc.createElement('div');
        host.className = 'script-cm';
        doc.body.append(host);
        window.localStorage.removeItem('filmcolab.scriptLook');
        assert.equal(window.scriptLook(), 'reading');
        window.toggleScriptLook();
        assert.equal(window.localStorage.getItem('filmcolab.scriptLook'), 'screenplay');
        assert.ok(host.classList.contains('sx-screenplay'));
        window.toggleScriptLook();
        assert.equal(window.scriptLook(), 'reading');
        assert.ok(!host.classList.contains('sx-screenplay'));
        // The menu item shows only with the new editor on
        window.localStorage.setItem('filmcolab.newScriptEditor', 'off');
        window.showScriptLook();
        assert.ok(doc.getElementById('script-look-item').hidden);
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
