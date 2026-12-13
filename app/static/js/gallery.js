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

// Every piece of thumbnail art, drawn on its own and named
function setupGalleryThumbnails() {
    const list = document.getElementById('gallery-thumbnail-list');
    if (!list || typeof thumbnailArtList !== 'function') return;
    const slotNames = { setting: 'Setting', subject: 'Subject', props: 'Prop', screen: 'Screen', text: 'Text', badge: 'Badge' };
    list.innerHTML = thumbnailArtList().map((item, index) => `<figure class="gallery-thumb scene-colour-${(index % 4) + 1}">`
        + `<div class="gallery-thumb-picture">${thumbnailSvg(item.layers, { label: item.name })}</div>`
        + `<figcaption><span class="gallery-thumb-name">${item.name}</span> <span class="gallery-thumb-slot">${slotNames[item.slot]}</span></figcaption></figure>`).join('');
}

// The project tile's cover, drawn from a shot as the projects page does
function setupGalleryCover() {
    const cover = document.getElementById('gallery-project-cover');
    if (!cover || typeof shotThumbnailSvg !== 'function') return;
    cover.innerHTML = shotThumbnailSvg({ id: 1, camera_direction: 'B-ROLL', markdown_content: 'The robot arm and its servo.' }, { title: false });
}

document.addEventListener('DOMContentLoaded', setupGallery);
document.addEventListener('DOMContentLoaded', setupGalleryCover);
document.addEventListener('DOMContentLoaded', setupGalleryThumbnails);
