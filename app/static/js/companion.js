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
    details: {},   // card id -> {cast, props, locations} from the shot list
    playhead: 0,
    current: -1,
    sequence: '',
    // Following a real edit rather than FilmColab's export (issue #390): shot
    // starts pinned in that Final Cut project, card id -> seconds
    realCut: false,
    starts: {},
    tab: 'script',
    seekListeners: [],
    socket: null,
    reloadTimer: null,
};

// ---- time ----

// Every shot in order with its scene and its start and end on the timeline.
// With starts pinned in a real cut (issue #390), a pinned shot starts there
// and the ones after it follow at their planned lengths until the next pin;
// a shot then runs until the next one starts.
function buildShotTimeline(scenes, starts = {}) {
    const shots = [];
    let start = 0;
    scenes.forEach((scene, sceneIndex) => {
        // Note cards sit among the shots but take no time
        (scene.shots || []).filter(shot => shot.card_type !== 'note').forEach((shot, shotIndex) => {
            const planned = shot.duration || COMPANION_DEFAULT_SHOT_SECONDS;
            const pinned = Number.isFinite(starts[shot.id]) ? starts[shot.id] : null;
            const previous = shots.length ? shots[shots.length - 1].start : 0;
            if (pinned !== null) start = Math.max(pinned, previous);
            shots.push({ ...shot, scene, sceneIndex, shotIndex, start, end: start + planned, length: planned, planned,
                         pinned: pinned !== null });
            start += planned;
        });
    });
    shots.forEach((shot, index) => {
        const next = shots[index + 1];
        if (next && next.start > shot.start) {
            shot.end = next.start;
            shot.length = shot.end - shot.start;
        }
    });
    return shots;
}

// Rebuild the times after the starts or the cards change, keeping the playhead
function retimeShots() {
    companion.shots = buildShotTimeline(companion.scenes, companion.realCut ? companion.starts : {});
    companion.current = shotIndexAt(companion.shots, companion.playhead);
}

// The starts pinned in the open Final Cut project, when it's a real cut
async function loadSequenceStarts() {
    if (!companion.realCut || !companion.sequence) {
        companion.starts = {};
        return;
    }
    const sequence = companion.sequence;
    try {
        const data = await apiRequest(`/api/storyboards/${companionStoryboardId}/sequence-starts?sequence=${encodeURIComponent(sequence)}`);
        if (sequence !== companion.sequence) return;
        companion.starts = Object.fromEntries((data.starts || []).map(row => [row.card_id, row.start_seconds]));
    } catch (error) {
        companion.starts = {};
    }
}

// "Starts here": pin a shot to the playhead in the open Final Cut project
async function pinShotStart(index) {
    const shot = companion.shots[index];
    if (!shot || !companion.realCut || !companion.sequence || !canAddNotes()) return;
    try {
        const data = await apiRequest(`/api/storyboards/${companionStoryboardId}/sequence-starts/${shot.id}`, {
            method: 'PUT',
            body: JSON.stringify({ sequence_name: companion.sequence, start_seconds: Math.max(0, companion.playhead) }),
        });
        companion.starts = Object.fromEntries((data.starts || []).map(row => [row.card_id, row.start_seconds]));
        retimeShots();
        renderCompanion();
    } catch (error) {
        showCompanionMessage(`Couldn't line up "${shot.title}". ${error.message}`);
    }
}

async function unpinShotStart(index) {
    const shot = companion.shots[index];
    if (!shot || !companion.realCut || !companion.sequence || !canAddNotes()) return;
    try {
        await apiRequest(`/api/storyboards/${companionStoryboardId}/sequence-starts/${shot.id}?sequence=${encodeURIComponent(companion.sequence)}`,
            { method: 'DELETE' });
        delete companion.starts[shot.id];
        retimeShots();
        renderCompanion();
    } catch (error) {
        showCompanionMessage(`Couldn't unpin "${shot.title}". ${error.message}`);
    }
}

// The "Starts here" button for a shot, and its pin when it has one
function startsHereHTML(shot, index) {
    if (!companion.realCut || !companion.sequence || !canAddNotes()) return '';
    const pin = shot.pinned ? `<span class="companion-pin">Lined up at ${formatTimecode(Math.floor(shot.start))}
            <button type="button" class="btn btn-link" onclick="unpinShotStart(${index})">Unpin</button></span>` : '';
    return `<span class="companion-starts-here">
            <button type="button" class="btn btn-light" onclick="pinShotStart(${index})"
                    title="Line this shot up with your cut: it starts at the playhead">Starts here</button>${pin}</span>`;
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
    if (COMPANION_SLIDE_CUE.test(text)) return 'slide';
    if (text.startsWith('//')) return 'comment';
    if (text.startsWith('###')) return 'scene';
    if (text.startsWith('##')) return 'title';
    if (text.startsWith('!')) return 'direction';
    if (text.startsWith('@')) return 'character';
    if (text.startsWith('>>')) return 'transition';
    if (/^\(.*\)$/.test(text)) return 'parenthetical';
    return 'action';
}

