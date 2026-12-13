// Workflow map (issue #198): one project's steps, left to right by stage, with
// who did each, when, and what it produced. Owners and editors tick steps,
// skip them, mark them waiting, and add a link or a note. Some steps complete
// themselves (read-through, all shots filmed, FCPXML exported, video linked).

if (!requireAuth()) {
    throw new Error('Not authenticated');
}

const mapStoryboardId = Number(document.getElementById('wmap').dataset.storyboardId);
const MAP_STAGES = [
    ['develop', 'Develop'], ['script', 'Script'], ['storyboard', 'Storyboard'], ['slides', 'Slides'], ['build', 'Build'], ['rehearse', 'Rehearse'],
    ['shoot', 'Shoot'], ['edit', 'Edit'], ['publish', 'Publish'], ['learn', 'Learn'],
];
// [status, label, icon, menu action]
const STEP_STATUSES = [
    ['todo', 'To do', 'bi-circle', 'Mark as to do'],
    ['running', 'Running', 'bi-arrow-repeat', 'Start'],
    ['waiting', 'Waiting for you', 'bi-hourglass-split', 'Waiting for me'],
    ['done', 'Done', 'bi-check-circle-fill', 'Mark done'],
    ['skipped', 'Skipped', 'bi-slash-circle', 'Skip'],
];
const STEP_STATUS = Object.fromEntries(STEP_STATUSES.map(([status, label, icon, action]) => [status, { label, icon, action }]));
const STEP_PAGE_NAMES = {
    project: 'Open the project', slides: 'Open the slides', teleprompter: 'Open the teleprompter', shoot: 'Open the shoot list',
    companion: 'Open the edit companion', videos: 'Open published videos',
};

const workflowMap = { project: null, steps: [], agentStepsHidden: 0 };

function mapText(text) {
    return String(text ?? '').replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
}

function canEditSteps() {
    return Boolean(workflowMap.project) && workflowMap.project.role !== 'viewer';
}

function isFinished(step) {
    return step.status === 'done' || step.status === 'skipped';
}

// Where a step happens in FilmColab, when the template says so
function stepPageURL(step) {
    const base = `/storyboards/${mapStoryboardId}`;
    return {
        project: base, slides: `${base}/slides`, teleprompter: `${base}/teleprompter`, shoot: `${base}/shoot`,
        companion: `${base}/companion`, videos: `${base}#videos`,
    }[step.page] || '';
}

// "Done by kev · Dec 9, 2026", "Running since Dec 8, 2026", "Waiting for you"
function stepMeta(step) {
    const status = STEP_STATUS[step.status] || STEP_STATUS.todo;
    if (isFinished(step)) {
        const who = step.done_by ? ` by ${step.done_by}` : '';
        const when = step.completed_at ? ` · ${formatDate(step.completed_at)}` : '';
        return `${status.label}${who}${when}`;
    }
    if (step.status === 'running' && step.started_at) return `Running since ${formatDate(step.started_at)}`;
    return status.label;
}

// What the step produced, or the page it happens on
function stepLinkHTML(step) {
    if (step.output_url) {
        const external = step.output_url.startsWith('https://');
        return `<a class="wmap-link" href="${mapText(step.output_url)}"${external ? ' target="_blank" rel="noopener"' : ''}>`
            + `<i class="bi bi-box-arrow-up-right" aria-hidden="true"></i> Open the result</a>`;
    }
    const page = stepPageURL(step);
    return page ? `<a class="wmap-link" href="${page}">${STEP_PAGE_NAMES[step.page]}</a>` : '';
}

function stepMenuHTML(step) {
    const item = (call, label, extra = '') =>
        `<li><button type="button" class="dropdown-item${extra}" onclick="${call}">${label}</button></li>`;
    const statuses = STEP_STATUSES.filter(([status]) => status !== step.status && status !== 'done')
        .map(([status, , , action]) => item(`setStepStatus(${step.id}, '${status}')`, action));
    return `
        <div class="dropdown wmap-step-menu">
            <button type="button" class="btn btn-light" data-bs-toggle="dropdown" aria-expanded="false"
                    data-bs-popper-config='{"strategy":"fixed"}' aria-label="More for ${mapText(step.name)}">
                <i class="bi bi-three-dots" aria-hidden="true"></i>
            </button>
            <ul class="dropdown-menu dropdown-menu-end">
                ${statuses.join('')}
                <li><hr class="dropdown-divider"></li>
                ${item(`editStepLink(${step.id})`, step.output_url ? 'Change the link' : 'Add a link')}
                ${step.output_url ? item(`updateStep(${step.id}, { output_url: null })`, 'Remove the link') : ''}
                ${item(`editStepNote(${step.id})`, step.note ? 'Change the note' : 'Add a note')}
                ${step.note ? item(`updateStep(${step.id}, { note: null })`, 'Remove the note') : ''}
            </ul>
        </div>`;
}

