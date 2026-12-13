// The Build stage (issue #460): the build steps, what the video needs against
// what would be nice to have, the parts and links from the script (#327) and
// the Build log document.

const buildState = { storyboardId: null, project: null, steps: [], items: [], canEdit: false, log: null };

function buildText(value) {
    const span = document.createElement('span');
    span.textContent = value == null ? '' : String(value);
    return span.innerHTML;
}

function buildMarkdown(markdown) {
    if (typeof marked === 'undefined' || typeof DOMPurify === 'undefined') return `<pre>${buildText(markdown)}</pre>`;
    return DOMPurify.sanitize(marked.parse(markdown || ''));
}

function checkHtml({ id, text, done, kind, extra = '' }) {
    const disabled = buildState.canEdit ? '' : ' disabled';
    return `
        <li class="build-check${done ? ' done' : ''}">
            <input class="form-check-input" type="checkbox" id="build-${kind}-${id}" data-build-${kind}="${id}"${done ? ' checked' : ''}${disabled}>
            <label class="form-check-label" for="build-${kind}-${id}">${buildText(text)}</label>
            ${extra}
        </li>`;
}

function itemHtml(item) {
    const extra = buildState.canEdit ? `
        <button type="button" class="btn btn-light" data-build-move="${item.id}" title="${item.needed ? 'Move to nice to have' : 'Move to needed'}" aria-label="${item.needed ? 'Move to nice to have' : 'Move to needed'}"><i class="bi ${item.needed ? 'bi-arrow-down' : 'bi-arrow-up'}" aria-hidden="true"></i></button>
        <button type="button" class="btn btn-light" data-build-remove="${item.id}" title="Remove" aria-label="Remove"><i class="bi bi-x-lg" aria-hidden="true"></i></button>` : '';
    return checkHtml({ id: item.id, text: item.text, done: item.done, kind: 'item', extra });
}

function renderBuild() {
    const steps = buildState.steps;
    document.getElementById('build-steps').innerHTML = steps.length
        ? steps.map(step => checkHtml({ id: step.id, text: step.name, done: ['done', 'skipped'].includes(step.status), kind: 'step' })).join('')
        : '<li class="build-empty">No build steps. Add them in the workflow steps.</li>';
    const needed = buildState.items.filter(item => item.needed);
    const nice = buildState.items.filter(item => !item.needed);
    document.getElementById('build-needed').innerHTML = needed.map(itemHtml).join('') || '<li class="build-empty">Nothing yet.</li>';
    document.getElementById('build-nice').innerHTML = nice.map(itemHtml).join('') || '<li class="build-empty">Nothing yet.</li>';
    document.getElementById('build-add-form').hidden = !buildState.canEdit;
    const stepsLeft = steps.filter(step => !['done', 'skipped'].includes(step.status)).length;
    const neededLeft = needed.filter(item => !item.done).length;
    const parts = [];
    parts.push(stepsLeft ? `${stepsLeft} ${stepsLeft === 1 ? 'step' : 'steps'} to go` : 'Every step done');
    if (needed.length) parts.push(neededLeft ? `${neededLeft} of ${needed.length} needed for the video still to do` : 'everything the video needs is done');
    document.getElementById('build-summary').textContent = `${parts.join(', ')}.`;
}

function renderParts(items) {
    document.getElementById('build-parts').innerHTML = items.length
        ? items.map(item => `<li>${item.url ? `<a href="${buildText(item.url)}" target="_blank" rel="noopener">${buildText(item.name)}</a>` : buildText(item.name)}${item.detail ? ` <span class="build-hint">${buildText(item.detail)}</span>` : ''}</li>`).join('')
        : '<li class="build-empty">No parts in the script yet.</li>';
}

function renderLog(document_) {
    const box = document.getElementById('build-log');
    const open = document.getElementById('build-log-open');
    if (!document_ || !(document_.markdown || '').trim()) {
        box.innerHTML = '<p class="build-empty">Nothing in the build log yet. Add a note as you go.</p>';
        open.hidden = true;
        return;
    }
    box.innerHTML = buildMarkdown(document_.markdown);
    open.href = `/storyboards/${buildState.storyboardId}/documents#doc-${document_.id}`;
    open.hidden = false;
}

async function loadBuildLog() {
    try {
        const list = await apiRequest(`/api/storyboards/${buildState.storyboardId}/documents`);
        const log = (list.documents || []).find(doc => doc.kind === 'build_log');
        buildState.log = log ? await apiRequest(`/api/storyboards/${buildState.storyboardId}/documents/${log.id}`) : null;
    } catch (error) {
        buildState.log = null;
    }
    renderLog(buildState.log);
}

