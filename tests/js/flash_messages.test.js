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
        const shown = [...window.document.querySelectorAll('#flash-messages .flash-text')].map(a => a.textContent);
        assert.deepEqual(shown, ['Message 3', 'Message 4', 'Message 5', 'Message 6']);
    });

    test('show the message as text, with its kind as an icon and a spoken word', async () => {
        const window = await loadPage({ template: 'base.html', scripts: ['app.js'] });
        const toast = window.showFlashMessage('<img src=x> saved', 'success');
        assert.equal(toast.querySelector('img'), null);
        assert.equal(toast.querySelector('.flash-text').textContent, '<img src=x> saved');
        assert.ok(toast.querySelector('.flash-icon').classList.contains('bi-check-circle'));
        assert.equal(toast.querySelector('.visually-hidden').textContent, 'Done: ');
        assert.equal(toast.getAttribute('role'), 'status');
        assert.equal(toast.querySelector('.btn-close').getAttribute('aria-label'), 'Dismiss');
    });

    test('an error stays until it is dismissed; other toasts go after a few seconds', async () => {
        const window = await loadPage({ template: 'base.html', scripts: ['app.js'] });
        const timers = [];
        window.setTimeout = (fn, ms) => { timers.push(ms); return 0; };
        const error = window.showFlashMessage("Couldn't save the shot.", 'danger');
        assert.deepEqual(timers, []);
        assert.equal(error.getAttribute('role'), 'alert');
        window.showFlashMessage('Token copied.', 'success');
        assert.deepEqual(timers, [5000]);
    });

    test('counts say one thing or several', async () => {
        const window = await loadPage({ template: 'base.html', scripts: ['app.js'] });
        assert.equal(window.countOf(1, 'shot'), '1 shot');
        assert.equal(window.countOf(3, 'shot'), '3 shots');
        assert.equal(window.countOf(0, 'duplicate'), '0 duplicates');
    });
});

test('storyboard page has no back link; the header covers it', () => {
    assert.doesNotMatch(renderTemplate('storyboard_detail.html', {}), /Back to Storyboards/);
});
