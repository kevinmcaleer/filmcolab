const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '../../app/static/css/style.css'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '');

// Declarations of the rule whose selector list is exactly `selectors`
function rule(selectors) {
    const match = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
        .find(([, list]) => list.split(',').map(s => s.trim()).join(', ') === selectors);
    return match ? match[2] : null;
}

test('project card actions are hidden until hover or keyboard focus', () => {
    assert.match(rule('.storyboard-card .storyboard-actions'), /opacity:\s*0/);
    assert.match(
        rule('.storyboard-card:hover .storyboard-actions, .storyboard-card:focus-within .storyboard-actions'),
        /opacity:\s*1/
    );
});

test('hiding uses opacity only, so the footer keeps its height', () => {
    assert.doesNotMatch(rule('.storyboard-card .storyboard-actions'), /display|visibility|height/);
});

test('touch screens always show the actions', () => {
    assert.match(css, /@media \(hover: none\)\s*\{\s*\.storyboard-card \.storyboard-actions\s*\{\s*opacity:\s*1/);
});
