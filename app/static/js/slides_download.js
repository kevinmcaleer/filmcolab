// Downloading a project's slides (issue 448): a Keynote file made on the server
// with pykeynote, or the slide markdown. Used by the Slides page and the
// project's tools menu.

// "Slide 3: arm.jpg isn't a picture from this project…" for each picture left out
function missingPictureLines(missing) {
    return missing.map(m => `Slide ${m.slide}: ${m.src.split('/').pop()} ${m.reason}.`);
}

async function slidesErrorText(response) {
    const type = response.headers.get('content-type') || '';
    if (type.includes('application/json')) {
        const error = await response.json();
        if (typeof error.detail === 'string') return error.detail;
    }
    return 'Check your connection and try again.';
}

function saveDownloadedFile(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadFilename(response, fallback) {
    const match = (response.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/);
    return match ? match[1] : fallback;
}

// Fetch a slides download and save it; returns the response, or null when it failed (and said so)
async function fetchSlidesFile(storyboardId, path, fallbackName) {
    let response;
    try {
        response = await fetch(`/api/storyboards/${storyboardId}/slides/${path}`, {
            headers: { Authorization: `Bearer ${getAuthToken()}` },
        });
    } catch (error) {
        showFlashMessage('Couldn\'t download the slides. Check your connection and try again.', 'danger');
        return null;
    }
    if (!response.ok) {
        showFlashMessage(`Couldn't download the slides. ${await slidesErrorText(response)}`, 'danger');
        return null;
    }
    saveDownloadedFile(await response.blob(), downloadFilename(response, fallbackName));
    return response;
}

async function downloadSlidesKeynote(storyboardId, aspect = '16:9') {
    showFlashMessage('Making the Keynote file…', 'info');
    const response = await fetchSlidesFile(storyboardId, `keynote?aspect=${encodeURIComponent(aspect)}`, 'Slides.key');
    if (!response) return;
    let missing = [];
    try {
        missing = JSON.parse(response.headers.get('X-Slides-Missing') || '[]');
    } catch (error) {
        missing = [];
    }
    if (missing.length) {
        const lines = missingPictureLines(missing);
        showFlashMessage(`Keynote file downloaded without ${countOf(missing.length, 'picture')}. ${lines.join(' ')}`, 'warning');
    } else {
        showFlashMessage('Keynote file downloaded.', 'success');
    }
    if (typeof refreshStageBar === 'function') refreshStageBar();
}

async function downloadSlidesMarkdown(storyboardId) {
    const response = await fetchSlidesFile(storyboardId, 'markdown', 'Slides.md');
    if (response) showFlashMessage('Slide markdown downloaded.', 'success');
}

if (typeof module !== 'undefined') {
    module.exports = { missingPictureLines };
}
