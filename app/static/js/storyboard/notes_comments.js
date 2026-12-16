// ============================================
// Notes Pane
// ============================================



// The Notes panel (issue #27) shows and edits the script's `// Notes` block
// (script_props.js), so notes travel with the script: versions, undo, export.
// The panel follows the script as it changes, except while you type in it.
function loadNotes() {
    const textarea = document.getElementById('notes-textarea');
    const editor = document.getElementById('markdown-editor');
    if (!textarea || !editor) return;
    // Until the script has loaded there is nothing to show or write to
    textarea.disabled = savedScript === null;
    if (savedScript === null) return;
    if (moveOldNotesIntoScript(editor)) return;
    if (document.activeElement !== textarea) textarea.value = scriptNotes(editor.value);
}

// Notes typed before #27 were kept on the project, outside the script. The
// first time an editor opens the project they move into the script's notes.
function moveOldNotesIntoScript(editor) {
    const old = storyboard && (storyboard.notes || '').trim();
    if (!old || isViewOnlyProject(storyboard)) return false;
    storyboard.notes = null;
    const inScript = scriptNotes(editor.value);
    setScriptNotes(inScript ? `${inScript}\n\n${old}` : old);
    apiRequest(`/api/storyboards/${storyboardId}`, { method: 'PUT', body: JSON.stringify({ notes: '' }) })
        .catch(error => console.error('Failed to clear the old notes:', error));
    document.getElementById('notes-textarea').value = scriptNotes(editor.value);
    return true;
}

// Writes the notes into the script without moving the caret or the view in
// the editor, then saves it as typing there would
function setScriptNotes(notes) {
    const editor = document.getElementById('markdown-editor');
    if (!editor || savedScript === null || isViewOnlyProject(storyboard)) return false;
    const old = editor.value;
    const text = withScriptNotes(old, notes);
    if (text === old) return false;
    let start = 0;
    while (start < old.length && start < text.length && old[start] === text[start]) start++;
    let oldEnd = old.length;
    let newEnd = text.length;
    while (oldEnd > start && newEnd > start && old[oldEnd - 1] === text[newEnd - 1]) {
        oldEnd--;
        newEnd--;
    }
    const { scrollTop, scrollHeight } = editor;
    editor.setRangeText(text.slice(start, newEnd), start, oldEnd, 'preserve');
    // Lines added above what you were reading push it down; keep it in view
    if (start < editor.selectionStart) editor.scrollTop = scrollTop + (editor.scrollHeight - scrollHeight);
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
}

function initializeNotesSave() {
    const textarea = document.getElementById('notes-textarea');
    if (!textarea) return;
    textarea.addEventListener('input', () => setScriptNotes(textarea.value));
    // Typing in the script, or someone else's change, shows here
    document.getElementById('markdown-editor')?.addEventListener('input', () => {
        if (document.activeElement !== textarea) loadNotes();
    });
}


// ============================================
// Comments, pinned to the script (see comment_pins.js)
// ============================================

let comments = [];                  // threads, each with its replies
let commentPlacements = new Map();  // thread id -> { range, status, at } in the editor's text
let commentDocText = null;          // the editor text the placements are measured against
let commentPins = [];               // what a new comment would be pinned to, best first
let commentPinKind = null;          // the kind of pin picked; kept as the cursor moves
let activeCommentId = null;
let showResolvedComments = false;
const movedCommentIds = new Set();
let commentAnchorTimer;

const COMMENT_QUOTE_MAX = 2000;
const COMMENT_ANCHOR_SAVE_DELAY = 2000;
const COMMENT_STATUS_NOTES = {
    ok: 'Show in the script',
    edited: 'This text has been edited since the comment',
    removed: 'This text was deleted from the script',
};

// Load comments from API
async function loadComments() {
    try {
        const response = await apiRequest(`/api/storyboards/${storyboardId}/comments`);
        comments = withoutPendingCommentDeletes((response && response.comments) || []);
    } catch (error) {
        console.error('Failed to load comments:', error);
        showFlashMessage("Couldn't load the comments. Check your connection and try again.", 'danger');
    }
    placeComments();
    renderComments();
    updateHighlight();
}

