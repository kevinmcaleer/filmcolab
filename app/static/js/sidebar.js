// The panels in the storyboard sheet (#314). One shows at a time in the sheet
// body, in place of the shots, and the choice is remembered in localStorage.
// The sheet's own stops size it, so there is no rail, no width and no maximise.
//
// Lists and Notes always have a tab beside Shots (issue 374). The others have
// one only when the project calls for it: Characters in the film writing
// style, Comments once the project is shared or has a comment. A panel without
// a tab opens from elsewhere (Presenters from Lists, the PDF and Comments from
// the "..." menu) and shows its tab for as long as it is open.

const SIDEBAR_TABS = [
    { name: 'characters', label: 'Characters' },
    { name: 'lists', label: 'Lists' },
    { name: 'notes', label: 'Notes' },
    { name: 'script', label: 'Script as a PDF' },
    { name: 'comments', label: 'Comments' },
    { name: 'checks', label: 'Checks' },
];
const SIDEBAR_STORAGE_KEY = 'storyboard_sidebar';

// open: a panel is on show; closed, the sheet holds the storyboard
let sidebarState = { tab: 'characters', open: false };
const sidebarTabsLoaded = new Set();

function readSidebarState() {
    try {
        const saved = JSON.parse(localStorage.getItem(SIDEBAR_STORAGE_KEY) || '{}');
        const tab = SIDEBAR_TABS.some(t => t.name === saved.tab) ? saved.tab : 'characters';
        return { tab, open: saved.open === true };
    } catch (error) {
        return { tab: 'characters', open: false };
    }
}

function saveSidebarState() {
    try {
        const { tab, open } = sidebarState;
        localStorage.setItem(SIDEBAR_STORAGE_KEY, JSON.stringify({ tab, open }));
    } catch (error) {
        // Private windows can refuse storage; the panels still work
    }
}

// The sheet tab on show: a panel's name, or 'storyboard'
function currentSheetTab() {
    return sidebarState.open ? sidebarState.tab : 'storyboard';
}

function sheetTabButton(name) {
    return document.getElementById(name === 'storyboard' ? 'sheet-tab-storyboard' : `sidebar-tab-${name}`);
}

// Reflect sidebarState in the page
function applySidebarState() {
    const panel = document.getElementById('side-panel');
    if (!panel) return;
    const { tab, open } = sidebarState;

    panel.classList.toggle('collapsed', !open);
    // The stylesheet swaps the storyboard for the panels on this
    const workspace = document.getElementById('workspace');
    if (workspace) workspace.dataset.view = open ? 'panels' : 'storyboard';

    SIDEBAR_TABS.forEach(({ name }) => {
        const selected = open && name === tab;
        document.getElementById(`${name}-pane`).hidden = !selected;
        const button = sheetTabButton(name);
        button.setAttribute('aria-selected', String(selected));
        button.tabIndex = selected ? 0 : -1;
    });
    const shots = sheetTabButton('storyboard');
    if (shots) {
        shots.setAttribute('aria-selected', String(!open));
        shots.tabIndex = open ? -1 : 0;
    }
    updateSheetTabs();
}

// The page's own state, read with care: this file loads before the page's script
function sheetProject() {
    return typeof storyboard !== 'undefined' ? storyboard : null;
}

function openCommentCount() {
    return typeof comments !== 'undefined' && Array.isArray(comments) ? comments.filter(t => !t.resolved).length : 0;
}

function commentThreadCount() {
    return typeof comments !== 'undefined' && Array.isArray(comments) ? comments.length : 0;
}

// Does this panel have a tab of its own in the bar?
function sheetTabWanted(name) {
    // The PDF is only made when its tab opens, so the tab costs the page nothing
    if (name === 'lists' || name === 'notes' || name === 'script') return true;
    // Not until the style is known, so a YouTube project never flashes the tab
    if (name === 'characters') return document.body.dataset.scriptStyle === 'film';
    if (name === 'checks') return typeof findingCount === 'function' && findingCount() > 0;
    if (name === 'comments') {
        // On a wide screen they sit beside the script instead (comments_column.js)
        if (typeof commentsUseColumn === 'function' && commentsUseColumn()) return false;
        const project = sheetProject();
        const shared = Boolean(project && (project.shared || (project.role && project.role !== 'owner')));
        return shared || commentThreadCount() > 0;
    }
    return false;
}

// The panels with a tab on show, in the bar's order
function visibleSheetTabs() {
    return SIDEBAR_TABS.filter(({ name }) => sheetTabWanted(name) || (sidebarState.open && sidebarState.tab === name));
}