function stepHTML(step) {
    const status = STEP_STATUS[step.status] || STEP_STATUS.todo;
    const editable = canEditSteps();
    const finished = isFinished(step);
    const tick = editable
        ? `<button type="button" class="wmap-tick" onclick="setStepStatus(${step.id}, '${finished ? 'todo' : 'done'}')"
                   aria-pressed="${step.status === 'done'}" aria-label="${finished ? 'Reopen' : 'Mark done'}: ${mapText(step.name)}">
               <i class="bi ${status.icon}" aria-hidden="true"></i></button>`
        : `<span class="wmap-tick" aria-hidden="true"><i class="bi ${status.icon}"></i></span>`;
    return `
        <li class="wmap-step is-${step.status}${step.kind === 'agent' ? ' is-agent' : ''}" data-step-id="${step.id}">
            ${tick}
            <div class="wmap-step-body">
                <p class="wmap-step-name">${mapText(step.name)}${step.kind === 'agent' ? ' <span class="wmap-agent">Agent</span>' : ''}</p>
                <p class="wmap-step-meta">${mapText(stepMeta(step))}</p>
                ${step.note ? `<p class="wmap-step-note">${mapText(step.note)}</p>` : ''}
                ${stepLinkHTML(step)}
            </div>
            ${editable ? stepMenuHTML(step) : ''}
        </li>`;
}

function renderWorkflowMap() {
    const { project, steps } = workflowMap;
    document.getElementById('wmap-project').textContent = project?.title || 'Project';
    const done = steps.filter(isFinished).length;
    const stageName = MAP_STAGES.find(([stage]) => stage === project?.stage)?.[1];
    document.getElementById('wmap-summary').textContent = steps.length
        ? `${done} of ${countOf(steps.length, 'step')} done${stageName ? ` · In ${stageName}` : ''}`
        : 'No steps';

    const hint = document.getElementById('wmap-hint');
    hint.hidden = !workflowMap.agentStepsHidden;
    hint.textContent = `${countOf(workflowMap.agentStepsHidden, 'agent step')} will show here once an AI agent works on this project.`;

    document.getElementById('wmap-stages').innerHTML = MAP_STAGES.map(([stage, name]) => {
        const stageSteps = steps.filter(step => step.stage === stage);
        if (!stageSteps.length) return '';
        const finished = stageSteps.filter(isFinished).length;
        const current = project?.stage === stage;
        return `
            <li class="wmap-stage${current ? ' is-current' : ''}${finished === stageSteps.length ? ' is-finished' : ''}" data-stage="${stage}">
                <h2 class="wmap-stage-title">${name}${current ? ' <span class="wmap-here">Now</span>' : ''}
                    <span class="wmap-stage-count">${finished} of ${stageSteps.length}</span></h2>
                <ol class="list-unstyled wmap-steps">${stageSteps.map(stepHTML).join('')}</ol>
            </li>`;
    }).join('');
}

async function loadWorkflowMap() {
    try {
        const [project, list] = await Promise.all([
            apiRequest(`/api/storyboards/${mapStoryboardId}`),
            apiRequest(`/api/storyboards/${mapStoryboardId}/steps`),
        ]);
        workflowMap.project = project;
        workflowMap.steps = list.steps || [];
        workflowMap.agentStepsHidden = list.agent_steps_hidden || 0;
        document.title = `${project.title} - Workflow map - FilmColab`;
        renderWorkflowMap();
    } catch (error) {
        showFlashMessage("Couldn't load the workflow. Check your connection and try again.", 'danger');
    }
}

// Saves a change to one step and shows what the server kept
async function updateStep(stepId, changes) {
    const index = workflowMap.steps.findIndex(step => step.id === stepId);
    if (index < 0 || !canEditSteps()) return;
    try {
        workflowMap.steps[index] = await apiRequest(`/api/storyboards/${mapStoryboardId}/steps/${stepId}`, {
            method: 'PUT', body: JSON.stringify(changes),
        });
        renderWorkflowMap();
        if ('status' in changes && typeof refreshStageBar === 'function') refreshStageBar();
    } catch (error) {
        showFlashMessage(`Couldn't change "${workflowMap.steps[index].name}". ${error.message}`, 'danger');
    }
}

function setStepStatus(stepId, status) {
    return updateStep(stepId, { status });
}

async function editStepLink(stepId) {
    const step = workflowMap.steps.find(s => s.id === stepId);
    const url = await askText({ title: `Link for "${step.name}"`, label: 'Link (https:// or a FilmColab page)', value: step.output_url || '' });
    if (url !== null) await updateStep(stepId, { output_url: url });
}

async function editStepNote(stepId) {
    const step = workflowMap.steps.find(s => s.id === stepId);
    const note = await askText({ title: `Note for "${step.name}"`, label: 'Note', value: step.note || '', multiline: true });
    if (note !== null) await updateStep(stepId, { note });
}

document.addEventListener('DOMContentLoaded', loadWorkflowMap);
// Steps also complete elsewhere (the teleprompter, the shoot list): look again on return
document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') loadWorkflowMap();
});