// `// Slide: What you need`: the slide that is up from that line (issue 449)
const COMPANION_SLIDE_CUE = /^\/\/\s*slide\s*:\s*(.+)$/i;

function slideCuesIn(markdown) {
    return String(markdown || '').split('\n').map(line => line.trim().match(COMPANION_SLIDE_CUE)?.[1]?.trim()).filter(Boolean);
}

// The slide up at the shot: its own last slide cue, else the last one before it
// (a cue in a scene's own text counts from that scene's first shot)
function slideAtShot(shots, shot) {
    let slide = null;
    let scene = null;
    for (const s of shots) {
        const cues = s.sceneIndex !== scene ? slideCuesIn(s.scene?.markdown_content) : [];
        scene = s.sceneIndex;
        cues.push(...slideCuesIn(s.markdown_content));
        if (cues.length) slide = cues[cues.length - 1];
        if (s === shot) break;
    }
    return slide;
}

function slideNowHTML(shot) {
    const slide = slideAtShot(companion.shots, shot);
    if (!slide) return '';
    return `<p class="companion-slide-now"><i class="bi bi-easel" aria-hidden="true"></i> Slide: ${companionText(slide)}</p>`;
}

// An `// On screen: Part list` cue's text (issue #325), or null
const ON_SCREEN_CUE = /^\/\/\s*on[- ]screen(?: text)?\s*:\s*(.+)$/i;
function onScreenText(line) {
    return line.trim().match(ON_SCREEN_CUE)?.[1]?.trim() || null;
}

function inFinalCut() {
    return Boolean(window.webkit?.messageHandlers?.filmcolab);
}

// Inside Final Cut, an on-screen text cue gets a button that offers it to the
// panel as a title to drag onto the timeline, lasting the shot (issue #386)
function scriptLinesHTML(markdown, seconds = null) {
    return String(markdown || '').split('\n')
        .filter((line, index, lines) => line.trim() || (lines[index - 1] || '').trim())
        .map(line => {
            const onScreen = inFinalCut() ? onScreenText(line) : null;
            const button = onScreen ? `<button type="button" class="companion-title-grip" data-title="${companionText(onScreen)}"
                    data-seconds="${seconds || ''}" onclick="offerTitle(this.dataset.title, Number(this.dataset.seconds) || null)"
                    title="Drag this onto the Final Cut timeline as a title" aria-label="Title for Final Cut: ${companionText(onScreen)}">
                    <i class="bi bi-grip-vertical" aria-hidden="true"></i></button>` : '';
            return `<p class="script-line script-line-${scriptLineClass(line)}${button ? ' has-title-grip' : ''}">${button}${companionText(line) || '&nbsp;'}</p>`;
        })
        .join('');
}

// Hand the panel a title to drag (issue #386); the panel fetches the FCPXML
let lastOfferedTitle = '';
function offerTitle(text, seconds = null) {
    const clean = String(text || '').split(/\s+/).join(' ').trim().slice(0, 500);
    if (!clean || !inFinalCut()) return;
    lastOfferedTitle = clean;
    window.webkit.messageHandlers.filmcolab.postMessage({ type: 'title', text: clean, seconds: seconds || COMPANION_DEFAULT_SHOT_SECONDS });
}

