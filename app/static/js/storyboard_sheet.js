// The storyboard is a pull-up sheet under the script, at every width (#233).
// Ported from the console sheet in Snakie (sheet-snap.ts and CompactSheet.tsx).
//
// Sizes are the sheet's share of the script + sheet column, in percent.
//   top   the sheet nearly fills the column; the script keeps a strip so you
//         can still see where you are.
//   mid   roughly half and half.
//   min   the sheet's own bar and, under it, the filmstrip: one row of the
//         shots' pictures (issue 372). A phone has no room for the row.

const SHEET_BAR_PX = 54;
// With a mouse on a wide window the bar is slimmer (issue 374); the stylesheet
// sets the same height under the same media query
const SHEET_SLIM_BAR_PX = 36;
const SHEET_SLIM_MEDIA = '(min-width: 768px) and (pointer: fine)';
const SHEET_MID = 45;
const SHEET_TOP = 78;
// Movement (px) below which a press on the bar is a tap, not a drag
const SHEET_DRAG_SLOP = 6;
// How close (px) a released sheet must be to a stop to be drawn onto it
const SHEET_PULL_PX = 40;
// How much storyboard (px) may show above the bar and still count as folded
const SHEET_FOLDED_SLACK_PX = 48;
const SHEET_SETTLE_MS = 220;
const SHEET_PREFS_KEY = 'filmcolab.sheet';
// The filmstrip's row under the bar while the sheet is folded
const SHEET_FILMSTRIP_PX = 100;
// Narrow windows fold the sheet for typing
const SHEET_NARROW_MEDIA = '(max-width: 992px)';
// Phones fold the sheet to its bar alone
// A phone, upright or on its side: too narrow or too short for the filmstrip
const SHEET_PHONE_MEDIA = '(max-width: 767.98px), (max-height: 499.98px)';

// The three stops for a column `columnPx` tall. `min` is a pixel height, so its
// percentage depends on the column: about 7% on a phone upright, 16% on its side.
function sheetSnaps(columnPx, barPx = SHEET_BAR_PX) {
    const min = columnPx > 0 ? Math.min(SHEET_MID - 10, (barPx / columnPx) * 100) : 10;
    return [min, SHEET_MID, SHEET_TOP];
}

// The sheet's size for a finger at `clientY`, given where on the bar it took
// hold (`grabOffsetPx` below the sheet's top edge). Clamped to min...top.
function sheetSizeAt(clientY, grabOffsetPx, column, snaps) {
    if (column.height <= 0) return snaps[1];
    const sheetTop = clientY - grabOffsetPx;
    const pct = ((column.top + column.height - sheetTop) / column.height) * 100;
    return Math.max(snaps[0], Math.min(snaps[2], pct));
}

function nearestSheetSnap(size, snaps) {
    return snaps.reduce((best, s) => (Math.abs(s - size) < Math.abs(best - size) ? s : best));
}

// Where a released drag rests: wherever the sheet was let go between min and
// top, except that near a stop it is drawn onto it. The stops are magnets,
// not the only places to stop.
function sheetRestAt(size, snaps, columnPx) {
    const clamped = Math.max(snaps[0], Math.min(snaps[2], size));
    const pull = columnPx > 0 ? (SHEET_PULL_PX / columnPx) * 100 : 5;
    const nearest = nearestSheetSnap(clamped, snaps);
    return Math.abs(nearest - clamped) <= pull ? nearest : clamped;
}

// Tapping the grip steps the sheet up to the next stop above where it is
// (from anywhere a drag left it), and from the top back to min.
function nextSheetSnap(size, snaps) {
    return snaps.find(s => s > size + 2) ?? snaps[0];
}

// The stop below where the sheet is, for the Down arrow on the grip
function previousSheetSnap(size, snaps) {
    return [...snaps].reverse().find(s => s < size - 2) ?? snaps[0];
}

