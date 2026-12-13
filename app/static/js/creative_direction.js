// Creative direction (issue #455): a project's locked creative decisions and
// its decision log, on the Documents page. Each field saves when you leave it;
// the lock beside it means only a person can change it.

const DIRECTION_FIELDS = [
    { name: 'working_title', kind: 'text', placeholder: 'The title every agent works to' },
    { name: 'ab_title', kind: 'text', placeholder: 'The title to test against it' },
    { name: 'title_shortlist', kind: 'list', placeholder: 'One title on each line' },
    { name: 'pillar', kind: 'text', placeholder: 'Hero, Hub or Help', fromProfile: 'pillars' },
    { name: 'audience', kind: 'text', placeholder: 'Who it is for', fromProfile: 'audiences' },
    { name: 'tone', kind: 'long', placeholder: 'How it should sound', fromProfile: 'voice' },
    { name: 'mention_limits', kind: 'long', placeholder: 'For example: the product segment runs no more than 3 minutes' },
    { name: 'hook', kind: 'long', placeholder: 'The chosen opening' },
    { name: 'thumbnail', kind: 'long', placeholder: 'The chosen thumbnail concept' },
    { name: 'notes', kind: 'long', placeholder: 'Anything else every agent should know' },
];

const direction = {
    storyboardId: null,
    data: null,
};

function directionText(text) {
    return String(text ?? '').replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
}

// What an empty field falls back to, from the channel profile
function directionDefault(field, defaults) {
    const value = defaults && defaults[field.fromProfile];
    if (Array.isArray(value)) return value[0] || '';
    return value || '';
}

function directionValue(field, values) {
    const value = values[field.name];
    if (field.kind === 'list') return (value || []).join('\n');
    return value || '';
}

// The value to send for what is typed in a field
function directionInputValue(field, raw) {
    if (field.kind === 'list') return raw.split('\n').map(line => line.trim()).filter(Boolean);
    return raw.trim() || null;
}

function directionFieldHTML(field, data) {
    const id = `direction-${field.name}`;
    const label = data.labels[field.name];
    const locked = data.locked.includes(field.name);
    const fallback = directionDefault(field, data.defaults);
    const placeholder = fallback ? `${fallback} (from your channel profile)` : field.placeholder;
    const readOnly = !data.can_edit;
    const value = directionText(directionValue(field, data.fields));
    const input = field.kind === 'text'
        ? `<input class="form-control" id="${id}" data-field="${field.name}" value="${value}" placeholder="${directionText(placeholder)}" ${readOnly ? 'readonly' : ''}>`
        : `<textarea class="form-control" id="${id}" data-field="${field.name}" rows="${field.kind === 'list' ? 4 : 2}" placeholder="${directionText(placeholder)}" ${readOnly ? 'readonly' : ''}>${value}</textarea>`;
    const lockWords = locked ? `Unlock the ${label.toLowerCase()}` : `Lock the ${label.toLowerCase()}`;
    const lock = data.can_edit
        ? `<button type="button" class="btn btn-light direction-lock${locked ? ' is-locked' : ''}" data-lock="${field.name}" aria-pressed="${locked}" aria-label="${lockWords}" title="${lockWords}"><i class="bi ${locked ? 'bi-lock-fill' : 'bi-unlock'}" aria-hidden="true"></i></button>`
        : (locked ? '<i class="bi bi-lock-fill direction-locked-mark" aria-label="Locked"></i>' : '');
    return `
        <div class="direction-field">
            <label class="form-label" for="${id}">${directionText(label)}</label>
            <div class="direction-field-row">${input}${lock}</div>
        </div>`;
}

