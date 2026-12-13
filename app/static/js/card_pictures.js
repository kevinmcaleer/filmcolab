// Your own picture on a shot (issue 329): paste a screenshot onto a card,
// drop a file on it, or choose one in the thumbnail editor. On a phone the
// file chooser offers the camera. The server checks the file, makes it
// smaller and keeps it; the card then carries a picture_url, and
// shotThumbnailSvg draws that in place of the layers.

const CARD_PICTURE_MAX_BYTES = 15 * 1024 * 1024;

// The shot a paste goes to: the one under the pointer, else the one last clicked
let pictureHoverCardId = null;
let pictureChosenCardId = null;

function isPictureFile(file) {
    return !!file && /^image\//.test(file.type || '');
}

// The first picture in a paste or a drop, or null
function pictureFromTransfer(transfer) {
    if (!transfer) return null;
    const files = Array.from(transfer.files || []);
    const file = files.find(isPictureFile);
    if (file) return file;
    const item = Array.from(transfer.items || []).find(entry => entry.kind === 'file' && /^image\//.test(entry.type));
    return item ? item.getAsFile() : null;
}

// What is wrong with a file before it is sent, or null when it can go
function pictureProblem(file) {
    if (!isPictureFile(file)) return 'Use a JPEG, PNG, WebP or GIF picture.';
    if (file.size > CARD_PICTURE_MAX_BYTES) return 'That picture is too big. Use one under 15 MB.';
    return null;
}

// Send a picture for a card; resolves to the card as the server now has it
async function uploadCardPicture(cardId, file) {
    const problem = pictureProblem(file);
    if (problem) throw new Error(problem);
    const body = new FormData();
    body.append('file', file, file.name || 'picture');
    const token = typeof getAuthToken === 'function' ? getAuthToken() : null;
    const response = await fetch(`/api/storyboards/${storyboardId}/cards/${cardId}/picture`, {
        method: 'PUT',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body,
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(data?.detail || "Couldn't add the picture. Try again.");
    return data;
}

async function removeCardPicture(cardId) {
    return apiRequest(`/api/storyboards/${storyboardId}/cards/${cardId}/picture`, { method: 'DELETE' });
}

function canChangePictures() {
    return typeof storyboard === 'undefined' || typeof isViewOnlyProject !== 'function' || !isViewOnlyProject(storyboard);
}

// Put a picture on a card from the board, and say how it went
async function putPictureOnCard(cardId, file) {
    const card = (typeof cards !== 'undefined' ? cards : []).find(c => c.id === cardId);
    if (!card || card.pending) {
        showFlashMessage('Save the script first, then add a picture to this shot.', 'info');
        return;
    }
    const element = document.querySelector(`.shot-card[data-card-id="${cardId}"]`);
    element?.classList.add('is-picture-loading');
    try {
        await uploadCardPicture(cardId, file);
        await loadCards();
        showFlashMessage('Picture added to the shot.', 'success');
    } catch (error) {
        showFlashMessage(error.message, 'danger');
    } finally {
        element?.classList.remove('is-picture-loading');
    }
}

function isTypingInto(element) {
    return !!element && (element.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(element.tagName));
}

// A paste with a picture in it, anywhere on the board
function onBoardPaste(event) {
    if (!canChangePictures()) return;
    if (document.querySelector('.modal.show')) return;
    if (isTypingInto(event.target) || isTypingInto(document.activeElement)) return;
    const file = pictureFromTransfer(event.clipboardData);
    if (!file) return;
    event.preventDefault();
    const cardId = pictureHoverCardId || pictureChosenCardId;
    if (!cardId) {
        showFlashMessage('Click a shot, then paste to put the picture on it.', 'info');
        return;
    }
    putPictureOnCard(cardId, file);
}

function shotCardFrom(target) {
    const element = target && target.closest ? target.closest('.shot-card[data-card-id]') : null;
    return element && !element.classList.contains('is-pending') ? element : null;
}

function carriesFiles(event) {
    return Array.from(event.dataTransfer?.types || []).includes('Files');
}

function clearPictureDropTargets() {
    document.querySelectorAll('.shot-card.is-picture-drop').forEach(el => el.classList.remove('is-picture-drop'));
}

function onBoardDragOver(event) {
    if (!carriesFiles(event) || !canChangePictures()) return;
    const element = shotCardFrom(event.target);
    if (!element) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    if (!element.classList.contains('is-picture-drop')) {
        clearPictureDropTargets();
        element.classList.add('is-picture-drop');
    }
}

function onBoardDragLeave(event) {
    const element = shotCardFrom(event.target);
    if (element && !element.contains(event.relatedTarget)) element.classList.remove('is-picture-drop');
}

function onBoardDrop(event) {
    if (!carriesFiles(event)) return;
    const element = shotCardFrom(event.target);
    clearPictureDropTargets();
    if (!element || !canChangePictures()) return;
    event.preventDefault();
    const file = pictureFromTransfer(event.dataTransfer);
    if (!file) {
        showFlashMessage('Use a JPEG, PNG, WebP or GIF picture.', 'danger');
        return;
    }
    putPictureOnCard(Number(element.dataset.cardId), file);
}

function initCardPictures() {
    const board = document.getElementById('scenes-container');
    if (board) {
        board.addEventListener('mouseover', event => {
            const element = shotCardFrom(event.target);
            pictureHoverCardId = element ? Number(element.dataset.cardId) : null;
        });
        board.addEventListener('mouseleave', () => { pictureHoverCardId = null; });
        board.addEventListener('click', event => {
            const element = shotCardFrom(event.target);
            if (element) pictureChosenCardId = Number(element.dataset.cardId);
        });
        board.addEventListener('dragover', onBoardDragOver);
        board.addEventListener('dragleave', onBoardDragLeave);
        board.addEventListener('drop', onBoardDrop);
    }
    document.addEventListener('paste', onBoardPaste);
}

if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', initCardPictures);

if (typeof module !== 'undefined') {
    module.exports = { isPictureFile, pictureFromTransfer, pictureProblem, CARD_PICTURE_MAX_BYTES };
}
