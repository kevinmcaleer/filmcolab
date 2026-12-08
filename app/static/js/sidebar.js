// Editor sidebar: one right-hand panel with a vertical tab strip (Characters,
// Script, Lists, Notes, Comments). One tab shows at a time; the panel can be
// collapsed, resized and maximised, and remembers its state in localStorage.

const SIDEBAR_TABS = [
    { name: 'characters', label: 'Characters' },
    { name: 'script', label: 'Script' },
    { name: 'lists', label: 'Lists' },
    { name: 'notes', label: 'Notes' },
    { name: 'comments', label: 'Comments' },
];
const SIDEBAR_STORAGE_KEY = 'storyboard_sidebar';
const SIDEBAR_DEFAULT_WIDTH = 360;
const SIDEBAR_MIN_WIDTH = 260;
// The storyboard grid keeps at least this much room beside the sidebar
const STORYBOARD_MIN_WIDTH = 320;

let sidebarState = { tab: 'characters', open: false, width: SIDEBAR_DEFAULT_WIDTH, maximised: false };
const sidebarTabsLoaded = new Set();

function readSidebarState() {
    try {
        const saved = JSON.parse(localStorage.getItem(SIDEBAR_STORAGE_KEY) || '{}');
        const tab = SIDEBAR_TABS.some(t => t.name === saved.tab) ? saved.tab : 'characters';
        const width = Number.isFinite(saved.width) ? saved.width : SIDEBAR_DEFAULT_WIDTH;
        return { tab, open: saved.open === true, width, maximised: false };
    } catch (error) {
        return { tab: 'characters', open: false, width: SIDEBAR_DEFAULT_WIDTH, maximised: false };
    }
}

function saveSidebarState() {
    try {
        const { tab, open, width } = sidebarState;
        localStorage.setItem(SIDEBAR_STORAGE_KEY, JSON.stringify({ tab, open, width }));
    } catch (error) {
        // Private windows can refuse storage; the sidebar still works
    }
}

function sidebarTabLabel(name) {
    return (SIDEBAR_TABS.find(t => t.name === name) || SIDEBAR_TABS[0]).label;
}

// The widest the sidebar may be while leaving the storyboard usable
function maxSidebarWidth() {
    const container = document.querySelector('.split-pane-container');
    const editor = document.querySelector('.editor-pane');
    if (!container || !container.clientWidth) return Infinity;
    const editorWidth = editor && !editor.classList.contains('hidden') ? editor.getBoundingClientRect().width : 0;
    return Math.max(SIDEBAR_MIN_WIDTH, container.clientWidth - editorWidth - STORYBOARD_MIN_WIDTH);
}

function clampSidebarWidth(width) {
    return Math.round(Math.min(maxSidebarWidth(), Math.max(SIDEBAR_MIN_WIDTH, width)));
}

// Reflect sidebarState in the page
function applySidebarState() {
    const panel = document.getElementById('side-panel');
    if (!panel) return;
    const { tab, open, maximised } = sidebarState;

    panel.classList.toggle('collapsed', !open);
    panel.classList.toggle('maximised', open && maximised);
    panel.style.setProperty('--sidebar-width', `${clampSidebarWidth(sidebarState.width)}px`);
    document.getElementById('sidebar-divider')?.classList.toggle('hidden', !open || maximised);

    SIDEBAR_TABS.forEach(({ name }) => {
        const selected = name === tab;
        document.getElementById(`${name}-pane`).hidden = !(open && selected);
        const button = document.getElementById(`sidebar-tab-${name}`);
        button.setAttribute('aria-selected', String(selected));
        button.tabIndex = selected ? 0 : -1;
    });

    const toggle = document.getElementById('sidebar-toggle-btn');
    if (toggle) {
        toggle.classList.toggle('active', open);
        toggle.setAttribute('aria-expanded', String(open));
    }
    const label = document.getElementById('sidebar-toggle-label');
    if (label) label.textContent = sidebarTabLabel(tab);

    const maximise = document.getElementById('sidebar-maximise-btn');
    if (maximise) {
        maximise.setAttribute('aria-pressed', String(open && maximised));
        maximise.title = maximised ? 'Restore panel' : 'Maximise panel';
        maximise.querySelector('i').className = maximised ? 'bi bi-fullscreen-exit' : 'bi bi-arrows-fullscreen';
        const maximiseLabel = maximise.querySelector('.sidebar-tab-label');
        if (maximiseLabel) maximiseLabel.textContent = maximised ? 'Restore' : 'Maximise';
        maximise.disabled = !open;
    }
}

