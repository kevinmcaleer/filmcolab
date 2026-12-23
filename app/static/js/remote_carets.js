// Other people's carets and selections in the script (issue #587).
// Each is drawn over the editor in that person's colour: a bar, a small name
// flag above it, and a tint over what they have selected. Positions are
// measured on the highlight layer under the textarea, which holds the same
// text laid out the same way.

const CARET_FLAG_FADE_MS = 2000;
const CARET_SEND_EVERY_MS = 100;

// Where an offset moves to when text is replaced at `at`. Text typed right at
// a caret pushes it along.
function shiftOffset(index, at, removed, inserted) {
    if (index < at) return index;
    if (index <= at + removed) return index === at && removed === 0 ? index + inserted : at + inserted;
    return index - removed + inserted;
}

// The name on someone's flag: their first name, and the device when it is
// one of yours or they have more than one open
function caretFlagText(person, people, you) {
    const first = (person.name || '').trim().split(/\s+/)[0] || person.initials || '';
    const me = people.find(p => p.session_id === you);
    const devices = people.filter(p => p.user_id === person.user_id).length;
    const yours = me && me.user_id === person.user_id;
    return (yours || devices > 1) && person.device ? `${first} · ${person.device}` : first;
}

// The carets worth drawing: other people's, who can edit and are in the script
function caretsToDraw(people, you, textLength) {
    return people.filter(p => p.session_id !== you && p.can_edit && Array.isArray(p.caret)
        && p.caret[0] <= textLength && p.caret[1] <= textLength);
}

// The text node and offset in `root` for a character offset, or null
function textPoint(root, offset) {
    const walker = root.ownerDocument.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
    let seen = 0;
    let node = walker.nextNode();
    while (node) {
        const length = node.nodeValue.length;
        if (offset <= seen + length) return { node, offset: offset - seen };
        seen += length;
        node = walker.nextNode();
    }
    return null;
}

// Draws the carets into `layer` (absolutely placed over the editor), measuring
// on `highlight`. Returns how many it drew.
function drawRemoteCarets(layer, highlight, editor, people, you, now = Date.now()) {
    if (!layer || !editor) return 0;
    const doc = layer.ownerDocument;
    layer.replaceChildren();
    // The new script editor measures itself; its highlight layer stays empty
    if (editor.cmView) return drawRemoteCaretsCm(layer, editor, people, you, now, layer.getBoundingClientRect());
    if (!highlight) return 0;
    // The highlight must hold exactly the editor's text, or offsets would be off
    if (highlight.textContent.length < editor.value.length) return 0;
    const box = layer.getBoundingClientRect();
    let drawn = 0;
    for (const person of caretsToDraw(people, you, editor.value.length)) {
        const [start, end] = person.caret;
        const from = textPoint(highlight, start);
        const to = textPoint(highlight, end);
        if (!from || !to) continue;
        const range = doc.createRange();
        // Measuring needs a browser's layout
        if (typeof range.getClientRects !== 'function') return drawn;
        range.setStart(from.node, from.offset);
        range.setEnd(to.node, to.offset);
        const colour = `is-colour-${(person.colour % 8) + 1}`;

        if (end > start) {
            for (const rect of range.getClientRects()) {
                const tint = doc.createElement('div');
                tint.className = `remote-selection ${colour}`;
                place(tint, rect.left - box.left, rect.top - box.top, rect.width, rect.height);
                layer.appendChild(tint);
            }
        }
        range.collapse(false);
        const rects = range.getClientRects();
        const rect = rects[rects.length - 1] || range.getBoundingClientRect();
        const caret = doc.createElement('div');
        const still = person.movedAt && now - person.movedAt > CARET_FLAG_FADE_MS;
        caret.className = `remote-caret ${colour}${still ? ' is-still' : ''}`;
        place(caret, rect.left - box.left, rect.top - box.top, null, rect.height || null);
        const flag = doc.createElement('span');
        flag.className = 'remote-caret-flag';
        flag.textContent = caretFlagText(person, people, you);
        caret.appendChild(flag);
        layer.appendChild(caret);
        drawn++;
    }
    return drawn;
}

// The same, in the new script editor (script_editor_cm.js), which can say
// where its characters are
function drawRemoteCaretsCm(layer, editor, people, you, now, box) {
    const doc = layer.ownerDocument;
    let drawn = 0;
    for (const person of caretsToDraw(people, you, editor.value.length)) {
        const [start, end] = person.caret;
        const colour = `is-colour-${(person.colour % 8) + 1}`;
        if (end > start) {
            for (const rect of scriptCmRects(editor, start, end)) {
                const tint = doc.createElement('div');
                tint.className = `remote-selection ${colour}`;
                place(tint, rect.left - box.left, rect.top - box.top, rect.width, rect.height);
                layer.appendChild(tint);
            }
        }
        const rect = editor.cmView.coordsAtPos(end);
        if (!rect) continue;
        const caret = doc.createElement('div');
        const still = person.movedAt && now - person.movedAt > CARET_FLAG_FADE_MS;
        caret.className = `remote-caret ${colour}${still ? ' is-still' : ''}`;
        place(caret, rect.left - box.left, rect.top - box.top, null, rect.bottom - rect.top || null);
        const flag = doc.createElement('span');
        flag.className = 'remote-caret-flag';
        flag.textContent = caretFlagText(person, people, you);
        caret.appendChild(flag);
        layer.appendChild(caret);
        drawn++;
    }
    return drawn;
}

function place(el, left, top, width, height) {
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    if (width !== null && width !== undefined) el.style.width = `${width}px`;
    if (height !== null && height !== undefined) el.style.height = `${height}px`;
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        CARET_FLAG_FADE_MS, CARET_SEND_EVERY_MS, shiftOffset, caretFlagText, caretsToDraw, textPoint, drawRemoteCarets,
    };
}