// Find each thread's passage in the editor. Pins already followed through this
// page's edits are more current than the saved offsets, so they're kept.
function placeComments() {
    const editor = document.getElementById('markdown-editor');
    const doc = editor ? editor.value : '';
    const known = commentDocText === doc ? commentPlacements : new Map();
    commentPlacements = new Map(comments.map(t => [t.id, known.get(t.id) || placeComment(doc, t)]));
    commentDocText = doc;
}

// Where a placement's passage is, in the form the server saves it
function placementOffsets(placed) {
    if (placed.range) return { anchor_from: placed.range.from, anchor_to: placed.range.to };
    return { anchor_from: placed.at || 0, anchor_to: placed.at || 0 };
}

// Move the pins with an edit to the script (typing, paste, or regenerating from the cards)
function trackCommentAnchors(text) {
    if (commentDocText === null || commentDocText === text) return;
    const changes = diffText(commentDocText, text);
    // Only the person typing saves moved pins, so a script that is briefly
    // empty while it reloads doesn't wipe them out
    const byUser = document.activeElement === document.getElementById('markdown-editor');
    let statusChanged = false;

    for (const thread of comments) {
        const placed = commentPlacements.get(thread.id);
        if (!placed || !thread.quote) continue;
        let next;
        if (placed.range) {
            const range = mapCommentRange(placed.range, changes);
            next = range.to > range.from
                ? { range, status: commentStatus(text, range, thread.quote) }
                : { range: null, status: 'removed', at: range.from };
        } else if (placed.status === 'removed') {
            // An undo can bring the passage back where it was
            const at = mapCommentRange({ from: placed.at || 0, to: placed.at || 0 }, changes).from;
            next = text.slice(at, at + thread.quote.length) === thread.quote
                ? { range: { from: at, to: at + thread.quote.length }, status: 'ok' }
                : { ...placed, at };
        } else {
            continue;
        }
        if (next.status !== placed.status) statusChanged = true;
        commentPlacements.set(thread.id, next);
        const offsets = placementOffsets(next);
        if (byUser && (offsets.anchor_from !== thread.anchor_from || offsets.anchor_to !== thread.anchor_to)) {
            movedCommentIds.add(thread.id);
        }
    }
    commentDocText = text;
    if (movedCommentIds.size) scheduleCommentAnchorSave();
    if (statusChanged) renderComments();
}

function scheduleCommentAnchorSave() {
    clearTimeout(commentAnchorTimer);
    commentAnchorTimer = setTimeout(saveCommentAnchors, COMMENT_ANCHOR_SAVE_DELAY);
}

// Save where moved pins are now, so they're on the right text next time
async function saveCommentAnchors() {
    const anchors = [...movedCommentIds]
        .filter(id => commentPlacements.has(id))
        .map(id => ({ id, ...placementOffsets(commentPlacements.get(id)) }));
    movedCommentIds.clear();
    if (anchors.length === 0) return;
    try {
        await apiRequest(`/api/storyboards/${storyboardId}/comments/anchors`, {
            method: 'PUT',
            body: JSON.stringify({ anchors })
        });
        for (const anchor of anchors) {
            const thread = comments.find(t => t.id === anchor.id);
            if (thread) Object.assign(thread, { anchor_from: anchor.anchor_from, anchor_to: anchor.anchor_to });
        }
    } catch (error) {
        console.error('Failed to save comment pins:', error);
    }
}

// Highlights for the editor backdrop: open threads whose passage is still there
function scriptCommentMarks() {
    return comments.flatMap(thread => {
        const placed = commentPlacements.get(thread.id);
        if (thread.resolved || !placed || !placed.range) return [];
        return [{ id: thread.id, from: placed.range.from, to: placed.range.to, active: thread.id === activeCommentId }];
    });
}

