// Story beats (story_beats.js): the rules behind the Story panel's cards.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
    STORY_CARDS, STORY_SHAPES, STORY_GROUPS, STORY_KINDS, STORY_PANEL_SHAPES, STORY_SHAPE_DETAIL, storyShapeDetail, storyDetailHTML, setGalleryOpen, storyArt, storyShapesHTML, storyGalleryHTML, setGalleryKind,
    panelShapes, shapesOfKind, beatOfShots, storyStructure, pacingNote, storySeconds, outlineStoryHTML, storyCard, storyShape, defaultStoryShape, readBeatLine, scriptSections,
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
    assert.match(all, /story-gallery-chosen" data-gallery-open="reveal" aria-expanded="false"/);
    assert.ok(!all.includes('data-story="shape"'), 'a click on a card reads it; it does not choose it');
    assert.ok(!all.includes('id="story-detail"'));
    assert.match(all, /data-gallery-kind="All" aria-pressed="true"/);
    setGalleryKind('Explainers');
    const some = storyGalleryHTML(now);
    assert.deepEqual((some.match(/data-gallery-open="[a-z-]+"/g) || []), ['data-gallery-open="how-it-works"', 'data-gallery-open="question"', 'data-gallery-open="myth"']);
    assert.ok(!some.includes('In use'));
    setGalleryKind('All');
});

// ---- The outline's Story tab ----

const ARM = [
    '### Cold open', '// Beat: Hook', '! TALKING HEAD', '## The promise', '@KEV', 'A biscuit arm.', '',
    '// Beat: Stakes', '! B-ROLL', '## Why bother', '@KEV', 'Kits cost a lot.', '',
    '### What you need', '! TOP-DOWN', '@KEV', 'A Pico.', '',
    '### First test', '! SCREEN', '@KEV', 'Run it.', '',
    '### The finished arm', '// Beat: Payoff', '! TALKING HEAD', '## Biscuit time', '@KEV', 'It works.',
].join('\n');

// The page reads shots from its cards; here each `!` line is one
function shotsOf(text, seconds = []) {
    const shots = [];
    let section = '';
    let sectionId = 0;
    text.split('\n').forEach((line, index) => {
        if (line.startsWith('###')) { section = line.slice(4); sectionId++; }
        if (line.startsWith('!')) shots.push({ id: shots.length + 1, line: index, seconds: seconds[shots.length] ?? 10, section, sectionId, group: sectionId - 1, title: '', untitled: true });
    });
    shots.forEach((shot) => { shot.sectionShots = shots.filter(other => other.sectionId === shot.sectionId).length; });
    return shots;
}

test('a beat runs from its line to the next beat, across sections', () => {
    const shots = shotsOf(ARM);
    assert.deepEqual(beatOfShots(ARM, scriptBeats(ARM), shots), [0, 1, 1, 1, 2]);
    // Shots before the first beat belong to none
    const late = '### One\n! A\nHello\n\n### Two\n// Beat: Hook\n! B\nThere';
    assert.deepEqual(beatOfShots(late, scriptBeats(late), shotsOf(late)), [-1, 0]);
});

test('a beat written inside a shot starts with that shot', () => {
    // Above the cue line, where Add this beat puts it: words follow before the next shot
    const inside = '### One\n! A\n## Title\n// Beat: Hook\n@KEV\nHello\n\n! B\nMore';
    assert.deepEqual(beatOfShots(inside, scriptBeats(inside), shotsOf(inside)), [0, 0]);
    // After the last words of a shot it is about the next one
    const between = '### One\n! A\n@KEV\nHello\n\n// Beat: Stakes\n// a note\n! B\nMore';
    assert.deepEqual(beatOfShots(between, scriptBeats(between), shotsOf(between)), [-1, 0]);
    // At the very end there is no next shot, so it is the last one's
    const end = '### One\n! A\nHello\n// Beat: Payoff';
    assert.deepEqual(beatOfShots(end, scriptBeats(end), shotsOf(end)), [0]);
    // Under a new heading it is not the shot above's, even with nothing after it
    const empty = '### One\n! A\nHello\n\n### Two\n// Beat: Payoff\nSome words';
    assert.deepEqual(beatOfShots(empty, scriptBeats(empty), shotsOf(empty)), [-1]);
});

