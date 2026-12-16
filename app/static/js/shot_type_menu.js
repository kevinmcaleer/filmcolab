// Change a shot's type from where you see it: rest the pointer on a shot for
// half a second (its "!" line in the script, its row in the outline, its
// picture in the filmstrip or its card in the storyboard), select its "!" line, or tab to it, and a list of
// shot types opens beside it. Picking one rewrites the shot's "!" line, as one
// edit that Undo takes back. A pointer passing over shows nothing.

const SHOT_TYPE_MENU_DELAY = 500; // ms of resting on a shot before the list opens
const SHOT_TYPE_MENU_GRACE = 250; // ms to cross from the shot to the list

// The "!" line each kind writes. Each reads back as its own kind (shotKind).
const SHOT_KIND_DIRECTIONS = {
    talking_head: 'TALKING HEAD',
    screen_recording: 'SCREEN RECORDING',
    broll: 'B-ROLL',
    top_down: 'TOP DOWN',
    wide: 'WIDE SHOT',
    medium: 'MEDIUM SHOT',
    medium_close: 'MCU',
    close: 'CLOSE-UP',
    extreme_close: 'EXTREME CLOSE-UP',
    ots: 'OVER THE SHOULDER',
    two_shot: 'TWO SHOT',
    pov: 'POV',
    high_angle: 'HIGH ANGLE',
    low_angle: 'LOW ANGLE',
    aerial: 'AERIAL',
};

const CREATOR_KINDS = ['talking_head', 'screen_recording', 'broll', 'top_down'];

// ---- What the list holds, and what a pick writes ----

// Kinds in the order the list shows them: a YouTube project's setups first,
// a film project's framings first
function shotTypeMenuKinds(writingStyle) {
    const all = Object.keys(SHOT_KIND_LABELS);
    if (writingStyle === 'youtube') return all;
    return [...all.filter(kind => !CREATOR_KINDS.includes(kind)), ...CREATOR_KINDS];
}

// Index of every "!" line, in the order the highlighter draws them
function shotMarkerLines(markdown) {
    return markdown.split('\n').reduce((found, line, index) => {
        if (isShotMarkerLine(line.trim())) found.push(index);
        return found;
    }, []);
}

// The camera direction written on a "!" line
function shotLineDirection(line) {
    return line.trim().replace(/^!\s*/, '').trim();
}

// The script with line `lineIndex` saying the kind, keeping its indent;
// { at, removed, inserted } for the edit
function shotTypeEdit(markdown, lineIndex, kind) {
    const lines = markdown.split('\n');
    const at = lines.slice(0, lineIndex).reduce((sum, line) => sum + line.length + 1, 0);
    const old = lines[lineIndex];
    const indent = old.match(/^\s*/)[0];
    return { at, removed: old, inserted: `${indent}! ${SHOT_KIND_DIRECTIONS[kind]}` };
}

// The "!" line of the parsed shot at `cardIndex`, or -1 when it has none (a
// shot made from text with no marker). A `## Title` above the marker is the
// shot's first line, so the marker is the next "!" line after it.
function shotMarkerLineForCard(markdown, cardIndex) {
    const parsed = parseMarkdownToScenes(markdown).cards[cardIndex];
    if (!parsed || parsed.type !== 'shot' || parsed.missingMarker) return -1;
    const lines = markdown.split('\n');
    for (let i = parsed.headerLine; i < lines.length; i++) {
        if (isShotMarkerLine(lines[i].trim())) return i;
    }
    return -1;
}

// ---- The list ----

const shotTypeMenu = {
    element: null,
    anchor: null,      // what it opened for: an element, or a script line
    target: null,      // { line } or { cardId }
    openTimer: null,
    closeTimer: null,
    pending: null,     // the anchor waiting out the delay
};

function shotTypeMenuCanEdit() {
    const editor = document.getElementById('markdown-editor');
    if (!editor || editor.readOnly) return false;
    return !(typeof storyboard !== 'undefined' && typeof isViewOnlyProject === 'function' && isViewOnlyProject(storyboard));
}

function projectWritingStyle() {
    return typeof storyboard !== 'undefined' && storyboard ? storyboard.effective_writing_style : null;
}

// The line a target points at in the script, now, or -1
function shotTypeTargetLine(target, markdown) {
    if (target.line !== undefined) return isShotMarkerLine((markdown.split('\n')[target.line] || '').trim()) ? target.line : -1;
    const cardIndex = cards.findIndex(c => c.id === target.cardId);
    return cardIndex === -1 ? -1 : shotMarkerLineForCard(markdown, cardIndex);
}