// Follow the cursor in the script: what a new comment would pin to, and which thread it's in
function initializeCommentPins() {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return;
    for (const type of ['select', 'keyup', 'mouseup', 'input', 'focus']) {
        editor.addEventListener(type, updateCommentPins);
    }
    editor.addEventListener('click', handleCommentMarkClick);
    renderCommentPin();
}

function updateCommentPins() {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return;
    const pins = commentPinsAt(editor.value, editor.selectionStart, editor.selectionEnd);
    const same = pins.length === commentPins.length && pins.every((p, i) =>
        p.kind === commentPins[i].kind && p.from === commentPins[i].from && p.to === commentPins[i].to);
    if (!same) {
        commentPins = pins;
        renderCommentPin();
    }
    if (document.activeElement === editor) {
        setActiveComment(commentMarkAt(scriptCommentMarks(), editor.selectionStart));
    }
}

// Clicking highlighted text shows its thread
function handleCommentMarkClick() {
    const editor = document.getElementById('markdown-editor');
    if (!editor || editor.selectionStart !== editor.selectionEnd) return;
    const id = commentMarkAt(scriptCommentMarks(), editor.selectionStart);
    if (id === null) return;
    // The column beside the script on a wide screen, the sheet's tab otherwise
    Promise.resolve(commentsOnShow() ? null : openSidebarTab('comments')).then(() => {
        activeCommentId = null;
        setActiveComment(id);
    });
}

function currentCommentPin() {
    return commentPins.find(p => p.kind === commentPinKind) || commentPins[0] || null;
}

function pickCommentPin(kind) {
    commentPinKind = kind;
    renderCommentPin();
}

// The "Pinned to" preview above the new comment box
function renderCommentPin() {
    const el = document.getElementById('comment-pin');
    const input = document.getElementById('new-comment-content');
    if (!el || !input) return;
    const pin = currentCommentPin();
    if (!pin) {
        el.innerHTML = '<p class="comment-pin-hint small text-muted mb-2">Put the cursor on a word or line in the script, or select some text, to pin your comment to it. Otherwise it\'s on the whole project.</p>';
        input.placeholder = 'Write a comment';
        return;
    }
    const label = COMMENT_PIN_LABELS[pin.kind].toLowerCase();
    const kinds = commentPins.length > 1
        ? `<div class="btn-group btn-group-sm" role="group" aria-label="Pin the comment to">${commentPins.map(p => `
            <button type="button" class="btn btn-light${p === pin ? ' active' : ''}" aria-pressed="${p === pin}" data-pin-kind="${p.kind}" onclick="pickCommentPin('${p.kind}')">${COMMENT_PIN_LABELS[p.kind]}</button>`).join('')}
           </div>`
        : `<span class="small text-muted">${label}</span>`;
    el.innerHTML = `
        <div class="comment-pin-head">
            <span class="small text-muted">Pinned to</span>
            ${kinds}
        </div>
        <blockquote class="comment-pin-quote">${escapeHtml(pin.text.trim())}</blockquote>
    `;
    input.placeholder = `Comment on this ${label}`;
}

// Highlight a thread in the script and in the list
function setActiveComment(id) {
    if (id === activeCommentId) return;
    activeCommentId = id;
    document.querySelectorAll('.comment-thread').forEach(el => {
        el.classList.toggle('active', Number(el.dataset.commentId) === id);
    });
    updateHighlight();
    if (commentsInColumn()) {
        layoutCommentsColumn();
    } else if (id !== null) {
        document.querySelector(`.comment-thread[data-comment-id="${id}"]`)
            ?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    }
}

// Whether the person can see the threads now, in the column or in the sheet
function commentsOnShow() {
    return commentsInColumn() || (sidebarState.open && sidebarState.tab === 'comments');
}

// Whether the threads are in the column beside the script (comments_column.js) and not in the sheet
function commentsInColumn() {
    return typeof layoutCommentsColumn === 'function' && typeof commentsColumnMounted === 'function' && commentsColumnMounted();
}

