// Series and folders on the project chooser: a tree of the user's folders in
// a left-hand panel. Selecting one filters the project tiles. Projects move by
// dragging a tile onto a row, or with Move to series or folder.
//
// A top-level folder is a series unless it was made a plain folder; a folder
// inside a series is a season. A series has a colour that tints its covers,
// and gives its name to the Series field of the projects in it (issue #480).
//
// Folders belong to the user; only projects they own can be filed. Projects
// shared with them are listed under "Shared with me".

const FOLDER_PREFS_KEY = 'project_chooser_prefs';
// Home shows what you pinned and opened last, then everything else (issue #478)
const HOME = 'home';
const ALL_PROJECTS = 'all';
const SHARED_PROJECTS = 'shared';
// Archived projects have a row of their own, loaded when it is first opened (issue #483)
const ARCHIVE = 'archive';
const PROJECT_DRAG_TYPE = 'application/x-filmcolab-project';
const FOLDER_DRAG_TYPE = 'application/x-filmcolab-folder';
const SERIES_COLOURS = 8;

let folders = [];
let selectedFolder = HOME; // HOME, ALL_PROJECTS, SHARED_PROJECTS or a folder id
let folderPanelCollapsed = false;
// When a drag last ended on the rail, so the shelf it left does not also reorder (issue #482)
let railDropAt = 0;

// Remember the selected folder and whether the panel is collapsed
function readFolderPrefs() {
    try {
        const prefs = JSON.parse(localStorage.getItem(FOLDER_PREFS_KEY)) || {};
        selectedFolder = prefs.selectedFolder ?? HOME;
        if (selectedFolder === ARCHIVE) showArchived = true;
        folderPanelCollapsed = Boolean(prefs.collapsed);
    } catch (e) {
        // Missing or unreadable: defaults
    }
}

function saveFolderPrefs() {
    try {
        localStorage.setItem(FOLDER_PREFS_KEY, JSON.stringify({ selectedFolder, collapsed: folderPanelCollapsed }));
    } catch (e) {
        console.warn('Could not save folder preferences:', e);
    }
}

async function loadFolders() {
    const response = await apiRequest('/api/folders');
    folders = response?.folders || [];
    if (typeof selectedFolder === 'number' && !findFolder(selectedFolder)) {
        selectedFolder = ALL_PROJECTS;
    }
}

function findFolder(id) {
    return folders.find(f => f.id === id);
}

function childFolders(parentId) {
    return folders
        .filter(f => f.parent_folder_id === parentId)
        .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name));
}

function isSeries(folder) {
    return Boolean(folder) && folder.parent_folder_id == null && folder.kind === 'series';
}

// The series a folder is, or sits in; null in a plain folder or at the root
function seriesOfFolder(folderId) {
    let folder = findFolder(folderId);
    for (let depth = 0; folder && folder.parent_folder_id != null && depth < 50; depth++) {
        folder = findFolder(folder.parent_folder_id);
    }
    return isSeries(folder) ? folder : null;
}

// "series", "season" or "folder": what to call this one
function folderWord(folder) {
    if (isSeries(folder)) return 'series';
    return seriesOfFolder(folder?.id) ? 'season' : 'folder';
}

// What a new one made now would be: inside the selected folder, or at the top
function newFolderWord() {
    const parent = typeof selectedFolder === 'number' ? findFolder(selectedFolder) : null;
    if (!parent) return 'series';
    return isSeries(parent) ? 'season' : 'folder';
}

// A filed project carries its series' name and colour. A project in `left`
// (ids that were in a series before a change) loses the name on leaving.
function followFolders(left = new Set()) {
    storyboards.filter(canManageProject).forEach(sb => {
        const series = seriesOfFolder(sb.folder_id);
        if (series) sb.series = series.name;
        else if (left.has(sb.id)) sb.series = null;
        sb.series_colour = series ? series.colour : null;
    });
}

function projectsInSeries() {
    return new Set(storyboards.filter(sb => canManageProject(sb) && seriesOfFolder(sb.folder_id)).map(sb => sb.id));
}

// Everything but the archive
function liveProjects() {
    return storyboards.filter(sb => !sb.archived_at);
}

