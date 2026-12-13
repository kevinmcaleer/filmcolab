#!/usr/bin/env node
// Experiment for issue 365, step 1: does a tiny trained scorer over the
// rule-based candidates beat the rules?
//
//   node scripts/breakdown_scorer_experiment.js
//
// The scorer is a logistic regression over a dozen clues about each noun the
// scan finds (is it on the things list, is it handled by a verb such as
// "grabs", is it only ever spoken...). It is trained on six of the test
// scripts and scored on the seventh, for each script in turn, so no script is
// scored by a model that saw its hand list. Nothing here ships: the page does
// not load this file.
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const JS = path.join(ROOT, 'app/static/js');
const nlp = require(path.join(ROOT, 'app/static/vendor/compromise-two.js'));
const { breakdownLines, scanScript } = require(path.join(JS, 'breakdown_scan.js'));
const { findNames } = require(path.join(JS, 'breakdown_names.js'));
const { parseThings, singularForms } = require(path.join(JS, 'breakdown_words.js'));
const { BREAKDOWN_KNOWN_NAMES, scriptShots, buildBreakdown, classifyCandidate } = require(path.join(JS, 'breakdown.js'));
const { shotKind } = require(path.join(JS, 'shot_kinds.js'));

const FIXTURES = path.join(ROOT, 'tests/fixtures/breakdown');
const GOLD = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'gold.json'), 'utf8'));
const things = parseThings(fs.readFileSync(path.join(ROOT, 'app/static/data/things.txt'), 'utf8'));

// --- The same matching as tests/js/breakdown_score.test.js ---