// Text selected in the Script tab is offered as a title too
function offerSelectedTitle() {
    const selected = String(window.getSelection?.() || '').split(/\s+/).join(' ').trim();
    if (selected && selected !== lastOfferedTitle) offerTitle(selected);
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
    const commentLabelEl = document.getElementById('companion-comment-label');
    if (commentLabelEl && currentShot()) commentLabelEl.textContent = commentLabel(currentShot());
    placeStripPlayhead();
    const nextIn = document.getElementById('companion-next-in');
    const next = companion.shots[companion.current + 1];
    if (nextIn && next) nextIn.textContent = nextShotIn(next);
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
    // A note being typed survives the playhead moving on
    const typed = document.getElementById('companion-script-note')?.value || '';
    const typing = document.activeElement?.id === 'companion-script-note';
    panel.innerHTML = `
        <h2 class="companion-scene-heading">${companionText(shot.scene.title)}</h2>
        ${slideNowHTML(shot)}
        ${scriptLinesHTML(shot.scene.markdown_content)}
        ${sceneShots.map(s => `
            <article class="companion-script-shot${s === shot ? ' current' : ''}" data-shot-index="${companion.shots.indexOf(s)}">
                <button type="button" class="companion-script-shot-head" onclick="seekToShot(${companion.shots.indexOf(s)})">
                    <span>${shotNumber(s)}</span> ${companionText(s.title)}
                    <span class="companion-time-tag">${formatTimecode(s.start)}</span>
                </button>
                ${scriptLinesHTML(s.markdown_content, s.length)}
                ${s === shot ? currentShotToolsHTML(s, companion.shots.indexOf(s)) : ''}
            </article>`).join('')}
        ${nextShotHTML(companion.shots.indexOf(shot))}
    `;
    const note = document.getElementById('companion-script-note');
    if (note) {
        note.value = typed;
        if (typing) note.focus();
    }
    panel.querySelector('.companion-script-shot.current')?.scrollIntoView?.({ block: 'nearest' });
}

// What the Timeline tab says about where its times come from
function timelineHint() {
    if (!companion.realCut) {
        return 'Lengths are planned from the script. Open your edit in Final Cut and tap Starts here on each shot to follow the real cut.';
    }
    const lined = companion.shots.filter(shot => shot.pinned).length;
    if (!lined) return `Following ${companionText(companion.sequence)}. Tap Starts here on a shot when the playhead reaches it to line it up.`;
    return `Following ${companionText(companion.sequence)}: ${lined} of ${countOf(companion.shots.length, 'shot')} lined up. The rest follow at their planned lengths.`;
}

// ---- what's next (issue #387) ----

// `// B-roll: ...` and `// On screen: ...` cues in a shot's text, as [kind, text]
const SHOT_CUE = /^\/\/\s*(b[- ]?roll|on[- ]screen(?: text)?)\s*:\s*(.+)$/i;
function shotCues(markdown) {
    return String(markdown || '').split('\n')
        .map(line => line.trim().match(SHOT_CUE))
        .filter(Boolean)
        .map(match => [/^b/i.test(match[1]) ? 'broll' : 'on_screen', match[2].trim()]);
}

// "in 0:07": how long until the next shot starts
function nextShotIn(next) {
    return `in ${formatTimecode(Math.max(0, Math.ceil(next.start - companion.playhead)))}`;
}

// Under the shot at the playhead: the next shot, its camera direction and its
// B-roll and on-screen cues, so the editor has them ready before it comes up
function nextShotHTML(index) {
    const next = companion.shots[index + 1];
    if (!next) return '';
    const cues = shotCues(next.markdown_content);
    const icon = { broll: 'bi-camera-reels', on_screen: 'bi-fonts' };
    const label = { broll: 'B-roll', on_screen: 'On screen' };
    return `
        <aside class="companion-next" aria-label="Next shot">
            <button type="button" class="companion-next-head" onclick="seekToShot(${index + 1})">
                <span class="companion-next-label">Next</span>
                <span>${shotNumber(next)} ${companionText(next.title)}</span>
                <span class="companion-time-tag" id="companion-next-in">${nextShotIn(next)}</span>
            </button>
            ${startsHereHTML(next, index + 1)}
            ${next.camera_direction ? `<p class="companion-next-direction">${companionText(next.camera_direction)}</p>` : ''}
            ${cues.length ? `<ul class="companion-next-cues list-unstyled">${cues.map(([kind, text]) =>
                `<li><i class="bi ${icon[kind]}" aria-hidden="true"></i> <span class="visually-hidden">${label[kind]}:</span>${companionText(text)}</li>`).join('')}</ul>` : ''}
        </aside>`;
}

// What the edit needs to know about the current shot, then the project's notes
// `// Note:` lines in a shot's text, without the prefix (issue #209)
const COMPANION_NOTE_LINE = /^\/\/\s*note\s*:\s*(.*)$/i;
function shotNoteLines(markdown) {
    return String(markdown || '').split('\n')
        .map(line => line.trim().match(COMPANION_NOTE_LINE)?.[1]?.trim())
        .filter(Boolean);
}

function canAddNotes() {
    return Boolean(companion.project) && ['owner', 'editor'].includes(companion.project.role);
}

function noteListHTML(items) {
    return `<ul class="companion-note-list list-unstyled">${items.map(item => `<li>${item}</li>`).join('')}</ul>`;
}

