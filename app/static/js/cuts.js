// A project's cuts on the Edit page: upload a video in chunks and watch it get processed (issues #236, #432).

const CUT_RETRY_LIMIT = 5;
const CUT_POLL_MS = 3000;
const CUT_RESUME_KEY = 'fc-cut-uploads';

let cutsStoryboardId = null;
let cutsCanEdit = false;
let cutsPollTimer = null;
const cutUploads = new Map(); // cut id -> { sent, total } while this tab is uploading

// "1.2 GB", "350 MB", "12 KB"
function formatBytes(bytes) {
    const units = ['bytes', 'KB', 'MB', 'GB', 'TB'];
    let value = bytes;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit += 1;
    }
    const digits = unit === 0 || value >= 10 ? 0 : 1;
    return `${value.toFixed(digits)} ${units[unit]}`;
}

// What a cut's row says about where it is
function cutStatusText(cut, upload = null) {
    if (cut.status === 'uploading') {
        const sent = upload ? upload.sent : cut.received_bytes;
        const percent = Math.floor((sent / cut.size_bytes) * 100);
        return upload
            ? `Uploading… ${percent}%`
            : `Upload stopped at ${percent}%. Pick the same file again to carry on.`;
    }
    if (cut.status === 'processing') return `Making a playable copy… ${cut.progress}%`;
    if (cut.status === 'failed') return cut.error || "Couldn't process this video.";
    const facts = [];
    if (cut.duration_seconds) facts.push(formatDuration(Math.round(cut.duration_seconds)));
    if (cut.fps_num) facts.push(`${+(cut.fps_num / cut.fps_den).toFixed(3)} fps`);
    if (cut.width) facts.push(`${cut.width}×${cut.height}`);
    facts.push(formatBytes(cut.size_bytes));
    if (cut.open_notes) facts.push(countOf(cut.open_notes, 'open note'));
    return facts.join(' · ');
}

// A file is the same upload again when its name, size and date match
function fileFingerprint(file) {
    return `${cutsStoryboardId}:${file.name}:${file.size}:${file.lastModified}`;
}

function readResumeMap() {
    try {
        return JSON.parse(localStorage.getItem(CUT_RESUME_KEY)) || {};
    } catch {
        return {};
    }
}

function rememberUpload(file, cutId) {
    const map = readResumeMap();
    if (cutId) map[fileFingerprint(file)] = cutId;
    else delete map[fileFingerprint(file)];
    localStorage.setItem(CUT_RESUME_KEY, JSON.stringify(map));
}

