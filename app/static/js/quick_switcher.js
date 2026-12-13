// Quick switcher (issue #476): press B on any page for a list of your recent
// projects with their covers. Type to narrow, Enter to open, and the last
// row makes a new project with the name typed.
//
// The list shows at once from the copy the projects page keeps in this
// browser, then is brought up to date from the server. The scripts that draw
// covers are fetched the first time the panel opens on a page without them.

const SWITCHER_ROWS = 7;
const SWITCHER_LIST_KEY = 'filmcolab.projects';
const SWITCHER_PREFS_KEY = 'project_chooser_prefs';
const SWITCHER_VERSION = new URLSearchParams((document.currentScript?.src || '').split('?')[1] || '').get('v') || '';

let switcherEl = null;
let switcherList = { storyboards: [], folders: [] };
let switcherRows = [];
let switcherAt = 0;
let switcherFocusBefore = null;
let switcherBusy = false;

// Going to another page, in one place so a test can watch it
function switcherGo(href) {
    window.location.href = href;
}

const switcherEscape = (text) => String(text ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

function switcherIsOpen() {
    return Boolean(switcherEl) && !switcherEl.hidden;
}

// The copy of the list the projects page kept for this login, if there is one
function switcherKeptList() {
    try {
        const kept = JSON.parse(localStorage.getItem(SWITCHER_LIST_KEY));
        const mine = kept && kept.owner === (getAuthToken() || '').slice(-16);
        return mine && Array.isArray(kept.storyboards) ? { storyboards: kept.storyboards, folders: kept.folders || [] } : null;
    } catch (error) {
        return null;
    }
}

async function switcherRefresh() {
    try {
        const [projects, folderList] = await Promise.all([
            apiRequest('/api/storyboards?page_size=100'),
            apiRequest('/api/folders'),
        ]);
        switcherList = { storyboards: projects?.storyboards || [], folders: folderList?.folders || [] };
        if (switcherIsOpen()) switcherRender();
    } catch (error) {
        // The kept list stays; with none, the panel says so
        if (switcherIsOpen() && !switcherList.storyboards.length) switcherRender("Couldn't load your projects. Check your connection and try again.");
    }
}

// Covers need the thumbnail scripts, which only some pages have
function switcherLoadCovers() {
    if (typeof coverPictureHTML === 'function' && typeof shotThumbnailSvg === 'function') return;
    const wanted = [
        [typeof shotKind === 'function', 'shot_kinds.js'],
        [typeof shotThumbnailSvg === 'function', 'shot_thumbnails.js'],
        [typeof coverPictureHTML === 'function', 'project_covers.js'],
    ].filter(([there]) => !there).map(([, file]) => file);
    wanted.reduce((before, file) => before.then(() => new Promise((resolve) => {
        const script = document.createElement('script');
        script.src = `/static/js/${file}${SWITCHER_VERSION ? `?v=${SWITCHER_VERSION}` : ''}`;
        script.onload = resolve;
        script.onerror = resolve;
        document.body.appendChild(script);
    })), Promise.resolve()).then(() => {
        if (switcherIsOpen()) switcherRender();
    });
}

function switcherBuild() {
    const el = document.createElement('div');
    el.className = 'switcher';
    el.hidden = true;
    el.innerHTML = `
        <div class="switcher-panel" role="dialog" aria-modal="true" aria-label="Switch project">
            <div class="switcher-field">
                <i class="bi bi-search" aria-hidden="true"></i>
                <input type="text" class="switcher-input" id="switcher-input" placeholder="Find a project" autocomplete="off"
                       role="combobox" aria-expanded="true" aria-controls="switcher-list" aria-label="Find a project">
            </div>
            <div class="switcher-list" id="switcher-list" role="listbox" aria-label="Projects"></div>
            <p class="switcher-keys" aria-hidden="true">
                <span><kbd>↑</kbd><kbd>↓</kbd> to move</span>
                <span><kbd>Enter</kbd> to open</span>
                <span><kbd>Esc</kbd> to close</span>
                <span class="switcher-keys-end">Opens from any page with <kbd>B</kbd></span>
            </p>
        </div>`;
    el.addEventListener('mousedown', (event) => {
        if (event.target === el) closeQuickSwitcher();
    });
    const input = el.querySelector('.switcher-input');
    input.addEventListener('input', () => {
        switcherAt = 0;
        switcherRender();
    });
    input.addEventListener('keydown', switcherKey);
    el.querySelector('.switcher-list').addEventListener('click', (event) => {
        const row = event.target.closest('[data-switcher-row]');
        if (row) switcherChoose(Number(row.dataset.switcherRow));
    });
    document.body.appendChild(el);
    return el;
}

function openQuickSwitcher() {
    if (switcherIsOpen() || !getAuthToken()) return;
    switcherEl = switcherEl || switcherBuild();
    switcherFocusBefore = document.activeElement;
    switcherList = switcherKeptList() || switcherList;
    switcherAt = 0;
    switcherEl.hidden = false;
    const input = switcherEl.querySelector('.switcher-input');
    input.value = '';
    switcherRender();
    input.focus();
    switcherLoadCovers();
    switcherRefresh();
}

function closeQuickSwitcher() {
    if (!switcherIsOpen()) return;
    switcherEl.hidden = true;
    if (switcherFocusBefore && switcherFocusBefore.focus) switcherFocusBefore.focus();
}

// The rows for what is typed: projects in the order they were last opened,
// series whose name matches, and a new project with that name
function switcherFind(query) {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const has = (text) => words.every(word => text.toLowerCase().includes(word));
    const here = Number((window.location.pathname.match(/^\/storyboards\/(\d+)/) || [])[1]);
    const projects = switcherList.storyboards
        .filter(sb => !sb.archived_at && sb.id !== here)
        .filter(sb => has([sb.title, sb.series, ...(sb.tags || [])].filter(Boolean).join(' ')))
        .slice(0, SWITCHER_ROWS)
        .map(sb => ({ kind: 'project', project: sb }));
    const series = !words.length ? [] : switcherList.folders
        .filter(folder => folder.parent_folder_id == null && folder.kind === 'series' && has(folder.name))
        .slice(0, 3)
        .map(folder => ({ kind: 'series', folder }));
    const make = query.trim() ? [{ kind: 'new', title: query.trim() }] : [];
    return [...projects, ...series, ...make];
}

function switcherCover(sb) {
    const colour = sb.series_colour || (sb.id % 8) + 1;
    const picture = typeof coverPictureHTML === 'function' && typeof shotThumbnailSvg === 'function' ? coverPictureHTML(sb) : '';
    return `<span class="switcher-cover scene-colour-${colour}" aria-hidden="true">${picture}</span>`;
}

function switcherStage(sb) {
    if (typeof stageChipText === 'function') return stageChipText(sb);
    return sb.stage ? sb.stage[0].toUpperCase() + sb.stage.slice(1) : 'Script';
}

function switcherRowHTML(row, index) {
    const chosen = index === switcherAt;
    const open = `<div class="switcher-row${chosen ? ' is-chosen' : ''}" role="option" id="switcher-row-${index}" data-switcher-row="${index}" aria-selected="${chosen}">`;
    if (row.kind === 'project') {
        const sb = row.project;
        return `${open}${switcherCover(sb)}
            <span class="switcher-text"><strong>${switcherEscape(sb.title)}</strong>
            <span class="switcher-note">${switcherEscape([sb.series, switcherStage(sb)].filter(Boolean).join(', '))}</span></span></div>`;
    }
    if (row.kind === 'series') {
        const count = switcherList.storyboards.filter(sb => sb.series === row.folder.name && !sb.archived_at).length;
        return `${open}<span class="switcher-cover"><span class="series-dot scene-colour-${row.folder.colour || 1}" aria-hidden="true"></span></span>
            <span class="switcher-text"><strong>${switcherEscape(row.folder.name)}</strong>
            <span class="switcher-note">${countOf(count, 'project')} in this series</span></span></div>`;
    }
    return `${open}<span class="switcher-cover"><i class="bi bi-plus-lg" aria-hidden="true"></i></span>
        <span class="switcher-text"><strong>New project called “${switcherEscape(row.title)}”</strong></span></div>`;
}

function switcherRender(problem = '') {
    const input = switcherEl.querySelector('.switcher-input');
    const list = switcherEl.querySelector('.switcher-list');
    switcherRows = switcherFind(input.value);
    switcherAt = Math.min(switcherAt, Math.max(switcherRows.length - 1, 0));
    const heads = { project: 'Projects', series: 'Series', new: 'Do' };
    let html = '';
    switcherRows.forEach((row, index) => {
        if (index === 0 || switcherRows[index - 1].kind !== row.kind) {
            html += `<p class="switcher-head" role="presentation">${heads[row.kind]}</p>`;
        }
        html += switcherRowHTML(row, index);
    });
    list.innerHTML = html || `<p class="switcher-empty">${switcherEscape(problem || 'No projects yet. Type a name to start one.')}</p>`;
    if (switcherRows.length) input.setAttribute('aria-activedescendant', `switcher-row-${switcherAt}`);
    else input.removeAttribute('aria-activedescendant');
    list.querySelector('.is-chosen')?.scrollIntoView?.({ block: 'nearest' });
}

function switcherKey(event) {
    if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeQuickSwitcher();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        if (!switcherRows.length) return;
        const step = event.key === 'ArrowDown' ? 1 : -1;
        switcherAt = (switcherAt + step + switcherRows.length) % switcherRows.length;
        switcherRender();
    } else if (event.key === 'Enter') {
        event.preventDefault();
        switcherChoose(switcherAt);
    } else if (event.key === 'Tab') {
        // The field is the only stop in the panel
        event.preventDefault();
    }
}

