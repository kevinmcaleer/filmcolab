const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadPage, renderTemplate } = require('./helpers');

const STYLE = fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'static', 'css', 'style.css'), 'utf8');

describe('flash messages', () => {
    test('float over the page rather than sitting in its flow', () => {
        const rule = STYLE.match(/#flash-messages\s*\{([^}]*)\}/);
        assert.ok(rule, 'style.css styles #flash-messages');
        assert.match(rule[1], /position:\s*fixed/);
        assert.match(rule[1], /right:/);
    });

    test('keep at most four on screen, dropping the oldest', async () => {
        const window = await loadPage({ template: 'base.html', scripts: ['app.js'] });
        for (let i = 1; i <= 6; i++) {
            window.showFlashMessage(`Message ${i}`, 'info');
        }
        const shown = [...window.document.querySelectorAll('#flash-messages .alert')].map(a => a.textContent.trim());
        assert.deepEqual(shown, ['Message 3', 'Message 4', 'Message 5', 'Message 6']);
    });
});

test('storyboard page has no back link; the header covers it', () => {
    assert.doesNotMatch(renderTemplate('storyboard_detail.html', {}), /Back to Storyboards/);
});
