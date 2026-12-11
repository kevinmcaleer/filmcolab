// Script history (issue #300)
const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { loadStoryboardPage } = require('./storyboard_page');
const { fakeBootstrap, settle } = require('./helpers');

describe('diffScriptLines', () => {
    let window;
    beforeEach(async () => { ({ window } = await loadStoryboardPage()); });
    const diff = (a, b) => JSON.parse(JSON.stringify(window.diffScriptLines(a, b)));

    test('marks lines only in the version as added and only now as removed', () => {
        assert.deepEqual(diff('a\nb\nc', 'a\nx\nc'), [['same', 'a'], ['removed', 'b'], ['added', 'x'], ['same', 'c']]);
    });

    test('identical scripts are all the same', () => {
        assert.deepEqual(diff('a\nb', 'a\nb'), [['same', 'a'], ['same', 'b']]);
    });

    test('lines added at the end', () => {
        assert.deepEqual(diff('a', 'a\n// note'), [['same', 'a'], ['added', '// note']]);
    });
});

describe('script history panel', () => {
    let window;
    let api;
    let doc;
    const OLD = '### A\n\n! WIDE\n\n// a comment I lost\nHi\n';
    beforeEach(async () => {
        ({ window, api } = await loadStoryboardPage());
        window.bootstrap = fakeBootstrap(window);
        doc = window.document;
        doc.getElementById('markdown-editor').value = '### A\n\n! WIDE\n\nHi\n';
        await window.syncMarkdownToCardsRealtime();
        await window.loadStoryboard();
        const request = api.request.bind(api);
        api.request = async (endpoint, options = {}) => {
            const base = '/api/script/storyboards/7/versions';
            if (endpoint === base) return [{ id: 3, created_at: '2026-12-11T09:00:00Z', author: 'kev', lines: 6 }];
            if (endpoint === `${base}/3`) return { id: 3, created_at: '2026-12-11T09:00:00Z', author: 'kev', lines: 6, markdown: OLD };
            if (endpoint === `${base}/3/restore`) {
                api.requests.push({ method: 'POST', endpoint });
                api.writeScript(OLD);
                return { created: 0, updated: 1, deleted: 0, scenes: 1, shots: 1, warnings: [] };
            }
            return request(endpoint, options);
        };
    });

    test('lists versions, shows the difference and restores one', async () => {
        await window.openScriptVersions();
        const items = doc.querySelectorAll('#script-versions-list button');
        assert.equal(items.length, 1);
        assert.match(items[0].textContent, /kev$/);
        assert.equal(doc.getElementById('restore-script-version').disabled, true);

        items[0].click();
        await settle();
        const added = [...doc.querySelectorAll('#script-version-diff .diff-added')].map(el => el.textContent);
        assert.deepEqual(added, ['+ // a comment I lost\n']);
        assert.equal(doc.getElementById('restore-script-version').disabled, false);

        await window.restoreScriptVersion();
        assert.equal(doc.getElementById('markdown-editor').value, OLD);
        assert.ok(api.requests.some(r => r.endpoint.endsWith('/versions/3/restore')));
        assert.equal(api.script, OLD);
    });

    test('a project with no versions says how they are kept', async () => {
        const request = api.request;
        api.request = async (endpoint, options) => endpoint.endsWith('/versions') ? [] : request(endpoint, options);
        await window.openScriptVersions();
        assert.equal(doc.getElementById('script-versions-empty').hidden, false);
    });
});
