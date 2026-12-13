// Storyboard actions
// Edit the project's details; the page title follows without a reload
function editStoryboard() {
    // Suggest the series the user's other projects use; the dialog works without them
    apiRequest('/api/storyboards?page_size=100&include_archived=true')
        .then(list => fillSeriesOptions(list.storyboards))
        .catch(() => {});
    openEditProjectModal(storyboard, (updated) => {
        const styleBefore = writingStyle();
        storyboard = { ...storyboard, ...updated };
        document.getElementById('storyboard-title').textContent = storyboard.title;
        applyWritingStyle();
        if (typeof renderTagLegend === 'function') renderTagLegend();
        // Props in one style are parts in the other: offer to carry them across (#362)
        if (styleBefore !== writingStyle() && typeof loadTagMenu === 'function') {
            loadTagMenu().then(() => offerTagMoveForStyle(styleBefore, writingStyle())).catch(error => console.error(error));
        }
    });
}

// The edit companion opens in a narrow window to sit beside Final Cut
function openCompanion(event) {
    event?.preventDefault();
    window.open(`/storyboards/${storyboardId}/companion`, 'filmcolab-companion', 'popup,width=420,height=900');
}

// Hide owner-only menu items (rename, archive, delete) from collaborators
function showOwnerActions() {
    const owner = canManageProject(storyboard);
    document.querySelectorAll('.owner-only').forEach(el => el.closest('li').classList.toggle('d-none', !owner));
    showArchiveState();
}

// Viewers get a read-only page: the script and notes can't be typed in, cards
// can't be dragged, and the add/edit/delete controls are hidden (.view-only in
// storyboard.css). Comments, exports, lists and the teleprompter still work.
function applyViewOnly() {
    const viewOnly = isViewOnlyProject(storyboard);
    document.body.classList.toggle('view-only', viewOnly);
    document.getElementById('view-only-badge')?.classList.toggle('d-none', !viewOnly);
    ['markdown-editor', 'notes-textarea'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.readOnly = viewOnly;
    });
    if (viewOnly) {
        shotSortables.forEach(s => s && s.destroy());
        shotSortables = [];
    }
}

// The Options menu offers Archive or Unarchive to match the project
function showArchiveState() {
    const label = document.querySelector('#archive-project-item span');
    if (label) label.textContent = storyboard.archived_at ? 'Unarchive' : 'Archive';
}

async function toggleArchiveStoryboard() {
    try {
        storyboard = { ...storyboard, ...(await setProjectArchived(storyboard, !storyboard.archived_at)) };
        showArchiveState();
    } catch (error) {
        showFlashMessage(error.message, 'danger');
    }
}

// Options → Share: who has access (share_dialog.js)
async function shareStoryboard() {
    if (storyboard) await openShareDialog(storyboard);
}

// Export to Final Cut Pro XML
async function exportFCPXML() {
    try {
        showFlashMessage('Building the Final Cut Pro file…', 'info');

        const token = getAuthToken();
        const response = await fetch(`/api/export/storyboards/${storyboardId}/fcpxml`, {
            headers: {
                'Authorization': `Bearer ${token}`
            }
        });

        if (!response.ok) {
            // Try to parse as JSON, fall back to text
            const contentType = response.headers.get('content-type');
            if (contentType && contentType.includes('application/json')) {
                const error = await response.json();
                throw new Error(error.detail || 'Export failed');
            } else {
                const text = await response.text();
                console.error('Server error:', text);
                throw new Error('Export failed - server error');
            }
        }

        // Get the filename from Content-Disposition header
        const contentDisposition = response.headers.get('Content-Disposition');
        let filename = 'storyboard_fcpxml.zip';
        if (contentDisposition) {
            const match = contentDisposition.match(/filename="([^"]+)"/);
            if (match) {
                filename = match[1];
            }
        }

        // Download the file
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        showFlashMessage('Final Cut Pro file downloaded. Unzip it and import the .fcpxml file.', 'success');
        // The export ticks its step: the stage bar moves on to editing
        if (typeof refreshStageBar === 'function') refreshStageBar();
    } catch (error) {
        console.error('Failed to export FCPXML:', error);
        showFlashMessage(`Couldn't export: ${error.message}. Try again.`, 'danger');
    }
}

// Export to JSON
async function exportJSON() {
    try {
        showFlashMessage('Building the JSON file…', 'info');

        const token = getAuthToken();
        const response = await fetch(`/api/export/storyboards/${storyboardId}/json`, {
            headers: {
                'Authorization': `Bearer ${token}`
            }
        });

        if (!response.ok) {
            // Try to parse as JSON, fall back to text
            const contentType = response.headers.get('content-type');
            if (contentType && contentType.includes('application/json')) {
                const error = await response.json();
                throw new Error(error.detail || 'Export failed');
            } else {
                const text = await response.text();
                console.error('Server error:', text);
                throw new Error('Export failed - server error');
            }
        }

        // Get the filename from Content-Disposition header
        const contentDisposition = response.headers.get('Content-Disposition');
        let filename = 'storyboard.json';
        if (contentDisposition) {
            const match = contentDisposition.match(/filename="([^"]+)"/);
            if (match) {
                filename = match[1];
            }
        }

        // Download the file
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        showFlashMessage('JSON file downloaded.', 'success');
    } catch (error) {
        console.error('Failed to export JSON:', error);
        showFlashMessage(`Couldn't export: ${error.message}. Try again.`, 'danger');
    }
}

// Import a Fountain or Final Draft script (#366). The reader is fetched on
// first use, so the page does not carry it for everyone.
let scriptImportLoading = null;
function importScript() {
    if (isViewOnlyProject(storyboard)) return;
    if (typeof chooseScriptToImport === 'function') {
        chooseScriptToImport();
        return;
    }
    if (!scriptImportLoading) {
        const version = document.getElementById('import-script-item')?.dataset.version;
        scriptImportLoading = new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = `/static/js/script_import.js${version ? `?v=${version}` : ''}`;
            script.onload = resolve;
            script.onerror = reject;
            document.body.appendChild(script);
        });
    }
    scriptImportLoading.then(() => chooseScriptToImport()).catch(() => {
        scriptImportLoading = null;
        showFlashMessage("Couldn't load the importer. Check your connection and try again.", 'danger');
    });
}

// The next save keeps the script it replaces as a version, however recent the last one is
let keepNextScriptVersion = false;
function keepScriptVersionOnNextSave() {
    keepNextScriptVersion = true;
}

// The script as it is on screen, as a .md file (#302). Made in the browser,
// so it works offline and includes typing that has not saved yet.
function exportMarkdown() {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return;
    const name = (storyboard?.title || 'script').replace(/[^\w -]/g, '').trim().replace(/ /g, '_').slice(0, 50) || 'script';
    const url = URL.createObjectURL(new Blob([editor.value], { type: 'text/markdown' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${name}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showFlashMessage('Script downloaded.', 'success');
}

function deleteStoryboard() {
    const backToProjects = () => { window.location.href = '/storyboards'; };
    openDeleteProjectModal(storyboard, backToProjects, backToProjects);
}
