const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadStoryboardPage } = require('./storyboard_page');

const read = (file) => fs.readFileSync(path.join(__dirname, '../../app', file), 'utf8');
const css = read('static/css/storyboard.css').replace(/\/\*[\s\S]*?\*\//g, '');
const sheetCss = css.slice(css.indexOf('.workspace {\n    --sheet-bar-height'));
const narrowCss = sheetCss.slice(sheetCss.indexOf('@media (max-width: 992px)'));

const COLUMN = { top: 46, height: 798 };

// A phone unless `phone` is false: the narrow media query matches. The column has a real height
async function loadSheet({ phone = true, prefs } = {}) {
    const { window } = await loadStoryboardPage();
    window.matchMedia = (query) => ({ matches: phone && query === '(max-width: 992px)' });
    const column = window.document.querySelector('.split-pane-container');
    column.getBoundingClientRect = () => ({ top: COLUMN.top, height: COLUMN.height });
    const bar = window.document.getElementById('sheet-bar');
    bar.getBoundingClientRect = () => ({ top: COLUMN.top + COLUMN.height * (1 - window.eval('sheetSize') / 100) });
    window.loadCharacters = () => {};
    window.loadNotes = () => {};
    window.loadComments = () => {};
    if (prefs) window.localStorage.setItem('filmcolab.sheet', JSON.stringify(prefs));
    window.initSidebar();
    window.initStoryboardSheet();
    return { window, doc: window.document, bar };
}

const size = (window) => Number(window.document.getElementById('workspace').style.getPropertyValue('--sheet-size'));

function pointer(window, target, type, clientY, extra = {}) {
    const event = new window.Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, { pointerId: 1, pointerType: 'touch', button: 0, clientY, ...extra });
    target.dispatchEvent(event);
}

function drag(window, bar, fromY, toY) {
    pointer(window, bar, 'pointerdown', fromY);
    for (let step = 1; step <= 5; step++) pointer(window, bar, 'pointermove', fromY + ((toY - fromY) * step) / 5);
    pointer(window, bar, 'pointerup', toY);
}

describe('the sheet stops', () => {
    test('minimised is the bar, then half, then nearly full', async () => {
        const { window } = await loadSheet();
        const [min, mid, top] = window.sheetSnaps(798);
        assert.ok(Math.abs(min - (54 / 798) * 100) < 0.001);
        assert.equal(mid, 45);
        assert.equal(top, 78);
    });

    test('on a short column the bar never reaches the half stop', async () => {
        const { window } = await loadSheet();
        assert.equal(window.sheetSnaps(120)[0], 35);
        assert.equal(window.sheetSnaps(0)[0], 10);
    });

    test('the size follows the finger and is held between the first and last stop', async () => {
        const { window } = await loadSheet();
        const snaps = window.sheetSnaps(800);
        const column = { top: 0, height: 800 };
        assert.equal(window.sheetSizeAt(400, 0, column, snaps), 50);
        assert.equal(window.sheetSizeAt(420, 20, column, snaps), 50);
        assert.equal(window.sheetSizeAt(0, 0, column, snaps), 78);
        assert.equal(window.sheetSizeAt(800, 0, column, snaps), snaps[0]);
    });

    test('a released sheet stays where it was left, unless a stop is within 40px', async () => {
        const { window } = await loadSheet();
        const snaps = window.sheetSnaps(800);
        assert.equal(window.sheetRestAt(60, snaps, 800), 60);
        assert.equal(window.sheetRestAt(48, snaps, 800), 45);
        assert.equal(window.sheetRestAt(75, snaps, 800), 78);
        assert.equal(window.sheetRestAt(9, snaps, 800), snaps[0]);
    });

    test('tapping the grip steps up, and from the top back to minimised', async () => {
        const { window } = await loadSheet();
        const snaps = window.sheetSnaps(800);
        assert.equal(window.nextSheetSnap(snaps[0], snaps), 45);
        assert.equal(window.nextSheetSnap(45, snaps), 78);
        assert.equal(window.nextSheetSnap(60, snaps), 78);
        assert.equal(window.nextSheetSnap(78, snaps), snaps[0]);
    });

    test('folded means little more than the bar is showing', async () => {
        const { window } = await loadSheet();
        const snaps = window.sheetSnaps(800);
        assert.equal(window.isSheetFolded(snaps[0], snaps, 800), true);
        assert.equal(window.isSheetFolded(snaps[0] + 5, snaps, 800), true);
        assert.equal(window.isSheetFolded(45, snaps, 800), false);
    });
});