function shotTypeMenuHTML(currentKind) {
    const items = shotTypeMenuKinds(projectWritingStyle()).map(kind => {
        const checked = kind === currentKind;
        return `<button type="button" class="shot-type-menu-item" role="menuitemradio" aria-checked="${checked}" tabindex="-1" data-kind="${kind}">`
            + `<i class="bi bi-check2" aria-hidden="true"></i><span>${escapeHtml(SHOT_KIND_LABELS[kind])}</span></button>`;
    }).join('');
    return `<div class="shot-type-menu-title" id="shot-type-menu-title">Shot type</div>${items}`;
}

function ensureShotTypeMenuElement() {
    if (shotTypeMenu.element) return shotTypeMenu.element;
    const menu = document.createElement('div');
    menu.className = 'shot-type-menu';
    menu.id = 'shot-type-menu';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-labelledby', 'shot-type-menu-title');
    menu.hidden = true;
    menu.addEventListener('click', onShotTypeMenuClick);
    menu.addEventListener('keydown', onShotTypeMenuKeydown);
    menu.addEventListener('pointerenter', () => clearTimeout(shotTypeMenu.closeTimer));
    menu.addEventListener('pointerleave', scheduleShotTypeMenuClose);
    document.body.appendChild(menu);
    shotTypeMenu.element = menu;
    return menu;
}

function shotTypeMenuOpen() {
    return !!shotTypeMenu.element && !shotTypeMenu.element.hidden;
}

// Below the shot, or above it when there is no room underneath, or beside it
// when there is room for neither (a card low in the storyboard)
function placeShotTypeMenu(menu, rect) {
    const gap = 4;
    const height = menu.offsetHeight;
    const width = menu.offsetWidth;
    const clampLeft = (left) => Math.max(gap, Math.min(left, window.innerWidth - width - gap));
    let top;
    let left = clampLeft(rect.left);
    if (rect.bottom + gap + height <= window.innerHeight) {
        top = rect.bottom + gap;
    } else if (rect.top - gap - height >= 0) {
        top = rect.top - gap - height;
    } else {
        top = Math.max(gap, Math.min(rect.top, window.innerHeight - height - gap));
        const roomRight = rect.right + gap + width <= window.innerWidth;
        left = clampLeft(roomRight ? rect.right + gap : rect.left - gap - width);
    }
    menu.style.top = `${top}px`;
    menu.style.left = `${left}px`;
}

function openShotTypeMenu(target, anchor) {
    if (!shotTypeMenuCanEdit()) return;
    const editor = document.getElementById('markdown-editor');
    const line = shotTypeTargetLine(target, editor.value);
    if (line === -1) return;
    const menu = ensureShotTypeMenuElement();
    const currentKind = shotKind(shotLineDirection(editor.value.split('\n')[line]));
    menu.innerHTML = shotTypeMenuHTML(currentKind);
    shotTypeMenu.target = target;
    shotTypeMenu.anchor = anchor;
    menu.hidden = false;
    placeShotTypeMenu(menu, anchor.getBoundingClientRect());
    if (anchor.setAttribute) {
        anchor.setAttribute('aria-haspopup', 'menu');
        anchor.setAttribute('aria-expanded', 'true');
    }
}

function closeShotTypeMenu({ returnFocus = false } = {}) {
    clearTimeout(shotTypeMenu.openTimer);
    clearTimeout(shotTypeMenu.closeTimer);
    shotTypeMenu.pending = null;
    if (!shotTypeMenuOpen()) return;
    const anchor = shotTypeMenu.anchor;
    shotTypeMenu.element.hidden = true;
    shotTypeMenu.anchor = null;
    shotTypeMenu.target = null;
    if (anchor && anchor.setAttribute) anchor.setAttribute('aria-expanded', 'false');
    if (returnFocus && anchor && anchor.focus) anchor.focus({ preventScroll: true });
}

// Open after the delay, unless the pointer or focus has moved on by then
function scheduleShotTypeMenu(target, anchor) {
    clearTimeout(shotTypeMenu.closeTimer);
    if (shotTypeMenuOpen() && sameShotTypeTarget(shotTypeMenu.target, target)) return;
    if (shotTypeMenu.pending && sameShotTypeTarget(shotTypeMenu.pending, target)) return;
    clearTimeout(shotTypeMenu.openTimer);
    shotTypeMenu.pending = target;
    shotTypeMenu.openTimer = setTimeout(() => {
        shotTypeMenu.pending = null;
        if (shotTypeMenuOpen()) closeShotTypeMenu();
        const element = typeof anchor === 'function' ? anchor() : anchor;
        if (element) openShotTypeMenu(target, element);
    }, SHOT_TYPE_MENU_DELAY);
}

function cancelPendingShotTypeMenu() {
    clearTimeout(shotTypeMenu.openTimer);
    shotTypeMenu.pending = null;
}

