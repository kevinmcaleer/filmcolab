const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');

// The experiment of issue 365 is a script, not part of the app. This keeps it
// running as the rules and the test set change, and holds its finding: the
// trained scorer does not beat the rules, so it is not shipped.
test('the scorer experiment runs and the rules still come out ahead', () => {
    const out = execFileSync('node', [path.join(__dirname, '../../scripts/breakdown_scorer_experiment.js')], { encoding: 'utf8' });
    const pair = (label) => {
        const line = out.split('\n').filter(one => one.includes(label))[1]; // at the 0.5 threshold
        const [found, correct] = line.match(/[\d.]+%/g).map(parseFloat);
        return { found, correct };
    };
    const rules = pair('rules as shipped');
    for (const label of ['rules, filtered by scorer', 'rules plus scorer rescues', 'scorer alone']) {
        const tried = pair(label);
        assert.ok(tried.found + tried.correct <= rules.found + rules.correct, `${label}: ${JSON.stringify(tried)} against ${JSON.stringify(rules)}`);
    }
    assert.match(out, /Model size: 13 numbers/);
});
