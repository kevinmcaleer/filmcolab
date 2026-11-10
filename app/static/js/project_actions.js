// Rename and delete a project (storyboard), shared by the project chooser and
// the editor. Both pages include partials/project_modals.html.

// Owner-only actions are offered only when the API says the user owns it
function canManageProject(storyboard) {
    return storyboard?.role === 'owner';
}

// Viewers can read, comment, export and run the teleprompter, but not edit.
// A storyboard not loaded yet counts as editable; the API still enforces roles.
function isViewOnlyProject(storyboard) {
    return storyboard?.role === 'viewer';
}

// Open the Edit project modal; onSaved(updated) runs after a successful save
function openEditProjectModal(storyboard, onSaved) {
    const modalEl = document.getElementById('editProjectModal');
    const form = document.getElementById('edit-project-form');
    const errorEl = document.getElementById('edit-project-error');
    form.elements.title.value = storyboard.title;
    form.elements.description.value = storyboard.description || '';
    errorEl.textContent = '';

    form.onsubmit = async (event) => {
        event.preventDefault();
        try {
            const updated = await apiRequest(`/api/storyboards/${storyboard.id}`, {
                method: 'PUT',
                body: JSON.stringify({
                    title: form.elements.title.value.trim(),
                    description: form.elements.description.value.trim()
                })
            });
            bootstrap.Modal.getOrCreateInstance(modalEl).hide();
            showFlashMessage('Project updated', 'success');
            await onSaved(updated);
        } catch (error) {
            errorEl.textContent = error.message;
        }
    };
    bootstrap.Modal.getOrCreateInstance(modalEl).show();
}

// Open the Delete project modal; onDeleted() runs after the project is gone.
// While the project is not archived the modal offers Archive instead, which
// archives it and runs onArchived(updated).
function openDeleteProjectModal(storyboard, onDeleted, onArchived) {
    const modalEl = document.getElementById('deleteProjectModal');
    const errorEl = document.getElementById('delete-project-error');
    const archiveBtn = document.getElementById('delete-project-archive');
    document.getElementById('delete-project-name').textContent = storyboard.title;
    errorEl.textContent = '';

    archiveBtn.classList.toggle('d-none', Boolean(storyboard.archived_at) || !onArchived);
    archiveBtn.onclick = async () => {
        try {
            const updated = await setProjectArchived(storyboard, true);
            bootstrap.Modal.getOrCreateInstance(modalEl).hide();
            await onArchived(updated);
        } catch (error) {
            errorEl.textContent = error.message;
        }
    };

    document.getElementById('delete-project-confirm').onclick = async () => {
        try {
            await apiRequest(`/api/storyboards/${storyboard.id}`, { method: 'DELETE' });
            bootstrap.Modal.getOrCreateInstance(modalEl).hide();
            showFlashMessage('Project deleted', 'success');
            await onDeleted();
        } catch (error) {
            errorEl.textContent = error.message;
        }
    };
    bootstrap.Modal.getOrCreateInstance(modalEl).show();
}

// Archive or unarchive a project; returns the updated storyboard
async function setProjectArchived(storyboard, archived) {
    const updated = await apiRequest(`/api/storyboards/${storyboard.id}/${archived ? 'archive' : 'unarchive'}`, { method: 'POST' });
    showFlashMessage(archived ? `Archived "${storyboard.title}"` : `Restored "${storyboard.title}"`, 'success');
    return updated;
}