function scheduleShotTypeMenuClose() {
    cancelPendingShotTypeMenu();
    if (!shotTypeMenuOpen()) return;
    clearTimeout(shotTypeMenu.closeTimer);
    shotTypeMenu.closeTimer = setTimeout(() => closeShotTypeMenu(), SHOT_TYPE_MENU_GRACE);
}

function sameShotTypeTarget(a, b) {
    return !!a && !!b && a.line === b.line && a.cardId === b.cardId;
}

// Rewrite the shot's "!" line, as typing would: it saves, and Undo takes it back
function applyShotType(target, kind) {
    const editor = document.getElementById('markdown-editor');
    if (!editor || !SHOT_KIND_DIRECTIONS[kind]) return false;
    const line = shotTypeTargetLine(target, editor.value);
    if (line === -1) return false;
    const edit = shotTypeEdit(editor.value, line, kind);
    if (edit.removed === edit.inserted) return false;
    const { selectionStart, selectionEnd } = editor;
    editor.setRangeText(edit.inserted, edit.at, edit.at + edit.removed.length, 'preserve');
    if (document.activeElement === editor) editor.setSelectionRange(selectionStart, selectionEnd);
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
}

function onShotTypeMenuClick(event) {
    const item = event.target.closest('.shot-type-menu-item');
    if (!item || !shotTypeMenu.target) return;
    const target = shotTypeMenu.target;
    const fromKeyboard = shotTypeMenu.element.contains(document.activeElement);
    closeShotTypeMenu({ returnFocus: fromKeyboard });
    applyShotType(target, item.dataset.kind);
}

function shotTypeMenuItems() {
    return shotTypeMenu.element ? [...shotTypeMenu.element.querySelectorAll('.shot-type-menu-item')] : [];
}

function focusShotTypeMenu() {
    const items = shotTypeMenuItems();
    const item = items.find(i => i.getAttribute('aria-checked') === 'true') || items[0];
    if (item) item.focus();
}

function onShotTypeMenuKeydown(event) {
    const items = shotTypeMenuItems();
    const index = items.indexOf(document.activeElement);
    let next = null;
    switch (event.key) {
    case 'ArrowDown': next = items[(index + 1) % items.length]; break;
    case 'ArrowUp': next = items[(index - 1 + items.length) % items.length]; break;
    case 'Home': next = items[0]; break;
    case 'End': next = items[items.length - 1]; break;
    case 'Escape':
    case 'Tab':
        event.preventDefault();
        closeShotTypeMenu({ returnFocus: true });
        return;
    default: return;
    }
    event.preventDefault();
    if (next) next.focus();
}

// ---- Shots in the outline, the filmstrip and the storyboard ----

const SHOT_TYPE_MENU_SHOTS = '.outline-shot[data-card-id], .filmstrip-shot[data-card-id], .shot-card[data-card-id]';

function shotElementTarget(element) {
    return { cardId: Number(element.dataset.cardId) };
}

// The shot's element when the list opens: the outline, filmstrip and
// storyboard are redrawn as the script changes, so it is looked up again
function shotElementAnchor(shot) {
    const id = shot.dataset.cardId;
    const kind = ['outline-shot', 'filmstrip-shot', 'shot-card'].find(name => shot.classList.contains(name));
    return () => (shot.isConnected ? shot : document.querySelector(`.${kind}[data-card-id="${id}"]`));
}

function onShotPointerOver(event) {
    if (event.pointerType === 'touch') return;
    const shot = event.target.closest(SHOT_TYPE_MENU_SHOTS);
    if (!shot) return;
    scheduleShotTypeMenu(shotElementTarget(shot), shotElementAnchor(shot));
}

function onShotPointerOut(event) {
    const shot = event.target.closest(SHOT_TYPE_MENU_SHOTS);
    if (!shot || shot.contains(event.relatedTarget)) return;
    scheduleShotTypeMenuClose();
}

function focusIsVisible(element) {
    try {
        return element.matches(':focus-visible');
    } catch (error) {
        return true; // a browser without :focus-visible
    }
}

// Tabbing or arrowing to a shot is highlighting it: the list opens the same way
function onShotFocusIn(event) {
    const shot = event.target.closest(SHOT_TYPE_MENU_SHOTS);
    if (!shot || !focusIsVisible(shot)) return;
    scheduleShotTypeMenu(shotElementTarget(shot), shotElementAnchor(shot));
}

function onShotFocusOut(event) {
    const shot = event.target.closest(SHOT_TYPE_MENU_SHOTS);
    if (!shot || (shotTypeMenu.element && shotTypeMenu.element.contains(event.relatedTarget))) return;
    if (shotTypeMenu.anchor === shot || sameShotTypeTarget(shotTypeMenu.pending, shotElementTarget(shot))) {
        cancelPendingShotTypeMenu();
        if (shotTypeMenu.anchor === shot) closeShotTypeMenu();
    }
}

