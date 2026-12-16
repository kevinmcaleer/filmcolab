const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { loadStoryboardPage, STORYBOARD_ID } = require('./storyboard_page');

const SCRIPT = '### INT. KITCHEN - DAY\n\n! WIDE SHOT\n\n@KEV\nHello there.\n';
const BASE = `/api/storyboards/${STORYBOARD_ID}/comments`;

// Values from the page's realm, copied so deepEqual compares values only
const plain = (value) => JSON.parse(JSON.stringify(value));

describe('pinning a new comment', () => {
    let window;
    beforeEach(async () => { ({ window } = await loadStoryboardPage()); });
    const pins = (text, start, end = start) => plain(window.commentPinsAt(text, start, end));

    test('a selection wins', () => {
        assert.deepEqual(pins(SCRIPT, 4, 13), [{ kind: 'selection', from: 4, to: 13, text: 'INT. KITC' }]);
    });

    test('a cursor offers the word, then the line without its marker', () => {
        const at = SCRIPT.indexOf('KITCHEN') + 2;
        assert.deepEqual(pins(SCRIPT, at), [
            { kind: 'word', from: 9, to: 16, text: 'KITCHEN' },
            { kind: 'line', from: 4, to: 22, text: 'INT. KITCHEN - DAY' },
        ]);
    });

    test('drops shot and comment markers from a line pin', () => {
        const shot = SCRIPT.indexOf('! WIDE');
        assert.equal(pins(SCRIPT, shot).at(-1).text, 'WIDE SHOT');
        assert.equal(pins('// Note: check sound', 3).at(-1).text, 'Note: check sound');
    });

    test('a character cue offers only the name', () => {
        const at = SCRIPT.indexOf('KEV');
        assert.deepEqual(pins(SCRIPT, at).map(p => p.kind), ['word']);
    });

    test('a blank line pins to nothing', () => {
        assert.deepEqual(pins(SCRIPT, SCRIPT.indexOf('\n\n') + 1), []);
    });

    test('words keep their apostrophes', () => {
        assert.equal(pins("it's done", 1)[0].text, "it's");
    });
});

describe('following edits', () => {
    let window;
    beforeEach(async () => { ({ window } = await loadStoryboardPage()); });
    const map = (range, before, after) => plain(window.mapCommentRange(range, window.diffText(before, after)));

    test('typing before a passage moves it', () => {
        assert.deepEqual(map({ from: 6, to: 11 }, 'Hello there', 'Oh, Hello there'), { from: 10, to: 15 });
    });

    test('typing just outside a passage does not widen it', () => {
        assert.deepEqual(map({ from: 0, to: 5 }, 'Hello there', 'XHello there'), { from: 1, to: 6 });
        assert.deepEqual(map({ from: 0, to: 5 }, 'Hello there', 'HelloX there'), { from: 0, to: 5 });
    });

    test('typing inside a passage grows it', () => {
        assert.deepEqual(map({ from: 0, to: 5 }, 'Hello there', 'Helllo there'), { from: 0, to: 6 });
    });

    test('deleting a passage leaves it empty', () => {
        const range = map({ from: 6, to: 11 }, 'Hello there', 'Hello ');
        assert.equal(range.from, range.to);
    });

    test('separate changes to the script move a pin between them correctly', () => {
        const lines = Array.from({ length: 12 }, (_, i) => `Line ${i}`);
        const before = lines.join('\n');
        const changed = [...lines];
        changed[1] = 'Line one, rewritten';
        changed[10] = 'Line ten, rewritten';
        const after = changed.join('\n');
        const from = before.indexOf('Line 5');
        const range = map({ from, to: from + 6 }, before, after);
        assert.equal(after.slice(range.from, range.to), 'Line 5');
    });

    test('a line inserted elsewhere leaves a pinned line intact', () => {
        const before = 'A\nB\nC\nD';
        const after = 'A\nNEW\nB\nC\nD';
        const range = map({ from: 4, to: 5 }, before, after);
        assert.equal(after.slice(range.from, range.to), 'C');
    });
});

