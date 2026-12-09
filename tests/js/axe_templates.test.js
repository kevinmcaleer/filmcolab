// Runs axe on every page template as it is served, before any script fills it.
// It runs in jsdom with the rest of the unit tests, so it cannot judge colour
// or layout: tests/test_design_rules.py holds the contrast of every text pair,
// and tests/a11y/axe_pages.js runs axe in a real browser in both themes.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadPage } = require('./helpers');

const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const TEMPLATES = path.join(__dirname, '..', '..', 'app', 'templates');
const PAGES = fs.readdirSync(TEMPLATES).filter(name => name.endsWith('.html') && name !== 'base.html');

// Rules that need a real browser's layout or colours
const NEEDS_A_BROWSER = ['color-contrast', 'scrollable-region-focusable', 'target-size'];

async function axeOn(template) {
    const window = await loadPage({
        template,
        context: { storyboard_id: 1, app_version: 'test', token: 'abc' },
        scripts: [],
    });
    window.eval(AXE);
    return window.axe.run(window.document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
        rules: Object.fromEntries(NEEDS_A_BROWSER.map(rule => [rule, { enabled: false }])),
    });
}

describe('axe on the page templates', () => {
    test('every page template is checked', () => {
        assert.ok(PAGES.length >= 9, PAGES.join(', '));
    });

    for (const template of PAGES) {
        test(`${template} has no serious or critical issues`, async () => {
            const results = await axeOn(template);
            const blocking = results.violations
                .filter(violation => ['serious', 'critical'].includes(violation.impact))
                .map(violation => `${violation.id}: ${violation.nodes.map(node => node.target.join(' ')).join(', ')}`);
            assert.deepEqual([...blocking], []);
        });
    }
});