function archivedProjects() {
    return storyboards.filter(sb => sb.archived_at);
}

// Projects the user owns that sit directly in this folder (null: the root)
function ownedProjectsIn(folderId) {
    return liveProjects().filter(sb => canManageProject(sb) && (sb.folder_id ?? null) === folderId);
}

function sharedProjects() {
    return liveProjects().filter(sb => !canManageProject(sb));
}

// The projects the card grid shows for the selected tree node
function visibleStoryboards() {
    if (selectedFolder === ARCHIVE) return archivedProjects();
    if (selectedFolder === HOME || selectedFolder === ALL_PROJECTS) return liveProjects();
    if (selectedFolder === SHARED_PROJECTS) return sharedProjects();
    return ownedProjectsIn(selectedFolder);
}

function selectedFolderName() {
    if (selectedFolder === HOME) return 'Home';
    if (selectedFolder === ARCHIVE) return 'Archive';
    if (selectedFolder === ALL_PROJECTS) return 'All projects';
    if (selectedFolder === SHARED_PROJECTS) return 'Shared with me';
    return findFolder(selectedFolder)?.name ?? 'All projects';
}

function selectFolder(key) {
    selectedFolder = key;
    saveFolderPrefs();
    // The archive is fetched the first time it is opened
    if (key === ARCHIVE && !showArchived) {
        showArchived = true;
        loadStoryboards();
    }
    renderFolderTree();
    renderStoryboards();
}

// ---- Tree rendering ----

function renderFolderTree() {
    const tree = document.getElementById('folder-tree');
    const shared = sharedProjects();
    tree.innerHTML = `
        <li role="treeitem">
            ${folderRowHTML({ key: HOME, icon: 'bi-house', name: 'Home', count: '' })}
        </li>
        <li role="treeitem" aria-expanded="true">
            ${folderRowHTML({ key: ALL_PROJECTS, icon: 'bi-collection', name: 'All projects', count: liveProjects().length, dropTarget: true })}
            <ul role="group" class="folder-group" data-parent="">
                ${folderBranchHTML(null)}
            </ul>
        </li>
        ${shared.length ? `
        <li role="treeitem" aria-expanded="true">
            ${folderRowHTML({ key: SHARED_PROJECTS, icon: 'bi-people', name: 'Shared with me', count: shared.length })}
        </li>` : ''}
        <li role="treeitem">
            ${folderRowHTML({ key: ARCHIVE, icon: 'bi-archive', name: 'Archive', count: showArchived ? archivedProjects().length : '' })}
        </li>
    `;
    showNewFolderWord();
}

// The button makes a series, a season in the selected series, or a folder in a plain folder
function showNewFolderWord() {
    const label = document.getElementById('new-folder-label');
    if (label) label.textContent = `New ${newFolderWord()}`;
}

function folderBranchHTML(parentId) {
    return childFolders(parentId).map(folder => `
        <li role="treeitem" aria-expanded="true" data-folder-node="${folder.id}">
            ${folderRowHTML({
                key: folder.id, icon: isSeries(folder) ? null : 'bi-folder', name: folder.name,
                count: ownedProjectsIn(folder.id).length, dropTarget: true, folder,
            })}
            <ul role="group" class="folder-group" data-parent="${folder.id}">
                ${folderBranchHTML(folder.id)}
            </ul>
        </li>
    `).join('');
}

