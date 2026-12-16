const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { loadStoryboardPage } = require('./storyboard_page');

describe('insertMissingShotMarkers', () => {
    let window;
    beforeEach(async () => { ({ window } = await loadStoryboardPage()); });
    const fix = (markdown) => window.insertMissingShotMarkers(markdown).markdown;

    test('adds the marker between a scene heading and its dialogue', () => {
        assert.equal(fix('### INT. KITCHEN - DAY\n\n@KEV\nHello'), '### INT. KITCHEN - DAY\n\n! SHOT\n\n@KEV\nHello');
    });

    test('keeps a blank line each side when the content follows the heading directly', () => {
        assert.equal(fix('### A\nKev walks in.'), '### A\n\n! SHOT\n\nKev walks in.');
    });

    test('leaves a heading that already has a shot alone', () => {
        const markdown = '### A\n\n! WIDE SHOT\n\n@KEV\nHello';
        assert.equal(fix(markdown), markdown);
        assert.equal(window.insertMissingShotMarkers(markdown).insertions.length, 0);
    });

    test('puts the marker directly after the heading, before comments, so the shot owns them', () => {
        assert.equal(fix('### A\n// Duration: 5s\n\nAction.'), '### A\n\n! SHOT\n\n// Duration: 5s\n\nAction.');
    });

    test('does not add an empty shot between consecutive headings', () => {
        assert.equal(fix('### A\n\n### B\n\n! CLOSE UP\nHi'), '### A\n\n### B\n\n! CLOSE UP\nHi');
    });

    test('leaves headings followed by a separator, a shot title or nothing', () => {
        for (const markdown of ['### A\n\n---\n\n### B', '### A\n## Opening', '### A\n\n// note only\n', '### A']) {
            assert.equal(fix(markdown), markdown);
        }
    });

    test('fixes every scene that needs it and reports where', () => {
        const { markdown, insertions } = window.insertMissingShotMarkers('### A\n\nOne.\n\n### B\n\n! WIDE\nTwo.\n\n### C\n\nThree.');
        assert.equal(markdown, '### A\n\n! SHOT\n\nOne.\n\n### B\n\n! WIDE\nTwo.\n\n### C\n\n! SHOT\n\nThree.');
        assert.deepEqual([...insertions].map(i => i.at), [5, 38]);
    });

    test('gives text before the first heading a shot, below the front matter (#323)', () => {
        assert.equal(fix('// Title: Demo\nSome intro.\n\n### A\n\n! WIDE\nHi'), '// Title: Demo\n! SHOT\n\nSome intro.\n\n### A\n\n! WIDE\nHi');
    });

    test('a plainly written script becomes one shot (#323)', () => {
        const plain = '# Hook\nEver wanted a robot arm?\n\n# Intro\nHi robot makers.';
        assert.equal(fix(plain), `! SHOT\n\n${plain}`);
        const cards = window.parseMarkdownToScenes(fix(plain)).cards;
        assert.equal(cards.length, 1);
        assert.ok(cards[0].content.includes('Hi robot makers.'));
        assert.ok(!cards[0].missingMarker);
    });

    test('gives text after a separator or a shot title its own shot (#323)', () => {
        assert.equal(fix('### A\n\n! WIDE\nHi\n\n---\n\nLoose text'), '### A\n\n! WIDE\nHi\n\n---\n\n! SHOT\n\nLoose text');
        assert.equal(fix('### A\n## Opening\nWords'), '### A\n## Opening\n! SHOT\n\nWords');
    });

    test('leaves headings, titles and comments with no text after them alone', () => {
        for (const markdown of ['// Title: Demo\n// Author: Kev\n', '## Only a title', '', '### A\n\n! WIDE']) {
            assert.equal(fix(markdown), markdown);
        }
    });

    test('is idempotent', () => {
        const once = fix('### A\n\nOne.\n\n### B\nTwo.');
        assert.equal(fix(once), once);
    });
});