test('the structure gives each beat of the shape its start, length and shots', () => {
    const structure = storyStructure(ARM, problem, shotsOf(ARM, [12, 11, 8, 15, 8]));
    assert.equal(structure.total, 54);
    assert.deepEqual(structure.rows.map(row => [row.name, row.has, row.start, row.seconds, row.shots.length]), [
        ['Hook', true, 0, 12, 1], ['Stakes', true, 12, 34, 3], ['Setback', false, null, 0, 0],
        ['Turning point', false, null, 0, 0], ['Payoff', true, 46, 8, 1],
    ]);
    assert.deepEqual(structure.parts.map(part => [part.row.name, part.seconds]), [['Hook', 12], ['Stakes', 34], ['Payoff', 8]]);
    assert.equal(structure.lead.shots.length, 0);
    // A beat the shape does not have is kept, after the shape's own
    const other = storyStructure(ARM.replace('// Beat: Stakes', '// Beat: Detour'), problem, shotsOf(ARM));
    assert.deepEqual(other.rows.map(row => [row.name, row.number]).slice(-1), [['Detour', 0]]);
    assert.equal(other.rows[1].has, false);
});

test('the pacing note says where the time goes, in plain words', () => {
    const structure = storyStructure(ARM, problem, shotsOf(ARM, [12, 11, 8, 15, 8]));
    assert.equal(pacingNote(structure, problem),
        'Stakes runs for 34 seconds, nearly two thirds of the video, and there is no setback after it yet. Payoff gets 8 seconds.');
    assert.equal(pacingNote(storyStructure(ARM, problem, shotsOf(ARM, [20, 5, 5, 5, 20])), problem), 'No beat takes more than half of the video. Payoff gets 20 seconds.');
    // One beat alone is not a pace
    assert.equal(pacingNote(storyStructure('### One\n// Beat: Hook\n! A\nHi', problem, shotsOf('### One\n// Beat: Hook\n! A\nHi')), problem), '');
    assert.equal(storySeconds(1), '1 second');
    assert.equal(storySeconds(80), '1 minute 20 seconds');
    assert.equal(storySeconds(120), '2 minutes');
});