// Is the sheet folded, showing little more than its bar?
function isSheetFolded(size, snaps, columnPx) {
    if (columnPx <= 0) return size <= snaps[0] + 2;
    return ((size - snaps[0]) / 100) * columnPx <= SHEET_FOLDED_SLACK_PX;
}

// ============================================
// The sheet on the page
// ============================================

let sheetSize = SHEET_MID;
let sheetDrag = null;
let sheetDraggedAt = 0;
let sheetSettleTimer = null;

function isNarrowSheet() {
    return typeof window.matchMedia === 'function' && window.matchMedia(SHEET_NARROW_MEDIA).matches;
}

function sheetColumn() {
    const rect = document.querySelector('.split-pane-container')?.getBoundingClientRect();
    return rect ? { top: rect.top, height: rect.height } : { top: 0, height: 0 };
}

// How tall the folded sheet is: its bar, and the filmstrip where there is room
function sheetBarPx() {
    const slim = typeof window.matchMedia === 'function' && window.matchMedia(SHEET_SLIM_MEDIA).matches;
    return slim ? SHEET_SLIM_BAR_PX : SHEET_BAR_PX;
}

function sheetFoldedPx() {
    const phone = typeof window.matchMedia === 'function' && window.matchMedia(SHEET_PHONE_MEDIA).matches;
    return phone ? sheetBarPx() : sheetBarPx() + SHEET_FILMSTRIP_PX;
}

function currentSheetSnaps() {
    return sheetSnaps(sheetColumn().height, sheetFoldedPx());
}

function saveSheetPrefs() {
    try {
        localStorage.setItem(SHEET_PREFS_KEY, JSON.stringify({ size: Math.round(sheetSize) }));
    } catch (error) {
        // Private windows can refuse storage; the sheet still works
    }
}

function restoreSheetPrefs() {
    try {
        const prefs = JSON.parse(localStorage.getItem(SHEET_PREFS_KEY) || '{}');
        if (typeof prefs.size === 'number') sheetSize = prefs.size;
    } catch (error) {
        // Unreadable: keep the defaults
    }
}

// Size the sheet. `settle` eases it into place and remembers it; a drag in
// progress passes false so the sheet stays under the finger.
function setSheetSize(size, settle = true, remember = true) {
    const workspace = document.getElementById('workspace');
    if (!workspace) return;
    const snaps = currentSheetSnaps();
    sheetSize = Math.max(snaps[0], Math.min(snaps[2], size));
    workspace.style.setProperty('--sheet-size', sheetSize.toFixed(2));
    const folded = isSheetFolded(sheetSize, snaps, sheetColumn().height);
    workspace.dataset.sheet = folded ? 'min' : 'open';
    const grip = document.getElementById('sheet-grip');
    if (grip) {
        grip.setAttribute('aria-valuenow', String(Math.round(sheetSize)));
        grip.setAttribute('aria-valuetext', folded ? 'Minimised' : sheetSize >= SHEET_TOP - 2 ? 'Full' : sheetSize === SHEET_MID ? 'Half' : `${Math.round(sheetSize)}%`);
    }
    if (!settle) return;
    // Folded, the sheet shows the filmstrip, which is the storyboard: a panel
    // left open would leave its tab lit over the shots
    if (folded && !sheetIsFull() && sheetFoldedPx() > sheetBarPx()
        && workspace.dataset.view === 'panels' && typeof closeSidebar === 'function') {
        closeSidebar();
    }
    workspace.dataset.sheetSettling = 'true';
    clearTimeout(sheetSettleTimer);
    sheetSettleTimer = setTimeout(() => {
        delete workspace.dataset.sheetSettling;
        // The script's current-line band is measured from the editor's new height
        if (typeof updateEditorCueLine === 'function') updateEditorCueLine();
    }, SHEET_SETTLE_MS);
    if (remember) saveSheetPrefs();
}

// The Storyboard view (issue 370) gives the sheet the whole column
function sheetIsFull() {
    return document.getElementById('workspace')?.dataset.projectView === 'storyboard';
}

function stepSheet() {
    if (sheetIsFull()) return;
    setSheetSize(nextSheetSnap(sheetSize, currentSheetSnaps()));
}