// Select a thread's passage in the script
function focusCommentThread(id) {
    setActiveComment(id);
    const placed = commentPlacements.get(id);
    const editor = document.getElementById('markdown-editor');
    if (!editor || !placed || !placed.range) return;
    editor.setSelectionRange(placed.range.from, placed.range.to);
    editor.focus();
    const top = measureEditorLineTop(editor, placed.range.from);
    if (top < editor.scrollTop || top > editor.scrollTop + editor.clientHeight) {
        editor.scrollTop = Math.max(0, top - editor.clientHeight / 3);
        syncHighlightScroll();
    }
}

function toggleResolvedComments(show) {
    showResolvedComments = show;
    renderComments();
}

// Render the threads in the order their passages appear in the script
function renderComments() {
    const listEl = document.getElementById('comments-list');
    const emptyEl = document.getElementById('comments-empty');
    if (!listEl || !emptyEl) return;

    if (typeof updateSheetTabs === 'function') updateSheetTabs();
    const resolvedCount = comments.filter(t => t.resolved).length;
    const toggle = document.getElementById('comments-show-resolved');
    if (toggle) {
        toggle.hidden = resolvedCount === 0;
        document.getElementById('comments-show-resolved-label').textContent = `Show resolved (${resolvedCount})`;
    }

    const visible = commentsInDocumentOrder(
        comments.filter(t => showResolvedComments || !t.resolved), commentPlacements);
    emptyEl.hidden = visible.length > 0;
    listEl.hidden = visible.length === 0;
    listEl.innerHTML = visible.map(createCommentThreadHTML).join('');
    renderCommentsAskAll();
    noteCommentsChanged();
}

// Tell the column beside the script (comments_column.js) that the threads
// changed. Its code is fetched when there is first something for it to draw:
// a count beside a line of the script.
function noteCommentsChanged() {
    if (typeof commentsChanged === 'function') {
        commentsChanged();
        return;
    }
    if (typeof loadCommentsColumn !== 'function' || typeof commentsUseColumn !== 'function' || !commentsUseColumn()) return;
    const pinned = comments.some(thread => !thread.resolved && (commentPlacements.get(thread.id) || {}).range);
    if (pinned) loadCommentsColumn().then(() => commentsChanged()).catch(error => console.error(error));
}

// ---- The AI coach in a thread: it answers the comment, on the asker's own AI account ----

const commentsAsking = new Set();   // threads the coach is answering now

function canAskCoachAboutComments() {
    return !(typeof storyboard !== 'undefined' && typeof isViewOnlyProject === 'function' && isViewOnlyProject(storyboard));
}

// Open threads the coach has not had the last word on
function commentsToAskAbout() {
    return comments.filter(thread => !thread.resolved && !((thread.replies || []).at(-1) || {}).ai_model);
}

function renderCommentsAskAll() {
    const button = document.getElementById('comments-ask-all');
    if (!button) return;
    const count = canAskCoachAboutComments() ? commentsToAskAbout().length : 0;
    button.hidden = count < 2;
    button.disabled = commentsAsking.size > 0;
    button.querySelector('span').textContent = `Ask about all ${count}`;
}

// Has the coach answer one thread. Returns whether it did.
async function askCoachAboutComment(threadId, { quiet = false } = {}) {
    if (commentsAsking.has(threadId)) return false;
    commentsAsking.add(threadId);
    renderComments();
    let answered = false;
    try {
        // The coach reads the saved script, so typing still waiting goes first
        if (typeof flushScriptSave === 'function') await flushScriptSave();
        const thread = await apiRequest(`/api/storyboards/${storyboardId}/comments/${threadId}/ask-coach`, { method: 'POST' });
        const index = comments.findIndex(t => t.id === threadId);
        if (thread && index !== -1) comments[index] = thread;
        answered = true;
    } catch (error) {
        if (!quiet) showFlashMessage(error.message || "Couldn't reach the AI coach. Check your connection and try again.", 'danger');
        else throw error;
    } finally {
        commentsAsking.delete(threadId);
        renderComments();
    }
    return answered;
}

