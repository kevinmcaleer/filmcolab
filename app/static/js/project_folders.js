// Folders on the project chooser: a tree of the user's folders and projects in
// a left-hand panel. Selecting a node filters the card grid. Projects move by
// dragging a card (or a tree entry) onto a folder, or with Move to folder.
//
// Folders belong to the user; only projects they own can be filed. Projects
// shared with them are listed under "Shared with me".

const FOLDER_PREFS_KEY = 'project_chooser_prefs';
const ALL_PROJECTS = 'all';
const SHARED_PROJECTS = 'shared';
const PROJECT_DRAG_TYPE = 'application/x-filmcolab-project';
const FOLDER_DRAG_TYPE = 'application/x-filmcolab-folder';

let folders = [];
let selectedFolder = ALL_PROJECTS; // ALL_PROJECTS, SHARED_PROJECTS or a folder id
let folderPanelCollapsed = false;

// Remember the selected folder and whether the panel is collapsed
function readFolderPrefs() {
    try {
        const prefs = JSON.parse(localStorage.getItem(FOLDER_PREFS_KEY)) || {};
        selectedFolder = prefs.selectedFolder ?? ALL_PROJECTS;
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

// Projects the user owns that sit directly in this folder (null: the root)
function ownedProjectsIn(folderId) {
    return storyboards.filter(sb => canManageProject(sb) && (sb.folder_id ?? null) === folderId);
}

function sharedProjects() {
    return storyboards.filter(sb => !canManageProject(sb));
}

// The projects the card grid shows for the selected tree node
function visibleStoryboards() {
    if (selectedFolder === ALL_PROJECTS) return storyboards;
    if (selectedFolder === SHARED_PROJECTS) return sharedProjects();
    return ownedProjectsIn(selectedFolder);
}

function selectedFolderName() {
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
        <li role="treeitem" aria-expanded="true">
            ${folderRowHTML({ key: ALL_PROJECTS, icon: 'bi-collection', name: 'All projects', count: storyboards.length, dropTarget: true })}
            <ul role="group" class="folder-group" data-parent="">
                ${folderBranchHTML(null)}
                ${ownedProjectsIn(null).map(projectLeafHTML).join('')}
            </ul>
        </li>
        ${shared.length ? `
        <li role="treeitem" aria-expanded="true">
            ${folderRowHTML({ key: SHARED_PROJECTS, icon: 'bi-people', name: 'Shared with me', count: shared.length })}
            <ul role="group" class="folder-group">${shared.map(projectLeafHTML).join('')}</ul>
        </li>` : ''}
    `;
}

function folderBranchHTML(parentId) {
    return childFolders(parentId).map(folder => `
        <li role="treeitem" aria-expanded="true" data-folder-node="${folder.id}">
            ${folderRowHTML({
                key: folder.id, icon: 'bi-folder', name: folder.name,
                count: ownedProjectsIn(folder.id).length, dropTarget: true, folder,
            })}
            <ul role="group" class="folder-group" data-parent="${folder.id}">
                ${folderBranchHTML(folder.id)}
                ${ownedProjectsIn(folder.id).map(projectLeafHTML).join('')}
            </ul>
        </li>
    `).join('');
}

function folderRowHTML({ key, icon, name, count, dropTarget = false, folder = null }) {
    const active = key === selectedFolder ? ' active' : '';
    const keyArg = typeof key === 'number' ? key : `'${key}'`;
    return `
        <div class="folder-row${active}" tabindex="0" onclick="selectFolder(${keyArg})"
             onkeydown="if (event.key === 'Enter') selectFolder(${keyArg})"
             ${dropTarget ? `data-drop-folder="${folder ? folder.id : ''}"` : ''}
             ${folder ? `draggable="true" data-folder-id="${folder.id}"` : ''}>
            <i class="bi ${icon}"></i>
            <span class="folder-name">${escapeHtml(name)}</span>
            <span class="folder-count">${count}</span>
            ${folder ? `<span class="folder-actions">
                <button class="btn btn-link btn-sm p-0" onclick="event.stopPropagation(); startRenameFolder(${folder.id})" title="Rename folder" aria-label="Rename ${escapeHtml(folder.name)}"><i class="bi bi-pencil"></i></button>
                <button class="btn btn-link btn-sm p-0 text-danger" onclick="event.stopPropagation(); confirmDeleteFolder(${folder.id})" title="Delete folder" aria-label="Delete ${escapeHtml(folder.name)}"><i class="bi bi-trash"></i></button>
            </span>` : ''}
        </div>
    `;
}

function projectLeafHTML(sb) {
    const drag = canManageProject(sb) ? ` draggable="true" data-project-id="${sb.id}"` : '';
    return `
        <li role="treeitem" class="project-leaf${sb.archived_at ? ' archived' : ''}">
            <a href="/storyboards/${sb.id}"${drag}><i class="bi bi-file-earmark-text"></i> ${escapeHtml(sb.title)}</a>
        </li>
    `;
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

// New folder goes inside the selected folder, or at the top level
function startNewFolder() {
    if (folderPanelCollapsed) toggleFolderPanel();
    const parentId = typeof selectedFolder === 'number' ? selectedFolder : null;
    const group = document.querySelector(`#folder-tree .folder-group[data-parent="${parentId ?? ''}"]`);
    const item = document.createElement('li');
    const input = inlineNameInput('', (name) => createFolder(name, parentId));
    input.placeholder = 'Folder name';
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
    try {
        Object.assign(findFolder(id), await apiRequest(`/api/folders/${id}`, {
            method: 'PUT',
            body: JSON.stringify(changes)
        }));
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
            showFlashMessage('Folder deleted; its projects are back in All projects', 'success');
            await loadStoryboards();
        } catch (error) {
            showFlashMessage(error.message, 'danger');
        }
    };
    bootstrap.Modal.getOrCreateInstance(modalEl).show();
}

// ---- Moving projects and folders ----

async function moveProject(projectId, folderId) {
    const sb = storyboards.find(s => s.id === projectId);
    if (!sb || (sb.folder_id ?? null) === folderId) return;
    try {
        const updated = await apiRequest(`/api/storyboards/${projectId}`, {
            method: 'PUT',
            body: JSON.stringify({ folder_id: folderId })
        });
        sb.folder_id = updated.folder_id;
    } catch (error) {
        showFlashMessage(error.message, 'danger');
    }
    renderFolderTree();
    renderStoryboards();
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
    select.innerHTML = '<option value="">All projects (no folder)</option>' + folderOptionsHTML();
    select.value = sb.folder_id ?? '';
    document.getElementById('move-project-confirm').onclick = async () => {
        bootstrap.Modal.getOrCreateInstance(modalEl).hide();
        await moveProject(projectId, select.value === '' ? null : Number(select.value));
    };
    bootstrap.Modal.getOrCreateInstance(modalEl).show();
}

// Drag a project (card or tree entry) or a folder onto a folder row; dropping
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