function folderRowHTML({ key, icon, name, count, dropTarget = false, folder = null }) {
    const active = key === selectedFolder ? ' active' : '';
    const keyArg = typeof key === 'number' ? key : `'${key}'`;
    const word = folderWord(folder);
    const mark = icon
        ? `<i class="bi ${icon}"></i>`
        : `<span class="series-dot scene-colour-${folder.colour || 1}" aria-hidden="true"></span>`;
    return `
        <div class="folder-row${active}" tabindex="0" data-folder-key="${key}" onclick="folderRowClicked(event, ${keyArg})"
             onkeydown="folderRowKey(event, ${keyArg})"${folder ? ` ondblclick="folderRowDoubleClicked(event, ${folder.id})"` : ''}
             ${dropTarget ? `data-drop-folder="${folder ? folder.id : ''}"` : ''}
             ${folder ? `draggable="true" data-folder-id="${folder.id}"` : ''}>
            ${mark}
            <span class="folder-name">${escapeHtml(name)}</span>
            <span class="folder-count">${count}</span>
            ${folder ? `<span class="folder-actions">
                ${folderMenuHTML(folder)}
                <button class="btn btn-link p-0" onclick="event.stopPropagation(); startRenameFolder(${folder.id})" title="Rename ${word}" aria-label="Rename ${escapeHtml(folder.name)}"><i class="bi bi-pencil"></i></button>
                <button class="btn btn-link p-0 text-danger" onclick="event.stopPropagation(); deleteFolder(${folder.id})" title="Delete ${word}" aria-label="Delete ${escapeHtml(folder.name)}"><i class="bi bi-trash"></i></button>
            </span>` : ''}
        </div>
    `;
}

// A click on a row selects it, unless it was on one of the row's own buttons or menus
function folderRowClicked(event, key) {
    if (event.target.closest('.folder-actions')) return;
    selectFolder(key);
}

// Double-click renames (issue #481)
function folderRowDoubleClicked(event, id) {
    if (event.target.closest('.folder-actions, input')) return;
    startRenameFolder(id);
}

// Keys on a focused row: Enter opens it, F2 renames, Delete deletes with
// Undo, Alt and the up or down arrow moves it among its neighbours
function folderRowKey(event, key) {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter') return selectFolder(key);
    if (typeof key !== 'number') return undefined;
    if (event.key === 'F2') return startRenameFolder(key);
    if (event.key === 'Delete') return deleteFolder(key);
    if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        event.preventDefault();
        return moveFolderBy(key, event.key === 'ArrowUp' ? -1 : 1);
    }
    return undefined;
}

// A row's menu: moving it up or down, and for a top-level one the series'
// colour and whether it is a series or a plain folder
function folderMenuHTML(folder) {
    const series = isSeries(folder);
    const top = folder.parent_folder_id == null;
    const siblings = childFolders(folder.parent_folder_id);
    const place = siblings.findIndex(f => f.id === folder.id);
    const item = (action, icon, text, off = false) => `
                <button type="button" class="dropdown-item" onclick="${action}"${off ? ' disabled' : ''}>
                    <i class="bi ${icon}" aria-hidden="true"></i>
                    ${text}
                </button>`;
    const swatches = Array.from({ length: SERIES_COLOURS }, (_, i) => i + 1).map(colour => `
        <button type="button" class="series-swatch scene-colour-${colour}" onclick="setSeriesColour(${folder.id}, ${colour})"
                aria-pressed="${folder.colour === colour}" title="Colour ${colour}" aria-label="Colour ${colour}"></button>`).join('');
    return `
        <span class="dropdown">
            <button class="btn btn-link p-0" data-bs-toggle="dropdown" aria-expanded="false"
                    title="More" aria-label="More for ${escapeHtml(folder.name)}"><i class="bi bi-three-dots"></i></button>
            <span class="dropdown-menu series-menu">
                ${series ? `<span class="series-swatches" role="group" aria-label="Series colour">${swatches}</span>` : ''}
                ${top ? item(`setFolderKind(${folder.id}, '${series ? 'folder' : 'series'}')`,
                    series ? 'bi-folder' : 'bi-collection-play', series ? 'Make it a plain folder' : 'Make it a series') : ''}
                ${item(`moveFolderBy(${folder.id}, -1)`, 'bi-arrow-up', 'Move up', place === 0)}
                ${item(`moveFolderBy(${folder.id}, 1)`, 'bi-arrow-down', 'Move down', place === siblings.length - 1)}
            </span>
        </span>`;
}

// The covers change colour at once; the server is told behind it
function setSeriesColour(id, colour) {
    return changeFolder(id, { colour });
}

// A plain folder holds projects without naming a series for them
function setFolderKind(id, kind) {
    return changeFolder(id, { kind });
}

