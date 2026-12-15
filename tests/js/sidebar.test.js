const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadStoryboardPage } = require('./storyboard_page');

// The page's DOMContentLoaded hooks do not run under jsdom: start the sidebar here,
// with the tab loaders recorded instead of calling the API
async function loadSidebar(saved, { style = 'film' } = {}) {
    const { window, api } = await loadStoryboardPage();
    // The page sets this once the project has loaded (applyWritingStyle)
    if (style) window.document.body.dataset.scriptStyle = style;
    if (saved !== undefined) window.localStorage.setItem('storyboard_sidebar', JSON.stringify(saved));
    const loaded = [];
    window.loadCharacters = () => loaded.push('characters');
    window.loadNotes = () => loaded.push('notes');
    window.initializeNotesSave = () => loaded.push('notes-save');
    window.loadComments = () => loaded.push('comments');
    window.renderScript = (options) => loaded.push(options && options.quiet ? 'script' : 'script-loud');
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
        // The bar keeps one menu of tools; Script and Storyboard are stages (issues 370, 371)
        assert.equal(doc.getElementById('editor-toggle-btn'), null);
        assert.deepEqual(Array.from(doc.querySelectorAll('.bar-tools .btn'), el => el.getAttribute('aria-label')), ['Project tools']);
    });

    const shownTabs = (doc) => [...doc.querySelectorAll('#sheet-bar .sheet-tabs .sheet-tab')].filter(t => !t.hidden);
    const names = (doc) => shownTabs(doc).map(t => t.querySelector('.sheet-tab-label').textContent);

    test('a YouTube project has four tabs: Shots, Lists, Notes and the PDF (issue 374)', async () => {
        const { doc } = await loadSidebar(undefined, { style: 'youtube' });
        assert.deepEqual(names(doc), ['Shots', 'Lists', 'Notes', 'PDF']);
        assert.deepEqual(shownTabs(doc).slice(1).map(t => t.title), ['Lists (Alt+1)', 'Notes (Alt+2)', 'Script as a PDF (Alt+3)']);
        for (const tab of doc.querySelectorAll('.sheet-tab')) {
            assert.ok(doc.getElementById(tab.getAttribute('aria-controls')), tab.id);
        }
    });

    test('a film project keeps a Characters tab', async () => {
        const { doc } = await loadSidebar();
        assert.deepEqual(names(doc), ['Shots', 'Characters', 'Lists', 'Notes', 'PDF']);
        assert.deepEqual(shownTabs(doc).slice(1).map(t => t.title), ['Characters (Alt+1)', 'Lists (Alt+2)', 'Notes (Alt+3)', 'Script as a PDF (Alt+4)']);
    });

    test('the PDF tab is always on show, and nothing is rendered until it opens', async () => {
        const { window, doc, loaded } = await loadSidebar(undefined, { style: 'youtube' });
        const tab = doc.getElementById('sidebar-tab-script');
        assert.equal(tab.hidden, false);
        assert.equal(tab.previousElementSibling.id, 'sidebar-tab-notes');
        assert.deepEqual(loaded, []);
        tab.click();
        assert.deepEqual(visibleTabs(doc), ['script-pane']);
        assert.deepEqual(loaded, ['script']);
        // The layout switch is in the panel
        assert.ok(doc.querySelector('#script-pane #script-layout-screenplay'));
        assert.ok(doc.querySelector('#script-pane #script-layout-av'));
    });

    test('until the writing style is known there is no Characters tab to flash', async () => {
        const { doc } = await loadSidebar(undefined, { style: null });
        assert.deepEqual(names(doc), ['Shots', 'Lists', 'Notes', 'PDF']);
    });

    test('a panel without a tab shows one for as long as it is open', async () => {
        const { window, doc } = await loadSidebar(undefined, { style: 'youtube' });
        window.openSidebarTab('characters');
        assert.deepEqual(names(doc), ['Shots', 'Characters', 'Lists', 'Notes', 'PDF']);
        assert.equal(doc.getElementById('sidebar-tab-script').title, 'Script as a PDF (Alt+4)');
        window.showSheetTab('storyboard');
        assert.deepEqual(names(doc), ['Shots', 'Lists', 'Notes', 'PDF']);
        assert.equal(doc.getElementById('sidebar-tab-script').title, 'Script as a PDF (Alt+3)');
    });

    test('Presenters in Lists opens the presenters and keeps the list that was showing', async () => {
        const { window, doc } = await loadSidebar(undefined, { style: 'youtube' });
        window.openSidebarTab('lists');
        const select = doc.getElementById('list-type-select');
        window.eval("currentListType = 'broll'");
        select.value = 'presenters';
        await window.loadSelectedList();
        assert.deepEqual(visibleTabs(doc), ['characters-pane']);
        assert.equal(select.value, 'broll');
        assert.equal(window.eval('currentListType'), 'broll');
    });

    test('Comments has a tab once the project is shared or has a comment, with the open count', async () => {
        const { window, doc } = await loadSidebar();
        assert.equal(doc.getElementById('sidebar-tab-comments').hidden, true);
        window.eval("storyboard = { id: 7, role: 'owner', shared: true }");
        window.updateSheetTabs();
        assert.equal(doc.getElementById('sidebar-tab-comments').hidden, false);
        assert.equal(doc.getElementById('sheet-comments-count').hidden, true);

        window.eval("storyboard = { id: 7, role: 'owner', shared: false }; comments = [{ id: 1, resolved: false }, { id: 2, resolved: true }]");
        window.updateSheetTabs();
        assert.equal(doc.getElementById('sidebar-tab-comments').hidden, false);
        assert.equal(doc.getElementById('sheet-comments-count').textContent, '1');
        assert.equal(doc.getElementById('sheet-comments-count').getAttribute('aria-label'), '1 open comment');

        // Someone the project was shared with always has it
        window.eval("storyboard = { id: 7, role: 'editor' }; comments = []");
        window.updateSheetTabs();
        assert.equal(doc.getElementById('sidebar-tab-comments').hidden, false);
    });

    test('the "..." menu opens Comments and the PDF', async () => {
        const { doc } = await loadSidebar();
        doc.getElementById('comments-item').click();
        assert.deepEqual(visibleTabs(doc), ['comments-pane']);
        doc.getElementById('script-pdf-item').click();
        assert.deepEqual(visibleTabs(doc), ['script-pane']);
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

    test('Alt+number picks among the tabs on show, by key position', async () => {
        const { window, doc } = await loadSidebar();
        doc.dispatchEvent(new window.KeyboardEvent('keydown', { code: 'Digit2', key: '™', altKey: true, bubbles: true }));
        assert.deepEqual(visibleTabs(doc), ['lists-pane']);
        doc.dispatchEvent(new window.KeyboardEvent('keydown', { code: 'Digit3', key: '3', altKey: true, bubbles: true }));
        assert.deepEqual(visibleTabs(doc), ['notes-pane']);
        // No fifth tab: nothing happens
        doc.dispatchEvent(new window.KeyboardEvent('keydown', { code: 'Digit5', key: '5', altKey: true, bubbles: true }));
        assert.deepEqual(visibleTabs(doc), ['notes-pane']);
        // Without Alt, digits are just typing
        doc.dispatchEvent(new window.KeyboardEvent('keydown', { code: 'Digit1', key: '1', bubbles: true }));
        assert.deepEqual(visibleTabs(doc), ['notes-pane']);
    });

    test('Option+digit that types a symbol in a text field is left to type (# on a UK Mac)', async () => {
        const { window, doc } = await loadSidebar();
        const field = doc.createElement('textarea');
        doc.body.append(field);
        const press = (target, key) => {
            const event = new window.KeyboardEvent('keydown', { code: 'Digit3', key, altKey: true, bubbles: true, cancelable: true });
            target.dispatchEvent(event);
            return event.defaultPrevented;
        };
        assert.equal(press(field, '#'), false);
        assert.equal(press(field, '£'), false);
        assert.deepEqual(visibleTabs(doc), []);
        // Alt+3 that types no symbol (Windows, Linux) still picks the tab from the editor
        assert.equal(press(field, '3'), true);
        assert.deepEqual(visibleTabs(doc), ['notes-pane']);
    });

    test('arrow keys move along the tabs, through the storyboard', async () => {
        const { window, doc } = await loadSidebar();
        window.openSidebarTab('notes');
        const tab = doc.getElementById('sidebar-tab-script');
        window.openSidebarTab('script');
        tab.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
        assert.deepEqual(visibleTabs(doc), []);
        assert.equal(doc.activeElement.id, 'sheet-tab-storyboard');
        doc.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
        assert.deepEqual(visibleTabs(doc), ['characters-pane']);
        assert.equal(doc.activeElement.id, 'sidebar-tab-characters');
        doc.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
        assert.equal(doc.activeElement.id, 'sidebar-tab-script');
        // Only the tab on show is in the Tab order
        assert.deepEqual([...doc.querySelectorAll('.sheet-tab')].filter(t => t.tabIndex === 0).map(t => t.id), ['sidebar-tab-script']);
    });
});

