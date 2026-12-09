// Edit companion (issue #208): the project's script, notes, timeline and
// comments in a narrow panel beside the edit. It follows a playhead: the
// current shot is picked by clicking, by the arrow keys, by typing a timecode,
// or by Final Cut through window.FilmColabCompanion when the workflow
// extension hosts this page in a WKWebView.

const companionStoryboardId = Number(document.body.dataset.storyboardId);

// A shot with no duration counts as this long, as it does on the timeline
const COMPANION_DEFAULT_SHOT_SECONDS = 3;
// Card changes come in bursts (a script save touches many cards): reload once
const COMPANION_RELOAD_DELAY_MS = 300;
const COMPANION_TABS = ['script', 'notes', 'timeline', 'comments'];
const COMPANION_TAB_KEY = 'filmcolab.companion.tab';

const companion = {
    project: null,
    scenes: [],
    shots: [],
    comments: [],
    playhead: 0,
    current: -1,
    sequence: '',
    tab: 'script',
    seekListeners: [],
    socket: null,
    reloadTimer: null,
};

// ---- time ----

// Every shot in order with its scene and its start and end on the timeline
function buildShotTimeline(scenes) {
    const shots = [];
    let start = 0;
    scenes.forEach((scene, sceneIndex) => {
        (scene.shots || []).forEach((shot, shotIndex) => {
            const length = shot.duration || COMPANION_DEFAULT_SHOT_SECONDS;
            shots.push({ ...shot, scene, sceneIndex, shotIndex, start, end: start + length, length });
            start += length;
        });
    });
    return shots;
}

// The shot under the playhead; past the end it is the last shot
function shotIndexAt(shots, seconds) {
    if (!shots.length) return -1;
    const index = shots.findIndex(shot => seconds < shot.end);
    return index === -1 ? shots.length - 1 : index;
}

// "14", "0:14", "1:02:05" or a Final Cut timecode "00:01:02:12" (frames are dropped) as seconds
function parseTimecode(text) {
    const value = String(text ?? '').trim().replace(/;/g, ':');
    if (!/^\d+(:\d{1,2}){0,3}$/.test(value)) return null;
    let parts = value.split(':').map(Number);
    if (parts.length === 4) parts = parts.slice(0, 3);
    if (parts.slice(1).some(part => part > 59)) return null;
    return parts.reduce((total, part) => total * 60 + part, 0);
}

// "1.2": scene 1, shot 2
function shotNumber(shot) {
    return `${shot.sceneIndex + 1}.${shot.shotIndex + 1}`;
}

// ---- the current shot ----

function currentShot() {
    return companion.shots[companion.current] || null;
}

// Move the playhead without telling the host (it came from the host or a reload)
function setPlayhead(seconds) {
    const value = Number(seconds);
    if (!Number.isFinite(value)) return;
    companion.playhead = Math.max(0, value);
    const index = shotIndexAt(companion.shots, companion.playhead);
    if (index !== companion.current) {
        companion.current = index;
        renderCompanion();
    } else {
        renderTime();
    }
}

// The user picked a place: move there and ask the host to move its playhead too
function seekTo(seconds) {
    setPlayhead(seconds);
    companion.seekListeners.forEach(listener => {
        try {
            listener(companion.playhead);
        } catch (error) {
            console.error('Seek listener failed:', error);
        }
    });
    window.webkit?.messageHandlers?.filmcolab?.postMessage({ type: 'seek', seconds: companion.playhead });
}

function seekToShot(index) {
    const shot = companion.shots[index];
    if (shot) seekTo(shot.start);
}

function stepShot(step) {
    if (!companion.shots.length) return;
    const index = Math.min(Math.max(companion.current + step, 0), companion.shots.length - 1);
    seekToShot(index);
}

// ---- rendering ----

function companionText(text) {
    return String(text ?? '').replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
}

// The kind of md2script line, for its colour in the Script tab
function scriptLineClass(line) {
    const text = line.trim();
    if (!text) return 'blank';
    if (text.startsWith('//')) return 'comment';
    if (text.startsWith('###')) return 'scene';
    if (text.startsWith('##')) return 'title';
    if (text.startsWith('!')) return 'direction';
    if (text.startsWith('@')) return 'character';
    if (text.startsWith('>>')) return 'transition';
    if (/^\(.*\)$/.test(text)) return 'parenthetical';
    return 'action';
}

