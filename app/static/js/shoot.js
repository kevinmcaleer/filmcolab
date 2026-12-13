// Shoot list (issue #199): every shot with its camera direction, script, cast
// and props, sized for a phone on set. One tap marks a shot filmed; a note per
// shot keeps the good take. Changes go out over the project WebSocket.

if (!requireAuth()) {
    throw new Error('Not authenticated');
}

const shootStoryboardId = Number(document.getElementById('shoot').dataset.storyboardId);
const SHOOT_PREFS_KEY = 'filmcolab.shoot';
const SHOOT_RELOAD_DELAY_MS = 300;

const shoot = {
    project: null,
    scenes: [],
    details: {},   // card id -> {cast, props, locations} from the shot list
    grouping: 'scene',
    hideFilmed: false,
    reloadTimer: null,
};

function shootText(text) {
    return String(text ?? '').replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
}

function canMarkShots() {
    return Boolean(shoot.project) && shoot.project.role !== 'viewer';
}

// Needs no more filming: a shot needing a pickup still does, a cut one doesn't (#385)
function isFilmed(shot) {
    return ['filmed', 'edited', 'cut'].includes(shot.shot_status);
}

const SHOOT_STATUS_WORDS = { pickup: 'Needs pickup', edited: 'Edited', cut: 'Cut from the edit' };

// "WORKSHOP" from "INT. WORKSHOP - DAY"; the whole heading when it has no INT./EXT.
function sceneLocation(title) {
    const match = String(title || '').match(/^(?:INT\.?\/EXT\.?|EXT\.?\/INT\.?|INT\.?|EXT\.?|I\/E\.?)\s+(.+?)(?:\s+-\s+[^-]+)?$/i);
    return (match ? match[1] : String(title || '')).trim() || 'No location';
}

// Every shot with its number and scene, in script order
function allShots() {
    return shoot.scenes.flatMap((scene, sceneIndex) => (scene.shots || []).map((shot, shotIndex) => ({
        ...shot, scene, number: `${sceneIndex + 1}.${shotIndex + 1}`,
    })));
}

// [heading, shots] groups by scene or by location, in order of first appearance
function shootGroups() {
    const groups = new Map();
    allShots().forEach(shot => {
        const key = shoot.grouping === 'location' ? sceneLocation(shot.scene.title) : `${shot.scene.id}`;
        if (!groups.has(key)) {
            groups.set(key, [shoot.grouping === 'location' ? key : shot.scene.title, []]);
        }
        groups.get(key)[1].push(shot);
    });
    return [...groups.values()];
}

function progressText(shots) {
    return `${shots.filter(isFilmed).length} of ${countOf(shots.length, 'shot')} filmed`;
}

function scriptPreview(markdown) {
    return String(markdown || '').split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('//'))
        .map(line => `<p class="shoot-line${line.startsWith('@') ? ' is-character' : ''}">${shootText(line)}</p>`).join('');
}

// `// Note:` lines in the shot's script (issue #209)
function shotNotes(markdown) {
    return String(markdown || '').split('\n')
        .map(line => line.trim().match(/^\/\/\s*note\s*:\s*(.*)$/i)?.[1]?.trim()).filter(Boolean);
}

// The shot's kind and its camera direction, without saying the same thing twice:
// "Talking head" for TALKING HEAD, "Close-up · CLOSE ON THE SERVO" (issue 325)
function shotSetupText(direction) {
    const label = typeof shotKindLabel === 'function' ? shotKindLabel(direction) : null;
    const plain = text => String(text || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!label) return direction || '';
    return plain(label) === plain(direction) ? label : [label, direction].filter(Boolean).join(' · ');
}

const CUE_ICONS = { broll: 'bi-camera-reels', on_screen: 'bi-fonts' };
const CUE_WORDS = { broll: 'B-roll', on_screen: 'On screen' };

// "// B-roll:" and "// On screen:" cues, one line each
function shotCuesHTML(markdown) {
    if (typeof shotCues !== 'function') return '';
    return shotCues(markdown).map(cue => `<p class="shoot-meta"><i class="bi ${CUE_ICONS[cue.kind]}" aria-hidden="true"></i> `
        + `${CUE_WORDS[cue.kind]}: ${shootText(cue.text)}</p>`).join('');
}

