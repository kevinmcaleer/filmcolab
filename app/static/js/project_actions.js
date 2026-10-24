// Rename and delete a project (storyboard), shared by the project chooser and
// the editor. Both pages include partials/project_modals.html.

// Owner-only actions are offered only when the API says the user owns it
function canManageProject(storyboard) {
    return storyboard?.role === 'owner';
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

// Open the Delete project modal; onDeleted() runs after the project is gone
function openDeleteProjectModal(storyboard, onDeleted) {
    const modalEl = document.getElementById('deleteProjectModal');
    const errorEl = document.getElementById('delete-project-error');
    document.getElementById('delete-project-name').textContent = storyboard.title;
    errorEl.textContent = '';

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