describe('finding a saved comment again', () => {
    let window;
    beforeEach(async () => { ({ window } = await loadStoryboardPage()); });
    const place = (doc, comment) => plain(window.placeComment(doc, comment));

    test('at its saved offsets', () => {
        assert.deepEqual(place('a cat sat', { anchor_from: 2, anchor_to: 5, quote: 'cat' }), { range: { from: 2, to: 5 }, status: 'ok' });
    });

    test('at the copy of the quote nearest its saved offsets', () => {
        const doc = 'cat x cat y cat';
        assert.deepEqual(place(doc, { anchor_from: 7, anchor_to: 10, quote: 'cat' }).range, { from: 6, to: 9 });
    });

    test('as edited when the text has changed', () => {
        assert.deepEqual(place('a dog sat', { anchor_from: 2, anchor_to: 5, quote: 'cat' }), { range: { from: 2, to: 5 }, status: 'edited' });
    });

    test('as removed when its passage was deleted', () => {
        assert.deepEqual(place('a sat', { anchor_from: 2, anchor_to: 2, quote: 'cat' }), { range: null, status: 'removed' });
    });

    test('a comment with no quote is on the whole storyboard', () => {
        assert.deepEqual(place('anything', { anchor_from: 0, anchor_to: 0, quote: '' }), { range: null, status: 'ok' });
    });
});

describe('marking commented text', () => {
    let window;
    beforeEach(async () => { ({ window } = await loadStoryboardPage()); });

    test('wraps the passage and escapes the rest', () => {
        const html = window.markedLineHtml('<b> & cat', 10, [{ id: 3, from: 16, to: 19, active: false }]);
        assert.equal(html, '&lt;b&gt; &amp; <mark class="comment-mark" data-comment-id="3">cat</mark>');
    });

    test('shows the shortest of overlapping passages', () => {
        const html = window.markedLineHtml('abcdef', 0, [
            { id: 1, from: 0, to: 6, active: false },
            { id: 2, from: 2, to: 4, active: true },
        ]);
        assert.equal(html, '<mark class="comment-mark" data-comment-id="1">ab</mark>'
            + '<mark class="comment-mark active" data-comment-id="2">cd</mark>'
            + '<mark class="comment-mark" data-comment-id="1">ef</mark>');
    });

    test('marks a passage that spans lines on each line', () => {
        const html = window.highlightMarkdown('one\ntwo', [{ id: 1, from: 1, to: 6, active: false }]);
        assert.match(html, /o<mark[^>]*>ne<\/mark>/);
        assert.match(html, /<mark[^>]*>tw<\/mark>o/);
    });

    test('finds the shortest passage under the cursor', () => {
        const marks = [{ id: 1, from: 0, to: 10 }, { id: 2, from: 3, to: 5 }];
        assert.equal(window.commentMarkAt(marks, 4), 2);
        assert.equal(window.commentMarkAt(marks, 8), 1);
        assert.equal(window.commentMarkAt(marks, 11), null);
    });
});

// The page with the script in the editor and a fake comments API
async function pageWithComments(threads) {
    const { window, api } = await loadStoryboardPage();
    const store = { threads: plain(threads), requests: [], nextId: 100 };
    const cardRequest = window.apiRequest;
    window.apiRequest = async (endpoint, options = {}) => {
        if (!endpoint.startsWith(BASE)) return cardRequest(endpoint, options);
        const method = options.method || 'GET';
        const body = options.body ? JSON.parse(options.body) : null;
        store.requests.push({ method, endpoint, body });
        if (method === 'GET') return { comments: store.threads, total: store.threads.length };
        if (method === 'POST' && endpoint === BASE) {
            const now = new Date().toISOString();
            return {
                id: store.nextId++, username: 'kev', created_at: now, updated_at: now, replies: [],
                parent_id: null, anchor_from: 0, anchor_to: 0, quote: '', resolved: false, ...body,
            };
        }
        if (endpoint.endsWith('/ask-coach')) {
            const id = Number(endpoint.split('/').at(-2));
            if (store.askFails) throw new Error(store.askFails);
            const asked = store.threads.find(t => t.id === id);
            return { ...asked, replies: [...asked.replies, coachReply(store.nextId++, asked.id)] };
        }
        if (endpoint.endsWith('/resolve')) {
            const id = Number(endpoint.split('/').at(-2));
            return { ...store.threads.find(t => t.id === id), resolved: true, resolved_by: 'kev' };
        }
        return null;
    };
    const editor = window.document.getElementById('markdown-editor');
    editor.value = SCRIPT;
    window.initializeCommentPins();
    window.initializeCommentsForm();
    await window.loadComments();
    return { window, api, store, editor };
}

