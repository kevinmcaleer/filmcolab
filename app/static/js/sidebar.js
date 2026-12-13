// The panels in the storyboard sheet (#314): Characters, PDF, Lists, Notes and
// Comments are tabs in the sheet bar, beside Storyboard. One shows at a time in
// the sheet body, in place of the storyboard, and the choice is remembered in
// localStorage. The sheet's own stops size it, so there is no rail, no width
// and no maximise.

const SIDEBAR_TABS = [
    { name: 'characters', label: 'Characters' },
    { name: 'script', label: 'PDF' },
    { name: 'lists', label: 'Lists' },
    { name: 'notes', label: 'Notes' },
    { name: 'comments', label: 'Comments' },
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
    const storyboard = sheetTabButton('storyboard');
    if (storyboard) {
        storyboard.setAttribute('aria-selected', String(!open));
        storyboard.tabIndex = open ? -1 : 0;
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

// Alt+1..5 pick a panel. e.code, since Alt+digit types a symbol on a Mac keyboard.
function onSidebarKeydown(event) {
    if (event.altKey && !event.ctrlKey && !event.metaKey && /^Digit[1-9]$/.test(event.code)) {
        const tab = SIDEBAR_TABS[Number(event.code.slice(5)) - 1];
        if (!tab || document.querySelector('.modal.show')) return;
        event.preventDefault();
        openSidebarTab(tab.name);
    }
}

// Arrow keys move between the sheet's tabs, as in a tablist
function onSheetTablistKeydown(event) {
    const keys = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };
    if (!(event.key in keys) && event.key !== 'Home' && event.key !== 'End') return;
    const names = ['storyboard', ...SIDEBAR_TABS.map(t => t.name)];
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
