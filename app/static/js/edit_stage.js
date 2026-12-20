// The Edit stage (issue #432): send the shots to Final Cut Pro, then upload
// cuts and work through their notes. cuts.js draws the list of cuts and calls
// onCutsRendered; this file says what to do next and runs the export.
// The checklist (issue #436) lists open notes and shots needing a pickup;
// owners and editors tick them off here. The footage section (issue 615)
// shows what the Final Cut panel found, scene by scene.

let editExported = false;
let editCuts = [];
let editChecklist = null;
let editFootage = null;

// The newest cut that still has open notes
function cutWithOpenNotes(cuts) {
    return cuts.find((cut) => cut.status === 'ready' && cut.open_notes > 0) || null;
}

// The one thing to do next on the Edit page: { key, text, cut }, or null when nothing is waiting
function editNextStep({ cuts, exported, footage = null }) {
    const noted = cutWithOpenNotes(cuts);
    if (noted) {
        return { key: 'notes', cut: noted, text: `${countOf(noted.open_notes, 'open note')} on "${noted.title}".` };
    }
    if (cuts.length > 0) return null;
    // The Final Cut panel has sorted the footage and some shots have none
    const missing = footageShotsNotFound(footage);
    if (missing.length > 0) {
        const more = missing.length > 1 ? ` and ${missing.length - 1} more` : '';
        return { key: 'footage', text: `No footage found for "${missing[0].title}"${more}. Film ${missing.length > 1 ? 'them' : 'it'}, or file a clip under ${missing.length > 1 ? 'each' : 'it'} in the Final Cut panel.` };
    }
    if (!exported) return { key: 'export', text: 'Send the shots to Final Cut Pro to start the edit.' };
    return { key: 'upload', text: 'When you have an edit, upload it here as a cut.' };
}

// What the Final Cut Pro part says about the last export
function exportStateText(step) {
    if (!step || step.status !== 'done') return 'Not sent to Final Cut Pro yet.';
    return step.completed_at ? `Sent to Final Cut Pro on ${formatDate(step.completed_at)}.` : 'Sent to Final Cut Pro.';
}

function renderEditNext() {
    const next = editNextStep({ cuts: editCuts, exported: editExported, footage: editFootage });
    const line = document.getElementById('edit-next');
    const text = document.getElementById('edit-next-text');
    line.hidden = !next;
    if (next && next.key === 'notes') {
        const link = document.createElement('a');
        link.href = `/cuts/${next.cut.id}`;
        link.textContent = 'Open the notes';
        text.replaceChildren(`${next.text} `, link);
    } else if (next) {
        text.replaceChildren(next.text);
    }
    // One primary button: the export until there is one, then the upload
    const exportFirst = !editExported && editCuts.length === 0;
    const upload = document.getElementById('cut-upload-button');
    const uploadShown = upload && !upload.hidden;
    setPrimary(document.getElementById('edit-export-button'), exportFirst || !uploadShown);
    setPrimary(upload, !exportFirst && uploadShown);
}

function setPrimary(button, primary) {
    if (!button) return;
    button.classList.toggle('btn-primary', primary);
    button.classList.toggle('btn-light', !primary);
}

// cuts.js calls this each time it draws the list
function onCutsRendered(cuts) {
    editCuts = cuts;
    renderEditNext();
    // cuts.js knows by now whether you can edit: the checklist's tick boxes follow
    if (editChecklist) renderChecklist(editChecklist);
}

async function loadExportState() {
    const storyboardId = document.body.dataset.storyboardId;
    try {
        const list = await apiRequest(`/api/storyboards/${storyboardId}/steps?include_hidden=true`);
        const step = (list.steps || []).find((s) => s.auto === 'fcpxml_exported') || null;
        editExported = !!step && step.status === 'done';
        document.getElementById('edit-fcp-state').textContent = exportStateText(step);
    } catch {
        document.getElementById('edit-fcp-state').textContent = '';
    }
    renderEditNext();
}

