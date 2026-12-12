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

function selectedTabs(doc) {
    return Array.from(doc.querySelectorAll('.sheet-tab'))
        .filter(tab => tab.getAttribute('aria-selected') === 'true')
        .map(tab => tab.dataset.tab);
}

describe('panel tabs in the storyboard sheet', () => {
    test('the rail, its divider, maximise and the top bar Panel button are gone', async () => {
        const { window, doc } = await loadSidebar();
        for (const name of ['toggleSidebar', 'toggleSidebarMaximise', 'setSidebarWidth', 'showWorkspaceView']) {
            assert.equal(typeof window[name], 'undefined', name);
        }
        for (const id of ['sidebar-toggle-btn', 'sidebar-maximise-btn', 'sidebar-divider']) {
            assert.equal(doc.getElementById(id), null, id);
        }
        assert.equal(doc.querySelector('.sidebar-tabs'), null);
        const toggles = Array.from(doc.getElementById('editor-toggle-btn').parentElement.querySelectorAll(':scope > .btn'), el => el.textContent.trim());
        assert.deepEqual([...toggles], ['Script', 'Timeline']);
    });

    test('the sheet bar carries Storyboard and the five panels, in order', async () => {
        const { doc } = await loadSidebar();
        const tabs = [...doc.querySelectorAll('#sheet-bar .sheet-tabs .sheet-tab')];
        assert.deepEqual(tabs.map(t => t.textContent.trim()), ['Storyboard', 'Characters', 'PDF', 'Lists', 'Notes', 'Comments']);
        assert.deepEqual(tabs.slice(1).map(t => t.title.match(/Alt\+\d/)[0]), ['Alt+1', 'Alt+2', 'Alt+3', 'Alt+4', 'Alt+5']);
        for (const tab of tabs) {
            assert.ok(doc.getElementById(tab.getAttribute('aria-controls')), tab.id);
        }
    });

    test('starts on the storyboard, with every panel hidden', async () => {
        const { doc, loaded } = await loadSidebar();
        assert.ok(doc.getElementById('side-panel').classList.contains('collapsed'));
        assert.deepEqual(visibleTabs(doc), []);
        assert.deepEqual(selectedTabs(doc), ['storyboard']);
        assert.equal(doc.getElementById('workspace').dataset.view, 'storyboard');
        assert.deepEqual(loaded, []);
    });

    test('shows one panel at a time and loads its data on first open', async () => {
        const { window, doc, loaded } = await loadSidebar();
        window.openSidebarTab('characters');
        assert.deepEqual(visibleTabs(doc), ['characters-pane']);
        window.openSidebarTab('comments');
        assert.deepEqual(visibleTabs(doc), ['comments-pane']);
        assert.deepEqual(selectedTabs(doc), ['comments']);
        assert.equal(doc.getElementById('workspace').dataset.view, 'panels');

        window.openSidebarTab('notes');
        window.openSidebarTab('notes');
        // Notes wires its autosave once, but reloads the text each time it is shown
        assert.deepEqual(loaded, ['characters', 'comments', 'notes', 'notes-save', 'notes']);
    });

    test('a tab stays on show when clicked again; Storyboard puts the storyboard back', async () => {
        const { doc } = await loadSidebar();
        doc.getElementById('sidebar-tab-lists').click();
        doc.getElementById('sidebar-tab-lists').click();
        assert.deepEqual(visibleTabs(doc), ['lists-pane']);

        doc.getElementById('sheet-tab-storyboard').click();
        assert.deepEqual(visibleTabs(doc), []);
        assert.deepEqual(selectedTabs(doc), ['storyboard']);
        assert.ok(doc.getElementById('side-panel').classList.contains('collapsed'));
        assert.equal(doc.getElementById('workspace').dataset.view, 'storyboard');
    });

    test('Alt+1..5 pick panels, by key position', async () => {
        const { window, doc } = await loadSidebar();
        doc.dispatchEvent(new window.KeyboardEvent('keydown', { code: 'Digit2', key: '™', altKey: true, bubbles: true }));
        assert.deepEqual(visibleTabs(doc), ['script-pane']);
        doc.dispatchEvent(new window.KeyboardEvent('keydown', { code: 'Digit5', key: '5', altKey: true, bubbles: true }));
        assert.deepEqual(visibleTabs(doc), ['comments-pane']);
        // Without Alt, digits are just typing
        doc.dispatchEvent(new window.KeyboardEvent('keydown', { code: 'Digit1', key: '1', bubbles: true }));
        assert.deepEqual(visibleTabs(doc), ['comments-pane']);
    });

    test('arrow keys move along the tabs, through the storyboard', async () => {
        const { window, doc } = await loadSidebar();
        window.openSidebarTab('comments');
        const tab = doc.getElementById('sidebar-tab-comments');
        tab.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
        assert.deepEqual(visibleTabs(doc), []);
        assert.equal(doc.activeElement.id, 'sheet-tab-storyboard');
        doc.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
        assert.deepEqual(visibleTabs(doc), ['characters-pane']);
        assert.equal(doc.activeElement.id, 'sidebar-tab-characters');
        doc.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
        assert.equal(doc.activeElement.id, 'sidebar-tab-comments');
        // Only the tab on show is in the Tab order
        assert.deepEqual([...doc.querySelectorAll('.sheet-tab')].filter(t => t.tabIndex === 0).map(t => t.id), ['sidebar-tab-comments']);
    });
});

describe('panel state', () => {
    test('remembers the panel on show across reloads', async () => {
        const first = await loadSidebar();
        first.window.openSidebarTab('notes');
        assert.deepEqual(saved(first.window), { tab: 'notes', open: true });

        const { window, doc, loaded } = await loadSidebar(saved(first.window));
        assert.deepEqual(visibleTabs(doc), ['notes-pane']);
        assert.deepEqual(selectedTabs(doc), ['notes']);
        assert.equal(doc.getElementById('workspace').dataset.view, 'panels');
        assert.deepEqual(loaded, ['notes', 'notes-save']);
        window.closeSidebar();
        assert.deepEqual(saved(window), { tab: 'notes', open: false });
    });

    test('ignores unknown or broken saved state, and a width saved by the old rail', async () => {
        const { doc } = await loadSidebar({ tab: 'nope', open: true, width: 420 });
        assert.deepEqual(visibleTabs(doc), ['characters-pane']);

        const page = await loadStoryboardPage();
        page.window.localStorage.setItem('storyboard_sidebar', '{not json');
        page.window.loadCharacters = () => {};
        page.window.initSidebar();
        assert.ok(page.window.document.getElementById('side-panel').classList.contains('collapsed'));
    });
});
