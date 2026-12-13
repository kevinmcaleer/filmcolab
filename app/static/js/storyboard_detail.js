// Storyboard detail page with cards

// Check authentication
if (!requireAuth()) {
    throw new Error('Not authenticated');
}

// Get storyboard ID from URL
const storyboardId = parseInt(window.location.pathname.split('/')[2]);
let storyboard = null;
let cards = [];
let scenes = [];  // Hierarchical structure: scenes with shots
let cardRecords = [];  // The scenes as the server last sent them; `scenes` is drawn from the script over these
let sceneSortable = null;
let shotSortables = [];  // Array of Sortable instances for each scene's shots
let websocket = null;
let wsReconnectAttempts = 0;
const MAX_RECONNECT_ATTEMPTS = 5;

// Load data on page load
document.addEventListener('DOMContentLoaded', async () => {
    // Set teleprompter link
    const teleprompterLink = document.getElementById('teleprompter-link');
    if (teleprompterLink) {
        teleprompterLink.href = `/storyboards/${storyboardId}/teleprompter`;
    }
    const narrowTeleprompterLink = document.getElementById('teleprompter-link-narrow');
    if (narrowTeleprompterLink) narrowTeleprompterLink.href = `/storyboards/${storyboardId}/teleprompter`;
    // Cuts for client review (issue #236)
    for (const id of ['cuts-link', 'cuts-link-narrow']) {
        const link = document.getElementById(id);
        if (link) link.href = `/storyboards/${storyboardId}/cuts`;
    }
    // On this page the brand leads back to the list of projects
    document.querySelector('.navbar-brand')?.setAttribute('href', '/storyboards');
    restoreWorkspacePrefs();
    initStoryboardSheet();

    await loadStoryboard();
    await loadCharacters(false); // Load characters first (for Resources section)
    await loadLocations(); // Load locations (for Locations section)
    await loadCards(true); // Then load cards and update markdown (includes Resources)
    fitTimelineIfOverflowing();
    await initializeMarkdownEditor();
    // A PDF tab restored on page load opened before the script arrived
    if (sidebarState.open && sidebarState.tab === 'script') renderScript({ quiet: true });
    initializeWebSocket();
    initShotTypeSync();

    // Comments pinned to the script
    initializeCommentsForm();
    initializeCommentPins();
    loadComments();
    // The workflow map and the stage bar on other pages link here with a place
    if (window.location.hash) openProjectPlace(window.location.hash);
    startWritingIfNew();
});

// A place on this page from the stage bar (issue 331): the script, the
// shots, the published videos and their numbers, or the Final Cut Pro export
function openProjectPlace(hash) {
    if (hash === '#script') {
        if (!editorPaneVisible) toggleEditorPane();
        document.getElementById('markdown-editor')?.focus();
    } else if (hash === '#storyboard') {
        const shots = document.querySelector('.cards-pane');
        shots?.scrollIntoView?.({ block: 'nearest' });
        shots?.querySelector('button, a[href]')?.focus();
    } else if (hash === '#videos' || hash === '#stats') {
        if (typeof openVideosModal === 'function') openVideosModal({ stats: hash === '#stats' });
    } else if (hash === '#export-fcpxml') {
        exportFCPXML();
    } else {
        return;
    }
    // A reload should not run the export again
    history.replaceState(null, '', window.location.pathname + window.location.search);
}

// A project just made (?start=1, issue #320) opens with the cursor at the end
// of its script, ready to type
function startWritingIfNew() {
    const params = new URLSearchParams(window.location.search);
    if (!params.has('start')) return;
    params.delete('start');
    const query = params.toString();
    history.replaceState(null, '', window.location.pathname + (query ? `?${query}` : '') + window.location.hash);
    const editor = document.getElementById('markdown-editor');
    if (!editor || isViewOnlyProject(storyboard)) return;
    editor.focus();
    editor.setSelectionRange(editor.value.length, editor.value.length);
}

// Load storyboard details
async function loadStoryboard() {
    try {
        storyboard = await apiRequest(`/api/storyboards/${storyboardId}`);
        document.getElementById('storyboard-title').textContent = storyboard.title;
        // Timings use the owner's reading speed; redraw if it isn't the usual one
        const speedBefore = readingWordsPerMinute;
        setReadingSpeed(storyboard.words_per_minute);
        if (readingWordsPerMinute !== speedBefore && savedScript !== null) scheduleScriptRender();
        updateScriptStats();
        applyWritingStyle();
        showOwnerActions();
        applyViewOnly();
        if (typeof loadProjectVideos === 'function') loadProjectVideos();
        // A Notes tab restored on page load opened before the notes arrived
        if (sidebarState.open && sidebarState.tab === 'notes') loadNotes();
    } catch (error) {
        console.error('Failed to load storyboard:', error);
        showFlashMessage("Couldn't load the project. Check your connection and try again.", 'danger');
    }
}

// Flat list of scenes followed by their shots, kept for the card editor and
// markdown generation, which look cards up by id
function flattenScenes(sceneList) {
    const flat = [];
    sceneList.forEach(scene => {
        flat.push({
            id: scene.id,
            title: scene.title,
            card_type: 'scene',
            markdown_content: scene.markdown_content,
            position: scene.position,
            duration: scene.duration,
            camera_direction: scene.camera_direction,
            placeholder_config: scene.placeholder_config,
            created_at: scene.created_at,
            updated_at: scene.updated_at
        });
        (scene.shots || []).forEach(shot => {
            flat.push({ ...shot, parent_card_id: scene.id });
        });
    });
    return flat;
}

// Load cards (hierarchical structure)
async function loadCards(forceUpdateMarkdown = false) {
    const loadingEl = document.getElementById('cards-loading');
    const containerEl = document.getElementById('scenes-container');
    const emptyEl = document.getElementById('cards-empty');

    try {
        // Load hierarchical structure (scenes with shots)
        const response = await apiRequest(`/api/storyboards/${storyboardId}/cards/hierarchy`);
        cardRecords = response.scenes || [];

        // The script first, then the cards drawn from it over the records
        const editor = document.getElementById('markdown-editor');
        if (forceUpdateMarkdown || !editor || document.activeElement !== editor) {
            await updateMarkdownFromCards({ force: forceUpdateMarkdown });
        }
        scenes = withoutPendingCardDeletes((savedScript !== null && scenesFromEditor()) || cardRecords);
        cards = flattenScenes(scenes);

        loadingEl.hidden = true;

        if (scenes.length === 0) {
            emptyEl.hidden = false;
            containerEl.hidden = true;
        } else {
            emptyEl.hidden = true;
            containerEl.hidden = false;
            renderSwimlanes();
        }

        // Update status bar with counts
        updateStatusBar();

        // Update timeline if visible
        if (timelineVisible) {
            updateTimeline();
        }
        updateEditorCueLine();
    } catch (error) {
        console.error('Failed to load cards:', error);
        showFlashMessage("Couldn't load the shots. Check your connection and try again.", 'danger');
        loadingEl.hidden = true;
    }
}

// A scene's colour is one of the eight scene tokens, by its position; they
// repeat after eight. The class sets --scene for the marker, the tint behind
// the scene's shots and its timeline block.
const SCENE_COLOURS = 8;

function sceneColourClass(sceneIndex) {
    return `scene-colour-${(sceneIndex % SCENE_COLOURS) + 1}`;
}

// Render swimlanes (continuous flow: shots wrap freely, scene markers inline)
function renderSwimlanes() {
    const container = document.getElementById('scenes-container');
    const rename = suspendRename();
    container.innerHTML = '';

    // Destroy existing Sortable instances
    shotSortables.forEach(s => s && s.destroy());
    shotSortables = [];

    scenes.forEach((scene, sceneIndex) => {
        // Wrap marker + shots together so the marker never orphans at end of row
        const sceneGroup = document.createElement('div');
        sceneGroup.className = `scene-group ${sceneColourClass(sceneIndex)}`;

        // Scene marker (narrow vertical divider)
        const marker = createSceneMarkerElement(scene, sceneIndex + 1);
        sceneGroup.appendChild(marker);

        // Shot cards
        const shots = scene.shots || [];
        const shotsWrapper = document.createElement('div');
        shotsWrapper.className = 'scene-shots-group';
        shotsWrapper.dataset.sceneId = scene.id;
        shotsWrapper.innerHTML = shots.map((shot, i) => createShotCardHTML(shot, i + 1)).join('')
            + `<div class="add-shot-card" onclick="addShotToScene(${scene.id})" title="Add shot"><i class="bi bi-plus-lg"></i></div>`;
        sceneGroup.appendChild(shotsWrapper);

        container.appendChild(sceneGroup);
    });

    // Add Scene marker at the end
    const addEl = document.createElement('div');
    addEl.className = 'scene-marker scene-marker-add';
    addEl.innerHTML = `<span class="scene-marker-label"><i class="bi bi-plus"></i></span><div class="scene-marker-line"></div>`;
    addEl.addEventListener('click', () => addSceneFromButton());
    container.appendChild(addEl);

    // Initialize Sortable for shots within each scene group
    initializeSwimlanesSortable();
    updateStoryboardShotHighlight();
    resumeRename(rename);
}

// Create a scene marker element (vertical line with title above)
function createSceneMarkerElement(scene, number) {
    const marker = document.createElement('div');
    marker.className = scene.pending ? 'scene-marker is-pending' : 'scene-marker';
    marker.dataset.sceneId = scene.id;

    marker.innerHTML = `
        <span class="scene-marker-label" title="${escapeHtml(scene.title)}" onclick="editSceneTitle(${scene.id})">
            ${number}. ${escapeHtml(scene.title)}${filmedProgress(scene.shots || []) ? ` · ${filmedProgress(scene.shots || [])}` : ''}
        </span>
        <div class="scene-marker-line" onclick="scrollMarkdownToScene(${scene.id})" title="Show this scene in the script"></div>
        <div class="scene-marker-actions">
            <button class="btn btn-light" onclick="event.stopPropagation(); editCard(${scene.id})" title="Edit scene" aria-label="Edit scene"><i class="bi bi-pencil"></i></button>
            <button class="btn btn-light" onclick="event.stopPropagation(); deleteScene(${scene.id})" title="Delete scene" aria-label="Delete scene"><i class="bi bi-trash"></i></button>
        </div>
    `;

    return marker;
}

// Create shot card HTML
function createShotCardHTML(shot, number) {
    const placeholderUrl = placeholderImageUrl(shot);
    const contentPreview = shot.markdown_content ? renderMarkdown(shot.markdown_content) : '';
    const missingCameraDir = shot.card_type === 'shot' && !shot.camera_direction;
    const sceneId = shot.parent_card_id || (scenes.find(s => (s.shots || []).some(sh => sh.id === shot.id)) || {}).id;

    return `
        <div class="shot-card${missingCameraDir ? ' shot-card-warning' : ''}${shot.pending ? ' is-pending' : ''}" data-card-id="${shot.id}" data-scene-id="${sceneId || ''}" onclick="handleShotCardClick(event, ${shot.id})">
            <div class="shot-card-insert shot-card-insert-left" onclick="event.stopPropagation(); addShotToScene(${sceneId})" title="Insert shot before">
                <i class="bi bi-plus"></i>
            </div>
            <div class="shot-card-image">
                <img src="${placeholderUrl}" alt="Shot ${number}" loading="lazy">
                <div class="shot-card-overlay">
                    ${missingCameraDir ? '<span class="shot-warning-badge" title="No camera direction: start the shot with a line such as ! WIDE SHOT"><i class="bi bi-exclamation-triangle"></i></span>' : ''}
                </div>
            </div>
            <div class="shot-card-head">
                <div class="shot-card-title">${escapeHtml(shot.title)}</div>
                ${shotMenuHTML(shot)}
            </div>
            <div class="shot-card-content">${contentPreview || '&nbsp;'}</div>
            <div class="shot-card-meta">${shotKindBadgeHTML(shot)}${shotDurationHTML(shot)}${shotStatusBadgeHTML(shot)}</div>
            <div class="shot-card-insert shot-card-insert-right" onclick="event.stopPropagation(); addShotToScene(${sceneId})" title="Insert shot after">
                <i class="bi bi-plus"></i>
            </div>
        </div>
    `;
}


// The "..." menu on a shot card: always there, for touch and keyboard too
function shotMenuHTML(shot) {
    const item = (action, icon, label, extra = '') =>
        `<li><button type="button" class="dropdown-item${extra}" onclick="event.stopPropagation(); ${action}"><i class="bi ${icon}"></i> ${label}</button></li>`;
    return `
        <div class="dropdown shot-card-menu" onclick="event.stopPropagation()">
            <button type="button" class="btn btn-light shot-card-menu-button" data-bs-toggle="dropdown" aria-expanded="false"
                    title="More" aria-label="More for ${escapeHtml(shot.title)}">
                <i class="bi bi-three-dots"></i>
            </button>
            <ul class="dropdown-menu dropdown-menu-end">
                ${item(`editCard(${shot.id})`, 'bi-pencil', 'Edit')}
                ${item(`editCardThumbnail(${shot.id})`, 'bi-image', 'Edit thumbnail')}
                <li><hr class="dropdown-divider"></li>
                ${SHOT_STATUSES.filter(([status]) => status !== (shot.shot_status || 'planned')).map(([status, , action]) =>
                    item(`setShotStatus(${shot.id}, '${status}')`, SHOT_STATUS_ICONS[status], action)).join('')}
                <li><hr class="dropdown-divider"></li>
                ${item(`deleteCardDirect(${shot.id})`, 'bi-trash', 'Delete', ' text-danger')}
            </ul>
        </div>`;
}

// Shot status (issue #199): [status, badge, menu action]
const SHOT_STATUSES = [
    ['planned', 'Planned', 'Mark as planned'],
    ['filmed', 'Filmed', 'Mark as filmed'],
    ['edited', 'Edited', 'Mark as edited'],
];
const SHOT_STATUS_ICONS = { planned: 'bi-circle', filmed: 'bi-camera-video', edited: 'bi-check2-circle' };

// The shot's kind, such as Talking head or B-roll, from its "!" line (issue 325)
function shotKindBadgeHTML(shot) {
    const label = shot.card_type === 'shot' ? shotKindLabel(shot.camera_direction) : null;
    return label ? `<span class="shot-kind-badge">${escapeHtml(label)}</span>` : '';
}

// A small badge once a shot is filmed or edited; planned shots have none
function shotStatusBadgeHTML(shot) {
    const status = shot.shot_status || 'planned';
    if (status === 'planned') return '';
    const label = SHOT_STATUSES.find(([s]) => s === status)[1];
    const note = shot.shoot_note ? ` title="${escapeHtml(shot.shoot_note)}"` : '';
    return `<span class="shot-status-badge is-${status}"${note}><i class="bi ${SHOT_STATUS_ICONS[status]}" aria-hidden="true"></i> ${label}</span>`;
}

// How many of these shots are filmed (edited counts as filmed)
function filmedCount(shots) {
    return shots.filter(shot => ['filmed', 'edited'].includes(shot.shot_status)).length;
}

// "2 of 3 filmed", or '' while nothing is filmed
function filmedProgress(shots) {
    const filmed = filmedCount(shots);
    return filmed ? `${filmed} of ${shots.length} filmed` : '';
}

async function setShotStatus(cardId, status) {
    try {
        await apiRequest(`/api/storyboards/${storyboardId}/cards/${cardId}`, {
            method: 'PUT', body: JSON.stringify({ shot_status: status }),
        });
        await loadCards();
    } catch (error) {
        showFlashMessage(`Couldn't change the shot. ${error.message}`, 'danger');
    }
}

// The card footer shows the shot's kind, length and status. A shot with no duration shows
// the default the timeline uses, muted, so the two always agree.
function shotDurationHTML(shot) {
    if (shot.duration) {
        return `<span><i class="bi bi-clock"></i> ${formatDuration(shot.duration)}</span>`;
    }
    return `<span class="shot-duration-default" title="No duration set: the timeline uses ${DEFAULT_SHOT_SECONDS}s">`
        + `<i class="bi bi-clock"></i> ${formatDuration(DEFAULT_SHOT_SECONDS)}</span>`;
}

// Name a scene or shot where it sits: a field over its label. Enter, or
// leaving the field, saves; Esc keeps the old name.
function renameInPlace(anchor, currentTitle, label, onSave) {
    if (!anchor || anchor.querySelector('.inline-rename')) return null;
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'form-control inline-rename';
    input.value = currentTitle;
    input.setAttribute('aria-label', label);

    let done = false;
    const finish = (save) => {
        // A re-render took the field away to put it back (suspendRename)
        if (done || input.dataset.suspended) return;
        done = true;
        const title = input.value.trim();
        input.remove();
        anchor.classList.remove('renaming');
        if (save && title && title !== currentTitle) onSave(title);
    };
    input.addEventListener('keydown', (event) => {
        event.stopPropagation();
        if (event.key === 'Enter') {
            event.preventDefault();
            finish(true);
        } else if (event.key === 'Escape') {
            event.preventDefault();
            finish(false);
        }
    });
    input.addEventListener('blur', () => finish(true));
    // The card under the field opens or drags on a click: keep those away from it
    for (const type of ['click', 'mousedown', 'pointerdown', 'touchstart']) {
        input.addEventListener(type, (event) => event.stopPropagation());
    }

    anchor.classList.add('renaming');
    anchor.appendChild(input);
    input.focus();
    input.select();
    return input;
}

// Edit a scene's title on its marker
function editSceneTitle(sceneId) {
    if (isViewOnlyProject(storyboard)) return;
    const scene = scenes.find(s => s.id === sceneId);
    if (!scene) return null;
    const marker = document.querySelector(`.scene-marker[data-scene-id="${sceneId}"]`);
    const input = renameInPlace(marker, scene.title, 'Scene title', (title) => updateCardTitle(sceneId, title));
    if (input) Object.assign(input.dataset, { renameKind: 'scene', renameId: sceneId });
    return input;
}

// Edit a shot's title on its card
function editShotTitle(shotId) {
    const shot = cards.find(c => c.id === shotId);
    if (!shot) return null;
    const titleEl = document.querySelector(`.shot-card[data-card-id="${shotId}"] .shot-card-title`);
    const input = renameInPlace(titleEl, shot.title, 'Shot title', (title) => updateCardTitle(shotId, title));
    if (input) Object.assign(input.dataset, { renameKind: 'shot', renameId: shotId });
    return input;
}

// The cards are redrawn whenever they reload (a collaborator's change, or the
// echo of your own). A title being typed is lifted out first and put back after.
function suspendRename() {
    const input = document.querySelector('#scenes-container .inline-rename');
    if (!input) return null;
    input.dataset.suspended = 'true';
    return {
        kind: input.dataset.renameKind,
        id: Number(input.dataset.renameId),
        value: input.value,
        start: input.selectionStart,
        end: input.selectionEnd,
    };
}

function resumeRename(rename) {
    if (!rename) return;
    const input = rename.kind === 'scene' ? editSceneTitle(rename.id) : editShotTitle(rename.id);
    if (!input) return;
    input.value = rename.value;
    input.setSelectionRange(rename.start, rename.end);
}

// Rename a scene or shot in the script
async function updateCardTitle(cardId, newTitle) {
    try {
        const saved = await editScript((groups, find) => {
            const at = find(cardId);
            if (!at) return false;
            const group = groups[at.group];
            if (at.shot === -1) {
                if (!group.scene) return false;
                group.scene = renameSceneBlock(group.scene, newTitle);
            } else {
                group.shots[at.shot] = renameShotBlock(group.shots[at.shot], newTitle);
            }
            return true;
        });
        if (!saved) throw new Error('The script and the storyboard are out of step');
    } catch (error) {
        console.error('Failed to update title:', error);
        showFlashMessage("Couldn't save the title. Check your connection and try again.", 'danger');
    }
}