// A tab pick or Add scene should not land behind a folded sheet
function raiseSheetIfFolded() {
    if (isSheetFolded(sheetSize, currentSheetSnaps(), sheetColumn().height)) setSheetSize(SHEET_MID);
}

// On a phone or tablet typing needs the room: the on-screen keyboard takes
// about as much as the sheet. Not remembered, so the next visit opens at the
// size last chosen.
function foldSheet() {
    if (!isNarrowSheet()) return;
    setSheetSize(currentSheetSnaps()[0], true, false);
}

// Dragging the bar. The press may land on a tab: it only becomes a drag once
// the pointer has moved, and then the click that follows is swallowed, so a
// tab is never switched by the end of a drag. The moves are followed on the
// document, because a mouse leaves the bar as soon as it moves quickly.
function onSheetPointerDown(event) {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    // In the Storyboard view the sheet already has the whole column
    if (sheetIsFull()) return;
    const bar = event.currentTarget;
    sheetDrag = {
        id: event.pointerId,
        y0: event.clientY,
        // Hold the sheet where it was taken
        grab: event.clientY - bar.getBoundingClientRect().top,
        column: sheetColumn(),
        moved: false,
        size: sheetSize,
    };
    document.addEventListener('pointermove', onSheetPointerMove);
    document.addEventListener('pointerup', onSheetPointerUp);
    document.addEventListener('pointercancel', onSheetPointerUp);
}

function onSheetPointerMove(event) {
    const drag = sheetDrag;
    if (!drag || drag.id !== event.pointerId) return;
    if (!drag.moved) {
        if (Math.abs(event.clientY - drag.y0) < SHEET_DRAG_SLOP) return;
        drag.moved = true;
        document.getElementById('workspace').dataset.sheetDragging = 'true';
    }
    drag.size = sheetSizeAt(event.clientY, drag.grab, drag.column, sheetSnaps(drag.column.height, sheetFoldedPx()));
    setSheetSize(drag.size, false);
}

function onSheetPointerUp(event) {
    const drag = sheetDrag;
    if (!drag || drag.id !== event.pointerId) return;
    sheetDrag = null;
    document.removeEventListener('pointermove', onSheetPointerMove);
    document.removeEventListener('pointerup', onSheetPointerUp);
    document.removeEventListener('pointercancel', onSheetPointerUp);
    if (!drag.moved) return;
    delete document.getElementById('workspace').dataset.sheetDragging;
    sheetDraggedAt = Date.now();
    setSheetSize(sheetRestAt(drag.size, sheetSnaps(drag.column.height, sheetFoldedPx()), drag.column.height));
}

function onSheetClickCapture(event) {
    if (Date.now() - sheetDraggedAt < 400) {
        event.preventDefault();
        event.stopPropagation();
    }
}

function onSheetGripKeydown(event) {
    const snaps = currentSheetSnaps();
    if (event.key === 'ArrowUp') setSheetSize(snaps.find(s => s > sheetSize + 2) ?? snaps[2]);
    else if (event.key === 'ArrowDown') setSheetSize(previousSheetSnap(sheetSize, snaps));
    else if (event.key === 'Home') setSheetSize(snaps[0]);
    else if (event.key === 'End') setSheetSize(snaps[2]);
    else return;
    event.preventDefault();
}

function initStoryboardSheet() {
    const bar = document.getElementById('sheet-bar');
    if (!bar) return;
    restoreSheetPrefs();
    bar.addEventListener('pointerdown', onSheetPointerDown);
    bar.addEventListener('click', onSheetClickCapture, true);
    document.getElementById('sheet-grip')?.addEventListener('keydown', onSheetGripKeydown);
    document.getElementById('markdown-editor')?.addEventListener('focus', foldSheet);
    // min is a pixel height, so its percentage changes when the phone turns
    window.addEventListener('resize', () => setSheetSize(sheetSize, false));
    setSheetSize(sheetSize, false);
}