describe('editor integration', () => {
    let window;
    let api;
    let editor;
    beforeEach(async () => {
        ({ window, api } = await loadStoryboardPage());
        window.eval("storyboard = { id: 7, title: 'Test' }");
        window.initializeMarkdownEditor();
        editor = window.document.getElementById('markdown-editor');
    });

    test('keeps the caret on the same character after an insertion', () => {
        editor.value = '### A\n\n@KEV\nHello';
        const caret = editor.value.indexOf('llo');
        editor.setSelectionRange(caret, caret);
        assert.equal(window.fixMissingShotMarkers(editor), true);
        assert.equal(editor.value, '### A\n\n! SHOT\n\n@KEV\nHello');
        assert.equal(editor.value.slice(editor.selectionStart), 'llo');
    });

    test('a caret on the heading line stays put', () => {
        editor.value = '### A\n\n@KEV\nHello';
        editor.setSelectionRange(5, 5);
        window.fixMissingShotMarkers(editor);
        assert.equal(editor.selectionStart, 5);
    });

    test('saving adds the marker under a typed scene heading', async () => {
        editor.value = '### Stakes\n\nSo far.';
        await window.saveScriptNow(editor);
        assert.equal(editor.value, '### Stakes\n\n! SHOT\n\nSo far.');
    });

    test('live, saving leaves the marker to the server, so a typed heading gets one shot, not two', async () => {
        const typed = '### Stakes\n\nSo far.';
        window.eval(`liveScript.start(${JSON.stringify(typed)}, 1)`);
        editor.value = typed;
        await window.saveScriptNow(editor);
        // The server adds `! SHOT` as it saves the room's text and sends it
        // back; this device adding its own as well landed both (two shots)
        assert.equal(editor.value, typed);
    });

    test('does nothing when every scene has a shot', () => {
        editor.value = '### A\n\n! WIDE\nHi';
        assert.equal(window.fixMissingShotMarkers(editor), false);
        assert.equal(editor.value, '### A\n\n! WIDE\nHi');
    });

    test('a paste arrives with its markers already added', () => {
        editor.value = 'before\n';
        editor.setSelectionRange(7, 7);
        let inputs = 0;
        editor.addEventListener('input', () => inputs++);
        const event = new window.Event('paste', { bubbles: true, cancelable: true });
        event.clipboardData = { getData: () => '### INT. KITCHEN - DAY\n\n@KEV\nHello' };
        editor.dispatchEvent(event);
        assert.ok(event.defaultPrevented);
        assert.equal(editor.value, 'before\n### INT. KITCHEN - DAY\n\n! SHOT\n\n@KEV\nHello');
        assert.equal(inputs, 1);
    });

    test('a paste that needs no markers is left to the browser', () => {
        const event = new window.Event('paste', { bubbles: true, cancelable: true });
        event.clipboardData = { getData: () => 'just words' };
        editor.dispatchEvent(event);
        assert.ok(!event.defaultPrevented);
    });

    test('the fixed script syncs to one shot with no missing-marker warning', async () => {
        editor.value = window.insertMissingShotMarkers('### INT. KITCHEN - DAY\n\n@KEV\nHello').markdown;
        await window.syncMarkdownToCardsRealtime();
        const { scenes } = api.hierarchy();
        assert.equal(scenes.length, 1);
        assert.equal(scenes[0].shots.length, 1);
        assert.equal(scenes[0].shots[0].camera_direction, 'SHOT');
        assert.ok(!window.document.getElementById('status-bar-text').textContent.includes('Missing'));
    });

    test('the script is saved as typed, comments included, in one request', async () => {
        const script = '// Author: Kev\n\n### A\n// under the heading\n\n! WIDE\n\n// a comment\n@KEV\nHello\n';
        editor.value = script;
        const before = api.requests.length;
        await window.syncMarkdownToCardsRealtime();
        const saves = api.requests.slice(before).filter(r => r.method !== 'GET');
        assert.deepEqual(saves.map(r => [r.method, r.endpoint]), [['PUT', '/api/script/storyboards/7/markdown']]);
        assert.equal(api.script, script);
        editor.value = '';
        await window.updateMarkdownFromCards();
        assert.equal(editor.value, script);
    });
});