// What a new scene or shot is called until it is renamed
const NEW_SCENE_TITLE = 'INT. NEW SCENE - DAY';
const NEW_SHOT_TITLE = 'WIDE SHOT';
// The same in the YouTube writing style (issue 325)
const NEW_SECTION_TITLE = 'New section';
const NEW_SETUP_TITLE = 'TALKING HEAD';

// Film or YouTube: the project's own, its owner's default or told from the script
function writingStyle() {
    return storyboard?.effective_writing_style === 'youtube' ? 'youtube' : 'film';
}

// Swap the words that differ between the styles: "Characters" or "Presenters",
// "Add scene" or "Add section", and the script help. Elements carry the YouTube
// words in data-youtube-text, -title and -placeholder; the film words are what
// the page was drawn with.
function applyWritingStyle(root = document) {
    const youtube = writingStyle() === 'youtube';
    document.body.dataset.scriptStyle = writingStyle();
    root.querySelectorAll('[data-youtube-text]').forEach(el => {
        if (el.dataset.filmText === undefined) el.dataset.filmText = el.textContent;
        el.textContent = youtube ? el.dataset.youtubeText : el.dataset.filmText;
    });
    root.querySelectorAll('[data-youtube-title]').forEach(el => {
        if (el.dataset.filmTitle === undefined) el.dataset.filmTitle = el.getAttribute('title') || '';
        const title = youtube ? el.dataset.youtubeTitle : el.dataset.filmTitle;
        el.setAttribute('title', title);
        if (el.hasAttribute('aria-label')) el.setAttribute('aria-label', title.replace(/\s*\(Alt\+\d\)$/, ''));
    });
    root.querySelectorAll('[data-youtube-placeholder]').forEach(el => {
        if (el.dataset.filmPlaceholder === undefined) el.dataset.filmPlaceholder = el.getAttribute('placeholder') || '';
        el.setAttribute('placeholder', youtube ? el.dataset.youtubePlaceholder : el.dataset.filmPlaceholder);
    });
    root.querySelectorAll('[data-writing]').forEach(el => {
        el.hidden = el.dataset.writing !== writingStyle();
    });
    orderListChoices();
}

// Add new scene from button
// The scene appears at once with a starting title, ready to be renamed in place
async function addSceneFromButton() {
    try {
        const saved = await editScript((groups) => {
            groups.push({ scene: newSceneBlock(writingStyle() === 'youtube' ? NEW_SECTION_TITLE : NEW_SCENE_TITLE), shots: [] });
        });
        if (!saved) throw new Error('The script and the storyboard are out of step');
        const added = scenes[scenes.length - 1];
        if (added && added.id) editSceneTitle(added.id);
    } catch (error) {
        console.error('Failed to create scene:', error);
        showFlashMessage("Couldn't add the scene. Check your connection and try again.", 'danger');
    }
}

// Add shot to a specific scene
async function addShotToScene(sceneId) {
    try {
        let sceneIndex = -1;
        const saved = await editScript((groups, find) => {
            const at = find(sceneId);
            if (!at) return false;
            sceneIndex = at.group;
            groups[at.group].shots.push(newShotBlock(writingStyle() === 'youtube' ? NEW_SETUP_TITLE : NEW_SHOT_TITLE));
        });
        if (!saved) throw new Error('The script and the storyboard are out of step');
        const shots = scenes[sceneIndex]?.shots || [];
        const added = shots[shots.length - 1];
        if (added && added.id) editShotTitle(added.id);
    } catch (error) {
        console.error('Failed to create shot:', error);
        showFlashMessage("Couldn't add the shot. Check your connection and try again.", 'danger');
    }
}

// Cards being deleted behind an Undo toast: hidden here, still on the server
const pendingCardDeletes = new Set();

function withoutPendingCardDeletes(sceneList) {
    if (!pendingCardDeletes.size) return sceneList;
    return sceneList
        .filter(scene => !pendingCardDeletes.has(scene.id))
        .map(scene => ({ ...scene, shots: (scene.shots || []).filter(shot => !pendingCardDeletes.has(shot.id)) }));
}

async function deleteCardsNow(cardIds) {
    await flushScriptSave();
    for (const cardId of cardIds) {
        await apiRequest(`/api/storyboards/${storyboardId}/cards/${cardId}`, {
            method: 'DELETE',
            keepalive: true
        });
    }
}

// The cards go at once, with Undo for a few seconds. They are deleted on the
// server when the toast times out; Undo only has to show them again.
async function deleteCardsWithUndo(cardIds, message) {
    cardIds.forEach(id => pendingCardDeletes.add(id));
    const forget = () => cardIds.forEach(id => pendingCardDeletes.delete(id));
    showUndoToast(message, {
        undo: async () => {
            forget();
            await loadCards(true);
        },
        commit: async () => {
            try {
                await deleteCardsNow(cardIds);
            } catch (error) {
                console.error('Failed to delete card:', error);
                showFlashMessage("Couldn't delete the shot. Check your connection and try again.", 'danger');
            }
            forget();
            await loadCards(true);
        },
    });
    await loadCards(true);
}

// Delete a scene. One with shots asks first, and says how many go with it.
async function deleteScene(sceneId) {
    const scene = scenes.find(s => s.id === sceneId);
    if (!scene) return;

    const shotIds = (scene.shots || []).map(shot => shot.id);
    if (shotIds.length === 0) {
        await deleteCardsWithUndo([sceneId], 'Scene deleted');
        return;
    }

    const number = scenes.indexOf(scene) + 1;
    const shots = shotIds.length === 1 ? '1 shot' : `${shotIds.length} shots`;
    const confirmed = await askConfirm({
        title: `Delete scene ${number} and its ${shots}?`,
        body: scene.title,
        confirmLabel: 'Delete scene',
    });
    if (!confirmed) return;

    try {
        // Shots first, then the scene
        await deleteCardsNow([...shotIds, sceneId]);
        await loadCards(true);
    } catch (error) {
        console.error('Failed to delete scene:', error);
        showFlashMessage("Couldn't delete the scene. Check your connection and try again.", 'danger');
    }
}

// How long a finger must rest on a shot card before it is picked up
const SHOT_TOUCH_HOLD_MS = 250;

// Initialize Sortable for swimlanes (scenes and shots)
function initializeSwimlanesSortable() {
    const container = document.getElementById('scenes-container');
    if (!container || isViewOnlyProject(storyboard)) return;

    // Shot-level sortable (within and across scenes)
    document.querySelectorAll('.scene-shots-group').forEach((shotsEl) => {
        const sceneId = parseInt(shotsEl.dataset.sceneId);
        const shotSortable = new Sortable(shotsEl, {
            animation: 150,
            group: 'shots',
            draggable: '.shot-card',
            // The card's menu is for pressing, not for starting a drag
            filter: '.shot-card-menu',
            preventOnFilter: false,
            ghostClass: 'sortable-ghost',
            chosenClass: 'shot-card-picked',
            // On a touch screen a swipe scrolls the storyboard; a card is only
            // picked up after a press and hold. A mouse drags at once. (#213)
            delay: SHOT_TOUCH_HOLD_MS,
            delayOnTouchOnly: true,
            touchStartThreshold: 5,
            onEnd: (evt) => handleShotReorder(evt, sceneId)
        });
        shotSortables.push(shotSortable);
    });
}

// Handle scene reorder
async function handleSceneReorder(evt) {
    const sceneEls = document.querySelectorAll('#scenes-container .scene-marker');
    const sceneOrder = Array.from(sceneEls).map(el => parseInt(el.dataset.sceneId));

    try {
        await flushScriptSave();
        await apiRequest(`/api/storyboards/${storyboardId}/scenes/reorder`, {
            method: 'PUT',
            body: JSON.stringify({ scene_order: sceneOrder })
        });
        await loadCards(true);
    } catch (error) {
        console.error('Failed to reorder scenes:', error);
        showFlashMessage("Couldn't move the scene. Check your connection and try again.", 'danger');
        await loadCards(true);
    }
}

// Handle shot reorder (including cross-scene moves)
async function handleShotReorder(evt, originalSceneId) {
    const shotEl = evt.item;
    const cardId = parseInt(shotEl.dataset.cardId);
    const newSceneId = parseInt(evt.to.dataset.sceneId);
    const newPosition = evt.newIndex + 1;

    // Put back where it was picked up: nothing moved, so nothing to save
    if (evt.from === evt.to && evt.oldIndex === evt.newIndex) return;

    await flushScriptSave();
    // Check if it's a cross-scene move
    if (newSceneId !== originalSceneId) {
        // Move shot to different scene
        try {
            await apiRequest(`/api/storyboards/${storyboardId}/cards/${cardId}/move`, {
                method: 'POST',
                body: JSON.stringify({
                    new_parent_card_id: newSceneId,
                    new_position: newPosition
                })
            });
            await loadCards(true);
        } catch (error) {
            console.error('Failed to move shot:', error);
            showFlashMessage("Couldn't move the shot. Check your connection and try again.", 'danger');
            await loadCards(true);
        }
    } else {
        // Reorder within same scene
        try {
            await apiRequest(`/api/storyboards/${storyboardId}/cards/${cardId}/reorder`, {
                method: 'PUT',
                body: JSON.stringify({ new_position: newPosition })
            });
            await loadCards(true);
        } catch (error) {
            console.error('Failed to reorder shot:', error);
            showFlashMessage("Couldn't move the shot. Check your connection and try again.", 'danger');
            await loadCards(true);
        }
    }
}

// Delete a shot from its card: it goes at once, with Undo
function deleteCardDirect(cardId) {
    return deleteCardsWithUndo([cardId], 'Shot deleted');
}

// Shot types cache
let shotTypesCache = null;

async function loadShotTypes() {
    if (shotTypesCache) return shotTypesCache;
    try {
        const data = await apiRequest('/api/placeholders/types');
        shotTypesCache = data.shot_types || [];
        return shotTypesCache;
    } catch (error) {
        console.error('Failed to load shot types:', error);
        return [];
    }
}

async function populateShotTypeDropdown(currentCameraDirection) {
    const select = document.getElementById('card-shot-type');
    if (!select) return;

    const types = await loadShotTypes();

    // Keep the default option, replace the rest
    select.innerHTML = '<option value="">-- Select --</option>';
    types.forEach(t => {
        const option = document.createElement('option');
        option.value = t.example_directions[0] || t.id;
        option.textContent = t.description;
        select.appendChild(option);
    });

    matchShotTypeSelect(select, currentCameraDirection);
}

// Show the kind the camera direction names, so "CLOSE ON THE BOARD" reads
// Close-up and "TALKING HEAD" reads Talking head (issue 325)
function matchShotTypeSelect(select, cameraDirection) {
    const kind = shotKind(cameraDirection);
    const type = kind && (shotTypesCache || []).find(t => t.id === kind);
    select.value = type ? (type.example_directions[0] || type.id) : '';
}

// The preview follows the camera direction until the card has its own thumbnail
function updateThumbnailPreview() {
    refreshThumbnailPreview();
}

// Wire up shot type dropdown <-> camera direction sync
function initShotTypeSync() {
    const select = document.getElementById('card-shot-type');
    const cameraInput = document.getElementById('card-camera');

    if (select) {
        select.addEventListener('change', () => {
            if (select.value) {
                cameraInput.value = select.value;
                updateThumbnailPreview();
            }
        });
    }

    if (cameraInput) {
        cameraInput.addEventListener('input', () => {
            updateThumbnailPreview();
            if (select && shotTypesCache) matchShotTypeSelect(select, cameraInput.value);
        });
    }
}

// Edit card; with openThumbnail the thumbnail panel opens straight away
// Closes any open "..." menu, so it doesn't stay up behind a dialog (#330)
function closeOpenMenus() {
    document.querySelectorAll('.dropdown-menu.show').forEach(menu => {
        const toggle = menu.parentElement?.querySelector('[data-bs-toggle="dropdown"]');
        if (toggle && bootstrap.Dropdown) bootstrap.Dropdown.getOrCreateInstance(toggle).hide();
        else menu.classList.remove('show');
    });
}

async function editCard(cardId, { openThumbnail = false } = {}) {
    if (isViewOnlyProject(storyboard)) return;
    const card = cards.find(c => c.id === cardId);
    if (!card) return;
    closeOpenMenus();

    document.getElementById('card-id').value = card.id;
    document.getElementById('card-title').value = card.title;
    document.getElementById('card-type').value = card.card_type;
    document.getElementById('card-content').value = card.markdown_content || '';
    document.getElementById('card-duration').value = card.duration || '';
    document.getElementById('card-camera').value = card.camera_direction || '';
    document.getElementById('delete-card-btn').hidden = false;

    await populateShotTypeDropdown(card.camera_direction);
    resetThumbnailEditor(card);

    const modalEl = document.getElementById('cardEditorModal');
    bootstrap.Modal.getOrCreateInstance(modalEl).show();
    if (openThumbnail) {
        modalEl.addEventListener('shown.bs.modal', () => openThumbnailPanel(), { once: true });
    }
}

function editCardThumbnail(cardId) {
    return editCard(cardId, { openThumbnail: true });
}

// Save card
document.getElementById('card-editor-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    
    const formData = new FormData(e.target);
    const cardId = formData.get('card_id');
    
    const data = {
        title: formData.get('title'),
        card_type: formData.get('card_type'),
        markdown_content: formData.get('markdown_content') || null,
        duration: formData.get('duration') ? parseInt(formData.get('duration')) : null,
        camera_direction: formData.get('camera_direction') || null,
        placeholder_config: thumbnailConfigForSave()
    };
    
    try {
        if (cardId) {
            // What the script says goes into the script; the picture is the card's own
            const id = Number(cardId);
            const before = cards.find(c => c.id === id);
            const saved = await editScript((groups, find) => {
                const at = find(id);
                if (!at) return false;
                const group = groups[at.group];
                if (at.shot === -1) {
                    if (!group.scene) return false;
                    group.scene = rewriteBlock(group.scene, data);
                } else {
                    group.shots[at.shot] = rewriteBlock(group.shots[at.shot], data);
                }
            });
            if (!saved) throw new Error('The script and the storyboard are out of step');
            if (JSON.stringify(data.placeholder_config) !== JSON.stringify(before?.placeholder_config ?? null)) {
                await apiRequest(`/api/storyboards/${storyboardId}/cards/${cardId}`, {
                    method: 'PUT',
                    body: JSON.stringify({ placeholder_config: data.placeholder_config })
                });
            }
        } else {
            // Create new card
            await apiRequest(`/api/storyboards/${storyboardId}/cards`, {
                method: 'POST',
                body: JSON.stringify(data)
            });
        }
        
        const modal = bootstrap.Modal.getInstance(document.getElementById('cardEditorModal'));
        modal.hide();
        
        await loadCards();
    } catch (error) {
        console.error('Failed to save card:', error);
        showFlashMessage("Couldn't save the shot. Check your connection and try again.", 'danger');
    }
});

// Delete the card open in the editor. A scene with shots asks first (deleteScene).
async function deleteCard() {
    const cardId = Number(document.getElementById('card-id').value);
    if (!cardId) return;

    await closeModalFirst(document.getElementById('cardEditorModal'));

    const scene = scenes.find(s => s.id === cardId);
    if (scene) {
        await deleteScene(cardId);
        return;
    }
    await deleteCardsWithUndo([cardId], 'Shot deleted');
}

// Storyboard actions
// Edit the project's details; the page title follows without a reload
function editStoryboard() {
    // Suggest the series the user's other projects use; the dialog works without them
    apiRequest('/api/storyboards?page_size=100&include_archived=true')
        .then(list => fillSeriesOptions(list.storyboards))
        .catch(() => {});
    openEditProjectModal(storyboard, (updated) => {
        storyboard = { ...storyboard, ...updated };
        document.getElementById('storyboard-title').textContent = storyboard.title;
        applyWritingStyle();
    });
}

// The edit companion opens in a narrow window to sit beside Final Cut
function openCompanion(event) {
    event?.preventDefault();
    window.open(`/storyboards/${storyboardId}/companion`, 'filmcolab-companion', 'popup,width=420,height=900');
}

// Hide owner-only menu items (rename, archive, delete) from collaborators
function showOwnerActions() {
    const owner = canManageProject(storyboard);
    document.querySelectorAll('.owner-only').forEach(el => el.closest('li').classList.toggle('d-none', !owner));
    // The menu holds only Edit details, Archive and Delete on a wide window
    document.querySelector('.bar-more')?.closest('.dropdown')?.classList.toggle('bar-more-owner', !owner);
    showArchiveState();
}

// Viewers get a read-only page: the script and notes can't be typed in, cards
// can't be dragged, and the add/edit/delete controls are hidden (.view-only in
// storyboard.css). Comments, exports, lists and the teleprompter still work.
function applyViewOnly() {
    const viewOnly = isViewOnlyProject(storyboard);
    document.body.classList.toggle('view-only', viewOnly);
    document.getElementById('view-only-badge')?.classList.toggle('d-none', !viewOnly);
    ['markdown-editor', 'notes-textarea'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.readOnly = viewOnly;
    });
    if (viewOnly) {
        shotSortables.forEach(s => s && s.destroy());
        shotSortables = [];
    }
}

// The Options menu offers Archive or Unarchive to match the project
function showArchiveState() {
    const label = document.querySelector('#archive-project-item span');
    if (label) label.textContent = storyboard.archived_at ? 'Unarchive' : 'Archive';
}

async function toggleArchiveStoryboard() {
    try {
        storyboard = { ...storyboard, ...(await setProjectArchived(storyboard, !storyboard.archived_at)) };
        showArchiveState();
    } catch (error) {
        showFlashMessage(error.message, 'danger');
    }
}

// Options → Share: who has access (share_dialog.js)
async function shareStoryboard() {
    if (storyboard) await openShareDialog(storyboard);
}

// Export to Final Cut Pro XML
async function exportFCPXML() {
    try {
        showFlashMessage('Building the Final Cut Pro file…', 'info');

        const token = getAuthToken();
        const response = await fetch(`/api/export/storyboards/${storyboardId}/fcpxml`, {
            headers: {
                'Authorization': `Bearer ${token}`
            }
        });

        if (!response.ok) {
            // Try to parse as JSON, fall back to text
            const contentType = response.headers.get('content-type');
            if (contentType && contentType.includes('application/json')) {
                const error = await response.json();
                throw new Error(error.detail || 'Export failed');
            } else {
                const text = await response.text();
                console.error('Server error:', text);
                throw new Error('Export failed - server error');
            }
        }

        // Get the filename from Content-Disposition header
        const contentDisposition = response.headers.get('Content-Disposition');
        let filename = 'storyboard_fcpxml.zip';
        if (contentDisposition) {
            const match = contentDisposition.match(/filename="([^"]+)"/);
            if (match) {
                filename = match[1];
            }
        }

        // Download the file
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        showFlashMessage('Final Cut Pro file downloaded. Unzip it and import the .fcpxml file.', 'success');
        // The export ticks its step: the stage bar moves on to editing
        if (typeof refreshStageBar === 'function') refreshStageBar();
    } catch (error) {
        console.error('Failed to export FCPXML:', error);
        showFlashMessage(`Couldn't export: ${error.message}. Try again.`, 'danger');
    }
}

