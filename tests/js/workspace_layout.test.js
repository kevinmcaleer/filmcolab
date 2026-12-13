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
        for (const id of ['timeline-toggle-btn', 'teleprompter-link', 'cuts-link']) {
            assert.match(tools, new RegExp(`id="${id}"`), id);
        }
        // One menu: no row of tool buttons in the bar (issue 371)
        assert.equal(tools.match(/class="btn /g).length, 1);
        assert.match(tools, /shareStoryboard\(\)/);
        assert.match(tools, /exportFCPXML\(\)/);
    });

    test('live status is a dot and a word, not a badge', async () => {
        const { window, doc } = await loadWorkspace();
        const status = doc.getElementById('ws-status');
        window.updateConnectionStatus(true);
        assert.equal(status.textContent, 'Live');
        assert.equal(status.className, 'live-status is-live');
        // Alone, "Live" stays out of the bar; it shows once someone else is here (issue 371)
        assert.equal(status.hidden, true);
        window.updateActiveUsers(2);
        assert.equal(status.hidden, false);
        window.updateActiveUsers(1);
        assert.equal(status.hidden, true);
        window.updateConnectionStatus(false);
        assert.equal(status.hidden, false);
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

    test('the script has no header: its name is for screen readers and Add scene is the one primary (issue 373)', async () => {
        const { doc } = await loadWorkspace();
        assert.equal(doc.querySelector('.editor-pane .editor-header'), null);
        assert.equal(doc.querySelector('.editor-pane > h2.visually-hidden').textContent, 'Script');
        assert.equal(doc.querySelector('.cards-pane .panel-title').textContent, 'Storyboard');
        const primaries = [...doc.querySelectorAll('.split-pane-container .editor-header .btn-primary')];
        assert.deepEqual(primaries.map(b => b.textContent.trim()), ['Add scene']);
    });

    test('history and the format hint are two quiet buttons at the end of the status line', async () => {
        const { doc } = await loadWorkspace();
        assert.equal(doc.querySelector('.editor-footer'), null);
        const tools = [...doc.querySelectorAll('#status-bar .status-bar-tools .status-bar-tool')];
        assert.deepEqual(tools.map(b => b.getAttribute('aria-label')), ['Script history', 'How to write the script']);
        assert.ok(tools[1].closest('.dropup'), 'the hint opens upwards from the bottom of the script');
        assert.match(doc.querySelector('.script-help').textContent, /starts a scene/);
        // The buttons are not inside the part that is read out as it changes
        const live = doc.querySelector('#status-bar [role="status"]');
        assert.ok(live.contains(doc.getElementById('status-bar-text')));
        assert.ok(live.contains(doc.getElementById('script-save-state')));
        assert.equal(live.querySelector('button'), null);
    });

    test('undo and redo are in the tools menu, and on the keyboard', async () => {
        const { doc } = await loadWorkspace();
        const menu = doc.getElementById('project-tools-menu');
        assert.ok(menu.contains(doc.getElementById('script-undo')));
        assert.ok(menu.contains(doc.getElementById('script-redo')));
        assert.equal(doc.getElementById('script-undo').textContent.trim(), 'Undo in the script');
    });

    test('the script is a centred column with one gutter for the textarea and its highlight', () => {
        assert.match(css, /--script-gutter:\s*max\(1rem, calc\(\(100% - var\(--script-column\)\) \/ 2\)\)/);
        assert.match(css, /#markdown-editor\s*\{[^}]*padding:\s*1rem var\(--script-gutter\)/);
        assert.match(css, /\.editor-highlight\s*\{[^}]*padding:\s*1rem var\(--script-gutter\)/);
    });

    test('the counts sit under the script', async () => {
        const { doc } = await loadWorkspace();
        assert.ok(doc.querySelector('.editor-pane > #status-bar'));
    });

    test('the panels are tabs in the sheet bar, with the Alt shortcuts in the tooltips', async () => {
        const { doc } = await loadWorkspace();
        const tabs = [...doc.querySelectorAll('.sheet-tabs .sheet-tab')];
        assert.deepEqual(tabs.map(t => t.querySelector('.sheet-tab-label').textContent), ['Storyboard', 'Characters', 'PDF', 'Lists', 'Notes', 'Comments']);
        assert.deepEqual(tabs.slice(1).map(t => t.title.match(/Alt\+\d/)[0]), ['Alt+1', 'Alt+2', 'Alt+3', 'Alt+4', 'Alt+5']);
        assert.doesNotMatch(css, /\.sidebar-tabs/);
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
        assert.equal(first.doc.getElementById('timeline-toggle-btn').textContent.trim(), 'Show the timeline');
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

describe('the sheet holds the storyboard or a panel', () => {
    const selected = (doc) => [...doc.querySelectorAll('.sheet-tab')].filter(t => t.getAttribute('aria-selected') === 'true').map(t => t.dataset.tab);

    test('the storyboard is in the sheet first', async () => {
        const { doc } = await loadWorkspace();
        assert.equal(doc.getElementById('workspace').dataset.view, 'storyboard');
        assert.deepEqual(selected(doc), ['storyboard']);
        assert.equal(doc.querySelector('.workspace-views'), null);
    });

    test('only a known tab is taken', async () => {
        const { window, doc } = await loadWorkspace();
        window.showSheetTab('lists');
        assert.deepEqual(selected(doc), ['lists']);
        window.showSheetTab('nonsense');
        assert.deepEqual(selected(doc), ['lists']);
        assert.equal(doc.getElementById('workspace').dataset.view, 'panels');
    });

    test('Storyboard closes the panel and returns to the storyboard', async () => {
        const { window, doc } = await loadWorkspace();
        window.showSheetTab('notes');
        assert.equal(doc.getElementById('side-panel').classList.contains('collapsed'), false);
        window.showSheetTab('storyboard');
        assert.equal(doc.getElementById('side-panel').classList.contains('collapsed'), true);
        assert.equal(doc.getElementById('workspace').dataset.view, 'storyboard');
        assert.deepEqual(selected(doc), ['storyboard']);
    });

    test('the narrow layout leaves the timeline switch to the sheet bar', () => {
        const narrow = css.slice(css.indexOf('@media (max-width: 992px)'));
        assert.match(narrow, /\.bar-more-wide\s*\{\s*display:\s*none/);
        assert.match(template, /class="bar-more-wide"><button class="dropdown-item" type="button" onclick="toggleTimeline\(\)"/);
    });
});

describe('Script view and Storyboard view (issue 370)', () => {
    test('the page opens in the script view', async () => {
        const { window, doc } = await loadWorkspace();
        window.restoreProjectView();
        assert.equal(doc.getElementById('workspace').dataset.projectView, 'script');
    });

    test('the Storyboard stage folds the script and is remembered for this project', async () => {
        const { window, doc } = await loadWorkspace();
        window.openProjectPlace('#storyboard');
        assert.equal(doc.getElementById('workspace').dataset.projectView, 'storyboard');
        assert.equal(window.localStorage.getItem('filmcolab.view.7'), 'storyboard');
        assert.equal(window.scriptIsOnShow(), false);
        // Restored on the next visit
        window.showProjectView('script', { remember: false });
        window.restoreProjectView();
        assert.equal(doc.getElementById('workspace').dataset.projectView, 'storyboard');
    });

    test('Show the script, and the Script stage, bring the script back with the cursor in it', async () => {
        const { window, doc } = await loadWorkspace();
        window.showProjectView('storyboard');
        doc.getElementById('script-unfold').click();
        assert.equal(doc.getElementById('workspace').dataset.projectView, 'script');
        assert.equal(doc.activeElement.id, 'markdown-editor');
        window.showProjectView('storyboard');
        window.openProjectPlace('#script');
        assert.equal(window.scriptIsOnShow(), true);
    });

    test('an unknown view is ignored', async () => {
        const { window, doc } = await loadWorkspace();
        window.restoreProjectView();
        window.showProjectView('timeline');
        assert.equal(doc.getElementById('workspace').dataset.projectView, 'script');
    });

    test('the folded script is its status line, and the sheet cannot be dragged against it', async () => {
        const { window, doc } = await loadWorkspace();
        assert.match(css, /\[data-project-view="storyboard"\] \.editor-pane > \.editor-content\s*\{\s*display:\s*none/);
        assert.match(css, /\[data-project-view="storyboard"\] \.split-pane-container\s*\{\s*grid-template-rows:\s*auto var\(--sheet-bar-height\) minmax\(0, 1fr\)/);
        assert.ok(doc.querySelector('#status-bar > #script-unfold'));
        window.showProjectView('storyboard');
        const before = doc.getElementById('sheet-grip').getAttribute('aria-valuenow');
        window.stepSheet();
        assert.equal(doc.getElementById('sheet-grip').getAttribute('aria-valuenow'), before);
    });
});
