// The project page's buttons call their handler through data-page-action, not inline onclick (#68)
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadStoryboardPage } = require('./storyboard_page');

describe('project page buttons', () => {
    test('the template has no inline onclick', () => {
        const page = fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'templates', 'storyboard_detail.html'), 'utf8');
        assert.doesNotMatch(page, /onclick=/);
    });

    test('a click calls the named handler with its argument', async () => {
        const { window } = await loadStoryboardPage();
        try {
            const calls = [];
            window.openSidebarTab = (tab) => calls.push(['openSidebarTab', tab]);
            window.exportJSON = (...args) => calls.push(['exportJSON', ...args]);
            window.document.getElementById('comments-item').click();
            const exportLink = window.document.querySelector('[data-page-action="exportJSON"]');
            const event = new window.MouseEvent('click', { bubbles: true, cancelable: true });
            exportLink.dispatchEvent(event);
            assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['openSidebarTab', 'comments'], ['exportJSON']]);
            assert.equal(event.defaultPrevented, true, 'a href="#" link does not jump to the top');
        } finally {
            window.close();
        }
    });

    test('an unknown handler is ignored', async () => {
        const { window } = await loadStoryboardPage();
        try {
            const button = window.document.createElement('button');
            button.dataset.pageAction = 'noSuchHandler';
            window.document.body.appendChild(button);
            assert.doesNotThrow(() => button.click());
        } finally {
            window.close();
        }
    });
});

describe('names drawn into the page are escaped', () => {
    test("a character's initials can't open a tag", async () => {
        const { window } = await loadStoryboardPage();
        try {
            const html = window.createCharacterItemHTML({ id: 1, name: '<img src=x>', aliases: [] });
            assert.match(html, /character-avatar">&lt;/);
            assert.doesNotMatch(html, /<img/);
        } finally {
            window.close();
        }
    });
});