// For the shot under the playhead: its facts, its notes, the scene's note
// cards, the shoot note, and its cast, props and locations; then the
// project's notes, which can be searched
function renderNotesTab() {
    const panel = document.getElementById('tab-notes');
    // A note being typed, and where the focus is, survive the playhead moving on
    const draft = document.getElementById('companion-note-input')?.value || '';
    const focused = document.activeElement?.id;
    const shot = currentShot();
    const details = (shot && companion.details[shot.id]) || {};
    const props = (details.props || []).map(p => (p.quantity > 1 ? `${p.name} (${p.quantity})` : p.name));
    const rows = shot ? [
        ['Shot', `${shotNumber(shot)} ${shot.title}`],
        ['Scene', shot.scene.title],
        ['Camera', shot.camera_direction || 'Not set'],
        ['Length', formatDuration(shot.length)],
        ['On the timeline', `${formatTimecode(shot.start)} to ${formatTimecode(shot.end)}`],
        ...(details.cast?.length ? [['Cast', details.cast.join(', ')]] : []),
        ...(props.length ? [['Props', props.join(', ')]] : []),
        ...(details.locations?.length ? [['Locations', details.locations.join(', ')]] : []),
    ] : [];
    const notes = shot ? shotNoteLines(shot.markdown_content).map(companionText) : [];
    if (shot?.shoot_note) notes.push(`<span class="companion-note-source">From the shoot:</span> ${companionText(shot.shoot_note)}`);
    const noteCards = shot ? (shot.scene.shots || []).filter(card => card.card_type === 'note')
        .map(card => `<strong>${companionText(card.title)}</strong> ${companionText(card.markdown_content || '')}`) : [];
    // The script's notes (issue #27), or notes kept on the project before them
    const projectLines = String(companion.project?.script_notes || companion.project?.notes || '').split('\n').map(line => line.trim()).filter(Boolean);
    panel.innerHTML = `
        ${rows.length ? `<dl class="companion-facts">${rows.map(([term, value]) =>
            `<dt>${term}</dt><dd>${companionText(value)}</dd>`).join('')}</dl>` : ''}
        ${shot ? `
        <h2 class="companion-subheading">Notes on this shot</h2>
        ${notes.length ? noteListHTML(notes) : '<p class="companion-empty">No notes on this shot yet.</p>'}
        ${noteCards.length ? `<h2 class="companion-subheading">Notes in this scene</h2>${noteListHTML(noteCards)}` : ''}
        ${canAddNotes() ? `
        <form class="companion-note-form" onsubmit="addShotNote(event)">
            <label class="visually-hidden" for="companion-note-input">Note for this shot</label>
            <input type="text" class="form-control" id="companion-note-input" maxlength="500" placeholder="Add a note to this shot" autocomplete="off">
            <button type="submit" class="btn btn-light">Add</button>
        </form>` : ''}` : ''}
        <h2 class="companion-subheading">Project notes</h2>
        ${projectLines.length ? `
        <label class="visually-hidden" for="companion-note-search">Search the project notes</label>
        <input type="search" class="form-control companion-note-search" id="companion-note-search" placeholder="Search the project notes"
               value="${companionText(companion.noteQuery || '')}" oninput="filterProjectNotes(this.value)">
        <ul class="companion-notes list-unstyled" id="companion-project-notes">
            ${projectLines.map(line => `<li class="companion-project-note">${companionText(line)}</li>`).join('')}
        </ul>
        <p class="companion-empty" id="companion-notes-none" hidden>No project notes match.</p>`
            : '<p class="companion-empty">No project notes yet. Add them in the project\'s Notes panel.</p>'}
    `;
    if (companion.noteQuery) filterProjectNotes(companion.noteQuery);
    const input = document.getElementById('companion-note-input');
    if (input) input.value = draft;
    if (focused === 'companion-note-input' || focused === 'companion-note-search') document.getElementById(focused)?.focus();
}

// Hide the project notes that don't contain the search
function filterProjectNotes(query) {
    companion.noteQuery = String(query || '');
    const needle = companion.noteQuery.trim().toLowerCase();
    const items = [...document.querySelectorAll('.companion-project-note')];
    items.forEach(item => { item.hidden = Boolean(needle) && !item.textContent.toLowerCase().includes(needle); });
    const none = document.getElementById('companion-notes-none');
    if (none) none.hidden = !items.length || items.some(item => !item.hidden);
}

