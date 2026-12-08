const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadStoryboardPage } = require('./storyboard_page');

const read = (file) => fs.readFileSync(path.join(__dirname, '../../app', file), 'utf8');
const css = read('static/css/storyboard.css').replace(/\/\*[\s\S]*?\*\//g, '');
const template = read('templates/storyboard_detail.html');

async function loadWorkspace(prefs) {
    const { window } = await loadStoryboardPage();
    if (prefs) window.localStorage.setItem('filmcolab.workspace', JSON.stringify(prefs));
    window.loadCharacters = () => {};
    window.loadNotes = () => {};
    window.loadComments = () => {};
    window.initSidebar();
    window.restoreWorkspacePrefs();
    return { window, doc: window.document };
}

describe('the top bar carries the project', () => {
    test('the name, live status and tools are in the bar blocks, not the page', () => {
        const context = template.match(/{% block bar_context %}([\s\S]*?){% endblock %}/)[1];
        const tools = template.match(/{% block bar_tools %}([\s\S]*?){% endblock %}/)[1];
        assert.match(context, /id="storyboard-title"/);
        assert.match(context, /id="ws-status"/);
        for (const id of ['editor-toggle-btn', 'timeline-toggle-btn', 'sidebar-toggle-btn', 'teleprompter-link']) {
            assert.match(tools, new RegExp(`id="${id}"`), id);
        }
        assert.match(tools, /shareStoryboard\(\)/);
        assert.match(tools, /exportFCPXML\(\)/);
    });

    test('live status is a dot and a word, not a badge', async () => {
        const { window, doc } = await loadWorkspace();
        const status = doc.getElementById('ws-status');
        window.updateConnectionStatus(true);
        assert.equal(status.textContent, 'Live');
        assert.equal(status.className, 'live-status is-live');
        window.updateConnectionStatus(false);
        assert.equal(status.textContent, 'Offline');
        assert.equal(status.className, 'live-status is-offline');
        window.updateConnectionStatus(false, 'Access denied');
        assert.equal(status.textContent, 'Access denied');
        assert.equal(status.className, 'live-status is-refused');
        assert.doesNotMatch(status.className, /badge/);
    });

    test('the people count shows only when someone else is here', async () => {
        const { window, doc } = await loadWorkspace();
        const people = doc.getElementById('active-users');
        window.updateActiveUsers(1);
        assert.equal(people.hidden, true);
        window.updateActiveUsers(3);
        assert.equal(people.hidden, false);
        assert.equal(people.title, '3 people are here');
    });
});

describe('the work fills the window', () => {
    test('no pane is sized from a magic viewport number', () => {
        assert.doesNotMatch(css, /calc\(100vh/);
        assert.match(css, /\.app-workspace\s*\{[^}]*overflow:\s*hidden/);
        assert.match(css, /\.split-pane-container\s*\{[^}]*flex:\s*1/);
    });

    test('pane heads say Script and Storyboard, with Add scene the one primary', async () => {
        const { doc } = await loadWorkspace();
        assert.equal(doc.querySelector('.editor-pane .panel-title').textContent, 'Script');
        assert.equal(doc.querySelector('.cards-pane .panel-title').textContent, 'Storyboard');
        const primaries = [...doc.querySelectorAll('.split-pane-container .editor-header .btn-primary')];
        assert.deepEqual(primaries.map(b => b.textContent.trim()), ['Add scene']);
    });

    test('the format hint is behind a "?" button, not a footer', async () => {
        const { doc } = await loadWorkspace();
        assert.equal(doc.querySelector('.editor-footer'), null);
        const help = doc.querySelector('.editor-pane .editor-header [aria-label="How to write the script"]');
        assert.ok(help);
        assert.match(doc.querySelector('.script-help').textContent, /starts a scene/);
    });

    test('the counts sit under the script', async () => {
        const { doc } = await loadWorkspace();
        assert.ok(doc.querySelector('.editor-pane > #status-bar'));
    });

    test('the rail names each tab under its icon and keeps the Alt shortcuts in the tooltips', async () => {
        const { doc } = await loadWorkspace();
        const tabs = [...doc.querySelectorAll('.sidebar-tablist .sidebar-tab')];
        assert.deepEqual(tabs.map(t => t.querySelector('.sidebar-tab-label').textContent), ['Characters', 'PDF', 'Lists', 'Notes', 'Comments']);
        assert.deepEqual(tabs.map(t => t.title.match(/Alt\+\d/)[0]), ['Alt+1', 'Alt+2', 'Alt+3', 'Alt+4', 'Alt+5']);
        assert.match(css, /\.sidebar-tabs\s*\{[^}]*width:\s*72px/);
    });
});

describe('timeline strip', () => {
    test('hiding it is remembered on this device', async () => {
        const first = await loadWorkspace();
        const timeline = first.doc.getElementById('mini-timeline');
        assert.equal(timeline.hidden, false);
        first.window.toggleTimeline();
        assert.equal(timeline.hidden, true);
        assert.equal(first.doc.getElementById('timeline-toggle-btn').getAttribute('aria-pressed'), 'false');
        const saved = JSON.parse(first.window.localStorage.getItem('filmcolab.workspace'));
        assert.deepEqual(saved, { timeline: false });

        const second = await loadWorkspace(saved);
        assert.equal(second.doc.getElementById('mini-timeline').hidden, true);
        second.window.toggleTimeline();
        assert.equal(second.doc.getElementById('mini-timeline').hidden, false);
    });

    test('its zoom buttons are in one row with a button to hide it', async () => {
        const { doc } = await loadWorkspace();
        const labels = [...doc.querySelectorAll('.timeline-controls .btn')].map(b => b.title);
        assert.deepEqual(labels, ['Zoom out', 'Fit all to width', 'Readable zoom', 'Zoom in', 'Hide the timeline']);
        assert.doesNotMatch(css.match(/\.timeline-controls\s*\{[^}]*\}/)[0], /flex-direction:\s*column/);
    });
});

describe('narrow windows show one view at a time', () => {
    const selected = (doc) => [...doc.querySelectorAll('.workspace-view-tab')].filter(t => t.getAttribute('aria-selected') === 'true').map(t => t.dataset.view);

    test('the storyboard is the first view', async () => {
        const { doc } = await loadWorkspace();
        assert.equal(doc.getElementById('workspace').dataset.view, 'storyboard');
        assert.deepEqual(selected(doc), ['storyboard']);
    });

    test('a tab picks the view', async () => {
        const { window, doc } = await loadWorkspace();
        window.showWorkspaceView('script');
        assert.equal(doc.getElementById('workspace').dataset.view, 'script');
        assert.deepEqual(selected(doc), ['script']);
        window.showWorkspaceView('nonsense');
        assert.equal(doc.getElementById('workspace').dataset.view, 'script');
    });

    test('Panels opens the side panel, and closing the panel returns to the storyboard', async () => {
        const { window, doc } = await loadWorkspace();
        window.showWorkspaceView('panels');
        assert.equal(doc.getElementById('side-panel').classList.contains('collapsed'), false);
        window.closeSidebar();
        assert.equal(doc.getElementById('workspace').dataset.view, 'storyboard');
    });

    test('opening a panel tab brings Panels forward', async () => {
        const { window, doc } = await loadWorkspace();
        window.openSidebarTab('notes');
        assert.equal(doc.getElementById('workspace').dataset.view, 'panels');
    });

    test('the narrow layout shows only the chosen view and moves the tools into the menu', () => {
        const narrow = css.slice(css.indexOf('@media (max-width: 992px)'));
        assert.match(narrow, /\.workspace\[data-view="storyboard"\] \.cards-pane/);
        assert.match(narrow, /\.bar-more-narrow\s*\{\s*display:\s*block/);
        assert.match(template, /class="bar-more-narrow"><a class="dropdown-item" href="" id="teleprompter-link-narrow"/);
    });
});
