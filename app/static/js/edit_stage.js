// The Edit stage (issue #432): send the shots to Final Cut Pro, then upload
// cuts and work through their notes. cuts.js draws the list of cuts and calls
// onCutsRendered; this file says what to do next and runs the export.

let editExported = false;
let editCuts = [];

// The newest cut that still has open notes
function cutWithOpenNotes(cuts) {
    return cuts.find((cut) => cut.status === 'ready' && cut.open_notes > 0) || null;
}

// The one thing to do next on the Edit page: { key, text, cut }, or null when nothing is waiting
function editNextStep({ cuts, exported }) {
    const noted = cutWithOpenNotes(cuts);
    if (noted) {
        return { key: 'notes', cut: noted, text: `${countOf(noted.open_notes, 'open note')} on "${noted.title}".` };
    }
    if (cuts.length > 0) return null;
    if (!exported) return { key: 'export', text: 'Send the shots to Final Cut Pro to start the edit.' };
    return { key: 'upload', text: 'When you have an edit, upload it here as a cut.' };
}

// What the Final Cut Pro part says about the last export
function exportStateText(step) {
    if (!step || step.status !== 'done') return 'Not sent to Final Cut Pro yet.';
    return step.completed_at ? `Sent to Final Cut Pro on ${formatDate(step.completed_at)}.` : 'Sent to Final Cut Pro.';
}

function renderEditNext() {
    const next = editNextStep({ cuts: editCuts, exported: editExported });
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

function initEditStage() {
    document.getElementById('edit-export-button').addEventListener('click', downloadFinalCutFile);
    document.getElementById('edit-companion-button').addEventListener('click', openEditCompanion);
    return loadExportState();
}

if (typeof document !== 'undefined' && document.getElementById('edit-export-button') && getAuthToken()) {
    document.addEventListener('DOMContentLoaded', () => initEditStage());
}
