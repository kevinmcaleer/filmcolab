// Story beats (story_beats.js): the rules behind the Story panel's cards.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
    STORY_CARDS, STORY_SHAPES, STORY_GROUPS, STORY_KINDS, STORY_PANEL_SHAPES, storyArt, storyShapesHTML, storyGalleryHTML, setGalleryKind,
    panelShapes, shapesOfKind, storyCard, storyShape, defaultStoryShape, readBeatLine, scriptSections,
    scriptBeats, sectionAtOffset, addBeat, addBeatAt, settleLooseBeats, removeBeat, shapeProgress, suggestBeat, sectionForBeat, layOutShape,
} = require('../../app/static/js/story_beats.js');
const { outlineBeats } = require('../../app/static/js/script_outline.js');

const SCRIPT = [
    '### Cold open',
    '// Beat: Hook',
    '! TALKING HEAD',
    'What if a robot arm could pass you a biscuit?',
    '',
    '### What you need',
    '! TOP-DOWN',
    'A Pico and four servos.',
    '',
    '### First test',
    '! SCREEN RECORDING',
    'Run the sweep script.',
    '',
    '### The finished arm',
    '// beats: payoff',
    '! TALKING HEAD',
    'And there it is.',
].join('\n');

const problem = storyShape('problem');

test('every card is complete and every shape uses cards that exist', () => {
    const names = new Set();
    for (const card of STORY_CARDS) {
        assert.ok(card.name && card.question && card.example && card.film, card.name);
        assert.ok(STORY_GROUPS[card.group], `${card.name} has a group`);
        assert.ok(!names.has(card.name.toLowerCase()), `${card.name} is listed once`);
        names.add(card.name.toLowerCase());
        for (const text of [card.question, card.example, card.film, card.missing || '']) {
            assert.ok(!text.includes('!'), `${card.name} has no exclamation mark`);
        }
    }
    for (const shape of STORY_SHAPES) {
        for (const beat of shape.beats) {
            const card = storyCard(beat);
            assert.ok(card, `${shape.name} uses ${beat}`);
            assert.ok(card.missing, `${beat} says what is missing`);
        }
    }
});

test('a film starts with three acts and anything else with the maker shape', () => {
    assert.equal(defaultStoryShape('film'), 'three-acts');
    assert.equal(defaultStoryShape('youtube'), 'problem');
    assert.equal(defaultStoryShape(undefined), 'problem');
});

test('a beat line is a comment that starts with Beat', () => {
    assert.equal(readBeatLine('// Beat: Hook'), 'Hook');
    assert.equal(readBeatLine('  //beats:  turning   point '), 'Turning point');
    assert.equal(readBeatLine('// Beat: My own idea'), 'My own idea');
    assert.equal(readBeatLine('// Part: Pico'), null);
    assert.equal(readBeatLine('Beat: Hook'), null);
});

test('beats are read with the section they sit in', () => {
    assert.deepEqual(scriptSections(SCRIPT).map(s => s.title), ['Cold open', 'What you need', 'First test', 'The finished arm']);
    assert.deepEqual(scriptBeats(SCRIPT), [
        { name: 'Hook', line: 1, section: 0 },
        { name: 'Payoff', line: 14, section: 3 },
    ]);
    assert.deepEqual(scriptBeats('// Beat: Hook\nHello'), [{ name: 'Hook', line: 0, section: -1 }]);
});

test('the caret is in the section whose heading is above it', () => {
    assert.equal(sectionAtOffset(SCRIPT, 0), 0);
    assert.equal(sectionAtOffset(SCRIPT, SCRIPT.indexOf('Run the sweep')), 2);
    assert.equal(sectionAtOffset('Loose text\n### One', 3), -1);
});

test('adding a beat writes its line under the heading, once', () => {
    const added = addBeat(SCRIPT, 2, 'setback');
    assert.ok(added.includes('### First test\n// Beat: Setback\n! SCREEN RECORDING'));
    assert.equal(addBeat(added, 2, 'Setback'), added);
    const second = addBeat(SCRIPT, 0, 'Stakes');
    assert.ok(second.includes('### Cold open\n// Beat: Hook\n// Beat: Stakes\n! TALKING HEAD'));
    assert.equal(addBeat('', -1, 'Hook'), '// Beat: Hook\n');
    assert.ok(addBeat('Loose text', -1, 'Hook').startsWith('// Beat: Hook\nLoose text'));
});

