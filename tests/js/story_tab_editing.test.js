// Editing in the outline's Story tab (story_beats.js): moving and adding rows
// changes the script's order with the Sections tab's code, and keeps every
// shot in the beat it should be in.

const { test, describe, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadStoryboardPage } = require('./storyboard_page');

const SOURCE = fs.readFileSync(path.join(__dirname, '../../app/static/js/story_beats.js'), 'utf8');

const SCRIPT = [
    '// Title: Robot arm', '',
    '### Hook', '// Beat: Hook', '', '! TALKING HEAD', 'A biscuit arm.', '',
    '### Intro', '', '! B-ROLL', 'Hello.', '',
    '### Problems', '// BEAT: Setback', '', '! TOP-DOWN', 'It twitched.', '',
    '### Wiring', '', '! TOP-DOWN', '## Power', 'Five volts.', '', '! SCREEN', '## Code', 'Run it.', '',
    '### Fix', '// Beat: Turning point', '', '! TALKING HEAD', 'One ground.', '',
    '### Outro', '// Beat: Payoff', '', '! TALKING HEAD', 'It works.', '',
].join('\n');

describe('the Story tab edits the script', () => {
    let w;
    before(async () => {
        ({ window: w } = await loadStoryboardPage());
        w.eval(`${SOURCE}\nwindow.storyRules = { scriptShotPlaces, beatNamesOfShots, setShotBeats, moveStoryRow, addStoryShot, scriptSections, scriptBeats };`);
    });
    const names = text => Array.from(w.storyRules.beatNamesOfShots(text));
    const sections = text => Array.from(w.storyRules.scriptSections(text)).map(s => s.title);

    test('each shot has its place and its beat', () => {
        assert.deepEqual(Array.from(w.storyRules.scriptShotPlaces(SCRIPT)).map(p => [p.group, p.shot]), [[0, 0], [1, 0], [2, 0], [3, 0], [3, 1], [4, 0], [5, 0]]);
        assert.deepEqual(names(SCRIPT), ['Hook', 'Hook', 'Setback', 'Setback', 'Setback', 'Turning point', 'Payoff']);
    });

    test('a section moved within its beat moves in the script, and no beat line changes', () => {
        // Wiring up above Problems, both in Setback: dropped before Problems, the first row of the list
        const text = w.storyRules.moveStoryRow(SCRIPT, { group: 1, shot: 0, section: true }, { after: { group: 0, shot: 0 }, before: null, beat: 'Hook' });
        assert.equal(text, SCRIPT, 'dropped where it was');
        const moved = w.storyRules.moveStoryRow(SCRIPT, { group: 2, shot: 0, section: true }, { after: { group: 3, shot: 1 }, before: null, beat: 'Setback' });
        assert.deepEqual(sections(moved), ['Hook', 'Intro', 'Wiring', 'Problems', 'Fix', 'Outro']);
        // Wiring now opens the Setback, so the line is under its heading, in the words the script used
        assert.deepEqual(names(moved), ['Hook', 'Hook', 'Setback', 'Setback', 'Setback', 'Turning point', 'Payoff']);
        assert.match(moved, /### Wiring\n\/\/ BEAT: Setback\n/);
        assert.equal((moved.match(/setback/gi) || []).length, 1);
    });

    test('a section dropped in another beat takes that beat, and the rest keep theirs', () => {
        // Intro (Hook) dropped after Fix, in Turning point
        const moved = w.storyRules.moveStoryRow(SCRIPT, { group: 1, shot: 0, section: true }, { after: { group: 4, shot: 0 }, before: null, beat: 'Turning point' });
        assert.deepEqual(sections(moved), ['Hook', 'Problems', 'Wiring', 'Fix', 'Intro', 'Outro']);
        assert.deepEqual(names(moved), ['Hook', 'Setback', 'Setback', 'Setback', 'Turning point', 'Turning point', 'Payoff']);
        assert.ok(moved.includes('Hello.'));
    });

    test('the row that opened a beat leaves the beat behind for the rows after it', () => {
        // Problems carries the Setback line; dropped at the top of Payoff, before Outro
        const moved = w.storyRules.moveStoryRow(SCRIPT, { group: 2, shot: 0, section: true }, { after: null, before: { group: 5, shot: 0 }, beat: 'Payoff' });
        assert.deepEqual(sections(moved), ['Hook', 'Intro', 'Wiring', 'Fix', 'Problems', 'Outro']);
        assert.deepEqual(names(moved), ['Hook', 'Hook', 'Setback', 'Setback', 'Turning point', 'Payoff', 'Payoff']);
        assert.match(moved, /### Wiring\n\/\/ BEAT: Setback\n/);
        assert.match(moved, /### Problems\n\/\/ Beat: Payoff\n/);
    });

    test('a shot of a longer section moves alone, and joins the section it is dropped in', () => {
        // Wiring's Code shot dropped after the Hook section's shot, in Hook
        const moved = w.storyRules.moveStoryRow(SCRIPT, { group: 3, shot: 1, section: false }, { after: { group: 0, shot: 0 }, before: null, beat: 'Hook' });
        assert.deepEqual(sections(moved), sections(SCRIPT));
        assert.deepEqual(Array.from(w.storyRules.scriptShotPlaces(moved)).map(p => [p.group, p.shot]), [[0, 0], [0, 1], [1, 0], [2, 0], [3, 0], [4, 0], [5, 0]]);
        assert.deepEqual(names(moved), ['Hook', 'Hook', 'Hook', 'Setback', 'Setback', 'Turning point', 'Payoff']);
        assert.ok(moved.indexOf('## Code') < moved.indexOf('### Intro'));
    });

    test('a row dropped on a beat with no rows only takes the beat', () => {
        const moved = w.storyRules.moveStoryRow(SCRIPT, { group: 1, shot: 0, section: true }, { after: null, before: null, beat: 'Stakes' });
        assert.deepEqual(sections(moved), sections(SCRIPT));
        assert.deepEqual(names(moved), ['Hook', 'Stakes', 'Setback', 'Setback', 'Setback', 'Turning point', 'Payoff']);
        assert.match(moved, /### Intro\n\/\/ Beat: Stakes\n/);
        // A shot in the middle of a section: the line goes above the shot, and the next shot keeps its beat
        const inner = w.storyRules.moveStoryRow(SCRIPT, { group: 3, shot: 0, section: false }, { after: null, before: null, beat: 'Stakes' });
        assert.deepEqual(names(inner), ['Hook', 'Hook', 'Setback', 'Stakes', 'Setback', 'Turning point', 'Payoff']);
    });

    test('a beat line that holds no shots yet is kept', () => {
        const laid = SCRIPT.replace('### Outro', '### Later\n// Beat: Open loop\n// What question can you raise now?\n\n### Outro');
        const moved = w.storyRules.moveStoryRow(laid, { group: 1, shot: 0, section: true }, { after: { group: 4, shot: 0 }, before: null, beat: 'Turning point' });
        assert.ok(moved.includes('### Later\n// Beat: Open loop\n// What question can you raise now?'));
        assert.deepEqual(names(moved).slice(-2), ['Turning point', 'Payoff']);
    });

    test('a new shot goes under the row and into its beat', () => {
        const added = w.storyRules.addStoryShot(SCRIPT, 1, 1, 'Why bother', 'Hook', 'B-ROLL');
        assert.match(added, /Hello\.\n\n! B-ROLL\n\n?## Why bother/);
        assert.deepEqual(names(added), ['Hook', 'Hook', 'Hook', 'Setback', 'Setback', 'Setback', 'Turning point', 'Payoff']);
        // After the last row of a beat whose next beat line sits right below it
        const tight = SCRIPT.replace('It twitched.\n\n### Wiring', 'It twitched.\n// Beat: Stakes\n### Wiring');
        assert.deepEqual(names(tight), ['Hook', 'Hook', 'Setback', 'Stakes', 'Stakes', 'Turning point', 'Payoff']);
        const under = w.storyRules.addStoryShot(tight, 2, 1, 'Smoke', 'Setback', 'SHOT');
        assert.deepEqual(names(under), ['Hook', 'Hook', 'Setback', 'Setback', 'Stakes', 'Stakes', 'Turning point', 'Payoff']);
    });
});