// With the list open for the focused shot, Tab or the down arrow with Alt goes into it
function onShotKeydown(event) {
    const shot = event.target.closest(SHOT_TYPE_MENU_SHOTS);
    if (!shot || !shotTypeMenuOpen() || shotTypeMenu.anchor !== shot) return;
    if ((event.key === 'Tab' && !event.shiftKey) || (event.key === 'ArrowDown' && event.altKey)) {
        event.preventDefault();
        focusShotTypeMenu();
    } else if (event.key === 'Escape') {
        event.preventDefault();
        closeShotTypeMenu();
    }
}

// ---- "!" lines in the script ----

// The drawn "!" line under the pointer: { line, element }, or null
function shotLineAtPoint(x, y) {
    const highlight = document.getElementById('markdown-highlight');
    const editor = document.getElementById('markdown-editor');
    if (!editor) return null;
    if (editor.cmView) {
        const line = scriptCmLineAtPoint(editor, x, y);
        const element = line === -1 ? null : scriptCmLineElement(editor, line);
        return element && shotMarkerLines(editor.value).includes(line) ? { line, element } : null;
    }
    if (!highlight) return null;
    const drawn = [...highlight.querySelectorAll('.hl-shot')];
    const index = drawn.findIndex(span => [...span.getClientRects()].some(r => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom));
    if (index === -1) return null;
    const line = shotMarkerLines(editor.value)[index];
    return line === undefined ? null : { line, element: drawn[index] };
}

// The drawn "!" line for a script line, looked up again when the list opens
// (the highlight is redrawn as you type)
function shotLineElement(line) {
    const editor = document.getElementById('markdown-editor');
    const highlight = document.getElementById('markdown-highlight');
    if (editor.cmView) return scriptCmLineElement(editor, line) || editor;
    const index = shotMarkerLines(editor.value).indexOf(line);
    return (highlight && index !== -1 && highlight.querySelectorAll('.hl-shot')[index]) || editor;
}

function onEditorPointerMove(event) {
    if (event.pointerType === 'touch' || event.buttons) return;
    const hit = shotLineAtPoint(event.clientX, event.clientY);
    if (hit) {
        scheduleShotTypeMenu({ line: hit.line }, () => shotLineElement(hit.line));
    } else if (shotTypeMenu.pending && shotTypeMenu.pending.line !== undefined) {
        cancelPendingShotTypeMenu();
    } else if (shotTypeMenuOpen() && shotTypeMenu.target.line !== undefined) {
        scheduleShotTypeMenuClose();
    }
}

// Selecting text on one "!" line highlights the shot: the list opens for it
function onEditorSelect() {
    const editor = document.getElementById('markdown-editor');
    const { selectionStart: start, selectionEnd: end, value } = editor;
    if (start === end || value.slice(start, end).includes('\n')) return;
    const line = value.slice(0, start).split('\n').length - 1;
    if (!isShotMarkerLine(value.split('\n')[line].trim())) return;
    scheduleShotTypeMenu({ line }, () => shotLineElement(line));
}

// Typing goes on undisturbed: a key in the script closes the list
function onEditorKeydown() {
    cancelPendingShotTypeMenu();
    if (shotTypeMenuOpen() && shotTypeMenu.target.line !== undefined) closeShotTypeMenu();
}

function onDocumentPointerDown(event) {
    if (!shotTypeMenuOpen() || shotTypeMenu.element.contains(event.target)) return;
    closeShotTypeMenu();
}

function initShotTypeMenu() {
    const editor = document.getElementById('markdown-editor');
    if (editor) {
        editor.addEventListener('pointermove', onEditorPointerMove);
        editor.addEventListener('pointerleave', scheduleShotTypeMenuClose);
        editor.addEventListener('mouseup', onEditorSelect);
        editor.addEventListener('keyup', (event) => { if (event.shiftKey) onEditorSelect(); });
        editor.addEventListener('keydown', onEditorKeydown);
        editor.addEventListener('scroll', () => closeShotTypeMenu());
    }
    for (const id of ['script-outline', 'filmstrip', 'cards-pane']) {
        const host = document.getElementById(id);
        if (!host) continue;
        host.addEventListener('pointerover', onShotPointerOver);
        host.addEventListener('pointerout', onShotPointerOut);
        host.addEventListener('focusin', onShotFocusIn);
        host.addEventListener('focusout', onShotFocusOut);
        host.addEventListener('keydown', onShotKeydown);
        host.addEventListener('scroll', () => closeShotTypeMenu(), true);
    }
    document.addEventListener('pointerdown', onDocumentPointerDown, true);
    window.addEventListener('resize', () => closeShotTypeMenu());
}