const NOTES_FIRST = [
    '// Title: Open Duck Episode 5',
    '// Description: Getting it to walk',
    '',
    '// Notes',
    '// What fixed things',
    '',
    '### Problems',
    '! TALKING HEAD',
    'Writing down the problems.',
].join('\n');

test('a beat added from the notes above the first heading goes into the first section', () => {
    const added = addBeat(NOTES_FIRST, -1, 'Hook');
    assert.ok(added.startsWith('// Title: Open Duck Episode 5\n// Description: Getting it to walk\n\n// Notes'));
    assert.ok(added.includes('### Problems\n// Beat: Hook\n! TALKING HEAD'));
    assert.deepEqual(scriptBeats(added).map(beat => beat.section), [0]);
    assert.equal(addBeat(added, -1, 'Hook'), added);
});

test('with no sections a beat goes under the title and description, not above them', () => {
    const added = addBeat('// Title: Duck\n// Description: Walks\n\nJust some text', -1, 'Hook');
    assert.ok(added.startsWith('// Title: Duck\n// Description: Walks\n// Beat: Hook\n'));
});

test('a beat added at the caret goes on its own line where the caret is', () => {
    const at = SCRIPT.indexOf('Run the sweep script.') + 4;
    const added = addBeatAt(SCRIPT, at, 'Setback');
    assert.ok(added.includes('! SCREEN RECORDING\n// Beat: Setback\nRun the sweep script.'));
    assert.deepEqual(scriptBeats(added).find(beat => beat.name === 'Setback').section, 2);
    assert.equal(addBeatAt(added, at, 'Setback'), added);
});

test('a beat at the caret never parts a cue from its words, and a heading keeps its place', () => {
    const script = '### One\n! SHOT\n@KEV\n(quietly)\nHello there.\n\n### Two\n! SHOT\nBye.';
    assert.ok(addBeatAt(script, script.indexOf('Hello'), 'Hook').includes('! SHOT\n// Beat: Hook\n@KEV\n(quietly)\nHello there.'));
    assert.ok(addBeatAt(script, script.indexOf('### Two') + 2, 'Payoff').includes('### Two\n// Beat: Payoff\n! SHOT\nBye.'));
    assert.ok(addBeatAt(script, script.indexOf('Bye.'), 'Payoff').includes('### Two\n! SHOT\n// Beat: Payoff\nBye.'));
});

test('at a caret in the notes above the first heading, the beat still goes to the first section', () => {
    const added = addBeatAt(NOTES_FIRST, NOTES_FIRST.indexOf('What fixed'), 'Hook');
    assert.ok(added.includes('### Problems\n// Beat: Hook\n! TALKING HEAD'));
    assert.ok(added.startsWith('// Title: Open Duck Episode 5'));
    assert.equal(addBeatAt('', 0, 'Hook'), '// Beat: Hook\n');
});

test('beats left above the first heading can be moved into the first section', () => {
    const loose = `// Beat: Hook\n${NOTES_FIRST}`;
    const settled = settleLooseBeats(loose);
    assert.ok(settled.startsWith('// Title: Open Duck Episode 5'));
    assert.ok(settled.includes('### Problems\n// Beat: Hook\n! TALKING HEAD'));
    assert.equal(settleLooseBeats(settled), settled);
    assert.equal(settleLooseBeats('// Beat: Hook\nno sections'), '// Beat: Hook\nno sections');
});

test('removing a beat takes only its line out', () => {
    assert.equal(removeBeat(addBeat(SCRIPT, 2, 'Setback'), 2, 'Setback'), SCRIPT);
    assert.ok(!removeBeat(SCRIPT, null, 'payoff').includes('payoff'));
    assert.equal(removeBeat(SCRIPT, 1, 'Hook'), SCRIPT);
});

