// The editor's view of one cut in the review player (issue #238).

let cutReviewPlayer = null;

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
    return cutReviewPlayer;
}

if (typeof document !== 'undefined' && document.body && document.body.dataset.cutId && requireAuth()) {
    document.addEventListener('DOMContentLoaded', () => {
        initCutReview().catch((error) => showFlashMessage(`Couldn't open the cut. ${error.message}`, 'danger'));
    });
}