describe('the PDF tab', () => {
    test('renders the script every time it is switched to, without a warning for an empty script', async () => {
        const { window, doc, loaded } = await loadSidebar();
        doc.getElementById('script-pdf-item').click();
        doc.getElementById('sidebar-tab-lists').click();
        doc.getElementById('script-pdf-item').click();
        doc.getElementById('sheet-tab-storyboard').click();
        window.openSidebarTab('script');
        assert.deepEqual(loaded, ['script', 'script', 'script']);
    });

    test('a PDF tab restored on page load renders too', async () => {
        const { loaded } = await loadSidebar({ tab: 'script', open: true });
        assert.deepEqual(loaded, ['script']);
    });
});

describe('rendering the script PDF', () => {
    async function loadRenderer() {
        const { window } = await loadStoryboardPage();
        const flashes = [];
        window.showFlashMessage = (text) => flashes.push(text);
        const calls = [];
        window.fetch = (url, options) => new Promise((resolve) => {
            calls.push({ url, body: JSON.parse(options.body), finish: (text) => resolve({ ok: true, blob: async () => ({ text }) }) });
        });
        let made = 0;
        const revoked = [];
        window.URL.createObjectURL = (blob) => `blob:${blob.text}-${++made}`;
        window.URL.revokeObjectURL = (url) => revoked.push(url);
        const doc = window.document;
        const settle = () => new Promise(resolve => setTimeout(resolve, 0));
        return { window, doc, flashes, calls, revoked, settle, frame: doc.getElementById('script-pdf-frame') };
    }

    test('an empty script shows the empty state; only the Render button warns', async () => {
        const { window, doc, flashes, calls } = await loadRenderer();
        doc.getElementById('markdown-editor').value = '  ';
        await window.renderScript({ quiet: true });
        assert.deepEqual(flashes, []);
        assert.equal(doc.getElementById('script-empty').hidden, false);
        assert.equal(doc.getElementById('script-loading').hidden, true);
        await window.renderScript();
        assert.equal(flashes.length, 1);
        assert.equal(calls.length, 0);
    });

    test('sends the script as it stands and shows the PDF', async () => {
        const { window, doc, calls, settle, frame } = await loadRenderer();
        doc.getElementById('markdown-editor').value = '### ONE\n';
        const done = window.renderScript({ quiet: true });
        await settle();
        assert.equal(calls[0].url, '/api/script/render');
        assert.equal(calls[0].body.markdown, '### ONE\n');
        assert.equal(doc.getElementById('script-loading').hidden, false);
        calls[0].finish('one');
        await done;
        assert.equal(frame.getAttribute('src'), 'blob:one-1');
        assert.equal(frame.hidden, false);
        assert.equal(doc.getElementById('download-script-btn').disabled, false);
        assert.equal(doc.getElementById('render-script-btn').disabled, false);
    });

    test('a render overtaken by a newer one does not replace its PDF, and old PDFs are let go', async () => {
        const { window, doc, calls, revoked, settle, frame } = await loadRenderer();
        const editor = doc.getElementById('markdown-editor');
        editor.value = '### OLD\n';
        const first = window.renderScript({ quiet: true });
        editor.value = '### NEW\n';
        const second = window.renderScript({ quiet: true });
        await settle();
        calls[1].finish('new');
        await second;
        calls[0].finish('old');
        await first;
        assert.equal(frame.getAttribute('src'), 'blob:new-1');

        const third = window.renderScript({ quiet: true });
        await settle();
        calls[2].finish('newer');
        await third;
        assert.equal(frame.getAttribute('src'), 'blob:newer-2');
        assert.deepEqual(revoked, ['blob:new-1']);
    });

    test('the layout follows the writing style: screenplay for film, two-column for YouTube (issue 367)', async () => {
        const { window, doc, calls, settle } = await loadRenderer();
        doc.getElementById('markdown-editor').value = '### ONE\n';
        window.eval("storyboard = { id: 7, title: 'Test', effective_writing_style: 'film', words_per_minute: 170 }");
        const film = window.renderScript({ quiet: true });
        await settle();
        assert.equal(calls[0].body.layout, 'screenplay');
        assert.equal(doc.getElementById('script-layout-screenplay').getAttribute('aria-pressed'), 'true');
        calls[0].finish('a');
        await film;

        window.eval("storyboard.effective_writing_style = 'youtube'");
        const youtube = window.renderScript({ quiet: true });
        await settle();
        assert.equal(calls[1].body.layout, 'av');
        assert.equal(calls[1].body.words_per_minute, 170);
        assert.equal(doc.getElementById('script-layout-av').getAttribute('aria-pressed'), 'true');
        assert.ok(doc.getElementById('script-layout-av').classList.contains('active'));
        calls[1].finish('b');
        await youtube;
    });

    test('choosing a layout renders it and is remembered for the project', async () => {
        const { window, doc, calls, settle } = await loadRenderer();
        doc.getElementById('markdown-editor').value = '### ONE\n';
        window.eval("storyboard = { id: 7, title: 'Test', effective_writing_style: 'film' }");
        doc.getElementById('script-layout-av').click();
        await settle();
        assert.equal(calls[0].body.layout, 'av');
        assert.equal(calls[0].body.words_per_minute, 150);
        assert.equal(window.localStorage.getItem('filmcolab.scriptLayout.7'), 'av');
        assert.equal(window.scriptLayout(), 'av');
        calls[0].finish('a');
        await settle();

        doc.getElementById('script-layout-screenplay').click();
        await settle();
        assert.equal(calls[1].body.layout, 'screenplay');
        assert.equal(doc.getElementById('script-layout-av').getAttribute('aria-pressed'), 'false');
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