test('a shape knows which of its beats the script has', () => {
    assert.deepEqual(shapeProgress(problem, scriptBeats(SCRIPT)).map(b => `${b.name}:${b.has}`),
        ['Hook:true', 'Stakes:false', 'Setback:false', 'Turning point:false', 'Payoff:true']);
});

test('the suggested beat is the earliest missing one that belongs about here', () => {
    const beats = scriptBeats(SCRIPT);
    assert.equal(suggestBeat(problem, beats, 0, 4), 'Stakes');
    assert.equal(suggestBeat(problem, beats, 2, 4), 'Setback');
    assert.equal(suggestBeat(problem, beats, 2, 4, ['Setback']), 'Turning point');
    assert.equal(suggestBeat(problem, beats, 3, 4, ['Turning point']), 'Setback');
    const all = problem.beats.map((name, line) => ({ name, line, section: 0 }));
    assert.equal(suggestBeat(problem, all, 0, 4), null);
    assert.equal(suggestBeat(problem, [], -1, 0), 'Hook');
});

test('a beat has a likely section even before the caret is in the script', () => {
    assert.equal(sectionForBeat(problem, 'Hook', 5), 0);
    assert.equal(sectionForBeat(problem, 'Setback', 5), 2);
    assert.equal(sectionForBeat(problem, 'Payoff', 5), 4);
    assert.equal(sectionForBeat(problem, 'Nope', 5), -1);
});

test('laying out a shape adds a section for each missing beat, in story order', () => {
    const { text, added } = layOutShape(SCRIPT, problem);
    assert.equal(added, 3);
    for (const line of SCRIPT.split('\n')) assert.ok(text.includes(line), `keeps ${line}`);
    assert.ok(text.includes('### Setback\n// Beat: Setback\n// What went wrong the first time, and what did it cost you?\n\n### Turning point'));
    // The missing beats land in front of the section that holds the payoff
    assert.deepEqual(scriptSections(text).map(s => s.title),
        ['Cold open', 'What you need', 'First test', 'Stakes', 'Setback', 'Turning point', 'The finished arm']);
    assert.deepEqual(shapeProgress(problem, scriptBeats(text)).filter(b => !b.has), []);
    assert.deepEqual(layOutShape(text, problem), { text, added: 0 });
});

test('with nothing later to sit in front of, new sections go at the end', () => {
    const fresh = layOutShape('', storyShape('question'));
    assert.equal(fresh.added, 4);
    assert.ok(fresh.text.startsWith('### Question\n// Beat: Question\n'));
    assert.deepEqual(scriptSections(fresh.text).map(s => s.title), ['Question', 'First answer', 'Better answer', 'Real answer']);
    const hookOnly = layOutShape('### Intro\n// Beat: Hook\n! SHOT\nHello', problem);
    assert.ok(hookOnly.text.startsWith('### Intro\n// Beat: Hook\n! SHOT\nHello\n\n### Stakes\n'));
    assert.equal(hookOnly.added, 4);
    const payoffOnly = layOutShape('### End\n// Beat: Payoff\n! SHOT\nDone', problem);
    assert.deepEqual(scriptSections(payoffOnly.text).map(s => s.title), ['Hook', 'Stakes', 'Setback', 'Turning point', 'End']);
});

test('the outline reads the same beats without the panel code', () => {
    assert.deepEqual(outlineBeats(SCRIPT), [['Hook'], [], [], ['payoff']]);
    assert.deepEqual(outlineBeats('// Beat: Hook\nno sections'), []);
});

test('the page offers the Story button and panel, and fetches the cards only when asked', () => {
    const html = fs.readFileSync(path.join(__dirname, '../../app/templates/storyboard_detail.html'), 'utf8');
    assert.ok(html.includes('id="story-toggle"'));
    assert.ok(html.includes('id="story-panel"'));
    assert.ok(!/<script[^>]*story_beats/.test(html), 'the cards are not a script tag on the page');
});

// ---- Shapes: twelve of them, chosen by a click on the card ----