async function sendChunk(cutId, offset, blob) {
    const response = await fetch(`${API_BASE_URL}/api/cuts/${cutId}/chunks?offset=${offset}`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${getAuthToken()}`, 'Content-Type': 'application/octet-stream' },
        body: blob,
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 409 && data.detail && typeof data.detail.received_bytes === 'number') {
        return { resumeAt: data.detail.received_bytes };
    }
    if (!response.ok) {
        const error = new Error(typeof data.detail === 'string' ? data.detail : "Couldn't upload this part of the file.");
        error.status = response.status;
        throw error;
    }
    return { cut: data };
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Send the file from the cut's received_bytes to the end, retrying dropped chunks
async function uploadFile(cut, file, onProgress = () => {}) {
    let offset = cut.received_bytes;
    let failures = 0;
    while (offset < file.size) {
        const end = Math.min(offset + cut.chunk_size, file.size);
        try {
            const result = await sendChunk(cut.id, offset, file.slice(offset, end));
            if (result.resumeAt !== undefined) {
                offset = result.resumeAt;
            } else {
                cut = result.cut;
                offset = cut.received_bytes;
                failures = 0;
            }
            onProgress(offset, file.size);
        } catch (error) {
            failures += 1;
            if ((error.status && error.status < 500) || failures > CUT_RETRY_LIMIT) throw error;
            await wait(1000 * 2 ** (failures - 1));
        }
    }
    return cut;
}

// Start (or carry on) uploading the chosen file
async function startCutUpload(file) {
    const resumeId = readResumeMap()[fileFingerprint(file)];
    let cut = null;
    if (resumeId) {
        cut = await apiRequest(`/api/cuts/${resumeId}`).catch(() => null);
        if (!cut || cut.status !== 'uploading' || cut.size_bytes !== file.size) cut = null;
    }
    if (!cut) {
        cut = await apiRequest(`/api/storyboards/${cutsStoryboardId}/cuts`, {
            method: 'POST',
            body: JSON.stringify({ filename: file.name, size: file.size, content_type: file.type }),
        });
    }
    rememberUpload(file, cut.id);
    cutUploads.set(cut.id, { sent: cut.received_bytes, total: file.size });
    await loadCuts();
    try {
        cut = await uploadFile(cut, file, (sent) => {
            cutUploads.set(cut.id, { sent, total: file.size });
            updateCutStatus(cut.id);
        });
        rememberUpload(file, null);
    } finally {
        cutUploads.delete(cut.id);
        await loadCuts();
    }
    return cut;
}

async function onCutFileChosen(event) {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    try {
        await startCutUpload(file);
    } catch (error) {
        showFlashMessage(`${error.message} Pick the same file to carry on.`, 'danger');
    }
}

let cutsById = new Map();

async function loadCuts() {
    const cuts = await apiRequest(`/api/storyboards/${cutsStoryboardId}/cuts`);
    cutsById = new Map(cuts.map((cut) => [cut.id, cut]));
    renderCuts(cuts);
    scheduleCutPoll(cuts);
    return cuts;
}

function scheduleCutPoll(cuts) {
    clearTimeout(cutsPollTimer);
    if (cuts.some((cut) => cut.status === 'processing')) {
        cutsPollTimer = setTimeout(() => loadCuts().catch(() => {}), CUT_POLL_MS);
    }
}

function renderCuts(cuts) {
    document.getElementById('cuts-loading').hidden = true;
    document.getElementById('cuts-empty').hidden = cuts.length > 0;
    const list = document.getElementById('cut-list');
    list.replaceChildren(...cuts.map(cutRow));
    if (typeof onCutsRendered === 'function') onCutsRendered(cuts);
}

function cutRow(cut) {
    const item = document.createElement('li');
    item.className = 'cut-row';
    item.dataset.cutId = cut.id;

    const thumb = document.createElement(cut.poster_url ? 'img' : 'div');
    thumb.className = 'cut-thumb';
    if (cut.poster_url) {
        thumb.src = cut.poster_url;
        thumb.alt = '';
    } else {
        thumb.innerHTML = '<i class="bi bi-film" aria-hidden="true"></i>';
    }

    const body = document.createElement('div');
    body.className = 'cut-body';
    const title = document.createElement(cut.status === 'ready' ? 'a' : 'span');
    title.className = 'cut-title';
    title.textContent = cut.title;
    if (cut.status === 'ready') title.href = `/cuts/${cut.id}`;
    const status = document.createElement('div');
    status.className = `cut-status cut-status-${cut.status}`;
    status.textContent = cutStatusText(cut, cutUploads.get(cut.id));
    body.append(title);
    if (cut.is_final) {
        const badge = document.createElement('span');
        badge.className = 'cut-final-badge';
        badge.textContent = 'Final';
        body.append(' ', badge);
    }
    body.append(status);

    item.append(thumb, body);
    if (cutsCanEdit) item.append(cutMenu(cut));
    return item;
}

function cutMenu(cut) {
    const menu = document.createElement('div');
    menu.className = 'dropdown';
    menu.innerHTML = `
        <button class="btn btn-light" type="button" data-bs-toggle="dropdown" aria-expanded="false" aria-label="Cut actions">
            <i class="bi bi-three-dots" aria-hidden="true"></i>
        </button>
        <ul class="dropdown-menu dropdown-menu-end">
            ${cut.status === 'ready' ? '<li><button class="dropdown-item" type="button" data-action="share"><i class="bi bi-link-45deg" aria-hidden="true"></i> Share for review</button></li>' : ''}
            ${cut.status === 'ready' ? `<li><button class="dropdown-item" type="button" data-action="final"><i class="bi bi-flag" aria-hidden="true"></i> ${cut.is_final ? 'Not the final cut' : 'Mark as final'}</button></li>` : ''}
            <li><button class="dropdown-item" type="button" data-action="rename"><i class="bi bi-pencil" aria-hidden="true"></i> Rename</button></li>
            <li><button class="dropdown-item text-danger" type="button" data-action="delete"><i class="bi bi-trash" aria-hidden="true"></i> Delete</button></li>
        </ul>`;
    menu.querySelector('[data-action="share"]')?.addEventListener('click', () => openReviewLinks(cut));
    menu.querySelector('[data-action="final"]')?.addEventListener('click', () => markCutFinal(cut, !cut.is_final));
    menu.querySelector('[data-action="rename"]').addEventListener('click', () => renameCut(cut));
    menu.querySelector('[data-action="delete"]').addEventListener('click', () => deleteCut(cut));
    return menu;
}

function updateCutStatus(cutId) {
    const cut = cutsById.get(cutId);
    const status = document.querySelector(`.cut-row[data-cut-id="${cutId}"] .cut-status`);
    if (cut && status) status.textContent = cutStatusText(cut, cutUploads.get(cutId));
}

// One cut per project is the finished video (issue #438); marking one
// unmarks any other
async function markCutFinal(cut, final) {
    try {
        await apiRequest(`/api/cuts/${cut.id}/final`, { method: 'PUT', body: JSON.stringify({ final }) });
        await loadCuts();
        if (typeof loadFinalCut === 'function') await loadFinalCut();
    } catch (error) {
        showFlashMessage(`Couldn't change the final cut. ${error.message}`, 'danger');
    }
}

