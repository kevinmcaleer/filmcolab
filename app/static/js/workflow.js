// Workflow board (issue #197): every project in a column for its stage.
// Owners and editors drag a project to another column, or use Move to on its
// menu (the keyboard and touch way); viewers see the board only.

if (!requireAuth()) {
    throw new Error('Not authenticated');
}

const WORKFLOW_STAGES = [
    ['develop', 'Develop'], ['script', 'Script'], ['storyboard', 'Storyboard'], ['build', 'Build'], ['rehearse', 'Rehearse'],
    ['shoot', 'Shoot'], ['edit', 'Edit'], ['publish', 'Publish'], ['learn', 'Learn'],
];
const STAGE_NAMES = Object.fromEntries(WORKFLOW_STAGES);
const WORKFLOW_FORMAT_NAMES = {
    tutorial: 'Tutorial', review: 'Review', build: 'Build', explainer: 'Explainer',
    walkthrough: 'Walkthrough', showcase: 'Showcase', other: 'Other',
};
// The scene colours repeat after eight, as they do on the timeline
const WORKFLOW_SCENE_COLOURS = 8;
const WORKFLOW_PAGE_SIZE = 100;

let workflowProjects = [];
let workflowFolders = [];
const workflowFilter = { folder: '', format: '', series: '' };
// Archived projects are hidden unless Show archived is on
let workflowShowArchived = false;

document.addEventListener('DOMContentLoaded', loadWorkflow);

async function loadWorkflow() {
    try {
        const [list, folderList] = await Promise.all([
            apiRequest(`/api/storyboards?page_size=${WORKFLOW_PAGE_SIZE}${workflowShowArchived ? '&include_archived=true' : ''}`),
            apiRequest('/api/folders').catch(() => ({ folders: [] })),
        ]);
        workflowProjects = list.storyboards || [];
        workflowFolders = folderList?.folders || [];
        renderWorkflowFilters();
        renderWorkflow();
    } catch (error) {
        showFlashMessage("Couldn't load your projects. Check your connection and try again.", 'danger');
    } finally {
        document.getElementById('workflow-loading').hidden = true;
    }
}

function canMoveProject(project) {
    return project.role === 'owner' || project.role === 'editor';
}

// The folder and every folder inside it
function folderAndChildren(folderId) {
    const ids = new Set([folderId]);
    let added = true;
    while (added) {
        added = false;
        workflowFolders.forEach(folder => {
            if (ids.has(folder.parent_folder_id) && !ids.has(folder.id)) {
                ids.add(folder.id);
                added = true;
            }
        });
    }
    return ids;
}

function matchesWorkflowFilter(project) {
    if (workflowFilter.format && project.video_format !== workflowFilter.format) return false;
    if (workflowFilter.series && project.series !== workflowFilter.series) return false;
    if (workflowFilter.folder === 'shared') return project.role !== 'owner';
    if (workflowFilter.folder) return folderAndChildren(Number(workflowFilter.folder)).has(project.folder_id);
    return true;
}

function setWorkflowFilter(key, value) {
    workflowFilter[key] = value;
    renderWorkflow();
}

function fillWorkflowFilter(id, allLabel, values) {
    const select = document.getElementById(id);
    const option = (value, label) => Object.assign(document.createElement('option'), { value, textContent: label });
    select.replaceChildren(option('', allLabel), ...values.map(([value, label]) => option(value, label)));
    select.hidden = values.length === 0;
}

