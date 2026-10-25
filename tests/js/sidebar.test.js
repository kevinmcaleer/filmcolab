const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadStoryboardPage } = require('./storyboard_page');

// The page's DOMContentLoaded hooks do not run under jsdom: start the sidebar here,
// with the tab loaders recorded instead of calling the API
async function loadSidebar(saved) {
    const { window, api } = await loadStoryboardPage();
    if (saved !== undefined) window.localStorage.setItem('storyboard_sidebar', JSON.stringify(saved));
    const loaded = [];
    window.loadCharacters = () => loaded.push('characters');
    window.loadNotes = () => loaded.push('notes');
    window.initializeNotesSave = () => loaded.push('notes-save');
    window.loadComments = () => loaded.push('comments');
    window.initSidebar();
    return { window, doc: window.document, api, loaded };
}

function visibleTabs(doc) {
    return Array.from(doc.querySelectorAll('.sidebar-tab-panel'))
        .filter(panel => !panel.hidden)
        .map(panel => panel.id);
}

function saved(window) {
    return JSON.parse(window.localStorage.getItem('storyboard_sidebar'));
}

describe('sidebar tabs', () => {
    test('the old per-pane toggles are gone from the page and the header', async () => {
        const { window, doc } = await loadSidebar();
        for (const name of ['toggleCharactersPane', 'toggleScriptPane', 'toggleScriptExpand', 'toggleListsPane', 'toggleNotesPane', 'toggleCommentsPane']) {
            assert.equal(typeof window[name], 'undefined', name);
        }
        for (const id of ['characters-toggle-btn', 'script-toggle-btn', 'lists-toggle-btn', 'notes-toggle-btn', 'comments-toggle-btn', 'script-expand-btn']) {
            assert.equal(doc.getElementById(id), null, id);
        }
        const header = Array.from(doc.getElementById('editor-toggle-btn').parentElement.querySelectorAll(':scope > .btn, :scope > .btn-group'), el => el.textContent.trim().split(/\s+/)[0]);
        assert.deepEqual([...header], ['Editor', 'Timeline', 'Characters', 'Teleprompter', 'Options']);
    });

    test('starts collapsed, with every tab hidden', async () => {
        const { doc, loaded } = await loadSidebar();
        assert.ok(doc.getElementById('side-panel').classList.contains('collapsed'));
        assert.deepEqual(visibleTabs(doc), []);
        assert.equal(doc.getElementById('sidebar-toggle-btn').getAttribute('aria-expanded'), 'false');
        assert.deepEqual(loaded, []);
    });

    test('shows one tab at a time and loads its data on first open', async () => {
        const { window, doc, loaded } = await loadSidebar();
        window.openSidebarTab('characters');
        assert.deepEqual(visibleTabs(doc), ['characters-pane']);
        window.openSidebarTab('comments');
        assert.deepEqual(visibleTabs(doc), ['comments-pane']);
        assert.equal(doc.getElementById('sidebar-tab-comments').getAttribute('aria-selected'), 'true');
        assert.equal(doc.getElementById('sidebar-tab-characters').getAttribute('aria-selected'), 'false');
        assert.equal(doc.getElementById('sidebar-toggle-label').textContent, 'Comments');

        window.openSidebarTab('notes');
        window.openSidebarTab('notes');
        // Notes wires its autosave once, but reloads the text each time it is shown
        assert.deepEqual(loaded, ['characters', 'comments', 'notes', 'notes-save', 'notes']);
    });

    test('clicking the showing tab collapses the sidebar; the header button reopens it', async () => {
        const { window, doc } = await loadSidebar();
        doc.getElementById('sidebar-tab-lists').click();
        assert.deepEqual(visibleTabs(doc), ['lists-pane']);
        doc.getElementById('sidebar-tab-lists').click();
        assert.deepEqual(visibleTabs(doc), []);
        assert.ok(doc.getElementById('side-panel').classList.contains('collapsed'));

        window.toggleSidebar();
        assert.deepEqual(visibleTabs(doc), ['lists-pane']);
        assert.ok(doc.getElementById('sidebar-toggle-btn').classList.contains('active'));
        window.toggleSidebar();
        assert.deepEqual(visibleTabs(doc), []);
    });

    test('Alt+1..5 pick tabs, by key position', async () => {
        const { window, doc } = await loadSidebar();
        doc.dispatchEvent(new window.KeyboardEvent('keydown', { code: 'Digit2', key: '™', altKey: true, bubbles: true }));
        assert.deepEqual(visibleTabs(doc), ['script-pane']);
        doc.dispatchEvent(new window.KeyboardEvent('keydown', { code: 'Digit5', key: '5', altKey: true, bubbles: true }));
        assert.deepEqual(visibleTabs(doc), ['comments-pane']);
        // Without Alt, digits are just typing
        doc.dispatchEvent(new window.KeyboardEvent('keydown', { code: 'Digit1', key: '1', bubbles: true }));
        assert.deepEqual(visibleTabs(doc), ['comments-pane']);
    });

    test('arrow keys move along the tab strip', async () => {
        const { window, doc } = await loadSidebar();
        window.openSidebarTab('comments');
        const tab = doc.getElementById('sidebar-tab-comments');
        tab.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
        assert.deepEqual(visibleTabs(doc), ['characters-pane']);
        assert.equal(doc.activeElement.id, 'sidebar-tab-characters');
        doc.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
        assert.equal(doc.activeElement.id, 'sidebar-tab-comments');
    });

    test('maximise covers the editor and storyboard; Esc restores it', async () => {
        const { window, doc } = await loadSidebar();
        const panel = doc.getElementById('side-panel');
        const maximise = doc.getElementById('sidebar-maximise-btn');
        assert.equal(maximise.disabled, true);

        window.openSidebarTab('script');
        window.toggleSidebarMaximise();
        assert.ok(panel.classList.contains('maximised'));
        assert.equal(maximise.getAttribute('aria-pressed'), 'true');
        assert.equal(maximise.title, 'Restore panel');

        doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        assert.equal(panel.classList.contains('maximised'), false);

        // Collapsing also leaves the maximised state
        window.toggleSidebarMaximise();
        window.toggleSidebar();
        window.toggleSidebar();
        assert.equal(panel.classList.contains('maximised'), false);
    });
});