describe('the sheet on a phone', () => {
    test('opens at half, with the storyboard tab chosen', async () => {
        const { window, doc } = await loadSheet();
        assert.equal(size(window), 45);
        assert.equal(doc.getElementById('workspace').dataset.sheet, 'open');
        assert.equal(doc.querySelector('.sheet-tab[data-tab="storyboard"]').getAttribute('aria-selected'), 'true');
    });

    test('the grip steps through the stops and the size is remembered', async () => {
        const { window, doc } = await loadSheet();
        const grip = doc.getElementById('sheet-grip');
        grip.click();
        assert.equal(size(window), 78);
        assert.equal(grip.getAttribute('aria-valuetext'), 'Full');
        grip.click();
        assert.equal(doc.getElementById('workspace').dataset.sheet, 'min');
        assert.equal(grip.getAttribute('aria-valuetext'), 'Minimised');
        grip.click();
        assert.equal(size(window), 45);
        assert.equal(JSON.parse(window.localStorage.getItem('filmcolab.sheet')).size, 45);
    });

    test('the remembered size comes back', async () => {
        const { window } = await loadSheet({ prefs: { size: 78 } });
        assert.equal(size(window), 78);
    });

    test('dragging the bar moves the sheet and it rests on a nearby stop', async () => {
        const { window, bar } = await loadSheet();
        const barTop = COLUMN.top + COLUMN.height * 0.55;
        // Up to 30px short of the top stop: drawn onto it
        drag(window, bar, barTop + 20, COLUMN.top + COLUMN.height * 0.22 + 30 + 20);
        assert.equal(size(window), 78);
    });

    test('a drag that ends between stops stays there', async () => {
        const { window, bar } = await loadSheet();
        const barTop = COLUMN.top + COLUMN.height * 0.55;
        drag(window, bar, barTop + 20, COLUMN.top + COLUMN.height * 0.4 + 20);
        assert.ok(Math.abs(size(window) - 60) < 0.5, String(size(window)));
    });

    test('a press that barely moves is a tap, not a drag', async () => {
        const { window, bar } = await loadSheet();
        pointer(window, bar, 'pointerdown', 500);
        pointer(window, bar, 'pointermove', 503);
        pointer(window, bar, 'pointerup', 503);
        assert.equal(size(window), 45);
    });

    test('a drag that ends on a tab does not switch tabs', async () => {
        const { window, doc, bar } = await loadSheet();
        const barTop = COLUMN.top + COLUMN.height * 0.55;
        drag(window, bar, barTop + 20, barTop - 100);
        doc.querySelector('.sheet-tab[data-tab="lists"]').click();
        assert.equal(doc.getElementById('workspace').dataset.view, 'storyboard');
    });

    test('picking a panel tab shows it in the sheet and raises a folded sheet', async () => {
        const { window, doc } = await loadSheet();
        window.setSheetSize(window.sheetSnaps(COLUMN.height)[0]);
        doc.querySelector('.sheet-tab[data-tab="lists"]').click();
        assert.equal(doc.getElementById('workspace').dataset.view, 'panels');
        assert.equal(doc.getElementById('lists-pane').hidden, false);
        assert.equal(doc.querySelector('.sheet-tab[data-tab="lists"]').getAttribute('aria-selected'), 'true');
        assert.equal(doc.querySelector('.sheet-tab[data-tab="storyboard"]').getAttribute('aria-selected'), 'false');
        assert.equal(size(window), 45);
    });

    test('picking Storyboard raises a folded sheet too', async () => {
        const { window, doc } = await loadSheet();
        doc.querySelector('.sheet-tab[data-tab="lists"]').click();
        window.setSheetSize(window.sheetSnaps(COLUMN.height)[0]);
        doc.querySelector('.sheet-tab[data-tab="storyboard"]').click();
        assert.equal(doc.getElementById('workspace').dataset.view, 'storyboard');
        assert.equal(size(window), 45);
    });

    test('tapping the script folds the sheet for the keyboard without forgetting its size', async () => {
        const { window, doc } = await loadSheet();
        doc.getElementById('sheet-grip').click();
        doc.getElementById('markdown-editor').dispatchEvent(new window.Event('focus'));
        assert.equal(doc.getElementById('workspace').dataset.sheet, 'min');
        assert.equal(JSON.parse(window.localStorage.getItem('filmcolab.sheet')).size, 78);
    });

    test('the arrow keys on the grip step it and stop at the ends', async () => {
        const { window, doc } = await loadSheet();
        const grip = doc.getElementById('sheet-grip');
        const key = (name) => grip.dispatchEvent(new window.KeyboardEvent('keydown', { key: name, bubbles: true }));
        key('ArrowUp');
        key('ArrowUp');
        assert.equal(size(window), 78);
        key('ArrowDown');
        assert.equal(size(window), 45);
        key('Home');
        assert.equal(doc.getElementById('workspace').dataset.sheet, 'min');
        key('ArrowDown');
        assert.equal(doc.getElementById('workspace').dataset.sheet, 'min');
    });
});