// Saved as a `// Note:` line on the shot, so the web editor shows it too
async function addShotNote(event) {
    event?.preventDefault();
    const input = document.getElementById('companion-note-input');
    const note = input.value.replace(/\s+/g, ' ').trim();
    const shot = currentShot();
    if (!note || !shot || !canAddNotes()) return;
    const markdown = `${String(shot.markdown_content || '').trimEnd()}\n// Note: ${note}`.trim();
    try {
        await apiRequest(`/api/storyboards/${companionStoryboardId}/cards/${shot.id}`, {
            method: 'PUT', body: JSON.stringify({ markdown_content: markdown }),
        });
        input.value = '';
        await loadCompanion();
    } catch (error) {
        showCompanionMessage(`Couldn't add the note. ${error.message}`);
    }
}

function showCompanionMessage(text) {
    const message = document.getElementById('companion-message');
    message.hidden = false;
    message.textContent = text;
}

// Timeline tab (issue #210): every shot as a block sized by its length, the
// playhead over them, then the shots by scene with their status. A click on a
// block moves the playhead (and Final Cut's); editors change a shot's status.
const COMPANION_SHOT_STATUSES = [
    ['planned', 'Planned'], ['filmed', 'Filmed'], ['pickup', 'Needs pickup'], ['edited', 'Edited'], ['cut', 'Cut'],
];

// Under the shot at the playhead in the Script tab (issue #385): its status as
// buttons (pressing the lit one puts it back to planned) and a note box that
// saves a comment at the playhead
function currentShotToolsHTML(shot, index) {
    const status = shot.shot_status || 'planned';
    if (!canAddNotes()) {
        if (status === 'planned') return '';
        const label = COMPANION_SHOT_STATUSES.find(([s]) => s === status)?.[1] || status;
        return `<p class="companion-status is-${status}">${label}</p>`;
    }
    const buttons = COMPANION_SHOT_STATUSES.filter(([value]) => value !== 'planned').map(([value, name]) => `
        <button type="button" class="companion-status-button is-${value}${value === status ? ' on' : ''}"
                aria-pressed="${value === status}" onclick="toggleCompanionShotStatus(${index}, '${value}')">${name}</button>`).join('');
    return `
        <div class="companion-status-buttons" role="group" aria-label="Status of ${companionText(shot.title)}">${buttons}</div>
        ${startsHereHTML(shot, index)}
        <form class="companion-script-note" onsubmit="addPlayheadComment(event, 'companion-script-note')">
            <label class="visually-hidden" for="companion-script-note">Note at ${formatTimecode(Math.floor(companion.playhead))}</label>
            <input type="text" class="form-control" id="companion-script-note" maxlength="10000"
                   placeholder="Note at ${formatTimecode(Math.floor(companion.playhead))}, like &quot;needs B-roll&quot;">
            <button type="submit" class="btn btn-primary">Add</button>
        </form>`;
}

function toggleCompanionShotStatus(index, status) {
    const shot = companion.shots[index];
    if (!shot) return;
    return setCompanionShotStatus(index, (shot.shot_status || 'planned') === status ? 'planned' : status);
}

function totalLength() {
    return companion.shots.length ? companion.shots[companion.shots.length - 1].end : 0;
}

function shotStatusControl(shot, index) {
    const status = shot.shot_status || 'planned';
    const label = COMPANION_SHOT_STATUSES.find(([s]) => s === status)[1];
    if (!canAddNotes()) return `<span class="companion-status is-${status}">${label}</span>`;
    return `<select class="form-select companion-status-select is-${status}" aria-label="Status of ${companionText(shot.title)}"
                onchange="setCompanionShotStatus(${index}, this.value)">
        ${COMPANION_SHOT_STATUSES.map(([value, name]) => `<option value="${value}"${value === status ? ' selected' : ''}>${name}</option>`).join('')}
    </select>`;
}