describe('sidebar state', () => {
    test('remembers the open tab and width across reloads', async () => {
        const first = await loadSidebar();
        first.window.openSidebarTab('notes');
        first.window.setSidebarWidth(420);
        assert.deepEqual(saved(first.window), { tab: 'notes', open: true, width: 420 });

        const { window, doc, loaded } = await loadSidebar(saved(first.window));
        assert.deepEqual(visibleTabs(doc), ['notes-pane']);
        assert.equal(doc.getElementById('side-panel').style.getPropertyValue('--sidebar-width'), '420px');
        assert.deepEqual(loaded, ['notes', 'notes-save']);
        window.closeSidebar();
        assert.deepEqual(saved(window), { tab: 'notes', open: false, width: 420 });
    });

    test('ignores unknown or broken saved state', async () => {
        let { doc } = await loadSidebar({ tab: 'nope', open: true, width: 'wide' });
        assert.deepEqual(visibleTabs(doc), ['characters-pane']);
        assert.equal(doc.getElementById('side-panel').style.getPropertyValue('--sidebar-width'), '360px');

        const page = await loadStoryboardPage();
        page.window.localStorage.setItem('storyboard_sidebar', '{not json');
        page.window.loadCharacters = () => {};
        page.window.initSidebar();
        assert.ok(page.window.document.getElementById('side-panel').classList.contains('collapsed'));
    });

    test('never squeezes the storyboard below a usable width', async () => {
        const { window, doc } = await loadSidebar();
        const container = doc.querySelector('.split-pane-container');
        Object.defineProperty(container, 'clientWidth', { value: 1200, configurable: true });
        doc.querySelector('.editor-pane').getBoundingClientRect = () => ({ width: 500 });

        window.openSidebarTab('lists');
        window.setSidebarWidth(2000);
        // 1200 - 500 editor - 320 storyboard
        assert.equal(saved(window).width, 380);
        window.setSidebarWidth(10);
        assert.equal(saved(window).width, 260);
    });
});
