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
const PROJECT_DRAG_TYPE = 'application/x-filmcolab-project';
const FOLDER_DRAG_TYPE = 'application/x-filmcolab-folder';
const SERIES_COLOURS = 8;

let folders = [];
let selectedFolder = HOME; // HOME, ALL_PROJECTS, SHARED_PROJECTS or a folder id
let folderPanelCollapsed = false;

// Remember the selected folder and whether the panel is collapsed
function readFolderPrefs() {
    try {
        const prefs = JSON.parse(localStorage.getItem(FOLDER_PREFS_KEY)) || {};
        selectedFolder = prefs.selectedFolder ?? HOME;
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

// Projects the user owns that sit directly in this folder (null: the root)
function ownedProjectsIn(folderId) {
    return storyboards.filter(sb => canManageProject(sb) && (sb.folder_id ?? null) === folderId);
}

function sharedProjects() {
    return storyboards.filter(sb => !canManageProject(sb));
}

// The projects the card grid shows for the selected tree node
function visibleStoryboards() {
    if (selectedFolder === HOME || selectedFolder === ALL_PROJECTS) return storyboards;
    if (selectedFolder === SHARED_PROJECTS) return sharedProjects();
    return ownedProjectsIn(selectedFolder);
}

function selectedFolderName() {
    if (selectedFolder === HOME) return 'Home';
    if (selectedFolder === ALL_PROJECTS) return 'All projects';
    if (selectedFolder === SHARED_PROJECTS) return 'Shared with me';
    return findFolder(selectedFolder)?.name ?? 'All projects';
}

function selectFolder(key) {
    selectedFolder = key;
    saveFolderPrefs();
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
            ${folderRowHTML({ key: ALL_PROJECTS, icon: 'bi-collection', name: 'All projects', count: storyboards.length, dropTarget: true })}
            <ul role="group" class="folder-group" data-parent="">
                ${folderBranchHTML(null)}
            </ul>
        </li>
        ${shared.length ? `
        <li role="treeitem" aria-expanded="true">
            ${folderRowHTML({ key: SHARED_PROJECTS, icon: 'bi-people', name: 'Shared with me', count: shared.length })}
        </li>` : ''}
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
             onkeydown="if (event.key === 'Enter' && event.target === this) selectFolder(${keyArg})"
             ${dropTarget ? `data-drop-folder="${folder ? folder.id : ''}"` : ''}
             ${folder ? `draggable="true" data-folder-id="${folder.id}"` : ''}>
            ${mark}
            <span class="folder-name">${escapeHtml(name)}</span>
            <span class="folder-count">${count}</span>
            ${folder ? `<span class="folder-actions">
                ${folder.parent_folder_id == null ? seriesMenuHTML(folder) : ''}
                <button class="btn btn-link p-0" onclick="event.stopPropagation(); startRenameFolder(${folder.id})" title="Rename ${word}" aria-label="Rename ${escapeHtml(folder.name)}"><i class="bi bi-pencil"></i></button>
                <button class="btn btn-link p-0 text-danger" onclick="event.stopPropagation(); confirmDeleteFolder(${folder.id})" title="Delete ${word}" aria-label="Delete ${escapeHtml(folder.name)}"><i class="bi bi-trash"></i></button>
            </span>` : ''}
        </div>
    `;
}

// A click on a row selects it, unless it was on one of the row's own buttons or menus
function folderRowClicked(event, key) {
    if (event.target.closest('.folder-actions')) return;
    selectFolder(key);
}

// A top-level folder's menu: the series' colour, and series or plain folder
function seriesMenuHTML(folder) {
    const series = isSeries(folder);
    const swatches = Array.from({ length: SERIES_COLOURS }, (_, i) => i + 1).map(colour => `
        <button type="button" class="series-swatch scene-colour-${colour}" onclick="setSeriesColour(${folder.id}, ${colour})"
                aria-pressed="${folder.colour === colour}" title="Colour ${colour}" aria-label="Colour ${colour}"></button>`).join('');
    return `
        <span class="dropdown">
            <button class="btn btn-link p-0" data-bs-toggle="dropdown" aria-expanded="false"
                    title="Colour and kind" aria-label="Colour and kind of ${escapeHtml(folder.name)}"><i class="bi bi-palette"></i></button>
            <span class="dropdown-menu series-menu">
                ${series ? `<span class="series-swatches" role="group" aria-label="Series colour">${swatches}</span>` : ''}
                <button type="button" class="dropdown-item" onclick="setFolderKind(${folder.id}, '${series ? 'folder' : 'series'}')">
                    <i class="bi ${series ? 'bi-folder' : 'bi-collection-play'}" aria-hidden="true"></i>
                    ${series ? 'Make it a plain folder' : 'Make it a series'}
                </button>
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

function confirmDeleteFolder(id) {
    const modalEl = document.getElementById('deleteFolderModal');
    document.getElementById('delete-folder-name').textContent = findFolder(id).name;
    document.getElementById('delete-folder-confirm').onclick = async () => {
        try {
            await apiRequest(`/api/folders/${id}`, { method: 'DELETE' });
            bootstrap.Modal.getOrCreateInstance(modalEl).hide();
            showFlashMessage('Folder deleted. Its projects are back in All projects.', 'success');
            await loadStoryboards();
        } catch (error) {
            showFlashMessage(error.message, 'danger');
        }
    };
    bootstrap.Modal.getOrCreateInstance(modalEl).show();
}

// ---- Moving projects and folders ----

// The tile moves at once; the server is told behind it (issue #473)
async function moveProject(projectId, folderId) {
    const sb = storyboards.find(s => s.id === projectId);
    if (!sb || (sb.folder_id ?? null) === folderId) return;
    const before = { folder_id: sb.folder_id ?? null, series: sb.series ?? null };
    const show = ({ folder_id, series }) => {
        sb.folder_id = folder_id;
        sb.series = series;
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
    tree.addEventListener('dragover', (event) => {
        const row = event.target.closest('[data-drop-folder]');
        if (!row) return;
        event.preventDefault();
        row.classList.add('drop-hover');
    });
    tree.addEventListener('dragleave', (event) => {
        event.target.closest?.('[data-drop-folder]')?.classList.remove('drop-hover');
    });
    tree.addEventListener('drop', (event) => {
        const row = event.target.closest('[data-drop-folder]');
        if (!row) return;
        event.preventDefault();
        row.classList.remove('drop-hover');
        handleFolderDrop(row.dataset.dropFolder, event.dataTransfer);
    });
}

function handleFolderDrop(dropFolder, dataTransfer) {
    const target = dropFolder === '' ? null : Number(dropFolder);
    const projectId = dataTransfer.getData(PROJECT_DRAG_TYPE);
    const folderId = dataTransfer.getData(FOLDER_DRAG_TYPE);
    if (projectId) return moveProject(Number(projectId), target);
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