async function switcherChoose(index) {
    const row = switcherRows[index];
    if (!row || switcherBusy) return;
    if (row.kind === 'project') {
        switcherGo(`/storyboards/${row.project.id}`);
    } else if (row.kind === 'series') {
        try {
            const prefs = JSON.parse(localStorage.getItem(SWITCHER_PREFS_KEY)) || {};
            localStorage.setItem(SWITCHER_PREFS_KEY, JSON.stringify({ ...prefs, selectedFolder: row.folder.id }));
        } catch (error) {
            // The projects page opens where it was left
        }
        switcherGo('/storyboards');
    } else {
        switcherBusy = true;
        try {
            const made = await apiRequest('/api/storyboards', { method: 'POST', body: JSON.stringify({ title: row.title }) });
            switcherGo(`/storyboards/${made.id}?start=1`);
        } catch (error) {
            switcherBusy = false;
            closeQuickSwitcher();
            showFlashMessage(`Couldn't start "${row.title}". ${error.message}`, 'danger');
        }
    }
}

// B opens it from anywhere, unless something is being typed or a dialog is open
document.addEventListener('keydown', (event) => {
    if (event.key.toLowerCase() !== 'b' || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target.closest?.('input, textarea, select, [contenteditable="true"], [contenteditable=""]')) return;
    if (document.querySelector('.modal.show') || switcherIsOpen()) return;
    event.preventDefault();
    openQuickSwitcher();
});

document.getElementById('quick-switcher-button')?.addEventListener('click', openQuickSwitcher);
