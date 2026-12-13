// Undo and redo for the script editor (issue #299).
//
// The browser's own undo history is lost whenever the page changes the
// textarea itself, as it does when another person's change arrives. So the
// page keeps its own: each edit is stored as the text it replaced and the text
// it put in, at a position. A change from someone else moves the positions of
// the edits after it, so Undo still takes back only your own typing. An edit
// that overlaps their change can't be taken back safely, so it is dropped
// along with every older one.

// Typing within this long of the last edit, next to it, is one undo step
const SCRIPT_UNDO_PAUSE_MS = 1000;
const SCRIPT_UNDO_LIMIT = 500;

// The part of `before` that `after` replaced: { at, removed, inserted }, or
// null when the two are the same
function scriptSplice(before, after) {
    if (before === after) return null;
    let start = 0;
    while (start < before.length && start < after.length && before[start] === after[start]) start++;
    let oldEnd = before.length;
    let newEnd = after.length;
    while (oldEnd > start && newEnd > start && before[oldEnd - 1] === after[newEnd - 1]) {
        oldEnd--;
        newEnd--;
    }
    return { at: start, removed: before.slice(start, oldEnd), inserted: after.slice(start, newEnd) };
}

class ScriptHistory {
    constructor() {
        this.reset('');
    }

    // Forget every edit; `text` is what the editor holds now
    reset(text) {
        this.text = text;
        this.undoStack = [];
        this.redoStack = [];
    }

    get canUndo() { return this.undoStack.length > 0; }
    get canRedo() { return this.redoStack.length > 0; }

    // You changed the text to `text`
    record(text, now = Date.now()) {
        const edit = scriptSplice(this.text, text);
        this.text = text;
        if (!edit) return;
        edit.time = now;
        this.redoStack = [];
        const last = this.undoStack[this.undoStack.length - 1];
        if (last && this._joins(last, edit)) {
            this._join(last, edit);
            return;
        }
        this.undoStack.push(edit);
        if (this.undoStack.length > SCRIPT_UNDO_LIMIT) this.undoStack.shift();
    }

    // Typing on from the end of the last edit, or deleting back into it,
    // without a pause and without starting a new line
    _joins(last, edit) {
        if (edit.time - last.time > SCRIPT_UNDO_PAUSE_MS) return false;
        if (edit.inserted.includes('\n') || last.inserted.endsWith('\n')) return false;
        const typing = !edit.removed && edit.at === last.at + last.inserted.length;
        const deleting = !edit.inserted && edit.at + edit.removed.length === last.at + last.inserted.length
            && edit.removed.length <= last.inserted.length;
        const backspacing = !edit.inserted && !last.inserted && edit.at + edit.removed.length === last.at;
        return typing || deleting || backspacing;
    }

    _join(last, edit) {
        if (!edit.removed) {
            last.inserted += edit.inserted;
        } else if (!last.inserted) {
            last.removed = edit.removed + last.removed;
            last.at = edit.at;
        } else {
            last.inserted = last.inserted.slice(0, last.inserted.length - edit.removed.length);
        }
        last.time = edit.time;
    }

    // Someone else changed the text to `text`. Returns how many of your
    // edits could no longer be undone.
    rebase(text) {
        const change = scriptSplice(this.text, text);
        this.text = text;
        this.redoStack = [];
        if (!change) return 0;
        // Their change, in the positions of the text as each edit left it
        let start = change.at;
        let end = change.at + change.removed.length;
        const delta = change.inserted.length - change.removed.length;
        for (let i = this.undoStack.length - 1; i >= 0; i--) {
            const edit = this.undoStack[i];
            const editEnd = edit.at + edit.inserted.length;
            if (end <= edit.at) {
                edit.at += delta;
            } else if (start >= editEnd) {
                const shift = edit.inserted.length - edit.removed.length;
                start -= shift;
                end -= shift;
            } else {
                const dropped = i + 1;
                this.undoStack.splice(0, dropped);
                return dropped;
            }
        }
        return 0;
    }

    // The text and caret after taking back the last edit, or null
    undo() {
        const edit = this.undoStack.pop();
        if (!edit) return null;
        const text = this.text;
        if (text.slice(edit.at, edit.at + edit.inserted.length) !== edit.inserted) {
            this.undoStack = [];
            return null;
        }
        this.text = text.slice(0, edit.at) + edit.removed + text.slice(edit.at + edit.inserted.length);
        this.redoStack.push(edit);
        return { text: this.text, caret: edit.at + edit.removed.length };
    }

    // The text and caret after putting back the last undone edit, or null
    redo() {
        const edit = this.redoStack.pop();
        if (!edit) return null;
        const text = this.text;
        if (text.slice(edit.at, edit.at + edit.removed.length) !== edit.removed) {
            this.redoStack = [];
            return null;
        }
        this.text = text.slice(0, edit.at) + edit.inserted + text.slice(edit.at + edit.removed.length);
        edit.time = 0;
        this.undoStack.push(edit);
        return { text: this.text, caret: edit.at + edit.inserted.length };
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { ScriptHistory, scriptSplice, SCRIPT_UNDO_PAUSE_MS };
}