test('every shape has a kind, a banner and a card for each of its beats', () => {
    assert.equal(STORY_SHAPES.length, 12);
    assert.equal(new Set(STORY_SHAPES.map(s => s.id)).size, 12);
    assert.equal(new Set(STORY_CARDS.map(c => c.name.toLowerCase())).size, STORY_CARDS.length, 'no card is there twice');
    STORY_SHAPES.forEach((shape) => {
        assert.ok(STORY_KINDS.includes(shape.kind), shape.id);
        assert.ok(storyArt(shape.id), `${shape.id} has a banner`);
        shape.beats.forEach((name) => {
            const card = storyCard(name);
            assert.ok(card, `${shape.name}: ${name}`);
            ['question', 'example', 'film', 'missing'].forEach(part => assert.ok(card[part], `${name} has its ${part}`));
            assert.ok(STORY_GROUPS[card.group], name);
        });
    });
    STORY_KINDS.forEach(kind => assert.ok(shapesOfKind(kind).length, kind));
    assert.equal(shapesOfKind('All').length, 12);
    assert.deepEqual(shapesOfKind('Reviews').map(s => s.id), ['head-to-head']);
});

test('a banner holds no colour of its own: colours are classes', () => {
    STORY_SHAPES.forEach((shape) => {
        const [ground, drawing] = storyArt(shape.id);
        assert.match(ground, /^[0-9a-z]+$/);
        assert.doesNotMatch(drawing, /#[0-9a-f]{3,8}\b|rgb\(/i);
        assert.doesNotMatch(drawing, /undefined/);
    });
    const css = fs.readFileSync(path.join(__dirname, '../../app/static/css/story_beats.css'), 'utf8');
    const used = new Set(STORY_SHAPES.flatMap(shape => [`sa-f-${storyArt(shape.id)[0]}`, ...(storyArt(shape.id)[1].match(/sa-[fs]-[0-9a-z]+/g) || [])]));
    used.forEach(name => assert.ok(css.includes(`.${name} {`), `${name} is styled`));
});

test('the panel lists the chosen shape first, then the usual four', () => {
    assert.deepEqual(panelShapes('problem').map(s => s.id), STORY_PANEL_SHAPES);
    assert.deepEqual(panelShapes('question').map(s => s.id), ['question', 'problem', 'before-after', 'three-acts']);
    assert.deepEqual(panelShapes('myth').map(s => s.id), ['myth', 'problem', 'before-after', 'three-acts']);
});

test('a shape is chosen by its whole card, and only laying out is a button', () => {
    const now = { shape: storyShape('problem'), beats: scriptBeats(SCRIPT) };
    const html = storyShapesHTML(now);
    assert.ok(!html.includes('Use this shape'));
    assert.equal((html.match(/class="story-shape-pick"/g) || []).length, 4);
    assert.match(html, /data-story="shape" data-shape="problem" aria-pressed="true"/);
    assert.match(html, /data-story="shape" data-shape="question" aria-pressed="false"/);
    assert.equal((html.match(/class="btn /g) || []).length, 1);
    assert.match(html, /class="btn btn-primary" data-story="layout">Lay out these sections/);
    assert.match(html, /data-story="gallery">.*Browse all 12 shapes/);
    assert.ok(!/<button[^>]*>(?:(?!<\/button>).)*<button/s.test(html), 'no button inside a button');
});

test('the gallery shows every shape of the kind asked for and marks the one in use', () => {
    const now = { shape: storyShape('reveal'), beats: [] };
    setGalleryKind('All');
    const all = storyGalleryHTML(now);
    assert.equal((all.match(/class="story-gallery-card/g) || []).length, 12);
    assert.equal((all.match(/<svg class="story-banner"/g) || []).length, 12);
    assert.equal((all.match(/In use/g) || []).length, 1);
    assert.match(all, /story-gallery-chosen" data-story="shape" data-shape="reveal" aria-pressed="true"/);
    assert.match(all, /data-gallery-kind="All" aria-pressed="true"/);
    setGalleryKind('Explainers');
    const some = storyGalleryHTML(now);
    assert.deepEqual((some.match(/data-shape="[a-z-]+"/g) || []), ['data-shape="how-it-works"', 'data-shape="question"', 'data-shape="myth"']);
    assert.ok(!some.includes('In use'));
    setGalleryKind('All');
});