// One answer after another, so a problem with the key stops the rest
async function askCoachAboutAllComments() {
    const threads = commentsToAskAbout();
    if (!threads.length) return;
    const go = await askConfirm({
        title: `Ask the AI coach about ${threads.length} comments?`,
        body: 'Each answer is written on your own AI account, about a cent a comment. Nothing in your script changes unless you use a rewrite.',
        confirmLabel: 'Ask',
        danger: false,
    });
    if (!go) return;
    let done = 0;
    try {
        for (const thread of threads) {
            await askCoachAboutComment(thread.id, { quiet: true });
            done += 1;
        }
    } catch (error) {
        const so = done ? `Answered ${done} of ${threads.length}. ` : '';
        showFlashMessage(so + (error.message || "Couldn't reach the AI coach. Check your connection and try again."), 'danger');
    }
}

// Writes the coach's rewrite over the words the thread is pinned to, then resolves the thread
async function useCoachSuggestion(threadId, replyId) {
    const thread = comments.find(t => t.id === threadId);
    const reply = thread && (thread.replies || []).find(r => r.id === replyId);
    const placed = commentPlacements.get(threadId);
    const editor = document.getElementById('markdown-editor');
    if (!reply || !reply.suggestion || !editor || !placed || !placed.range || placed.status !== 'ok') return;
    editor.focus();
    // As typed, so the editor's undo, save and pins follow it
    if (!insertEditorText(editor, placed.range.from, placed.range.to, reply.suggestion)) {
        editor.dispatchEvent(new Event('input', { bubbles: true }));
    }
    await setCommentResolved(threadId, true);
    showFlashMessage('Used the rewrite and resolved the comment. Undo puts your words back.', 'success');
}

// A reply the coach wrote: its answer, its rewrite and whose account it ran on
function createCoachReplyHTML(reply, thread) {
    const placed = commentPlacements.get(thread.id);
    const usable = reply.suggestion && !thread.resolved && canAskCoachAboutComments();
    const fits = placed && placed.range && placed.status === 'ok';
    const use = !usable ? '' : fits
        ? `<button type="button" class="btn btn-light" onclick="useCoachSuggestion(${thread.id}, ${reply.id})">Use this</button>`
        : '<span class="comment-coach-by">The words have changed since, so this can\'t be dropped in.</span>';
    return `
        <div class="comment-item comment-coach" data-comment-item-id="${reply.id}">
            <div class="comment-header">
                <span class="comment-author"><i class="fc-icon-ai" aria-hidden="true"></i> AI coach</span>
                <span class="comment-time">${formatRelativeTime(reply.created_at)}</span>
            </div>
            <div class="comment-content">${escapeHtml(reply.content)}</div>
            ${reply.suggestion ? `<div class="comment-try"><b>Try</b>${escapeHtml(reply.suggestion)}</div>` : ''}
            ${use ? `<div class="comment-coach-actions">${use}</div>` : ''}
            <p class="comment-coach-by">${escapeHtml(reply.ai_model)} · asked by ${escapeHtml(reply.username)}</p>
            <div class="comment-actions">
                <button class="btn btn-link text-muted p-0" onclick="deleteComment(${reply.id})" title="Delete" aria-label="Delete the AI coach's reply">
                    <i class="bi bi-trash"></i>
                </button>
            </div>
        </div>
    `;
}