// Each tab loads its data when shown, as the separate panes did
function onSidebarTabShown(name) {
    if (name === 'characters') {
        loadCharacters();
    } else if (name === 'notes') {
        loadNotes();
        if (!sidebarTabsLoaded.has('notes')) initializeNotesSave();
    } else if (name === 'comments') {
        loadComments();
    }
    sidebarTabsLoaded.add(name);
}

// Show a tab. With toggle, clicking the tab already showing collapses the sidebar.
function openSidebarTab(name, { toggle = false } = {}) {
    if (!SIDEBAR_TABS.some(t => t.name === name)) return;
    if (toggle && sidebarState.open && sidebarState.tab === name) {
        closeSidebar();
        return;
    }
    sidebarState.tab = name;
    sidebarState.open = true;
    applySidebarState();
    saveSidebarState();
    onSidebarTabShown(name);
    // A narrow window shows one view at a time: bring the panel forward
    if (typeof showWorkspaceView === 'function') showWorkspaceView('panels', { fromSidebar: true });
}

function closeSidebar() {
    sidebarState.open = false;
    sidebarState.maximised = false;
    applySidebarState();
    saveSidebarState();
    if (typeof showWorkspaceView === 'function' && currentWorkspaceView() === 'panels') {
        showWorkspaceView('storyboard', { fromSidebar: true });
    }
}

// The header button: open the last tab, or collapse
function toggleSidebar() {
    if (sidebarState.open) {
        closeSidebar();
    } else {
        openSidebarTab(sidebarState.tab);
    }
}

function toggleSidebarMaximise() {
    if (!sidebarState.open) return;
    sidebarState.maximised = !sidebarState.maximised;
    applySidebarState();
}

function setSidebarWidth(width) {
    sidebarState.width = clampSidebarWidth(width);
    applySidebarState();
    saveSidebarState();
}

// Alt+1..5 pick a tab; Esc leaves a maximised panel. e.code, since Alt+digit
// types a symbol on a Mac keyboard.
function onSidebarKeydown(event) {
    if (event.altKey && !event.ctrlKey && !event.metaKey && /^Digit[1-9]$/.test(event.code)) {
        const tab = SIDEBAR_TABS[Number(event.code.slice(5)) - 1];
        if (!tab || document.querySelector('.modal.show')) return;
        event.preventDefault();
        openSidebarTab(tab.name);
        return;
    }
    if (event.key === 'Escape' && sidebarState.maximised && !document.querySelector('.modal.show')) {
        toggleSidebarMaximise();
    }
}

// Arrow keys move between tabs in the strip, as in a tablist
function onSidebarTablistKeydown(event) {
    const keys = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };
    if (!(event.key in keys) && event.key !== 'Home' && event.key !== 'End') return;
    const names = SIDEBAR_TABS.map(t => t.name);
    const current = names.indexOf(event.target.dataset.tab);
    if (current < 0) return;
    event.preventDefault();
    let next;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = names.length - 1;
    else next = (current + keys[event.key] + names.length) % names.length;
    openSidebarTab(names[next]);
    document.getElementById(`sidebar-tab-${names[next]}`).focus();
}

function initSidebarResize() {
    const divider = document.getElementById('sidebar-divider');
    const panel = document.getElementById('side-panel');
    if (!divider || !panel) return;

    let dragging = false;
    divider.addEventListener('mousedown', (event) => {
        event.preventDefault();
        dragging = true;
        divider.classList.add('dragging');
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';
    });
    document.addEventListener('mousemove', (event) => {
        if (!dragging) return;
        // The content's right edge is fixed against the tab strip
        const contentRight = panel.querySelector('.side-panel-content').getBoundingClientRect().right;
        sidebarState.width = clampSidebarWidth(contentRight - event.clientX);
        applySidebarState();
    });
    document.addEventListener('mouseup', () => {
        if (!dragging) return;
        dragging = false;
        divider.classList.remove('dragging');
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        saveSidebarState();
    });
}

function initSidebar() {
    if (!document.getElementById('side-panel')) return;
    sidebarState = readSidebarState();
    applySidebarState();
    if (sidebarState.open) onSidebarTabShown(sidebarState.tab);
    document.addEventListener('keydown', onSidebarKeydown);
    document.querySelector('.sidebar-tablist')?.addEventListener('keydown', onSidebarTablistKeydown);
    initSidebarResize();
    window.addEventListener('resize', applySidebarState);
}

document.addEventListener('DOMContentLoaded', initSidebar);
