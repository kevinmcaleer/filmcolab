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
    bring: [],     // [heading, things]: every part, prop and other thing with the shots that need it (issue 363)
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
        ...shot, scene, sceneIndex, number: `${sceneIndex + 1}.${shotIndex + 1}`,
    })));
}

const SHOOT_GROUPINGS = ['scene', 'location', 'setup'];

// A solo creator's setups (issue 334), in the order they are usually filmed:
// everything on the tripod, then the overhead rig, then the screen
const SETUPS = [
    ['talking_head', 'Talking head'],
    ['top_down', 'Top-down'],
    ['screen_recording', 'Screen recording'],
    ['broll', 'B-roll'],
    ['other', 'Other shots'],
];

function shotSetup(shot) {
    const kind = typeof shotKind === 'function' ? shotKind(shot.camera_direction) : null;
    return SETUPS.some(([key]) => key === kind) ? kind : 'other';
}

// [heading, shots] groups by scene, location or setup. Scenes and locations
// come in order of first appearance, setups in SETUPS order; shots keep
// script order inside a group.
function shootGroups() {
    const groups = new Map();
    if (shoot.grouping === 'setup') SETUPS.forEach(([key, label]) => groups.set(key, [label, []]));
    allShots().forEach(shot => {
        const key = shoot.grouping === 'location' ? sceneLocation(shot.scene.title)
            : shoot.grouping === 'setup' ? shotSetup(shot) : `${shot.scene.id}`;
        if (!groups.has(key)) {
            groups.set(key, [shoot.grouping === 'location' ? key : shot.scene.title, []]);
        }
        groups.get(key)[1].push(shot);
    });
    return [...groups.values()].filter(([, shots]) => shots.length);
}

function shotSeconds(shot) {
    return shot.duration || 3;
}

function progressText(shots) {
    return `${shots.filter(isFilmed).length} of ${countOf(shots.length, 'shot')} filmed`;
}

// "2 of 5 shots filmed · 1m 10s" for a group heading
function groupSummary(shots) {
    return `${progressText(shots)} · ${formatDuration(shots.reduce((sum, shot) => sum + shotSeconds(shot), 0))}`;
}

// Recorded rather than filmed: a screen recording, or a shot that is all voice-over
function isRecordedShot(shot) {
    if (shotSetup(shot) === 'screen_recording') return true;
    const cues = String(shot.markdown_content || '').split('\n').map(line => line.trim()).filter(line => line.startsWith('@'));
    return cues.length > 0 && cues.every(cue => /\((V\.?O\.?|VO|VOICE[- ]?OVER)\)/i.test(cue));
}