function renderTimelineTab() {
    const panel = document.getElementById('tab-timeline');
    const total = totalLength();
    if (!total) {
        panel.innerHTML = '';
        return;
    }
    const blocks = companion.shots.map((shot, index) => `
        <button type="button" class="companion-block scene-colour-${(shot.sceneIndex % 8) + 1} is-${shot.shot_status || 'planned'}${index === companion.current ? ' current' : ''}"
                data-flex="${shot.length}" onclick="seekToShot(${index})"
                aria-label="${shotNumber(shot)} ${companionText(shot.title)}, ${formatTimecode(shot.start)}"></button>`).join('');
    panel.innerHTML = `
        <div class="companion-strip" id="companion-strip">
            ${blocks}
            <span class="companion-strip-playhead" id="companion-strip-playhead" aria-hidden="true"></span>
        </div>
        <p class="companion-hint">${timelineHint()}</p>
        ${companion.scenes.map((scene, sceneIndex) => {
            const shots = companion.shots.filter(s => s.sceneIndex === sceneIndex);
            if (!shots.length) return '';
            const planned = shots.reduce((sum, s) => sum + s.length, 0);
            return `
            <h2 class="companion-subheading scene-colour-${(sceneIndex % 8) + 1}">${sceneIndex + 1}. ${companionText(scene.title)}
                <span class="companion-scene-length">${formatTimecode(planned)} planned</span></h2>
            <ol class="companion-timeline list-unstyled">
                ${shots.map(s => {
                    const index = companion.shots.indexOf(s);
                    const current = index === companion.current;
                    return `<li class="companion-timeline-row">
                        <button type="button" class="companion-timeline-shot${current ? ' current' : ''}"
                            onclick="seekToShot(${index})" ${current ? 'aria-current="true"' : ''}>
                            <span class="companion-time-tag">${formatTimecode(s.start)}</span>
                            <span class="companion-timeline-title">${shotNumber(s)} ${companionText(s.title)}</span>
                            <span class="companion-timeline-length">${formatDuration(s.length)}</span>
                        </button>
                        ${shotStatusControl(s, index)}
                    </li>`;
                }).join('')}
            </ol>`;
        }).join('')}`;
    // Block widths follow the shot lengths; set from script so templates keep no inline styles
    panel.querySelectorAll('.companion-block').forEach(block => { block.style.flexGrow = block.dataset.flex; });
    placeStripPlayhead();
    panel.querySelector('.companion-timeline-shot.current')?.scrollIntoView?.({ block: 'nearest' });
}

// The playhead line over the blocks, as a share of the whole length
function placeStripPlayhead() {
    const line = document.getElementById('companion-strip-playhead');
    const total = totalLength();
    if (!line || !total) return;
    line.style.left = `${Math.min(100, (companion.playhead / total) * 100)}%`;
}

async function setCompanionShotStatus(index, status) {
    const shot = companion.shots[index];
    if (!shot || !canAddNotes()) return;
    const before = shot.shot_status;
    shot.shot_status = status;
    const card = (shot.scene.shots || []).find(c => c.id === shot.id);
    if (card) card.shot_status = status;
    renderTimelineTab();
    renderScriptTab();
    try {
        await apiRequest(`/api/storyboards/${companionStoryboardId}/cards/${shot.id}`, {
            method: 'PUT', body: JSON.stringify({ shot_status: status }),
        });
    } catch (error) {
        shot.shot_status = before;
        if (card) card.shot_status = before;
        renderTimelineTab();
        renderScriptTab();
        showCompanionMessage(`Couldn't change "${shot.title}". ${error.message}`);
    }
}

// Does the comment quote a passage of this shot's script?
function commentOnShot(comment, shot) {
    return Boolean(shot && comment.quote && (shot.markdown_content || '').includes(comment.quote));
}

// Comments tab (issue #211): a comment made here is tied to the playhead (the
// shot, the time into it and the time in the sequence). Timed comments are
// listed in time order with a button that moves the playhead to them; the
// open ones download as Final Cut to-do markers.

// A comment made at the playhead rather than on a script passage
function isTimedComment(comment) {
    return comment.sequence_seconds !== null && comment.sequence_seconds !== undefined;
}

function shotForComment(comment) {
    return companion.shots.find(shot => shot.id === comment.card_id) || null;
}

function commentHTML(comment) {
    const timed = isTimedComment(comment);
    const shot = timed ? shotForComment(comment) : null;
    const current = shot && shot === currentShot();
    const replies = (comment.replies || []).map(reply => `
        <li class="companion-reply">
            <p class="companion-comment-meta"><strong>${companionText(reply.username)}</strong> · ${formatRelativeTime(reply.created_at)}</p>
            <p class="companion-comment-text">${companionText(reply.content)}</p>
        </li>`).join('');
    return `
        <li class="companion-comment${current ? ' is-current' : ''}" data-comment-id="${comment.id}"${timed ? ' draggable="true"' : ''}>
            ${timed ? `<p class="companion-comment-time">
                <button type="button" class="btn btn-link" onclick="seekTo(${Number(comment.sequence_seconds)})" title="Move the playhead here">${formatTimecode(Math.floor(comment.sequence_seconds))}</button>
                ${shot ? `<span>Shot ${shotNumber(shot)} · ${companionText(shot.title)}</span>` : ''}
            </p>` : ''}
            <p class="companion-comment-meta"><strong>${companionText(comment.username)}</strong> · ${formatRelativeTime(comment.created_at)}</p>
            ${comment.quote ? `<blockquote class="companion-quote">${companionText(comment.quote)}</blockquote>` : ''}
            <p class="companion-comment-text">${companionText(comment.content)}</p>
            ${replies ? `<ul class="list-unstyled companion-replies">${replies}</ul>` : ''}
            <form class="companion-reply-form" onsubmit="replyToCompanionComment(event, ${comment.id})">
                <label class="visually-hidden" for="companion-reply-${comment.id}">Reply</label>
                <input type="text" class="form-control" id="companion-reply-${comment.id}" name="reply" placeholder="Reply" autocomplete="off">
                <button type="button" class="btn btn-link" onclick="resolveCompanionComment(${comment.id})">Resolve</button>
            </form>
        </li>`;
}