function createCommentThreadHTML(thread) {
    const placed = commentPlacements.get(thread.id) || { range: null, status: 'ok' };
    const classes = ['comment-thread', thread.resolved && 'resolved', thread.id === activeCommentId && 'active']
        .filter(Boolean).join(' ');
    const pin = thread.quote
        ? `<button type="button" class="comment-quote ${placed.status}" onclick="focusCommentThread(${thread.id})" title="${COMMENT_STATUS_NOTES[placed.status]}">
               ${escapeHtml(thread.quote)}${placed.status !== 'ok' ? ` <span class="badge text-bg-warning">${placed.status}</span>` : ''}
           </button>`
        : timedCommentScopeHTML(thread);
    const replies = (thread.replies || []).map(reply => (reply.ai_model
        ? createCoachReplyHTML(reply, thread) : createCommentItemHTML(reply))).join('');
    const asking = commentsAsking.has(thread.id);
    const asked = (thread.replies || []).some(reply => reply.ai_model);
    const askCoach = thread.resolved || !canAskCoachAboutComments() ? '' : `
        <button type="button" class="btn btn-light comment-ask-coach" onclick="askCoachAboutComment(${thread.id})"${asking ? ' disabled' : ''}>
            <i class="fc-icon-ai" aria-hidden="true"></i> ${asked ? 'Ask again' : 'Ask AI coach'}
        </button>`;
    const busy = !asking ? '' : `
        <p class="comment-coach-busy" role="status"><span class="spinner-border spinner-border-sm" aria-hidden="true"></span>
            The AI coach is reading this part of your script…</p>`;
    const resolvedNote = thread.resolved
        ? `<p class="small text-muted mb-1">Resolved${thread.resolved_by ? ` by ${escapeHtml(thread.resolved_by)}` : ''}</p>`
        : '';
    const replyForm = thread.resolved ? '' : `
        <form class="comment-reply-form" onsubmit="return replyToComment(event, ${thread.id})">
            <input class="form-control form-control-sm" name="reply" placeholder="Reply" aria-label="Reply" autocomplete="off">
        </form>`;

    return `
        <div class="${classes}" data-comment-id="${thread.id}">
            ${pin}
            ${createCommentItemHTML(thread)}
            ${replies ? `<div class="comment-replies">${replies}</div>` : ''}
            ${busy}
            ${resolvedNote}
            <div class="comment-thread-actions">
                ${replyForm}
                ${askCoach}
                <button type="button" class="btn btn-link p-0" onclick="${thread.resolved ? 'reopenComment' : 'resolveComment'}(${thread.id})">
                    ${thread.resolved ? 'Reopen' : '<i class="bi bi-check2"></i> Resolve'}
                </button>
            </div>
        </div>
    `;
}

// Made in the edit companion at the playhead (issue #211): its time and shot
function timedCommentScopeHTML(thread) {
    if (thread.sequence_seconds === null || thread.sequence_seconds === undefined) {
        return '<div class="comment-scope small text-muted"><i class="bi bi-film"></i> Whole project</div>';
    }
    const card = thread.card_id ? cards.find(c => c.id === thread.card_id) : null;
    const shot = card ? ` · ${escapeHtml(card.title)}` : '';
    return `<div class="comment-scope small text-muted"><i class="bi bi-stopwatch"></i> At ${formatTimecode(Math.floor(thread.sequence_seconds))}${shot}</div>`;
}

// One comment or reply
function createCommentItemHTML(comment) {
    const relativeTime = formatRelativeTime(comment.created_at);
    const isEdited = comment.updated_at !== comment.created_at;
    const editedIndicator = isEdited ? ' <span class="text-muted">(edited)</span>' : '';

    return `
        <div class="comment-item" data-comment-item-id="${comment.id}">
            <div class="comment-header">
                <span class="comment-author">${escapeHtml(comment.username)}</span>
                <span class="comment-time">${relativeTime}${editedIndicator}</span>
            </div>
            <div class="comment-content">${escapeHtml(comment.content)}</div>
            <div class="comment-actions">
                <button class="btn btn-link text-muted p-0 me-2" onclick="editComment(${comment.id})" title="Edit" aria-label="Edit">
                    <i class="bi bi-pencil"></i>
                </button>
                <button class="btn btn-link text-muted p-0" onclick="deleteComment(${comment.id})" title="Delete" aria-label="Delete">
                    <i class="bi bi-trash"></i>
                </button>
            </div>
        </div>
    `;
}

