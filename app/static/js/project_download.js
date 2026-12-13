// Download the project as a folder of markdown notes (issue #462): a zip in
// the shape of an Obsidian production folder, which the Obsidian import reads back.

function projectDownloadName(response, fallback) {
    const disposition = response.headers.get('content-disposition') || '';
    const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/);
    if (encoded) return decodeURIComponent(encoded[1]);
    return (disposition.match(/filename="([^"]+)"/) || [])[1] || fallback;
}

async function downloadProjectNotes() {
    const id = typeof storyboardId !== 'undefined' ? storyboardId : Number(document.body.dataset.storyboardId);
    try {
        const response = await fetch(`/api/storyboards/${id}/download/notes`,
            { headers: { Authorization: `Bearer ${getAuthToken()}` } });
        if (!response.ok) throw new Error("Couldn't make the notes. Try again.");
        const blob = await response.blob();
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = projectDownloadName(response, 'project.zip');
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } catch (error) {
        showFlashMessage(error.message, 'danger');
    }
}
