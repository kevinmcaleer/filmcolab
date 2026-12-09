// Step template editor on the workflow board (issue #198): the steps new
// projects start with, grouped by stage. Rename, reorder within a stage, add
// and remove; a step keeps its key so what completes it stays with it.

let stepTemplateDraft = [];

function stepTemplateModal() {
    return bootstrap.Modal.getOrCreateInstance(document.getElementById('stepTemplateModal'));
}

async function openStepTemplate() {
    try {
        const template = await apiRequest('/api/workflow-template');
        stepTemplateDraft = template.steps.map(({ key, name, stage, kind }) => ({ key, name, stage, kind }));
    } catch (error) {
        showFlashMessage("Couldn't load your steps. Check your connection and try again.", 'danger');
        return;
    }
    document.getElementById('step-template-error').textContent = '';
    renderStepTemplate();
    stepTemplateModal().show();
}

// The draft's steps for one stage, with their index in the whole list
function stageDraft(stage) {
    return stepTemplateDraft.map((step, index) => ({ step, index })).filter(({ step }) => step.stage === stage);
}

function stepRowHTML({ step, index }, position, count) {
    const label = workflowText(step.name || 'New step');
    return `
        <li class="step-template-row" data-index="${index}">
            <input type="text" class="form-control" value="${workflowText(step.name)}" maxlength="120" required
                   aria-label="Step name" oninput="stepTemplateDraft[${index}].name = this.value">
            <select class="form-select" aria-label="Who does ${label}" onchange="stepTemplateDraft[${index}].kind = this.value">
                <option value="human"${step.kind === 'agent' ? '' : ' selected'}>You</option>
                <option value="agent"${step.kind === 'agent' ? ' selected' : ''}>Agent</option>
            </select>
            <button type="button" class="btn btn-light" onclick="moveTemplateStep(${index}, -1)" ${position === 0 ? 'disabled' : ''}
                    aria-label="Move ${label} up"><i class="bi bi-arrow-up" aria-hidden="true"></i></button>
            <button type="button" class="btn btn-light" onclick="moveTemplateStep(${index}, 1)" ${position === count - 1 ? 'disabled' : ''}
                    aria-label="Move ${label} down"><i class="bi bi-arrow-down" aria-hidden="true"></i></button>
            <button type="button" class="btn btn-light" onclick="removeTemplateStep(${index})"
                    aria-label="Remove ${label}"><i class="bi bi-x-lg" aria-hidden="true"></i></button>
        </li>`;
}

function renderStepTemplate() {
    document.getElementById('step-template-stages').innerHTML = WORKFLOW_STAGES.map(([stage, name]) => {
        const rows = stageDraft(stage);
        return `
            <section class="step-template-stage" data-stage="${stage}">
                <h6 class="step-template-stage-title">${name}</h6>
                <ol class="list-unstyled step-template-list">${rows.map((row, i) => stepRowHTML(row, i, rows.length)).join('')}</ol>
                <button type="button" class="btn btn-link" onclick="addTemplateStep('${stage}')">
                    <i class="bi bi-plus-lg" aria-hidden="true"></i> Add a step to ${name}</button>
            </section>`;
    }).join('');
}

// Swap a step with the one before or after it in the same stage
function moveTemplateStep(index, direction) {
    const rows = stageDraft(stepTemplateDraft[index].stage);
    const position = rows.findIndex(row => row.index === index);
    const other = rows[position + direction];
    if (!other) return;
    [stepTemplateDraft[index], stepTemplateDraft[other.index]] = [stepTemplateDraft[other.index], stepTemplateDraft[index]];
    renderStepTemplate();
}

function removeTemplateStep(index) {
    stepTemplateDraft.splice(index, 1);
    renderStepTemplate();
}

// A new step goes after the stage's last step, or where the stage belongs in the order
function addTemplateStep(stage) {
    const order = WORKFLOW_STAGES.map(([s]) => s);
    let at = stepTemplateDraft.findIndex(step => order.indexOf(step.stage) > order.indexOf(stage));
    if (at < 0) at = stepTemplateDraft.length;
    stepTemplateDraft.splice(at, 0, { key: null, name: '', stage, kind: 'human' });
    renderStepTemplate();
    document.querySelector(`.step-template-row[data-index="${at}"] input`)?.focus();
}

// Steps in stage order, as the server keeps them
function orderedTemplateSteps() {
    return WORKFLOW_STAGES.flatMap(([stage]) => stageDraft(stage).map(({ step }) => step));
}

async function saveStepTemplate(event) {
    event?.preventDefault();
    const error = document.getElementById('step-template-error');
    const steps = orderedTemplateSteps().map(step => ({ ...step, name: step.name.trim() }));
    if (!steps.length) {
        error.textContent = 'Keep at least one step.';
        return;
    }
    if (steps.some(step => !step.name)) {
        error.textContent = 'Give every step a name, or remove it.';
        return;
    }
    try {
        await apiRequest('/api/workflow-template', { method: 'PUT', body: JSON.stringify({ steps }) });
        stepTemplateModal().hide();
        showFlashMessage(`Saved ${countOf(steps.length, 'step')} for new projects.`, 'success');
    } catch (err) {
        error.textContent = `Couldn't save the steps. ${err.message}`;
    }
}

async function resetStepTemplate() {
    try {
        const template = await apiRequest('/api/workflow-template', { method: 'DELETE' });
        stepTemplateDraft = template.steps.map(({ key, name, stage, kind }) => ({ key, name, stage, kind }));
        renderStepTemplate();
        showFlashMessage('New projects will use the default steps.', 'success');
    } catch (err) {
        document.getElementById('step-template-error').textContent = `Couldn't reset the steps. ${err.message}`;
    }
}

// The workflow map links here with #steps
document.addEventListener('DOMContentLoaded', () => {
    if (window.location.hash === '#steps') openStepTemplate();
});
