// The component gallery's buttons open the real dialogs and toasts
function setupGallery() {
    const on = (id, handler) => document.getElementById(id).addEventListener('click', handler);
    on('gallery-confirm', () => askConfirm({
        title: 'Delete "Cold open"?',
        body: 'The shot and its script lines are removed.',
    }));
    on('gallery-ask', () => askText({ title: 'Name the scene', label: 'Scene name', value: 'INT. WORKSHOP - DAY' }));
    on('gallery-toast', () => showFlashMessage('Token copied.', 'success'));
    on('gallery-error', () =>
        showFlashMessage("Couldn't save the shot. Check your connection and try again.", 'danger'));
    on('gallery-undo', () => showUndoToast('Shot deleted.', { undo: () => {}, commit: () => {} }));
}

document.addEventListener('DOMContentLoaded', setupGallery);