function renderDirection() {
    const data = direction.data;
    document.getElementById('direction-fields').innerHTML =
        DIRECTION_FIELDS.map(field => directionFieldHTML(field, data)).join('');
    const rows = data.decisions;
    document.getElementById('direction-log-empty').hidden = rows.length > 0;
    document.getElementById('direction-log').hidden = rows.length === 0;
    document.getElementById('direction-log-rows').innerHTML = rows.map(row => `
        <tr>
            <td>${directionText(formatDate(row.decided_at))}</td>
            <td>${directionText(row.decision)}</td>
            <td>${directionText(row.decided_by || '')}${row.source === 'assistant' ? ' <span class="direction-source">assistant</span>' : ''}</td>
            <td>${directionText(row.why || '')}</td>
            <td>${data.can_edit ? `<button type="button" class="btn btn-light" data-remove-decision="${row.id}" aria-label="Remove this decision" title="Remove this decision"><i class="bi bi-x-lg" aria-hidden="true"></i></button>` : ''}</td>
        </tr>`).join('');
}

async function showCreativeDirection(storyboardId) {
    direction.storyboardId = storyboardId;
    try {
        direction.data = await apiRequest(`/api/storyboards/${storyboardId}/direction`);
    } catch (error) {
        document.getElementById('direction-fields').textContent = "Couldn't load the creative direction. Check your connection and reload the page.";
        return;
    }
    renderDirection();
}

async function saveDirection(changes) {
    try {
        direction.data = await apiRequest(`/api/storyboards/${direction.storyboardId}/direction`,
            { method: 'PUT', body: JSON.stringify(changes) });
        renderDirection();
    } catch (error) {
        showFlashMessage(`Couldn't save the creative direction. ${error.message || 'Check your connection and try again.'}`, 'danger');
    }
}

function directionFieldChanged(element) {
    const field = DIRECTION_FIELDS.find(item => item.name === element.dataset.field);
    const value = directionInputValue(field, element.value);
    const before = directionInputValue(field, directionValue(field, direction.data.fields));
    if (JSON.stringify(value) === JSON.stringify(before)) return;
    saveDirection({ [field.name]: value });
}

function toggleDirectionLock(name) {
    const locked = direction.data.locked.includes(name);
    // Save what is typed in the field with the lock, so the log names it
    const element = document.querySelector(`[data-field="${name}"]`);
    const field = DIRECTION_FIELDS.find(item => item.name === name);
    const changes = { [locked ? 'unlock' : 'lock']: [name] };
    if (element) changes[name] = directionInputValue(field, element.value);
    saveDirection(changes);
}

async function addDirectionDecision(event) {
    event.preventDefault();
    const decision = document.getElementById('direction-add-decision');
    const why = document.getElementById('direction-add-why');
    if (!decision.value.trim()) return;
    try {
        const row = await apiRequest(`/api/storyboards/${direction.storyboardId}/direction/decisions`, {
            method: 'POST', body: JSON.stringify({ decision: decision.value.trim(), why: why.value.trim() || null }),
        });
        direction.data.decisions.push(row);
        decision.value = '';
        why.value = '';
        renderDirection();
    } catch (error) {
        showFlashMessage("Couldn't add the decision. Check your connection and try again.", 'danger');
    }
}

async function removeDirectionDecision(id) {
    try {
        await apiRequest(`/api/storyboards/${direction.storyboardId}/direction/decisions/${id}`, { method: 'DELETE' });
        direction.data.decisions = direction.data.decisions.filter(row => row.id !== id);
        renderDirection();
    } catch (error) {
        showFlashMessage("Couldn't remove the decision. Check your connection and try again.", 'danger');
    }
}

function wireCreativeDirection() {
    const fields = document.getElementById('direction-fields');
    fields.addEventListener('change', (event) => {
        if (event.target.dataset.field) directionFieldChanged(event.target);
    });
    fields.addEventListener('click', (event) => {
        const lock = event.target.closest('[data-lock]');
        if (lock) toggleDirectionLock(lock.dataset.lock);
    });
    fields.addEventListener('submit', (event) => event.preventDefault());
    document.getElementById('direction-add').addEventListener('submit', addDirectionDecision);
    document.getElementById('direction-log-rows').addEventListener('click', (event) => {
        const remove = event.target.closest('[data-remove-decision]');
        if (remove) removeDirectionDecision(Number(remove.dataset.removeDecision));
    });
}

document.addEventListener('DOMContentLoaded', wireCreativeDirection);