function thread(id, quote, from, extra = {}) {
    const now = new Date().toISOString();
    return {
        id, storyboard_id: STORYBOARD_ID, user_id: 1, username: 'kev', content: `About ${quote}`,
        parent_id: null, anchor_from: from, anchor_to: from + quote.length, quote,
        resolved: false, resolved_at: null, resolved_by: null, created_at: now, updated_at: now, replies: [], ...extra,
    };
}

function coachReply(id, parent, extra = {}) {
    const now = new Date().toISOString();
    return {
        id, storyboard_id: STORYBOARD_ID, user_id: 1, username: 'kev', parent_id: parent,
        content: 'It is a greeting, and tells a viewer nothing.', suggestion: 'This arm cost thirty pounds.',
        ai_model: 'Claude Sonnet 5.5', created_at: now, updated_at: now, replies: [], ...extra,
    };
}

describe('the AI coach in a comment thread', () => {
    test('asking adds its reply to the thread, with a rewrite to use', async () => {
        const { window, store } = await pageWithComments([thread(1, 'Hello there.', SCRIPT.indexOf('Hello'))]);
        const doc = window.document;
        const ask = doc.querySelector('.comment-ask-coach');
        assert.match(ask.textContent, /Ask AI coach/);
        await window.askCoachAboutComment(1);
        assert.deepEqual(store.requests.at(-1), { method: 'POST', endpoint: `${BASE}/1/ask-coach`, body: null });
        const reply = doc.querySelector('.comment-thread .comment-coach');
        assert.match(reply.querySelector('.comment-author').textContent, /AI coach/);
        assert.match(reply.querySelector('.comment-try').textContent, /This arm cost thirty pounds\./);
        assert.match(reply.querySelector('.comment-coach-by').textContent, /Claude Sonnet 5\.5 · asked by kev/);
        assert.equal(reply.querySelector('[title="Edit"]'), null, "the coach's words are not the asker's to edit");
        assert.match(doc.querySelector('.comment-ask-coach').textContent, /Ask again/);
    });

    test('Use this writes the rewrite over the pinned words and resolves the thread', async () => {
        const at = SCRIPT.indexOf('Hello');
        const { window, store, editor } = await pageWithComments([
            thread(1, 'Hello there.', at, { replies: [coachReply(5, 1)] }),
        ]);
        window.document.querySelector('.comment-coach-actions button').click();
        await new Promise(r => setTimeout(r, 0));
        assert.equal(editor.value, SCRIPT.replace('Hello there.', 'This arm cost thirty pounds.'));
        assert.equal(store.requests.at(-1).endpoint, `${BASE}/1/resolve`);
    });

    test('a rewrite is not offered once the words have changed', async () => {
        const { window, editor } = await pageWithComments([
            thread(1, 'Hello there.', SCRIPT.indexOf('Hello'), { replies: [coachReply(5, 1)] }),
        ]);
        editor.value = SCRIPT.replace('Hello there.', 'Hello where.');
        window.updateHighlight();
        window.renderComments();
        const reply = window.document.querySelector('.comment-coach');
        assert.equal(reply.querySelector('.comment-coach-actions button'), null);
        assert.match(reply.querySelector('.comment-coach-actions').textContent, /words have changed/);
    });

    test('a problem with the AI account is said, and nothing is added', async () => {
        const { window, store } = await pageWithComments([thread(1, 'Hello', SCRIPT.indexOf('Hello'))]);
        store.askFails = 'Connect an AI account on your profile first.';
        const flashes = [];
        window.showFlashMessage = (message, kind) => flashes.push([message, kind]);
        assert.equal(await window.askCoachAboutComment(1), false);
        assert.deepEqual(flashes, [['Connect an AI account on your profile first.', 'danger']]);
        assert.equal(window.document.querySelector('.comment-coach'), null);
        assert.equal(window.document.querySelector('.comment-ask-coach').disabled, false);
    });

    test('Ask about all counts the open threads the coach has not answered last', async () => {
        const { window } = await pageWithComments([
            thread(1, 'Hello', SCRIPT.indexOf('Hello')),
            thread(2, 'KITCHEN', SCRIPT.indexOf('KITCHEN')),
            thread(3, 'there', SCRIPT.indexOf('there'), { replies: [coachReply(5, 3)] }),
            thread(4, 'WIDE', SCRIPT.indexOf('WIDE'), { resolved: true }),
        ]);
        const all = window.document.getElementById('comments-ask-all');
        assert.equal(all.hidden, false);
        assert.match(all.textContent, /Ask about all 2/);
        assert.deepEqual(plain(window.commentsToAskAbout().map(t => t.id)), [1, 2]);
    });

    test('a resolved thread, or a person who can only view, has no Ask button', async () => {
        const { window } = await pageWithComments([thread(1, 'Hello', SCRIPT.indexOf('Hello'), { resolved: true })]);
        window.toggleResolvedComments(true);
        assert.equal(window.document.querySelector('.comment-ask-coach'), null);
    });
});

