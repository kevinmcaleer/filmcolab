/*
 * The new script editor: CodeMirror 6 (vendored, app/static/vendor/codemirror.js)
 * in place of the textarea and its highlight layer, so the script can read
 * like a page while it is still edited as text. Away from the caret, the
 * markers that start a line (###, !, ##, @, // Beat:, brackets) disappear,
 * headings are bigger, beats and sections carry a numbered badge in the
 * margin and --- is a rule. The caret's line shows its markdown.
 *
 * It is behind a switch kept on this device ("New script editor" in the
 * project's menu, storyboard/editor.js), which loads this file. The rest of the page still talks to `#markdown-editor`
 * as if it were a textarea: the editor's content element takes that id and
 * answers to value, selectionStart/End, setSelectionRange, setRangeText,
 * select, scrollTop and readOnly, and fires `input` when you type, so the
 * menus, pins, tags, live editing and undo keep working unchanged.
 */

// ---- What each line is ----

const SCRIPT_BEAT_LINE = /^(\s*\/\/\s*beats?\s*:\s*)(.*?)\s*$/i;

/*
 * Each line's kind, for drawing: { kind, marker, number, beat, dialogue }.
 * `marker` is how many characters start the line as markdown (hidden away
 * from the caret). Kinds: scene, shot, title, rule, beat, comment, aside, cue,
 * dialogue, error, text, blank. Follows highlightMarkdown in editor.js.
 */