// Export to JSON
async function exportJSON() {
    try {
        showFlashMessage('Building the JSON file…', 'info');

        const token = getAuthToken();
        const response = await fetch(`/api/export/storyboards/${storyboardId}/json`, {
            headers: {
                'Authorization': `Bearer ${token}`
            }
        });

        if (!response.ok) {
            // Try to parse as JSON, fall back to text
            const contentType = response.headers.get('content-type');
            if (contentType && contentType.includes('application/json')) {
                const error = await response.json();
                throw new Error(error.detail || 'Export failed');
            } else {
                const text = await response.text();
                console.error('Server error:', text);
                throw new Error('Export failed - server error');
            }
        }

        // Get the filename from Content-Disposition header
        const contentDisposition = response.headers.get('Content-Disposition');
        let filename = 'storyboard.json';
        if (contentDisposition) {
            const match = contentDisposition.match(/filename="([^"]+)"/);
            if (match) {
                filename = match[1];
            }
        }

        // Download the file
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        showFlashMessage('JSON file downloaded.', 'success');
    } catch (error) {
        console.error('Failed to export JSON:', error);
        showFlashMessage(`Couldn't export: ${error.message}. Try again.`, 'danger');
    }
}

// The script as it is on screen, as a .md file (#302). Made in the browser,
// so it works offline and includes typing that has not saved yet.
function exportMarkdown() {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return;
    const name = (storyboard?.title || 'script').replace(/[^\w -]/g, '').trim().replace(/ /g, '_').slice(0, 50) || 'script';
    const url = URL.createObjectURL(new Blob([editor.value], { type: 'text/markdown' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${name}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showFlashMessage('Script downloaded.', 'success');
}

function deleteStoryboard() {
    const backToProjects = () => { window.location.href = '/storyboards'; };
    openDeleteProjectModal(storyboard, backToProjects, backToProjects);
}

// Escape HTML
// Status bar
function updateStatusBar(warnings, errors) {
    const bar = document.getElementById('status-bar');
    const text = document.getElementById('status-bar-text');
    if (!bar || !text) return;

    bar.classList.remove('has-warnings', 'has-errors', 'has-messages');
    const action = document.getElementById('status-bar-action');
    const editor = document.getElementById('markdown-editor');
    const hint = editor ? sceneHint(editor.value) : null;
    if (action) action.hidden = !(hint && hint.canMakeScenes && !(errors && errors.length) && !isViewOnlyProject(storyboard));

    if (errors && errors.length > 0) {
        bar.classList.add('has-errors', 'has-messages');
        text.innerHTML = `<i class="bi bi-x-circle"></i> ${escapeHtml(errors[0])}${errors.length > 1 ? ` (+${errors.length - 1} more)` : ''}`;
    } else if (hint) {
        // Words but no scene heading: say so rather than count an untitled scene (#323)
        bar.classList.add('has-warnings', 'has-messages');
        text.innerHTML = `<i class="bi bi-exclamation-triangle"></i> ${escapeHtml(hint.text)}`;
    } else if (warnings && warnings.length > 0) {
        bar.classList.add('has-warnings', 'has-messages');
        text.innerHTML = `<i class="bi bi-exclamation-triangle"></i> ${escapeHtml(warnings[0])}${warnings.length > 1 ? ` (+${warnings.length - 1} more)` : ''}`;
    } else {
        // Show scene/shot counts as default info
        const sceneCount = scenes ? scenes.length : 0;
        const shotCount = scenes ? scenes.reduce((sum, s) => sum + (s.shots || []).length, 0) : 0;
        const progress = filmedProgress((scenes || []).flatMap(s => s.shots || []));
        const sceneWord = writingStyle() === 'youtube' ? 'section' : 'scene';
        text.innerHTML = `${sceneCount} ${sceneWord}${sceneCount !== 1 ? 's' : ''}, ${shotCount} shot${shotCount !== 1 ? 's' : ''}${progress ? `, ${progress}` : ''}`;
    }
    updateScriptStats();
}

// Words, time against the target and the shot or selection you are on (#326)
function updateScriptStats() {
    const editor = document.getElementById('markdown-editor');
    const words = document.getElementById('script-words');
    if (!editor || !words) return;
    const parsedCards = parseMarkdownToScenes(editor.value).cards;
    const totals = scriptTotals(parsedCards);
    words.textContent = countOf(totals.words, 'word');
    const time = document.getElementById('script-time');
    const progress = targetProgress(totals.seconds, storyboard?.target_seconds);
    time.textContent = progress.text;
    time.classList.toggle('is-over', progress.over);
    document.getElementById('script-focus').textContent =
        focusStat(editor.value, parsedCards, editor.selectionStart, editor.selectionEnd);
}

let scriptStatsFrame = null;
function scheduleScriptStats() {
    if (scriptStatsFrame !== null) return;
    scriptStatsFrame = requestAnimationFrame(() => {
        scriptStatsFrame = null;
        updateScriptStats();
    });
}

// Saved, Saving…, Not saved, retrying, or offline (#326)
let scriptSaveState = 'saved';
function setScriptSaveState(state) {
    scriptSaveState = state;
    const el = document.getElementById('script-save-state');
    if (!el) return;
    el.textContent = saveStateText(state);
    el.dataset.state = state;
}

// Turns plain `#` headings into scenes and paragraphs into shots, as one
// change Undo takes back (#323)
function makeScenesFromScriptHeadings() {
    const editor = document.getElementById('markdown-editor');
    if (!editor || isViewOnlyProject(storyboard)) return;
    const made = makeScenesFromHeadings(editor.value);
    if (!made) return;
    replaceScriptText(editor, made.markdown);
    showFlashMessage(`Made ${countOf(made.scenes, 'scene')} and ${countOf(made.shots, 'shot')} from your headings. Undo puts the text back.`, 'success');
}

function escapeHtml(text) {
    // Escape quotes too: results are also interpolated into attribute values
    return String(text ?? '').replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
}

// Render user-supplied markdown to sanitized HTML (marked does not sanitize)
function renderMarkdown(markdown) {
    return DOMPurify.sanitize(marked.parse(markdown));
}

const DEFAULT_SHOT_MARKER = '! SHOT';
let isInsertingShotMarkers = false; // markers being added; their input events are not edits

// Lines that already open a shot or end the scene, so no marker is needed before them
function isShotOrSceneBoundary(trimmed) {
    return trimmed.startsWith('!') || trimmed.startsWith('##') || trimmed === '---';
}

/**
 * Insert a `! SHOT` marker wherever text would otherwise belong to no shot:
 *
 * - after every `###` scene heading that is followed directly by content.
 *   Blank lines and `//` comments are looked past when deciding, but the
 *   marker goes directly after the heading (before any comments) so the shot
 *   owns them, as cardsToMarkdown places `// Duration` inside the shot.
 *   Headings followed by a shot (`!`), shot title (`##`), separator (`---`),
 *   another heading or nothing are left alone.
 * - before text that no shot is open for: text above the first heading, after
 *   a `---` separator, or after a scene heading's shot title (issue 323), so
 *   plainly written scripts still give a scene, a shot and teleprompter text.
 *
 * With looseText false, only the first rule applies (for pasted text).
 *
 * Returns the fixed markdown and the insertions as {at, text}, where `at` is
 * an offset in the original markdown.
 */
function insertMissingShotMarkers(markdown, { looseText = true } = {}) {
    const lines = markdown.split('\n');
    const insertions = [];
    let lineStart = 0;
    let inShot = false;

    lines.forEach((line, i) => {
        const lineEnd = lineStart + line.length;
        const trimmed = line.trim();
        if (trimmed.startsWith('###')) {
            inShot = false;
            let next = i + 1;
            while (next < lines.length && (!lines[next].trim() || lines[next].trim().startsWith('//'))) {
                next++;
            }
            if (next < lines.length && !isShotOrSceneBoundary(lines[next].trim())) {
                // Keep one blank line either side of the marker
                const followedByBlank = i + 1 < lines.length && !lines[i + 1].trim();
                const text = `\n\n${DEFAULT_SHOT_MARKER}${followedByBlank ? '' : '\n'}`;
                insertions.push({ at: lineEnd, text });
                inShot = true;
            }
        } else if (trimmed.startsWith('!') && trimmed.length > 1) {
            inShot = true;
        } else if (trimmed === '---') {
            inShot = false;
        } else if (looseText && trimmed && !trimmed.startsWith('//') && !trimmed.startsWith('##') && !inShot) {
            insertions.push({ at: lineStart, text: `${DEFAULT_SHOT_MARKER}\n\n` });
            inShot = true;
        }
        lineStart = lineEnd + 1;
    });

    let fixed = markdown;
    for (const { at, text } of [...insertions].reverse()) {
        fixed = fixed.slice(0, at) + text + fixed.slice(at);
    }
    return { markdown: fixed, insertions };
}

// Insert text into the focused editor through the browser's editing commands,
// so the change joins the undo stack (and fires `input`). Falls back to
// setRangeText, which fires nothing, when unsupported or the editor lost focus.
// Returns true when the browser fired `input` itself.
function insertEditorText(editor, start, end, text) {
    editor.setSelectionRange(start, end);
    if (document.activeElement === editor) {
        try {
            if (document.execCommand('insertText', false, text)) return true;
        } catch (e) {
            // execCommand is unsupported here; use the fallback
        }
    }
    editor.setRangeText(text, start, end, 'end');
    return false;
}

// Add missing shot markers to the editor in place, keeping the caret on the same character
function fixMissingShotMarkers(editor) {
    const { insertions } = insertMissingShotMarkers(editor.value);
    if (insertions.length === 0) return false;

    const caret = editor.selectionStart;
    const shift = insertions
        .filter(({ at }) => at < caret)
        .reduce((sum, { text }) => sum + text.length, 0);

    // Insert from the end so earlier offsets stay valid; these are not user typing
    isInsertingShotMarkers = true;
    for (const { at, text } of [...insertions].reverse()) {
        insertEditorText(editor, at, at, text);
    }
    isInsertingShotMarkers = false;
    // Undo takes the markers back with the typing (a no-op when `input` recorded them)
    noteScriptEdit(editor);
    // The draft kept on this device matches what is about to be saved
    if (readScriptDraft(storyboardId) !== null) saveScriptDraft(storyboardId, editor.value);
    editor.setSelectionRange(caret + shift, caret + shift);
    updateHighlight();
    return true;
}

// Paste with missing shot markers already added, as one undoable edit
function handleEditorPaste(e) {
    const pasted = e.clipboardData ? e.clipboardData.getData('text') : '';
    // Pasted text lands inside the script, so only its own scene headings are looked at
    const { markdown: fixed, insertions } = insertMissingShotMarkers(pasted, { looseText: false });
    if (insertions.length === 0) return;

    e.preventDefault();
    const editor = e.target;
    if (!insertEditorText(editor, editor.selectionStart, editor.selectionEnd, fixed)) {
        editor.dispatchEvent(new Event('input', { bubbles: true }));
    }
}

// Syntax highlight the markdown content, with marks over commented passages
// ({ id, from, to, active } in script offsets; see comment_pins.js)
function highlightMarkdown(text, marks = []) {
    // Process line by line with state tracking
    let needsShotMarker = false; // true after a ### scene heading, until a ! shot marker
    let lineStart = 0;

    const html = text.split('\n').map(raw => {
        const line = markedLineHtml(raw, lineStart, marks);
        lineStart += raw.length + 1;
        const trimmed = raw.trim();

        // Scene headings (###)
        if (trimmed.startsWith('###')) {
            needsShotMarker = true;
            return `<span class="hl-scene">${line}</span>`;
        }

        // Shot markers (!)
        if (trimmed.startsWith('!') && trimmed.length > 1) {
            needsShotMarker = false;
            return `<span class="hl-shot">${line}</span>`;
        }

        // Shot titles (##)
        if (trimmed.startsWith('##') && !trimmed.startsWith('###'))
            return `<span class="hl-shot-title">${line}</span>`;

        // Separators (---)
        if (trimmed === '---') {
            needsShotMarker = false;
            return `<span class="hl-separator">${line}</span>`;
        }

        // Comments (//)
        if (trimmed.startsWith('//'))
            return `<span class="hl-comment">${line}</span>`;

        // Content after a scene heading without a shot marker
        if (needsShotMarker && trimmed.length > 0)
            return `<span class="hl-error">${line}</span>`;

        // Parentheticals: a whole line in brackets, such as (to camera)
        if (trimmed.startsWith('(') && trimmed.endsWith(')'))
            return `<span class="hl-parenthetical">${line}</span>`;

        // Highlight @mentions inline
        if (line.includes('@'))
            return line.replace(/@(\w+)/g, '<span class="hl-character">@$1</span>');

        return line;
    }).join('\n');

    // Trailing newline to keep highlight div height matched
    return html + '\n';
}

function updateHighlight() {
    const editor = document.getElementById('markdown-editor');
    const highlight = document.getElementById('markdown-highlight');
    if (!editor || !highlight) return;
    trackCommentAnchors(editor.value);
    highlight.innerHTML = highlightMarkdown(editor.value, scriptCommentMarks());
    updateEditorCueLine();
}

function syncHighlightScroll() {
    const editor = document.getElementById('markdown-editor');
    const highlight = document.getElementById('markdown-highlight');
    if (!editor || !highlight) return;
    highlight.scrollTop = editor.scrollTop;
    highlight.scrollLeft = editor.scrollLeft;
    updateEditorCueLine();
}

// Character names: the storyboard's characters, then any other dialogue cues in the script
function scriptCharacterNames(script = '') {
    const names = new Map();
    const add = (name) => {
        const cue = name.trim().toUpperCase();
        if (cue && !names.has(cue)) names.set(cue, name.trim());
    };
    characters.forEach(c => add(c.name || ''));
    for (const match of script.matchAll(/^@([^(,\n]+)/gm)) add(match[1]);
    return [...names.values()];
}

// The "/" menu's commands: the md2script elements, then dialogue for each character
function scriptSlashCommands() {
    const names = characters.map(c => (c.name || '').trim()).filter(Boolean);
    return [...slashCommandsForStyle(writingStyle()), ...names.map(characterSlashCommand)];
}

// Add the "/" menu and "@" character list to the script editor and the card editor's script field
function initializeSlashMenus() {
    for (const id of ['markdown-editor', 'card-content']) {
        const textarea = document.getElementById(id);
        if (textarea && !textarea.dataset.slashMenu) {
            attachSlashMenu(textarea, {
                getCommands: scriptSlashCommands,
                getCharacters: () => scriptCharacterNames(textarea.value),
            });
            textarea.dataset.slashMenu = 'on';
        }
    }
}

async function initializeMarkdownEditor() {
    updateHighlight();
    initializeSlashMenus();

    const editor = document.getElementById('markdown-editor');
    if (editor) {
        // Track when user is actively editing
        editor.addEventListener('focus', () => {
            isEditingMarkdown = true;
        });

        editor.addEventListener('blur', () => {
            // Keep editing flag true briefly to allow sync to complete
            setTimeout(() => {
                isEditingMarkdown = false;
            }, 1500);
        });

        editor.addEventListener('input', () => {
            if (!applyingServerText) noteScriptEdit(editor);
            if (isInsertingShotMarkers || applyingServerText || isViewOnlyProject(storyboard)) return;
            // Kept on this device first, so a crash or logout loses nothing
            saveScriptDraft(storyboardId, editor.value);
            updateHighlight();
            scheduleScriptRender();
            scheduleScriptSave();
        });

        // Ctrl+Z and Ctrl+Shift+Z (or Ctrl+Y) use the page's own history,
        // which survives other people's changes arriving (#299)
        editor.addEventListener('keydown', (event) => {
            if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
            const key = event.key.toLowerCase();
            const command = key === 'z' ? (event.shiftKey ? 'redo' : 'undo') : (key === 'y' && !event.shiftKey ? 'redo' : null);
            if (!command) return;
            event.preventDefault();
            scriptHistory(command);
        });
        // Undo and Redo from the browser's Edit menu
        editor.addEventListener('beforeinput', (event) => {
            if (event.inputType !== 'historyUndo' && event.inputType !== 'historyRedo') return;
            event.preventDefault();
            scriptHistory(event.inputType === 'historyUndo' ? 'undo' : 'redo');
        });

        // A pasted script with scene headings refits the timeline once it syncs
        editor.addEventListener('paste', (e) => {
            const pasted = e.clipboardData ? e.clipboardData.getData('text') : '';
            if (containsSceneHeading(pasted)) {
                timelineFitPending = true;
            }
        });

        editor.addEventListener('paste', handleEditorPaste);
        document.getElementById('status-bar-action')?.addEventListener('click', makeScenesFromScriptHeadings);
        for (const type of ['select', 'keyup', 'mouseup', 'input', 'focus']) {
            editor.addEventListener(type, scheduleScriptStats);
        }
        watchConnectionForScript();
        editor.addEventListener('click', handleEditorClick);

        // Sync scroll between editor and highlight backdrop
        editor.addEventListener('scroll', syncHighlightScroll);

        // Ask before leaving with a save still to send
        window.addEventListener('beforeunload', (event) => {
            if (scriptSavePending()) event.preventDefault();
        });

        if (savedScript !== null && !isViewOnlyProject(storyboard)) {
            // Not awaited: the rest of the page starts while the question is open
            offerScriptDraft(storyboardId, savedScript, (text) => replaceScriptText(editor, text));
        }
    }
}

// The storyboard as the editor's text describes it, or null when the text
// has no cards while the project does (it is not saved over them either)
function scenesFromEditor() {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return null;
    const parsed = parseMarkdownToScenes(editor.value);
    if (parsed.cards.length === 0 && cardRecords.length > 0) return null;
    return scenesFromScript(parsed.cards, cardRecords);
}

// Redraw the storyboard, timeline and counts from the text, without waiting
// for the save (issue #301)
function renderFromScript() {
    const drawn = scenesFromEditor();
    if (!drawn) return;
    const previousSceneCount = scenes.length;
    scenes = withoutPendingCardDeletes(drawn);
    cards = flattenScenes(scenes);
    const containerEl = document.getElementById('scenes-container');
    const emptyEl = document.getElementById('cards-empty');
    emptyEl.hidden = scenes.length > 0;
    containerEl.hidden = scenes.length === 0;
    if (scenes.length) renderSwimlanes();
    updateStatusBar(parseMarkdownToScenes(document.getElementById('markdown-editor').value).warnings);
    refreshTimelineAfterSync(previousSceneCount);
}

let scriptRenderTimer = null;
function scheduleScriptRender() {
    clearTimeout(scriptRenderTimer);
    scriptRenderTimer = setTimeout(() => {
        scriptRenderTimer = null;
        renderFromScript();
    }, 250);
}

// Saves the script a second after typing stops
let scriptSaveTimer = null;
function scheduleScriptSave() {
    const editor = document.getElementById('markdown-editor');
    isEditingMarkdown = true;
    lastMarkdownEditTime = Date.now();
    if (scriptSaveState !== 'offline') setScriptSaveState('saving');
    scriptSaveRetriesLeft = SCRIPT_SAVE_RETRIES;
    clearTimeout(scriptSaveTimer);
    scriptSaveTimer = setTimeout(async () => {
        scriptSaveTimer = null;
        await saveScriptNow(editor);
        // Keep editing flag true for a while to prevent regeneration from server updates
        setTimeout(() => {
            // Only clear if no new edits happened
            if (Date.now() - lastMarkdownEditTime > 3000) {
                isEditingMarkdown = false;
            }
        }, 3000);
    }, 1000);
}

async function saveScriptNow(editor = document.getElementById('markdown-editor')) {
    // Give content typed under a new scene heading its shot marker
    fixMissingShotMarkers(editor);
    // Sync characters from Resources section first
    await syncResourcesFromMarkdown();
    // Sync locations from Locations section
    await syncLocationsFromMarkdown();
    // Then save the script, which syncs the cards
    await syncMarkdownToCardsRealtime();
}

// Sends typing that is waiting for its save now, so a card change made next
// starts from the script as it is on screen
async function flushScriptSave() {
    if (scriptSaveTimer === null) return;
    clearTimeout(scriptSaveTimer);
    scriptSaveTimer = null;
    await saveScriptNow();
}

// Changes the script for a card action (issue #301). `change(groups, find)`
// edits the scene groups from splitScriptGroups in place and returns false to
// cancel; find(cardId) gives {group, shot} (shot -1 for the scene itself).
// The edit joins the browser's undo history where it can, the storyboard is
// redrawn at once, and the script is saved. Resolves true when it was saved.
async function editScript(change) {
    const editor = document.getElementById('markdown-editor');
    if (!editor || isViewOnlyProject(storyboard)) return false;
    // Deletes still showing Undo go through first, so the cards match the text
    if (typeof finishPendingUndoToasts === 'function') await finishPendingUndoToasts();
    await flushScriptSave();
    fixMissingShotMarkers(editor);
    clearTimeout(scriptRenderTimer);
    renderFromScript();

    const script = splitScriptGroups(editor.value);
    if (script.groups.length !== scenes.length) return false;
    const find = (cardId) => {
        for (let group = 0; group < scenes.length; group++) {
            if (scenes[group].id === cardId) return { group, shot: -1 };
            const shot = (scenes[group].shots || []).findIndex(s => s.id === cardId);
            if (shot !== -1) return { group, shot };
        }
        return null;
    };
    if (change(script.groups, find) === false) return false;

    const text = joinScriptGroups(script);
    if (text === editor.value) return true;
    replaceWholeScript(editor, text);
    saveScriptDraft(storyboardId, editor.value);
    renderFromScript();
    await saveScriptNow(editor);
    return true;
}

// One undoable edit where the browser allows it without pulling the keyboard
// up on a touch screen; otherwise the text is set in place
function replaceWholeScript(editor, text) {
    const old = editor.value;
    let start = 0;
    while (start < old.length && start < text.length && old[start] === text[start]) start++;
    let oldEnd = old.length;
    let newEnd = text.length;
    while (oldEnd > start && newEnd > start && old[oldEnd - 1] === text[newEnd - 1]) {
        oldEnd--;
        newEnd--;
    }
    const previousFocus = document.activeElement;
    const touch = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    if (!touch && previousFocus !== editor) editor.focus({ preventScroll: true });
    applyingServerText = true;
    try {
        insertEditorText(editor, start, oldEnd, text.slice(start, newEnd));
    } finally {
        applyingServerText = false;
    }
    noteScriptEdit(editor);
    if (previousFocus && previousFocus !== editor && previousFocus.focus) previousFocus.focus({ preventScroll: true });
    updateHighlight();
}

// Replaces the whole script as one edit that Undo can take back
function replaceScriptText(editor, text) {
    editor.focus();
    editor.select();
    let replaced = false;
    try {
        replaced = document.execCommand('insertText', false, text);
    } catch (error) {
        // execCommand is unsupported here; use the fallback
    }
    if (!replaced) {
        editor.value = text;
        editor.dispatchEvent(new Event('input', { bubbles: true }));
    }
}

// Your edits to the script, kept by the page rather than the browser so that
// other people's changes arriving don't wipe them (#299)
const scriptUndo = new ScriptHistory();

// Records a change you made to the script, typed or made for you
function noteScriptEdit(editor) {
    scriptUndo.record(editor.value);
    updateScriptHistoryButtons();
}

function updateScriptHistoryButtons() {
    const undo = document.getElementById('script-undo');
    const redo = document.getElementById('script-redo');
    if (undo) undo.disabled = !scriptUndo.canUndo;
    if (redo) redo.disabled = !scriptUndo.canRedo;
}

// Undo or redo in the script. The result saves like typing.
function scriptHistory(command) {
    const editor = document.getElementById('markdown-editor');
    if (!editor || editor.readOnly) return;
    noteScriptEdit(editor);
    const result = command === 'redo' ? scriptUndo.redo() : scriptUndo.undo();
    updateScriptHistoryButtons();
    if (!result) return;
    const change = scriptSplice(editor.value, result.text);
    if (change) editor.setRangeText(change.inserted, change.at, change.at + change.removed.length, 'preserve');
    if (document.activeElement !== editor) editor.focus({ preventScroll: true });
    editor.setSelectionRange(result.caret, result.caret);
    editor.dispatchEvent(new Event('input', { bubbles: true }));
}

// True while typing has not reached the server yet
function scriptSavePending() {
    return scriptSaveTimer !== null || readScriptDraft(storyboardId) !== null;
}

// The script is the source of truth (epic #303): save it as typed in one
// request, and the server brings the scene and shot cards in line with it.
let scriptSaveError = false;
async function syncMarkdownToCardsRealtime() {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return;

    const markdown = editor.value;
    const parsed = parseMarkdownToScenes(markdown);

    // Show warnings in status bar
    updateStatusBar(parsed.warnings);

    // A script with no scenes or shots left would delete every card and its
    // pictures: keep it on this device until there is something to save
    if (parsed.cards.length === 0 && scenes.length > 0) return;

    const previousCardCount = cards.length;
    const previousSceneCount = scenes.length;
    try {
        await apiRequest(`/api/script/storyboards/${storyboardId}/markdown`, {
            method: 'PUT',
            body: JSON.stringify({ markdown })
        });
        savedScript = markdown;
        settleScriptDraft(storyboardId, markdown);
        refreshOpenList();
        scriptSaveRetryDelay = SCRIPT_SAVE_RETRY_FIRST_MS;
        scriptSaveRetriesLeft = SCRIPT_SAVE_RETRIES;
        if (scriptSaveTimer === null) setScriptSaveState('saved');
        if (scriptSaveError) {
            scriptSaveError = false;
            updateStatusBar(parsed.warnings);
        }
    } catch (error) {
        console.error('Failed to save the script:', error);
        scriptSaveError = true;
        showScriptSaveError(error);
        retryScriptSave();
    }

    try {
        // Reload cards in hierarchical format but don't update markdown (to avoid cursor jump)
        const response = await apiRequest(`/api/storyboards/${storyboardId}/cards/hierarchy`);
        cardRecords = response.scenes || [];
        // Drawn from the text as it is now, which may be ahead of the save
        scenes = withoutPendingCardDeletes(scenesFromEditor() || cardRecords);

        cards = flattenScenes(scenes);

        const containerEl = document.getElementById('scenes-container');
        const emptyEl = document.getElementById('cards-empty');

        if (scenes.length === 0) {
            emptyEl.hidden = false;
            containerEl.hidden = true;
        } else {
            emptyEl.hidden = true;
            containerEl.hidden = false;
            renderSwimlanes();

            // Highlight new cards briefly
            if (cards.length > previousCardCount) {
                highlightNewCards(previousCardCount);
            }
        }

        refreshTimelineAfterSync(previousSceneCount);
    } catch (error) {
        console.error('Failed to reload cards after saving the script:', error);
    }
}

// A failed save is tried again three times, waiting longer each time, then
// waits for your next edit; it is tried at once when the browser comes back online
const SCRIPT_SAVE_RETRY_FIRST_MS = 5000;
const SCRIPT_SAVE_RETRIES = 3;
let scriptSaveRetryDelay = SCRIPT_SAVE_RETRY_FIRST_MS;
let scriptSaveRetriesLeft = SCRIPT_SAVE_RETRIES;
let scriptSaveRetryTimer = null;
function retryScriptSave() {
    clearTimeout(scriptSaveRetryTimer);
    if (navigator.onLine === false) {
        setScriptSaveState('offline');
        return;
    }
    if (scriptSaveRetriesLeft <= 0) {
        setScriptSaveState('unsaved');
        return;
    }
    setScriptSaveState('retrying');
    scriptSaveRetriesLeft--;
    scriptSaveRetryTimer = setTimeout(() => {
        scriptSaveRetryTimer = null;
        if (scriptSaveTimer === null) saveScriptNow();
    }, scriptSaveRetryDelay);
    scriptSaveRetryDelay *= 2;
}

function watchConnectionForScript() {
    window.addEventListener('offline', () => setScriptSaveState('offline'));
    window.addEventListener('online', () => {
        if (scriptSavePending() || scriptSaveError) {
            setScriptSaveState('saving');
            saveScriptNow();
        } else {
            setScriptSaveState('saved');
        }
    });
}

function showScriptSaveError(error) {
    const reason = error && error.message && !error.message.startsWith('Something went wrong') ? ` ${error.message}` : '';
    updateStatusBar([], [`Couldn't save the script.${reason} Your text is kept on this device.`]);
}

// Highlight newly created cards
function highlightNewCards(startIndex) {
    const container = document.getElementById('scenes-container');
    if (!container) return;

    // Highlight both scene swimlanes and shot cards
    const allCards = container.querySelectorAll('.scene-marker, .shot-card');
    for (let i = startIndex; i < allCards.length; i++) {
        const card = allCards[i];
        card.classList.add('just-added');
        setTimeout(() => card.classList.remove('just-added'), 1500);
    }
}

// The script as the server last sent it; null until it has loaded
let savedScript = null;

// Put the saved script in the editor, unless someone is typing in it
// With `force` (after your own change to a card) it is put in unless you
// have typing that has not been saved yet.
async function updateMarkdownFromCards({ force = false } = {}) {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return;

    // Don't overwrite if user is actively editing or recently edited
    const typing = () => force ? scriptSavePending() : (isEditingMarkdown || Date.now() - lastMarkdownEditTime < 5000);
    if (typing()) return;

    let script;
    try {
        script = await apiRequest(`/api/script/storyboards/${storyboardId}/markdown`);
    } catch (error) {
        console.error('Failed to load the script:', error);
        return;
    }
    if (!script) return;
    savedScript = script.markdown;
    if (typing()) return;
    if (editor.value !== script.markdown) {
        replaceChangedText(editor, script.markdown);
        updateHighlight();
    }
}

// Changes only the part of the editor's text that differs, so the caret and
// the scroll stay put. Fires no save: the text came from the server.
let applyingServerText = false;
function replaceChangedText(editor, text) {
    const old = editor.value;
    let start = 0;
    while (start < old.length && start < text.length && old[start] === text[start]) start++;
    let oldEnd = old.length;
    let newEnd = text.length;
    while (oldEnd > start && newEnd > start && old[oldEnd - 1] === text[newEnd - 1]) {
        oldEnd--;
        newEnd--;
    }
    const { selectionStart, selectionEnd } = editor;
    applyingServerText = true;
    try {
        editor.setRangeText(text.slice(start, newEnd), start, oldEnd, 'preserve');
    } finally {
        applyingServerText = false;
    }
    // Your edits after their change move with it, so Undo still works
    scriptUndo.rebase(editor.value);
    updateScriptHistoryButtons();
    if (document.activeElement !== editor) editor.setSelectionRange(selectionStart, selectionEnd);
}

function isShotMarkerLine(trimmed) {
    return trimmed.startsWith('!') && trimmed.length > 1;
}

function isShotTitleLine(trimmed) {
    return trimmed.startsWith('##') && !trimmed.startsWith('###');
}

// True for a `## Title` written above its shot: the next line with text is a
// `!` marker and the line with text before it is not (issue #324). A title
// straight after a marker stays that shot's, as the editor writes cards.
function isLeadingShotTitle(lines, index) {
    if (!isShotTitleLine(lines[index].trim())) return false;
    let before = index - 1;
    while (before >= 0 && !lines[before].trim()) before--;
    if (before >= 0 && isShotMarkerLine(lines[before].trim())) return false;
    let after = index + 1;
    while (after < lines.length && !lines[after].trim()) after++;
    return after < lines.length && isShotMarkerLine(lines[after].trim());
}

// Parse markdown into scene and shot objects
function parseMarkdownToScenes(markdown) {
    const cards = [];
    const warnings = [];
    const lines = markdown.split('\n');

    let currentCard = null;
    let contentLines = [];
    let contentLineNumbers = []; // editor line of each entry in contentLines
    let currentDuration = null;
    let lastSceneTitle = null;
    let leadingTitle = null; // { title, line } of a `## Title` above the next shot

    // Editor line of each line of the trimmed content
    function trimmedSourceLines() {
        let first = 0;
        let last = contentLines.length;
        while (first < last && !contentLines[first].trim()) first++;
        while (last > first && !contentLines[last - 1].trim()) last--;
        return contentLineNumbers.slice(first, last);
    }

    function addContentLine(line, lineNumber) {
        contentLines.push(line);
        contentLineNumbers.push(lineNumber);
    }

    // Helper to save current card
    function saveCurrentCard() {
        if (currentCard) {
            currentCard.content = contentLines.join('\n').trim();
            currentCard.sourceLines = trimmedSourceLines();
            if (currentDuration !== null) {
                currentCard.duration = currentDuration;
            } else {
                currentCard.duration = calculateDuration(currentCard.content);
            }
            if (currentCard.title) {
                cards.push(currentCard);
            }
        }
        contentLines = [];
        contentLineNumbers = [];
        currentDuration = null;
    }

    // Helper to create an implicit shot from orphaned content
    function flushOrphanedContent() {
        if (contentLines.length > 0 && contentLines.join('').trim()) {
            const content = contentLines.join('\n').trim();
            const firstLine = content.split('\n')[0].replace(/^#+\s*/, '').substring(0, 40) || 'Untitled Shot';
            cards.push({
                title: firstLine,
                type: 'shot',
                cameraDirection: 'SHOT',
                content: content,
                duration: calculateDuration(content),
                sourceLines: trimmedSourceLines(),
                missingMarker: true
            });
            const sceneCtx = lastSceneTitle ? ` in "${lastSceneTitle}"` : '';
            warnings.push(`No camera direction: start the shot with a line such as ! WIDE SHOT${sceneCtx} — add a shot type (e.g. ! WIDE SHOT) before "${firstLine}"`);
            contentLines = [];
            contentLineNumbers = [];
        }
    }

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const trimmedLine = line.trim();

        // Skip empty lines at the start
        if (!currentCard && !trimmedLine) {
            continue;
        }

        // Front matter comments
        if (trimmedLine.startsWith('//')) {
            const durationMatch = trimmedLine.match(/Duration:\s*(\d+)/i);
            if (durationMatch) {
                currentDuration = parseInt(durationMatch[1]);
            } else if (NOTE_LINE.test(trimmedLine) && currentCard && currentCard.type === 'shot') {
                // A production note stays with its shot (issue #209)
                addContentLine(line, i);
            }
            continue;
        }

        // Scene separator - save current and continue
        if (trimmedLine === '---') {
            saveCurrentCard();
            currentCard = null;
            continue;
        }

        // Scene title (### format) - starts a new scene card
        if (trimmedLine.startsWith('###')) {
            saveCurrentCard();
            // Flush any orphaned content before starting new scene
            flushOrphanedContent();
            lastSceneTitle = trimmedLine.replace(/^###\s*/, '').trim();
            currentCard = {
                title: lastSceneTitle,
                type: 'scene',
                cameraDirection: null,
                content: '',
                duration: null,
                headerLine: i
            };
            continue;
        }

        // Shot marker (! format) - starts a new shot card
        if (trimmedLine.startsWith('!') && trimmedLine.length > 1) {
            saveCurrentCard();
            const cameraDir = trimmedLine.replace(/^!\s*/, '').trim();
            currentCard = {
                title: (leadingTitle && leadingTitle.title) || cameraDir || 'Shot',
                type: 'shot',
                cameraDirection: cameraDir,
                content: '',
                duration: null,
                headerLine: leadingTitle ? leadingTitle.line : i
            };
            leadingTitle = null;
            continue;
        }

        // A shot title above its marker names the shot that follows (#324)
        if (isLeadingShotTitle(lines, i)) {
            leadingTitle = { title: trimmedLine.replace(/^##\s*/, '').trim(), line: i };
            continue;
        }

        // Shot title (## format) - sets title for current shot card
        if (trimmedLine.startsWith('##') && !trimmedLine.startsWith('###')) {
            const shotTitle = trimmedLine.replace(/^##\s*/, '').trim();
            if (currentCard && currentCard.type === 'shot' && shotTitle) {
                currentCard.title = shotTitle;
            }
            continue;
        }

        // Regular content line
        if (currentCard) {
            // If current card is a scene and we hit non-empty content,
            // save the scene and start collecting orphaned content
            if (currentCard.type === 'scene' && trimmedLine) {
                saveCurrentCard();
                currentCard = null;
                addContentLine(line, i);
            } else {
                addContentLine(line, i);
            }
        } else if (trimmedLine) {
            // Content with no parent card — collect as orphaned
            addContentLine(line, i);
        }
    }

    // Save the last card and any trailing orphaned content
    saveCurrentCard();
    flushOrphanedContent();

    return { cards, warnings };
}

// A `// Note:` line: a production note kept in its shot's text (issue #209),
// and so are the `// B-roll:` and `// On screen:` cues (issue 325)
const NOTE_LINE = /^\/\/\s*(?:note|b[- ]?roll|on[- ]screen(?: text)?)\s*:/i;

// Calculate duration from text content, at the project owner's reading speed
// (150 words a minute unless they set their own, issue #326), plus a pause at
// the beginning (1s) and end (1s)
function calculateDuration(text) {
    if (!text || text.trim().length === 0) {
        return 3; // Minimum 3 seconds for empty/visual-only scenes
    }

    const wordCount = countSpokenWords(text);
    if (!wordCount) return 3;
    const speakingTime = speakingSeconds(wordCount);

    // Add pause at beginning (1s) and end (1s)
    const totalDuration = speakingTime + 2;

    // Minimum 3 seconds, maximum reasonable cap at 300 seconds (5 min)
    return Math.max(3, Math.min(totalDuration, 300));
}

// ============================================
// WebSocket Real-time Collaboration
// ============================================

function initializeWebSocket() {
    const token = getAuthToken(); // Use the app.js helper function
    if (!token) {
        console.warn('No token found, skipping WebSocket connection');
        return;
    }

    const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    // Replace 0.0.0.0 with localhost (0.0.0.0 doesn't work for WebSocket clients)
    const host = window.location.host.replace('0.0.0.0', 'localhost');
    const wsUrl = `${wsProtocol}//${host}/ws/storyboard/${storyboardId}?token=${token}`;

    try {
        websocket = new WebSocket(wsUrl);

        websocket.onopen = () => {
            console.log('WebSocket connected');
            wsReconnectAttempts = 0;
            updateConnectionStatus(true);
        };

        websocket.onclose = (event) => {
            console.log('WebSocket disconnected:', event.code, event.reason);
            const refusal = wsRefusalReason(event.code);
            updateConnectionStatus(false, refusal);
            if (refusal) {
                return;
            }

            // Attempt to reconnect
            if (wsReconnectAttempts < MAX_RECONNECT_ATTEMPTS) {
                wsReconnectAttempts++;
                const delay = Math.min(1000 * Math.pow(2, wsReconnectAttempts), 30000);
                console.log(`Reconnecting in ${delay}ms (attempt ${wsReconnectAttempts})`);
                setTimeout(initializeWebSocket, delay);
            }
        };

        websocket.onerror = (error) => {
            console.error('WebSocket error:', error);
        };

        websocket.onmessage = (event) => {
            handleWebSocketMessage(JSON.parse(event.data));
        };

        // Send periodic pings to keep connection alive
        setInterval(() => {
            if (websocket && websocket.readyState === WebSocket.OPEN) {
                websocket.send(JSON.stringify({ type: 'ping' }));
            }
        }, 30000);

    } catch (error) {
        console.error('Failed to initialize WebSocket:', error);
    }
}

function handleWebSocketMessage(message) {
    console.log('WebSocket message:', message.type);

    switch (message.type) {
        case 'user_joined':
            showFlashMessage(`Someone joined. ${message.active_users} people are here now.`, 'info');
            updateActiveUsers(message.active_users);
            break;

        case 'user_left':
            updateActiveUsers(message.active_users);
            break;

        case 'card_created':
            handleCardCreated(message.card, message.user_id);
            break;

        case 'card_updated':
            handleCardUpdated(message.card, message.user_id);
            break;

        case 'card_deleted':
            handleCardDeleted(message.card_id, message.user_id);
            break;

        case 'card_reordered':
            handleCardReordered(message.card_id, message.new_position, message.user_id);
            break;

        case 'teleprompter_cue':
            setPlayheadCue(message.cue);
            break;

        case 'comments_changed':
            // Someone commented, replied or resolved, here or in the edit companion
            loadComments();
            break;

        case 'pong':
            // Connection is alive
            break;

        default:
            console.log('Unknown message type:', message.type);
    }
}

async function handleCardCreated(cardData, userId) {
    // Reload full hierarchical structure from server
    await loadCards();
}

async function handleCardUpdated(cardData, userId) {
    // Reload full hierarchical structure from server
    await loadCards();
}

async function handleCardDeleted(cardId, userId) {
    // Reload full hierarchical structure from server
    await loadCards();
}

function handleCardReordered(cardId, newPosition, userId) {
    // Reload cards to get correct positions
    loadCards();
}

// Live status on the top bar: a small dot and a word, never colour alone
function updateConnectionStatus(connected, refusal = null) {
    const statusEl = document.getElementById('ws-status');
    if (!statusEl) return;
    const state = connected ? 'live' : (refusal ? 'refused' : 'offline');
    statusEl.hidden = false;
    statusEl.className = `live-status is-${state}`;
    statusEl.textContent = connected ? 'Live' : (refusal || 'Offline');
    statusEl.title = connected ? 'Changes show for everyone as they happen'
        : (refusal ? '' : 'Not connected. Changes from other people will show when it reconnects.');
}

function updateActiveUsers(count) {
    const usersEl = document.getElementById('active-users');
    if (!usersEl) return;
    usersEl.hidden = count <= 1;
    usersEl.innerHTML = `<i class="bi bi-people" aria-hidden="true"></i> ${count}`;
    usersEl.title = count === 1 ? 'Only you are here' : `${count} people are here`;
}

// Cleanup WebSocket on page unload
window.addEventListener('beforeunload', () => {
    if (websocket) {
        websocket.close();
    }
});

// ============================================
// Pane Toggle Management
// ============================================

let editorPaneVisible = true;

// Toggle editor pane visibility
function toggleEditorPane() {
    const pane = document.querySelector('.editor-pane');
    const divider = document.getElementById('pane-divider');
    const btn = document.getElementById('editor-toggle-btn');

    editorPaneVisible = !editorPaneVisible;

    if (editorPaneVisible) {
        pane.classList.remove('hidden');
        pane.style.flex = '';
        pane.style.width = '';
        divider.classList.remove('hidden');
        btn.classList.add('active');
        btn.setAttribute('aria-pressed', 'true');
    } else {
        pane.classList.add('hidden');
        divider.classList.add('hidden');
        btn.classList.remove('active');
        btn.setAttribute('aria-pressed', 'false');
    }
}

// ============================================
// Pane Divider Resize
// ============================================

(function initPaneDividerResize() {
    const divider = document.getElementById('pane-divider');
    if (!divider) return;

    let isDragging = false;

    divider.addEventListener('mousedown', (e) => {
        e.preventDefault();
        isDragging = true;
        document.body.classList.add('is-resizing');
    });

    document.addEventListener('mousemove', (e) => {
        if (!isDragging) return;
        const container = divider.parentElement;
        const editorPane = container.querySelector('.editor-pane');
        const cardsPane = container.querySelector('.cards-pane');
        const containerRect = container.getBoundingClientRect();
        const offset = e.clientX - containerRect.left;
        const totalWidth = containerRect.width;
        const minPaneWidth = 200;

        if (offset < minPaneWidth || offset > totalWidth - minPaneWidth) return;

        editorPane.style.flex = 'none';
        editorPane.style.width = offset + 'px';
        cardsPane.style.flex = '1';
    });

    document.addEventListener('mouseup', () => {
        if (!isDragging) return;
        isDragging = false;
        document.body.classList.remove('is-resizing');
    });
})();

// ============================================
// Mini Timeline
// ============================================

let timelineVisible = true;
let timelineZoomLevel = 'reset'; // 'reset' = readable default, 0 = fit to width
let timelineFitPending = false; // a script was pasted; fit the timeline after it syncs

const DEFAULT_SCENE_SECONDS = 5;
const DEFAULT_SHOT_SECONDS = 3;
const READABLE_PIXELS_PER_SECOND = 10;
const READABLE_MIN_SCENE_WIDTH = 120;

// A scene lasts as long as its own duration or its shots together, whichever is longer
function getSceneDuration(scene) {
    const sceneDur = scene.duration || DEFAULT_SCENE_SECONDS;
    const shotsDur = (scene.shots || []).reduce((s, shot) => s + (shot.duration || DEFAULT_SHOT_SECONDS), 0);
    return Math.max(sceneDur, shotsDur);
}

function getTotalDuration(sceneList) {
    return sceneList.reduce((sum, scene) => sum + getSceneDuration(scene), 0);
}

// Track width at the readable "reset" zoom
function readableTrackWidth(sceneList) {
    return Math.max(sceneList.length * READABLE_MIN_SCENE_WIDTH, getTotalDuration(sceneList) * READABLE_PIXELS_PER_SECOND);
}

function containsSceneHeading(text) {
    return /^\s*###/m.test(text || '');
}

// A sync replaced the script rather than edited it: fit the whole timeline.
// Ordinary typing keeps the user's zoom.
function shouldFitTimeline(previousSceneCount, sceneCount, scriptPasted) {
    if (sceneCount === 0) return false;
    return scriptPasted
        || previousSceneCount === 0
        || Math.abs(sceneCount - previousSceneCount) > 1;
}

// Redraw the timeline after the editor synced, fitting it when a new script arrived
function refreshTimelineAfterSync(previousSceneCount) {
    if (shouldFitTimeline(previousSceneCount, scenes.length, timelineFitPending)) {
        timelineZoomLevel = 0;
    }
    timelineFitPending = false;
    if (timelineVisible) {
        updateTimeline();
    }
}

// Open long storyboards fitted rather than overflowing at the readable zoom
function fitTimelineIfOverflowing() {
    const container = document.getElementById('timeline-container');
    if (!container || scenes.length === 0 || timelineZoomLevel !== 'reset') return;
    if (readableTrackWidth(scenes) > container.clientWidth - 16) {
        timelineZoomLevel = 0;
        if (timelineVisible) {
            updateTimeline();
        }
    }
}

// Show or hide the timeline strip, and remember the choice on this device
function toggleTimeline() {
    setTimelineVisible(!timelineVisible);
    saveWorkspacePrefs();
}

function setTimelineVisible(visible) {
    const timeline = document.getElementById('mini-timeline');
    const btn = document.getElementById('timeline-toggle-btn');
    timelineVisible = visible;
    timeline.hidden = !visible;
    btn.classList.toggle('active', visible);
    btn.setAttribute('aria-pressed', String(visible));
    if (visible) updateTimeline();
}

// ============================================
// Workspace: what is on show, remembered on this device
// ============================================

const WORKSPACE_PREFS_KEY = 'filmcolab.workspace';

function saveWorkspacePrefs() {
    try {
        localStorage.setItem(WORKSPACE_PREFS_KEY, JSON.stringify({ timeline: timelineVisible }));
    } catch (error) {
        // Private windows can refuse storage; the page still works
    }
}

function restoreWorkspacePrefs() {
    try {
        const prefs = JSON.parse(localStorage.getItem(WORKSPACE_PREFS_KEY) || '{}');
        if (prefs.timeline === false) setTimelineVisible(false);
    } catch (error) {
        // Unreadable: keep the defaults
    }
}

// Timeline zoom control
// direction: -1 = zoom out, 1 = zoom in, 'fit' = fit all, 'reset' = readable default
function timelineZoom(direction) {
    if (direction === 'fit') {
        timelineZoomLevel = 0;
    } else if (direction === 'reset') {
        timelineZoomLevel = 'reset';
    } else {
        // If coming from a named mode, convert to a numeric level first
        if (typeof timelineZoomLevel !== 'number') {
            const container = document.getElementById('timeline-container');
            const totalSeconds = getTotalDuration(scenes);
            const containerWidth = container.clientWidth - 16;
            const basePPS = containerWidth / totalSeconds;
            const currentPPS = timelineZoomLevel === 'reset' ? READABLE_PIXELS_PER_SECOND : basePPS;
            timelineZoomLevel = Math.round(Math.log(currentPPS / basePPS) / Math.log(1.5));
        }
        timelineZoomLevel = Math.max(-3, Math.min(8, timelineZoomLevel + direction));
    }
    updateTimeline();
}

// Choose smart time marker intervals based on total duration
function getTimeInterval(totalSeconds) {
    if (totalSeconds <= 30) return 5;
    if (totalSeconds <= 60) return 10;
    if (totalSeconds <= 180) return 15;
    if (totalSeconds <= 300) return 30;
    if (totalSeconds <= 600) return 60;
    if (totalSeconds <= 1800) return 120;
    if (totalSeconds <= 3600) return 300;
    return 600;
}

// Update timeline with current cards (scenes only)
function updateTimeline() {
    const track = document.getElementById('timeline-track');
    const ruler = document.getElementById('timeline-ruler');
    const container = document.getElementById('timeline-container');
    const durationEl = document.getElementById('timeline-total-duration');

    if (!track || !scenes || scenes.length === 0) {
        if (track) track.innerHTML = '<div class="text-muted small p-2">No sections yet</div>';
        if (ruler) ruler.innerHTML = '';
        if (durationEl) durationEl.textContent = '0:00';
        return;
    }

    // Calculate total duration
    const totalSeconds = getTotalDuration(scenes);

    if (durationEl) {
        durationEl.textContent = formatTimecode(totalSeconds) + ' total';
    }

    // Calculate pixel width
    const containerWidth = container.clientWidth - 16;
    const fitToWidth = timelineZoomLevel === 0;
    let trackWidth;

    if (fitToWidth) {
        // Fit mode — use 100% of container
        trackWidth = containerWidth;
    } else if (timelineZoomLevel === 'reset') {
        // Reset mode — readable scale (~10px per second, minimum 120px per scene)
        trackWidth = readableTrackWidth(scenes);
    } else {
        // Numeric zoom from fit baseline
        const basePPS = containerWidth / totalSeconds;
        const pixelsPerSecond = basePPS * Math.pow(1.5, timelineZoomLevel);
        trackWidth = Math.ceil(totalSeconds * pixelsPerSecond);
    }

    // Build ruler (time markers)
    const interval = getTimeInterval(totalSeconds);
    let rulerHtml = '';
    for (let t = 0; t <= totalSeconds; t += interval) {
        const left = (t / totalSeconds) * 100;
        const endClass = t === totalSeconds ? ' timeline-tick-end' : '';
        rulerHtml += `<div class="timeline-tick${endClass}" style="left: ${left}%;">
            <span class="timeline-tick-label">${formatTimecode(t)}</span>
        </div>`;
    }
    // Always show end marker if not already on an interval
    if (totalSeconds % interval !== 0) {
        rulerHtml += `<div class="timeline-tick timeline-tick-end" style="left: 100%;">
            <span class="timeline-tick-label">${formatTimecode(totalSeconds)}</span>
        </div>`;
    }

    ruler.style.width = trackWidth + 'px';
    ruler.innerHTML = rulerHtml;

    // Build segments proportional to duration
    let segmentsHtml = '';
    scenes.forEach((scene, index) => {
        const duration = getSceneDuration(scene);
        const widthPct = (duration / totalSeconds) * 100;
        const title = scene.title || 'Untitled';
        const shotCount = (scene.shots || []).length;

        segmentsHtml += `
            <div class="timeline-segment ${sceneColourClass(index)}"
                 style="width: ${widthPct}%;"
                 title="${escapeHtml(title)} (${formatTimecode(duration)}, ${shotCount} shot${shotCount !== 1 ? 's' : ''})"
                 onclick="scrollToCard(${scene.id})">
                <div class="timeline-segment-title">${escapeHtml(title)}</div>
                <div class="timeline-segment-meta">${formatTimecode(duration)}</div>
            </div>
        `;
    });

    track.style.width = trackWidth + 'px';
    track.innerHTML = segmentsHtml;
    updateTimelinePlayhead();
}

// Scroll to a card in the storyboard view
function scrollToCard(cardId) {
    // First check for scene header
    const sceneHeader = document.querySelector(`.scene-marker[data-scene-id="${cardId}"]`);
    if (sceneHeader) {
        sceneHeader.scrollIntoView({ behavior: 'smooth', block: 'center' });
        sceneHeader.classList.add('highlight');
        setTimeout(() => sceneHeader.classList.remove('highlight'), 1500);
        return;
    }

    // Then check for shot card
    const shotCard = document.querySelector(`.shot-card[data-card-id="${cardId}"]`);
    if (shotCard) {
        shotCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
        shotCard.classList.add('highlight');
        setTimeout(() => shotCard.classList.remove('highlight'), 1500);
    }
}

// ============================================
// Card-to-Markdown Scroll
// ============================================

function handleShotCardClick(event, cardId) {
    if (event.target.closest('.shot-card-overlay') || event.target.closest('.shot-card-insert')) return;
    scrollMarkdownToCard(cardId);
}

function scrollMarkdownToCard(cardId) {
    const card = cards.find(c => c.id === cardId);
    if (!card) return;

    ensureEditorPaneVisible();

    const editor = document.getElementById('markdown-editor');
    if (!editor) return;

    const lineIndex = findCardLineInMarkdown(card);
    if (lineIndex === -1) return;

    scrollEditorToLine(editor, lineIndex);
}

function scrollMarkdownToScene(sceneId) {
    const scene = scenes.find(s => s.id === sceneId);
    if (!scene) return;

    ensureEditorPaneVisible();

    const editor = document.getElementById('markdown-editor');
    if (!editor) return;

    const lines = editor.value.split('\n');
    const searchTitle = scene.title.toUpperCase().trim();

    const lineIndex = lines.findIndex(line => {
        const trimmed = line.trim();
        return trimmed.startsWith('### ') && trimmed.substring(4).trim().toUpperCase() === searchTitle;
    });

    if (lineIndex === -1) return;
    scrollEditorToLine(editor, lineIndex);
}

function findCardLineInMarkdown(card) {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return -1;

    const lines = editor.value.split('\n');

    if (card.card_type === 'scene') {
        const searchTitle = card.title.toUpperCase().trim();
        return lines.findIndex(line => {
            const trimmed = line.trim();
            return trimmed.startsWith('### ') && trimmed.substring(4).trim().toUpperCase() === searchTitle;
        });
    }

    if (card.camera_direction) {
        const searchDirection = card.camera_direction.toUpperCase().trim();
        return lines.findIndex(line => {
            const trimmed = line.trim();
            return trimmed.startsWith('! ') && trimmed.substring(2).trim().toUpperCase() === searchDirection;
        });
    }

    if (card.title) {
        const searchTitle = card.title.toUpperCase().trim();
        return lines.findIndex(line => {
            const trimmed = line.trim();
            return trimmed.startsWith('! ') && trimmed.substring(2).trim().toUpperCase() === searchTitle;
        });
    }

    return -1;
}

function scrollEditorToLine(editor, lineIndex) {
    const lines = editor.value.split('\n');
    const charOffset = lines.slice(0, lineIndex).reduce((sum, line) => sum + line.length + 1, 0);
    const lineEnd = charOffset + lines[lineIndex].length;

    // Measure the true pixel offset using a mirror div
    const pixelTop = measureEditorLineTop(editor, charOffset);
    const lineHeight = parseFloat(getComputedStyle(editor).lineHeight) || 22.4;
    const editorHeight = editor.clientHeight;

    editor.scrollTop = Math.max(0, pixelTop - (editorHeight / 3));

    // On a phone or tablet focusing would open the keyboard and fold the sheet
    if (!isNarrowSheet()) {
        editor.focus();
        editor.setSelectionRange(charOffset, lineEnd);
    }

    // Sync highlight backdrop scroll
    syncHighlightScroll();

    flashEditorLine(editor, pixelTop - editor.scrollTop, lineHeight);
}

// Measure the pixel Y offset of a character position in the textarea,
// accounting for word wrap at the current width.
function measureEditorLineTop(editor, charOffset) {
    // Create or reuse a mirror div that matches the textarea layout
    let mirror = document.getElementById('editor-measure-mirror');
    if (!mirror) {
        mirror = document.createElement('div');
        mirror.id = 'editor-measure-mirror';
        mirror.className = 'editor-measure-mirror';
        document.body.appendChild(mirror);
    }

    // Copy textarea styles that affect layout
    const cs = getComputedStyle(editor);
    mirror.style.font = cs.font;
    mirror.style.lineHeight = cs.lineHeight;
    mirror.style.padding = cs.padding;
    mirror.style.border = cs.border;
    mirror.style.boxSizing = cs.boxSizing;
    mirror.style.width = editor.clientWidth + 'px';

    // Insert text up to the target position, plus a marker span
    const textBefore = editor.value.substring(0, charOffset);
    const marker = document.createElement('span');
    marker.textContent = '\u200b'; // zero-width space

    mirror.textContent = '';
    mirror.appendChild(document.createTextNode(textBefore));
    mirror.appendChild(marker);

    const top = marker.offsetTop;

    return top;
}

function ensureEditorPaneVisible() {
    if (!editorPaneVisible) {
        toggleEditorPane();
    }
}

function flashEditorLine(editor, topOffset, lineHeight) {
    const existingFlash = document.querySelector('.editor-line-flash');
    if (existingFlash) existingFlash.remove();

    const wrapper = editor.closest('.editor-highlight-wrapper');
    if (!wrapper) return;

    const flash = document.createElement('div');
    flash.className = 'editor-line-flash';
    flash.style.top = topOffset + 'px';
    flash.style.height = lineHeight + 'px';

    wrapper.appendChild(flash);
    setTimeout(() => flash.remove(), 1500);
}

// ============================================
// Playhead
// ============================================
// The playhead is a script line, {card_id, line}: line is a line of that
// card's markdown_content, or -1 for the card's heading. It shows as a marker
// on the timeline, a highlighted row in the markdown editor and a highlighted
// shot in the storyboard. Clicking a row or dragging the marker moves it; an
// open teleprompter follows it, and moves it as it scrolls (it reports the
// line at the top of its screen).

let playheadCue = null;
let cueLineCache = { cue: null, markdown: null, cards: null, line: -1 }; // skips re-parsing on scroll
let highlightedShotCardId = null;

// Move the playhead to a cue. A null cue (the last teleprompter closed) leaves
// it where it is.
function setPlayheadCue(cue) {
    if (!cue) return;
    playheadCue = cue;
    updateTimelinePlayhead();
    updateEditorCueLine(true);
    updateStoryboardShotHighlight(true);
}

// The playhead starts at the first scene, and goes back there if its card is deleted
function ensurePlayheadCue() {
    if (playheadCue && cueTimelineSeconds(playheadCue, scenes) !== null) return playheadCue;
    playheadCue = scenes.length ? { card_id: scenes[0].id, line: -1 } : null;
    return playheadCue;
}

function countLines(text) {
    return text ? text.split('\n').length : 0;
}

// Seconds into the timeline for a cue: the start of its card, plus the share
// of the card's duration that comes before the cued line. null if the card is gone.
function cueTimelineSeconds(cue, sceneList) {
    if (!cue) return null;
    let sceneStart = 0;
    for (const scene of sceneList) {
        if (scene.id === cue.card_id) return sceneStart;
        let shotStart = sceneStart;
        for (const shot of (scene.shots || [])) {
            const shotDuration = shot.duration || DEFAULT_SHOT_SECONDS;
            if (shot.id === cue.card_id) {
                const lineCount = countLines(shot.markdown_content);
                const fraction = cue.line < 0 || lineCount === 0 ? 0 : Math.min(cue.line / lineCount, 1);
                return shotStart + fraction * shotDuration;
            }
            shotStart += shotDuration;
        }
        sceneStart += getSceneDuration(scene);
    }
    return null;
}

// Cue at a time on the timeline: the inverse of cueTimelineSeconds, to the
// nearest line. Time past a scene's shots belongs to its last shot.
function cueAtTimelineSeconds(seconds, sceneList) {
    let sceneStart = 0;
    for (let s = 0; s < sceneList.length; s++) {
        const scene = sceneList[s];
        const sceneDuration = getSceneDuration(scene);
        if (seconds < sceneStart + sceneDuration || s === sceneList.length - 1) {
            const shots = scene.shots || [];
            let shotStart = sceneStart;
            for (let i = 0; i < shots.length; i++) {
                const shotDuration = shots[i].duration || DEFAULT_SHOT_SECONDS;
                if (seconds < shotStart + shotDuration || i === shots.length - 1) {
                    const lineCount = countLines(shots[i].markdown_content);
                    const fraction = Math.min(Math.max((seconds - shotStart) / shotDuration, 0), 1);
                    const line = lineCount ? Math.min(Math.floor(fraction * lineCount), lineCount - 1) : -1;
                    return { card_id: shots[i].id, line };
                }
                shotStart += shotDuration;
            }
            return { card_id: scene.id, line: -1 };
        }
        sceneStart += sceneDuration;
    }
    return null;
}

// Cue for a row of the editor: the inverse of editorLineForCue. A row between
// lines (blank, comment) belongs to the line above it, or to the card heading.
function cueForEditorLine(markdown, lineIndex) {
    const parsedCards = parseMarkdownToScenes(markdown).cards;
    let cardIndex = -1;
    parsedCards.forEach((parsed, index) => {
        const start = parsed.headerLine ?? parsed.sourceLines[0];
        if (start !== undefined && start <= lineIndex) cardIndex = index;
    });
    const parsed = parsedCards[cardIndex];
    const card = cards[cardIndex];
    if (!parsed || !card || parsed.type !== card.card_type) return null;

    let line = -1;
    parsed.sourceLines.forEach((editorLine, contentLine) => {
        if (editorLine <= lineIndex) line = contentLine;
    });
    return { card_id: card.id, line };
}

// Move the playhead to a line picked on this page; any open teleprompter follows
// (the server drops the message when none is open)
function movePlayhead(cue) {
    if (!cue) return;
    if (playheadCue && cue.card_id === playheadCue.card_id && cue.line === playheadCue.line) return;
    setPlayheadCue(cue);
    if (websocket && websocket.readyState === WebSocket.OPEN) {
        websocket.send(JSON.stringify({ type: 'teleprompter_seek', card_id: cue.card_id, line: cue.line }));
    }
}

// Clicking a row in the editor moves the playhead there
function handleEditorClick() {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return;
    const lineIndex = editor.value.slice(0, editor.selectionStart).split('\n').length - 1;
    movePlayhead(cueForEditorLine(editor.value, lineIndex));
}

// Dragging the playhead marker along the timeline moves the playhead
function initializePlayheadDrag(playhead) {
    playhead.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        if (playhead.setPointerCapture) playhead.setPointerCapture(event.pointerId);
        playhead.classList.add('dragging');
        const move = (e) => dragPlayheadTo(e.clientX);
        const stop = () => {
            playhead.classList.remove('dragging');
            playhead.removeEventListener('pointermove', move);
            playhead.removeEventListener('pointerup', stop);
            playhead.removeEventListener('pointercancel', stop);
        };
        playhead.addEventListener('pointermove', move);
        playhead.addEventListener('pointerup', stop);
        playhead.addEventListener('pointercancel', stop);
    });
}

function dragPlayheadTo(clientX) {
    const track = document.getElementById('timeline-track');
    if (!track || !track.offsetWidth) return;
    const x = clientX - track.getBoundingClientRect().left;
    const fraction = Math.min(Math.max(x / track.offsetWidth, 0), 1);
    movePlayhead(cueAtTimelineSeconds(fraction * getTotalDuration(scenes), scenes));
}

// Editor line for a cue, or -1. Cards appear in the editor in the same order
// as the flat card list, so the cued card's place in that list finds its block.
function editorLineForCue(cue, markdown) {
    if (!cue) return -1;
    const cardIndex = cards.findIndex(c => c.id === cue.card_id);
    if (cardIndex === -1) return -1;
    const card = cards[cardIndex];
    const parsed = parseMarkdownToScenes(markdown).cards[cardIndex];
    if (!parsed || parsed.type !== card.card_type) {
        return findCardLineInMarkdown(card);
    }
    const contentLine = cue.line >= 0 ? parsed.sourceLines[cue.line] : undefined;
    if (contentLine !== undefined) return contentLine;
    return parsed.headerLine ?? (parsed.sourceLines[0] ?? -1);
}

function updateTimelinePlayhead() {
    const container = document.getElementById('timeline-container');
    const track = document.getElementById('timeline-track');
    if (!container || !track) return;

    let playhead = document.getElementById('timeline-playhead');
    const seconds = cueTimelineSeconds(ensurePlayheadCue(), scenes);
    if (seconds === null || !timelineVisible) {
        if (playhead) playhead.hidden = true;
        return;
    }
    if (!playhead) {
        playhead = document.createElement('div');
        playhead.id = 'timeline-playhead';
        playhead.className = 'timeline-playhead';
        playhead.title = 'Playhead (drag to move it; an open teleprompter follows)';
        initializePlayheadDrag(playhead);
        container.appendChild(playhead);
    }

    const totalSeconds = getTotalDuration(scenes);
    const left = track.offsetLeft + (totalSeconds ? seconds / totalSeconds : 0) * track.offsetWidth;
    playhead.style.left = left + 'px';
    playhead.hidden = false;

    // Keep the playhead in view as it moves along a zoomed-in timeline
    if (left < container.scrollLeft || left > container.scrollLeft + container.clientWidth) {
        container.scrollLeft = Math.max(0, left - container.clientWidth / 3);
    }
}

// Highlight the playhead's shot (or scene marker, for a scene heading) in the
// storyboard. With autoScroll, bring it into view when the playhead reaches a
// new card, unless the sheet is folded: there is nothing on show to scroll.
function updateStoryboardShotHighlight(autoScroll = false) {
    document.querySelectorAll('.playhead-current').forEach(el => el.classList.remove('playhead-current'));
    const cue = ensurePlayheadCue();
    if (!cue) return;
    const el = document.querySelector(`.shot-card[data-card-id="${cue.card_id}"]`)
        || document.querySelector(`.scene-marker[data-scene-id="${cue.card_id}"]`);
    if (!el) return;
    el.classList.add('playhead-current');
    if (autoScroll && document.getElementById('workspace')?.dataset.sheet !== 'min' && highlightedShotCardId !== cue.card_id && el.scrollIntoView) {
        el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    }
    highlightedShotCardId = cue.card_id;
}

// Highlight the cued row in the editor. With autoScroll, bring it into view
// unless the user is typing in the editor.
function updateEditorCueLine(autoScroll = false) {
    const editor = document.getElementById('markdown-editor');
    const wrapper = editor && editor.closest('.editor-highlight-wrapper');
    if (!wrapper) return;

    let band = wrapper.querySelector('.editor-teleprompter-line');
    const cue = ensurePlayheadCue();
    if (cueLineCache.cue !== cue || cueLineCache.markdown !== editor.value
        || cueLineCache.cards !== cards) {
        cueLineCache = {
            cue,
            markdown: editor.value,
            cards,
            line: editorLineForCue(cue, editor.value),
        };
    }
    const lineIndex = cueLineCache.line;
    if (lineIndex === -1) {
        if (band) band.hidden = true;
        return;
    }
    if (!band) {
        band = document.createElement('div');
        band.className = 'editor-teleprompter-line';
        band.title = 'Playhead';
        // Behind the highlighted text, so the row stays readable
        wrapper.insertBefore(band, wrapper.firstChild);
    }

    const lines = editor.value.split('\n');
    const charOffset = lines.slice(0, lineIndex).reduce((sum, line) => sum + line.length + 1, 0);
    const top = measureEditorLineTop(editor, charOffset);
    const lineHeight = parseFloat(getComputedStyle(editor).lineHeight) || 22.4;
    // A long line wraps onto several rows; cover them all
    const nextTop = lineIndex + 1 < lines.length
        ? measureEditorLineTop(editor, charOffset + lines[lineIndex].length + 1)
        : top + lineHeight;
    const height = Math.max(lineHeight, nextTop - top);

    const isTyping = document.activeElement === editor;
    const outOfView = top < editor.scrollTop || top + height > editor.scrollTop + editor.clientHeight;
    if (autoScroll && !isTyping && outOfView) {
        editor.scrollTop = Math.max(0, top - editor.clientHeight / 3);
        syncHighlightScroll();
    }

    band.style.top = (top - editor.scrollTop) + 'px';
    band.style.height = height + 'px';
    band.hidden = false;
}

// ============================================
// Character Management
// ============================================

let characters = [];
let isEditingMarkdown = false; // Flag to prevent overwriting user edits
let lastMarkdownEditTime = 0; // Timestamp of last markdown edit


// Load characters from API
async function loadCharacters(updateMarkdown = true) {
    try {
        const response = await apiRequest(`/api/storyboards/${storyboardId}/characters`);
        characters = (response.characters || []).filter(c => !pendingCharacterDeletes.has(c.id));
        renderCharacters();

        // Update Resources section in markdown
        if (updateMarkdown) {
            updateResourcesInMarkdown();
        }
    } catch (error) {
        console.error('Failed to load characters:', error);
        showFlashMessage("Couldn't load the characters. Check your connection and try again.", 'danger');
    }
}

// Render characters list
function renderCharacters() {
    const listEl = document.getElementById('characters-list');
    const emptyEl = document.getElementById('characters-empty');

    if (characters.length === 0) {
        listEl.innerHTML = '';
        emptyEl.hidden = false;
        return;
    }

    emptyEl.hidden = true;
    listEl.innerHTML = characters.map(char => createCharacterItemHTML(char)).join('');
}

// Create character item HTML
function createCharacterItemHTML(character) {
    const initials = character.name.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2);
    const description = character.description ? escapeHtml(character.description) : '<em class="text-muted">No description</em>';

    return `
        <div class="character-item" onclick="editCharacterModal(${character.id})">
            <div class="character-avatar">${initials}</div>
            <div class="character-info">
                <div class="character-name">${escapeHtml(character.name)}</div>
                <div class="character-description">${description}</div>
            </div>
        </div>
    `;
}

// Show add character form
function showAddCharacterForm() {
    const form = document.getElementById('add-character-form');
    form.hidden = false;
    document.getElementById('new-character-name').focus();
}

// Hide add character form
function hideAddCharacterForm() {
    const form = document.getElementById('add-character-form');
    form.hidden = true;
    document.getElementById('new-character-name').value = '';
    document.getElementById('new-character-description').value = '';
}

// Create new character
async function createCharacter(event) {
    event.preventDefault();

    const name = document.getElementById('new-character-name').value.trim();
    const description = document.getElementById('new-character-description').value.trim();

    if (!name) {
        showFlashMessage('Give the character a name first.', 'warning');
        return;
    }

    try {
        await apiRequest(`/api/storyboards/${storyboardId}/characters`, {
            method: 'POST',
            body: JSON.stringify({
                name: name,
                description: description || null
            })
        });

        hideAddCharacterForm();
        await loadCharacters();
    } catch (error) {
        console.error('Failed to create character:', error);
        showFlashMessage("Couldn't add the character. Check your connection and try again.", 'danger');
    }
}

// Open edit character modal
function editCharacterModal(characterId) {
    if (isViewOnlyProject(storyboard)) return;
    const character = characters.find(c => c.id === characterId);
    if (!character) return;

    document.getElementById('edit-character-id').value = character.id;
    document.getElementById('edit-character-name').value = character.name;
    document.getElementById('edit-character-description').value = character.description || '';
    document.getElementById('edit-character-notes').value = character.character_notes || '';

    const modal = new bootstrap.Modal(document.getElementById('characterEditorModal'));
    modal.show();
}

// Update character
async function updateCharacter(event) {
    event.preventDefault();

    const characterId = document.getElementById('edit-character-id').value;
    const name = document.getElementById('edit-character-name').value.trim();
    const description = document.getElementById('edit-character-description').value.trim();
    const notes = document.getElementById('edit-character-notes').value.trim();

    if (!name) {
        showFlashMessage('Give the character a name first.', 'warning');
        return;
    }

    try {
        await apiRequest(`/api/storyboards/${storyboardId}/characters/${characterId}`, {
            method: 'PUT',
            body: JSON.stringify({
                name: name,
                description: description || null,
                character_notes: notes || null
            })
        });


        const modal = bootstrap.Modal.getInstance(document.getElementById('characterEditorModal'));
        modal.hide();

        await loadCharacters();
    } catch (error) {
        console.error('Failed to update character:', error);
        showFlashMessage("Couldn't save the character. Check your connection and try again.", 'danger');
    }
}

// Characters being deleted behind an Undo toast
const pendingCharacterDeletes = new Set();

// How many shots a character speaks in (an @NAME line in the shot's text)
function characterShotCount(name) {
    const cue = new RegExp(`^@${name.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'im');
    return cards.filter(card => card.card_type === 'shot' && cue.test(card.markdown_content || '')).length;
}

async function deleteCharacterNow(characterId) {
    await apiRequest(`/api/storyboards/${storyboardId}/characters/${characterId}`, {
        method: 'DELETE',
        keepalive: true
    });
}

// Delete the character open in the editor. One who speaks in the script asks
// first; any other goes at once, with Undo.
async function deleteCharacter() {
    const characterId = Number(document.getElementById('edit-character-id').value);
    if (!characterId) return;
    const character = characters.find(c => c.id === characterId);
    const name = character ? character.name : 'this character';

    await closeModalFirst(document.getElementById('characterEditorModal'));

    const uses = character ? characterShotCount(character.name) : 0;
    if (uses > 0) {
        const confirmed = await askConfirm({
            title: `Delete ${name}?`,
            body: `${name} speaks in ${uses === 1 ? '1 shot' : `${uses} shots`}. Those lines stay in the script.`,
            confirmLabel: 'Delete character',
        });
        if (!confirmed) return;
        try {
            await deleteCharacterNow(characterId);
        } catch (error) {
            console.error('Failed to delete character:', error);
            showFlashMessage("Couldn't delete the character. Check your connection and try again.", 'danger');
        }
        await loadCharacters();
        return;
    }

    pendingCharacterDeletes.add(characterId);
    showUndoToast('Character deleted', {
        undo: async () => {
            pendingCharacterDeletes.delete(characterId);
            await loadCharacters();
        },
        commit: async () => {
            try {
                await deleteCharacterNow(characterId);
            } catch (error) {
                console.error('Failed to delete character:', error);
                showFlashMessage("Couldn't delete the character. Check your connection and try again.", 'danger');
            }
            pendingCharacterDeletes.delete(characterId);
            await loadCharacters();
        },
    });
    await loadCharacters();
}

// ============================================
// Location Management
// ============================================

let locations = [];

// Load locations from API
async function loadLocations() {
    try {
        const response = await apiRequest('/api/locations');
        locations = response.locations || [];
    } catch (error) {
        console.error('Failed to load locations:', error);
    }
}

// Parse Locations section from markdown
function parseLocationsFromMarkdown() {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return [];

    const markdown = editor.value;
    const parsedLocations = [];

    const lines = markdown.split('\n');
    let inLocationsSection = false;

    for (const line of lines) {
        const trimmed = line.trim();

        if (trimmed === '// Locations:') {
            inLocationsSection = true;
            continue;
        }

        if (inLocationsSection) {
            if (trimmed === '') continue;
            if (!trimmed.startsWith('//') || trimmed.startsWith('###')) break;

            // Parse location line: // NAME, address (optional)
            const match = trimmed.match(/^\/\/\s*([^,]+)(?:,\s*(.+))?$/);
            if (match) {
                parsedLocations.push({
                    name: match[1].trim().toUpperCase(),
                    address: match[2]?.trim() || null
                });
            }
        }
    }

    return parsedLocations;
}

// Sync Locations from markdown to API
async function syncLocationsFromMarkdown() {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return;

    const markdown = editor.value;
    const hasLocationsSection = markdown.includes('// Locations:');

    if (!hasLocationsSection && locations.length === 0) return;

    const parsedLocations = parseLocationsFromMarkdown();
    const parsedNames = new Set(parsedLocations.map(l => l.name.toUpperCase()));
    const existingNames = new Set(locations.map(l => l.name.toUpperCase()));

    let hasChanges = false;

    if (hasLocationsSection) {
        // Delete locations not in markdown
        const toDelete = locations.filter(l => !parsedNames.has(l.name.toUpperCase()));
        for (const loc of toDelete) {
            if (!locations.find(l => l.id === loc.id)) continue;
            try {
                await apiRequest(`/api/locations/${loc.id}`, { method: 'DELETE' });
                locations = locations.filter(l => l.id !== loc.id);
                hasChanges = true;
            } catch (error) {
                if (error.message?.includes('not found')) {
                    locations = locations.filter(l => l.id !== loc.id);
                    hasChanges = true;
                }
            }
        }

        // Add new locations
        const toAdd = parsedLocations.filter(l => !existingNames.has(l.name.toUpperCase()));
        for (const loc of toAdd) {
            try {
                const newLoc = await apiRequest('/api/locations', {
                    method: 'POST',
                    body: JSON.stringify({ name: loc.name, address: loc.address })
                });
                if (newLoc) locations.push(newLoc);
                hasChanges = true;
            } catch (error) {
                console.error(`Failed to create location ${loc.name}:`, error);
            }
        }

        // Update existing locations if address changed
        for (const parsed of parsedLocations) {
            const existing = locations.find(l => l.name.toUpperCase() === parsed.name.toUpperCase());
            if (!existing) continue;

            if ((existing.address || '') !== (parsed.address || '')) {
                try {
                    const updated = await apiRequest(`/api/locations/${existing.id}`, {
                        method: 'PUT',
                        body: JSON.stringify({ name: parsed.name, address: parsed.address })
                    });
                    if (updated) {
                        const idx = locations.findIndex(l => l.id === existing.id);
                        if (idx !== -1) locations[idx] = updated;
                    }
                    hasChanges = true;
                } catch (error) {
                    console.error(`Failed to update location ${parsed.name}:`, error);
                }
            }
        }
    }
}

// ============================================
// Resources Front Matter Management
// ============================================

// Parse Resources section from markdown
function parseResourcesFromMarkdown() {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return [];

    const markdown = editor.value;
    const resources = [];
    const seenNames = new Set();

    // Find Resources section - look for "// Resources:" line
    const lines = markdown.split('\n');
    let inResourcesSection = false;

    for (const line of lines) {
        const trimmed = line.trim();

        // Start of Resources section
        if (trimmed === '// Resources:') {
            inResourcesSection = true;
            continue;
        }

        // Inside Resources section
        if (inResourcesSection) {
            // Skip empty lines within Resources section
            if (trimmed === '') {
                continue;
            }

            // End of Resources section (non-comment line or scene heading)
            if (!trimmed.startsWith('//') || trimmed.startsWith('###')) {
                break;
            }

            // Parse character line: // @name, description, "notes"
            const match = trimmed.match(/^\/\/\s*@([a-zA-Z][a-zA-Z0-9_-]*)\s*(?:,\s*([^,"]*))?(?:,\s*"([^"]*)")?/);
            if (match) {
                const name = match[1].toUpperCase();
                // Only add if we haven't seen this name before (prevents duplicates)
                if (!seenNames.has(name)) {
                    seenNames.add(name);
                    resources.push({
                        name: name,
                        description: match[2]?.trim() || null,
                        notes: match[3] || null
                    });
                }
            }
        }
    }

    return resources;
}

// Sync Resources section changes to API (handles deletions and additions)
async function syncResourcesFromMarkdown() {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return;

    const markdown = editor.value;

    // Only sync if Resources section header exists - prevents accidental mass deletion
    const hasResourcesSection = markdown.includes('// Resources:');
    if (!hasResourcesSection && characters.length === 0) {
        return; // No Resources section and no characters - nothing to sync
    }

    const parsedResources = parseResourcesFromMarkdown();
    const parsedNames = new Set(parsedResources.map(r => r.name.toUpperCase()));
    const existingNames = new Set(characters.map(c => c.name.toUpperCase()));

    // Debug logging
    console.log('=== Character Sync Debug ===');
    console.log('Has Resources section:', hasResourcesSection);
    console.log('Parsed from markdown:', [...parsedNames]);
    console.log('Existing in memory:', [...existingNames]);

    let hasChanges = false;

    // Only delete characters if Resources section exists (prevents accidental mass deletion)
    if (hasResourcesSection) {
        const toDelete = characters.filter(c => !parsedNames.has(c.name.toUpperCase()));
        console.log('Characters to delete:', toDelete.map(c => c.name));

        // Delete removed characters
        for (const char of toDelete) {
            // Skip if already removed from local array (prevents duplicate deletes)
            if (!characters.find(c => c.id === char.id)) {
                console.log(`Character ${char.name} already removed, skipping`);
                continue;
            }

            try {
                await apiRequest(`/api/storyboards/${storyboardId}/characters/${char.id}`, {
                    method: 'DELETE'
                });
                // Remove from local array immediately
                characters = characters.filter(c => c.id !== char.id);
                hasChanges = true;
                console.log(`Deleted character: ${char.name}`);
            } catch (error) {
                // If 404, character was already deleted - remove from local array
                if (error.message?.includes('not found') || error.message?.includes('404')) {
                    characters = characters.filter(c => c.id !== char.id);
                    hasChanges = true;
                    console.log(`Character ${char.name} already deleted from server, removed locally`);
                } else {
                    console.error(`Failed to delete character ${char.name}:`, error);
                }
            }
        }

        // Recalculate existingNames after deletions
        const updatedExistingNames = new Set(characters.map(c => c.name.toUpperCase()));

        // Find characters to add (in markdown Resources but not in API)
        const toAdd = parsedResources.filter(r => !updatedExistingNames.has(r.name.toUpperCase()));

        // Create new characters
        for (const resource of toAdd) {
            try {
                const newChar = await apiRequest(`/api/storyboards/${storyboardId}/characters`, {
                    method: 'POST',
                    body: JSON.stringify({
                        name: resource.name,
                        description: resource.description,
                        character_notes: resource.notes
                    })
                });
                // Add to local array immediately
                if (newChar) {
                    characters.push(newChar);
                }
                hasChanges = true;
                console.log(`Created character: ${resource.name}`);
            } catch (error) {
                // If 409 conflict (duplicate), character already exists - skip silently
                if (error.message?.includes('already exists') || error.message?.includes('409')) {
                    console.log(`Character ${resource.name} already exists, skipping`);
                } else {
                    console.error(`Failed to create character ${resource.name}:`, error);
                }
            }
        }

        // Find characters to update (exist in both but details changed)
        for (const resource of parsedResources) {
            const existingChar = characters.find(c => c.name.toUpperCase() === resource.name.toUpperCase());
            if (!existingChar) continue;

            // Check if description or notes changed
            const descChanged = (existingChar.description || '') !== (resource.description || '');
            const notesChanged = (existingChar.character_notes || '') !== (resource.notes || '');

            if (descChanged || notesChanged) {
                try {
                    const updatedChar = await apiRequest(`/api/storyboards/${storyboardId}/characters/${existingChar.id}`, {
                        method: 'PUT',
                        body: JSON.stringify({
                            name: resource.name,
                            description: resource.description,
                            character_notes: resource.notes
                        })
                    });
                    // Update local array
                    if (updatedChar) {
                        const idx = characters.findIndex(c => c.id === existingChar.id);
                        if (idx !== -1) {
                            characters[idx] = updatedChar;
                        }
                    }
                    hasChanges = true;
                    console.log(`Updated character: ${resource.name}`);
                } catch (error) {
                    console.error(`Failed to update character ${resource.name}:`, error);
                }
            }
        }
    }

    // Update the character list UI immediately
    if (hasChanges) {
        renderCharacters();
    }
}

// Generate Resources section from characters
function generateResourcesSection() {
    if (characters.length === 0) {
        return '';
    }

    let resources = '// Resources:\n';
    const seenNames = new Set();

    for (const char of characters) {
        const upperName = char.name.toUpperCase();
        // Only include each character name once (prevents duplicates)
        if (seenNames.has(upperName)) {
            continue;
        }
        seenNames.add(upperName);

        const name = `@${upperName}`;
        const desc = char.description || '';
        const notes = char.character_notes ? `"${char.character_notes}"` : '';

        // Build the line: @name, description, "notes"
        let line = name;
        if (desc || notes) {
            line += ', ' + desc;
        }
        if (notes) {
            line += ', ' + notes;
        }
        resources += `// ${line}\n`;
    }

    return resources;
}

// Update the Resources section in markdown
function updateResourcesInMarkdown() {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return;

    // Don't overwrite if user is actively editing
    if (isEditingMarkdown) {
        console.log('Skipping Resources update - user is editing');
        return;
    }

    let markdown = editor.value;

    // Regex to find existing Resources section (from "// Resources:" to next non-comment line or end)
    const resourcesRegex = /\/\/ Resources:\n(\/\/ @[^\n]*\n)*/;

    const newResources = generateResourcesSection();

    if (resourcesRegex.test(markdown)) {
        // Replace existing Resources section
        markdown = markdown.replace(resourcesRegex, newResources);
    } else if (newResources) {
        // Insert at the beginning, after any title/description comments
        const titleMatch = markdown.match(/^(\/\/ Title:[^\n]*\n)?(\/\/ Description:[^\n]*\n)?/);
        if (titleMatch && titleMatch[0]) {
            // Insert after title/description
            const insertPos = titleMatch[0].length;
            markdown = markdown.slice(0, insertPos) + newResources + markdown.slice(insertPos);
        } else {
            // Insert at the very beginning
            markdown = newResources + '\n' + markdown;
        }
    }

    // Only update if different to avoid cursor jump
    if (editor.value !== markdown) {
        const cursorPos = editor.selectionStart;
        editor.value = markdown;
        // Try to restore cursor position
        editor.selectionStart = editor.selectionEnd = Math.min(cursorPos, markdown.length);
        noteScriptEdit(editor);
        saveScriptDraft(storyboardId, markdown);
        scheduleScriptSave();
    }
}

// ============================================
// Script PDF Pane Management
// ============================================

let scriptPdfBlob = null;
let scriptPdfUrl = null;
// Counts renders, so a slow one that is overtaken does not replace a newer PDF
let scriptRenderSeq = 0;

// Render script to PDF. The Render button calls this, and so does opening the
// PDF tab (quiet: an empty script then shows the empty state without a warning).
async function renderScript({ quiet = false } = {}) {
    const seq = ++scriptRenderSeq;
    const loadingEl = document.getElementById('script-loading');
    const emptyEl = document.getElementById('script-empty');
    const frameEl = document.getElementById('script-pdf-frame');
    const renderBtn = document.getElementById('render-script-btn');
    const downloadBtn = document.getElementById('download-script-btn');

    // Show loading state
    loadingEl.hidden = false;
    emptyEl.hidden = true;
    frameEl.hidden = true;
    renderBtn.disabled = true;

    try {
        // Get the markdown from the editor
        const editor = document.getElementById('markdown-editor');
        const markdown = editor ? editor.value : '';

        if (!markdown.trim()) {
            if (!quiet) showFlashMessage('The script is empty. Write something first, then open the PDF.', 'warning');
            loadingEl.hidden = true;
            emptyEl.hidden = false;
            renderBtn.disabled = false;
            return;
        }

        // Call the render API
        const token = getAuthToken();
        const response = await fetch('/api/script/render', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify({
                markdown: markdown,
                title: storyboard?.title || 'Script',
                font_size: 12,
                use_vector: true
            })
        });

        if (!response.ok) {
            throw new Error(`Render failed with status ${response.status}`);
        }

        // Get the PDF blob
        const blob = await response.blob();
        // The tab was opened again meanwhile: the newer render shows its own PDF
        if (seq !== scriptRenderSeq) return;
        scriptPdfBlob = blob;

        // Create object URL and display in iframe
        if (scriptPdfUrl) URL.revokeObjectURL(scriptPdfUrl);
        scriptPdfUrl = URL.createObjectURL(scriptPdfBlob);
        frameEl.src = scriptPdfUrl;

        // Show the PDF frame
        loadingEl.hidden = true;
        frameEl.hidden = false;
        downloadBtn.disabled = false;

    } catch (error) {
        if (seq !== scriptRenderSeq) return;
        console.error('Failed to render script:', error);
        showFlashMessage("Couldn't render the script. Check your connection and try again.", 'danger');
        loadingEl.hidden = true;
        emptyEl.hidden = false;
    } finally {
        if (seq === scriptRenderSeq) renderBtn.disabled = false;
    }
}

// Download the rendered script PDF
function downloadScript() {
    if (!scriptPdfBlob) {
        showFlashMessage('There is no PDF yet. Render the script first.', 'warning');
        return;
    }

    const url = URL.createObjectURL(scriptPdfBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${storyboard?.title || 'script'}.pdf`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

// Harvest characters from markdown @mentions
async function harvestCharacters() {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return;

    // First, reload characters from server and remove duplicates
    await loadCharacters(false);
    const duplicatesRemoved = await removeDuplicateCharacters();

    const markdown = editor.value;

    // Find all @mentions - match @word patterns
    const mentionRegex = /@([a-zA-Z][a-zA-Z0-9_-]*)/g;
    const mentions = new Set();
    let match;

    while ((match = mentionRegex.exec(markdown)) !== null) {
        // Normalize to uppercase
        const name = match[1].toUpperCase();
        mentions.add(name);
    }

    if (mentions.size === 0) {
        if (duplicatesRemoved > 0) {
            showFlashMessage(`Removed ${countOf(duplicatesRemoved, 'duplicate character')}. The script names no one new.`, 'success');
        } else {
            showFlashMessage('The script names no characters yet. Add a line such as @KEV.', 'info');
        }
        return;
    }

    // Get existing character names (uppercase for comparison)
    const existingNames = new Set(characters.map(c => c.name.toUpperCase()));

    // Find new characters that don't exist yet
    const newCharacters = [...mentions].filter(name => !existingNames.has(name.toUpperCase()));

    if (newCharacters.length === 0) {
        if (duplicatesRemoved > 0) {
            showFlashMessage(`Removed ${countOf(duplicatesRemoved, 'duplicate character')}. Everyone the script names is already in the list.`, 'success');
        } else {
            showFlashMessage('Everyone the script names is already in the list.', 'info');
        }
        return;
    }

    // Create new characters
    let created = 0;
    for (const name of newCharacters) {
        try {
            await apiRequest(`/api/storyboards/${storyboardId}/characters`, {
                method: 'POST',
                body: JSON.stringify({
                    name: name,
                    description: null
                })
            });
            created++;
        } catch (error) {
            // Skip 409 conflicts (duplicate)
            if (!error.message?.includes('already exists') && !error.message?.includes('409')) {
                console.error(`Failed to create character ${name}:`, error);
            }
        }
    }

    if (created > 0 || duplicatesRemoved > 0) {
        let message = [];
        if (created > 0) message.push(`Added ${countOf(created, 'character')} from the script.`);
        if (duplicatesRemoved > 0) message.push(`Removed ${countOf(duplicatesRemoved, 'duplicate')}.`);
        showFlashMessage(message.join(' '), 'success');
        await loadCharacters();
    } else {
        showFlashMessage("Couldn't add the characters. Check your connection and try again.", 'danger');
    }
}

// Remove duplicate characters from the database (keeps the first occurrence)
async function removeDuplicateCharacters() {
    const seenNames = new Set();
    const duplicatesToRemove = [];

    // Find duplicates (keep the first occurrence of each name)
    for (const char of characters) {
        const upperName = char.name.toUpperCase();
        if (seenNames.has(upperName)) {
            duplicatesToRemove.push(char);
        } else {
            seenNames.add(upperName);
        }
    }

    // Delete duplicates from server
    let removed = 0;
    for (const char of duplicatesToRemove) {
        try {
            await apiRequest(`/api/storyboards/${storyboardId}/characters/${char.id}`, {
                method: 'DELETE'
            });
            // Remove from local array
            characters = characters.filter(c => c.id !== char.id);
            removed++;
            console.log(`Removed duplicate character: ${char.name} (id: ${char.id})`);
        } catch (error) {
            console.error(`Failed to remove duplicate character ${char.name}:`, error);
        }
    }

    if (removed > 0) {
        renderCharacters();
    }

    return removed;
}

// ============================================
// Production Lists Functions
// ============================================

let currentListType = null;

const listTitles = {
    'shots': 'Shot List',
    'callsheet': 'Call Sheet',
    'props': 'Props List',
    'locations': 'Locations',
    'broll': 'B-roll list',
    'screen': 'Screen recordings list',
    'graphics': 'Graphics list',
    'links': 'Parts and links list',
};

// The creator lists (issue 327) come first in the YouTube writing style,
// the crew's lists in the Film style
function orderListChoices() {
    const select = document.getElementById('list-type-select');
    const creator = document.getElementById('creator-lists');
    const crew = document.getElementById('crew-lists');
    if (!select || !creator || !crew) return;
    const [first, second] = writingStyle() === 'youtube' ? [creator, crew] : [crew, creator];
    select.append(first, second);
}

// Ticks on a creator list are kept in this browser, per project and list
function listTicksKey(listType) {
    return `filmcolab.listTicks.${storyboardId}.${listType}`;
}

function readListTicks(listType) {
    try {
        return JSON.parse(localStorage.getItem(listTicksKey(listType)) || '{}') || {};
    } catch {
        return {};
    }
}

function wireListTicks(listType, root) {
    const ticks = readListTicks(listType);
    root.querySelectorAll('.creator-list-tick').forEach(box => {
        box.checked = Boolean(ticks[box.dataset.tickKey]);
        box.closest('.creator-list-item')?.classList.toggle('is-done', box.checked);
        box.addEventListener('change', () => {
            const now = readListTicks(listType);
            if (box.checked) now[box.dataset.tickKey] = true;
            else delete now[box.dataset.tickKey];
            localStorage.setItem(listTicksKey(listType), JSON.stringify(now));
            box.closest('.creator-list-item')?.classList.toggle('is-done', box.checked);
        });
    });
}

// The parts and links as plain text, ready for a YouTube description
async function copyPartsAndLinks() {
    try {
        const response = await fetch(`/api/lists/storyboards/${storyboardId}/links?format=text`, {
            headers: { 'Authorization': `Bearer ${getAuthToken()}` }
        });
        if (!response.ok) throw new Error('The server did not send the list');
        await navigator.clipboard.writeText(await response.text());
        showFlashMessage('Parts and links copied. Paste them into the video description.', 'success');
    } catch (error) {
        console.error('Failed to copy parts and links:', error);
        showFlashMessage("Couldn't copy the parts and links. Check your connection and try again.", 'danger');
    }
}

// A list that is showing follows the script: reload it shortly after the script is saved
let listRefreshTimer = null;
function refreshOpenList() {
    if (!currentListType || document.getElementById('lists-pane')?.hidden) return;
    clearTimeout(listRefreshTimer);
    listRefreshTimer = setTimeout(() => loadSelectedList({ quiet: true }), 800);
}


async function loadSelectedList({ quiet = false } = {}) {
    const select = document.getElementById('list-type-select');
    const listType = select.value;

    if (!listType) {
        document.getElementById('lists-content').innerHTML = `
            <div id="lists-empty" class="text-center my-4 px-3">
                <i class="bi bi-list-ul empty-icon" aria-hidden="true"></i>
                <p class="text-muted mt-2 mb-0 small">Choose a list above</p>
            </div>
        `;
        document.getElementById('download-list-btn').disabled = true;
        currentListType = null;
        return;
    }

    currentListType = listType;
    const loadingEl = document.getElementById('lists-loading');
    const contentEl = document.getElementById('lists-content');
    const downloadBtn = document.getElementById('download-list-btn');

    if (!quiet) {
        loadingEl.hidden = false;
        contentEl.innerHTML = '';
        downloadBtn.disabled = true;
    }

    try {
        const token = getAuthToken();
        const response = await fetch(`/api/lists/storyboards/${storyboardId}/${listType}?format=html`, {
            headers: {
                'Authorization': `Bearer ${token}`
            }
        });

        if (!response.ok) {
            const error = await response.json();
            throw new Error(error.detail || "Couldn't load the list. Check your connection and try again.");
        }

        loadingEl.hidden = true;
        const htmlContent = await response.text();
        if (currentListType !== listType) return;
        contentEl.innerHTML = htmlContent;
        wireListTicks(listType, contentEl);
        downloadBtn.disabled = false;

    } catch (error) {
        console.error('Failed to load list:', error);
        loadingEl.hidden = true;
        contentEl.innerHTML = `
            <div class="alert alert-danger m-2">
                <i class="bi bi-exclamation-triangle" aria-hidden="true"></i> ${escapeHtml(error.message)}
            </div>
        `;
    }
}

async function downloadCurrentList() {
    if (!currentListType) {
        showFlashMessage('Choose a list first.', 'warning');
        return;
    }

    try {
        const token = getAuthToken();
        const response = await fetch(`/api/lists/storyboards/${storyboardId}/${currentListType}?format=csv`, {
            headers: {
                'Authorization': `Bearer ${token}`
            }
        });

        if (!response.ok) {
            throw new Error('The server did not send the file');
        }

        // Get the filename from Content-Disposition header
        const contentDisposition = response.headers.get('Content-Disposition');
        let filename = `${currentListType}.csv`;
        if (contentDisposition) {
            const match = contentDisposition.match(/filename="([^"]+)"/);
            if (match) {
                filename = match[1];
            }
        }

        // Download the file
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        showFlashMessage(`${listTitles[currentListType]} downloaded as a CSV file.`, 'success');
    } catch (error) {
        console.error('Failed to download CSV:', error);
        showFlashMessage(`Couldn't download the list: ${error.message}. Try again.`, 'danger');
    }
}

// ============================================
// Notes Pane
// ============================================



function loadNotes() {
    const textarea = document.getElementById('notes-textarea');
    if (!textarea) return;
    textarea.value = (storyboard && storyboard.notes) || '';
}

let notesSaveTimer;
function initializeNotesSave() {
    const textarea = document.getElementById('notes-textarea');
    if (!textarea) return;

    textarea.addEventListener('input', () => {
        if (isViewOnlyProject(storyboard)) return;
        // Update local state immediately
        if (storyboard) {
            storyboard.notes = textarea.value;
        }
        // Debounce the server save
        clearTimeout(notesSaveTimer);
        notesSaveTimer = setTimeout(async () => {
            try {
                await apiRequest(`/api/storyboards/${storyboardId}`, {
                    method: 'PUT',
                    body: JSON.stringify({ notes: textarea.value })
                });
            } catch (error) {
                console.error('Failed to save notes:', error);
                showFlashMessage(`Notes not saved: ${error.message}`, 'danger');
            }
        }, 1000);
    });
}


// ============================================
// Comments, pinned to the script (see comment_pins.js)
// ============================================

let comments = [];                  // threads, each with its replies
let commentPlacements = new Map();  // thread id -> { range, status, at } in the editor's text
let commentDocText = null;          // the editor text the placements are measured against
let commentPins = [];               // what a new comment would be pinned to, best first
let commentPinKind = null;          // the kind of pin picked; kept as the cursor moves
let activeCommentId = null;
let showResolvedComments = false;
const movedCommentIds = new Set();
let commentAnchorTimer;

const COMMENT_QUOTE_MAX = 2000;
const COMMENT_ANCHOR_SAVE_DELAY = 2000;
const COMMENT_STATUS_NOTES = {
    ok: 'Show in the script',
    edited: 'This text has been edited since the comment',
    removed: 'This text was deleted from the script',
};

// Load comments from API
async function loadComments() {
    try {
        const response = await apiRequest(`/api/storyboards/${storyboardId}/comments`);
        comments = withoutPendingCommentDeletes((response && response.comments) || []);
    } catch (error) {
        console.error('Failed to load comments:', error);
        showFlashMessage("Couldn't load the comments. Check your connection and try again.", 'danger');
    }
    placeComments();
    renderComments();
    updateHighlight();
}

// Find each thread's passage in the editor. Pins already followed through this
// page's edits are more current than the saved offsets, so they're kept.
function placeComments() {
    const editor = document.getElementById('markdown-editor');
    const doc = editor ? editor.value : '';
    const known = commentDocText === doc ? commentPlacements : new Map();
    commentPlacements = new Map(comments.map(t => [t.id, known.get(t.id) || placeComment(doc, t)]));
    commentDocText = doc;
}

// Where a placement's passage is, in the form the server saves it
function placementOffsets(placed) {
    if (placed.range) return { anchor_from: placed.range.from, anchor_to: placed.range.to };
    return { anchor_from: placed.at || 0, anchor_to: placed.at || 0 };
}

// Move the pins with an edit to the script (typing, paste, or regenerating from the cards)
function trackCommentAnchors(text) {
    if (commentDocText === null || commentDocText === text) return;
    const changes = diffText(commentDocText, text);
    // Only the person typing saves moved pins, so a script that is briefly
    // empty while it reloads doesn't wipe them out
    const byUser = document.activeElement === document.getElementById('markdown-editor');
    let statusChanged = false;

    for (const thread of comments) {
        const placed = commentPlacements.get(thread.id);
        if (!placed || !thread.quote) continue;
        let next;
        if (placed.range) {
            const range = mapCommentRange(placed.range, changes);
            next = range.to > range.from
                ? { range, status: commentStatus(text, range, thread.quote) }
                : { range: null, status: 'removed', at: range.from };
        } else if (placed.status === 'removed') {
            // An undo can bring the passage back where it was
            const at = mapCommentRange({ from: placed.at || 0, to: placed.at || 0 }, changes).from;
            next = text.slice(at, at + thread.quote.length) === thread.quote
                ? { range: { from: at, to: at + thread.quote.length }, status: 'ok' }
                : { ...placed, at };
        } else {
            continue;
        }
        if (next.status !== placed.status) statusChanged = true;
        commentPlacements.set(thread.id, next);
        const offsets = placementOffsets(next);
        if (byUser && (offsets.anchor_from !== thread.anchor_from || offsets.anchor_to !== thread.anchor_to)) {
            movedCommentIds.add(thread.id);
        }
    }
    commentDocText = text;
    if (movedCommentIds.size) scheduleCommentAnchorSave();
    if (statusChanged) renderComments();
}

function scheduleCommentAnchorSave() {
    clearTimeout(commentAnchorTimer);
    commentAnchorTimer = setTimeout(saveCommentAnchors, COMMENT_ANCHOR_SAVE_DELAY);
}

// Save where moved pins are now, so they're on the right text next time
async function saveCommentAnchors() {
    const anchors = [...movedCommentIds]
        .filter(id => commentPlacements.has(id))
        .map(id => ({ id, ...placementOffsets(commentPlacements.get(id)) }));
    movedCommentIds.clear();
    if (anchors.length === 0) return;
    try {
        await apiRequest(`/api/storyboards/${storyboardId}/comments/anchors`, {
            method: 'PUT',
            body: JSON.stringify({ anchors })
        });
        for (const anchor of anchors) {
            const thread = comments.find(t => t.id === anchor.id);
            if (thread) Object.assign(thread, { anchor_from: anchor.anchor_from, anchor_to: anchor.anchor_to });
        }
    } catch (error) {
        console.error('Failed to save comment pins:', error);
    }
}

// Highlights for the editor backdrop: open threads whose passage is still there
function scriptCommentMarks() {
    return comments.flatMap(thread => {
        const placed = commentPlacements.get(thread.id);
        if (thread.resolved || !placed || !placed.range) return [];
        return [{ id: thread.id, from: placed.range.from, to: placed.range.to, active: thread.id === activeCommentId }];
    });
}

// Follow the cursor in the script: what a new comment would pin to, and which thread it's in
function initializeCommentPins() {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return;
    for (const type of ['select', 'keyup', 'mouseup', 'input', 'focus']) {
        editor.addEventListener(type, updateCommentPins);
    }
    editor.addEventListener('click', handleCommentMarkClick);
    renderCommentPin();
}

function updateCommentPins() {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return;
    const pins = commentPinsAt(editor.value, editor.selectionStart, editor.selectionEnd);
    const same = pins.length === commentPins.length && pins.every((p, i) =>
        p.kind === commentPins[i].kind && p.from === commentPins[i].from && p.to === commentPins[i].to);
    if (!same) {
        commentPins = pins;
        renderCommentPin();
    }
    if (document.activeElement === editor) {
        setActiveComment(commentMarkAt(scriptCommentMarks(), editor.selectionStart));
    }
}

// Clicking highlighted text shows its thread
function handleCommentMarkClick() {
    const editor = document.getElementById('markdown-editor');
    if (!editor || editor.selectionStart !== editor.selectionEnd) return;
    const id = commentMarkAt(scriptCommentMarks(), editor.selectionStart);
    if (id === null) return;
    if (!(sidebarState.open && sidebarState.tab === 'comments')) openSidebarTab('comments');
    activeCommentId = null;
    setActiveComment(id);
}

function currentCommentPin() {
    return commentPins.find(p => p.kind === commentPinKind) || commentPins[0] || null;
}

function pickCommentPin(kind) {
    commentPinKind = kind;
    renderCommentPin();
}

// The "Pinned to" preview above the new comment box
function renderCommentPin() {
    const el = document.getElementById('comment-pin');
    const input = document.getElementById('new-comment-content');
    if (!el || !input) return;
    const pin = currentCommentPin();
    if (!pin) {
        el.innerHTML = '<p class="comment-pin-hint small text-muted mb-2">Put the cursor on a word or line in the script, or select some text, to pin your comment to it. Otherwise it\'s on the whole project.</p>';
        input.placeholder = 'Write a comment';
        return;
    }
    const label = COMMENT_PIN_LABELS[pin.kind].toLowerCase();
    const kinds = commentPins.length > 1
        ? `<div class="btn-group btn-group-sm" role="group" aria-label="Pin the comment to">${commentPins.map(p => `
            <button type="button" class="btn btn-light${p === pin ? ' active' : ''}" aria-pressed="${p === pin}" data-pin-kind="${p.kind}" onclick="pickCommentPin('${p.kind}')">${COMMENT_PIN_LABELS[p.kind]}</button>`).join('')}
           </div>`
        : `<span class="small text-muted">${label}</span>`;
    el.innerHTML = `
        <div class="comment-pin-head">
            <span class="small text-muted">Pinned to</span>
            ${kinds}
        </div>
        <blockquote class="comment-pin-quote">${escapeHtml(pin.text.trim())}</blockquote>
    `;
    input.placeholder = `Comment on this ${label}`;
}

// Highlight a thread in the script and in the list
function setActiveComment(id) {
    if (id === activeCommentId) return;
    activeCommentId = id;
    document.querySelectorAll('.comment-thread').forEach(el => {
        el.classList.toggle('active', Number(el.dataset.commentId) === id);
    });
    updateHighlight();
    if (id !== null) {
        document.querySelector(`.comment-thread[data-comment-id="${id}"]`)
            ?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    }
}

// Select a thread's passage in the script
function focusCommentThread(id) {
    setActiveComment(id);
    const placed = commentPlacements.get(id);
    const editor = document.getElementById('markdown-editor');
    if (!editor || !placed || !placed.range) return;
    editor.setSelectionRange(placed.range.from, placed.range.to);
    editor.focus();
    const top = measureEditorLineTop(editor, placed.range.from);
    if (top < editor.scrollTop || top > editor.scrollTop + editor.clientHeight) {
        editor.scrollTop = Math.max(0, top - editor.clientHeight / 3);
        syncHighlightScroll();
    }
}

function toggleResolvedComments(show) {
    showResolvedComments = show;
    renderComments();
}

// Render the threads in the order their passages appear in the script
function renderComments() {
    const listEl = document.getElementById('comments-list');
    const emptyEl = document.getElementById('comments-empty');
    if (!listEl || !emptyEl) return;

    const resolvedCount = comments.filter(t => t.resolved).length;
    const toggle = document.getElementById('comments-show-resolved');
    if (toggle) {
        toggle.hidden = resolvedCount === 0;
        document.getElementById('comments-show-resolved-label').textContent = `Show resolved (${resolvedCount})`;
    }

    const visible = commentsInDocumentOrder(
        comments.filter(t => showResolvedComments || !t.resolved), commentPlacements);
    emptyEl.hidden = visible.length > 0;
    listEl.hidden = visible.length === 0;
    listEl.innerHTML = visible.map(createCommentThreadHTML).join('');
}

function createCommentThreadHTML(thread) {
    const placed = commentPlacements.get(thread.id) || { range: null, status: 'ok' };
    const classes = ['comment-thread', thread.resolved && 'resolved', thread.id === activeCommentId && 'active']
        .filter(Boolean).join(' ');
    const pin = thread.quote
        ? `<button type="button" class="comment-quote ${placed.status}" onclick="focusCommentThread(${thread.id})" title="${COMMENT_STATUS_NOTES[placed.status]}">
               ${escapeHtml(thread.quote)}${placed.status !== 'ok' ? ` <span class="badge text-bg-warning">${placed.status}</span>` : ''}
           </button>`
        : timedCommentScopeHTML(thread);
    const replies = (thread.replies || []).map(createCommentItemHTML).join('');
    const resolvedNote = thread.resolved
        ? `<p class="small text-muted mb-1">Resolved${thread.resolved_by ? ` by ${escapeHtml(thread.resolved_by)}` : ''}</p>`
        : '';
    const replyForm = thread.resolved ? '' : `
        <form class="comment-reply-form" onsubmit="return replyToComment(event, ${thread.id})">
            <input class="form-control form-control-sm" name="reply" placeholder="Reply" aria-label="Reply" autocomplete="off">
        </form>`;

    return `
        <div class="${classes}" data-comment-id="${thread.id}">
            ${pin}
            ${createCommentItemHTML(thread)}
            ${replies ? `<div class="comment-replies">${replies}</div>` : ''}
            ${resolvedNote}
            <div class="comment-thread-actions">
                ${replyForm}
                <button type="button" class="btn btn-link p-0" onclick="${thread.resolved ? 'reopenComment' : 'resolveComment'}(${thread.id})">
                    ${thread.resolved ? 'Reopen' : '<i class="bi bi-check2"></i> Resolve'}
                </button>
            </div>
        </div>
    `;
}

// Made in the edit companion at the playhead (issue #211): its time and shot
function timedCommentScopeHTML(thread) {
    if (thread.sequence_seconds === null || thread.sequence_seconds === undefined) {
        return '<div class="comment-scope small text-muted"><i class="bi bi-film"></i> Whole project</div>';
    }
    const card = thread.card_id ? cards.find(c => c.id === thread.card_id) : null;
    const shot = card ? ` · ${escapeHtml(card.title)}` : '';
    return `<div class="comment-scope small text-muted"><i class="bi bi-stopwatch"></i> At ${formatTimecode(Math.floor(thread.sequence_seconds))}${shot}</div>`;
}

// One comment or reply
function createCommentItemHTML(comment) {
    const relativeTime = formatRelativeTime(comment.created_at);
    const isEdited = comment.updated_at !== comment.created_at;
    const editedIndicator = isEdited ? ' <span class="text-muted">(edited)</span>' : '';

    return `
        <div class="comment-item" data-comment-item-id="${comment.id}">
            <div class="comment-header">
                <span class="comment-author">${escapeHtml(comment.username)}</span>
                <span class="comment-time">${relativeTime}${editedIndicator}</span>
            </div>
            <div class="comment-content">${escapeHtml(comment.content)}</div>
            <div class="comment-actions">
                <button class="btn btn-link text-muted p-0 me-2" onclick="editComment(${comment.id})" title="Edit" aria-label="Edit">
                    <i class="bi bi-pencil"></i>
                </button>
                <button class="btn btn-link text-muted p-0" onclick="deleteComment(${comment.id})" title="Delete" aria-label="Delete">
                    <i class="bi bi-trash"></i>
                </button>
            </div>
        </div>
    `;
}

// The new comment's body: its text, and its pin if there is one
function newCommentBody(content) {
    const pin = currentCommentPin();
    if (!pin) return { content };
    const to = Math.min(pin.to, pin.from + COMMENT_QUOTE_MAX);
    const editor = document.getElementById('markdown-editor');
    const quote = editor ? editor.value.slice(pin.from, to) : pin.text.slice(0, to - pin.from);
    return { content, anchor_from: pin.from, anchor_to: to, quote };
}

// Start a thread with the new comment box
async function createComment(content) {
    const newComment = await apiRequest(`/api/storyboards/${storyboardId}/comments`, {
        method: 'POST',
        body: JSON.stringify(newCommentBody(content))
    });
    if (!newComment || !newComment.id) throw new Error('no response from server');

    const editor = document.getElementById('markdown-editor');
    comments.push({ replies: [], ...newComment });
    commentPlacements.set(newComment.id, placeComment(editor ? editor.value : '', newComment));
    activeCommentId = null;
    renderComments();
    setActiveComment(newComment.id);
}

// Initialize comments form with explicit event listener
function initializeCommentsForm() {
    const form = document.getElementById('comment-form');
    const textarea = document.getElementById('new-comment-content');

    if (form && textarea) {
        // Auto-resize textarea as user types
        textarea.addEventListener('input', function() {
            this.style.height = 'auto';
            this.style.height = Math.min(this.scrollHeight, 100) + 'px';
        });

        // Submit on Enter (Shift+Enter for new line)
        textarea.addEventListener('keydown', function(e) {
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                form.dispatchEvent(new Event('submit', { cancelable: true }));
            }
        });

        form.addEventListener('submit', async function(event) {
            event.preventDefault();
            event.stopPropagation();

            const content = textarea.value.trim();
            if (!content) {
                return false;
            }

            try {
                await createComment(content);
                // Clear input and reset height
                textarea.value = '';
                textarea.style.height = 'auto';
            } catch (error) {
                console.error('Failed to create comment:', error);
                showFlashMessage(error.message || "Couldn't post the comment. Check your connection and try again.", 'danger');
            }
            return false;
        });
    }
}

// A thread, or a reply with the thread it's in
function findComment(commentId) {
    for (const thread of comments) {
        if (thread.id === commentId) return { comment: thread, thread: null };
        const reply = (thread.replies || []).find(r => r.id === commentId);
        if (reply) return { comment: reply, thread };
    }
    return null;
}

// Reply to a thread
async function replyToComment(event, threadId) {
    event.preventDefault();
    const input = event.target.elements.reply;
    const content = input.value.trim();
    if (!content) return false;
    try {
        const reply = await apiRequest(`/api/storyboards/${storyboardId}/comments`, {
            method: 'POST',
            body: JSON.stringify({ content, parent_id: threadId })
        });
        const thread = comments.find(t => t.id === threadId);
        if (reply && thread) {
            thread.replies = [...(thread.replies || []), reply];
            renderComments();
        }
    } catch (error) {
        console.error('Failed to reply:', error);
        showFlashMessage(error.message || "Couldn't post the reply. Check your connection and try again.", 'danger');
    }
    return false;
}

// Resolve or reopen a thread; resolved threads lose their highlight
async function setCommentResolved(threadId, resolved) {
    try {
        const updated = await apiRequest(`/api/storyboards/${storyboardId}/comments/${threadId}/${resolved ? 'resolve' : 'reopen'}`, {
            method: 'POST'
        });
        const idx = comments.findIndex(t => t.id === threadId);
        if (updated && idx !== -1) comments[idx] = updated;
        renderComments();
        updateHighlight();
    } catch (error) {
        console.error('Failed to update comment:', error);
        showFlashMessage(error.message || "Couldn't save the comment. Check your connection and try again.", 'danger');
    }
}

function resolveComment(threadId) {
    return setCommentResolved(threadId, true);
}

function reopenComment(threadId) {
    return setCommentResolved(threadId, false);
}

// Edit comment (inline editing)
async function editComment(commentId) {
    const found = findComment(commentId);
    if (!found) return;
    const { comment } = found;

    const newContent = await askText({
        title: 'Edit comment',
        label: 'Comment',
        value: comment.content,
        multiline: true,
    });
    if (newContent === null || newContent === comment.content) return;

    try {
        const updated = await apiRequest(`/api/storyboards/${storyboardId}/comments/${commentId}`, {
            method: 'PUT',
            body: JSON.stringify({ content: newContent })
        });
        if (updated) {
            comment.content = updated.content;
            comment.updated_at = updated.updated_at;
            renderComments();
        }
    } catch (error) {
        console.error('Failed to update comment:', error);
        showFlashMessage(error.message || "Couldn't save the comment. Check your connection and try again.", 'danger');
    }
}

// Comments being deleted behind an Undo toast
const pendingCommentDeletes = new Set();

function withoutPendingCommentDeletes(threads) {
    if (!pendingCommentDeletes.size) return threads;
    return threads
        .filter(thread => !pendingCommentDeletes.has(thread.id))
        .map(thread => ({ ...thread, replies: (thread.replies || []).filter(r => !pendingCommentDeletes.has(r.id)) }));
}

// Delete a comment: it goes at once, with Undo. Deleting a thread's first
// comment deletes the thread.
function deleteComment(commentId) {
    const found = findComment(commentId);
    if (!found) return;
    const withReplies = !found.thread && (found.comment.replies || []).length > 0;

    pendingCommentDeletes.add(commentId);
    comments = withoutPendingCommentDeletes(comments);
    commentPlacements.delete(commentId);
    renderComments();
    updateHighlight();

    showUndoToast(withReplies ? 'Comment and its replies deleted' : 'Comment deleted', {
        undo: async () => {
            pendingCommentDeletes.delete(commentId);
            await loadComments();
        },
        commit: async () => {
            try {
                await apiRequest(`/api/storyboards/${storyboardId}/comments/${commentId}`, {
                    method: 'DELETE',
                    keepalive: true
                });
                pendingCommentDeletes.delete(commentId);
            } catch (error) {
                console.error('Failed to delete comment:', error);
                showFlashMessage(error.message || "Couldn't delete the comment. Check your connection and try again.", 'danger');
                pendingCommentDeletes.delete(commentId);
                await loadComments();
            }
        },
    });
}