// A title someone typed, else the first words of what the shot says or shows,
// so an untitled shot is not "MEDIUM SHOT" twice (issue 334)
function shotListTitle(shot) {
    const title = String(shot.title || '').trim();
    const direction = String(shot.camera_direction || '').trim();
    if (title && title.toUpperCase() !== direction.toUpperCase()) return title;
    const line = String(shot.markdown_content || '').split('\n').map(l => l.trim())
        .find(l => l && !/^(@|!|#|>|\/\/|\()/.test(l));
    if (!line) return title || 'Untitled shot';
    const words = line.split(/\s+/);
    return words.length > 8 ? `${words.slice(0, 8).join(' ')}…` : line;
}

// The shot's words in the reading font: a cue such as "@KEV" becomes a small
// "KEV" label in front of the line it introduces, so no script markup shows
function scriptPreview(markdown) {
    const lines = String(markdown || '').split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('//'));
    let speaker = '';
    return lines.map(line => {
        if (line.startsWith('@')) {
            speaker = typeof speakerName === 'function' ? speakerName(line.slice(1)) : line.slice(1);
            return '';
        }
        const label = speaker ? `<span class="shoot-cue">${shootText(speaker)}</span> ` : '';
        speaker = '';
        return `<p class="shoot-line">${label}${shootText(line)}</p>`;
    }).join('');
}

// A small picture of the shot, where the page has the drawings (wide screens)
function shotThumbHTML(shot) {
    if (typeof shotThumbnailSvg !== 'function') return '';
    return `<div class="shoot-thumb scene-colour-${(shot.sceneIndex % 8) + 1}" aria-hidden="true">${shotThumbnailSvg(shot, { title: false })}</div>`;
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
    if (!label) return calmCaps(direction || '');
    return plain(label) === plain(direction) ? label : [label, direction].filter(Boolean).join(' · ');
}

const CUE_ICONS = { broll: 'bi-camera-reels', on_screen: 'bi-fonts', slide: 'bi-easel' };
const CUE_WORDS = { broll: 'B-roll', on_screen: 'On screen', slide: 'Slide' };

// "// B-roll:", "// On screen:" and "// Slide:" cues, one line each
function shotCuesHTML(markdown) {
    if (typeof shotCues !== 'function') return '';
    return shotCues(markdown).map(cue => `<p class="shoot-meta"><i class="bi ${CUE_ICONS[cue.kind]}" aria-hidden="true"></i> `
        + `${CUE_WORDS[cue.kind]}: ${shootText(cue.text)}</p>`).join('');
}

// The slides a group's shots show, in order, once each (issue 449)
function groupSlides(shots) {
    if (typeof shotCues !== 'function') return [];
    const titles = shots.flatMap(shot => shotCues(shot.markdown_content).filter(cue => cue.kind === 'slide').map(cue => cue.text));
    return [...new Set(titles)];
}

function groupSlidesHTML(shots) {
    const slides = groupSlides(shots);
    if (!slides.length) return '';
    return `<p class="shoot-meta shoot-group-slides"><i class="bi bi-easel" aria-hidden="true"></i> `
        + `${slides.length === 1 ? 'Slide' : 'Slides'}: ${shootText(slides.join(', '))}</p>`;
}

function shotHTML(shot) {
    const details = shoot.details[shot.id] || {};
    const people = [...(details.cast || [])];
    const props = (details.props || []).map(p => p.quantity > 1 ? `${p.name} (${p.quantity})` : p.name);
    const filmed = isFilmed(shot);
    const editable = canMarkShots();
    const title = shotListTitle(shot);
    const done = isRecordedShot(shot) ? ['Recorded', 'Mark recorded'] : ['Filmed', 'Mark filmed'];
    return `
        <li class="shoot-shot${filmed ? ' is-filmed' : ''}" data-card-id="${shot.id}">
            <button type="button" class="shoot-mark" onclick="toggleFilmed(${shot.id})" ${editable ? '' : 'disabled'}
                    aria-pressed="${filmed}" aria-label="${filmed ? done[0] : done[1]}: ${shootText(title)}">
                <i class="bi ${filmed ? 'bi-check-circle-fill' : 'bi-circle'}" aria-hidden="true"></i>
            </button>
            ${shotThumbHTML(shot)}
            <div class="shoot-shot-body">
                <p class="shoot-shot-title"><span class="shoot-number">${shot.number}</span> ${shootText(title)}</p>
                <p class="shoot-meta">${shootText([shotSetupText(shot.camera_direction), formatDuration(shotSeconds(shot)),
                    SHOOT_STATUS_WORDS[shot.shot_status] || (filmed && isRecordedShot(shot) ? 'Recorded' : '')].filter(Boolean).join(' · '))}</p>
                ${scriptPreview(shot.markdown_content)}
                ${shotCuesHTML(shot.markdown_content)}
                ${shotNotes(shot.markdown_content).map(note => `<p class="shoot-meta"><i class="bi bi-sticky" aria-hidden="true"></i> ${shootText(note)}</p>`).join('')}
                ${people.length ? `<p class="shoot-meta"><i class="bi bi-person" aria-hidden="true"></i> ${shootText(people.join(', '))}</p>` : ''}
                ${props.length ? `<p class="shoot-meta"><i class="bi bi-box" aria-hidden="true"></i> ${shootText(props.join(', '))}</p>` : ''}
                <label class="visually-hidden" for="shoot-note-${shot.id}">Note for ${shootText(shot.title)}</label>
                <input type="text" class="form-control shoot-note" id="shoot-note-${shot.id}" maxlength="2000"
                       placeholder="Note, for example: take 3 is the one" value="${shootText(shot.shoot_note || '')}"
                       ${editable ? '' : 'readonly'} onchange="saveShootNote(${shot.id}, this.value)">
                <button type="button" class="shoot-read" onclick="readOnTeleprompter(${shot.id})">
                    <i class="bi bi-tv" aria-hidden="true"></i> Read on teleprompter
                </button>
            </div>
        </li>`;
}

// What to bring for the shots still to film (issue 363): the parts and props
// the script lists, each once. A thing only filmed shots need drops off.
function thingsToBring() {
    const waiting = new Set(allShots().filter(shot => !isFilmed(shot)).map(shot => shot.number));
    const needed = (items) => items.filter(item => !(item.shots || []).length || item.shots.some(number => waiting.has(number)));
    return shoot.bring.map(([heading, items]) => [heading, needed(items)]).filter(([, items]) => items.length);
}

function renderBring() {
    const holder = document.getElementById('shoot-bring');
    if (!holder) return;
    const groups = thingsToBring();
    const count = groups.reduce((total, [, items]) => total + items.length, 0);
    const wasOpen = Boolean(holder.querySelector('details')?.open);
    holder.hidden = !count;
    holder.innerHTML = !count ? '' : `
        <details class="shoot-bring"${wasOpen ? ' open' : ''}>
            <summary>What to bring <span class="shoot-bring-count">${count} ${count === 1 ? 'thing' : 'things'}</span></summary>
            ${groups.map(([heading, items]) => `
            <p class="shoot-bring-group"><span class="shoot-bring-heading">${heading}</span>
                ${shootText(items.map(item => item.quantity > 1 ? `${item.name} (${item.quantity})` : item.name).join(', '))}</p>`).join('')}
        </details>`;
}

function renderShoot() {
    renderBring();
    const shots = allShots();
    document.getElementById('shoot-project').textContent = shoot.project?.title || 'Project';
    document.getElementById('shoot-progress').textContent = shots.length ? progressText(shots) : '';
    const bar = document.getElementById('shoot-bar');
    if (bar) {
        bar.hidden = !shots.length;
        bar.style.setProperty('--done', `${shots.length ? Math.round(100 * shots.filter(isFilmed).length / shots.length) : 0}%`);
    }
    document.getElementById('shoot-readonly').hidden = !shoot.project || canMarkShots();

    const groups = shootGroups().map(([heading, groupShots]) => {
        const visible = shoot.hideFilmed ? groupShots.filter(s => !isFilmed(s)) : groupShots;
        if (!visible.length) return '';
        return `
            <section class="shoot-group">
                <h2 class="shoot-group-title">${shootText(heading)} <span>${groupSummary(groupShots)}</span></h2>
                ${groupSlidesHTML(groupShots)}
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

// Open the teleprompter at this shot. Any teleprompter already open, such as
// the paired phone, goes there too; one opened next starts there.
let shootSocket = null;

function readOnTeleprompter(cardId) {
    if (shootSocket && shootSocket.readyState === WebSocket.OPEN) {
        shootSocket.send(JSON.stringify({ type: 'teleprompter_seek', card_id: cardId, line: 0 }));
    }
    // One tab for the teleprompter, so a second press reuses it
    window.open(`/storyboards/${shootStoryboardId}/teleprompter`, `filmcolab-teleprompter-${shootStoryboardId}`);
}

function setShootGrouping(grouping) {
    shoot.grouping = SHOOT_GROUPINGS.includes(grouping) ? grouping : 'scene';
    SHOOT_GROUPINGS.forEach(name => {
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
        const [project, hierarchy, list, bring] = await Promise.all([
            apiRequest(`/api/storyboards/${shootStoryboardId}`),
            apiRequest(`/api/storyboards/${shootStoryboardId}/cards/hierarchy`),
            apiRequest(`/api/lists/storyboards/${shootStoryboardId}/shots?format=json`).catch(() => ({ shots: [] })),
            apiRequest(`/api/lists/storyboards/${shootStoryboardId}/bring?format=json`).catch(() => ({ items: {} })),
        ]);
        shoot.project = project;
        shoot.scenes = hierarchy.scenes || [];
        shoot.details = Object.fromEntries((list.shots || []).map(item => [item.card_id, item]));
        shoot.bring = Object.entries(bring.items || {}).map(([key, items]) => [(bring.labels || {})[key] || key, items || []]);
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
    const socket = openSocket(`/ws/storyboard/${shootStoryboardId}`, token);
    shootSocket = socket;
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
        shoot.grouping = SHOOT_GROUPINGS.includes(prefs.grouping) ? prefs.grouping : 'scene';
        shoot.hideFilmed = Boolean(prefs.hideFilmed);
    } catch (error) { /* no saved preferences */ }
    setShootGrouping(shoot.grouping);
    document.getElementById('hide-filmed').checked = shoot.hideFilmed;
    loadShoot();
    connectShootSocket();
});