describe('comments in the storyboard page', () => {
    test('highlights pinned text in the script and lists threads in script order', async () => {
        const { window } = await pageWithComments([
            thread(1, 'Hello', SCRIPT.indexOf('Hello')),
            thread(2, 'KITCHEN', SCRIPT.indexOf('KITCHEN')),
        ]);
        const doc = window.document;
        const marks = [...doc.querySelectorAll('#markdown-highlight mark')].map(m => m.textContent);
        assert.deepEqual(marks, ['KITCHEN', 'Hello']);
        const order = [...doc.querySelectorAll('.comment-thread .comment-quote')].map(q => q.textContent.trim());
        assert.deepEqual(order, ['KITCHEN', 'Hello']);
    });

    test('pins follow typing, and the person typing saves where they moved to', async () => {
        const { window, store, editor } = await pageWithComments([thread(1, 'Hello', SCRIPT.indexOf('Hello'))]);
        editor.focus();
        editor.value = '// Draft\n' + SCRIPT;
        window.updateHighlight();
        assert.equal(window.document.querySelector('#markdown-highlight mark').textContent, 'Hello');

        await window.saveCommentAnchors();
        const save = store.requests.find(r => r.method === 'PUT');
        const from = editor.value.indexOf('Hello');
        assert.deepEqual(save.body, { anchors: [{ id: 1, anchor_from: from, anchor_to: from + 5 }] });
    });

    test('a reloaded script moves pins without saving them', async () => {
        const { window, store, editor } = await pageWithComments([thread(1, 'Hello', SCRIPT.indexOf('Hello'))]);
        editor.value = '// Draft\n' + SCRIPT;
        window.updateHighlight();
        assert.equal(window.document.querySelector('#markdown-highlight mark').textContent, 'Hello');
        await window.saveCommentAnchors();
        assert.equal(store.requests.filter(r => r.method === 'PUT').length, 0);
    });

    test('deleting the passage marks the thread removed', async () => {
        const { window, editor } = await pageWithComments([thread(1, 'Hello', SCRIPT.indexOf('Hello'))]);
        editor.value = SCRIPT.replace('Hello there.\n', '');
        window.updateHighlight();
        const doc = window.document;
        assert.equal(doc.querySelector('#markdown-highlight mark'), null);
        assert.ok(doc.querySelector('.comment-quote').classList.contains('removed'));
    });

    test('rewording the passage marks the thread edited', async () => {
        const { window, editor } = await pageWithComments([thread(1, 'Hello there', SCRIPT.indexOf('Hello'))]);
        editor.value = SCRIPT.replace('Hello there', 'Hello where');
        window.updateHighlight();
        assert.ok(window.document.querySelector('.comment-quote').classList.contains('edited'));
        assert.equal(window.document.querySelector('#markdown-highlight mark').textContent, 'Hello where');
    });

    test('a new comment is pinned to the word at the cursor, or the line when picked', async () => {
        const { window, store, editor } = await pageWithComments([]);
        const doc = window.document;
        const at = SCRIPT.indexOf('there');
        editor.focus();
        editor.setSelectionRange(at, at);
        editor.dispatchEvent(new window.Event('keyup'));
        assert.equal(doc.querySelector('.comment-pin-quote').textContent, 'there');

        doc.querySelector('[data-pin-kind="line"]').click();
        assert.equal(doc.querySelector('.comment-pin-quote').textContent, 'Hello there.');

        doc.getElementById('new-comment-content').value = 'Warmer?';
        doc.getElementById('comment-form').dispatchEvent(new window.Event('submit', { cancelable: true }));
        await new Promise(r => setTimeout(r, 0));
        const post = store.requests.find(r => r.method === 'POST');
        assert.deepEqual(post.body, { content: 'Warmer?', anchor_from: SCRIPT.indexOf('Hello'), anchor_to: SCRIPT.indexOf('Hello') + 12, quote: 'Hello there.' });
        assert.equal(doc.querySelector('#markdown-highlight mark').textContent, 'Hello there.');
    });

    test('with no pin a comment is on the whole storyboard', async () => {
        const { window, store } = await pageWithComments([]);
        const doc = window.document;
        assert.match(doc.getElementById('comment-pin').textContent, /whole project/);
        doc.getElementById('new-comment-content').value = 'Great pacing';
        doc.getElementById('comment-form').dispatchEvent(new window.Event('submit', { cancelable: true }));
        await new Promise(r => setTimeout(r, 0));
        assert.deepEqual(store.requests.find(r => r.method === 'POST').body, { content: 'Great pacing' });
        assert.match(doc.querySelector('.comment-thread').textContent, /Whole project/);
    });

    test('putting the cursor in highlighted text makes its thread active', async () => {
        const { window, editor } = await pageWithComments([thread(1, 'Hello', SCRIPT.indexOf('Hello'))]);
        editor.focus();
        editor.setSelectionRange(SCRIPT.indexOf('Hello') + 2, SCRIPT.indexOf('Hello') + 2);
        editor.dispatchEvent(new window.Event('keyup'));
        const doc = window.document;
        assert.ok(doc.querySelector('.comment-thread[data-comment-id="1"]').classList.contains('active'));
        assert.ok(doc.querySelector('#markdown-highlight mark').classList.contains('active'));
    });

    test('clicking a thread selects its passage in the script', async () => {
        const { window, editor } = await pageWithComments([thread(1, 'KITCHEN', SCRIPT.indexOf('KITCHEN'))]);
        window.document.querySelector('.comment-quote').click();
        assert.equal(editor.value.slice(editor.selectionStart, editor.selectionEnd), 'KITCHEN');
    });

    test('resolving a thread hides it and its highlight', async () => {
        const { window } = await pageWithComments([thread(1, 'Hello', SCRIPT.indexOf('Hello'))]);
        await window.resolveComment(1);
        const doc = window.document;
        assert.equal(doc.querySelector('#markdown-highlight mark'), null);
        assert.equal(doc.querySelectorAll('.comment-thread').length, 0);
        assert.equal(doc.getElementById('comments-show-resolved').hidden, false);

        window.toggleResolvedComments(true);
        assert.match(doc.querySelector('.comment-thread').textContent, /Resolved by kev/);
    });

    test('replies are listed under their thread', async () => {
        const { window, store } = await pageWithComments([thread(1, 'Hello', SCRIPT.indexOf('Hello'))]);
        const doc = window.document;
        const form = doc.querySelector('.comment-reply-form');
        form.elements.reply.value = 'Agreed';
        await window.replyToComment({ preventDefault() {}, target: form }, 1);
        assert.deepEqual(store.requests.at(-1).body, { content: 'Agreed', parent_id: 1 });
        assert.match(doc.querySelector('.comment-replies').textContent, /Agreed/);
    });
});