// The new comment's body: its text, and its pin if there is one
function newCommentBody(content) {
    const pin = currentCommentPin();
    if (!pin) return { content };
    const to = Math.min(pin.to, pin.from + COMMENT_QUOTE_MAX);
    const editor = document.getElementById('markdown-editor');
    const quote = editor ? editor.value.slice(pin.from, to) : pin.text.slice(0, to - pin.from);
    return { content, anchor_from: pin.from, anchor_to: to, quote };
}

// Start a thread with the new comment box
async function createComment(content) {
    const newComment = await apiRequest(`/api/storyboards/${storyboardId}/comments`, {
        method: 'POST',
        body: JSON.stringify(newCommentBody(content))
    });
    if (!newComment || !newComment.id) throw new Error('no response from server');

    const editor = document.getElementById('markdown-editor');
    comments.push({ replies: [], ...newComment });
    commentPlacements.set(newComment.id, placeComment(editor ? editor.value : '', newComment));
    activeCommentId = null;
    renderComments();
    setActiveComment(newComment.id);
}

// Initialize comments form with explicit event listener
function initializeCommentsForm() {
    const form = document.getElementById('comment-form');
    const textarea = document.getElementById('new-comment-content');

    if (form && textarea) {
        // Auto-resize textarea as user types
        textarea.addEventListener('input', function() {
            this.style.height = 'auto';
            this.style.height = Math.min(this.scrollHeight, 100) + 'px';
        });

        // Submit on Enter (Shift+Enter for new line)
        textarea.addEventListener('keydown', function(e) {
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                form.dispatchEvent(new Event('submit', { cancelable: true }));
            }
        });

        form.addEventListener('submit', async function(event) {
            event.preventDefault();
            event.stopPropagation();

            const content = textarea.value.trim();
            if (!content) {
                return false;
            }

            try {
                await createComment(content);
                // Clear input and reset height
                textarea.value = '';
                textarea.style.height = 'auto';
            } catch (error) {
                console.error('Failed to create comment:', error);
                showFlashMessage(error.message || "Couldn't post the comment. Check your connection and try again.", 'danger');
            }
            return false;
        });
    }
}

// A thread, or a reply with the thread it's in
function findComment(commentId) {
    for (const thread of comments) {
        if (thread.id === commentId) return { comment: thread, thread: null };
        const reply = (thread.replies || []).find(r => r.id === commentId);
        if (reply) return { comment: reply, thread };
    }
    return null;
}

// Reply to a thread
async function replyToComment(event, threadId) {
    event.preventDefault();
    const input = event.target.elements.reply;
    const content = input.value.trim();
    if (!content) return false;
    try {
        const reply = await apiRequest(`/api/storyboards/${storyboardId}/comments`, {
            method: 'POST',
            body: JSON.stringify({ content, parent_id: threadId })
        });
        const thread = comments.find(t => t.id === threadId);
        if (reply && thread) {
            thread.replies = [...(thread.replies || []), reply];
            renderComments();
        }
    } catch (error) {
        console.error('Failed to reply:', error);
        showFlashMessage(error.message || "Couldn't post the reply. Check your connection and try again.", 'danger');
    }
    return false;
}

// Resolve or reopen a thread; resolved threads lose their highlight
async function setCommentResolved(threadId, resolved) {
    try {
        const updated = await apiRequest(`/api/storyboards/${storyboardId}/comments/${threadId}/${resolved ? 'resolve' : 'reopen'}`, {
            method: 'POST'
        });
        const idx = comments.findIndex(t => t.id === threadId);
        if (updated && idx !== -1) comments[idx] = updated;
        renderComments();
        updateHighlight();
    } catch (error) {
        console.error('Failed to update comment:', error);
        showFlashMessage(error.message || "Couldn't save the comment. Check your connection and try again.", 'danger');
    }
}

function resolveComment(threadId) {
    return setCommentResolved(threadId, true);
}

function reopenComment(threadId) {
    return setCommentResolved(threadId, false);
}