function scriptLinesHTML(markdown) {
    return String(markdown || '').split('\n')
        .filter((line, index, lines) => line.trim() || (lines[index - 1] || '').trim())
        .map(line => `<p class="script-line script-line-${scriptLineClass(line)}">${companionText(line) || '&nbsp;'}</p>`)
        .join('');
}

function renderHeader() {
    const link = document.getElementById('companion-project-link');
    link.textContent = companion.project?.title || 'Project';
    const sequence = document.getElementById('companion-sequence');
    sequence.hidden = !companion.sequence;
    sequence.textContent = companion.sequence;

    const shot = currentShot();
    document.getElementById('shot-number').textContent = shot ? shotNumber(shot) : '';
    document.getElementById('shot-title').textContent = shot ? shot.title : 'No shots yet';
    document.getElementById('shot-meta').textContent = shot
        ? [shot.camera_direction, `${formatTimecode(shot.start)}–${formatTimecode(shot.end)}`].filter(Boolean).join(' · ')
        : '';
}

function renderTime() {
    const total = companion.shots.length ? companion.shots[companion.shots.length - 1].end : 0;
    const input = document.getElementById('companion-timecode');
    if (document.activeElement !== input) input.value = formatTimecode(Math.floor(companion.playhead));
    document.getElementById('companion-total').textContent = `of ${formatTimecode(total)}`;
}

// The current shot's scene: its heading, then each of its shots, the current one marked
function renderScriptTab() {
    const panel = document.getElementById('tab-script');
    const shot = currentShot();
    if (!shot) {
        panel.innerHTML = '';
        return;
    }
    const sceneShots = companion.shots.filter(s => s.sceneIndex === shot.sceneIndex);
    panel.innerHTML = `
        <h2 class="companion-scene-heading">${companionText(shot.scene.title)}</h2>
        ${scriptLinesHTML(shot.scene.markdown_content)}
        ${sceneShots.map(s => `
            <article class="companion-script-shot${s === shot ? ' current' : ''}" data-shot-index="${companion.shots.indexOf(s)}">
                <button type="button" class="companion-script-shot-head" onclick="seekToShot(${companion.shots.indexOf(s)})">
                    <span>${shotNumber(s)}</span> ${companionText(s.title)}
                    <span class="companion-time-tag">${formatTimecode(s.start)}</span>
                </button>
                ${scriptLinesHTML(s.markdown_content)}
            </article>`).join('')}
    `;
    panel.querySelector('.companion-script-shot.current')?.scrollIntoView?.({ block: 'nearest' });
}

// What the edit needs to know about the current shot, then the project's notes
function renderNotesTab() {
    const panel = document.getElementById('tab-notes');
    const shot = currentShot();
    const rows = shot ? [
        ['Shot', `${shotNumber(shot)} ${shot.title}`],
        ['Scene', shot.scene.title],
        ['Camera', shot.camera_direction || 'Not set'],
        ['Length', formatDuration(shot.length)],
        ['On the timeline', `${formatTimecode(shot.start)} to ${formatTimecode(shot.end)}`],
    ] : [];
    panel.innerHTML = `
        ${rows.length ? `<dl class="companion-facts">${rows.map(([term, value]) =>
            `<dt>${term}</dt><dd>${companionText(value)}</dd>`).join('')}</dl>` : ''}
        <h2 class="companion-subheading">Project notes</h2>
        ${companion.project?.notes
            ? `<div class="companion-notes">${companionText(companion.project.notes)}</div>`
            : '<p class="companion-empty">No project notes yet. Add them in the project\'s Notes panel.</p>'}
    `;
}

