const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const nlp = require('../../app/static/vendor/compromise-two.js');
const { breakdownLines, scanScript } = require('../../app/static/js/breakdown_scan.js');
const { findNames } = require('../../app/static/js/breakdown_names.js');
const { parseThings, singularForms } = require('../../app/static/js/breakdown_words.js');
const { BREAKDOWN_KNOWN_NAMES, scriptShots, buildBreakdown } = require('../../app/static/js/breakdown.js');
const { shotKind } = require('../../app/static/js/shot_kinds.js');

// How good the breakdown's suggestions are, measured on scripts with a hand
// list of what each needs (issue 364). Two numbers:
//   found:   of the things on the hand lists, how many the breakdown suggests
//   correct: of the things the breakdown suggests, how many are on a hand list
// The scripts and lists are tests/fixtures/breakdown/; gold.json holds the baseline.
const FIXTURES = path.join(__dirname, '../fixtures/breakdown');
const GOLD = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'gold.json'), 'utf8'));
const things = parseThings(fs.readFileSync(path.join(__dirname, '../../app/static/data/things.txt'), 'utf8'));

function words(name) {
    return name.toLowerCase().replace(/[^a-z0-9.' -]+/g, ' ').split(/[\s-]+/).filter(Boolean)
        .map(word => singularForms(word).at(-1));
}

// "SG90 servos" is the list's "servo", and "mat" its "cutting mat": the same
// last word, and one name's words all in the other. "Car" is not "car keys".
function sameThing(a, b) {
    const [short, long] = [words(a), words(b)].sort((x, y) => x.length - y.length);
    return short.length > 0 && short.at(-1) === long.at(-1) && short.every(word => long.includes(word));
}

function suggestionsFor(script) {
    const markdown = fs.readFileSync(path.join(FIXTURES, script.file), 'utf8');
    const candidates = scanScript(nlp, markdown, { characters: script.characters });
    const names = findNames(breakdownLines(markdown), { characters: script.characters, known: BREAKDOWN_KNOWN_NAMES });
    const screenShots = scriptShots(markdown).filter(shot => shotKind(shot.direction) === 'screen_recording').map(shot => shot.label);
    const breakdown = buildBreakdown({ candidates, names, things, style: script.style, markdown, screenShots });
    return breakdown.groups.flatMap(group => group.items.map(item => item.name));
}

function scoreScript(script) {
    const suggested = suggestionsFor(script);
    const missed = script.items.filter(item => !suggested.some(name => sameThing(name, item)));
    const counted = suggested.filter(name => !(script.optional || []).some(item => sameThing(name, item))
        || script.items.some(item => sameThing(name, item)));
    const extra = counted.filter(name => !script.items.some(item => sameThing(name, item)));
    return { file: script.file, style: script.style, items: script.items.length, missed, suggested: counted.length, extra };
}

function totals(scores) {
    const sum = (pick) => scores.reduce((total, score) => total + pick(score), 0);
    const items = sum(s => s.items);
    const suggested = sum(s => s.suggested);
    return {
        found: items ? (items - sum(s => s.missed.length)) / items : 1,
        correct: suggested ? (suggested - sum(s => s.extra.length)) / suggested : 1,
    };
}

const percent = (value) => `${Math.round(value * 100)}%`;

describe('breakdown score (issue 364)', () => {
    const scores = GOLD.scripts.map(scoreScript);
    const overall = totals(scores);

    test('prints the score of each script and of each writing style', () => {
        const lines = ['', 'Breakdown score: things found / suggestions correct'];
        for (const score of scores) {
            const own = totals([score]);
            lines.push(`  ${score.file.padEnd(14)} ${percent(own.found).padStart(4)} / ${percent(own.correct).padStart(4)}`
                + `   missed: ${score.missed.join(', ') || 'none'}   extra: ${score.extra.join(', ') || 'none'}`);
        }
        for (const style of ['film', 'youtube']) {
            const own = totals(scores.filter(score => score.style === style));
            lines.push(`  ${style.padEnd(14)} ${percent(own.found).padStart(4)} / ${percent(own.correct).padStart(4)}`);
        }
        lines.push(`  ${'all'.padEnd(14)} ${percent(overall.found).padStart(4)} / ${percent(overall.correct).padStart(4)}`
            + `   baseline ${percent(GOLD.baseline.found)} / ${percent(GOLD.baseline.correct)}, margin ${percent(GOLD.margin)}`);
        console.log(lines.join('\n'));
        assert.equal(scores.length, GOLD.scripts.length);
    });

    test('things found has not dropped below the baseline', () => {
        assert.ok(overall.found >= GOLD.baseline.found - GOLD.margin,
            `found ${percent(overall.found)}, baseline ${percent(GOLD.baseline.found)}`);
    });

    test('suggestions correct has not dropped below the baseline', () => {
        assert.ok(overall.correct >= GOLD.baseline.correct - GOLD.margin,
            `correct ${percent(overall.correct)}, baseline ${percent(GOLD.baseline.correct)}`);
    });

    test('every script has a hand list, and no thing is on it twice', () => {
        for (const script of GOLD.scripts) {
            assert.ok(fs.existsSync(path.join(FIXTURES, script.file)), script.file);
            assert.ok(script.items.length > 0, script.file);
            assert.equal(new Set(script.items).size, script.items.length, script.file);
        }
    });

    test('the scoring joins plurals and longer names, and nothing else', () => {
        assert.ok(sameThing('SG90 servos', 'servo'));
        assert.ok(sameThing('mat', 'cutting mat'));
        assert.ok(sameThing('Walkie-talkie', 'walkie-talkie'));
        assert.ok(!sameThing('breadboard', 'board'));
        assert.ok(!sameThing('Car', 'car keys'));
        assert.ok(!sameThing('Robot', 'robot arm'));
    });
});
