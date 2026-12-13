// Published videos on the project page (issue #201): link the YouTube videos
// this project became, pick the main one, and show it on the top bar.
// Needs storyboardId and storyboard from storyboard_detail.js.

let projectVideos = [];
// Videos whose stats are open; they stay open when the list is redrawn
const openVideoStats = new Set();

const VIDEO_KIND_NAMES = { main: 'Main video', short: 'Short', live: 'Live' };

function videosEndpoint(suffix = '') {
    return `/api/storyboards/${storyboardId}/videos${suffix}`;
}

// Viewers see the videos but cannot link or change them
function canEditVideos() {
    return Boolean(storyboard) && storyboard.role !== 'viewer';
}

async function loadProjectVideos() {
    try {
        projectVideos = (await apiRequest(videosEndpoint())).videos || [];
    } catch (error) {
        projectVideos = [];
    }
    showMainVideo();
    renderVideoList();
}

// The main video's thumbnail on the top bar, linking to YouTube
function showMainVideo() {
    const link = document.getElementById('bar-video');
    if (!link) return;
    const main = projectVideos.find(video => video.is_main);
    link.hidden = !main;
    if (!main) return;
    link.href = main.url;
    link.title = `Watch "${main.title || main.video_id}" on YouTube`;
    link.setAttribute('aria-label', link.title);
    const img = link.querySelector('img');
    img.hidden = !main.thumbnail_url;
    if (main.thumbnail_url) img.src = main.thumbnail_url;
}

// stats: open the main video's numbers too (the stage bar's Learn)
async function openVideosModal({ stats = false } = {}) {
    document.getElementById('video-link-form').hidden = !canEditVideos();
    document.getElementById('video-link-error').textContent = '';
    renderVideoList();
    bootstrap.Modal.getOrCreateInstance(document.getElementById('videosModal')).show();
    await Promise.all([loadProjectVideos(), showFinalCut()]);
    const main = projectVideos.find(video => video.is_main) || projectVideos[0];
    if (stats && main && !openVideoStats.has(main.id) && typeof toggleVideoStats === 'function') toggleVideoStats(main.id);
}

// The final cut against the plan (#438) needs final_cut.js and its CSS, which
// the project page fetches only when this dialog first opens (speed budget)
function loadFinalCutModule() {
    if (typeof loadFinalCut === 'function') return Promise.resolve();
    const own = document.querySelector('script[src*="published_videos.js"]');
    const version = own ? new URL(own.src, window.location.href).search : '';
    const style = document.createElement('link');
    style.rel = 'stylesheet';
    style.href = `/static/css/final_cut.css${version}`;
    document.head.appendChild(style);
    return new Promise((resolve) => {
        const script = document.createElement('script');
        script.src = `/static/js/final_cut.js${version}`;
        script.onload = resolve;
        script.onerror = resolve;
        document.body.appendChild(script);
    });
}

async function showFinalCut() {
    await loadFinalCutModule();
    if (typeof loadFinalCut === 'function') await loadFinalCut(storyboardId);
}

// "Published Dec 8, 2026 · 12m 5s", from what is known
function videoMeta(video) {
    const parts = [VIDEO_KIND_NAMES[video.kind] || video.kind];
    if (video.published_at) parts.push(`Published ${formatDate(video.published_at)}`);
    if (video.duration_seconds) parts.push(formatDuration(video.duration_seconds));
    return parts.join(' · ');
}

function videoRow(video) {
    const row = document.createElement('li');
    row.className = 'video-row';
    row.dataset.videoId = video.id;
    const editable = canEditVideos();
    row.innerHTML = `
        <a class="video-thumb" href="${escapeVideoText(video.url)}" target="_blank" rel="noopener">
            ${video.thumbnail_url ? `<img src="${escapeVideoText(video.thumbnail_url)}" alt="">` : '<i class="bi bi-youtube" aria-hidden="true"></i>'}
        </a>
        <div class="video-row-body">
            <a class="video-row-title" href="${escapeVideoText(video.url)}" target="_blank" rel="noopener">${escapeVideoText(video.title || 'Untitled video')}</a>
            <p class="video-row-meta">${escapeVideoText(videoMeta(video))}</p>
            ${video.title ? '' : '<p class="video-row-meta">The title couldn\'t be looked up. Choose Edit to type it.</p>'}
            ${video.is_main ? '<span class="video-main-tag">Main</span>' : ''}
        </div>
        <div class="video-row-actions">
            <button type="button" class="btn btn-light" onclick="toggleVideoStats(${video.id})" aria-expanded="${openVideoStats.has(video.id)}" aria-controls="video-stats-${video.id}">Stats</button>
            ${editable ? `
            ${video.is_main ? '' : `<button type="button" class="btn btn-light" onclick="makeMainVideo(${video.id})">Make main</button>`}
            <button type="button" class="btn btn-light" onclick="editVideoDetails(${video.id})">Edit</button>
            <button type="button" class="btn btn-light" onclick="unlinkVideo(${video.id})" aria-label="Unlink ${escapeVideoText(video.title || 'video')}" title="Unlink">
                <i class="bi bi-x-lg"></i>
            </button>` : ''}
        </div>
        <div class="video-stats" id="video-stats-${video.id}" hidden></div>
    `;
    return row;
}