// Every shot with its start time, grouped by scene; click one to go there
function renderTimelineTab() {
    const panel = document.getElementById('tab-timeline');
    panel.innerHTML = companion.scenes.map((scene, sceneIndex) => `
        <h2 class="companion-subheading scene-colour-${(sceneIndex % 8) + 1}">${sceneIndex + 1}. ${companionText(scene.title)}</h2>
        <ol class="companion-timeline list-unstyled">
            ${companion.shots.filter(s => s.sceneIndex === sceneIndex).map(s => {
                const index = companion.shots.indexOf(s);
                return `<li><button type="button" class="companion-timeline-shot${index === companion.current ? ' current' : ''}"
                    onclick="seekToShot(${index})" ${index === companion.current ? 'aria-current="true"' : ''}>
                    <span class="companion-time-tag">${formatTimecode(s.start)}</span>
                    <span class="companion-timeline-title">${shotNumber(s)} ${companionText(s.title)}</span>
                    <span class="companion-timeline-length">${formatDuration(s.length)}</span>
                </button></li>`;
            }).join('')}
        </ol>`).join('');
    panel.querySelector('.companion-timeline-shot.current')?.scrollIntoView?.({ block: 'nearest' });
}

// Does the comment quote a passage of this shot's script?
function commentOnShot(comment, shot) {
    return Boolean(shot && comment.quote && (shot.markdown_content || '').includes(comment.quote));
}

function commentHTML(comment) {
    return `
        <li class="companion-comment">
            <p class="companion-comment-meta"><strong>${companionText(comment.username)}</strong> · ${formatRelativeTime(comment.created_at)}</p>
            ${comment.quote ? `<blockquote class="companion-quote">${companionText(comment.quote)}</blockquote>` : ''}
            <p class="companion-comment-text">${companionText(comment.content)}</p>
            ${(comment.replies || []).length ? `<p class="companion-comment-meta">${countOf(comment.replies.length, 'reply')}</p>` : ''}
        </li>`;
}

// Open comments: those on the current shot first
function renderCommentsTab() {
    const panel = document.getElementById('tab-comments');
    const shot = currentShot();
    const open = companion.comments.filter(c => !c.resolved);
    const here = open.filter(c => commentOnShot(c, shot));
    const elsewhere = open.filter(c => !here.includes(c));
    if (!open.length) {
        panel.innerHTML = '<p class="companion-empty">No open comments.</p>';
        return;
    }
    panel.innerHTML = `
        <h2 class="companion-subheading">On this shot</h2>
        ${here.length ? `<ul class="list-unstyled">${here.map(commentHTML).join('')}</ul>`
            : '<p class="companion-empty">No comments on this shot.</p>'}
        ${elsewhere.length ? `<h2 class="companion-subheading">Elsewhere in the project</h2>
            <ul class="list-unstyled">${elsewhere.map(commentHTML).join('')}</ul>` : ''}
    `;
}

function renderCompanion() {
    renderHeader();
    renderTime();
    renderScriptTab();
    renderNotesTab();
    renderTimelineTab();
    renderCommentsTab();
    const message = document.getElementById('companion-message');
    message.hidden = companion.shots.length > 0 || !companion.project;
    message.textContent = 'This project has no shots yet. Write the script on the project page and they appear here.';
}

function showCompanionTab(tab) {
    if (!COMPANION_TABS.includes(tab)) return;
    companion.tab = tab;
    try {
        localStorage.setItem(COMPANION_TAB_KEY, tab);
    } catch (error) { /* private browsing: the tab is not remembered */ }
    document.querySelectorAll('.companion-tab').forEach(button => {
        button.setAttribute('aria-selected', String(button.dataset.tab === tab));
    });
    COMPANION_TABS.forEach(name => { document.getElementById(`tab-${name}`).hidden = name !== tab; });
}

// ---- data ----

async function loadCompanion() {
    try {
        const [project, hierarchy, comments] = await Promise.all([
            apiRequest(`/api/storyboards/${companionStoryboardId}`),
            apiRequest(`/api/storyboards/${companionStoryboardId}/cards/hierarchy`),
            apiRequest(`/api/storyboards/${companionStoryboardId}/comments`).catch(() => ({ comments: [] })),
        ]);
        companion.project = project;
        companion.scenes = hierarchy.scenes || [];
        companion.shots = buildShotTimeline(companion.scenes);
        companion.comments = comments.comments || [];
        companion.current = shotIndexAt(companion.shots, companion.playhead);
        document.title = `${project.title} - Edit companion - FilmColab`;
        renderCompanion();
    } catch (error) {
        const message = document.getElementById('companion-message');
        message.hidden = false;
        message.textContent = "Couldn't load the project. Check your connection and try again.";
    }
}