async function renameCut(cut) {
    const title = await askText({ title: 'Rename cut', label: 'Name', value: cut.title });
    if (!title || title === cut.title) return;
    try {
        await apiRequest(`/api/cuts/${cut.id}`, { method: 'PATCH', body: JSON.stringify({ title }) });
        await loadCuts();
    } catch (error) {
        showFlashMessage(`Couldn't rename the cut. ${error.message}`, 'danger');
    }
}

async function deleteCut(cut) {
    const confirmed = await askConfirm({
        title: `Delete "${cut.title}"?`,
        body: 'The video and its playable copy are deleted. This can\'t be undone.',
    });
    if (!confirmed) return;
    try {
        await apiRequest(`/api/cuts/${cut.id}`, { method: 'DELETE' });
        await loadCuts();
    } catch (error) {
        showFlashMessage(`Couldn't delete the cut. ${error.message}`, 'danger');
    }
}

async function initCutsPage() {
    cutsStoryboardId = Number(document.body.dataset.storyboardId);
    const project = await apiRequest(`/api/storyboards/${cutsStoryboardId}`);
    document.getElementById('cuts-project-name').textContent = project.title;
    document.title = `Edit - ${project.title} - FilmColab`;
    cutsCanEdit = project.role === 'owner' || project.role === 'editor';
    document.getElementById('cut-upload-button').hidden = !cutsCanEdit;
    document.getElementById('cut-file').addEventListener('change', onCutFileChosen);
    await loadCuts();
}

if (typeof document !== 'undefined' && document.body && document.body.dataset.storyboardId && requireAuth()) {
    document.addEventListener('DOMContentLoaded', () => {
        initCutsPage().catch((error) => showFlashMessage(`Couldn't load the cuts. ${error.message}`, 'danger'));
    });
}