function words(name) {
    return name.toLowerCase().replace(/[^a-z0-9.' -]+/g, ' ').split(/[\s-]+/).filter(Boolean)
        .map(word => singularForms(word).at(-1));
}

function sameThing(a, b) {
    const [short, long] = [words(a), words(b)].sort((x, y) => x.length - y.length);
    return short.length > 0 && short.at(-1) === long.at(-1) && short.every(word => long.includes(word));
}

function score(script, suggested) {
    const optional = script.optional || [];
    const onList = name => script.items.some(item => sameThing(name, item));
    const counted = suggested.filter(name => onList(name) || !optional.some(item => sameThing(name, item)));
    return {
        items: script.items.length,
        missed: script.items.filter(item => !suggested.some(name => sameThing(name, item))).length,
        suggested: counted.length,
        extra: counted.filter(name => !onList(name)).length,
    };
}

function totals(scores) {
    const sum = pick => scores.reduce((total, one) => total + one[pick], 0);
    return {
        found: (sum('items') - sum('missed')) / sum('items'),
        correct: sum('suggested') ? (sum('suggested') - sum('extra')) / sum('suggested') : 1,
    };
}

// --- Clues about one candidate ---

const HANDLING = new Set(('grab grabs grabbed hold holds holding held pick picks picked take takes took pull pulls pulled '
    + 'push pushes pushed put puts drop drops dropped slide slides slid carry carries carrying hand hands handed lift lifts '
    + 'open opens opened close closes plug plugs plugged unplug connect connects connected solder solders soldered '
    + 'screw screws tighten tightens cut cuts glue glues tape tapes wear wears wearing use uses used using hide hides '
    + 'wave waves throw throws thrown catch catches pour pours fill fills press presses pressed place places placed '
    + 'attach attaches fit fits mount mounts insert inserts remove removes check checks light lights unbox unboxes').split(' '));
const ARTICLES = new Set('a an the his her their my your our this that these those some two three four five six'.split(' '));
const ABSTRACT = /(tion|sion|ment|ness|ity|ance|ence|ship|ism)s?$/;

function contextClues(candidate, lines) {
    const head = candidate.head.toLowerCase();
    let handled = 0;
    let article = 0;
    for (const where of candidate.found) {
        const line = lines.find(one => one.line === where.line);
        if (!line) continue;
        const tokens = line.text.toLowerCase().split(/[^a-z0-9'-]+/).filter(Boolean);
        tokens.forEach((token, at) => {
            if (!singularForms(token).includes(head) && token !== head) return;
            const before = tokens.slice(Math.max(0, at - 5), at);
            if (before.some(word => HANDLING.has(word))) handled = 1;
            if (before.slice(-3).some(word => ARTICLES.has(word))) article = 1;
        });
    }
    return { handled, article };
}

const FEATURES = ['bias', 'on the things list', 'list says set piece', 'in an action line', 'only spoken',
    'mentions (log)', 'more than one word', 'has a describing word', 'handled by a verb', 'has an article',
    'abstract ending', 'has a digit', 'YouTube style'];

function featuresOf(candidate, lines, style) {
    const listed = classifyCandidate(candidate, things);
    const { handled, article } = contextClues(candidate, lines);
    return [
        1,
        listed ? 1 : 0,
        listed && listed.category === 'set' ? 1 : 0,
        candidate.action > 0 ? 1 : 0,
        candidate.action === 0 ? 1 : 0,
        Math.log(1 + candidate.action + candidate.dialogue),
        candidate.phrase.includes(' ') ? 1 : 0,
        candidate.described !== candidate.phrase ? 1 : 0,
        handled,
        article,
        ABSTRACT.test(candidate.head) ? 1 : 0,
        /\d/.test(candidate.phrase) ? 1 : 0,
        style === 'youtube' ? 1 : 0,
    ];
}

// --- Logistic regression, plain gradient descent with a little L2 ---

const sigmoid = z => 1 / (1 + Math.exp(-z));
const dot = (w, x) => w.reduce((total, weight, i) => total + weight * x[i], 0);

function train(rows, { steps = 4000, rate = 0.3, l2 = 0.01 } = {}) {
    const w = new Array(FEATURES.length).fill(0);
    for (let step = 0; step < steps; step++) {
        const gradient = new Array(w.length).fill(0);
        for (const { x, y } of rows) {
            const error = sigmoid(dot(w, x)) - y;
            for (let i = 0; i < w.length; i++) gradient[i] += error * x[i];
        }
        for (let i = 0; i < w.length; i++) w[i] -= rate * (gradient[i] / rows.length + (i ? l2 * w[i] : 0));
    }
    return w;
}

// --- The scripts ---

const scripts = GOLD.scripts.map((script) => {
    const markdown = fs.readFileSync(path.join(FIXTURES, script.file), 'utf8');
    const lines = breakdownLines(markdown);
    const candidates = scanScript(nlp, markdown, { characters: script.characters });
    const names = findNames(lines, { characters: script.characters, known: BREAKDOWN_KNOWN_NAMES });
    const screenShots = scriptShots(markdown).filter(shot => shotKind(shot.direction) === 'screen_recording').map(shot => shot.label);
    const breakdown = buildBreakdown({ candidates, names, things, style: script.style, markdown, screenShots });
    const rules = breakdown.groups.flatMap(group => group.items.map(item => item.name));
    const all = [...script.items, ...(script.optional || [])];
    const rows = candidates.map(candidate => ({
        candidate,
        x: featuresOf(candidate, lines, script.style),
        y: script.items.some(item => sameThing(candidate.described, item) || sameThing(candidate.phrase, item)) ? 1 : 0,
        optional: !script.items.some(item => sameThing(candidate.phrase, item)) && all.some(item => sameThing(candidate.phrase, item)),
    }));
    // The most a scorer over these candidates could find
    const reachable = script.items.filter(item => candidates.some(c => sameThing(c.phrase, item) || sameThing(c.described, item))
        || rules.some(name => sameThing(name, item))).length;
    return { script, rows, rules, reachable };
});

// Suggestions with no two for the same thing
function distinct(names) {
    return names.filter((name, i) => !names.slice(0, i).some(earlier => sameThing(earlier, name)));
}

function run(threshold) {
    const results = { rules: [], filter: [], rescue: [], scorer: [] };
    for (const held of scripts) {
        const w = train(scripts.filter(one => one !== held).flatMap(one => one.rows.filter(row => !row.optional)));
        const chance = row => sigmoid(dot(w, row.x));
        const best = name => Math.max(0, ...held.rows.filter(row => sameThing(row.candidate.phrase, name)
            || sameThing(row.candidate.described, name)).map(chance));
        const liked = held.rows.filter(row => chance(row) >= threshold).map(row => row.candidate.described);
        results.rules.push(score(held.script, held.rules));
        // Filter: the rules' suggestions the scorer also likes
        results.filter.push(score(held.script, held.rules.filter(name => best(name) >= threshold)));
        // Rescue: the rules' suggestions, plus what the scorer likes that the rules left out
        results.rescue.push(score(held.script, distinct([...held.rules, ...liked])));
        // Scorer alone
        results.scorer.push(score(held.script, distinct(liked)));
    }
    return results;
}

const percent = value => `${(value * 100).toFixed(1)}%`;
const examples = scripts.flatMap(one => one.rows);
const items = scripts.reduce((total, one) => total + one.script.items.length, 0);
const reachable = scripts.reduce((total, one) => total + one.reachable, 0);

console.log(`Scripts: ${scripts.length}. Candidates: ${examples.length}, of which ${examples.filter(row => row.y).length} are on a hand list.`);
console.log(`Things on the hand lists: ${items}. Reachable by any scorer over the candidates: ${reachable} (${percent(reachable / items)}).`);
console.log('');
console.log('Each script scored by a model trained on the other six (found / correct):');
for (const threshold of [0.3, 0.5, 0.7]) {
    const results = run(threshold);
    console.log(`  keep when the scorer gives ${threshold} or more`);
    for (const [name, label] of [['rules', 'rules as shipped'], ['filter', 'rules, filtered by scorer'], ['rescue', 'rules plus scorer rescues'], ['scorer', 'scorer alone']]) {
        const total = totals(results[name]);
        console.log(`    ${label.padEnd(28)} ${percent(total.found).padStart(6)} / ${percent(total.correct).padStart(6)}`);
    }
}
console.log('');
const w = train(examples.filter(row => !row.optional));
console.log('Weights when trained on all seven scripts (positive means more likely a thing to bring):');
FEATURES.forEach((name, i) => console.log(`    ${name.padEnd(24)} ${w[i].toFixed(2).padStart(6)}`));
console.log(`Model size: ${FEATURES.length} numbers, about ${JSON.stringify(w.map(v => Number(v.toFixed(3)))).length} bytes.`);
