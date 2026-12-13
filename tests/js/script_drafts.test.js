// Unsaved script text kept on this device (issue #298)
const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { loadStoryboardPage } = require('./storyboard_page');

describe('script drafts', () => {
    let window;
    let api;
    beforeEach(async () => { ({ window, api } = await loadStoryboardPage()); });

    test('a draft is kept until the server has the same text', () => {
        window.saveScriptDraft(7, 'one');
        assert.equal(window.readScriptDraft(7).text, 'one');
        window.settleScriptDraft(7, 'two');
        assert.equal(window.readScriptDraft(7).text, 'one');
        window.settleScriptDraft(7, 'one');
        assert.equal(window.readScriptDraft(7), null);
    });

    test('a broken draft reads as none', () => {
        window.localStorage.setItem(window.scriptDraftKey(7), '{not json');
        assert.equal(window.readScriptDraft(7), null);
    });

    test('a draft matching the saved script is cleared without asking', async () => {
        let asked = false;
        window.askConfirm = async () => { asked = true; return true; };
        window.saveScriptDraft(7, 'same');
        assert.equal(await window.offerScriptDraft(7, 'same', () => {}), false);
        assert.ok(!asked);
        assert.equal(window.readScriptDraft(7), null);
    });

    test('a different draft is offered and restored', async () => {
        let question;
        window.askConfirm = async (options) => { question = options; return true; };
        window.saveScriptDraft(7, 'typed before the crash');
        let restored;
        assert.equal(await window.offerScriptDraft(7, 'saved', (text) => { restored = text; }), true);
        assert.equal(restored, 'typed before the crash');
        assert.equal(question.title, 'Restore your unsaved script?');
        assert.equal(question.confirmLabel, 'Restore');
    });

    test('cancelling the offer discards the draft', async () => {
        window.askConfirm = async () => false;
        window.saveScriptDraft(7, 'typed');
        let restored = false;
        assert.equal(await window.offerScriptDraft(7, 'saved', () => { restored = true; }), false);
        assert.ok(!restored);
        assert.equal(window.readScriptDraft(7), null);
    });

    test('typing keeps a draft and the save a second later clears it', async () => {
        await window.initializeMarkdownEditor();
        const editor = window.document.getElementById('markdown-editor');
        editor.value = '### A\n\n! WIDE\n\n// keep me\nHi\n';
        editor.dispatchEvent(new window.Event('input', { bubbles: true }));
        assert.equal(window.readScriptDraft(7).text, editor.value);
        assert.ok(window.scriptSavePending());
        await new Promise(resolve => setTimeout(resolve, 1200));
        assert.equal(api.script, editor.value);
        assert.ok(!window.scriptSavePending());
        assert.equal(window.readScriptDraft(7), null);
    });

    test('a failed save keeps the draft and says so', async () => {
        const editor = window.document.getElementById('markdown-editor');
        editor.value = '### A\n\n! WIDE\n\nHi\n';
        window.saveScriptDraft(7, editor.value);
        window.apiRequest = async () => { throw new Error('Something went wrong. Try again.'); };
        await window.syncMarkdownToCardsRealtime();
        assert.equal(window.readScriptDraft(7).text, editor.value);
        assert.equal(window.document.getElementById('status-bar-text').textContent.trim(),
            "Couldn't save the script. Your text is kept on this device.");
        // Issue #326: the line says so, and the save is tried again
        assert.equal(window.document.getElementById('script-save-state').textContent, 'Not saved, retrying');
        window.close(); // stops the retry timer
    });

    test('a script with no scenes left is not sent over one that has cards', async () => {
        api.cards.push({ id: 1, card_type: 'scene', title: 'A' });
        await window.loadCards();
        const editor = window.document.getElementById('markdown-editor');
        editor.value = '';
        const before = api.requests.length;
        await window.syncMarkdownToCardsRealtime();
        assert.ok(!api.requests.slice(before).some(r => r.method === 'PUT'));
    });
});