test('the Story tab draws the bar, the beats, what is missing and the pace', () => {
    const html = outlineStoryHTML(ARM, problem, shotsOf(ARM, [12, 11, 8, 15, 8]), { sections: scriptSections(ARM) });
    assert.equal((html.match(/class="os-part /g) || []).length, 3);
    assert.match(html, /class="os-part os-c2" data-grow="34"/);
    assert.match(html, /<span class="os-name">Hook<\/span><span class="os-when">0:00 · 12s<\/span>/);
    // Half of Cold open is a shot row; the whole of What you need is a section row
    // A shot with no name of its own shows its section's name and its type, on one line
    assert.match(html, /data-card-id="2" data-cards="2" title="Cold open"><span class="os-dot scene-colour-1" aria-hidden="true"><\/span><span class="os-section">Cold open<\/span><span class="os-kind">Shot<\/span>/);
    assert.match(html, /data-scene-id="2" data-cards="3"><span class="os-dot scene-colour-2" aria-hidden="true"><\/span><span class="os-section">What you need<\/span><span class="os-when">8s/);
    assert.equal((html.match(/os-missing/g) || []).length, 2);
    // Only the first missing beat offers to add itself
    assert.equal((html.match(/data-os="add"/g) || []).length, 1);
    assert.match(html, /Nothing goes wrong yet\. It would fit in “First test”\./);
    assert.match(html, /data-os="add" data-beat="Setback" data-section="2">Add to First test</);
    assert.match(html, /How it is paced<\/strong>Stakes runs for 34 seconds/);
    assert.ok(!outlineStoryHTML(ARM, problem, shotsOf(ARM), { write: false, sections: scriptSections(ARM) }).includes('data-os="add"'));
    // Nothing written yet: every beat is missing and there is no bar
    const blank = outlineStoryHTML('', problem, [], { sections: [] });
    assert.ok(!blank.includes('os-bar'));
    assert.equal((blank.match(/os-missing/g) || []).length, 5);
    assert.match(blank, /Write a shot or two/);
});

test('the outline has Sections and Story tabs, and the story view is not on the page until asked for', () => {
    const html = fs.readFileSync(path.join(__dirname, '../../app/templates/storyboard_detail.html'), 'utf8');
    assert.match(html, /data-outline-tab="sections" aria-pressed="true">Sections</);
    assert.match(html, /data-outline-tab="story" aria-pressed="false">Story</);
    assert.match(html, /id="outline-story" class="outline-story" hidden/);
    const outline = fs.readFileSync(path.join(__dirname, '../../app/static/js/script_outline.js'), 'utf8');
    assert.ok(!outline.includes('function renderOutlineStory'), 'drawn by the lazy file');
});

// ---- A shape's detail in the gallery ----

test('every shape has its detail: a promise, the idea, where it fits, a step with two questions for each beat, a tip and pairs', () => {
    assert.deepEqual(Object.keys(STORY_SHAPE_DETAIL).sort(), STORY_SHAPES.map(s => s.id).sort());
    STORY_SHAPES.forEach((shape) => {
        const detail = storyShapeDetail(shape.id);
        ['promise', 'idea', 'good', 'less', 'tip'].forEach(part => assert.ok(detail[part] && !detail[part].includes('!'), `${shape.id} ${part}`));
        assert.equal(detail.steps.length, shape.beats.length, shape.id);
        detail.steps.forEach(step => assert.equal(step.length, 3, `${shape.id}: what to do and two questions`));
        assert.ok(detail.pairs.length >= 1);
        detail.pairs.forEach((id) => {
            assert.ok(storyShape(id), `${shape.id} pairs with ${id}`);
            assert.notEqual(id, shape.id);
        });
    });
});

test('an opened shape shows its detail and the button that uses it', () => {
    const now = { shape: storyShape('before-after'), beats: scriptBeats(SCRIPT) };
    const html = storyDetailHTML(problem, now);
    assert.match(html, /<h3 id="story-detail-name" class="story-detail-name" tabindex="-1">Problem, attempt, setback, fix</);
    assert.match(html, /Let the thing that went wrong carry the video/);
    assert.equal((html.match(/class="story-detail-step /g) || []).length, 5);
    assert.match(html, /<strong>Setback\.<\/strong> Show the moment it went wrong\.<ul><li>What did you expect/);
    assert.match(html, /<strong>Tip:<\/strong> Film the failure/);
    assert.match(html, /data-gallery-open="third-time">Third time lucky</);
    assert.match(html, /class="btn btn-primary" data-story="shape" data-shape="problem">Use this shape</);
    assert.match(html, /2 of 5 beats are in your script/);
    // The one in use says so and offers nothing to press
    const used = storyDetailHTML(problem, { shape: problem, beats: [] });
    assert.ok(!used.includes('Use this shape'));
    assert.match(used, /story-detail-in-use">In use</);
    assert.match(used, /None of its beats are in your script yet/);
});

test('the gallery marks the opened card and puts its detail beside the grid', () => {
    const now = { shape: storyShape('reveal'), beats: [] };
    setGalleryOpen('myth');
    const html = storyGalleryHTML(now);
    assert.match(html, /story-gallery-open" data-gallery-open="myth" aria-expanded="true" aria-controls="story-detail"/);
    assert.equal((html.match(/aria-expanded="true"/g) || []).length, 1);
    assert.match(html, /class="story-gallery-main story-gallery-reading"/);
    assert.match(html, /id="story-detail"[^>]*>.*Myth or fact/s);
    setGalleryOpen(null);
});

test('a named shot shows only its own name, in its section colour, naming the section on hover', () => {
    const text = ['### Software setup', '// Beat: Hook', '! SCREEN', '## Dependencies', 'One.', '', '! SHOT', 'Two.'].join('\n');
    const shots = shotsOf(text).map((shot, index) => ({ ...shot, shot: index, title: ['Dependencies', 'Shot'][index], untitled: index === 1 }));
    const html = outlineStoryHTML(text, problem, shots, { sections: scriptSections(text) });
    assert.match(html, /title="Software setup"><span class="os-dot scene-colour-1" aria-hidden="true"><\/span><span class="os-section">Dependencies<\/span><span class="os-when">/);
    assert.match(html, /<span class="os-section">Software setup<\/span><span class="os-kind">Shot<\/span>/);
    // Section names never come before a shot's own name
    assert.ok(!html.includes('Software setup</span><span class="os-section">'));
});