async function loadBuild() {
    const id = buildState.storyboardId;
    try {
        const [project, steps, build] = await Promise.all([
            apiRequest(`/api/storyboards/${id}`),
            apiRequest(`/api/storyboards/${id}/steps`),
            apiRequest(`/api/storyboards/${id}/build`),
        ]);
        buildState.project = project;
        buildState.steps = (steps.steps || []).filter(step => step.stage === 'build');
        buildState.items = build.items;
        buildState.canEdit = build.can_edit;
        document.getElementById('build-project').textContent = project.title;
        document.getElementById('build-off').hidden = build.has_build_stage;
        document.getElementById('build-turn-on').hidden = project.role !== 'owner';
        document.getElementById('build-grid').hidden = !build.has_build_stage;
        if (!build.has_build_stage) return;
        renderBuild();
    } catch (error) {
        showFlashMessage("Couldn't load the build. Check your connection and try again.", 'danger');
        return;
    }
    apiRequest(`/api/lists/storyboards/${id}/links?format=json`).then(list => renderParts(list.items || [])).catch(() => renderParts([]));
    loadBuildLog();
}

async function changeBuildItem(itemId, change) {
    try {
        const answer = await apiRequest(`/api/storyboards/${buildState.storyboardId}/build/items/${itemId}`,
            { method: 'PUT', body: JSON.stringify(change) });
        buildState.items = answer.items;
        renderBuild();
        if (typeof refreshStageBar === 'function') refreshStageBar();
    } catch (error) {
        showFlashMessage(error.message, 'danger');
        renderBuild();
    }
}

async function removeBuildItem(itemId) {
    try {
        const answer = await apiRequest(`/api/storyboards/${buildState.storyboardId}/build/items/${itemId}`, { method: 'DELETE' });
        buildState.items = answer.items;
        renderBuild();
        if (typeof refreshStageBar === 'function') refreshStageBar();
    } catch (error) {
        showFlashMessage(error.message, 'danger');
    }
}

async function addBuildItem(event) {
    event.preventDefault();
    const box = document.getElementById('build-add-text');
    const text = box.value.trim();
    if (!text) { box.focus(); return; }
    try {
        const answer = await apiRequest(`/api/storyboards/${buildState.storyboardId}/build/items`, { method: 'POST',
            body: JSON.stringify({ text, needed: document.getElementById('build-add-needed').value === 'needed' }) });
        buildState.items = answer.items;
        box.value = '';
        box.focus();
        renderBuild();
        if (typeof refreshStageBar === 'function') refreshStageBar();
    } catch (error) {
        showFlashMessage(error.message, 'danger');
    }
}

async function tickBuildStep(stepId, done) {
    try {
        const step = await apiRequest(`/api/storyboards/${buildState.storyboardId}/steps/${stepId}`,
            { method: 'PUT', body: JSON.stringify({ status: done ? 'done' : 'todo' }) });
        buildState.steps = buildState.steps.map(s => s.id === stepId ? { ...s, status: step.status } : s);
        renderBuild();
        if (typeof refreshStageBar === 'function') refreshStageBar();
    } catch (error) {
        showFlashMessage(error.message, 'danger');
        renderBuild();
    }
}

async function turnOnBuildStage() {
    try {
        await apiRequest(`/api/storyboards/${buildState.storyboardId}`, { method: 'PUT', body: JSON.stringify({ build_stage: true }) });
        await loadBuild();
        if (typeof refreshStageBar === 'function') refreshStageBar();
    } catch (error) {
        showFlashMessage(error.message, 'danger');
    }
}

// The quick note dialog, set to the Build log; the log reloads when it closes
function openBuildNote() {
    const radio = document.getElementById('quick-note-build');
    if (radio) radio.checked = true;
    const modal = document.getElementById('quickNoteModal');
    if (modal) bootstrap.Modal.getOrCreateInstance(modal).show();
}

function wireBuild() {
    const page = document.getElementById('build');
    if (!page) return;
    buildState.storyboardId = Number(page.dataset.storyboardId);
    page.addEventListener('change', (event) => {
        const step = event.target.closest('[data-build-step]');
        if (step) tickBuildStep(Number(step.dataset.buildStep), step.checked);
        const item = event.target.closest('[data-build-item]');
        if (item) changeBuildItem(Number(item.dataset.buildItem), { done: item.checked });
    });
    page.addEventListener('click', (event) => {
        const move = event.target.closest('[data-build-move]');
        if (move) {
            const item = buildState.items.find(i => i.id === Number(move.dataset.buildMove));
            if (item) changeBuildItem(item.id, { needed: !item.needed });
        }
        const remove = event.target.closest('[data-build-remove]');
        if (remove) removeBuildItem(Number(remove.dataset.buildRemove));
    });
    document.getElementById('build-add-form').addEventListener('submit', addBuildItem);
    document.getElementById('build-turn-on').addEventListener('click', turnOnBuildStage);
    document.getElementById('build-log-note').addEventListener('click', openBuildNote);
    document.getElementById('quickNoteModal')?.addEventListener('hidden.bs.modal', loadBuildLog);
    loadBuild();
}

document.addEventListener('DOMContentLoaded', wireBuild);