// Edit comment (inline editing)
async function editComment(commentId) {
    const found = findComment(commentId);
    if (!found) return;
    const { comment } = found;

    const newContent = await askText({
        title: 'Edit comment',
        label: 'Comment',
        value: comment.content,
        multiline: true,
    });
    if (newContent === null || newContent === comment.content) return;

    try {
        const updated = await apiRequest(`/api/storyboards/${storyboardId}/comments/${commentId}`, {
            method: 'PUT',
            body: JSON.stringify({ content: newContent })
        });
        if (updated) {
            comment.content = updated.content;
            comment.updated_at = updated.updated_at;
            renderComments();
        }
    } catch (error) {
        console.error('Failed to update comment:', error);
        showFlashMessage(error.message || "Couldn't save the comment. Check your connection and try again.", 'danger');
    }
}

// Comments being deleted behind an Undo toast
const pendingCommentDeletes = new Set();

function withoutPendingCommentDeletes(threads) {
    if (!pendingCommentDeletes.size) return threads;
    return threads
        .filter(thread => !pendingCommentDeletes.has(thread.id))
        .map(thread => ({ ...thread, replies: (thread.replies || []).filter(r => !pendingCommentDeletes.has(r.id)) }));
}

// Delete a comment: it goes at once, with Undo. Deleting a thread's first
// comment deletes the thread.
function deleteComment(commentId) {
    const found = findComment(commentId);
    if (!found) return;
    const withReplies = !found.thread && (found.comment.replies || []).length > 0;

    pendingCommentDeletes.add(commentId);
    comments = withoutPendingCommentDeletes(comments);
    commentPlacements.delete(commentId);
    renderComments();
    updateHighlight();

    showUndoToast(withReplies ? 'Comment and its replies deleted' : 'Comment deleted', {
        undo: async () => {
            pendingCommentDeletes.delete(commentId);
            await loadComments();
        },
        commit: async () => {
            try {
                await apiRequest(`/api/storyboards/${storyboardId}/comments/${commentId}`, {
                    method: 'DELETE',
                    keepalive: true
                });
                pendingCommentDeletes.delete(commentId);
            } catch (error) {
                console.error('Failed to delete comment:', error);
                showFlashMessage(error.message || "Couldn't delete the comment. Check your connection and try again.", 'danger');
                pendingCommentDeletes.delete(commentId);
                await loadComments();
            }
        },
    });
}

// A quick note put in the script (issue #456): show the script with it
document.addEventListener('filmcolab:script-changed', () => updateMarkdownFromCards({ force: true }));
// Slides for Keynote in the tools menu (issue 448): the download code is only
// fetched when asked for, so the project page loads no more than before
const SLIDES_SCRIPT_VERSION = new URLSearchParams((document.currentScript?.src || '').split('?')[1] || '').get('v') || '';

// Download as notes (issue #462): fetched only when asked for, like the slides
function downloadNotesFolder() {
    if (typeof downloadProjectNotes === 'function') return downloadProjectNotes();
    const script = document.createElement('script');
    script.src = `/static/js/project_download.js${SLIDES_SCRIPT_VERSION ? `?v=${SLIDES_SCRIPT_VERSION}` : ''}`;
    script.onload = () => downloadProjectNotes();
    script.onerror = () => showFlashMessage('Couldn\'t download the notes. Check your connection and try again.', 'danger');
    document.body.appendChild(script);
}

function downloadProjectSlides() {
    if (typeof downloadSlidesKeynote === 'function') return downloadSlidesKeynote(storyboardId);
    const script = document.createElement('script');
    script.src = `/static/js/slides_download.js${SLIDES_SCRIPT_VERSION ? `?v=${SLIDES_SCRIPT_VERSION}` : ''}`;
    script.onload = () => downloadSlidesKeynote(storyboardId);
    script.onerror = () => showFlashMessage('Couldn\'t download the slides. Check your connection and try again.', 'danger');
    document.body.appendChild(script);
}