function renderWorkflowFilters() {
    const distinct = (values) => [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const folders = workflowFolders.map(folder => [String(folder.id), folder.name]);
    if (workflowProjects.some(p => p.role !== 'owner')) folders.push(['shared', 'Shared with me']);
    fillWorkflowFilter('workflow-filter-folder', 'All folders', folders);
    fillWorkflowFilter('workflow-filter-format', 'All formats',
        distinct(workflowProjects.map(p => p.video_format)).map(f => [f, WORKFLOW_FORMAT_NAMES[f] || f]));
    fillWorkflowFilter('workflow-filter-series', 'All series',
        distinct(workflowProjects.map(p => p.series)).map(s => [s, s]));
}

function workflowText(text) {
    return String(text ?? '').replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
}

// A strip with one block per scene, as on the project tiles
function workflowStrip(project) {
    const blocks = (project.scene_shots || []).slice(0, 24).map((shots, index) =>
        `<span class="workflow-strip-scene scene-colour-${(index % WORKFLOW_SCENE_COLOURS) + 1}" data-grow="${Math.max(shots, 1)}"></span>`);
    return `<div class="workflow-strip" aria-hidden="true">${blocks.join('')}</div>`;
}

// "4 of 9 shots filmed", "5 shots, 0:59" before filming, or "No shots yet"
function workflowProgress(project) {
    const shots = (project.scene_shots || []).reduce((sum, n) => sum + n, 0);
    if (!shots) return 'No shots yet';
    if (project.shots_filmed) return `${project.shots_filmed} of ${countOf(shots, 'shot')} filmed`;
    return `${countOf(shots, 'shot')}, ${formatTimecode(project.duration_seconds || 0)}`;
}

// Move to (owners and editors), and Archive or Unarchive (owners)
function moveMenuHTML(project) {
    const items = canMoveProject(project) ? WORKFLOW_STAGES.filter(([stage]) => stage !== project.stage
        && (stage !== 'build' || project.has_build_stage)).map(([stage, name]) =>
        `<li><button type="button" class="dropdown-item" onclick="moveProject(${project.id}, '${stage}')">${name}</button></li>`) : [];
    if (items.length) items.unshift('<li><h6 class="dropdown-header">Move to</h6></li>');
    if (project.role === 'owner') {
        if (items.length) items.push('<li><hr class="dropdown-divider"></li>');
        items.push(project.archived_at
            ? `<li><button type="button" class="dropdown-item" onclick="archiveProject(${project.id}, false)"><i class="bi bi-box-arrow-up" aria-hidden="true"></i> Unarchive</button></li>`
            : `<li><button type="button" class="dropdown-item" onclick="archiveProject(${project.id}, true)"><i class="bi bi-archive" aria-hidden="true"></i> Archive</button></li>`);
    }
    return `
        <div class="dropdown workflow-tile-menu">
            <button type="button" class="btn btn-light" data-bs-toggle="dropdown" aria-expanded="false"
                    data-bs-popper-config='{"strategy":"fixed"}'
                    title="Project menu" aria-label="Menu for ${workflowText(project.title)}">
                <i class="bi bi-three-dots"></i>
            </button>
            <ul class="dropdown-menu dropdown-menu-end">
                ${items.join('')}
            </ul>
        </div>`;
}

function workflowTileHTML(project) {
    const facts = [];
    if (project.video_format) facts.push(`<span class="workflow-tag">${workflowText(WORKFLOW_FORMAT_NAMES[project.video_format] || project.video_format)}</span>`);
    if (project.target_publish_date) facts.push(`<span class="workflow-date">Publish by ${workflowText(formatDate(`${project.target_publish_date}T00:00:00`))}</span>`);
    // The due date of the stage it is in, from the schedule (issue #459)
    if (project.stage_due && !project.archived_at) {
        const stageName = (WORKFLOW_STAGES.find(([key]) => key === project.stage) || [null, ''])[1];
        const due = workflowText(formatDate(`${project.stage_due}T00:00:00`));
        facts.push(project.stage_late
            ? `<span class="workflow-date late">${stageName} was due ${due}</span>`
            : `<span class="workflow-date">${stageName} due ${due}</span>`);
    }
    if (project.embargo_until) facts.push(`<span class="workflow-date"><i class="bi bi-hourglass-split" aria-hidden="true"></i> Embargo until ${workflowText(formatDate(project.embargo_until))}</span>`);
    if (project.archived_at) facts.unshift('<span class="workflow-tag">Archived</span>');
    // The title locked in the creative direction (issue #455)
    const workingTitle = project.working_title && project.working_title !== project.title
        ? `<p class="workflow-working-title" title="Working title, locked in the creative direction"><i class="bi bi-lock" aria-hidden="true"></i> ${workflowText(project.working_title)}</p>`
        : '';
    const movable = canMoveProject(project) && !project.archived_at;
    const menu = canMoveProject(project) || project.role === 'owner';
    return `
        <li class="workflow-tile${project.archived_at ? ' is-archived' : ''}" data-project-id="${project.id}" ${movable ? 'draggable="true"' : ''}>
            ${workflowStrip(project)}
            <div class="workflow-tile-body">
                <div class="workflow-tile-head">
                    <a class="workflow-tile-name" href="/storyboards/${project.id}">${workflowText(project.title)}</a>
                    ${menu ? moveMenuHTML(project) : ''}
                </div>
                ${workingTitle}
                ${facts.length ? `<div class="workflow-facts">${facts.join('')}</div>` : ''}
                <p class="workflow-progress">${workflowProgress(project)}</p>
                ${project.steps_total ? `<a class="workflow-steps-link" href="/storyboards/${project.id}/workflow">${project.steps_done} of ${countOf(project.steps_total, 'step')} done</a>` : ''}
            </div>
        </li>`;
}

function renderWorkflow() {
    const board = document.getElementById('workflow-board');
    const visible = workflowProjects.filter(matchesWorkflowFilter);
    const none = workflowProjects.length === 0;
    document.getElementById('workflow-empty').hidden = !none;
    document.getElementById('workflow-help').hidden = none || !workflowProjects.some(canMoveProject);
    board.hidden = none;
    document.getElementById('workflow-count').textContent = none ? '' :
        (visible.length === workflowProjects.length ? countOf(visible.length, 'project')
            : `${visible.length} of ${countOf(workflowProjects.length, 'project')}`);

    // The Build column (issue #460) only when a project has the stage or is in it
    const withBuild = workflowProjects.some(p => p.has_build_stage || p.stage === 'build');
    board.innerHTML = WORKFLOW_STAGES.filter(([stage]) => stage !== 'build' || withBuild).map(([stage, name]) => {
        const projects = visible.filter(p => (p.stage || 'script') === stage);
        return `
            <section class="workflow-column${projects.length ? '' : ' is-empty'}" data-stage="${stage}" aria-labelledby="stage-${stage}">
                <h2 class="workflow-column-title" id="stage-${stage}">${name} <span class="workflow-column-count">${projects.length}</span></h2>
                <ol class="workflow-list list-unstyled" data-stage="${stage}">
                    ${projects.map(workflowTileHTML).join('')}
                </ol>
            </section>`;
    }).join('');
    board.querySelectorAll('.workflow-strip-scene').forEach(block => { block.style.flexGrow = block.dataset.grow; });
}

// Move a project to a stage: the board changes at once and goes back if the server refuses
async function moveProject(projectId, stage) {
    const project = workflowProjects.find(p => p.id === projectId);
    if (!project || project.stage === stage) return;
    const previous = project.stage;
    project.stage = stage;
    renderWorkflow();
    try {
        await apiRequest(`/api/storyboards/${projectId}/stage`, { method: 'PUT', body: JSON.stringify({ stage }) });
        document.querySelector(`.workflow-tile[data-project-id="${projectId}"] .workflow-tile-name`)?.focus();
    } catch (error) {
        project.stage = previous;
        renderWorkflow();
        showFlashMessage(`Couldn't move "${project.title}" to ${STAGE_NAMES[stage]}. ${error.message}`, 'danger');
    }
}

// Archive hides a finished project from the board and the Projects page (it isn't deleted)
async function archiveProject(projectId, archived) {
    const project = workflowProjects.find(p => p.id === projectId);
    if (!project) return;
    try {
        const updated = await apiRequest(`/api/storyboards/${projectId}/${archived ? 'archive' : 'unarchive'}`, { method: 'POST' });
        project.archived_at = updated?.archived_at ?? (archived ? new Date().toISOString() : null);
        if (archived && !workflowShowArchived) workflowProjects = workflowProjects.filter(p => p.id !== projectId);
        renderWorkflow();
        showFlashMessage(archived
            ? `Archived "${project.title}". Turn on Show archived to see it or bring it back.`
            : `"${project.title}" is back on the board.`, 'success');
    } catch (error) {
        showFlashMessage(`Couldn't ${archived ? 'archive' : 'unarchive'} "${project.title}". ${error.message}`, 'danger');
    }
}

function toggleWorkflowArchived(show) {
    workflowShowArchived = Boolean(show);
    loadWorkflow();
}

// ---- dragging between columns ----

let draggedProjectId = null;

function handleWorkflowDragStart(event) {
    const tile = event.target.closest?.('.workflow-tile[draggable="true"]');
    if (!tile) return;
    draggedProjectId = Number(tile.dataset.projectId);
    tile.classList.add('is-dragging');
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', String(draggedProjectId));
}

function handleWorkflowDragOver(event) {
    const column = event.target.closest?.('.workflow-column');
    if (!column || draggedProjectId === null) return;
    event.preventDefault();
    document.querySelectorAll('.workflow-column.is-target').forEach(c => c !== column && c.classList.remove('is-target'));
    column.classList.add('is-target');
}

function handleWorkflowDrop(event) {
    const column = event.target.closest?.('.workflow-column');
    if (!column || draggedProjectId === null) return;
    event.preventDefault();
    const projectId = draggedProjectId;
    endWorkflowDrag();
    moveProject(projectId, column.dataset.stage);
}

function endWorkflowDrag() {
    draggedProjectId = null;
    document.querySelectorAll('.is-target, .is-dragging').forEach(el => el.classList.remove('is-target', 'is-dragging'));
}

const workflowBoard = document.getElementById('workflow-board');
workflowBoard.addEventListener('dragstart', handleWorkflowDragStart);
workflowBoard.addEventListener('dragover', handleWorkflowDragOver);
workflowBoard.addEventListener('drop', handleWorkflowDrop);
workflowBoard.addEventListener('dragend', endWorkflowDrag);
