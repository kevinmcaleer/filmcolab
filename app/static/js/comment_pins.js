// Pinning comments to the script. A comment is pinned to the selection, or
// the word at the cursor, or the line it's on (without its md2script marker),
// like the comments in Markdown Studio. The pin is kept as character offsets
// into the editor's markdown plus the quoted text, so the passage can be found
// again after the script changes. Ported from Markdown Studio's CodeMirror
// comments to work on a plain <textarea>.
//
// While the page is open, pins follow edits (see diffText/mapCommentRange).
// On load they're found from the saved offsets, or else the copy of the quote
// nearest to where it was (see placeComment).

const COMMENT_PIN_LABELS = { selection: 'Selection', word: 'Word', line: 'Line' };

// Scene heading, shot title, shot, character, comment, list and quote markers before a line's text
const COMMENT_LINE_MARKERS = /^\s*(?:#{1,6}\s+|!\s*|@|\/\/\s*|[-*+]\s+|>\s+)?/;
const COMMENT_WORD_CHAR = /[\p{L}\p{N}_'’-]/u;

// The word around pos, or null between words
function commentWordAt(text, pos) {
    let from = pos;
    let to = pos;
    while (from > 0 && COMMENT_WORD_CHAR.test(text[from - 1])) from--;
    while (to < text.length && COMMENT_WORD_CHAR.test(text[to])) to++;
    // Apostrophes and hyphens join words but don't start or end one
    while (from < to && /['’-]/.test(text[from])) from++;
    while (to > from && /['’-]/.test(text[to - 1])) to--;
    return to > from ? { from, to, text: text.slice(from, to) } : null;
}

// The line around pos without its marker or surrounding spaces; null when that leaves nothing
function commentLineAt(text, pos) {
    const lineStart = text.lastIndexOf('\n', pos - 1) + 1;
    const lineEnd = text.indexOf('\n', pos);
    const line = text.slice(lineStart, lineEnd === -1 ? text.length : lineEnd);
    const start = COMMENT_LINE_MARKERS.exec(line)[0].length;
    const body = line.slice(start).trimEnd();
    if (!body.trim()) return null;
    return { from: lineStart + start, to: lineStart + start + body.length, text: body };
}

// What a new comment can be pinned to, best first: the selection, or else
// the word and the line at the cursor. Empty on a blank line.
function commentPinsAt(text, selectionStart, selectionEnd) {
    if (selectionEnd > selectionStart) {
        return [{ kind: 'selection', from: selectionStart, to: selectionEnd, text: text.slice(selectionStart, selectionEnd) }];
    }
    const pins = [];
    const word = commentWordAt(text, selectionStart);
    if (word) pins.push({ kind: 'word', ...word });
    const line = commentLineAt(text, selectionStart);
    if (line && !pins.some(p => p.from === line.from && p.to === line.to)) pins.push({ kind: 'line', ...line });
    return pins;
}

// The edit that turns before[oldStart..oldEnd] into after[newStart..newEnd], in
// before's offsets: `removed` characters at `from` became `inserted` ones
function trimmedChange(before, after, oldStart, oldEnd, newStart, newEnd) {
    let head = 0;
    while (oldStart + head < oldEnd && newStart + head < newEnd && before[oldStart + head] === after[newStart + head]) head++;
    let tail = 0;
    while (oldEnd - tail > oldStart + head && newEnd - tail > newStart + head && before[oldEnd - tail - 1] === after[newEnd - tail - 1]) tail++;
    return { from: oldStart + head, removed: oldEnd - tail - oldStart - head, inserted: newEnd - tail - newStart - head };
}

function lineStarts(text, from, to) {
    const starts = [from];
    for (let i = text.indexOf('\n', from); i !== -1 && i < to; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
    return starts;
}

// Longest common subsequence of two line lists, as pairs of matching indexes
function matchingLines(a, b) {
    const rows = a.length + 1;
    const cols = b.length + 1;
    const table = new Uint32Array(rows * cols);
    for (let i = a.length - 1; i >= 0; i--) {
        for (let j = b.length - 1; j >= 0; j--) {
            table[i * cols + j] = a[i] === b[j]
                ? table[(i + 1) * cols + j + 1] + 1
                : Math.max(table[(i + 1) * cols + j], table[i * cols + j + 1]);
        }
    }
    const pairs = [];
    let i = 0;
    let j = 0;
    while (i < a.length && j < b.length) {
        if (a[i] === b[j]) {
            pairs.push([i++, j++]);
        } else if (table[(i + 1) * cols + j] >= table[i * cols + j + 1]) {
            i++;
        } else {
            j++;
        }
    }
    return pairs;
}

// The largest line diff worth working out; bigger rewrites count as one change
const COMMENT_DIFF_MAX_CELLS = 2_000_000;

/*
 * How `before` became `after`, as a list of changes in `before`'s offsets,
 * in order. Typing is a single change; when the script is regenerated from
 * the cards, several separate lines can change at once, so the changed part
 * is diffed line by line and each changed block narrowed to the characters
 * that differ.
 */
function diffText(before, after) {
    if (before === after) return [];
    const whole = trimmedChange(before, after, 0, before.length, 0, after.length);
    const oldEnd = whole.from + whole.removed;
    const newEnd = whole.from + whole.inserted;
    // Diff whole lines: widen the changed part to line boundaries
    const start = before.lastIndexOf('\n', whole.from - 1) + 1;
    const oldStop = before.indexOf('\n', oldEnd);
    const newStop = after.indexOf('\n', newEnd);
    const oldTo = oldStop === -1 ? before.length : oldStop;
    const newTo = newStop === -1 ? after.length : newStop;
    const oldLines = before.slice(start, oldTo).split('\n');
    const newLines = after.slice(start, newTo).split('\n');
    if (oldLines.length <= 1 || newLines.length <= 1 || oldLines.length * newLines.length > COMMENT_DIFF_MAX_CELLS) {
        return [whole];
    }

    const oldStarts = lineStarts(before, start, oldTo);
    const newStarts = lineStarts(after, start, newTo);
    const changes = [];
    let i = 0;
    let j = 0;
    for (const [mi, mj] of [...matchingLines(oldLines, newLines), [oldLines.length, newLines.length]]) {
        if (mi > i || mj > j) {
            const change = trimmedChange(
                before, after,
                oldStarts[i], mi < oldLines.length ? oldStarts[mi] : oldTo,
                newStarts[j], mj < newLines.length ? newStarts[mj] : newTo
            );
            if (change.removed || change.inserted) changes.push(change);
        }
        i = mi + 1;
        j = mj + 1;
    }
    return changes;
}

// Where `pos` ends up after `change`. A start sticks to the text after it and
// an end to the text before it, so typing just outside a passage doesn't widen it.
function mapCommentPos(pos, change, isEnd) {
    const end = change.from + change.removed;
    const delta = change.inserted - change.removed;
    if (pos < change.from || (isEnd && pos === change.from)) return pos;
    if (pos > end || (!isEnd && pos === end && change.removed > 0)) return pos + delta;
    return isEnd ? change.from : change.from + change.inserted;
}

// A pinned range after a list of changes (as diffText gives them). It can come
// back empty, which means everything in it was deleted.
function mapCommentRange(range, changes) {
    let { from, to } = range;
    for (let k = changes.length - 1; k >= 0; k--) {
        const empty = from === to;
        from = mapCommentPos(from, changes[k], false);
        to = empty ? from : Math.max(from, mapCommentPos(to, changes[k], true));
    }
    return { from, to };
}

// Whether the text at `range` still says what was quoted
function commentStatus(doc, range, quote) {
    return !quote || doc.slice(range.from, range.to) === quote ? 'ok' : 'edited';
}

/*
 * Where a saved comment's passage is in `doc`: { range, status }. The status is
 * "ok", "edited" (still there, but reworded) or "removed" (deleted; no range).
 * A comment with no quote is on the whole storyboard and has no range.
 */
function placeComment(doc, comment) {
    const quote = comment.quote || '';
    if (!quote) return { range: null, status: 'ok' };
    const from = comment.anchor_from || 0;
    const to = comment.anchor_to || 0;
    if (doc.slice(from, to) === quote) return { range: { from, to }, status: 'ok' };
    let best = null;
    for (let i = doc.indexOf(quote); i !== -1; i = doc.indexOf(quote, i + 1)) {
        if (best === null || Math.abs(i - from) < Math.abs(best - from)) best = i;
    }
    if (best !== null) return { range: { from: best, to: best + quote.length }, status: 'ok' };
    if (to > from && to <= doc.length) return { range: { from, to }, status: 'edited' };
    return { range: null, status: 'removed' };
}

// Threads in reading order: by where their passage is now, whole-storyboard
// comments next, removed passages last
function commentsInDocumentOrder(threads, placements) {
    const rank = (thread) => {
        const placed = placements.get(thread.id);
        if (placed && placed.range) return placed.range.from;
        return placed && placed.status === 'removed' ? Infinity : Number.MAX_SAFE_INTEGER;
    };
    return [...threads].sort((a, b) => rank(a) - rank(b));
}

// The thread whose highlight covers pos, preferring the shortest passage
function commentMarkAt(marks, pos) {
    let best = null;
    for (const mark of marks) {
        if (mark.from <= pos && pos <= mark.to && (!best || mark.to - mark.from < best.to - best.from)) best = mark;
    }
    return best ? best.id : null;
}

function escapeScriptHtml(text) {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/*
 * One line of the editor's highlight backdrop, escaped, with <mark>s over the
 * commented parts. `lineStart` is the line's offset in the script; marks are
 * { id, from, to, active } in script offsets. Where passages overlap, the
 * shortest one shows.
 */
function markedLineHtml(line, lineStart, marks) {
    const lineEnd = lineStart + line.length;
    const here = marks.filter(m => m.to > lineStart && m.from < lineEnd && m.to > m.from);
    if (here.length === 0) return escapeScriptHtml(line);

    const cuts = new Set([0, line.length]);
    for (const m of here) {
        cuts.add(Math.max(0, m.from - lineStart));
        cuts.add(Math.min(line.length, m.to - lineStart));
    }
    const points = [...cuts].sort((a, b) => a - b);
    let html = '';
    for (let k = 0; k < points.length - 1; k++) {
        const [a, b] = [points[k], points[k + 1]];
        const text = escapeScriptHtml(line.slice(a, b));
        const covering = here.filter(m => m.from <= lineStart + a && m.to >= lineStart + b);
        // A tagged word (issue 361) is tinted inside any comment mark over it
        const tag = covering.find(m => m.tag);
        const tagged = tag ? `<span class="script-tag script-tag-${typeof tagClass === 'function' ? tagClass(tag.tag) : tag.tag}">${text}</span>` : text;
        // A misspelt word (script_spelling.js) gets its wavy line inside any other mark
        const tinted = covering.some(m => m.spelling) ? `<span class="spell-mark">${tagged}</span>` : tagged;
        const mark = covering.filter(m => !m.tag && !m.spelling).sort((x, y) => (x.to - x.from) - (y.to - y.from))[0];
        if (mark && mark.finding) {
            // A review note or fact check (issue #457), in its own colour
            html += `<mark class="finding-mark finding-${mark.level}${mark.active ? ' active' : ''}" data-finding-id="${mark.id}">${tinted}</mark>`;
        } else {
            html += mark
                ? `<mark class="comment-mark${mark.active ? ' active' : ''}" data-comment-id="${mark.id}">${tinted}</mark>`
                : tinted;
        }
    }
    return html;
}
