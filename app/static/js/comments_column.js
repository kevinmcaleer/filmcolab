/**
 * Comments beside the script.
 *
 * On a wide screen the Comments tab's content is moved into a column to the
 * right of the script (`#comments-panel`, opened by script_outline.js), and
 * each thread sits level with the line it is pinned to. The thread in use
 * keeps exactly to its line; the others make room above and below it. The
 * column scrolls with the script.
 *
 * While the column is closed, a line with open comments carries a small count
 * at the script's right edge. Clicking it opens the column on that thread.
 *
 * Fetched by script_outline.js the first time either is needed.
 */

const COMMENTS_COLUMN_GAP = 12;     // px between two threads in the column
let commentsColumnIsMounted = false;
let commentsColumnFrame = null;
let commentsColumnSyncing = false;  // true while one side's scroll is being copied to the other
let commentsColumnWatching = false;

// Where each thread goes, top to bottom. `items` are in script order:
// { want: the top its line asks for (null when it has no line), height }.
// Every thread sits at its line or below the one before it. The one in use
// (`active`, an index, or -1) sits exactly at its line, and the threads
// above it move up out of its way.
function commentsColumnTops(items, active = -1, gap = COMMENTS_COLUMN_GAP) {
    const tops = new Array(items.length).fill(0);
    const pinned = active >= 0 && active < items.length && items[active].want !== null;
    let floor = 0;
    items.forEach((item, i) => {
        tops[i] = Math.max(item.want === null ? floor : item.want, floor);
        floor = tops[i] + item.height + gap;
    });
    if (!pinned) return tops;
    tops[active] = Math.max(0, items[active].want);
    for (let i = active - 1; i >= 0; i -= 1) {
        tops[i] = Math.min(tops[i], tops[i + 1] - items[i].height - gap);
    }
    // No room above: start at the top and let the thread in use sit lower
    floor = 0;
    for (let i = 0; i < items.length; i += 1) {
        if (i > active) tops[i] = Math.max(items[i].want === null ? floor : items[i].want, floor);
        else tops[i] = Math.max(tops[i], floor);
        floor = tops[i] + items[i].height + gap;
    }
    return tops;
}

// Open pinned threads by line, for the counts: [{ top, ids, count }] where
// `places` are { id, top, count } in script order and count is the thread's
// comments, replies included
function commentsLineCounts(places) {
    const lines = [];
    places.forEach((place) => {
        const last = lines[lines.length - 1];
        if (last && Math.abs(last.top - place.top) < 1) {
            last.ids.push(place.id);
            last.count += place.count;
        } else {
            lines.push({ top: place.top, ids: [place.id], count: place.count });
        }
    });
    return lines;
}

function commentsColumnMounted() {
    return commentsColumnIsMounted;
}

function commentsColumnEditor() {
    return document.getElementById('markdown-editor');
}

// Move the Comments tab's content into the column
function mountCommentsColumn() {
    const panel = document.getElementById('comments-panel');
    const pane = document.getElementById('comments-pane');
    if (!panel || !pane) return;
    if (!commentsColumnIsMounted) {
        panel.append(...pane.children);
        commentsColumnIsMounted = true;
    }
    watchCommentsColumn();
    commentsChanged();
}

// And back, for the sheet's tab
function unmountCommentsColumn() {
    const panel = document.getElementById('comments-panel');
    const pane = document.getElementById('comments-pane');
    if (!panel || !pane || !commentsColumnIsMounted) return;
    pane.append(...panel.children);
    commentsColumnIsMounted = false;
    const list = document.getElementById('comments-list');
    if (list) list.style.height = '';
    list?.querySelectorAll('.comment-thread').forEach((el) => {
        el.style.top = '';
    });
    commentsChanged();
}

function watchCommentsColumn() {
    if (commentsColumnWatching) return;
    const editor = commentsColumnEditor();
    const body = document.querySelector('#comments-panel .comments-body') || document.querySelector('#comments-pane .comments-body');
    if (!editor || !body) return;
    commentsColumnWatching = true;
    editor.addEventListener('scroll', () => {
        if (commentsColumnIsMounted) copyCommentsColumnScroll(editor, body);
        else placeCommentCounts();
    });
    body.addEventListener('scroll', () => {
        if (commentsColumnIsMounted) copyCommentsColumnScroll(body, editor);
    });
    editor.addEventListener('input', scheduleCommentsColumn);
    window.addEventListener('resize', scheduleCommentsColumn);
    if (typeof ResizeObserver === 'function') {
        new ResizeObserver(scheduleCommentsColumn).observe(editor.cmView ? editor.cmView.dom : editor);
    }
    // A thread grows when a reply or the coach's answer arrives, or a draft wraps
    body.addEventListener('input', scheduleCommentsColumn);
    body.addEventListener('click', (event) => {
        const thread = event.target.closest('.comment-thread');
        if (!thread || !commentsColumnIsMounted || event.target.closest('button, a, input, textarea, label')) return;
        if (typeof focusCommentThread === 'function') focusCommentThread(Number(thread.dataset.commentId));
    });
    body.addEventListener('focusin', (event) => {
        const thread = event.target.closest('.comment-thread');
        if (thread && commentsColumnIsMounted && typeof setActiveComment === 'function') {
            setActiveComment(Number(thread.dataset.commentId));
        }
    });
}

