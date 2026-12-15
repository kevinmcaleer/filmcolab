// Live script edits on this device (issue #589). The same text operations as
// app/services/script_ot.py: a list of parts where a positive number keeps
// that many characters, a string inserts it and a negative number deletes
// that many. The server puts everyone's edits in one order; this side keeps
// at most one edit in flight and gathers typing made meanwhile into the next,
// the usual operational-transform client (ot.js).

function otIsRetain(part) { return typeof part === 'number' && part > 0; }
function otIsDelete(part) { return typeof part === 'number' && part < 0; }
function otIsInsert(part) { return typeof part === 'string' && part !== ''; }

// Adds a part, merging it with the last one of the same kind; an insert goes
// before a delete at the same place
function otPush(op, part) {
    if (part === 0 || part === '') return;
    const last = op[op.length - 1];
    if (op.length) {
        if ((otIsRetain(last) && otIsRetain(part)) || (otIsDelete(last) && otIsDelete(part))
            || (otIsInsert(last) && otIsInsert(part))) {
            op[op.length - 1] = last + part;
            return;
        }
        if (otIsDelete(last) && otIsInsert(part)) {
            if (op.length >= 2 && otIsInsert(op[op.length - 2])) op[op.length - 2] += part;
            else op.splice(op.length - 1, 0, part);
            return;
        }
    }
    op.push(part);
}

function otBaseLength(op) {
    return op.reduce((sum, p) => sum + (typeof p === 'number' ? Math.abs(p) : 0), 0);
}

function otTargetLength(op) {
    return op.reduce((sum, p) => sum + (otIsRetain(p) ? p : otIsInsert(p) ? p.length : 0), 0);
}

// The operation for replacing `removed` characters at `at` with `inserted`
function otFromSplice(length, at, removed, inserted) {
    const op = [];
    otPush(op, at);
    otPush(op, inserted);
    otPush(op, -removed);
    otPush(op, length - at - removed);
    return op;
}

// The operation that turns `before` into `after`, as one splice
function otFromTexts(before, after) {
    let start = 0;
    while (start < before.length && start < after.length && before[start] === after[start]) start++;
    let oldEnd = before.length;
    let newEnd = after.length;
    while (oldEnd > start && newEnd > start && before[oldEnd - 1] === after[newEnd - 1]) {
        oldEnd--;
        newEnd--;
    }
    return otFromSplice(before.length, start, oldEnd - start, after.slice(start, newEnd));
}

function otApply(text, op) {
    if (otBaseLength(op) !== text.length) throw new Error("The edit doesn't fit the script");
    let out = '';
    let index = 0;
    for (const part of op) {
        if (otIsRetain(part)) {
            out += text.slice(index, index + part);
            index += part;
        } else if (otIsInsert(part)) {
            out += part;
        } else {
            index -= part;
        }
    }
    return out;
}

function otIsNoop(op) {
    return op.every(otIsRetain);
}

// a then b, as one operation
function otCompose(a, b) {
    if (otTargetLength(a) !== otBaseLength(b)) throw new Error('These edits do not follow each other');
    const out = [];
    let ia = 0;
    let ib = 0;
    let pa = a[ia++];
    let pb = b[ib++];
    while (pa !== undefined || pb !== undefined) {
        if (otIsDelete(pa)) { otPush(out, pa); pa = a[ia++]; continue; }
        if (otIsInsert(pb)) { otPush(out, pb); pb = b[ib++]; continue; }
        if (otIsRetain(pa) && otIsRetain(pb)) {
            const step = Math.min(pa, pb);
            otPush(out, step);
            pa = pa - step || a[ia++];
            pb = pb - step || b[ib++];
        } else if (otIsInsert(pa) && otIsDelete(pb)) {
            const step = Math.min(pa.length, -pb);
            pa = pa.slice(step) || a[ia++];
            pb = pb + step || b[ib++];
        } else if (otIsInsert(pa) && otIsRetain(pb)) {
            const step = Math.min(pa.length, pb);
            otPush(out, pa.slice(0, step));
            pa = pa.slice(step) || a[ia++];
            pb = pb - step || b[ib++];
        } else if (otIsRetain(pa) && otIsDelete(pb)) {
            const step = Math.min(pa, -pb);
            otPush(out, -step);
            pa = pa - step || a[ia++];
            pb = pb + step || b[ib++];
        } else {
            throw new Error('These edits do not follow each other');
        }
    }
    return out;
}

// Two edits on the same text: [a', b'] such that a then b' equals b then a'.
// Where both insert at the same place, a's text comes first.
function otTransform(a, b) {
    if (otBaseLength(a) !== otBaseLength(b)) throw new Error('The edits were made on different texts');
    const aOut = [];
    const bOut = [];
    let ia = 0;
    let ib = 0;
    let pa = a[ia++];
    let pb = b[ib++];
    while (pa !== undefined || pb !== undefined) {
        if (otIsInsert(pa)) { otPush(aOut, pa); otPush(bOut, pa.length); pa = a[ia++]; continue; }
        if (otIsInsert(pb)) { otPush(aOut, pb.length); otPush(bOut, pb); pb = b[ib++]; continue; }
        if (pa === undefined || pb === undefined) throw new Error('The edits were made on different texts');
        let step;
        if (otIsRetain(pa) && otIsRetain(pb)) {
            step = Math.min(pa, pb);
            otPush(aOut, step);
            otPush(bOut, step);
        } else if (otIsDelete(pa) && otIsDelete(pb)) {
            step = Math.min(-pa, -pb);
        } else if (otIsDelete(pa)) {
            step = Math.min(-pa, pb);
            otPush(aOut, -step);
        } else {
            step = Math.min(pa, -pb);
            otPush(bOut, -step);
        }
        pa = otRest(pa, step) || a[ia++];
        pb = otRest(pb, step) || b[ib++];
    }
    return [aOut, bOut];
}

