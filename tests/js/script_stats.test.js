const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadStoryboardPage } = require('./storyboard_page');

const SCRIPT = '### Hook\n\n! TALKING HEAD\n\nEver wanted a robot arm on your desk?\n\n// Note: smile\n\n### Parts\n\n! TOP DOWN\n\nFour servos and a Pico.\n';

describe('script stats (#326)', () => {
    test('counts spoken words and times them at the reading speed', async () => {
        const { window } = await loadStoryboardPage();
        assert.equal(window.countSpokenWords('Hello there.\n// Note: not said\n'), 2);
        assert.equal(window.speakingSeconds(150, 150), 60);
        assert.equal(window.speakingSeconds(150, 180), 50);
        window.setReadingSpeed(120);
        assert.equal(window.calculateDuration('one two three four five six'), 3 + 2);
        window.setReadingSpeed(null);
        assert.equal(window.eval('readingWordsPerMinute'), 150);
    });

    test('says time against the target, or over it', async () => {
        const { window } = await loadStoryboardPage();
        assert.deepEqual({ ...window.targetProgress(165, null) }, { text: '2:45', over: false });
        assert.deepEqual({ ...window.targetProgress(165, 480) }, { text: '2:45 of your 8:00 target', over: false });
        assert.deepEqual({ ...window.targetProgress(610, 480) }, { text: '2:10 over your 8:00 target', over: true });
    });

    test('the line under the script shows words, time, the shot you are on and saved state', async () => {
        const { window } = await loadStoryboardPage();
        window.eval("storyboard = { id: 7, title: 'Test', target_seconds: 480, words_per_minute: 150 }");
        window.initializeMarkdownEditor();
        const editor = window.document.getElementById('markdown-editor');
        editor.value = SCRIPT;
        const at = SCRIPT.indexOf('Four');
        editor.setSelectionRange(at, at);
        window.updateScriptStats();
        const text = (id) => window.document.getElementById(id).textContent;
        assert.equal(text('script-words'), '13 words');
        assert.match(text('script-time'), /^0:\d\d of your 8:00 target$/);
        assert.match(text('script-focus'), /^This shot: 0:\d\d$/);

        editor.setSelectionRange(SCRIPT.indexOf('Ever'), SCRIPT.indexOf(' on your'));
        window.updateScriptStats();
        assert.equal(text('script-focus'), 'Selection: 5 words, 0:02');

        editor.dispatchEvent(new window.Event('input', { bubbles: true }));
        assert.equal(text('script-save-state'), 'Saving…');
        await window.flushScriptSave();
        assert.equal(text('script-save-state'), 'Saved');
    });

    test('going offline says the text is kept on this device', async () => {
        const { window } = await loadStoryboardPage();
        window.eval("storyboard = { id: 7, title: 'Test' }");
        window.initializeMarkdownEditor();
        window.dispatchEvent(new window.Event('offline'));
        assert.equal(window.document.getElementById('script-save-state').textContent, 'Offline, kept on this device');
        window.dispatchEvent(new window.Event('online'));
        assert.equal(window.document.getElementById('script-save-state').textContent, 'Saved');
    });
});