function scheduleReload() {
    clearTimeout(companion.reloadTimer);
    companion.reloadTimer = setTimeout(loadCompanion, COMPANION_RELOAD_DELAY_MS);
}

const COMPANION_QUIET_MESSAGES = new Set(['pong', 'user_joined', 'user_left', 'teleprompter_cue']);

// Live updates: any change to the project's cards reloads it
function connectCompanionSocket() {
    const token = getAuthToken();
    if (!token || !window.WebSocket) return;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(`${protocol}//${window.location.host}/ws/storyboard/${companionStoryboardId}?token=${encodeURIComponent(token)}`);
    const live = document.getElementById('companion-live');
    socket.onopen = () => { live.textContent = 'Live'; };
    socket.onmessage = (event) => {
        let message;
        try {
            message = JSON.parse(event.data);
        } catch (error) {
            return;
        }
        if (!COMPANION_QUIET_MESSAGES.has(message.type)) scheduleReload();
    };
    socket.onclose = (event) => {
        live.textContent = wsRefusalReason(event.code) || 'Offline';
        if (!wsRefusalReason(event.code)) setTimeout(connectCompanionSocket, 5000);
    };
    companion.socket = socket;
}

// ---- the host interface ----

// Sign in with a personal API token handed over by the host; it is kept in memory only
function useToken(token) {
    if (!token) return;
    window.getAuthToken = () => token;
    startCompanion();
}

// The token from #token=... in the address, removed from the address once read
function tokenFromHash() {
    const match = window.location.hash.match(/token=([^&]+)/);
    if (!match) return null;
    history.replaceState(null, '', window.location.pathname + window.location.search);
    return decodeURIComponent(match[1]);
}

let companionStarted = false;

function startCompanion() {
    if (companionStarted) {
        loadCompanion();
        return;
    }
    companionStarted = true;
    loadCompanion();
    connectCompanionSocket();
}

// What the Final Cut workflow extension (or any host) calls
window.FilmColabCompanion = {
    setPlayhead,
    onSeek(callback) {
        if (typeof callback === 'function') companion.seekListeners.push(callback);
    },
    setSequence(name) {
        companion.sequence = String(name ?? '');
        renderHeader();
    },
    useToken,
};

// ---- keyboard and timecode ----

function handleCompanionKeys(event) {
    if (event.target.closest?.('input, textarea, select')) return;
    const steps = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 };
    if (steps[event.key]) {
        event.preventDefault();
        stepShot(steps[event.key]);
    }
}

function handleTimecodeSubmit(event) {
    event.preventDefault();
    const input = document.getElementById('companion-timecode');
    const error = document.getElementById('companion-time-error');
    const seconds = parseTimecode(input.value);
    if (seconds === null) {
        error.textContent = 'Type a time such as 1:05 or 00:01:05:12.';
        return;
    }
    error.textContent = '';
    input.blur();
    seekTo(seconds);
}

document.addEventListener('keydown', handleCompanionKeys);
document.getElementById('companion-time-form').addEventListener('submit', handleTimecodeSubmit);

document.addEventListener('DOMContentLoaded', () => {
    let savedTab = null;
    try {
        savedTab = localStorage.getItem(COMPANION_TAB_KEY);
    } catch (error) { /* private browsing */ }
    showCompanionTab(savedTab || 'script');

    const hashToken = tokenFromHash();
    if (hashToken) {
        useToken(hashToken);
    } else if (getAuthToken()) {
        startCompanion();
    } else if (window.webkit?.messageHandlers?.filmcolab) {
        // Hosted by the extension: it calls FilmColabCompanion.useToken() when signed in
        document.getElementById('companion-message').hidden = false;
        document.getElementById('companion-message').textContent = 'Waiting for Final Cut to sign in…';
        window.webkit.messageHandlers.filmcolab.postMessage({ type: 'ready' });
    } else {
        requireAuth();
    }
});