function shotHTML(shot) {
    const details = shoot.details[shot.id] || {};
    const people = [...(details.cast || [])];
    const props = (details.props || []).map(p => p.quantity > 1 ? `${p.name} (${p.quantity})` : p.name);
    const filmed = isFilmed(shot);
    const editable = canMarkShots();
    return `
        <li class="shoot-shot${filmed ? ' is-filmed' : ''}" data-card-id="${shot.id}">
            <button type="button" class="shoot-mark" onclick="toggleFilmed(${shot.id})" ${editable ? '' : 'disabled'}
                    aria-pressed="${filmed}" aria-label="${filmed ? 'Filmed' : 'Mark filmed'}: ${shootText(shot.title)}">
                <i class="bi ${filmed ? 'bi-check-circle-fill' : 'bi-circle'}" aria-hidden="true"></i>
            </button>
            <div class="shoot-shot-body">
                <p class="shoot-shot-title"><span class="shoot-number">${shot.number}</span> ${shootText(shot.title)}</p>
                <p class="shoot-meta">${shootText([shotSetupText(shot.camera_direction), formatDuration(shot.duration || 3),
                    SHOOT_STATUS_WORDS[shot.shot_status] || ''].filter(Boolean).join(' · '))}</p>
                ${scriptPreview(shot.markdown_content)}
                ${shotCuesHTML(shot.markdown_content)}
                ${shotNotes(shot.markdown_content).map(note => `<p class="shoot-meta"><i class="bi bi-sticky" aria-hidden="true"></i> ${shootText(note)}</p>`).join('')}
                ${people.length ? `<p class="shoot-meta"><i class="bi bi-person" aria-hidden="true"></i> ${shootText(people.join(', '))}</p>` : ''}
                ${props.length ? `<p class="shoot-meta"><i class="bi bi-box" aria-hidden="true"></i> ${shootText(props.join(', '))}</p>` : ''}
                <label class="visually-hidden" for="shoot-note-${shot.id}">Note for ${shootText(shot.title)}</label>
                <input type="text" class="form-control shoot-note" id="shoot-note-${shot.id}" maxlength="2000"
                       placeholder="Note, for example: take 3 is the one" value="${shootText(shot.shoot_note || '')}"
                       ${editable ? '' : 'readonly'} onchange="saveShootNote(${shot.id}, this.value)">
            </div>
        </li>`;
}

function renderShoot() {
    const shots = allShots();
    document.getElementById('shoot-project').textContent = shoot.project?.title || 'Project';
    document.getElementById('shoot-progress').textContent = shots.length ? progressText(shots) : '';
    document.getElementById('shoot-readonly').hidden = !shoot.project || canMarkShots();

    const groups = shootGroups().map(([heading, groupShots]) => {
        const visible = shoot.hideFilmed ? groupShots.filter(s => !isFilmed(s)) : groupShots;
        if (!visible.length) return '';
        return `
            <section class="shoot-group">
                <h2 class="shoot-group-title">${shootText(heading)} <span>${progressText(groupShots)}</span></h2>
                <ol class="list-unstyled shoot-list">${visible.map(shotHTML).join('')}</ol>
            </section>`;
    }).join('');
    document.getElementById('shoot-groups').innerHTML = groups;

    const empty = document.getElementById('shoot-empty');
    empty.hidden = Boolean(groups);
    empty.textContent = shots.length ? 'Every shot is filmed.' : 'This project has no shots yet. Write the script on the project page and they appear here.';
}

async function updateShot(cardId, changes) {
    const shot = allShots().find(s => s.id === cardId);
    if (!shot) return;
    const target = shoot.scenes.flatMap(s => s.shots || []).find(s => s.id === cardId);
    const before = { shot_status: target.shot_status, shoot_note: target.shoot_note };
    Object.assign(target, changes);
    renderShoot();
    try {
        await apiRequest(`/api/storyboards/${shootStoryboardId}/cards/${cardId}`, {
            method: 'PUT', body: JSON.stringify(changes),
        });
        // "1 of 6" on the stage bar, and the next step once every shot is filmed
        if ('shot_status' in changes && typeof refreshStageBar === 'function') refreshStageBar();
    } catch (error) {
        Object.assign(target, before);
        renderShoot();
        showFlashMessage(`Couldn't save "${shot.title}". Check your connection and try again.`, 'danger');
    }
}