function commentLabel(shot) {
    return `Comment at ${formatTimecode(Math.floor(companion.playhead))} on shot ${shotNumber(shot)}`;
}

function commentFormHTML() {
    const shot = currentShot();
    if (!canAddNotes() || !shot) return '';
    return `
        <form class="companion-comment-form" id="companion-comment-form" onsubmit="addPlayheadComment(event)">
            <label class="form-label" for="companion-comment-input" id="companion-comment-label">${commentLabel(shot)}</label>
            <textarea class="form-control" id="companion-comment-input" rows="2" maxlength="10000" placeholder="What needs changing here?"></textarea>
            <button type="submit" class="btn btn-primary">Add comment</button>
        </form>`;
}

// Open comments: the form, timed ones in time order, then those on script passages
function renderCommentsTab() {
    const panel = document.getElementById('tab-comments');
    const typed = document.getElementById('companion-comment-input')?.value || '';
    const shot = currentShot();
    const open = companion.comments.filter(c => !c.resolved);
    const timed = open.filter(isTimedComment).sort((a, b) => a.sequence_seconds - b.sequence_seconds);
    const untimed = open.filter(c => !isTimedComment(c));
    const here = untimed.filter(c => commentOnShot(c, shot));
    const elsewhere = untimed.filter(c => !here.includes(c));
    const list = items => `<ul class="list-unstyled">${items.map(commentHTML).join('')}</ul>`;
    panel.innerHTML = `
        ${commentFormHTML()}
        ${!open.length ? '<p class="companion-empty">No open comments.</p>' : ''}
        ${timed.length ? `
            <div class="companion-comments-head">
                <h2 class="companion-subheading">At the playhead</h2>
                <button type="button" class="btn btn-link" onclick="downloadCommentMarkers()">${markersButtonLabel(timed.length)}</button>
            </div>
            ${list(timed)}` : ''}
        ${here.length ? `<h2 class="companion-subheading">On this shot's script</h2>${list(here)}` : ''}
        ${elsewhere.length ? `<h2 class="companion-subheading">Elsewhere in the project</h2>${list(elsewhere)}` : ''}
    `;
    const input = document.getElementById('companion-comment-input');
    if (input) input.value = typed;
    panel.querySelectorAll('.companion-comment[draggable="true"]').forEach(row => {
        row.addEventListener('dragstart', event => dragCommentRow(event, Number(row.dataset.commentId)));
    });
}

// Inside Final Cut the panel offers the markers as a drag; in a browser they download
function markersButtonLabel(count) {
    return window.webkit?.messageHandlers?.filmcolab ? `Drag ${countOf(count, 'note')} to Final Cut` : 'Markers for Final Cut';
}

// Dragged out of the panel, a timed comment carries its time and text
function dragCommentRow(event, commentId) {
    const comment = companion.comments.find(c => c.id === commentId);
    if (!comment || !event.dataTransfer) return;
    event.dataTransfer.setData('text/plain',
        `${formatTimecode(Math.floor(comment.sequence_seconds))} ${comment.username}: ${comment.content}`);
}

// From the Comments tab, or the note box under the current shot in the Script tab
async function addPlayheadComment(event, inputId = 'companion-comment-input') {
    event?.preventDefault();
    const input = document.getElementById(inputId);
    const content = input.value.trim();
    const shot = currentShot();
    if (!content || !shot || !canAddNotes()) return;
    const playhead = companion.playhead;
    try {
        await apiRequest(`/api/storyboards/${companionStoryboardId}/comments`, {
            method: 'POST',
            body: JSON.stringify({
                content,
                card_id: shot.id,
                offset_seconds: Math.max(0, playhead - shot.start),
                sequence_seconds: playhead,
                sequence_name: companion.sequence || null,
            }),
        });
        input.value = '';
        await loadCompanion();
    } catch (error) {
        showCompanionMessage(`Couldn't add the comment. ${error.message}`);
    }
}