// The script and the column scroll as one. The column can run on past the
// script's end when its threads do.
function copyCommentsColumnScroll(from, to) {
    if (commentsColumnSyncing) return;
    commentsColumnSyncing = true;
    to.scrollTop = from.scrollTop;
    if (typeof syncHighlightScroll === 'function' && to === commentsColumnEditor()) syncHighlightScroll();
    requestAnimationFrame(() => {
        commentsColumnSyncing = false;
    });
}

function scheduleCommentsColumn() {
    if (commentsColumnFrame !== null) return;
    commentsColumnFrame = requestAnimationFrame(() => {
        commentsColumnFrame = null;
        if (commentsColumnIsMounted) layoutCommentsColumn();
        else renderCommentCounts();
    });
}

// The threads changed (notes_comments.js calls this after it draws them)
function commentsChanged() {
    watchCommentsColumn();
    if (commentsColumnIsMounted) {
        document.querySelector('.comment-counts')?.remove();
        layoutCommentsColumn();
    } else {
        renderCommentCounts();
    }
}

// A thread's line in the script, as a top in the scrolled content; null when it has no line
function commentLineTop(editor, id) {
    const placed = typeof commentPlacements !== 'undefined' ? commentPlacements.get(id) : null;
    if (!placed || !placed.range) return null;
    return measureEditorLineTop(editor, placed.range.from);
}

// Put each thread level with its line
function layoutCommentsColumn() {
    const editor = commentsColumnEditor();
    const list = document.getElementById('comments-list');
    const body = list?.closest('.comments-body');
    if (!editor || !list || !body || !commentsColumnIsMounted) return;
    const threads = [...list.querySelectorAll('.comment-thread')];
    // The column's first pixel is not the script's: its head is above it
    const scroller = editor.cmView ? editor.cmView.scrollDOM : editor;
    const offset = scroller.getBoundingClientRect().top - body.getBoundingClientRect().top;
    const items = threads.map((el) => {
        const top = commentLineTop(editor, Number(el.dataset.commentId));
        return { want: top === null ? null : Math.max(0, top + offset), height: el.offsetHeight };
    });
    const active = threads.findIndex(el => el.classList.contains('active'));
    const tops = commentsColumnTops(items, active);
    let bottom = 0;
    threads.forEach((el, i) => {
        el.style.top = `${tops[i]}px`;
        bottom = Math.max(bottom, tops[i] + items[i].height);
    });
    // Tall enough to follow the script to its end, and to reach the last thread
    list.style.height = `${Math.max(bottom + COMMENTS_COLUMN_GAP, editor.scrollHeight + offset)}px`;
    commentsColumnSyncing = true;
    body.scrollTop = editor.scrollTop;
    requestAnimationFrame(() => {
        commentsColumnSyncing = false;
    });
}

// ---- Counts beside the lines, while the column is closed ----

function commentCountsWanted() {
    return !commentsColumnIsMounted && typeof commentsUseColumn === 'function' && commentsUseColumn();
}

function renderCommentCounts() {
    const editor = commentsColumnEditor();
    const wrapper = document.querySelector('.editor-highlight-wrapper');
    if (!editor || !wrapper) return;
    let layer = wrapper.querySelector('.comment-counts');
    const open = commentCountsWanted() && typeof comments !== 'undefined'
        ? commentsInDocumentOrder(comments.filter(thread => !thread.resolved), commentPlacements) : [];
    const places = open
        .map(thread => ({ id: thread.id, top: commentLineTop(editor, thread.id), count: 1 + (thread.replies || []).length }))
        .filter(place => place.top !== null);
    if (!places.length) {
        layer?.remove();
        return;
    }
    if (!layer) {
        layer = document.createElement('div');
        layer.className = 'comment-counts';
        layer.addEventListener('click', onCommentCountClick);
        wrapper.append(layer);
    }
    layer.innerHTML = commentsLineCounts(places).map((line) => {
        const label = line.count === 1 ? '1 comment on this line' : `${line.count} comments on this line`;
        return `<button type="button" class="comment-count" data-comment-id="${line.ids[0]}" data-top="${line.top}" style="top: ${line.top}px" title="${label}" aria-label="${label}"><i class="bi bi-chat" aria-hidden="true"></i>${line.count}</button>`;
    }).join('');
    placeCommentCounts();
}

// The counts ride with the script as it scrolls
function placeCommentCounts() {
    const editor = commentsColumnEditor();
    const layer = document.querySelector('.comment-counts');
    if (!editor || !layer) return;
    layer.style.transform = `translateY(${-editor.scrollTop}px)`;
}

async function onCommentCountClick(event) {
    const button = event.target.closest('.comment-count');
    if (!button) return;
    const id = Number(button.dataset.commentId);
    await setCommentsPanelOpen(true);
    if (typeof setActiveComment === 'function') setActiveComment(id);
    document.querySelector(`.comment-thread[data-comment-id="${id}"] .comment-reply-form input`)?.focus({ preventScroll: true });
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { commentsColumnTops, commentsLineCounts };
}