// Show the tabs the project calls for, number their Alt shortcuts in the
// order they show, and put the open comments' count on the Comments tab
function updateSheetTabs() {
    const visible = visibleSheetTabs().map(t => t.name);
    SIDEBAR_TABS.forEach(({ name, label }) => {
        const button = sheetTabButton(name);
        if (!button) return;
        const place = visible.indexOf(name);
        button.hidden = place < 0;
        const words = name === 'characters' ? button.querySelector('.sheet-tab-label').textContent : label;
        button.title = place < 0 ? words : `${words} (Alt+${place + 1})`;
    });
    ['sheet-comments-count', 'comments-toggle-count'].forEach((id) => {
        const count = document.getElementById(id);
        if (!count) return;
        const open = openCommentCount();
        count.hidden = open === 0;
        count.textContent = open ? String(open) : '';
        count.setAttribute('aria-label', open === 1 ? '1 open comment' : `${open} open comments`);
    });
    const checks = document.getElementById('sheet-checks-count');
    if (checks && typeof openFindingCount === 'function') {
        const open = openFindingCount();
        checks.hidden = open === 0;
        checks.textContent = open ? String(open) : '';
        checks.setAttribute('aria-label', open === 1 ? '1 check to deal with' : `${open} checks to deal with`);
    }
}

// Each tab loads its data when shown
function onSidebarTabShown(name) {
    if (name === 'characters') {
        loadCharacters();
    } else if (name === 'notes') {
        loadNotes();
        if (!sidebarTabsLoaded.has('notes')) initializeNotesSave();
    } else if (name === 'comments') {
        loadComments();
    } else if (name === 'checks') {
        loadFindings();
    } else if (name === 'lists') {
        // A list picked earlier is read again, so it matches the script now (issue 327)
        if (typeof currentListType !== 'undefined' && currentListType) loadSelectedList({ quiet: true });
    } else if (name === 'script') {
        // The PDF is made from the script as it stands now, each time the tab opens
        renderScript({ quiet: true });
    }
    sidebarTabsLoaded.add(name);
}

// Show a panel in the sheet, raising the sheet if only its bar is showing
function openSidebarTab(name) {
    if (!SIDEBAR_TABS.some(t => t.name === name)) return;
    // The comments have a column beside the script where there is room for one
    if (name === 'comments' && typeof commentsUseColumn === 'function' && commentsUseColumn()) {
        return setCommentsPanelOpen(true);
    }
    sidebarState.tab = name;
    sidebarState.open = true;
    applySidebarState();
    saveSidebarState();
    onSidebarTabShown(name);
    if (typeof raiseSheetIfFolded === 'function') raiseSheetIfFolded();
    // The tab row scrolls sideways on a phone: keep the chosen tab in sight
    sheetTabButton(name)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}

// Back to the storyboard
function closeSidebar() {
    sidebarState.open = false;
    applySidebarState();
    saveSidebarState();
    sheetTabButton('storyboard')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}

// A tab in the sheet bar: the storyboard, or one of the panels
function showSheetTab(name) {
    if (name === 'storyboard') {
        closeSidebar();
        if (typeof raiseSheetIfFolded === 'function') raiseSheetIfFolded();
    } else {
        openSidebarTab(name);
    }
}

// True when a key would type a character other than its digit into a text
// field: on a Mac, Option+3 types # (UK) or £ (US), so it is writing, not a
// shortcut
function altDigitTypes(event) {
    const field = event.target && event.target.closest && event.target.closest('textarea, input, [contenteditable="true"]');
    return Boolean(field) && event.key !== event.code.slice(5);
}

// Alt+1, Alt+2... pick a panel, counting the tabs on show. e.code, since
// Alt+digit types a symbol on a Mac keyboard; in a text field that symbol is typed.
function onSidebarKeydown(event) {
    if (event.altKey && !event.ctrlKey && !event.metaKey && /^Digit[1-9]$/.test(event.code)) {
        if (altDigitTypes(event)) return;
        const tab = visibleSheetTabs()[Number(event.code.slice(5)) - 1];
        if (!tab || document.querySelector('.modal.show')) return;
        event.preventDefault();
        openSidebarTab(tab.name);
    }
}

// Arrow keys move between the sheet's tabs, as in a tablist
function onSheetTablistKeydown(event) {
    const keys = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };
    if (!(event.key in keys) && event.key !== 'Home' && event.key !== 'End') return;
    const names = ['storyboard', ...visibleSheetTabs().map(t => t.name)];
    const current = names.indexOf(event.target.dataset.tab);
    if (current < 0) return;
    event.preventDefault();
    let next;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = names.length - 1;
    else next = (current + keys[event.key] + names.length) % names.length;
    showSheetTab(names[next]);
    sheetTabButton(names[next]).focus();
}

function initSidebar() {
    if (!document.getElementById('side-panel')) return;
    sidebarState = readSidebarState();
    applySidebarState();
    if (sidebarState.open) onSidebarTabShown(sidebarState.tab);
    document.addEventListener('keydown', onSidebarKeydown);
    document.getElementById('sheet-tabs')?.addEventListener('keydown', onSheetTablistKeydown);
}

document.addEventListener('DOMContentLoaded', initSidebar);
