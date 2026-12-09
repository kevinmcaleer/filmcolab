// The editor's view of one cut in the review player (issue #238).

let cutReviewPlayer = null;
let cutReviewNotes = null;
let cutReviewChapters = null;

// Notes as a project member; owners and editors can delete anyone's
function memberNotesApi(cutId, role) {
    return {
        list: () => apiRequest(`/api/cuts/${cutId}/notes`),
        create: (body) => apiRequest(`/api/cuts/${cutId}/notes`, { method: 'POST', body: JSON.stringify(body) }),
        remove: (id) => apiRequest(`/api/video-notes/${id}`, { method: 'DELETE' }),
        canDelete: () => role === 'owner' || role === 'editor',
    };
}

// Scene chapters on the cut (#250); owners and editors can place them
function chaptersApi(cutId) {
    const base = `/api/cuts/${cutId}/chapters`;
    return {
        list: () => apiRequest(base),
        place: (cardId, frame) => apiRequest(`${base}/${cardId}`, { method: 'PUT', body: JSON.stringify({ start_frame: frame }) }),
        reset: (cardId) => apiRequest(`${base}/${cardId}`, { method: 'DELETE' }),
    };
}

async function initCutReview() {
    const cutId = Number(document.body.dataset.cutId);
    const cut = await apiRequest(`/api/cuts/${cutId}`);
    document.getElementById('cut-back-link').href = `/storyboards/${cut.storyboard_id}/cuts`;
    document.getElementById('review-title').textContent = cut.title;
    document.title = `${cut.title} - FilmColab`;
    if (cut.status !== 'ready') {
        document.getElementById('cut-facts').textContent = 'This cut is still being processed. Come back when it is ready.';
        return null;
    }
    document.getElementById('cut-facts').textContent =
        `${+(cut.fps_num / cut.fps_den).toFixed(3)} fps · starts at ${cut.start_timecode}`;
    cutReviewPlayer = createReviewPlayer(document.getElementById('review-player'), cut);
    const project = await apiRequest(`/api/storyboards/${cut.storyboard_id}`);
    const canEdit = project.role === 'owner' || project.role === 'editor';
    cutReviewChapters = createCutChapters(document.getElementById('cut-chapters'), cutReviewPlayer, chaptersApi(cut.id), {
        canEdit,
        onChange: () => cutReviewNotes?.refresh(),
    });
    cutReviewNotes = createVideoNotes(document.getElementById('review-notes'), cutReviewPlayer, memberNotesApi(cut.id, project.role), {
        sceneAt: (frame) => cutReviewChapters.sceneAt(frame),
    });
    await Promise.all([
        cutReviewChapters.load().catch((error) => showFlashMessage(`Couldn't load the scenes. ${error.message}`, 'danger')),
        cutReviewNotes.load(),
    ]);
    return cutReviewPlayer;
}

if (typeof document !== 'undefined' && document.body && document.body.dataset.cutId && requireAuth()) {
    document.addEventListener('DOMContentLoaded', () => {
        initCutReview().catch((error) => showFlashMessage(`Couldn't open the cut. ${error.message}`, 'danger'));
    });
}