async function replyToCompanionComment(event, commentId) {
    event?.preventDefault();
    const input = event.target.querySelector('input[name="reply"]');
    const content = input.value.trim();
    if (!content) return;
    try {
        await apiRequest(`/api/storyboards/${companionStoryboardId}/comments`, {
            method: 'POST', body: JSON.stringify({ content, parent_id: commentId }),
        });
        input.value = '';
        await loadCompanion();
    } catch (error) {
        showCompanionMessage(`Couldn't reply. ${error.message}`);
    }
}

async function resolveCompanionComment(commentId) {
    try {
        await apiRequest(`/api/storyboards/${companionStoryboardId}/comments/${commentId}/resolve`, { method: 'POST' });
        await loadCompanion();
    } catch (error) {
        showCompanionMessage(`Couldn't resolve the comment. ${error.message}`);
    }
}

// The open timed comments as an FCPXML file of to-do markers. Inside the
// Final Cut extension the host imports it; in a browser it downloads.
async function downloadCommentMarkers() {
    try {
        const response = await fetch(`${API_BASE_URL}/api/storyboards/${companionStoryboardId}/comments/markers.fcpxml`, {
            headers: { Authorization: `Bearer ${getAuthToken()}` },
        });
        if (!response.ok) throw new Error(response.status === 404 ? 'There are no open comments at the playhead.' : 'Try again.');
        const xml = await response.text();
        const name = `${(companion.project?.title || 'project').replace(/[^\w -]/g, '').replace(/ /g, '_') || 'project'}_comments.fcpxml`;
        const host = window.webkit?.messageHandlers?.filmcolab;
        if (host) {
            const count = companion.comments.filter(c => !c.resolved && isTimedComment(c)).length;
            host.postMessage({ type: 'markers', name, count, fcpxml: xml });
            return;
        }
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([xml], { type: 'application/xml' }));
        link.download = name;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(link.href);
    } catch (error) {
        showCompanionMessage(`Couldn't make the markers. ${error.message}`);
    }
}

function renderCompanion() {
    renderHeader();
    renderTime();
    renderScriptTab();
    renderNotesTab();
    renderTimelineTab();
    renderCommentsTab();
    reportCurrentShot();
    const message = document.getElementById('companion-message');
    message.hidden = companion.shots.length > 0 || !companion.project;
    message.textContent = 'This project has no shots yet. Write the script on the project page and they appear here.';
}

// Tell the Final Cut panel which shot is at the playhead, for its Takes tab (issue #391)
let reportedShotId = null;
function reportCurrentShot() {
    const id = currentShot()?.id ?? null;
    if (id === reportedShotId || !inFinalCut()) return;
    reportedShotId = id;
    window.webkit.messageHandlers.filmcolab.postMessage({ type: 'shot', id });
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
        const [project, hierarchy, comments, list] = await Promise.all([
            apiRequest(`/api/storyboards/${companionStoryboardId}`),
            apiRequest(`/api/storyboards/${companionStoryboardId}/cards/hierarchy`),
            apiRequest(`/api/storyboards/${companionStoryboardId}/comments`).catch(() => ({ comments: [] })),
            apiRequest(`/api/lists/storyboards/${companionStoryboardId}/shots?format=json`).catch(() => ({ shots: [] })),
        ]);
        companion.details = Object.fromEntries((list?.shots || []).map(item => [item.card_id, item]));
        companion.project = project;
        companion.scenes = hierarchy.scenes || [];
        await loadSequenceStarts();
        retimeShots();
        companion.comments = comments.comments || [];
        document.title = `${project.title} - Edit companion - FilmColab`;
        renderCompanion();
    } catch (error) {
        showCompanionMessage("Couldn't load the project. Check your connection and try again.");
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
    // options.realCut: the open Final Cut project is a real edit, not this
    // project's export, and the playhead is its own time (issue #390)
    async setSequence(name, options = {}) {
        const sequence = String(name ?? '');
        const realCut = Boolean(options?.realCut);
        const changed = sequence !== companion.sequence || realCut !== companion.realCut;
        companion.sequence = sequence;
        companion.realCut = realCut;
        renderHeader();
        if (changed && companion.project) {
            await loadSequenceStarts();
            retimeShots();
            renderCompanion();
        }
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
document.getElementById('tab-script')?.addEventListener('mouseup', offerSelectedTitle);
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