// The file name the server gave the download, or a plain one
function downloadName(response) {
    const match = (response.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/);
    return match ? match[1] : 'project_fcpxml.zip';
}

async function downloadFinalCutFile() {
    const storyboardId = document.body.dataset.storyboardId;
    const button = document.getElementById('edit-export-button');
    button.disabled = true;
    try {
        const response = await fetch(`/api/export/storyboards/${storyboardId}/fcpxml`, {
            headers: { Authorization: `Bearer ${getAuthToken()}` },
        });
        if (!response.ok) throw new Error("Couldn't build the Final Cut Pro file. Try again.");
        const url = URL.createObjectURL(await response.blob());
        const link = document.createElement('a');
        link.href = url;
        link.download = downloadName(response);
        document.body.append(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
        showFlashMessage('Final Cut Pro file downloaded. Unzip it and import the .fcpxml file.', 'success');
        await loadExportState();
        if (typeof refreshStageBar === 'function') refreshStageBar();
    } catch (error) {
        showFlashMessage(error.message, 'danger');
    } finally {
        button.disabled = false;
    }
}

// The companion opens in a narrow window to sit beside Final Cut
function openEditCompanion() {
    const storyboardId = document.body.dataset.storyboardId;
    window.open(`/storyboards/${storyboardId}/companion`, 'filmcolab-companion', 'popup,width=420,height=900');
}

// --- The checklist (issue #436) ---------------------------------------------

function checklistRow(item, canTick) {
    const row = document.createElement('li');
    row.className = 'edit-checklist-item';
    row.dataset.kind = item.kind;
    row.dataset.id = item.id;
    // A shot with no footage leaves the list when the panel finds some, not by a tick
    if (canTick && item.kind !== 'footage') {
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.className = 'form-check-input';
        box.id = `edit-check-${item.kind}-${item.id}`;
        box.setAttribute('aria-label', item.kind === 'note' ? `Mark done: ${item.label}` : `Mark filmed: ${item.label}`);

        box.addEventListener('change', () => tickChecklistItem(item, box));
        row.append(box);
    }
    const body = document.createElement('div');
    body.className = 'edit-checklist-body';
    const link = document.createElement('a');
    link.href = item.url;
    link.className = 'edit-checklist-label';
    link.textContent = item.label;
    const detail = document.createElement('span');
    detail.className = 'edit-checklist-detail';
    const icon = document.createElement('i');
    const kinds = { note: ['bi-chat-left-text', 'Note'], pickup: ['bi-camera-video', 'Pickup'], footage: ['bi-film', 'Footage'] };
    const [iconClass, word] = kinds[item.kind] || kinds.pickup;
    icon.className = `bi ${iconClass}`;
    icon.setAttribute('aria-hidden', 'true');
    detail.append(icon, ` ${word} · ${item.detail}`);
    body.append(link, detail);
    row.append(body);
    return row;
}

function renderChecklist(list) {
    editChecklist = list;
    const section = document.getElementById('edit-checklist');
    section.hidden = list.count === 0;
    document.getElementById('edit-checklist-count').textContent = list.count ? `(${list.count})` : '';
    const canTick = typeof cutsCanEdit !== 'undefined' && cutsCanEdit;
    document.getElementById('edit-checklist-list').replaceChildren(...list.items.map((item) => checklistRow(item, canTick)));
}

async function loadChecklist() {
    const storyboardId = document.body.dataset.storyboardId;
    try {
        renderChecklist(await apiRequest(`/api/storyboards/${storyboardId}/edit-checklist`));
    } catch {
        document.getElementById('edit-checklist').hidden = true;
    }
}

// --- Footage coverage from the Final Cut panel (issue 615) -------------------

// The shots the panel found no footage for, in script order
function footageShotsNotFound(footage) {
    if (!footage || !footage.has_summary) return [];
    return footage.scenes.flatMap((scene) => scene.shots.filter((shot) => shot.coverage === 'not_found'));
}

// "2 of 3 shots covered, 1 not found"
function footageSceneText(scene) {
    const total = scene.covered + scene.partly + scene.not_found;
    const parts = [`${scene.covered} of ${countOf(total, 'shot')} covered`];
    if (scene.partly) parts.push(`${scene.partly} partly`);
    if (scene.not_found) parts.push(`${scene.not_found} not found`);
    return parts.join(', ');
}

function footageSceneRow(scene) {
    const row = document.createElement('li');
    row.className = 'edit-footage-item';
    const title = document.createElement('span');
    title.className = 'edit-footage-scene';
    title.textContent = scene.title;
    const detail = document.createElement('span');
    detail.className = 'edit-footage-detail';
    const keepers = scene.keeper_seconds > 0 ? ` · ${formatTimecode(Math.round(scene.keeper_seconds))} of keepers` : '';
    detail.textContent = `${footageSceneText(scene)}${keepers}`;
    row.append(title, detail);
    const missing = scene.shots.filter((shot) => shot.coverage === 'not_found');
    if (missing.length) {
        const names = document.createElement('span');
        names.className = 'edit-footage-missing';
        names.textContent = `Not found: ${missing.map((shot) => shot.title).join(', ')}`;
        row.append(names);
    }
    return row;
}

function renderFootage(footage) {
    editFootage = footage;
    const section = document.getElementById('edit-footage');
    section.hidden = !footage || !footage.has_summary;
    if (section.hidden) return;
    const unsorted = footage.unsorted_count ? `, ${footage.unsorted_count} unsorted` : '';
    const updated = footage.updated_at ? ` Sorted in the Final Cut panel on ${formatDate(footage.updated_at)}.` : '';
    document.getElementById('edit-footage-totals').textContent =
        `${countOf(footage.clip_count, 'clip')}${unsorted}, ${formatTimecode(Math.round(footage.filmed_seconds))} filmed, ${formatTimecode(Math.round(footage.keeper_seconds))} of keepers.${updated}`;
    document.getElementById('edit-footage-list').replaceChildren(...footage.scenes.map(footageSceneRow));
}

async function loadFootage() {
    const storyboardId = document.body.dataset.storyboardId;
    try {
        renderFootage(await apiRequest(`/api/storyboards/${storyboardId}/footage/summary`));
    } catch {
        renderFootage(null);
    }
    renderEditNext();
}

// A note is marked done; a pickup shot is marked filmed
function tickRequest(item) {
    const storyboardId = document.body.dataset.storyboardId;
    if (item.kind === 'note') {
        return apiRequest(`/api/video-notes/${item.id}/resolve`, { method: 'POST', body: JSON.stringify({ resolution: 'done' }) });
    }
    return apiRequest(`/api/storyboards/${storyboardId}/cards/${item.id}`, { method: 'PUT', body: JSON.stringify({ shot_status: 'filmed' }) });
}

async function tickChecklistItem(item, box) {
    box.disabled = true;
    try {
        await tickRequest(item);
        await refreshEditPage();
    } catch (error) {
        box.checked = false;
        box.disabled = false;
        showFlashMessage(`Couldn't tick that off. ${error.message}`, 'danger');
    }
}

// Notes resolved on a cut's page, or shots marked on the shoot list, leave the list when you come back
async function refreshEditPage() {
    await Promise.all([loadChecklist(), loadFootage(), typeof loadCuts === 'function' ? loadCuts().catch(() => {}) : null]);
    if (typeof refreshStageBar === 'function') refreshStageBar();
}

function initEditStage() {
    document.getElementById('edit-export-button').addEventListener('click', downloadFinalCutFile);
    document.getElementById('edit-companion-button').addEventListener('click', openEditCompanion);
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') loadChecklist();
    });
    const finalCut = typeof loadFinalCut === 'function' ? loadFinalCut(Number(document.body.dataset.storyboardId)) : null;
    return Promise.all([loadExportState(), loadChecklist(), loadFootage(), finalCut]);
}

if (typeof document !== 'undefined' && document.getElementById('edit-export-button') && getAuthToken()) {
    document.addEventListener('DOMContentLoaded', () => initEditStage());
}