function renderVideoList() {
    const list = document.getElementById('video-list');
    if (!list) return;
    list.replaceChildren(...projectVideos.map(videoRow));
    document.getElementById('videos-empty').hidden = projectVideos.length > 0;
    openVideoStats.forEach(id => {
        if (projectVideos.some(video => video.id === id) && typeof loadVideoStats === 'function') loadVideoStats(id);
    });
}

async function linkVideo(form) {
    const errorEl = document.getElementById('video-link-error');
    errorEl.textContent = '';
    try {
        const video = await apiRequest(videosEndpoint(), {
            method: 'POST',
            body: JSON.stringify({ url: form.elements.url.value.trim(), kind: form.elements.kind.value || null }),
        });
        form.reset();
        await loadProjectVideos();
        // Linking a video ticks "Upload to YouTube": the stage bar moves on
        if (typeof refreshStageBar === 'function') refreshStageBar();
        if (!video.title) editVideoDetails(video.id);
    } catch (error) {
        errorEl.textContent = error.message;
    }
}

async function updateVideo(id, changes) {
    try {
        await apiRequest(videosEndpoint(`/${id}`), { method: 'PUT', body: JSON.stringify(changes) });
        await loadProjectVideos();
    } catch (error) {
        showFlashMessage(error.message, 'danger');
    }
}

function makeMainVideo(id) {
    return updateVideo(id, { is_main: true });
}

// Type the title, thumbnail, publish date or length by hand, in the row
function editVideoDetails(id) {
    const video = projectVideos.find(v => v.id === id);
    const row = document.querySelector(`.video-row[data-video-id="${id}"]`);
    if (!video || !row) return;
    const form = document.createElement('form');
    form.className = 'video-edit-form';
    form.innerHTML = `
        <div class="row g-2">
            <div class="col-sm-8">
                <label class="form-label" for="video-edit-title-${id}">Title</label>
                <input type="text" class="form-control" id="video-edit-title-${id}" name="title" maxlength="255">
            </div>
            <div class="col-sm-4">
                <label class="form-label" for="video-edit-kind-${id}">Kind</label>
                <select class="form-select" id="video-edit-kind-${id}" name="kind">
                    <option value="main">Main video</option><option value="short">Short</option><option value="live">Live</option>
                </select>
            </div>
            <div class="col-sm-6">
                <label class="form-label" for="video-edit-published-${id}">Published</label>
                <input type="date" class="form-control" id="video-edit-published-${id}" name="published">
            </div>
            <div class="col-sm-6">
                <label class="form-label" for="video-edit-length-${id}">Length</label>
                <input type="text" class="form-control" id="video-edit-length-${id}" name="video_length" placeholder="12:05" inputmode="numeric">
            </div>
        </div>
        <div class="text-danger small" role="alert"></div>
        <div class="video-edit-actions">
            <button type="button" class="btn btn-light" data-action="cancel">Cancel</button>
            <button type="submit" class="btn btn-primary">Save</button>
        </div>`;
    form.elements.title.value = video.title || '';
    form.elements.kind.value = video.kind;
    form.elements.published.value = (video.published_at || '').slice(0, 10);
    form.elements.video_length.value = video.duration_seconds ? formatTimecode(video.duration_seconds) : '';
    form.querySelector('[data-action="cancel"]').onclick = renderVideoList;
    form.onsubmit = async (event) => {
        event.preventDefault();
        try {
            await updateVideo(id, {
                title: form.elements.title.value.trim() || null,
                kind: form.elements.kind.value,
                published_at: form.elements.published.value ? `${form.elements.published.value}T00:00:00Z` : null,
                duration_seconds: parseVideoLength(form.elements.video_length.value),
            });
        } catch (error) {
            form.querySelector('[role="alert"]').textContent = error.message;
        }
    };
    row.replaceChildren(form);
    form.elements.title.focus();
}

// "12:05" or "1:02:05" as seconds; blank is null
function parseVideoLength(text) {
    const value = String(text ?? '').trim();
    if (!value) return null;
    if (!/^\d+(:[0-5]\d){0,2}$/.test(value)) throw new Error('Type the length as minutes:seconds, for example 12:05.');
    return value.split(':').reduce((total, part) => total * 60 + Number(part), 0);
}

async function unlinkVideo(id) {
    const video = projectVideos.find(v => v.id === id);
    const ok = await askConfirm({
        title: 'Unlink this video?',
        body: `"${video?.title || 'This video'}" stays on YouTube; only the link to this project goes.`,
        confirmLabel: 'Unlink',
    });
    if (!ok) return;
    try {
        await apiRequest(videosEndpoint(`/${id}`), { method: 'DELETE' });
        await loadProjectVideos();
    } catch (error) {
        showFlashMessage(error.message, 'danger');
    }
}

function escapeVideoText(text) {
    return String(text ?? '').replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
}

document.getElementById('video-link-form')?.addEventListener('submit', (event) => {
    event.preventDefault();
    linkVideo(event.target);
});