function scriptLineKinds(text) {
    let needsShot = false;
    let inDialogue = false;
    let section = 0;
    let beats = 0;
    return text.split('\n').map((raw) => {
        const trimmed = raw.trim();
        const lead = (pattern) => (pattern.exec(raw) || [''])[0].length;
        if (trimmed.startsWith('###')) {
            needsShot = true;
            inDialogue = false;
            section += 1;
            return { kind: 'scene', marker: lead(/^\s*###\s*/), number: section };
        }
        if (trimmed.startsWith('!') && trimmed.length > 1) {
            needsShot = false;
            inDialogue = false;
            return { kind: 'shot', marker: lead(/^\s*!\s*/) };
        }
        if (trimmed.startsWith('##')) {
            inDialogue = false;
            return { kind: 'title', marker: lead(/^\s*##\s*/) };
        }
        if (trimmed === '---') {
            needsShot = false;
            inDialogue = false;
            return { kind: 'rule', marker: raw.length };
        }
        if (trimmed.startsWith('//')) {
            const beat = SCRIPT_BEAT_LINE.exec(raw);
            if (beat && beat[2]) {
                beats += 1;
                const number = typeof scriptBeatNumber === 'function' ? scriptBeatNumber(beat[2], beats) : beats;
                return { kind: 'beat', marker: beat[1].length, number, beat: beat[2] };
            }
            return { kind: 'comment', marker: 0 };
        }
        if (!trimmed) {
            inDialogue = false;
            return { kind: 'blank', marker: 0 };
        }
        if (needsShot) return { kind: 'error', marker: 0 };
        if (trimmed.startsWith('(') && trimmed.endsWith(')')) {
            return { kind: 'aside', marker: raw.indexOf('(') + 1, dialogue: inDialogue };
        }
        if (trimmed.startsWith('@')) {
            inDialogue = true;
            return { kind: 'cue', marker: raw.indexOf('@') + 1 };
        }
        return { kind: inDialogue ? 'dialogue' : 'text', marker: 0 };
    });
}

// ---- Drawing ----

let scriptCmMarks = [];

function scriptCmTheme() {
    const { EditorView } = window.CM;
    // Layout only; the look is in storyboard.css (.sx-*)
    return EditorView.theme({
        '&': { height: '100%' },
        '&.cm-focused': { outline: 'none' },
        '.cm-scroller': { fontFamily: 'inherit', lineHeight: 'inherit', overflowY: 'auto' },
        '.cm-line': { padding: '0' },
    });
}

function scriptBadgeWidget(number, classes) {
    const { WidgetType } = window.CM;
    class Badge extends WidgetType {
        eq(other) {
            return other.number === number && other.classes === classes;
        }

        get number() {
            return number;
        }

        get classes() {
            return classes;
        }

        toDOM() {
            const badge = document.createElement('span');
            badge.className = `sx-badge ${classes}`;
            badge.textContent = number ? String(number) : '';
            badge.setAttribute('aria-hidden', 'true');
            return badge;
        }

        ignoreEvent() {
            return false;
        }
    }
    return new Badge();
}

function scriptRuleWidget() {
    const { WidgetType } = window.CM;
    class Rule extends WidgetType {
        eq() {
            return true;
        }

        toDOM() {
            const rule = document.createElement('span');
            rule.className = 'sx-rule-mark';
            rule.setAttribute('aria-hidden', 'true');
            return rule;
        }
    }
    return new Rule();
}

// The lines the selection touches show their markdown while the editor has focus
function scriptCmRawLines(view) {
    if (!view.hasFocus) return null;
    const { doc, selection } = view.state;
    const main = selection.main;
    return { from: doc.lineAt(main.from).number, to: doc.lineAt(main.to).number };
}

function scriptMarkClass(mark) {
    if (mark.spelling) return { class: 'spell-mark' };
    if (mark.tag) {
        const kind = typeof tagClass === 'function' ? tagClass(mark.tag) : mark.tag;
        return { class: `script-tag script-tag-${kind}` };
    }
    if (mark.finding) {
        return {
            class: `finding-mark finding-${mark.level}${mark.active ? ' active' : ''}`,
            attributes: { 'data-finding-id': String(mark.id) },
        };
    }
    return {
        class: `comment-mark${mark.active ? ' active' : ''}`,
        attributes: { 'data-comment-id': String(mark.id) },
    };
}

function scriptCmDecorations(view) {
    const { Decoration } = window.CM;
    const { doc } = view.state;
    const text = doc.toString();
    const kinds = scriptLineKinds(text);
    const sectionBeats = typeof scriptSectionBeats === 'function' ? scriptSectionBeats(text) : [];
    const pairs = typeof scriptBeatPairs === 'function' ? scriptBeatPairs(text) : { sections: new Map(), beats: new Set() };
    const { hidden } = scriptCmFolds(view.state);
    const raw = scriptCmRawLines(view);
    const ranges = [];
    const hide = Decoration.replace({});
    const marker = Decoration.mark({ class: 'sx-marker' });

    kinds.forEach((info, index) => {
        const line = doc.line(index + 1);
        const shown = raw && line.number >= raw.from && line.number <= raw.to;
        if (hidden.has(index)) return;
        const said = info.kind === 'aside' && info.dialogue ? ' sx-dialogue' : '';
        // A beat next to a section of its name: the section carries its
        // number, and the beat reads as a small label under it, never blank
        if (info.kind === 'beat' && pairs.beats.has(index) && !shown) {
            const colour = info.number ? ` beat-c${((info.number - 1) % 8) + 1}` : '';
            ranges.push(Decoration.line({ class: 'sx-line sx-merged' }).range(line.from));
            const label = scriptCmRowWidget({ className: `sx-beat-label${colour}`, text: `Story beat · ${info.beat}` });
            ranges.push(Decoration.replace({ widget: label }).range(line.from, line.to));
            return;
        }
        ranges.push(Decoration.line({ class: `sx-line sx-${info.kind}${said}${shown ? ' sx-raw' : ''}` }).range(line.from));
        const end = line.from + info.marker;
        // Only beats are numbered; a section without its own beat has a dot
        if (info.kind === 'scene' || info.kind === 'beat') {
            const paired = info.kind === 'scene' ? pairs.sections.get(index) : undefined;
            const number = info.kind === 'beat' ? info.number : paired || 0;
            const beat = info.kind === 'beat' ? info.number : paired || sectionBeats[info.number - 1];
            const dot = info.kind === 'scene' && !paired ? ' sx-dot' : '';
            const colour = info.kind === 'beat' || beat ? `sx-beat-badge beat-c${beat ? ((beat - 1) % 8) + 1 : 0}${dot}` : `sx-scene-badge${dot}`;
            ranges.push(Decoration.widget({ widget: scriptBadgeWidget(number, colour), side: -1 }).range(line.from));
        }
        if (info.kind === 'rule') {
            if (!shown) ranges.push(Decoration.replace({ widget: scriptRuleWidget() }).range(line.from, line.to));
            return;
        }
        if (info.marker > 0) ranges.push((shown ? marker : hide).range(line.from, end));
        // On the caret's line a shot is plain markdown (! type), no camera
        if (info.kind === 'shot' && !shown && end < line.to) {
            ranges.push(Decoration.mark({ class: 'sx-shot-pill' }).range(end, line.to));
        }
        if (info.kind === 'aside') {
            const close = line.text.lastIndexOf(')');
            if (close >= info.marker) ranges.push((shown ? marker : hide).range(line.from + close, line.from + close + 1));
        }
    });

    for (const mark of scriptCmMarks) {
        const from = Math.max(0, Math.min(mark.from, doc.length));
        const to = Math.max(0, Math.min(mark.to, doc.length));
        if (to > from) ranges.push(Decoration.mark(scriptMarkClass(mark)).range(from, to));
    }
    return Decoration.set(ranges, true);
}

function scriptCmLook() {
    const { ViewPlugin } = window.CM;
    return ViewPlugin.fromClass(class {
        constructor(view) {
            this.decorations = scriptCmDecorations(view);
        }

        update(update) {
            const redraw = update.docChanged || update.selectionSet || update.focusChanged
                || update.transactions.some((tr) => tr.effects.some((effect) => effect.is(scriptCmRedraw)));
            if (redraw) this.decorations = scriptCmDecorations(update.view);
        }
    }, { decorations: (plugin) => plugin.decorations });
}

let scriptCmRedraw = null;

// A shot's ## name drawn beside its type away from the caret (scriptFolds in
// storyboard/editor.js); the name's own line, and any blank lines above it,
// are taken out of view. With the caret on either line, both show as written.
function scriptCmFolds(state) {
    const { doc, selection } = state;
    const text = doc.toString();
    const empty = { hidden: new Set(), rows: [] };
    if (typeof scriptFolds !== 'function') return empty;
    const pairs = scriptBeatPairs(text);
    const titles = scriptFolds(text);
    const caretFrom = doc.lineAt(selection.main.from).number - 1;
    const caretTo = doc.lineAt(selection.main.to).number - 1;
    const onCaret = (line) => line >= caretFrom && line <= caretTo;
    const hidden = new Set();
    const rows = [];
    for (const [shot, title] of titles) {
        if (onCaret(shot) || onCaret(title)) continue;
        // The name's line, and any blank lines between it and the type
        for (let line = shot + 1; line <= title; line += 1) {
            if (onCaret(line)) break;
            hidden.add(line);
        }
        rows.push({ line: shot, className: 'sx-row-name', text: doc.line(title + 1).text.replace(/^\s*##\s*/, '').trim() });
    }
    // A beat that is already its section's number (scriptBeatPairs) sits
    // right against it: the blank lines between are taken out of view
    const paired = [...pairs.sections.keys()].map((heading) => {
        const near = [...pairs.beats].filter((beat) => {
            const [a, b] = beat > heading ? [heading + 1, beat - 1] : [beat + 1, heading - 1];
            for (let line = a; line <= b; line += 1) if (doc.line(line + 1).text.trim()) return false;
            return true;
        });
        return [heading, near[0]];
    }).filter(([, beat]) => beat !== undefined);
    for (const [heading, beat] of paired) {
        if (onCaret(heading) || onCaret(beat)) continue;
        const [from, to] = beat > heading ? [heading + 1, beat - 1] : [beat + 1, heading - 1];
        for (let line = from; line <= to; line += 1) hidden.add(line);
    }
    return { hidden, rows };
}

function scriptCmRowWidget(row) {
    const { WidgetType } = window.CM;
    class Row extends WidgetType {
        eq(other) {
            return other.key === this.key;
        }

        get key() {
            return `${row.className}|${row.text}`;
        }

        toDOM() {
            const span = document.createElement('span');
            span.className = row.className;
            span.textContent = row.text;
            return span;
        }

        ignoreEvent() {
            return false;
        }
    }
    return new Row();
}

function scriptCmFoldDecorations(state) {
    const { Decoration } = window.CM;
    const { doc } = state;
    const { hidden, rows } = scriptCmFolds(state);
    const ranges = [];
    // Runs of hidden lines, each taken out as one block
    const lines = [...hidden].sort((a, b) => a - b);
    for (let i = 0; i < lines.length; i += 1) {
        let end = i;
        while (end + 1 < lines.length && lines[end + 1] === lines[end] + 1) end += 1;
        ranges.push(Decoration.replace({ block: true }).range(doc.line(lines[i] + 1).from, doc.line(lines[end] + 1).to));
        i = end;
    }
    for (const row of rows) {
        ranges.push(Decoration.widget({ widget: scriptCmRowWidget(row), side: 1 }).range(doc.line(row.line + 1).to));
    }
    return Decoration.set(ranges, true);
}

function scriptCmFoldField() {
    const { StateField, EditorView } = window.CM;
    return StateField.define({
        create: (state) => scriptCmFoldDecorations(state),
        update: (value, tr) => (tr.docChanged || tr.selection || tr.effects.some((effect) => effect.is(scriptCmRedraw))
            ? scriptCmFoldDecorations(tr.state) : value),
        provide: (field) => EditorView.decorations.from(field),
    });
}

// ---- The textarea stand-in ----

// Edits the page makes itself fire no `input`, as with a textarea
let scriptCmQuiet = null;

function scriptCmSelection(view, anchor, head) {
    const { EditorSelection } = window.CM;
    const length = view.state.doc.length;
    const clamp = (n) => Math.max(0, Math.min(Number(n) || 0, length));
    return EditorSelection.single(clamp(anchor), clamp(head));
}

function scriptCmFacade(view, textarea) {
    const element = view.contentDOM;
    const scroller = view.scrollDOM;
    let readOnly = Boolean(textarea.readOnly);
    let cachedDoc = null;
    let cachedText = '';
    const text = () => {
        if (cachedDoc !== view.state.doc) {
            cachedDoc = view.state.doc;
            cachedText = cachedDoc.toString();
        }
        return cachedText;
    };
    const define = (name, get, set) => Object.defineProperty(element, name, { configurable: true, get, set });

    element.id = 'markdown-editor';
    element.cmView = view;
    for (const [key, value] of Object.entries(textarea.dataset)) element.dataset[key] = value;
    element.setAttribute('aria-label', textarea.getAttribute('aria-label') || 'Script');

    define('value', text, (value) => {
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: String(value) }, annotations: scriptCmQuiet.of(true) });
    });
    define('selectionStart', () => view.state.selection.main.from);
    define('selectionEnd', () => view.state.selection.main.to);
    define('selectionDirection', () => (view.state.selection.main.head < view.state.selection.main.anchor ? 'backward' : 'forward'));
    define('scrollTop', () => scroller.scrollTop, (value) => {
        scroller.scrollTop = value;
    });
    define('scrollLeft', () => scroller.scrollLeft, (value) => {
        scroller.scrollLeft = value;
    });
    define('scrollHeight', () => scroller.scrollHeight);
    define('clientHeight', () => scroller.clientHeight);
    define('clientWidth', () => scroller.clientWidth);
    define('readOnly', () => readOnly, (value) => {
        readOnly = Boolean(value);
        view.dispatch({ effects: scriptCmEditable.reconfigure(scriptCmEditableExtension(readOnly)) });
    });

    element.setSelectionRange = (start, end = start, direction = 'forward') => {
        const selection = direction === 'backward' ? scriptCmSelection(view, end, start) : scriptCmSelection(view, start, end);
        view.dispatch({ selection, annotations: scriptCmQuiet.of(true) });
    };
    element.select = () => element.setSelectionRange(0, view.state.doc.length);
    element.setRangeText = (insert, start = element.selectionStart, end = element.selectionEnd, mode = 'preserve') => {
        const { ChangeSet } = window.CM;
        const length = view.state.doc.length;
        const from = Math.max(0, Math.min(start, length));
        const to = Math.max(from, Math.min(end, length));
        const changes = { from, to, insert: String(insert) };
        const after = from + String(insert).length;
        let selection;
        if (mode === 'select') selection = { anchor: from, head: after };
        else if (mode === 'start') selection = { anchor: from };
        else if (mode === 'end') selection = { anchor: after };
        else {
            const set = ChangeSet.of(changes, length);
            const main = view.state.selection.main;
            selection = { anchor: set.mapPos(main.anchor, 1), head: set.mapPos(main.head, 1) };
        }
        view.dispatch({ changes, selection, annotations: scriptCmQuiet.of(true) });
    };
    // Typing on the page's behalf: one edit that fires `input` straight away
    element.typeScriptText = (insert, from = element.selectionStart, to = element.selectionEnd) => {
        view.dispatch({
            changes: { from, to, insert },
            selection: { anchor: from + insert.length },
            userEvent: 'input.type',
            annotations: scriptCmQuiet.of(true),
            scrollIntoView: true,
        });
        element.dispatchEvent(new Event('input', { bubbles: true }));
    };

    scriptCmRouteEvents(element, scroller);
    return element;
}

// Listeners the page adds to the editor. Keys, pastes and beforeinput run
// before CodeMirror's own (a handler that prevents the default stops it);
// `scroll` belongs to the scroller; the browser's own `input` from the
// editable content is not the textarea's, so only the stand-in's reaches them.
const scriptCmRouted = { keydown: [], paste: [], beforeinput: [], copy: [], cut: [], drop: [] };

function scriptCmRouteEvents(element, scroller) {
    const add = element.addEventListener.bind(element);
    const remove = element.removeEventListener.bind(element);
    const wrapped = new WeakMap();
    element.addEventListener = (type, listener, options) => {
        if (scriptCmRouted[type]) {
            scriptCmRouted[type].push(listener);
            return;
        }
        if (type === 'scroll') {
            scroller.addEventListener(type, listener, options);
            return;
        }
        if (type === 'input' || type === 'select') {
            const only = (event) => {
                if (event.isTrusted) return;
                if (typeof listener === 'function') listener.call(element, event);
                else listener.handleEvent(event);
            };
            wrapped.set(listener, only);
            add(type, only, options);
            return;
        }
        add(type, listener, options);
    };
    element.removeEventListener = (type, listener, options) => {
        if (scriptCmRouted[type]) {
            scriptCmRouted[type] = scriptCmRouted[type].filter((l) => l !== listener);
            return;
        }
        if (type === 'scroll') {
            scroller.removeEventListener(type, listener, options);
            return;
        }
        remove(type, wrapped.get(listener) || listener, options);
    };
}

function scriptCmDomHandlers() {
    const { EditorView, Prec } = window.CM;
    const handlers = {};
    for (const type of Object.keys(scriptCmRouted)) {
        handlers[type] = (event, view) => {
            for (const listener of [...scriptCmRouted[type]]) {
                if (typeof listener === 'function') listener.call(view.contentDOM, event);
                else listener.handleEvent(event);
            }
            return event.defaultPrevented;
        };
    }
    return Prec.highest(EditorView.domEventHandlers(handlers));
}

let scriptCmEditable = null;

function scriptCmEditableExtension(readOnly) {
    const { EditorState, EditorView } = window.CM;
    return [EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)];
}

// Typing, deleting, pasting and dropping fire `input` once the edit is in,
// as a textarea does; the page's own edits do not
function scriptCmInputEvents() {
    const { EditorView } = window.CM;
    let pending = false;
    let selecting = false;
    return EditorView.updateListener.of((update) => {
        const own = update.transactions.some((tr) => tr.annotation(scriptCmQuiet));
        if (update.docChanged && !own && !pending) {
            pending = true;
            const detail = scriptCmInputDetail(update);
            queueMicrotask(() => {
                pending = false;
                update.view.contentDOM.dispatchEvent(new InputEvent('input', { bubbles: true, ...detail }));
            });
        }
        if (update.selectionSet && !own && !update.state.selection.main.empty && !selecting) {
            selecting = true;
            queueMicrotask(() => {
                selecting = false;
                update.view.contentDOM.dispatchEvent(new Event('select', { bubbles: true }));
            });
        }
    });
}

// What kind of edit it was, as a textarea's `input` says: the "/" and "@"
// menus open on a typed character
function scriptCmInputDetail(update) {
    let removed = 0;
    let inserted = '';
    update.changes.iterChanges((fromA, toA, fromB, toB, text) => {
        removed += toA - fromA;
        inserted += text.toString();
    });
    const typing = update.transactions.some((tr) => tr.isUserEvent('input.type'));
    if (typing && !removed && inserted) return { inputType: 'insertText', data: inserted };
    if (update.transactions.some((tr) => tr.isUserEvent('input.paste'))) return { inputType: 'insertFromPaste' };
    if (update.transactions.some((tr) => tr.isUserEvent('delete.backward'))) return { inputType: 'deleteContentBackward' };
    if (update.transactions.some((tr) => tr.isUserEvent('delete'))) return { inputType: 'deleteContentForward' };
    return { inputType: inserted ? 'insertText' : 'deleteContent', data: inserted || null };
}

// Pages that type with execCommand('insertText') (the menus, Undo-friendly
// inserts) reach the stand-in instead, which types the same text
function scriptCmExecCommand() {
    const original = document.execCommand ? document.execCommand.bind(document) : () => false;
    document.execCommand = (command, showUi, value) => {
        const active = document.activeElement;
        if (command === 'insertText' && active && active.cmView) {
            active.typeScriptText(String(value));
            return true;
        }
        return original(command, showUi, value);
    };
}

// ---- Places on screen, for the menus, hints and carets ----

// Where a character is, as textareaCaretCoordinates gives it: relative to
// the editor element's box
function scriptCmCaretCoordinates(editor, position) {
    const view = editor.cmView;
    const at = Math.max(0, Math.min(position, view.state.doc.length));
    const box = editor.getBoundingClientRect();
    const rect = view.coordsAtPos(at) || view.coordsAtPos(at, -1);
    const lineHeight = parseFloat(getComputedStyle(editor).lineHeight) || 24;
    if (!rect) {
        const block = view.lineBlockAt(at);
        return { top: block.top + view.documentTop - box.top, left: 0, height: block.height || lineHeight };
    }
    return { top: rect.top - box.top, left: rect.left - box.left, height: rect.bottom - rect.top || lineHeight };
}

// A line's top in the scrolled content, as measureEditorLineTop gives it
function scriptCmLineTop(editor, position) {
    const view = editor.cmView;
    const at = Math.max(0, Math.min(position, view.state.doc.length));
    const block = view.lineBlockAt(at);
    return block.top + view.documentTop - view.scrollDOM.getBoundingClientRect().top + view.scrollDOM.scrollTop;
}

// The screen boxes of a stretch of the script, line by line
function scriptCmRects(editor, from, to) {
    const view = editor.cmView;
    const length = view.state.doc.length;
    const start = Math.max(0, Math.min(from, length));
    const end = Math.max(start, Math.min(to, length));
    const rects = [];
    let at = start;
    while (at <= end) {
        const line = view.state.doc.lineAt(at);
        const a = view.coordsAtPos(at, 1);
        const b = view.coordsAtPos(Math.min(end, line.to), -1);
        if (a && b) rects.push({ left: a.left, top: a.top, width: Math.max(2, b.right - a.left), height: a.bottom - a.top });
        if (line.to >= end) break;
        at = line.to + 1;
    }
    return rects;
}

// The script line under a point, or -1
function scriptCmLineAtPoint(editor, x, y) {
    const view = editor.cmView;
    const at = view.posAtCoords({ x, y }, false);
    if (at === null) return -1;
    const block = view.lineBlockAt(at);
    const rect = view.scrollDOM.getBoundingClientRect();
    const top = block.top + view.documentTop;
    if (y < top || y > top + block.height || y < rect.top || y > rect.bottom) return -1;
    return view.state.doc.lineAt(at).number - 1;
}

// The character offset under a point, or -1 (for menus that open where you press)
function scriptCmOffsetAtPoint(editor, x, y) {
    const at = editor.cmView.posAtCoords({ x, y });
    return at === null ? -1 : at;
}

// The element drawing a script line, if it is on screen
function scriptCmLineElement(editor, line) {
    const view = editor.cmView;
    if (line < 0 || line >= view.state.doc.lines) return null;
    const { node } = view.domAtPos(view.state.doc.line(line + 1).from);
    const element = node.nodeType === 1 ? node : node.parentElement;
    return element ? element.closest('.cm-line') : null;
}

// The marks (comment pins, tags, findings) to draw over the script
function scriptCmSetMarks(editor, marks) {
    scriptCmMarks = marks;
    editor.cmView.dispatch({ effects: scriptCmRedraw.of(null) });
}

// ---- Loading ----

function scriptCmLoad() {
    const own = document.querySelector('script[src*="/js/script_editor_cm.js"]');
    const version = own ? new URL(own.src).search : '';
    const style = new Promise((resolve) => {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = `/static/css/script_editor_cm.css${version}`;
        link.onload = resolve;
        link.onerror = resolve;
        // A slow style sheet doesn't hold the script back for long
        setTimeout(resolve, 1500);
        document.head.append(link);
    });
    const code = window.CM ? Promise.resolve() : new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = `/static/vendor/codemirror.js${version}`;
        script.onload = resolve;
        script.onerror = () => reject(new Error('The new script editor did not load'));
        document.head.append(script);
    });
    return Promise.all([style, code]);
}

/*
 * Puts the new editor in the textarea's place. Runs
 * before the page wires up the editor, so every listener lands on it.
 * Returns true when it did.
 */
async function upgradeScriptEditor() {
    const textarea = document.getElementById('markdown-editor');
    if (!textarea || textarea.cmView) return false;
    try {
        await scriptCmLoad();
    } catch (error) {
        console.warn(error.message);
        return false;
    }
    const { EditorState, EditorView, Compartment, Annotation, StateEffect, keymap, drawSelection, placeholder, defaultKeymap } = window.CM;
    scriptCmQuiet = Annotation.define();
    scriptCmRedraw = StateEffect.define();
    scriptCmEditable = new Compartment();

    const wrapper = textarea.closest('.editor-highlight-wrapper');
    const host = document.createElement('div');
    host.className = 'script-cm';
    const view = new EditorView({
        parent: host,
        state: EditorState.create({
            doc: textarea.value,
            extensions: [
                scriptCmDomHandlers(),
                keymap.of(defaultKeymap.filter((binding) => binding.key !== 'Mod-z' && binding.key !== 'Mod-y')),
                drawSelection(),
                EditorView.lineWrapping,
                EditorView.contentAttributes.of({ spellcheck: 'false', autocapitalize: 'sentences', 'aria-multiline': 'true', role: 'textbox' }),
                placeholder(textarea.getAttribute('placeholder') || ''),
                scriptCmEditable.of(scriptCmEditableExtension(Boolean(textarea.readOnly))),
                scriptCmTheme(),
                scriptCmLook(),
                scriptCmFoldField(),
                scriptCmInputEvents(),
            ],
        }),
    });
    scriptCmFacade(view, textarea);
    textarea.replaceWith(host);
    if (wrapper) wrapper.classList.add('has-script-cm');
    scriptCmExecCommand();
    return true;
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { scriptLineKinds };
}