describe('the slimmer bar where a mouse points (issue 374)', () => {
    test('the bar is 36px on a wide window with a mouse, and 54px for a finger', async () => {
        const { window } = await loadSheet({ phone: false });
        assert.equal(window.sheetBarPx(), 54);
        assert.equal(window.sheetFoldedPx(), 154);
        window.matchMedia = (query) => ({ matches: query === '(min-width: 768px) and (pointer: fine)' });
        assert.equal(window.sheetBarPx(), 36);
        // Folded, the filmstrip sits under it
        assert.equal(window.sheetFoldedPx(), 136);
    });

    test('the stylesheet sets the same height under the same query', () => {
        const slim = sheetCss.slice(sheetCss.indexOf('@media (min-width: 768px) and (pointer: fine)'));
        assert.match(slim, /\.workspace\s*\{\s*--sheet-bar-height:\s*36px/);
        assert.match(slim, /\.sheet-tab\s*\{\s*min-height:\s*28px/);
    });
});

describe('the sheet on a wide window', () => {
    test('opens at half and steps with the grip, as on a phone', async () => {
        const { window, doc } = await loadSheet({ phone: false });
        assert.equal(size(window), 45);
        doc.getElementById('sheet-grip').click();
        assert.equal(size(window), 78);
    });

    test('a mouse drag is followed on the document once it leaves the bar', async () => {
        const { window, doc, bar } = await loadSheet({ phone: false });
        const barTop = COLUMN.top + COLUMN.height * 0.55;
        pointer(window, bar, 'pointerdown', barTop + 20, { pointerType: 'mouse' });
        pointer(window, doc.body, 'pointermove', COLUMN.top + 200, { pointerType: 'mouse' });
        assert.equal(doc.getElementById('workspace').dataset.sheetDragging, 'true');
        pointer(window, doc.body, 'pointerup', COLUMN.top + COLUMN.height * 0.22 + 20, { pointerType: 'mouse' });
        assert.equal(size(window), 78);
        assert.equal(doc.getElementById('workspace').dataset.sheetDragging, undefined);
    });

    test('the right mouse button does not drag', async () => {
        const { window, doc, bar } = await loadSheet({ phone: false });
        pointer(window, bar, 'pointerdown', 500, { pointerType: 'mouse', button: 2 });
        pointer(window, doc.body, 'pointermove', 200, { pointerType: 'mouse' });
        assert.equal(size(window), 45);
    });

    test('typing in the script does not fold the sheet', async () => {
        const { window, doc } = await loadSheet({ phone: false });
        doc.getElementById('markdown-editor').dispatchEvent(new window.Event('focus'));
        assert.equal(size(window), 45);
        assert.equal(window.localStorage.getItem('filmcolab.sheet'), null);
    });

    test('a panel takes the storyboard\'s place in the sheet, as on a phone', async () => {
        const { window, doc } = await loadSheet({ phone: false });
        window.openSidebarTab('notes');
        assert.equal(doc.getElementById('workspace').dataset.view, 'panels');
        assert.equal(doc.getElementById('side-panel').classList.contains('collapsed'), false);
        const wide = sheetCss.slice(0, sheetCss.indexOf('@media (max-width: 992px)'));
        assert.match(wide, /\.workspace \.side-panel\s*\{[^}]*grid-area:\s*3 \/ 1/);
        assert.match(wide, /\.workspace\[data-view="panels"\] \.cards-pane\s*\{\s*display:\s*none/);
    });

    test('the bar carries the tabs and a labelled Add scene', async () => {
        const { doc } = await loadSheet({ phone: false });
        assert.equal(doc.querySelector('.sheet-bar .sheet-title'), null);
        assert.equal(doc.querySelectorAll('.sheet-bar .sheet-tab').length, 7);
        assert.equal(doc.querySelector('.sheet-add-scene').textContent.trim(), 'Add scene');
    });
});

describe('sheet styles', () => {
    test('the sheet is laid out at every width, not inside a media query', () => {
        const base = sheetCss.slice(0, sheetCss.indexOf('@media'));
        assert.match(base, /\.split-pane-container\s*\{[^}]*display:\s*grid/);
        assert.match(base, /\.sheet-bar\s*\{[^}]*grid-area:\s*2 \/ 1/);
        assert.doesNotMatch(css, /\.sheet-bar\s*\{\s*display:\s*none/);
    });

    test('the bar takes the drag gesture from the browser', () => {
        assert.match(sheetCss, /\.sheet-bar\s*\{[^}]*touch-action:\s*none/);
    });

    test('the script stays on show and the sheet takes its share of the column', () => {
        assert.match(sheetCss, /\.workspace \.editor-pane\.hidden\s*\{[^}]*display:\s*flex/);
        assert.match(sheetCss, /max\(0px, calc\(var\(--sheet-size, 45\) \* 1% - var\(--sheet-bar-height\)\)\)/);
    });

    test('the side-by-side divider is gone', () => {
        assert.match(sheetCss, /\.pane-divider\s*\{\s*display:\s*none/);
    });

    test('one column: no rail, divider or maximised panel beside the sheet', () => {
        assert.match(sheetCss, /grid-template-columns:\s*minmax\(0, 1fr\);/);
        assert.doesNotMatch(css, /\.side-panel\.maximised|\.sidebar-divider|\.sidebar-tabs/);
    });

    test('the tabs show at every width, scroll sideways and leave up and down to the sheet', () => {
        const wide = sheetCss.slice(0, sheetCss.indexOf('@media (max-width: 992px)'));
        assert.match(wide, /\.sheet-tabs\s*\{[^}]*display:\s*flex/);
        assert.match(wide, /\.sheet-tabs\s*\{[^}]*overflow-x:\s*auto/);
        assert.match(wide, /\.sheet-tabs\s*\{[^}]*touch-action:\s*pan-x/);
        assert.match(wide, /\.workspace\[data-view="panels"\] \.sheet-add-scene\s*\{\s*display:\s*none/);
    });

    test('settling is eased, and not for people who ask for less motion', () => {
        assert.match(sheetCss, /\[data-sheet-settling\] \.split-pane-container\s*\{[^}]*transition:\s*grid-template-rows/);
        assert.match(sheetCss, /prefers-reduced-motion: reduce\)\s*\{[^}]*\{[^}]*transition:\s*none/);
    });
});

// Issue 380: the calmer page on a phone and a tablet
describe('a phone on its side (issue 380)', () => {
    test('a short screen folds to the bar alone, like a narrow one', async () => {
        const { window } = await loadSheet({ phone: false });
        assert.equal(window.sheetFoldedPx(), 154);
        const queries = [];
        window.matchMedia = (query) => { queries.push(query); return { matches: query.includes('max-height') }; };
        assert.equal(window.sheetFoldedPx(), window.sheetBarPx());
        assert.ok(queries.includes('(max-width: 767.98px), (max-height: 499.98px)'));
    });

    test('the filmstrip shows only where the screen is wide and tall enough', () => {
        const css = fs.readFileSync(path.join(__dirname, '../../app/static/css/storyboard.css'), 'utf8');
        assert.match(css, /@media \(min-width: 768px\) and \(min-height: 500px\) \{\s*\.workspace\[data-sheet="min"\]:not\(\[data-project-view="storyboard"\]\) \.filmstrip/);
    });

    test('a finger gets full size menu buttons and a bigger target on the section square', () => {
        const css = fs.readFileSync(path.join(__dirname, '../../app/static/css/storyboard.css'), 'utf8');
        const coarse = css.slice(css.indexOf('/* A finger needs more to hit'));
        assert.match(coarse, /@media \(pointer: coarse\) \{\s*\.shot-card-menu-button,\s*\.scene-marker-menu-button \{\s*min-height: var\(--fc-control\);\s*width: var\(--fc-control\)/);
        assert.match(coarse, /\.scene-marker-line::before \{[^}]*inset: -11px/);
    });
});
