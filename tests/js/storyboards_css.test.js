const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '../../app/static/css/storyboards.css'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '');

// Declarations of the rule whose selector list is exactly `selectors`
function rule(selectors) {
    const match = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
        .find(([, list]) => list.split(',').map(s => s.trim()).join(', ') === selectors);
    return match ? match[2] : null;
}

test('the whole tile opens the project, and the menu sits above that link', () => {
    assert.match(rule('.project-tile-name::after'), /position:\s*absolute/);
    assert.match(rule('.project-tile'), /position:\s*relative/);
    assert.match(rule('.project-tile .storyboard-actions'), /z-index:\s*1/);
});

test('the tile menu is always there, so touch and keyboard users can find it', () => {
    assert.doesNotMatch(rule('.project-tile .storyboard-actions'), /opacity|display|visibility/);
});

test('there is a colour class for each of the eight scene colours, and the strip reads it', () => {
    const theme = fs.readFileSync(path.join(__dirname, '../../app/static/css/theme.css'), 'utf8');
    for (let n = 1; n <= 8; n++) {
        assert.match(theme, new RegExp(`\\.scene-colour-${n} \\{ --scene: var\\(--fc-color-scene-${n}\\); \\}`));
    }
    assert.match(rule('.project-strip-scene'), /background:\s*var\(--scene\)/);
});

test('folder rows are 32px with the soft accent on the selected one', () => {
    assert.match(rule('.folder-row'), /height:\s*32px/);
    assert.match(rule('.folder-row.active'), /var\(--fc-color-accent-soft\)/);
});