// One tap: planned becomes filmed; a filmed shot goes back to planned
function toggleFilmed(cardId) {
    const shot = allShots().find(s => s.id === cardId);
    if (!shot || !canMarkShots()) return;
    return updateShot(cardId, { shot_status: isFilmed(shot) ? 'planned' : 'filmed' });
}

function saveShootNote(cardId, value) {
    return updateShot(cardId, { shoot_note: value.trim() || null });
}

function saveShootPrefs() {
    try {
        localStorage.setItem(SHOOT_PREFS_KEY, JSON.stringify({ grouping: shoot.grouping, hideFilmed: shoot.hideFilmed }));
    } catch (error) { /* private browsing: not remembered */ }
}

function setShootGrouping(grouping) {
    shoot.grouping = grouping === 'location' ? 'location' : 'scene';
    ['scene', 'location'].forEach(name => {
        const button = document.getElementById(`group-${name}`);
        button.classList.toggle('active', name === shoot.grouping);
        button.setAttribute('aria-pressed', String(name === shoot.grouping));
    });
    saveShootPrefs();
    renderShoot();
}

function setHideFilmed(hide) {
    shoot.hideFilmed = Boolean(hide);
    document.getElementById('hide-filmed').checked = shoot.hideFilmed;
    saveShootPrefs();
    renderShoot();
}

async function loadShoot() {
    try {
        const [project, hierarchy, list] = await Promise.all([
            apiRequest(`/api/storyboards/${shootStoryboardId}`),
            apiRequest(`/api/storyboards/${shootStoryboardId}/cards/hierarchy`),
            apiRequest(`/api/lists/storyboards/${shootStoryboardId}/shots?format=json`).catch(() => ({ shots: [] })),
        ]);
        shoot.project = project;
        shoot.scenes = hierarchy.scenes || [];
        shoot.details = Object.fromEntries((list.shots || []).map(item => [item.card_id, item]));
        document.title = `${project.title} - Shoot list - FilmColab`;
        renderShoot();
    } catch (error) {
        showFlashMessage("Couldn't load the project. Check your connection and try again.", 'danger');
    }
}

// Someone else marked a shot or changed the script: reload once the burst is over.
// A reload while a note is being typed waits, so the typing is not lost.
function scheduleShootReload() {
    clearTimeout(shoot.reloadTimer);
    shoot.reloadTimer = setTimeout(() => {
        if (document.activeElement?.classList.contains('shoot-note')) {
            scheduleShootReload();
            return;
        }
        loadShoot();
    }, SHOOT_RELOAD_DELAY_MS);
}

const SHOOT_QUIET_MESSAGES = new Set(['pong', 'user_joined', 'user_left', 'teleprompter_cue']);

function connectShootSocket() {
    const token = getAuthToken();
    if (!token || !window.WebSocket) return;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(`${protocol}//${window.location.host}/ws/storyboard/${shootStoryboardId}?token=${encodeURIComponent(token)}`);
    const live = document.getElementById('shoot-live');
    socket.onopen = () => { live.textContent = 'Live'; };
    socket.onmessage = (event) => {
        try {
            if (!SHOOT_QUIET_MESSAGES.has(JSON.parse(event.data).type)) scheduleShootReload();
        } catch (error) { /* not JSON: ignore */ }
    };
    socket.onclose = (event) => {
        live.textContent = wsRefusalReason(event.code) || 'Offline';
        if (!wsRefusalReason(event.code)) setTimeout(connectShootSocket, 5000);
    };
}

document.addEventListener('DOMContentLoaded', () => {
    try {
        const prefs = JSON.parse(localStorage.getItem(SHOOT_PREFS_KEY)) || {};
        shoot.grouping = prefs.grouping === 'location' ? 'location' : 'scene';
        shoot.hideFilmed = Boolean(prefs.hideFilmed);
    } catch (error) { /* no saved preferences */ }
    setShootGrouping(shoot.grouping);
    document.getElementById('hide-filmed').checked = shoot.hideFilmed;
    loadShoot();
    connectShootSocket();
});