function otRest(part, step) {
    const left = part > 0 ? part - step : part + step;
    return left || undefined;
}

// Where an offset moves to after the operation. Text inserted right at it
// goes before it, unless `own` (the caret of the one typing).
function otTransformIndex(index, op, own = false) {
    let moved = index;
    let at = 0;
    for (const part of op) {
        if (at > index || (at === index && own && otIsInsert(part))) break;
        if (otIsRetain(part)) at += part;
        else if (otIsInsert(part)) moved += part.length;
        else {
            moved -= Math.min(-part, index - at);
            at -= part;
        }
    }
    return Math.max(moved, 0);
}

// One device's side of the live script. `send(message)` puts a message on
// the socket; `apply(op)` changes the editor's text for an edit from someone
// else. Feed it the room's messages and your own text changes.
//
// It keeps its place when the connection drops (#590): typing goes on into
// the buffer, and on reconnecting the room either sends the edits missed
// (catchup) or, for a new room, the script to start again from.
class LiveScript {
    constructor({ send, apply, clientId = null }) {
        this.send = send;
        this.applyRemote = apply;
        this.clientId = clientId || Math.random().toString(36).slice(2, 14);
        this.reset();
        this.nextId = 1;
    }

    reset() {
        this.version = null;     // the room's version this device is up to
        this.epoch = null;       // which room that version is in
        this.text = null;        // the text as this device has it
        this.confirmed = null;   // the room's text at `version`
        this.pending = null;     // an edit sent and not yet acknowledged
        this.buffer = null;      // typing made while it was in flight, or offline
        this.connected = false;
        this.ownVersion = 0;     // the version your last edit landed as
        this.savedVersion = 0;   // the version the server last stored
    }

    // Has the room's script (it may be offline for now)
    get active() {
        return this.version !== null;
    }

    get live() {
        return this.active && this.connected;
    }

    // The room's text and version (script_state, or resync)
    start(text, version, epoch = null) {
        this.reset();
        this.text = text;
        this.confirmed = text;
        this.version = version;
        this.epoch = epoch;
        this.connected = true;
    }

    stop() {
        this.reset();
    }

    // The connection dropped: keep everything and gather typing
    offline() {
        this.connected = false;
    }

    // What to ask the room for on (re)connecting
    openMessage() {
        return this.active && this.epoch
            ? { type: 'script_open', base: this.version, epoch: this.epoch }
            : { type: 'script_open' };
    }

    // Your text changed from `this.text` to `text`
    local(text) {
        if (!this.active || text === this.text) return;
        const op = otFromTexts(this.text, text);
        this.text = text;
        if (this.pending || !this.connected) {
            this.buffer = this.buffer ? otCompose(this.buffer, op) : op;
        } else {
            this.sendEdit(op);
        }
    }

    sendEdit(op, id = this.nextId++) {
        this.pending = { op, id };
        this.send({ type: 'edit', base: this.version, ops: op, id, client: this.clientId });
    }

    // edit_ack: your edit landed as `version`
    ack(id, version) {
        if (!this.pending || this.pending.id !== id) return;
        this.confirmed = otApply(this.confirmed, this.pending.op);
        this.version = version;
        this.ownVersion = version;
        this.pending = null;
        this.flush();
    }

    // Sends typing gathered while an edit was in flight or the line was down
    flush() {
        if (this.pending || !this.buffer || !this.connected) return;
        const op = this.buffer;
        this.buffer = null;
        this.sendEdit(op);
    }

    // edit: someone else's edit, made after everything up to version - 1.
    // After a reconnect it can be your own, sent on the old connection:
    // then it is the ack for the edit in flight.
    remote(op, version, origin = {}) {
        if (!this.active) return;
        if (this.isOwnPending(origin)) {
            this.ack(origin.id, version);
            return;
        }
        this.confirmed = otApply(this.confirmed, op);
        let incoming = op;
        if (this.pending) [this.pending.op, incoming] = otTransform(this.pending.op, incoming);
        if (this.buffer) [this.buffer, incoming] = otTransform(this.buffer, incoming);
        this.text = otApply(this.text, incoming);
        this.version = version;
        this.applyRemote(incoming);
    }

    // script_catchup: the edits made since `base` while this device was away,
    // its own among them where they arrived
    catchup(edits, base) {
        this.connected = true;
        let version = base;
        for (const edit of edits) {
            version++;
            // Your own edit acks the one in flight, and typing gathered
            // offline goes out on that version: the room shifts it past the rest
            this.remote(edit.ops, version, edit);
        }
        // An edit sent just before the line went down never arrived: send it again
        if (this.pending) {
            const { op, id } = this.pending;
            this.sendEdit(op, id);
        } else {
            this.flush();
        }
    }

    isOwnPending(origin) {
        return Boolean(this.pending && origin && origin.client === this.clientId && origin.id === this.pending.id);
    }

    // script_saved: the server stored the room's text at `version`
    saved(version) {
        this.savedVersion = Math.max(this.savedVersion, version);
    }

    // Everything you typed is stored on the server
    get allSaved() {
        return !this.unsent && this.savedVersion >= this.ownVersion;
    }

    // Edits made but not yet in the room
    get unsent() {
        return Boolean(this.pending || this.buffer);
    }

    // Your unsent typing as one edit on `confirmed`, or null
    unsentEdit() {
        if (this.pending && this.buffer) return otCompose(this.pending.op, this.buffer);
        return this.pending ? this.pending.op : this.buffer;
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        otPush, otBaseLength, otTargetLength, otFromSplice, otFromTexts, otApply, otIsNoop, otCompose,
        otTransform, otTransformIndex, LiveScript,
    };
}