// Change a folder on the page first, and put it back if the server says no
async function changeFolder(id, changes) {
    const folder = findFolder(id);
    if (!folder) return;
    const before = { ...folder };
    const show = (values, left) => {
        Object.assign(folder, values);
        followFolders(left);
        refreshProjects();
    };
    // A series made plain leaves its name on its videos as typed text
    show(changes, 'kind' in changes ? new Set() : projectsInSeries());
    try {
        Object.assign(folder, await apiRequest(`/api/folders/${id}`, { method: 'PUT', body: JSON.stringify(changes) }));
        followFolders();
        refreshProjects();
    } catch (error) {
        show(before);
        showFlashMessage(`Couldn't change "${folder.name}". ${error.message}`, 'danger');
    }
}

// ---- Creating, renaming and deleting folders ----

// An inline name field: Enter saves, Escape or leaving the field cancels
function inlineNameInput(initial, onSave) {
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'form-control form-control-sm folder-name-input';
    input.maxLength = 255;
    input.value = initial;
    let done = false;
    const finish = async (save) => {
        if (done) return;
        done = true;
        const name = input.value.trim();
        if (save && name && name !== initial) {
            await onSave(name);
        } else {
            renderFolderTree();
        }
    };
    input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') finish(true);
        if (event.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
    return input;
}

// A new one goes inside the selected folder, or at the top level as a series
function startNewFolder() {
    if (folderPanelCollapsed) toggleFolderPanel();
    const parentId = typeof selectedFolder === 'number' ? selectedFolder : null;
    const group = document.querySelector(`#folder-tree .folder-group[data-parent="${parentId ?? ''}"]`);
    const item = document.createElement('li');
    const input = inlineNameInput('', (name) => createFolder(name, parentId));
    input.placeholder = `Name the ${newFolderWord()}`;
    input.setAttribute('aria-label', `Name the ${newFolderWord()}`);
    item.appendChild(input);
    group.prepend(item);
    input.focus();
}

async function createFolder(name, parentId) {
    try {
        const folder = await apiRequest('/api/folders', {
            method: 'POST',
            body: JSON.stringify({ name, parent_folder_id: parentId })
        });
        folders.push(folder);
    } catch (error) {
        showFlashMessage(error.message, 'danger');
    }
    renderFolderTree();
}

function startRenameFolder(id) {
    const folder = findFolder(id);
    const nameEl = document.querySelector(`.folder-row[data-folder-id="${id}"] .folder-name`);
    const input = inlineNameInput(folder.name, (name) => updateFolder(id, { name }));
    nameEl.replaceWith(input);
    input.focus();
    input.select();
}

async function updateFolder(id, changes) {
    const left = projectsInSeries();
    try {
        Object.assign(findFolder(id), await apiRequest(`/api/folders/${id}`, {
            method: 'PUT',
            body: JSON.stringify(changes)
        }));
        followFolders(left);
    } catch (error) {
        showFlashMessage(error.message, 'danger');
    }
    renderFolderTree();
    renderStoryboards();
}

// The folder and every folder inside it
function folderWithDescendants(id) {
    const found = [];
    const collect = (folderId) => {
        const folder = findFolder(folderId);
        if (!folder || found.includes(folder)) return;
        found.push(folder);
        folders.filter(f => f.parent_folder_id === folderId).forEach(f => collect(f.id));
    };
    collect(id);
    return found;
}

// Delete at once with Undo (issue #481). No project is deleted: the ones
// inside go back to All projects, and the server is told when Undo runs out.
function deleteFolder(id) {
    const folder = findFolder(id);
    if (!folder) return undefined;
    const word = folderWord(folder);
    const gone = folderWithDescendants(id);
    const goneIds = new Set(gone.map(f => f.id));
    const allFolders = folders.slice();
    const moved = storyboards.filter(sb => goneIds.has(sb.folder_id)).map(sb => [sb, sb.folder_id]);
    const wasSelected = selectedFolder;

    folders = folders.filter(f => !goneIds.has(f.id));
    moved.forEach(([sb]) => { sb.folder_id = null; });
    if (goneIds.has(selectedFolder)) selectedFolder = ALL_PROJECTS;
    followFolders();
    refreshProjects();

    const putBack = () => {
        folders = allFolders;
        moved.forEach(([sb, folderId]) => { sb.folder_id = folderId; });
        selectedFolder = wasSelected;
        followFolders();
        refreshProjects();
    };
    const where = moved.length ? ` Its ${countOf(moved.length, 'project')} ${moved.length === 1 ? 'is' : 'are'} in All projects.` : '';
    const sentence = `${word[0].toUpperCase()}${word.slice(1)} "${folder.name}" deleted.${where}`;
    return showUndoToast(sentence, {
        undo: putBack,
        commit: async () => {
            try {
                await apiRequest(`/api/folders/${id}`, { method: 'DELETE', keepalive: true });
            } catch (error) {
                putBack();
                showFlashMessage(`Couldn't delete "${folder.name}". ${error.message}`, 'danger');
            }
        },
    });
}

// ---- Moving projects and folders ----

// The tile moves at once; the server is told behind it (issue #473)
async function moveProject(projectId, folderId) {
    const sb = storyboards.find(s => s.id === projectId);
    if (!sb || (sb.folder_id ?? null) === folderId) return;
    const before = { folder_id: sb.folder_id ?? null, series: sb.series ?? null, series_position: sb.series_position ?? null };
    const show = ({ folder_id, series, series_position = null }) => {
        sb.folder_id = folder_id;
        sb.series = series;
        // Last in the folder it joins, until it is placed (issue #482)
        sb.series_position = series_position;
        followFolders();
        refreshProjects();
    };
    // Into a series it takes the series' name; out of one it loses it
    show({ folder_id: folderId, series: seriesOfFolder(before.folder_id) ? null : before.series });
    try {
        await apiRequest(`/api/storyboards/${projectId}`, {
            method: 'PUT',
            body: JSON.stringify({ folder_id: folderId })
        });
    } catch (error) {
        show(before);
        showFlashMessage(`Couldn't move "${sb.title}". ${error.message}`, 'danger');
    }
}

function moveFolder(folderId, parentId) {
    if (folderId === parentId || findFolder(folderId).parent_folder_id === parentId) return;
    return updateFolder(folderId, { parent_folder_id: parentId });
}

// Would putting this folder under that parent put it inside itself?
function isInsideFolder(parentId, folderId) {
    for (let id = parentId, depth = 0; id != null && depth < 50; depth++) {
        if (id === folderId) return true;
        id = findFolder(id)?.parent_folder_id ?? null;
    }
    return false;
}

// Show one parent's folders in this order at once, then tell the server.
// A folder from elsewhere moves in (issue #481).
async function orderFolders(parentId, ids) {
    const left = projectsInSeries();
    ids.forEach((id, position) => Object.assign(findFolder(id), { parent_folder_id: parentId, position }));
    followFolders(left);
    refreshProjects();
    try {
        await apiRequest('/api/folders/order', {
            method: 'PUT',
            body: JSON.stringify({ parent_folder_id: parentId, folder_ids: ids })
        });
    } catch (error) {
        showFlashMessage(`Couldn't reorder. ${error.message}`, 'danger');
        await loadFolders();
        followFolders();
        refreshProjects();
    }
}

// Drop a folder just before or after another: same parent, that place
function placeFolder(folderId, targetId, side) {
    const target = findFolder(targetId);
    if (!target || folderId === targetId || isInsideFolder(target.parent_folder_id, folderId)) return undefined;
    const ids = childFolders(target.parent_folder_id).map(f => f.id).filter(id => id !== folderId);
    ids.splice(ids.indexOf(targetId) + (side === 'after' ? 1 : 0), 0, folderId);
    return orderFolders(target.parent_folder_id, ids);
}

// Move up or Move down in a row's menu, and Alt with an arrow key
async function moveFolderBy(folderId, step) {
    const folder = findFolder(folderId);
    const ids = childFolders(folder.parent_folder_id).map(f => f.id);
    const from = ids.indexOf(folderId);
    const to = from + step;
    if (to < 0 || to >= ids.length) return;
    ids.splice(to, 0, ...ids.splice(from, 1));
    const ordering = orderFolders(folder.parent_folder_id, ids);
    document.querySelector(`.folder-row[data-folder-id="${folderId}"]`)?.focus();
    await ordering;
}

// Folder choices for Move to folder, indented to show nesting
function folderOptionsHTML(parentId = null, depth = 0) {
    return childFolders(parentId).map(f =>
        `<option value="${f.id}">${'  '.repeat(depth)}${escapeHtml(f.name)}</option>`
        + folderOptionsHTML(f.id, depth + 1)
    ).join('');
}

function openMoveProjectModal(projectId) {
    const sb = storyboards.find(s => s.id === projectId);
    const modalEl = document.getElementById('moveProjectModal');
    const select = document.getElementById('move-project-folder');
    document.getElementById('move-project-name').textContent = sb.title;
    select.innerHTML = '<option value="">No series or folder</option>' + folderOptionsHTML();
    select.value = sb.folder_id ?? '';
    document.getElementById('move-project-confirm').onclick = async () => {
        bootstrap.Modal.getOrCreateInstance(modalEl).hide();
        await moveProject(projectId, select.value === '' ? null : Number(select.value));
    };
    bootstrap.Modal.getOrCreateInstance(modalEl).show();
}

// Drag a project tile or a folder onto a folder row; dropping
// on All projects moves it to the top level
function setupFolderDragAndDrop() {
    document.addEventListener('dragstart', (event) => {
        const project = event.target.closest?.('[data-project-id]');
        const folder = event.target.closest?.('[data-folder-id]');
        if (project) {
            event.dataTransfer.setData(PROJECT_DRAG_TYPE, project.dataset.projectId);
        } else if (folder) {
            event.dataTransfer.setData(FOLDER_DRAG_TYPE, folder.dataset.folderId);
        }
    });
    const tree = document.getElementById('folder-tree');
    const marks = ['drop-hover', 'drop-before', 'drop-after'];
    tree.addEventListener('dragover', (event) => {
        const row = event.target.closest('[data-drop-folder]');
        if (!row) return;
        event.preventDefault();
        row.classList.remove(...marks);
        row.classList.add(`drop-${folderDropSide(row, event) || 'hover'}`);
    });
    tree.addEventListener('dragleave', (event) => {
        event.target.closest?.('[data-drop-folder]')?.classList.remove(...marks);
    });
    tree.addEventListener('drop', (event) => {
        const row = event.target.closest('[data-drop-folder]');
        if (!row) return;
        event.preventDefault();
        row.classList.remove(...marks);
        railDropAt = Date.now();
        handleFolderDrop(row.dataset.dropFolder, event.dataTransfer, folderDropSide(row, event));
    });
}

// A folder dragged over the top or bottom quarter of a folder's row goes
// before or after it; over the middle it goes inside. Projects always go inside.
function folderDropSide(row, event) {
    const dragged = [...(event.dataTransfer?.types || [])];
    if (!row.dataset.folderId || !dragged.includes(FOLDER_DRAG_TYPE)) return null;
    const box = row.getBoundingClientRect();
    if (!box.height) return null;
    const place = (event.clientY - box.top) / box.height;
    if (place < 0.25) return 'before';
    return place > 0.75 ? 'after' : null;
}

function handleFolderDrop(dropFolder, dataTransfer, side = null) {
    const target = dropFolder === '' ? null : Number(dropFolder);
    const projectId = dataTransfer.getData(PROJECT_DRAG_TYPE);
    const folderId = dataTransfer.getData(FOLDER_DRAG_TYPE);
    if (projectId) return moveProject(Number(projectId), target);
    if (folderId && side) return placeFolder(Number(folderId), target, side);
    if (folderId) return moveFolder(Number(folderId), target);
}

// ---- Panel ----

function toggleFolderPanel() {
    folderPanelCollapsed = !folderPanelCollapsed;
    saveFolderPrefs();
    applyFolderPanelState();
}

function applyFolderPanelState() {
    document.getElementById('chooser-layout').classList.toggle('folders-collapsed', folderPanelCollapsed);
    document.getElementById('folder-panel-toggle').setAttribute('aria-expanded', String(!folderPanelCollapsed));
}
