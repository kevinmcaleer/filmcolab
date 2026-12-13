// The editor's view of one cut in the review player (issue #238).

let cutReviewPlayer = null;
let cutReviewNotes = null;
let cutReviewChapters = null;
let cutReviewWatch = null;
let cutReviewScript = null;

// Notes as a project member; owners and editors can delete anyone's
function memberNotesApi(cutId, role) {
    return {
        list: () => apiRequest(`/api/cuts/${cutId}/notes`),
        create: (body) => apiRequest(`/api/cuts/${cutId}/notes`, { method: 'POST', body: JSON.stringify(body) }),
        remove: (id) => apiRequest(`/api/video-notes/${id}`, { method: 'DELETE' }),
        canDelete: () => role === 'owner' || role === 'editor',
        reply: (id, content) => apiRequest(`/api/video-notes/${id}/replies`, { method: 'POST', body: JSON.stringify({ content }) }),
        resolve: (id, resolution) => apiRequest(`/api/video-notes/${id}/resolve`, { method: 'POST', body: JSON.stringify({ resolution }) }),
        reopen: (id) => apiRequest(`/api/video-notes/${id}/reopen`, { method: 'POST' }),
        canResolve: () => role === 'owner' || role === 'editor',
        onlyMe: true,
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

// The cut's notes as Final Cut markers: an .fcpxml file to import (#211)
async function downloadFinalCutMarkers(cut) {
    const response = await fetch(`/api/cuts/${cut.id}/notes/fcpxml`, {
        headers: { Authorization: `Bearer ${getAuthToken() || ''}` },
    });
    if (!response.ok) {
        let detail = 'Try again.';
        try { detail = (await response.json()).detail || detail; } catch (error) { /* not JSON */ }
        throw new Error(detail);
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${cut.title} notes.fcpxml`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showFlashMessage('Markers downloaded. In Final Cut Pro, choose File > Import > XML, then relink the clip to your media if asked.', 'success');
}

// Notes or the script in the side column (issue #434), remembered on this device
const CUT_SIDE_KEY = 'filmcolab.cutSide';

// Each side's panel; the transcript (issue #440) is the third, Shorts (#442) the fourth
const CUT_SIDE_PANELS = { notes: 'review-notes', script: 'cut-script', transcript: 'cut-transcript', shorts: 'cut-shorts' };

function showCutSide(side) {
    if (!CUT_SIDE_PANELS[side] || !document.getElementById(CUT_SIDE_PANELS[side])) side = 'notes';
    for (const [name, id] of Object.entries(CUT_SIDE_PANELS)) {
        const panel = document.getElementById(id);
        if (panel) panel.hidden = name !== side;
    }
    for (const tab of document.querySelectorAll('.cut-side-tabs [role="tab"]')) {
        const on = tab.dataset.side === side;
        tab.classList.toggle('active', on);
        tab.setAttribute('aria-selected', String(on));
    }
    localStorage.setItem(CUT_SIDE_KEY, side);
}

function initCutSideTabs() {
    for (const tab of document.querySelectorAll('.cut-side-tabs [role="tab"]')) {
        tab.addEventListener('click', () => showCutSide(tab.dataset.side));
    }
    // C starts a note, so it brings the notes back first
    document.addEventListener('keydown', (event) => {
        if (event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target)) return;
        if (event.key === 'c' || event.key === 'C') showCutSide('notes');
    }, true);
    showCutSide(localStorage.getItem(CUT_SIDE_KEY) || 'notes');
}

async function initCutReview() {
    const cutId = Number(document.body.dataset.cutId);
    const cut = await apiRequest(`/api/cuts/${cutId}`);
    document.getElementById('cut-back-link').href = `/storyboards/${cut.storyboard_id}/edit`;
    document.getElementById('review-title').textContent = cut.title;
    document.title = `${cut.title} - FilmColab`;
    if (cut.status !== 'ready') {
        document.getElementById('cut-facts').textContent = 'This cut is still being processed. Come back when it is ready.';
        return null;
    }
    document.getElementById('cut-facts').textContent =
        `${+(cut.fps_num / cut.fps_den).toFixed(3)} fps · starts at ${cut.start_timecode}`;
    const markersButton = document.getElementById('cut-fcp-markers');
    if (markersButton) {
        markersButton.hidden = false;
        markersButton.onclick = () => downloadFinalCutMarkers(cut)
            .catch((error) => showFlashMessage(`Couldn't download the markers. ${error.message}`, 'danger'));
    }
    cutReviewPlayer = createReviewPlayer(document.getElementById('review-player'), cut);
    const project = await apiRequest(`/api/storyboards/${cut.storyboard_id}`);
    const canEdit = project.role === 'owner' || project.role === 'editor';
    cutReviewChapters = createCutChapters(document.getElementById('cut-chapters'), cutReviewPlayer, chaptersApi(cut.id), {
        canEdit,
        onChange: () => cutReviewNotes?.refresh(),
    });
    const frameTools = document.getElementById('cut-frame-tools');
    if (frameTools && typeof createFrameTools === 'function') {
        createFrameTools(frameTools, cutReviewPlayer, frameToolsApi(cut.id), { canEdit, cutTitle: cut.title });
        frameTools.hidden = false;
    }
    cutReviewNotes = createVideoNotes(document.getElementById('review-notes'), cutReviewPlayer, memberNotesApi(cut.id, project.role), {
        sceneAt: (frame) => cutReviewChapters.sceneAt(frame),
    });
    initCutSideTabs();
    cutReviewScript = createCutScript(document.getElementById('cut-script'), cutReviewPlayer, {
        load: () => apiRequest(`/api/storyboards/${cut.storyboard_id}/cards/hierarchy`),
        chapters: () => cutReviewChapters.chapters,
    });
    const transcriptPane = document.getElementById('cut-transcript');
    if (transcriptPane && typeof createCutTranscript === 'function') {
        const matchDialog = document.getElementById('script-match-dialog');
        const scriptMatch = matchDialog && typeof createScriptMatch === 'function'
            ? createScriptMatch(matchDialog, cutReviewPlayer, scriptMatchApi(cut.id), {
                onChapters: () => cutReviewChapters.load().catch(() => {}),
            })
            : null;
        createCutTranscript(transcriptPane, cutReviewPlayer, cutTranscriptApi(cut.id), {
            canEdit, cutTitle: cut.title, onCompare: scriptMatch ? () => scriptMatch.open() : null,
        })
            .load().catch((error) => showFlashMessage(`Couldn't load the transcript. ${error.message}`, 'danger'));
    }
    const shortsPane = document.getElementById('cut-shorts');
    if (shortsPane && typeof createCutShorts === 'function') {
        createCutShorts(shortsPane, cutReviewPlayer, cutShortsApi(cut.id), { canEdit, cutTitle: cut.title })
            .load().catch((error) => showFlashMessage(`Couldn't load the Shorts. ${error.message}`, 'danger'));
    }
    await Promise.all([
        cutReviewChapters.load().catch((error) => showFlashMessage(`Couldn't load the scenes. ${error.message}`, 'danger')),
        cutReviewNotes.load(),
    ]);
    // The script follows the chapters, so it loads once they are in
    await cutReviewScript.load().catch((error) => showFlashMessage(`Couldn't load the script. ${error.message}`, 'danger'));
    cutReviewWatch?.close();
    cutReviewWatch = watchNotes(
        notesSocketUrl(`/ws/cuts/${cut.id}/notes`),
        () => cutReviewNotes.load().catch(() => {}),
        { protocols: tokenProtocols(getAuthToken()) },
    );
    return cutReviewPlayer;
}

if (typeof document !== 'undefined' && document.body && document.body.dataset.cutId && requireAuth()) {
    document.addEventListener('DOMContentLoaded', () => {
        initCutReview().catch((error) => showFlashMessage(`Couldn't open the cut. ${error.message}`, 'danger'));
    });
}
