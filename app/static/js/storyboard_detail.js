// Built from js/storyboard/ by scripts/build_storyboard_js.py; edit those (#68)
// The project page: sign-in check and first load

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
    // The teleprompter, in the tools menu
    const teleprompterLink = document.getElementById('teleprompter-link');
    if (teleprompterLink) teleprompterLink.href = `/storyboards/${storyboardId}/teleprompter`;
    // The brief, research and the rest of the video's notes (issue #454)
    const documentsLink = document.getElementById('documents-link');
    if (documentsLink) documentsLink.href = `/storyboards/${storyboardId}/documents`;
    const slidesLink = document.getElementById('slides-link');
    if (slidesLink) slidesLink.href = `/storyboards/${storyboardId}/slides`;
    // On this page the brand leads back to the list of projects
    document.querySelector('.navbar-brand')?.setAttribute('href', '/storyboards');
    // The new script editor, where it is switched on, takes the textarea's
    // place before anything listens to it (script_editor_cm.js)
    await startNewScriptEditor();
    if (typeof initScriptSpelling === 'function') initScriptSpelling();
    restoreProjectView();
    initStoryboardSheet();
    initTimeRail();
    initInsertDots();
    initScriptOutline();
    initShotTypeMenu();

    await loadStoryboard();
    await loadCharacters(false);
    await loadLocations(); // Load locations (for Locations section)
    await loadCards(true); // Then load cards and update markdown
    await initializeMarkdownEditor();
    // A PDF tab restored on page load opened before the script arrived
    if (sidebarState.open && sidebarState.tab === 'script') renderScript({ quiet: true });
    initializeWebSocket();
    initializeRemoteCarets();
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
        showProjectView('script', { focus: true });
    } else if (hash === '#storyboard') {
        showProjectView('storyboard', { focus: true });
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

// The page's buttons name their handler in data-page-action (and an argument in
// data-page-arg) instead of inline onclick, so markup and script stay apart (#68)
document.addEventListener('click', (event) => {
    const control = event.target.closest('[data-page-action]');
    const action = control && window[control.dataset.pageAction];
    if (typeof action !== 'function') return;
    if (control.matches('a[href="#"]')) event.preventDefault();
    action(...(control.dataset.pageArg === undefined ? [] : [control.dataset.pageArg]));
});

function openScriptView() {
    showProjectView('script', { focus: true });
}

function addSceneFromSheet() {
    raiseSheetIfFolded();
    addSceneFromButton();
}

// ============================================
// Script view and Storyboard view (issue 370)
// ============================================
// The Script and Storyboard stages in the top bar switch what the page shows:
// the script with the sheet under it, or the shots at full height with the
// script folded to its status line. Remembered for each project on this device.

const PROJECT_VIEWS = ['script', 'storyboard'];
let projectView = 'script';

function projectViewKey() {
    return `filmcolab.view.${storyboardId}`;
}

function showProjectView(view, { focus = false, remember = true } = {}) {
    if (!PROJECT_VIEWS.includes(view)) return;
    projectView = view;
    const workspace = document.getElementById('workspace');
    if (workspace) workspace.dataset.projectView = view;
    if (typeof setStageBarView === 'function') setStageBarView(view);
    if (typeof sendPresenceHello === 'function') sendPresenceHello();
    if (remember) {
        try {
            localStorage.setItem(projectViewKey(), view);
        } catch (error) {
            // Private windows can refuse storage; the view still changes
        }
    }
    if (view === 'script') {
        // The current-line band is measured from an editor that is on show
        if (typeof updateEditorCueLine === 'function') updateEditorCueLine();
        if (focus) document.getElementById('markdown-editor')?.focus();
    } else if (focus) {
        // The shots, unless a panel has their place in the sheet
        document.querySelector('.cards-pane .shot-card, .cards-pane button:not([hidden])')?.focus?.();
    }
}

function restoreProjectView() {
    let saved = null;
    try {
        saved = localStorage.getItem(projectViewKey());
    } catch (error) {
        // Unreadable: the script view
    }
    showProjectView(PROJECT_VIEWS.includes(saved) ? saved : 'script', { remember: false });
}

// Profile changes made in the settings dialog over this page (reading speed,
// writing style) reach the open project when the dialog closes
window.addEventListener('filmcolab:settings-changed', () => {
    if (typeof storyboardId !== 'undefined' && storyboardId) loadStoryboard();
});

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
            picture_url: scene.picture_url,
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

        renderFilmstrip();
        updateEditorCueLine();
    } catch (error) {
        console.error('Failed to load cards:', error);
        showFlashMessage("Couldn't load the shots. Check your connection and try again.", 'danger');
        loadingEl.hidden = true;
    }
}

// A scene's colour is one of the eight scene tokens, by its position; they
// repeat after eight. The class sets --scene for the marker, the tint behind
// the scene's shots and its group in the filmstrip.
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
        // No "+" column (issue 375): a shot is added from the dot beside a card,
        // the section's "..." menu or, in an empty section, this one quiet line
        shotsWrapper.innerHTML = shots.map((shot, i) => createShotCardHTML(shot, i + 1)).join('')
            || `<button type="button" class="add-shot-line" onclick="addShotToScene(${scene.id})"><i class="bi bi-plus" aria-hidden="true"></i> Add a shot</button>`;
        sceneGroup.appendChild(shotsWrapper);

        container.appendChild(sceneGroup);
    });

    // Initialize Sortable for shots within each scene group
    initializeSwimlanesSortable();
    updateShotsWrap();
    updateStoryboardShotHighlight();
    resumeRename(rename);
}

// A section's head, above its shots: a square in its colour (a press shows
// the section in the script), its number and name (a press renames it), its
// time, and a "..." menu that shows on hover, on focus and on touch screens
function createSceneMarkerElement(scene, number) {
    const marker = document.createElement('div');
    marker.className = scene.pending ? 'scene-marker is-pending' : 'scene-marker';
    marker.dataset.sceneId = scene.id;
    const shots = scene.shots || [];
    const title = escapeHtml(calmCaps(scene.title));
    const item = (action, icon, label, extra = '') =>
        `<li><button type="button" class="dropdown-item${extra}" onclick="${action}"><i class="bi ${icon}" aria-hidden="true"></i> ${label}</button></li>`;

    marker.innerHTML = `
        <button type="button" class="scene-marker-line" onclick="showFilmstripScene(${scene.id})" title="Show this in the script" aria-label="Show ${title} in the script"></button>
        <span class="scene-marker-label" title="${title}" onclick="editSceneTitle(${scene.id})">
            ${number}. ${title}${filmedProgress(shots) ? ` · ${filmedProgress(shots)}` : ''}
        </span>
        <span class="scene-marker-time">${formatTimecode(getSceneDuration(scene))}</span>
        <div class="dropdown scene-marker-actions">
            <button type="button" class="btn btn-light scene-marker-menu-button" data-bs-toggle="dropdown" aria-expanded="false" title="More" aria-label="More for ${title}">
                <i class="bi bi-three-dots" aria-hidden="true"></i>
            </button>
            <ul class="dropdown-menu">
                ${item(`addShotToScene(${scene.id})`, 'bi-plus-lg', 'Add shot')}
                ${item(`editSceneTitle(${scene.id})`, 'bi-input-cursor-text', 'Rename')}
                ${item(`editCard(${scene.id})`, 'bi-pencil', 'Edit')}
                <li><hr class="dropdown-divider"></li>
                ${item(`deleteScene(${scene.id})`, 'bi-trash', 'Delete', ' text-danger')}
            </ul>
        </div>
    `;

    return marker;
}

// A shot named only by its "!" line, such as SHOT or TALKING HEAD, has no
// name of its own: it shows its kind ("Talking head", "Medium close-up"), or
// failing that its first few words. A title someone typed is left alone.
function shotDisplayTitle(shot) {
    const title = shot.title || '';
    if (title.trim() !== (shot.camera_direction || '').trim()) return title;
    const kind = shot.card_type === 'shot' ? shotKindLabel(shot.camera_direction) : null;
    return kind || firstWords(shot.markdown_content) || calmCaps(title);
}

// The "+" on each side of a shot card fades with the pointer: the nearer one is
// full strength and the other falls away to INSERT_DOT_FAINT at the far edge.
const INSERT_DOT_FAINT = 0.15;

function insertDotOpacities(pointerX, cardLeft, cardWidth) {
    const along = cardWidth > 0 ? Math.min(1, Math.max(0, (pointerX - cardLeft) / cardWidth)) : 0.5;
    // Full strength at its own edge, faintest at the far edge
    const fade = distance => Math.round((1 - (1 - INSERT_DOT_FAINT) * distance) * 100) / 100;
    return { left: fade(along), right: fade(1 - along) };
}

function updateInsertDots(event) {
    const card = event.target.closest && event.target.closest('.shot-card');
    if (!card) return;
    const box = card.getBoundingClientRect();
    const { left, right } = insertDotOpacities(event.clientX, box.left, box.width);
    card.style.setProperty('--insert-left', left);
    card.style.setProperty('--insert-right', right);
}

function initInsertDots() {
    const container = document.getElementById('scenes-container');
    if (container) container.addEventListener('mousemove', updateInsertDots);
    if (container) container.addEventListener('wheel', scrollShotsSideways, { passive: false });
    initShotsWrap(container);
}

// Under the script the shots are one line while the sheet is short. Pulled up
// far enough for two rows, they wrap to fill it (.shots-wrap), section after
// section. A row's height is taken on the line, because wrapped cards on a
// phone are taller and would flip it back.
let shotsLineRowHeight = 0;

function shotsWrapFits(room, rowHeight, rowGap) {
    return rowHeight > 0 && room >= rowHeight * 2 + rowGap;
}

function measureShotsLineRow(container) {
    const groups = container.querySelectorAll(':scope > .scene-group');
    let tallest = 0;
    groups.forEach(group => { tallest = Math.max(tallest, group.offsetHeight); });
    return tallest;
}

function updateShotsWrap() {
    const container = document.getElementById('scenes-container');
    const pane = container && container.closest('.cards-pane');
    if (!container || !pane) return;
    const wrapped = container.classList.contains('shots-wrap');
    if (!wrapped || !shotsLineRowHeight) {
        if (wrapped) container.classList.remove('shots-wrap');
        const height = measureShotsLineRow(container);
        if (height) shotsLineRowHeight = height;
    }
    const style = getComputedStyle(container);
    const top = container.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop;
    const room = pane.clientHeight - top - parseFloat(style.paddingTop || 0) - parseFloat(style.paddingBottom || 0);
    container.classList.toggle('shots-wrap', shotsWrapFits(room, shotsLineRowHeight, parseFloat(style.rowGap) || 0));
}

function initShotsWrap(container) {
    const pane = container && container.closest('.cards-pane');
    if (!pane || typeof ResizeObserver === 'undefined') return;
    let frame = 0;
    new ResizeObserver(() => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(updateShotsWrap);
    }).observe(pane);
}

// Under the script the shots are one line that scrolls sideways. A mouse
// wheel only turns up and down, so it moves the line along, unless the sheet
// itself has more to show up or down. Trackpads already scroll sideways.
function wheelMovesShotsSideways(event, line, pane) {
    if (event.ctrlKey || event.shiftKey) return false;
    if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return false;
    if (line.scrollWidth <= line.clientWidth) return false;
    if (line.scrollHeight > line.clientHeight) return false;
    return !pane || pane.scrollHeight <= pane.clientHeight;
}

function scrollShotsSideways(event) {
    const line = event.currentTarget;
    if (!wheelMovesShotsSideways(event, line, line.closest('.cards-pane'))) return;
    event.preventDefault();
    line.scrollLeft += event.deltaY;
}

// Create shot card HTML
function createShotCardHTML(shot, number) {
    const contentPreview = shot.markdown_content ? renderMarkdown(speakerPreview(shot.markdown_content)) : '';
    const missingCameraDir = shot.card_type === 'shot' && !shot.camera_direction;
    const sceneId = shot.parent_card_id || (scenes.find(s => (s.shots || []).some(sh => sh.id === shot.id)) || {}).id;

    return `
        <div class="shot-card${missingCameraDir ? ' shot-card-warning' : ''}${shot.pending ? ' is-pending' : ''}${shotColourClass(shot.colour)}" data-card-id="${shot.id}" data-scene-id="${sceneId || ''}" onclick="handleShotCardClick(event, ${shot.id})">
            <div class="shot-card-insert shot-card-insert-left" onclick="event.stopPropagation(); addShotToScene(${sceneId}, { before: ${shot.id} })" title="Insert shot before">
                <i class="bi bi-plus"></i>
            </div>
            <div class="shot-card-image">
                ${shotThumbnailSvg(shot, { label: `Shot ${number}`, title: false })}
                <div class="shot-card-overlay">
                    ${missingCameraDir ? '<span class="shot-warning-badge" title="No camera direction: start the shot with a line such as ! WIDE SHOT"><i class="bi bi-exclamation-triangle"></i></span>' : ''}
                </div>
            </div>
            <div class="shot-card-head">
                <div class="shot-card-title">${escapeHtml(shotDisplayTitle(shot))}</div>
                ${shotMenuHTML(shot)}
            </div>
            <div class="shot-card-content">${contentPreview || '&nbsp;'}</div>
            <div class="shot-card-meta">${shotKindBadgeHTML(shot)}${shotDurationHTML(shot)}${shotStatusBadgeHTML(shot)}</div>
            <div class="shot-card-insert shot-card-insert-right" onclick="event.stopPropagation(); addShotToScene(${sceneId}, { after: ${shot.id} })" title="Insert shot after">
                <i class="bi bi-plus"></i>
            </div>
        </div>
    `;
}


// The owner picks the shot drawn as the project's cover on the projects page (issue #479)
function projectCoverItem(shot, item) {
    if (!canManageProject(storyboard)) return '';
    return storyboard.cover_card_id === shot.id
        ? item('setProjectCover(null)', 'bi-card-image', 'Stop using as cover')
        : item(`setProjectCover(${shot.id})`, 'bi-card-image', 'Use as project cover');
}

async function setProjectCover(shotId) {
    try {
        const updated = await apiRequest(`/api/storyboards/${storyboardId}`, {
            method: 'PUT',
            body: JSON.stringify({ cover_card_id: shotId })
        });
        storyboard.cover_card_id = updated.cover_card_id;
        renderSwimlanes();
        showFlashMessage(shotId
            ? 'This shot is now the cover on the projects page.'
            : 'The cover on the projects page is chosen for you again.', 'success');
    } catch (error) {
        showFlashMessage(`Couldn't change the cover. ${error.message}`, 'danger');
    }
}

// The "..." menu on a shot card: always there, for touch and keyboard too
function shotMenuHTML(shot) {
    const item = (action, icon, label, extra = '') =>
        `<li><button type="button" class="dropdown-item${extra}" onclick="event.stopPropagation(); ${action}"><i class="bi ${icon}"></i> ${label}</button></li>`;
    return `
        <div class="dropdown shot-card-menu" onclick="event.stopPropagation()">
            <button type="button" class="btn btn-light shot-card-menu-button" data-bs-toggle="dropdown" aria-expanded="false"
                    data-bs-popper-config='{"strategy":"fixed"}'
                    title="More" aria-label="More for ${escapeHtml(shot.title)}">
                <i class="bi bi-three-dots"></i>
            </button>
            <ul class="dropdown-menu dropdown-menu-end">
                ${item(`editCard(${shot.id})`, 'bi-pencil', 'Edit')}
                ${item(`editCardThumbnail(${shot.id})`, 'bi-image', 'Edit thumbnail')}
                ${projectCoverItem(shot, item)}
                <li><hr class="dropdown-divider"></li>
                <li class="shot-colour-menu">
                    <span class="dropdown-header">Colour</span>
                    ${shotColourSwatchesHTML(shot.colour, colour => `setShotColour(${shot.id}, ${colour ? `'${colour}'` : 'null'})`)}
                </li>
                <li><hr class="dropdown-divider"></li>
                ${SHOT_STATUSES.filter(([status]) => status !== (shot.shot_status || 'planned')).map(([status, , action]) =>
                    item(`setShotStatus(${shot.id}, '${status}')`, SHOT_STATUS_ICONS[status], action)).join('')}
                <li><hr class="dropdown-divider"></li>
                ${item(`deleteCardDirect(${shot.id})`, 'bi-trash', 'Delete', ' text-danger')}
            </ul>
        </div>`;
}

// Shot colours (issue #22): a pastel that tints the card, picked from its menu
// or Edit shot. [value, name]; each wears the --fc-color-shot-<value> token.
const SHOT_COLOURS = [
    ['rose', 'Rose'], ['peach', 'Peach'], ['lemon', 'Lemon'], ['mint', 'Mint'],
    ['aqua', 'Aqua'], ['sky', 'Sky'], ['lavender', 'Lavender'], ['sand', 'Sand'],
];

function isShotColour(colour) {
    return SHOT_COLOURS.some(([value]) => value === colour);
}

// ' shot-colour-rose', or '' for no colour
function shotColourClass(colour) {
    return isShotColour(colour) ? ` shot-colour-${colour}` : '';
}

// "No colour" and the eight swatches; `action(colour)` is each one's onclick
// (colour null for none), and the current one is pressed
function shotColourSwatchesHTML(current, action) {
    const chosen = isShotColour(current) ? current : null;
    const swatch = (colour, name, extra = '') => `<button type="button" class="shot-colour-swatch shot-colour-${colour || 'none'}"`
        + ` aria-pressed="${colour === chosen}" title="${name}" aria-label="${name}" data-colour="${colour || ''}"`
        + ` onclick="event.stopPropagation(); ${action(colour)}">${extra}</button>`;
    return `<span class="shot-colour-swatches" role="group" aria-label="Shot colour">`
        + swatch(null, 'No colour', '<i class="bi bi-slash-lg" aria-hidden="true"></i>')
        + SHOT_COLOURS.map(([colour, name]) => swatch(colour, name)).join('')
        + '</span>';
}

async function setShotColour(cardId, colour) {
    closeOpenMenus();
    try {
        await apiRequest(`/api/storyboards/${storyboardId}/cards/${cardId}`, {
            method: 'PUT', body: JSON.stringify({ colour }),
        });
        await loadCards();
    } catch (error) {
        showFlashMessage(`Couldn't change the shot's colour. ${error.message}`, 'danger');
    }
}

// The colour picked in Edit shot: kept in the form's hidden field
function pickCardColour(colour) {
    document.getElementById('card-colour').value = colour || '';
    document.querySelectorAll('#card-colour-swatches .shot-colour-swatch').forEach(button => {
        button.setAttribute('aria-pressed', String(button.dataset.colour === (colour || '')));
    });
}

function renderCardColour(card) {
    const field = document.getElementById('card-colour-field');
    if (!field) return;
    field.hidden = card.card_type === 'scene';
    document.getElementById('card-colour-swatches').innerHTML =
        shotColourSwatchesHTML(card.colour, colour => `pickCardColour(${colour ? `'${colour}'` : 'null'})`);
    pickCardColour(isShotColour(card.colour) ? card.colour : null);
}

// Shot status (issues #199, #385): [status, badge, menu action]
const SHOT_STATUSES = [
    ['planned', 'Planned', 'Mark as planned'],
    ['filmed', 'Filmed', 'Mark as filmed'],
    ['pickup', 'Needs pickup', 'Mark as needing a pickup'],
    ['edited', 'Edited', 'Mark as edited'],
    ['cut', 'Cut', 'Mark as cut from the edit'],
];
const SHOT_STATUS_ICONS = {
    planned: 'bi-circle', filmed: 'bi-camera-video', pickup: 'bi-arrow-repeat', edited: 'bi-check2-circle', cut: 'bi-scissors',
};

// The shot's kind, such as Talking head or B-roll, from its "!" line (issue 325)
function shotKindBadgeHTML(shot) {
    const label = shot.card_type === 'shot' ? shotKindLabel(shot.camera_direction) : null;
    // Said once: a shot named by its kind doesn't repeat it at its foot
    if (label === shotDisplayTitle(shot)) return '';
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

// How many of these shots need no more filming (edited and cut count as filmed)
function filmedCount(shots) {
    return shots.filter(shot => ['filmed', 'edited', 'cut'].includes(shot.shot_status)).length;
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

// The card footer shows the shot's kind, length and status. The length is
// worked out from the shot's words unless a `// Duration:` line sets it
// (issue #16). A shot with no duration shows the default the section's time
// counts, muted, so the two always agree.
function shotDurationHTML(shot) {
    if (shot.duration && shot.duration_set) {
        return `<span class="shot-duration shot-duration-set" title="Length set by hand">`
            + `<i class="bi bi-pin-angle" aria-hidden="true"></i> ${formatDuration(shot.duration)}</span>`;
    }
    if (shot.duration) {
        return `<span class="shot-duration" title="Worked out from the words">${formatDuration(shot.duration)}</span>`;
    }
    return `<span class="shot-duration shot-duration-default" title="No duration set: counted as ${DEFAULT_SHOT_SECONDS}s">`
        + `${formatDuration(DEFAULT_SHOT_SECONDS)}</span>`;
}

// Name a scene or shot where it sits: a field over its label. Enter, or
// leaving the field, saves; Esc keeps the old name.
// With onEnter, Enter hands the name to it instead, changed or not (issue #475).
// With onCancel, Esc calls it.
// `onUnchanged` runs instead of onSave and onEnter when the field is left
// (Enter or a click away) with its name as it was, or empty
function renameInPlace(anchor, currentTitle, label, onSave, { onEnter = null, onCancel = null, onUnchanged = null } = {}) {
    if (!anchor || anchor.querySelector('.inline-rename')) return null;
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'form-control inline-rename';
    input.value = currentTitle;
    input.setAttribute('aria-label', label);

    let done = false;
    const finish = (save, entered = false) => {
        // A re-render took the field away to put it back (suspendRename)
        if (done || input.dataset.suspended) return;
        done = true;
        const title = input.value.trim();
        input.remove();
        anchor.classList.remove('renaming');
        if (save && onUnchanged && (!title || title === currentTitle)) onUnchanged();
        else if (entered && onEnter) onEnter(title || currentTitle);
        else if (save && title && title !== currentTitle) onSave(title);
        else if (!save && onCancel) onCancel();
    };
    input.addEventListener('keydown', (event) => {
        event.stopPropagation();
        if (event.key === 'Enter') {
            event.preventDefault();
            finish(true, true);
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
        group: Number(input.dataset.renameGroup),
        shot: Number(input.dataset.renameShot),
        chained: input.dataset.renameChained === '1',
        value: input.value,
        start: input.selectionStart,
        end: input.selectionEnd,
    };
}

function resumeRename(rename) {
    if (!rename) return;
    const input = rename.kind === 'new' ? nameNewCard(rename.group, rename.shot, rename.chained)
        : rename.kind === 'scene' ? editSceneTitle(rename.id) : editShotTitle(rename.id);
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
        // A hidden <option> still shows in some browsers' menus
        if (el.tagName === 'OPTION') el.disabled = el.hidden;
    });
    orderListChoices();
    if (typeof updateSheetTabs === 'function') updateSheetTabs();
}

// ---- Adding without waiting (issue #475) ----
// A new scene or shot is drawn from the script at once, with its name field
// open, and the save runs behind it. Enter saves the name and starts the
// next one; Esc stops. Until the save answers the card has no id, so it is
// found by its place: which scene, and which shot in it (-1 for the scene).

function newCardAnchor(group, shot) {
    const groupEl = document.querySelectorAll('#scenes-container .scene-group')[group];
    if (!groupEl) return null;
    if (shot === -1) return groupEl.querySelector('.scene-marker');
    return groupEl.querySelectorAll('.shot-card')[shot]?.querySelector('.shot-card-title') || null;
}

// `chained` is a card that Enter started: Esc there, Enter again without a
// name, or clicking away without one takes it away again, so stopping does
// not leave an unnamed card behind
function nameNewCard(group, shot, chained = false) {
    const card = shot === -1 ? scenes[group] : scenes[group]?.shots?.[shot];
    if (!card) return null;
    const input = renameInPlace(
        newCardAnchor(group, shot), card.title, shot === -1 ? 'Scene title' : 'Shot title',
        (title) => renameCardAt(group, shot, title),
        {
            onEnter: (title) => renameCardAt(group, shot, title, { thenAdd: true }),
            onCancel: chained ? () => removeNewCardAt(group, shot) : null,
            onUnchanged: chained ? () => removeNewCardAt(group, shot) : null,
        });
    if (input) Object.assign(input.dataset, { renameKind: 'new', renameGroup: group, renameShot: shot, renameChained: chained ? '1' : '' });
    return input;
}

// Take back the card Enter started, if it is still as it was made
async function removeNewCardAt(group, shot) {
    try {
        await editScript((groups) => {
            const at = groups[group];
            if (shot === -1) {
                if (!at || at.shots.length || at.scene?.text.trim() !== newSceneBlock(newSceneTitle()).text.trim()) return false;
                groups.splice(group, 1);
            } else {
                if (!at || !at.shots[shot] || at.shots[shot].text.trim() !== newShotBlock(newShotTitle()).text.trim()) return false;
                at.shots.splice(shot, 1);
            }
            return true;
        });
    } catch (error) {
        console.error('Failed to take the new card away:', error);
    }
}

const newSceneTitle = () => (writingStyle() === 'youtube' ? NEW_SECTION_TITLE : NEW_SCENE_TITLE);
const newShotTitle = () => (writingStyle() === 'youtube' ? NEW_SETUP_TITLE : NEW_SHOT_TITLE);

// Name the card at this place and, with thenAdd, start the next one after
// it, as one edit to the script and one save
async function renameCardAt(group, shot, title, { thenAdd = false } = {}) {
    let next = null;
    try {
        const saved = await editScript((groups) => {
            const at = groups[group];
            if (!at || (shot === -1 ? !at.scene : !at.shots[shot])) return false;
            if (shot === -1) {
                at.scene = renameSceneBlock(at.scene, title);
                if (thenAdd) {
                    groups.splice(group + 1, 0, { scene: newSceneBlock(newSceneTitle()), shots: [] });
                    next = [group + 1, -1];
                }
            } else {
                at.shots[shot] = renameShotBlock(at.shots[shot], title);
                // The next shot goes straight after this one, where you are
                if (thenAdd) {
                    at.shots.splice(shot + 1, 0, newShotBlock(newShotTitle()));
                    next = [group, shot + 1];
                }
            }
            return true;
        }, { shown: () => next && nameNewCard(...next, true) });
        if (!saved) throw new Error('The script and the storyboard are out of step');
    } catch (error) {
        console.error('Failed to update title:', error);
        showFlashMessage("Couldn't save the title. Check your connection and try again.", 'danger');
    }
}

// Add new scene from button
// The scene appears at once with a starting title, ready to be renamed in place
async function addSceneFromButton() {
    try {
        let group = -1;
        const saved = await editScript((groups) => {
            groups.push({ scene: newSceneBlock(newSceneTitle()), shots: [] });
            group = groups.length - 1;
        }, { shown: () => nameNewCard(group, -1) });
        if (!saved) throw new Error('The script and the storyboard are out of step');
    } catch (error) {
        console.error('Failed to create scene:', error);
        showFlashMessage("Couldn't add the scene. Check your connection and try again.", 'danger');
    }
}

// Add shot to a specific scene: at its end, or just before or after one of
// its shots (the + buttons either side of a card)
async function addShotToScene(sceneId, { before = null, after = null } = {}) {
    try {
        let place = null;
        const saved = await editScript((groups, find) => {
            const at = find(sceneId);
            if (!at) return false;
            const shots = groups[at.group].shots;
            let index = shots.length;
            const next = before ?? after;
            if (next !== null) {
                const beside = find(next);
                if (beside && beside.group === at.group && beside.shot !== -1) {
                    index = beside.shot + (after !== null ? 1 : 0);
                }
            }
            shots.splice(index, 0, newShotBlock(newShotTitle()));
            place = [at.group, index];
        }, { shown: () => nameNewCard(...place) });
        if (!saved) throw new Error('The script and the storyboard are out of step');
    } catch (error) {
        console.error('Failed to create shot:', error);
        showFlashMessage("Couldn't add the shot. Check your connection and try again.", 'danger');
    }
}

// Cards being deleted behind an Undo toast. Their text comes out of the
// script at once, so the script, the outline, the storyboard and the
// filmstrip all lose them together; the script's save waits until the toast
// goes (scriptDeletesWaiting), and Undo puts the text back where it was, so
// nothing reached the server and the cards keep their pictures.
// When the text can't be matched to the cards, they are only hidden here
// (pendingCardDeletes) and deleted on the server when the toast goes.
const pendingCardDeletes = new Set();
let scriptDeletesWaiting = 0;

function withoutPendingCardDeletes(sceneList) {
    if (!pendingCardDeletes.size) return sceneList;
    return sceneList
        .filter(scene => !pendingCardDeletes.has(scene.id))
        .map(scene => ({ ...scene, shots: (scene.shots || []).filter(shot => !pendingCardDeletes.has(shot.id)) }));
}

// The cards in the order the script has them, as ids
function scriptCardOrder() {
    return scenes.map(scene => ({ id: scene.id, shots: (scene.shots || []).map(shot => shot.id) }));
}

// Takes the cards' blocks out of the script on screen, without saving.
// Returns what was taken, to put back on Undo, or null when the text can't
// be matched to the cards (the delete then waits for the server, as before).
function takeCardsOutOfScript(cardIds) {
    const editor = document.getElementById('markdown-editor');
    if (!editor || isViewOnlyProject(storyboard) || cardIds.some(id => id === null || id === undefined)) return null;
    clearTimeout(scriptRenderTimer);
    renderFromScript();
    const script = splitScriptGroups(editor.value);
    const order = scriptCardOrder();
    if (script.groups.length !== order.length) return null;

    const places = [];
    for (const id of cardIds) {
        const group = order.findIndex(scene => scene.id === id);
        if (group !== -1) {
            // Only an empty scene goes behind Undo (deleteScene asks for the rest)
            if (order[group].shots.length || !script.groups[group].scene) return null;
            places.push({ group, shot: -1 });
            continue;
        }
        const owner = order.findIndex(scene => scene.shots.includes(id));
        if (owner === -1) return null;
        places.push({ group: owner, shot: order[owner].shots.indexOf(id) });
    }
    // In the script's order, each with the card after it, to find its place again
    places.sort((a, b) => a.group - b.group || a.shot - b.shot);
    const removed = places.map(({ group, shot }) => shot === -1
        ? { kind: 'scene', id: order[group].id, text: script.groups[group].scene.text, nextId: order[group + 1]?.id ?? null }
        : { kind: 'shot', id: order[group].shots[shot], sceneId: order[group].id, text: script.groups[group].shots[shot].text, nextId: order[group].shots[shot + 1] ?? null });
    for (const { group, shot } of [...places].reverse()) {
        if (shot === -1) script.groups.splice(group, 1);
        else script.groups[group].shots.splice(shot, 1);
    }
    const before = editor.value;
    replaceWholeScript(editor, joinScriptGroups(script));
    saveScriptDraft(storyboardId, editor.value);
    scriptSaveWaitsForUndo = true;
    // Untouched since, Undo gives the text back exactly
    removed.before = before;
    removed.after = editor.value;
    return removed;
}

// Undo: the blocks go back before the card that followed them, or at the
// end of their scene. Returns false when their scene has gone meanwhile.
function putCardsBackInScript(removed) {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return false;
    if (editor.value === removed.after) {
        replaceWholeScript(editor, removed.before);
        saveScriptDraft(storyboardId, editor.value);
        return true;
    }
    clearTimeout(scriptRenderTimer);
    renderFromScript();
    const script = splitScriptGroups(editor.value);
    const order = scriptCardOrder();
    if (script.groups.length !== order.length) return false;
    // Last first, so a card's neighbour after it is back before it is looked for
    for (const card of [...removed].reverse()) {
        if (card.kind === 'scene') {
            let group = card.nextId === null ? -1 : order.findIndex(scene => scene.id === card.nextId);
            if (group === -1) group = order.length;
            script.groups.splice(group, 0, { scene: { type: 'scene', text: card.text }, shots: [] });
            order.splice(group, 0, { id: card.id, shots: [] });
            continue;
        }
        const group = order.findIndex(scene => scene.id === card.sceneId);
        if (group === -1) return false;
        let shot = card.nextId === null ? -1 : order[group].shots.indexOf(card.nextId);
        if (shot === -1) shot = order[group].shots.length;
        script.groups[group].shots.splice(shot, 0, { type: 'shot', text: card.text });
        order[group].shots.splice(shot, 0, card.id);
    }
    replaceWholeScript(editor, joinScriptGroups(script));
    saveScriptDraft(storyboardId, editor.value);
    return true;
}

// The save held back while a delete could be undone goes once none can
async function sendHeldScriptSave() {
    if (scriptDeletesWaiting || !scriptSaveWaitsForUndo) return;
    await flushScriptSave();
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

// The cards go at once, with Undo for a few seconds. Their text leaves the
// script now and the script is saved without it when the toast times out,
// which deletes the cards on the server; Undo puts the text back.
async function deleteCardsWithUndo(cardIds, message) {
    const removed = takeCardsOutOfScript(cardIds);
    if (removed) scriptDeletesWaiting++;
    else cardIds.forEach(id => pendingCardDeletes.add(id));
    const forget = () => {
        if (removed) scriptDeletesWaiting--;
        else cardIds.forEach(id => pendingCardDeletes.delete(id));
    };
    showUndoToast(message, {
        undo: async () => {
            forget();
            if (removed && !putCardsBackInScript(removed)) {
                showFlashMessage("Couldn't put the shot back: its place in the script has gone. Undo in the script can still bring it back.", 'warning');
            }
            if (removed) renderFromScript();
            await sendHeldScriptSave();
            if (!removed) await loadCards(true);
        },
        commit: async () => {
            forget();
            try {
                if (removed) {
                    scriptSaveWaitsForUndo = true;
                    await sendHeldScriptSave();
                } else {
                    await deleteCardsNow(cardIds);
                }
            } catch (error) {
                console.error('Failed to delete card:', error);
                showFlashMessage("Couldn't delete the shot. Check your connection and try again.", 'danger');
            }
            await loadCards(true);
        },
    });
    if (removed) renderFromScript();
    else await loadCards(true);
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
    await reorderScenes(Array.from(sceneEls).map(el => parseInt(el.dataset.sceneId)));
}

// Put the sections in this order (ids). The storyboard's lanes and the outline both move sections.
async function reorderScenes(sceneOrder) {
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

// The preview follows the shot's fields until the card has its own thumbnail
function updateThumbnailPreview() {
    onThumbnailShotInput();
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
    // The length field only holds a length set by hand; the words give the rest (issue #16)
    document.getElementById('card-duration').value = card.duration_set ? card.duration : '';
    document.getElementById('card-camera').value = card.camera_direction || '';
    document.getElementById('delete-card-btn').hidden = false;

    renderCardProps();
    renderCardColour(card);
    renderCardLength();
    await populateShotTypeDropdown(card.camera_direction);
    resetThumbnailEditor(card);

    const modalEl = document.getElementById('cardEditorModal');
    bootstrap.Modal.getOrCreateInstance(modalEl).show();
    if (openThumbnail) {
        modalEl.addEventListener('shown.bs.modal', () => openThumbnailPanel(), { once: true });
    }
}

// "Worked out from 24 words: 12s." under the length field, kept up to date
// as the shot's text changes, and the same length as the field's placeholder
function cardLengthHint(content) {
    const words = countSpokenWords(content);
    const seconds = calculateDuration(content);
    if (!words) return `No words yet, so it runs ${formatDuration(seconds)}. Type a length to set your own.`;
    return `Worked out from ${countOf(words, 'word')}: ${formatDuration(seconds)}. Type a length to set your own.`;
}

function renderCardLength() {
    const content = document.getElementById('card-content').value;
    const help = document.getElementById('card-duration-help');
    if (help) help.textContent = cardLengthHint(content);
    document.getElementById('card-duration').placeholder = String(calculateDuration(content));
}

// Props in the Edit shot dialog (issue 360). The script field is the truth:
// the list shows its "// Prop:" lines, and every change rewrites them.
function cardPropsNow() {
    return propsIn(document.getElementById('card-content').value);
}

function setCardProps(props) {
    const field = document.getElementById('card-content');
    field.value = withProps(field.value, props);
    renderCardProps();
}

function renderCardProps() {
    const list = document.getElementById('card-props-list');
    if (!list) return;
    const props = cardPropsNow();
    list.hidden = props.length === 0;
    list.innerHTML = props.map((prop, index) => `
        <li class="prop-item">
            <span class="prop-name">${escapeHtml(prop.name)}</span>
            <input type="number" class="form-control prop-quantity" min="1" max="999" value="${prop.quantity}"
                   data-prop-index="${index}" aria-label="How many: ${escapeHtml(prop.name)}">
            <button type="button" class="btn btn-light prop-remove" data-prop-index="${index}"
                    title="Remove ${escapeHtml(prop.name)}" aria-label="Remove ${escapeHtml(prop.name)}"><i class="bi bi-x-lg" aria-hidden="true"></i></button>
        </li>`).join('');
    const inShot = new Set(props.map(p => p.name.toLowerCase()));
    document.getElementById('card-prop-suggestions').innerHTML = projectPropNames(cards)
        .filter(name => !inShot.has(name.toLowerCase()))
        .map(name => `<option value="${escapeHtml(name)}"></option>`).join('');
}

function addCardProp() {
    const input = document.getElementById('card-prop-input');
    const added = input.value.split(',').map(parseProp).filter(p => p.name);
    if (!added.length) return;
    const props = cardPropsNow();
    for (const prop of added) {
        const same = props.find(p => p.name.toLowerCase() === prop.name.toLowerCase());
        if (same) same.quantity = Math.max(same.quantity, prop.quantity);
        else props.push(prop);
    }
    setCardProps(props);
    input.value = '';
    input.focus();
}

function wireCardProps() {
    const list = document.getElementById('card-props-list');
    if (!list) return;
    document.getElementById('card-prop-add').addEventListener('click', addCardProp);
    document.getElementById('card-prop-input').addEventListener('keydown', (event) => {
        // Enter adds the prop; it must not save the whole shot
        if (event.key !== 'Enter') return;
        event.preventDefault();
        addCardProp();
    });
    list.addEventListener('click', (event) => {
        const button = event.target.closest('.prop-remove');
        if (!button) return;
        setCardProps(cardPropsNow().filter((_, index) => index !== Number(button.dataset.propIndex)));
        document.getElementById('card-prop-input').focus();
    });
    list.addEventListener('change', (event) => {
        if (!event.target.matches('.prop-quantity')) return;
        const props = cardPropsNow();
        const prop = props[Number(event.target.dataset.propIndex)];
        if (!prop) return;
        prop.quantity = Math.min(Math.max(parseInt(event.target.value, 10) || 1, 1), 999);
        setCardProps(props);
    });
    document.getElementById('card-content').addEventListener('input', () => {
        renderCardProps();
        renderCardLength();
    });
}
wireCardProps();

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
        placeholder_config: thumbnailConfigForSave(),
        colour: formData.get('colour') || null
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
            // The picture and colour are the card's own, kept beside the script
            const own = {};
            if (JSON.stringify(data.placeholder_config) !== JSON.stringify(before?.placeholder_config ?? null)) {
                own.placeholder_config = data.placeholder_config;
            }
            if (data.colour !== (before?.colour ?? null)) own.colour = data.colour;
            if (Object.keys(own).length) {
                await apiRequest(`/api/storyboards/${storyboardId}/cards/${cardId}`, {
                    method: 'PUT',
                    body: JSON.stringify(own)
                });
            }
            await saveThumbnailPicture(id);
        } else {
            // Create new card
            const created = await apiRequest(`/api/storyboards/${storyboardId}/cards`, {
                method: 'POST',
                body: JSON.stringify(data)
            });
            await saveThumbnailPicture(created?.id);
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
        const styleBefore = writingStyle();
        storyboard = { ...storyboard, ...updated };
        document.getElementById('storyboard-title').textContent = storyboard.title;
        applyWritingStyle();
        if (typeof renderTagLegend === 'function') renderTagLegend();
        // Props in one style are parts in the other: offer to carry them across (#362)
        if (styleBefore !== writingStyle() && typeof loadTagMenu === 'function') {
            loadTagMenu().then(() => offerTagMoveForStyle(styleBefore, writingStyle())).catch(error => console.error(error));
        }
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

// Import a Fountain or Final Draft script (#366). The reader is fetched on
// first use, so the page does not carry it for everyone.
let scriptImportLoading = null;
function importScript() {
    if (isViewOnlyProject(storyboard)) return;
    if (typeof chooseScriptToImport === 'function') {
        chooseScriptToImport();
        return;
    }
    if (!scriptImportLoading) {
        const version = document.getElementById('import-script-item')?.dataset.version;
        scriptImportLoading = new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = `/static/js/script_import.js${version ? `?v=${version}` : ''}`;
            script.onload = resolve;
            script.onerror = reject;
            document.body.appendChild(script);
        });
    }
    scriptImportLoading.then(() => chooseScriptToImport()).catch(() => {
        scriptImportLoading = null;
        showFlashMessage("Couldn't load the importer. Check your connection and try again.", 'danger');
    });
}

// The next save keeps the script it replaces as a version, however recent the last one is
let keepNextScriptVersion = false;
function keepScriptVersionOnNextSave() {
    keepNextScriptVersion = true;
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
    // The section and shot counts sit with the other stats on the right, so
    // the left of the line stays for the buttons and any warning
    const counts = document.getElementById('script-counts');
    if (counts) counts.textContent = '';
    text.textContent = '';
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
        // No message: the counts go beside the words and time
        const sceneCount = scenes ? scenes.length : 0;
        const shotCount = scenes ? scenes.reduce((sum, s) => sum + (s.shots || []).length, 0) : 0;
        const progress = filmedProgress((scenes || []).flatMap(s => s.shots || []));
        const sceneWord = writingStyle() === 'youtube' ? 'section' : 'scene';
        const summary = `${sceneCount} ${sceneWord}${sceneCount !== 1 ? 's' : ''}, ${shotCount} shot${shotCount !== 1 ? 's' : ''}${progress ? `, ${progress}` : ''}`;
        if (counts) counts.textContent = summary;
        else text.textContent = summary;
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
    const bar = document.getElementById('bar-save-state');
    if (bar) {
        bar.dataset.state = state;
        bar.lastElementChild.textContent = saveStateText(state);
    }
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
// ({ id, from, to, active } in script offsets; see comment_pins.js).
//
// With `quiet`, the script reads like a page while it is still edited as
// text: the ###, !, ##, @ and brackets that mark each line go see-through and
// their room draws a section number, a camera, a corner or nothing, and ---
// becomes a rule. The lines in `rawLines` ({ from, to }, the caret's or the
// selection's) show their markdown, to be edited. Every character stays in
// the layer at its own width, or the caret would drift from the text.
function highlightMarkdown(text, marks = [], { quiet = false, rawLines = null } = {}) {
    // Process line by line with state tracking
    let needsShotMarker = false; // true after a ### scene heading, until a ! shot marker
    let inDialogue = false; // true under a @ cue, until a blank line or another element
    let section = 0;
    let beatCount = 0;
    let lineStart = 0;

    // A line drawn as a label keeps no wavy line under a misspelt word: the
    // label is drawn over the line's own characters, which stay unseen
    const steadyMarks = marks.filter(m => !m.spelling);
    const sectionBeats = quiet ? scriptSectionBeats(text) : [];
    const pairs = quiet ? scriptBeatPairs(text) : { sections: new Map(), beats: new Set() };
    const html = text.split('\n').map((raw, index) => {
        const at = lineStart;
        const line = markedLineHtml(raw, at, marks);
        lineStart += raw.length + 1;
        const trimmed = raw.trim();
        const hush = quiet && !(rawLines && index >= rawLines.from && index <= rawLines.to);
        // The line from character `from` on, with its marks
        const rest = (from) => markedLineHtml(raw.slice(from), at + from, marks);
        const marker = (from, to, extra = '') => `<span class="hl-marker${extra}">${escapeScriptHtml(raw.slice(from, to))}</span>`;
        const prefix = (pattern) => (pattern.exec(raw) || [''])[0].length;
        // A quiet line drawn from the left edge: its own characters stay, unseen,
        // and `label` is drawn over them, with any icon in the margin, so every
        // line's words start in one column. A line with a pin or a tag in it
        // keeps its characters on show, or the mark would be lost.
        const steady = steadyMarks.length === marks.length ? line : markedLineHtml(raw, at, steadyMarks);
        const drawn = (classes, label, attributes = '') => steady.includes('<') ? null
            : `<span class="${classes} hl-drawn" data-label="${escapeScriptAttribute(label)}"${attributes}>${steady}</span>`;

        // Scene headings (###)
        if (trimmed.startsWith('###')) {
            needsShotMarker = true;
            inDialogue = false;
            section++;
            if (!hush) return `<span class="hl-scene">${line}</span>`;
            const k = prefix(/^\s*###\s*/);
            // Only beats are numbered: a section named after the beat next to
            // it carries that beat's number, and any other a dot in its colour
            const paired = pairs.sections.get(index);
            const beat = paired === undefined ? sectionBeats[section - 1] : paired;
            const quietScene = drawn(`hl-scene hl-quiet-scene${paired ? '' : ' hl-no-number'}${beat ? ` has-beat ${scriptBeatClass(beat)}` : ''}`,
                raw.slice(k).trim(), ` data-number="${paired || ''}"`);
            if (quietScene) return quietScene;
            return `<span class="hl-scene"><span class="hl-marker hl-scene-number" data-number="${section}">`
                + `${escapeScriptHtml(raw.slice(0, k))}</span>${rest(k)}</span>`;
        }

        // Shot markers (!)
        if (trimmed.startsWith('!') && trimmed.length > 1) {
            needsShotMarker = false;
            inDialogue = false;
            if (!hush) return `<span class="hl-shot">${line}</span>`;
            const k = prefix(/^\s*!\s*/);
            const quietShot = drawn('hl-shot hl-quiet-shot', raw.slice(k).trim());
            if (quietShot) return quietShot;
            return `<span class="hl-shot">${marker(0, k, ' hl-shot-mark')}<span class="hl-shot-name">${rest(k)}</span></span>`;
        }

        // Shot titles (##)
        if (trimmed.startsWith('##') && !trimmed.startsWith('###')) {
            inDialogue = false;
            if (!hush) return `<span class="hl-shot-title">${line}</span>`;
            const k = prefix(/^\s*##\s*/);
            const quietTitle = drawn('hl-shot-title hl-quiet-title', raw.slice(k).trim());
            if (quietTitle) return quietTitle;
            return `<span class="hl-shot-title hl-quiet-title">${marker(0, k, ' hl-title-mark')}${rest(k)}</span>`;
        }

        // Separators (---)
        if (trimmed === '---') {
            needsShotMarker = false;
            inDialogue = false;
            return `<span class="hl-separator${hush ? ' hl-rule' : ''}">${line}</span>`;
        }

        // Comments (//)
        // A story beat (story_beats.js) is not a note. Away from the caret it
        // reads as its number in the story shape and its name, from the left
        // edge (issue: beat chips); the line's own characters stay, unseen,
        // so the caret and the other layers keep their places.
        if (trimmed.startsWith('//')) {
            const beat = /^(\s*\/\/\s*beats?\s*:\s*)(.*?)(\s*)$/i.exec(raw);
            if (!beat) return `<span class="hl-comment">${line}</span>`;
            beatCount++;
            // Its section carries its number already: the line reads as a
            // small label under it, never as a blank line
            if (hush && pairs.beats.has(index)) {
                const number = scriptBeatNumber(beat[2], beatCount);
                const label = drawn(`hl-comment hl-beat hl-merged beat-label ${scriptBeatClass(number)}`, `Story beat · ${beat[2]}`);
                if (label) return label;
            }
            if (hush && beat[2]) {
                const number = scriptBeatNumber(beat[2], beatCount);
                const chip = drawn(`hl-comment hl-beat beat-chip ${scriptBeatClass(number)}`,
                    beat[2], ` data-number="${number || ''}"`);
                if (chip) return chip;
            }
            // A comment pin or a tag inside the line keeps its own marks
            if (line.includes('<') || !beat[2]) return `<span class="hl-comment hl-beat">${line}</span>`;
            return `<span class="hl-comment hl-beat"><span class="hl-beat-mark">${escapeScriptHtml(beat[1])}</span>`
                + `<span class="hl-beat-name">${escapeScriptHtml(beat[2])}</span>${beat[3]}</span>`;
        }

        if (!trimmed) inDialogue = false;

        // Content after a scene heading without a shot marker
        if (needsShotMarker && trimmed.length > 0)
            return `<span class="hl-error">${line}</span>`;

        // Parentheticals: a whole line in brackets, such as (to camera)
        if (trimmed.startsWith('(') && trimmed.endsWith(')')) {
            if (!hush) return `<span class="hl-parenthetical">${line}</span>`;
            const quietAside = drawn('hl-parenthetical', trimmed.slice(1, -1).trim());
            if (quietAside) return quietAside;
            const open = raw.indexOf('(');
            const close = raw.lastIndexOf(')');
            return `<span class="hl-parenthetical">${escapeScriptHtml(raw.slice(0, open))}${marker(open, open + 1)}`
                + `${markedLineHtml(raw.slice(open + 1, close), at + open + 1, marks)}${marker(close, close + 1)}`
                + `${escapeScriptHtml(raw.slice(close + 1))}</span>`;
        }

        // A character cue (@KEV) starts their dialogue, which runs to a blank
        // line, as script_parser.py reads it
        if (trimmed.startsWith('@') && trimmed.length > 1) inDialogue = true;
        if (quiet && trimmed.startsWith('@')) {
            if (!hush) return `<span class="hl-character">${line}</span>`;
            const k = raw.indexOf('@') + 1;
            const quietCue = drawn('hl-character hl-cue', raw.slice(k).trim());
            if (quietCue) return quietCue;
            return `<span class="hl-character hl-cue">${escapeScriptHtml(raw.slice(0, k - 1))}${marker(k - 1, k)}${rest(k)}</span>`;
        }

        // Highlight @mentions inline
        const mentioned = line.includes('@')
            ? line.replace(/@(\w+)/g, '<span class="hl-character">@$1</span>')
            : line;
        if (!trimmed || trimmed.startsWith('@')) return mentioned;
        // What a character says reads in full ink; any other line is action,
        // what is seen, a little greyer, as the screenplay sets the two apart
        return `<span class="${inDialogue ? 'hl-dialogue' : 'hl-action'}">${mentioned}</span>`;
    }).join('\n');

    // Trailing newline to keep highlight div height matched
    return html + '\n';
}

// A beat's number in the chosen story shape, as the outline's Story tab
// numbers it (story_beats.js, once loaded; 0 for a beat the shape doesn't
// have), or else its place among the script's beats
function scriptBeatNumber(name, place) {
    return typeof storyBeatNumber === 'function' ? storyBeatNumber(name) : place;
}

// The colour class the outline's Story tab gives a beat's number
function scriptBeatClass(number) {
    return `beat-c${number ? ((number - 1) % 8) + 1 : 0}`;
}

// A shot's ## name under its type (blank lines between or not), drawn on
// the type's row away from the caret: shot line -> name line
function scriptFolds(text) {
    const lines = text.split('\n');
    const titles = new Map();
    lines.forEach((raw, index) => {
        const trimmed = raw.trim();
        if (!trimmed.startsWith('!') || trimmed.length < 2) return;
        let next = index + 1;
        while (next < lines.length && !lines[next].trim()) next += 1;
        if (/^\s*##(?!#)/.test(lines[next] || '')) titles.set(index, next);
    });
    return titles;
}

// Beats written next to a section of the same name ("### Stakes" with
// "// Beat: Stakes" just under or over it, blank lines aside), so the two
// can read as one line: { sections: line -> beat number, beats: lines }
function scriptBeatPairs(text) {
    const lines = text.split('\n');
    const sections = new Map();
    const beats = new Set();
    const name = (value) => value.trim().toLowerCase().replace(/\s+/g, ' ');
    const heading = (index) => {
        const match = index >= 0 && index < lines.length ? /^\s*###\s*(.*)$/.exec(lines[index]) : null;
        return match ? name(match[1]) : null;
    };
    const near = (from, step) => {
        let at = from + step;
        while (at >= 0 && at < lines.length && !lines[at].trim()) at += step;
        return at;
    };
    let place = 0;
    lines.forEach((raw, index) => {
        const beat = /^\s*\/\/\s*beats?\s*:\s*(.*?)\s*$/i.exec(raw);
        if (!beat || !beat[1]) return;
        place += 1;
        const want = name(beat[1]);
        const at = [near(index, -1), near(index, 1)].find((line) => heading(line) === want && !sections.has(line));
        if (at === undefined) return;
        sections.set(at, scriptBeatNumber(beat[1], place));
        beats.add(index);
    });
    return { sections, beats };
}

// Each section's beat number, as the outline's Story tab groups them: the
// first beat written for the section (in it, or just over its heading),
// else the one before it; 0 for none
function scriptSectionBeats(text) {
    const lines = text.split('\n');
    const isHeading = (raw) => raw.trim().startsWith('###');
    const own = [];
    let before = 0; // a beat written before any section
    let section = -1;
    let place = 0;
    lines.forEach((raw, index) => {
        if (isHeading(raw)) {
            section += 1;
            return;
        }
        const beat = /^\s*\/\/\s*beats?\s*:\s*(.*?)\s*$/i.exec(raw);
        if (!beat || !beat[1]) return;
        place += 1;
        let next = index + 1;
        while (next < lines.length && !lines[next].trim()) next += 1;
        // A beat just over a heading is that section's
        const target = next < lines.length && isHeading(lines[next]) ? section + 1 : section;
        if (target < 0) before = scriptBeatNumber(beat[1], place);
        else if (own[target] === undefined) own[target] = scriptBeatNumber(beat[1], place);
    });
    const numbers = [];
    let current = before;
    for (let k = 0; k <= section; k += 1) {
        if (own[k] !== undefined) current = own[k];
        numbers.push(current);
    }
    return numbers;
}

function escapeScriptAttribute(text) {
    return escapeScriptHtml(text).replace(/"/g, '&quot;');
}

// The lines that show their markdown: the caret's, or every line the
// selection touches, while the editor has focus; null otherwise
function scriptRawLines(editor) {
    if (document.activeElement !== editor) return null;
    const lineOf = (offset) => editor.value.slice(0, offset).split('\n').length - 1;
    return { from: lineOf(editor.selectionStart), to: lineOf(editor.selectionEnd) };
}

let drawnRawLines = null;

// Draws the highlight layer under the editor
function drawScriptHighlight(editor, highlight) {
    // Comment pins, the tints on tagged words (issue #361, script_tags.js) and
    // review notes and fact checks (issue #457)
    const tagMarksNow = typeof scriptTagMarks === 'function' ? scriptTagMarks(editor.value) : [];
    const findings = typeof scriptFindingMarks === 'function' ? scriptFindingMarks(editor.value) : [];
    // Misspelt words (script_spelling.js)
    const misspelt = typeof scriptSpellingMarks === 'function' ? scriptSpellingMarks(editor.value) : [];
    // The new script editor draws itself (script_editor_cm.js)
    if (editor.cmView) {
        scriptCmSetMarks(editor, [...scriptCommentMarks(), ...tagMarksNow, ...findings, ...misspelt]);
        return;
    }
    drawnRawLines = scriptRawLines(editor);
    // The playhead's row is drawn in this layer too (updateEditorCueLine): keep it
    const band = highlight.querySelector(':scope > .editor-teleprompter-line');
    highlight.innerHTML = highlightMarkdown(editor.value, [...scriptCommentMarks(), ...tagMarksNow, ...findings, ...misspelt],
        { quiet: true, rawLines: drawnRawLines });
    if (band) highlight.prepend(band);
}

// Draws the layer again for a change outside the text, such as the chosen story shape
function redrawScriptHighlight() {
    const editor = document.getElementById('markdown-editor');
    const highlight = document.getElementById('markdown-highlight');
    if (editor && highlight) drawScriptHighlight(editor, highlight);
}

// The caret moved to another line, or the editor gained or lost focus: the
// line it left goes quiet and the one it reached shows its markdown
function followRawLines() {
    const editor = document.getElementById('markdown-editor');
    const highlight = document.getElementById('markdown-highlight');
    if (!editor || !highlight) return;
    const now = scriptRawLines(editor);
    const same = (a, b) => (a === null || b === null ? a === b : a.from === b.from && a.to === b.to);
    if (same(now, drawnRawLines)) return;
    drawScriptHighlight(editor, highlight);
    if (typeof refreshRemoteCarets === 'function') refreshRemoteCarets();
}

function updateHighlight() {
    const editor = document.getElementById('markdown-editor');
    const highlight = document.getElementById('markdown-highlight');
    if (!editor || !highlight) return;
    trackCommentAnchors(editor.value);
    drawScriptHighlight(editor, highlight);
    if (typeof renderTagLegend === 'function') renderTagLegend();
    // The story cards follow the script once they are open (story_beats.js)
    if (typeof noteStoryCaret === 'function') noteStoryCaret();
    updateEditorCueLine();
    if (typeof noteLiveScriptText === 'function') noteLiveScriptText(editor.value);
    if (typeof refreshRemoteCarets === 'function') refreshRemoteCarets();
}

function syncHighlightScroll() {
    const editor = document.getElementById('markdown-editor');
    const highlight = document.getElementById('markdown-highlight');
    if (!editor || !highlight) return;
    highlight.scrollTop = editor.scrollTop;
    highlight.scrollLeft = editor.scrollLeft;
    // The playhead's row scrolls with the text by itself; the new editor
    // measures lines as they come into view, so its row is placed again
    if (editor.cmView) updateEditorCueLine();
    if (typeof refreshRemoteCarets === 'function') refreshRemoteCarets();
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

// The new script editor (script_editor_cm.js): a switch kept on this device,
// in the project's menu. The editor's files load only where it is on.
const NEW_SCRIPT_EDITOR_KEY = 'filmcolab.newScriptEditor';

function newScriptEditorOn() {
    try {
        return localStorage.getItem(NEW_SCRIPT_EDITOR_KEY) === 'on';
    } catch {
        return false;
    }
}

function toggleNewScriptEditor() {
    try {
        localStorage.setItem(NEW_SCRIPT_EDITOR_KEY, newScriptEditorOn() ? 'off' : 'on');
    } catch {
        return;
    }
    window.location.reload();
}

// The new editor's layout, kept on this device: 'reading' (the markdown,
// quietly drawn) or 'screenplay' (the same markdown laid out like a
// screenplay page). Only the look changes; the script stays as typed.
const SCRIPT_LOOK_KEY = 'filmcolab.scriptLook';

function scriptLook() {
    try {
        return localStorage.getItem(SCRIPT_LOOK_KEY) === 'screenplay' ? 'screenplay' : 'reading';
    } catch {
        return 'reading';
    }
}

function showScriptLook() {
    const screenplay = scriptLook() === 'screenplay';
    const item = document.getElementById('script-look-item');
    if (item) {
        item.hidden = !newScriptEditorOn();
        item.setAttribute('aria-pressed', String(screenplay));
        const tick = item.querySelector('.new-editor-tick');
        if (tick) tick.hidden = !screenplay;
    }
    const host = document.querySelector('.script-cm');
    if (host) host.classList.toggle('sx-screenplay', screenplay);
    const content = host && host.querySelector('.cm-content');
    if (content && content.cmView) content.cmView.requestMeasure();
}

function toggleScriptLook() {
    try {
        localStorage.setItem(SCRIPT_LOOK_KEY, scriptLook() === 'screenplay' ? 'reading' : 'screenplay');
    } catch {
        return;
    }
    showScriptLook();
}

// Swaps the textarea for the new editor where it is switched on; true when it did
async function startNewScriptEditor() {
    const item = document.getElementById('new-script-editor-item');
    if (item) {
        item.setAttribute('aria-pressed', String(newScriptEditorOn()));
        const tick = item.querySelector('.new-editor-tick');
        if (tick) tick.hidden = !newScriptEditorOn();
    }
    showScriptLook();
    if (!newScriptEditorOn()) return false;
    try {
        if (typeof upgradeScriptEditor !== 'function') await fetchPanelFiles(['script_editor_cm.js']);
        const upgraded = await upgradeScriptEditor();
        showScriptLook();
        return upgraded;
    } catch (error) {
        console.warn('The new script editor did not start:', error.message);
        return false;
    }
}

// The "/" and "@" menus, by the id of the textarea they belong to
const slashMenus = {};

// True while the script editor's "/" or "@" menu is showing
function isScriptSlashMenuOpen() {
    const menu = slashMenus['markdown-editor'];
    return Boolean(menu && menu.isOpen());
}

// Add the "/" menu and "@" character list to the script editor and the card editor's script field
function initializeSlashMenus() {
    for (const id of ['markdown-editor', 'card-content']) {
        const textarea = document.getElementById(id);
        if (textarea && !textarea.dataset.slashMenu) {
            slashMenus[id] = attachSlashMenu(textarea, {
                // Picking a command fires `input`, which saves; Escape or leaving the editor does not
                onClose: () => {
                    if (id === 'markdown-editor' && scriptSaveWaitsForMenu) scheduleScriptSave();
                },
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
    // Tab writes what comes next (#580, script_next.js)
    if (typeof initScriptNext === 'function') initScriptNext();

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

        editor.addEventListener('paste', handleEditorPaste);
        document.getElementById('status-bar-action')?.addEventListener('click', makeScenesFromScriptHeadings);
        for (const type of ['select', 'keyup', 'mouseup', 'input', 'focus']) {
            editor.addEventListener(type, scheduleScriptStats);
        }
        watchConnectionForScript();
        editor.addEventListener('click', handleEditorClick);
        // The highlighted row follows the caret on keys and taps too (#582)
        editor.addEventListener('keyup', followEditorCaret);
        editor.addEventListener('input', followEditorCaret);
        document.addEventListener('selectionchange', followEditorCaret);
        editor.addEventListener('blur', () => updateEditorCueLine());
        // The caret's line shows its markdown; the rest read quietly
        document.addEventListener('selectionchange', followRawLines);
        editor.addEventListener('focus', followRawLines);
        editor.addEventListener('blur', followRawLines);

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

// Redraw the storyboard, filmstrip and counts from the text, without waiting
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
    renderFilmstrip();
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
const SCRIPT_SAVE_DELAY = 1000;
let scriptSaveTimer = null;
// A save held back while the "/" menu was open, sent once it closes
let scriptSaveWaitsForMenu = false;
// A save held back while a deleted card can still be undone (its text is out
// of the script on screen only), sent once the Undo toast goes
let scriptSaveWaitsForUndo = false;
function scheduleScriptSave() {
    const editor = document.getElementById('markdown-editor');
    scriptSaveWaitsForMenu = false;
    isEditingMarkdown = true;
    lastMarkdownEditTime = Date.now();
    if (scriptSaveState !== 'offline') setScriptSaveState('saving');
    scriptSaveRetriesLeft = SCRIPT_SAVE_RETRIES;
    clearTimeout(scriptSaveTimer);
    scriptSaveTimer = setTimeout(async () => {
        // While the "/" menu is open, the half-typed command is not script
        // text yet: saving now would put a `! SHOT` line above it
        // (the menu's onClose starts the wait again)
        if (isScriptSlashMenuOpen()) {
            scriptSaveTimer = null;
            scriptSaveWaitsForMenu = true;
            return;
        }
        if (scriptDeletesWaiting) {
            scriptSaveTimer = null;
            scriptSaveWaitsForUndo = true;
            return;
        }
        scriptSaveTimer = null;
        await saveScriptNow(editor);
        // Keep editing flag true for a while to prevent regeneration from server updates
        setTimeout(() => {
            // Only clear if no new edits happened
            if (Date.now() - lastMarkdownEditTime > 3000) {
                isEditingMarkdown = false;
            }
        }, 3000);
    }, SCRIPT_SAVE_DELAY);
}

async function saveScriptNow(editor = document.getElementById('markdown-editor')) {
    // A deleted card's text is out of the script on screen until its Undo
    // toast goes: saving now would delete it for good (sendHeldScriptSave)
    if (scriptDeletesWaiting) {
        scriptSaveWaitsForUndo = true;
        return;
    }
    // Give content typed under a new scene heading its shot marker. Live, the
    // server adds it as it saves the room's text and sends it back to every
    // device: adding it here as well races that save, and both lines land
    if (!liveScriptIsActive()) fixMissingShotMarkers(editor);
    if (typeof noteLiveScriptText === 'function') noteLiveScriptText(editor.value);
    // Sync locations from Locations section
    await syncLocationsFromMarkdown();
    // Then save the script, which syncs the cards
    await syncMarkdownToCardsRealtime();
}

// The script is open live (issue #589): the server stores it
function liveScriptIsActive() {
    return typeof liveScript !== 'undefined' && liveScript.active;
}

// Sends typing that is waiting for its save now, so a card change made next
// starts from the script as it is on screen
async function flushScriptSave() {
    if (scriptSaveTimer === null && !scriptSaveWaitsForMenu && !scriptSaveWaitsForUndo) return;
    clearTimeout(scriptSaveTimer);
    scriptSaveTimer = null;
    // Not while a delete can be undone: the script on screen is without it
    if (scriptDeletesWaiting) {
        scriptSaveWaitsForUndo = true;
        return;
    }
    scriptSaveWaitsForMenu = false;
    scriptSaveWaitsForUndo = false;
    await saveScriptNow();
}

// Changes the script for a card action (issue #301). `change(groups, find)`
// edits the scene groups from splitScriptGroups in place and returns false to
// cancel; find(cardId) gives {group, shot} (shot -1 for the scene itself).
// The edit joins the browser's undo history where it can, the storyboard is
// redrawn at once, and the script is saved. Resolves true when it was saved.
// `shown` runs as soon as the storyboard is redrawn, before the save is sent,
// so a new card's name field does not wait for the server (issue #475).
let cardEditSaving = Promise.resolve();
async function editScript(change, { shown = null } = {}) {
    const editor = document.getElementById('markdown-editor');
    if (!editor || isViewOnlyProject(storyboard)) return false;
    // One card edit's save at a time, in the order they were made
    await cardEditSaving;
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
    // The whole script is there too, for a change that reaches past the groups
    if (change(script.groups, find, script) === false) return false;

    const text = joinScriptGroups(script);
    if (text === editor.value) return true;
    replaceWholeScript(editor, text);
    saveScriptDraft(storyboardId, editor.value);
    renderFromScript();
    if (shown) shown();
    const saving = saveScriptNow(editor);
    cardEditSaving = saving.catch(() => {});
    await saving;
    return true;
}

// Changes the script's text for a tool such as the breakdown (issue #359).
// `transform(text)` returns the new text, or null to leave it. One undoable
// edit, redrawn and saved as editScript does. Resolves true when it was saved.
async function rewriteScriptText(transform) {
    const editor = document.getElementById('markdown-editor');
    if (!editor || isViewOnlyProject(storyboard)) return false;
    await cardEditSaving;
    if (typeof finishPendingUndoToasts === 'function') await finishPendingUndoToasts();
    await flushScriptSave();
    const text = transform(editor.value);
    if (text === null || text === undefined || text === editor.value) return false;
    replaceWholeScript(editor, text);
    saveScriptDraft(storyboardId, editor.value);
    renderFromScript();
    const saving = saveScriptNow(editor);
    cardEditSaving = saving.catch(() => {});
    await saving;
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
    return scriptSaveTimer !== null || scriptSaveWaitsForUndo || readScriptDraft(storyboardId) !== null;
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
    // Live (issue #590): the text is already in the room, and the server
    // stores it there; script_saved says when
    // (offline, the typing waits on this device and goes to the room on reconnecting)
    if (liveScriptIsActive()) {
        if (!liveScript.allSaved) saveScriptDraft(storyboardId, markdown);
        if (liveScript.live && liveScript.allSaved && scriptSaveTimer === null) {
            await liveScriptStored();
            return;
        }
        if (!liveScript.live) setScriptSaveState('offline');
        await reloadCardsAfterSave(previousCardCount);
        return;
    }
    try {
        const saved = await apiRequest(`/api/script/storyboards/${storyboardId}/markdown`, {
            method: 'PUT',
            body: JSON.stringify(keepNextScriptVersion ? { markdown, keep_version: true } : { markdown })
        });
        keepNextScriptVersion = false;
        savedScript = markdown;
        // Characters follow the script (issue 328): show who it added or removed, and fresh counts
        if (saved && ((saved.characters_added || []).length || (saved.characters_removed || []).length)) {
            loadCharacters(false);
        } else if (!document.getElementById('characters-pane')?.hidden) {
            renderCharacters();
        }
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

    await reloadCardsAfterSave(previousCardCount);
}

// The server stored the live script with your typing in it (issue #590):
// the draft on this device can go, and cards and characters catch up
async function liveScriptStored() {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return;
    clearScriptDraft(storyboardId);
    savedScript = editor.value;
    if (scriptSaveTimer === null) setScriptSaveState('saved');
    if (scriptSaveError) {
        scriptSaveError = false;
        updateStatusBar(parseMarkdownToScenes(editor.value).warnings);
    }
    loadCharacters();
    await reloadCardsAfterSave(cards.length);
}

async function reloadCardsAfterSave(previousCardCount) {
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

        renderFilmstrip();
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

    // Typing live, the room's text is the script (#589)
    if (typeof liveScript !== 'undefined' && liveScript.live) return;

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
    if (sidebarState.open && sidebarState.tab === 'notes') loadNotes();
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
    // The notes block (script_props.js) is the writer's, not the last shot's:
    // its lines are read as blank, so line numbers stay as they are
    const lines = markdown.split('\n');
    const notes = typeof notesBlock === 'function' ? notesBlock(lines) : null;
    if (notes) lines.fill('', notes.start, notes.end);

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
                // A `// Duration:` line overrides the length the words give (issue #16)
                currentCard.duration = currentDuration;
                currentCard.durationSet = true;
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
const NOTE_LINE = /^\/\/\s*(?:note|props?|b[- ]?roll|on[- ]screen(?: text)?|slide)\s*:/i;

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

let wsPingTimer = null;

function initializeWebSocket() {
    const token = getAuthToken(); // Use the app.js helper function
    if (!token) {
        console.warn('No token found, skipping WebSocket connection');
        return;
    }

    const wsPath = `/ws/storyboard/${storyboardId}`;

    try {
        websocket = openSocket(wsPath, token);

        websocket.onopen = () => {
            console.log('WebSocket connected');
            wsReconnectAttempts = 0;
            updateConnectionStatus(true);
            caretSent = null;
            sendPresenceHello();
            sendOwnCaret();
            openLiveScript();
        };

        websocket.onclose = (event) => {
            console.log('WebSocket disconnected:', event.code, event.reason);
            const refusal = wsRefusalReason(event.code);
            updateConnectionStatus(false, refusal);
            // Offline, the circles would be out of date, and typing saves as before
            showPresence([]);
            // Typing goes on and is sent when the line is back (issue #590)
            liveScript.offline();
            if (refusal) {
                leaveLiveScript();
                return;
            }

            // Attempt to reconnect
            if (wsReconnectAttempts < MAX_RECONNECT_ATTEMPTS) {
                wsReconnectAttempts++;
                const delay = Math.min(1000 * Math.pow(2, wsReconnectAttempts), 30000);
                console.log(`Reconnecting in ${delay}ms (attempt ${wsReconnectAttempts})`);
                setTimeout(initializeWebSocket, delay);
            } else {
                leaveLiveScript();
            }
        };

        websocket.onerror = (error) => {
            console.error('WebSocket error:', error);
        };

        websocket.onmessage = (event) => {
            handleWebSocketMessage(JSON.parse(event.data));
        };

        // Send periodic pings to keep connection alive. One timer, however
        // many times the socket reconnects (#64).
        clearInterval(wsPingTimer);
        wsPingTimer = setInterval(() => {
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
            // The circles show who: the list follows once they say hello
            updateActiveUsers(message.active_users);
            break;

        case 'user_left':
            updateActiveUsers(message.active_users);
            if (Array.isArray(message.people)) showPresence(message.people);
            break;

        case 'welcome':
            presenceSessionId = message.session_id;
            break;

        case 'presence':
            showPresence(message.people);
            break;

        case 'caret':
            moveRemoteCaret(message);
            break;

        case 'script_state':
            startLiveScript(message.text, message.version, message.epoch);
            break;

        case 'script_catchup':
            catchUpLiveScript(message);
            break;

        case 'script_saved':
            liveScript.saved(message.version);
            if (liveScript.allSaved) liveScriptStored();
            break;

        case 'edit':
            receiveLiveEdit(message);
            break;

        case 'edit_ack':
            liveScript.ack(message.id, message.version);
            break;

        case 'resync':
            resyncLiveScript(message);
            break;

        case 'edit_refused':
            // Can only view now: typing is kept as a draft, saved the old way
            keepUnsentAsDraft();
            liveScript.stop();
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

// Live status on the top bar: a small dot and a word, never colour alone.
// "Live" only matters with company, so alone it stays out of the bar (issue
// 371); Offline and a refusal always show.
let activeUserCount = 1;

function updateConnectionStatus(connected, refusal = null) {
    const statusEl = document.getElementById('ws-status');
    if (!statusEl) return;
    const state = connected ? 'live' : (refusal ? 'refused' : 'offline');
    statusEl.hidden = connected && activeUserCount <= 1;
    statusEl.className = `live-status is-${state}`;
    statusEl.textContent = connected ? 'Live' : (refusal || 'Offline');
    statusEl.title = connected ? 'Changes show for everyone as they happen'
        : (refusal ? '' : 'Not connected. Changes from other people will show when it reconnects.');
}

function updateActiveUsers(count) {
    activeUserCount = count;
    const statusEl = document.getElementById('ws-status');
    if (statusEl?.classList.contains('is-live')) statusEl.hidden = count <= 1;
}

// Who's here (issues #585, #586): this device tells the room what it is and
// what it shows, and draws the circles from the list the room sends back
let presenceSessionId = null;
let presencePeople = [];

function presenceHello() {
    return {
        type: 'hello',
        device: deviceLabel(navigator.userAgent, navigator.maxTouchPoints || 0),
        view: typeof projectView === 'string' ? projectView : 'script',
        mode: typeof isViewOnlyProject === 'function' && isViewOnlyProject(storyboard) ? 'viewing' : 'editing',
    };
}

// Sent on connecting and whenever the view changes
function sendPresenceHello() {
    if (websocket && websocket.readyState === WebSocket.OPEN) {
        websocket.send(JSON.stringify(presenceHello()));
    }
}

function showPresence(people) {
    // A caret's last move is kept across list updates, for its flag's fade
    const moved = new Map(presencePeople.map(p => [p.session_id, p.movedAt]));
    presencePeople = (Array.isArray(people) ? people : []).map(p => ({ ...p, movedAt: moved.get(p.session_id) }));
    renderPresence(document.getElementById('presence'), presencePeople, presenceSessionId, { onGoTo: goToPerson });
    refreshRemoteCarets();
}

// ---- Other people's carets in the script (issue #587) ----

let caretText = null;
let caretFadeTimer = null;

function moveRemoteCaret(message) {
    const person = presencePeople.find(p => p.session_id === message.session_id);
    if (!person) return;
    person.caret = message.start === null || message.start === undefined ? null : [message.start, message.end];
    person.movedAt = Date.now();
    refreshRemoteCarets();
    // Redraw once the flag has been still long enough to fade
    clearTimeout(caretFadeTimer);
    caretFadeTimer = setTimeout(refreshRemoteCarets, CARET_FLAG_FADE_MS + 50);
}

function remoteCaretLayer() {
    const wrapper = document.querySelector('.editor-highlight-wrapper');
    if (!wrapper) return null;
    let layer = wrapper.querySelector('.remote-carets');
    if (!layer) {
        layer = document.createElement('div');
        layer.className = 'remote-carets';
        layer.setAttribute('aria-hidden', 'true');
        wrapper.appendChild(layer);
    }
    return layer;
}

// Redraws the carets. When the script's text changed since the last draw
// (your typing, or text from the server), they move with it first.
function refreshRemoteCarets() {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return;
    const text = editor.value;
    if (caretText !== null && caretText !== text) {
        const change = scriptSplice(caretText, text);
        if (change) {
            for (const person of presencePeople) {
                if (!Array.isArray(person.caret)) continue;
                person.caret = person.caret.map(i => shiftOffset(i, change.at, change.removed.length, change.inserted.length));
            }
        }
    }
    caretText = text;
    drawRemoteCarets(remoteCaretLayer(), document.getElementById('markdown-highlight'), editor,
        presencePeople, presenceSessionId);
    markOutlinePeople();
}

// A dot in the outline on the shot or section each person is in
function markOutlinePeople() {
    const tree = document.querySelector('.script-outline');
    if (!tree) return;
    tree.querySelectorAll('.outline-person-dot').forEach(dot => dot.remove());
    const editor = document.getElementById('markdown-editor');
    if (!editor || typeof cueForEditorLine !== 'function') return;
    for (const person of caretsToDraw(presencePeople, presenceSessionId, editor.value.length)) {
        const line = editor.value.slice(0, person.caret[0]).split('\n').length - 1;
        const cue = cueForEditorLine(editor.value, line);
        if (!cue) continue;
        const row = tree.querySelector(`.outline-row[data-card-id="${cue.card_id}"]`)
            || tree.querySelector(`.outline-row:not([data-card-id])[data-scene-id="${cue.card_id}"]`);
        if (!row) continue;
        const dot = document.createElement('span');
        dot.className = `outline-person-dot is-colour-${(person.colour % 8) + 1}`;
        dot.title = `${personName(person, presencePeople, presenceSessionId)} is here`;
        dot.setAttribute('aria-hidden', 'true');
        row.appendChild(dot);
    }
}

// "Go to" in the Who's here menu: bring their caret into view
function goToPerson(person) {
    const editor = document.getElementById('markdown-editor');
    if (!editor || !Array.isArray(person.caret)) return;
    if (typeof showProjectView === 'function') showProjectView('script');
    const top = measureEditorLineTop(editor, person.caret[0]);
    editor.scrollTop = Math.max(0, top - editor.clientHeight / 3);
    syncHighlightScroll();
}

// Your own caret, sent at most every CARET_SEND_EVERY_MS
let caretSendTimer = null;
let caretSent = null;

function sendOwnCaret() {
    if (caretSendTimer !== null) return;
    caretSendTimer = setTimeout(() => {
        caretSendTimer = null;
        const editor = document.getElementById('markdown-editor');
        if (!editor || !websocket || websocket.readyState !== WebSocket.OPEN || editor.readOnly) return;
        const inEditor = document.activeElement === editor;
        const caret = inEditor ? [editor.selectionStart, editor.selectionEnd] : [null, null];
        const key = caret.join(',');
        if (key === caretSent) return;
        caretSent = key;
        websocket.send(JSON.stringify({ type: 'caret', start: caret[0], end: caret[1] }));
    }, CARET_SEND_EVERY_MS);
}

function initializeRemoteCarets() {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return;
    for (const type of ['select', 'keyup', 'mouseup', 'input', 'focus', 'blur']) {
        editor.addEventListener(type, sendOwnCaret);
    }
    document.addEventListener('selectionchange', () => {
        if (document.activeElement === editor) sendOwnCaret();
    });
    window.addEventListener('resize', refreshRemoteCarets);
}

// Cleanup WebSocket on page unload
window.addEventListener('beforeunload', () => {
    if (websocket) {
        websocket.close();
    }
});

// ============================================
// Live typing (issue #589): each change to the script goes to the room as it
// is made, and everyone else's changes come in as they make them
// ============================================

const liveScript = new LiveScript({
    send: (message) => {
        if (websocket && websocket.readyState === WebSocket.OPEN) websocket.send(JSON.stringify(message));
    },
    apply: (op) => applyLiveEdit(op),
});

// Asks the room for the script as everyone has it; someone who can only
// view still gets everyone's typing
function openLiveScript() {
    if (!document.getElementById('markdown-editor')) return;
    liveScript.send(liveScript.openMessage());
}

function startLiveScript(text, version, epoch = null) {
    const editor = document.getElementById('markdown-editor');
    if (!editor || typeof text !== 'string') return;
    const yours = editor.value;
    if (liveScript.active) {
        // Back after the room was closed or the server restarted (issue #590)
        const unsent = liveScript.unsentEdit();
        if (unsent && text === liveScript.confirmed) {
            // Nobody changed it meanwhile: your offline typing goes on top
            liveScript.start(text, version, epoch);
            liveScript.local(yours);
            return;
        }
        if (unsent) saveScriptDraft(storyboardId, yours);
        liveScript.start(text, version, epoch);
        if (yours !== text) showLiveText(editor, text);
        return;
    }
    liveScript.start(text, version, epoch);
    if (yours === text) return;
    if (scriptSavePending() && !isViewOnlyProject(storyboard)) {
        // Typing that never reached the server goes to the room on top
        liveScript.local(yours);
    } else {
        showLiveText(editor, text);
    }
}

// Your text changed (typing, a card action, Undo): send the change
function noteLiveScriptText(text) {
    if (isViewOnlyProject(storyboard)) return;
    liveScript.local(text);
}

function receiveLiveEdit(message) {
    if (message.session_id === presenceSessionId) return;
    const editor = document.getElementById('markdown-editor');
    if (!editor) return;
    // Anything you typed that has not been sent yet goes first
    noteLiveScriptText(editor.value);
    try {
        liveScript.remote(message.ops, message.version, message);
    } catch (error) {
        console.error('A live edit did not fit; asking for the script again:', error);
        liveScript.stop();
        openLiveScript();
    }
}

// Back on the line: the edits made while this device was away come in,
// and typing made offline goes out
function catchUpLiveScript(message) {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return;
    noteLiveScriptText(editor.value);
    try {
        liveScript.catchup(message.edits || [], message.base);
    } catch (error) {
        console.error('Catching up did not fit; asking for the script again:', error);
        keepUnsentAsDraft();
        liveScript.stop();
        openLiveScript();
    }
}

// Not coming back: the script saves from this device again, as it did
// before live typing, with what is on screen
function leaveLiveScript() {
    const unsent = liveScript.unsent;
    liveScript.stop();
    if (unsent && typeof scheduleScriptSave === 'function') scheduleScriptSave();
}

function keepUnsentAsDraft() {
    const editor = document.getElementById('markdown-editor');
    if (editor && liveScript.unsent) saveScriptDraft(storyboardId, editor.value);
}

// The room couldn't place an edit, or forgot this device: start again from
// its text. Typing it never got is kept as a draft to restore.
function resyncLiveScript(message) {
    const editor = document.getElementById('markdown-editor');
    if (message.text === null || message.text === undefined) {
        liveScript.stop();
        openLiveScript();
        return;
    }
    if (editor && liveScript.unsent && editor.value !== message.text) {
        saveScriptDraft(storyboardId, editor.value);
    }
    liveScript.start(message.text, message.version, message.epoch || null);
    if (editor && editor.value !== message.text) showLiveText(editor, message.text);
}

// Someone else's edit, in the editor with your caret and selection kept
function applyLiveEdit(op) {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return;
    const focused = document.activeElement === editor;
    const start = otTransformIndex(editor.selectionStart, op, true);
    const end = otTransformIndex(editor.selectionEnd, op, true);
    showLiveText(editor, otApply(editor.value, op));
    if (focused) editor.setSelectionRange(start, end);
}

function showLiveText(editor, text) {
    replaceChangedText(editor, text);
    savedScript = text;
    updateHighlight();
    scheduleScriptRender();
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
// Filmstrip
// ============================================
// Folded under the script, the storyboard is one row of small pictures in
// script order, grouped by section (issue 372). It took the place of the
// timeline band: a press on a picture moves the script and the playhead there.

const DEFAULT_SCENE_SECONDS = 5;
const DEFAULT_SHOT_SECONDS = 3;

// A scene lasts as long as its own duration or its shots together, whichever is longer
function getSceneDuration(scene) {
    const sceneDur = scene.duration || DEFAULT_SCENE_SECONDS;
    const shotsDur = (scene.shots || []).reduce((s, shot) => s + (shot.duration || DEFAULT_SHOT_SECONDS), 0);
    return Math.max(sceneDur, shotsDur);
}

function getTotalDuration(sceneList) {
    return sceneList.reduce((sum, scene) => sum + getSceneDuration(scene), 0);
}

function filmstripShotHTML(shot, number) {
    const title = shotDisplayTitle(shot) || `Shot ${number}`;
    return `<button type="button" class="filmstrip-shot${shot.pending ? ' is-pending' : ''}" data-card-id="${shot.id}" onclick="showFilmstripShot(${shot.id})" title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}">${shotThumbnailSvg(shot)}</button>`;
}

function filmstripGroupHTML(scene, index) {
    const shots = scene.shots || [];
    const title = calmCaps(scene.title) || 'Untitled';
    return `
        <div class="filmstrip-group ${sceneColourClass(index)}" role="group" aria-label="${escapeHtml(title)}">
            <button type="button" class="filmstrip-name" data-scene-id="${scene.id}" onclick="showFilmstripScene(${scene.id})" title="${escapeHtml(title)}: show it in the script">
                <span class="filmstrip-title">${escapeHtml(title)}</span>
                <span class="filmstrip-time">${formatTimecode(getSceneDuration(scene))}</span>
            </button>
            <div class="filmstrip-shots">${shots.map((shot, i) => filmstripShotHTML(shot, i + 1)).join('') || '<span class="filmstrip-none">No shots</span>'}</div>
        </div>`;
}

function renderFilmstrip() {
    renderTimeRail();
    renderScriptOutline();
    const strip = document.getElementById('filmstrip');
    if (!strip) return;
    if (!scenes || scenes.length === 0) {
        strip.innerHTML = '<p class="filmstrip-empty">No shots yet. Each ### heading in the script becomes a section with its shots.</p>';
        return;
    }
    const left = strip.scrollLeft;
    strip.innerHTML = scenes.map(filmstripGroupHTML).join('');
    strip.scrollLeft = left;
    updateStoryboardShotHighlight();
}

// ============================================
// Time rail
// ============================================
// The timeline, kept quiet: a 6px rail under the script with each section as
// wide as its share of the planned time, and a tick at the playhead. Pointed
// at or focused it grows into a band with the sections' names and times and
// the total. A touch screen cannot point, so there a tap opens it, a tap on a
// section goes there and closes it, and a tap elsewhere closes it.

function renderTimeRail() {
    const rail = document.getElementById('time-rail');
    const parts = document.getElementById('time-rail-parts');
    if (!rail || !parts) return;
    if (!scenes || scenes.length === 0) {
        rail.hidden = true;
        rail.classList.remove('is-open');
        parts.innerHTML = '';
        return;
    }
    const focused = document.activeElement?.closest?.('.time-rail-part')?.dataset.sceneId;
    parts.innerHTML = scenes.map((scene, index) => {
        const title = escapeHtml(calmCaps(scene.title) || 'Untitled');
        const time = formatTimecode(getSceneDuration(scene));
        return `<button type="button" class="time-rail-part ${sceneColourClass(index)}" data-scene-id="${scene.id}" tabindex="${index === 0 ? 0 : -1}" title="${title} (${time})"><span class="time-rail-name">${title}</span> <span class="time-rail-time">${time}</span></button>`;
    }).join('') + '<span class="time-rail-playhead" id="time-rail-playhead" aria-hidden="true"></span>';
    // As wide as its share of the time
    parts.querySelectorAll('.time-rail-part').forEach((part, index) => {
        part.style.flexGrow = String(getSceneDuration(scenes[index]));
    });
    document.getElementById('time-rail-total').textContent = formatTimecode(getTotalDuration(scenes));
    rail.hidden = false;
    if (focused) focusTimeRailPart(parts.querySelector(`.time-rail-part[data-scene-id="${focused}"]`));
    updateTimeRailPlayhead();
}

function updateTimeRailPlayhead() {
    const tick = document.getElementById('time-rail-playhead');
    if (!tick) return;
    const total = getTotalDuration(scenes);
    const seconds = cueTimelineSeconds(ensurePlayheadCue(), scenes);
    tick.hidden = seconds === null || !total;
    if (!tick.hidden) tick.style.left = `${(100 * seconds / total).toFixed(2)}%`;
}

function timeRailNeedsTap() {
    return typeof window.matchMedia === 'function' && window.matchMedia('(hover: none)').matches;
}

// One part is in the Tab order; the arrow keys move along the rail
function focusTimeRailPart(part) {
    if (!part) return;
    part.parentElement.querySelectorAll('.time-rail-part').forEach(p => { p.tabIndex = p === part ? 0 : -1; });
    part.focus();
}

function onTimeRailClick(event) {
    const rail = event.currentTarget;
    if (timeRailNeedsTap() && !rail.classList.contains('is-open')) {
        rail.classList.add('is-open');
        return;
    }
    const part = event.target.closest('.time-rail-part');
    if (!part) return;
    showFilmstripScene(Number(part.dataset.sceneId));
    if (timeRailNeedsTap()) rail.classList.remove('is-open');
}

function onTimeRailKeydown(event) {
    const part = event.target.closest('.time-rail-part');
    if (!part) return;
    if (event.key === 'Escape') {
        event.currentTarget.classList.remove('is-open');
        part.blur();
        return;
    }
    const all = [...part.parentElement.querySelectorAll('.time-rail-part')];
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    let next;
    if (step) next = all[all.indexOf(part) + step];
    else if (event.key === 'Home') next = all[0];
    else if (event.key === 'End') next = all[all.length - 1];
    else return;
    event.preventDefault();
    focusTimeRailPart(next);
}

function initTimeRail() {
    const rail = document.getElementById('time-rail');
    if (!rail) return;
    rail.addEventListener('click', onTimeRailClick);
    rail.addEventListener('keydown', onTimeRailKeydown);
    // A tap anywhere else closes a rail a tap opened
    document.addEventListener('pointerdown', (event) => {
        if (!rail.contains(event.target)) rail.classList.remove('is-open');
    });
}

// A press on a picture: the script goes to that shot, and so does the playhead
function showFilmstripShot(cardId) {
    showShotInScript(cardId);
}

function showFilmstripScene(sceneId) {
    movePlayhead({ card_id: sceneId, line: -1 });
    scrollMarkdownToScene(sceneId);
}

// ============================================
// Card-to-Markdown Scroll
// ============================================

function handleShotCardClick(event, cardId) {
    if (event.target.closest('.shot-card-overlay') || event.target.closest('.shot-card-insert')
        || event.target.closest('.shot-card-menu')) return;
    showShotInScript(cardId);
}

// Clicking a shot, on its card or in the filmstrip, shows it in the script:
// the highlight moves to the shot and the script scrolls to its line
function showShotInScript(cardId) {
    movePlayhead({ card_id: cardId, line: -1 });
    scrollMarkdownToCard(cardId);
}

// The card's own line in the script. Shots are found by their place, not by
// their words: a script often has several "! SHOT" lines, and searching for
// the words always found the first.
function scrollMarkdownToCard(cardId) {
    const card = cards.find(c => c.id === cardId);
    if (!card) return;

    if (!scriptIsOnShow()) return;

    const editor = document.getElementById('markdown-editor');
    if (!editor) return;

    const lineIndex = editorLineForCue({ card_id: cardId, line: -1 }, editor.value);
    if (lineIndex === -1) return;

    scrollEditorToLine(editor, lineIndex);
}

function scrollMarkdownToScene(sceneId) {
    const scene = scenes.find(s => s.id === sceneId);
    if (!scene) return;

    if (!scriptIsOnShow()) return;

    const editor = document.getElementById('markdown-editor');
    if (!editor) return;

    // By its place, so two sections with one name each scroll to their own heading
    const lineIndex = editorLineForCue({ card_id: sceneId, line: -1 }, editor.value);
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

    // On a phone or tablet focusing would open the keyboard and fold the sheet.
    // Focus first and without its own scroll: focusing a textarea scrolls back
    // to its old caret, which undid the scroll below on the first click (#666)
    if (!isNarrowSheet()) {
        editor.focus({ preventScroll: true });
        editor.setSelectionRange(charOffset, lineEnd);
    }

    editor.scrollTop = Math.max(0, pixelTop - (editorHeight / 3));

    // Sync highlight backdrop scroll
    syncHighlightScroll();

    flashEditorLine(editor, pixelTop - editor.scrollTop, lineHeight);
}

// Measure the pixel Y offset of a character position in the textarea,
// accounting for word wrap at the current width.
function measureEditorLineTop(editor, charOffset) {
    if (editor.cmView) return scriptCmLineTop(editor, charOffset);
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
    mirror.style.letterSpacing = cs.letterSpacing;
    mirror.style.tabSize = cs.tabSize;
    mirror.style.width = editor.clientWidth + 'px';

    // Insert text up to the target position, plus a marker as tall as a row
    // and pinned to the top of it: an inline marker's top is where its font
    // starts, half the leading below the row (#582)
    const textBefore = editor.value.substring(0, charOffset);
    const marker = document.createElement('span');
    marker.className = 'editor-measure-marker';
    marker.style.height = cs.lineHeight;
    marker.textContent = '\u200b'; // zero-width space

    mirror.textContent = '';
    mirror.appendChild(document.createTextNode(textBefore));
    mirror.appendChild(marker);

    const top = marker.offsetTop;

    return top;
}

// A press on a shot or scene finds its lines only while the script is on show:
// in the Storyboard view the press stays with the shots
function scriptIsOnShow() {
    return projectView === 'script';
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
// card's markdown_content, or -1 for the card's heading. It shows as a
// highlighted row in the markdown editor, a highlighted shot in the storyboard
// and an outlined picture in the filmstrip. Clicking a row or a filmstrip
// picture moves it; an open teleprompter follows it, and moves it as it
// scrolls (it reports the line at the top of its screen).

let playheadCue = null;
let cueLineCache = { cue: null, markdown: null, cards: null, line: -1 }; // skips re-parsing on scroll
let highlightedShotCardId = null;

// Move the playhead to a cue. A null cue (the last teleprompter closed) leaves
// it where it is.
function setPlayheadCue(cue) {
    if (!cue) return;
    playheadCue = cue;
    updateTimeRailPlayhead();
    updateScriptOutlineCurrent();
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

function editorCaretLine(editor) {
    return editor.value.slice(0, editor.selectionStart).split('\n').length - 1;
}

// Clicking a row in the editor moves the playhead there
function handleEditorClick() {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return;
    movePlayhead(cueForEditorLine(editor.value, editorCaretLine(editor)));
    updateEditorCueLine();
}

// The playhead and the highlighted row follow the caret as you type or move
// it with the keys, so a new line is highlighted where you are writing (#582).
// Once per frame, as the caret moves on every key.
let caretFollowFrame = null;
function followEditorCaret() {
    const editor = document.getElementById('markdown-editor');
    if (!editor || document.activeElement !== editor || caretFollowFrame !== null) return;
    caretFollowFrame = requestAnimationFrame(() => {
        caretFollowFrame = null;
        if (document.activeElement === editor) handleEditorClick();
    });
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

// Highlight the playhead's shot (or scene marker, for a scene heading) in the
// storyboard and in the filmstrip. A scene heading also fills its whole
// section with the playhead colour, so the section stands out, not just its
// name. With autoScroll, bring it to the middle when the playhead reaches a
// new card: along the filmstrip while the sheet is folded, in the storyboard
// otherwise.
function updateStoryboardShotHighlight(autoScroll = false) {
    document.querySelectorAll('.playhead-current').forEach(el => {
        el.classList.remove('playhead-current');
        el.removeAttribute('aria-current');
    });
    document.querySelectorAll('.playhead-section').forEach(el => el.classList.remove('playhead-section'));
    const cue = ensurePlayheadCue();
    if (!cue) return;
    const frame = document.querySelector(`.filmstrip-shot[data-card-id="${cue.card_id}"]`)
        || document.querySelector(`.filmstrip-name[data-scene-id="${cue.card_id}"]`);
    if (frame) {
        frame.classList.add('playhead-current');
        frame.setAttribute('aria-current', 'true');
    }
    const el = document.querySelector(`.shot-card[data-card-id="${cue.card_id}"]`)
        || document.querySelector(`.scene-marker[data-scene-id="${cue.card_id}"]`);
    if (el) el.classList.add('playhead-current');
    // A section heading: the whole section is what is chosen
    const frameSection = frame?.classList.contains('filmstrip-name') ? frame.closest('.filmstrip-group') : null;
    const cardSection = el?.classList.contains('scene-marker') ? el.closest('.scene-group') : null;
    frameSection?.classList.add('playhead-section');
    cardSection?.classList.add('playhead-section');
    const folded = document.getElementById('workspace')?.dataset.sheet === 'min';
    const target = folded ? (frameSection || frame) : (cardSection || el);
    if (autoScroll && target && highlightedShotCardId !== cue.card_id) scrollToMiddle(target);
    highlightedShotCardId = cue.card_id;
}

// Where a sideways line should scroll to put an item in its middle. An item
// wider than the line (a long section) starts near its left edge instead, so
// its name and first shots show rather than its middle.
const MIDDLE_SCROLL_EDGE = 24;

function middleScrollLeft(scrollLeft, lineLeft, lineWidth, itemLeft, itemWidth) {
    if (itemWidth > lineWidth - MIDDLE_SCROLL_EDGE * 2) {
        return Math.max(0, scrollLeft + itemLeft - lineLeft - MIDDLE_SCROLL_EDGE);
    }
    return Math.max(0, scrollLeft + (itemLeft + itemWidth / 2) - (lineLeft + lineWidth / 2));
}

// The filmstrip and the shots under the script scroll sideways: the item goes
// to the middle of the line. Wrapped (or in the Storyboard view) the shots
// scroll up and down, and the item only comes into view.
function scrollToMiddle(target) {
    const line = target.closest('.filmstrip, .swimlanes-container');
    const sideways = line && line.scrollWidth > line.clientWidth
        && getComputedStyle(line).overflowX !== 'visible';
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const behavior = reduce ? 'auto' : 'smooth';
    if (!sideways) {
        target.scrollIntoView?.({ behavior, block: 'nearest', inline: 'nearest' });
        return;
    }
    const box = line.getBoundingClientRect();
    const item = target.getBoundingClientRect();
    line.scrollTo({ left: middleScrollLeft(line.scrollLeft, box.left, box.width, item.left, item.width), behavior });
}

// The layer the highlighted row is drawn in: the one that scrolls with the
// script's text, so the row moves with its line as you scroll rather than a
// frame or more behind it. The new editor's scroller scrolls by itself; under
// the textarea it is the highlight that draws the text.
function editorCueLayer(editor) {
    if (editor.cmView) return editor.cmView.scrollDOM;
    return document.getElementById('markdown-highlight')
        || editor.closest('.editor-highlight-wrapper');
}

// Highlight the cued row in the editor. With autoScroll, bring it into view
// unless the user is typing in the editor.
function updateEditorCueLine(autoScroll = false) {
    const editor = document.getElementById('markdown-editor');
    const wrapper = editor && editor.closest('.editor-highlight-wrapper');
    if (!wrapper) return;
    const layer = editorCueLayer(editor);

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
    // While you write, the row is the caret's own, blank or not; the playhead
    // stays on the script line it stands for
    const lineIndex = document.activeElement === editor ? editorCaretLine(editor) : cueLineCache.line;
    if (lineIndex === -1) {
        if (band) band.hidden = true;
        return;
    }
    if (!band) {
        band = document.createElement('div');
        band.className = 'editor-teleprompter-line';
        band.title = 'Playhead';
    }
    // First in its layer, behind the text, so the row stays readable
    if (layer.firstChild !== band) layer.insertBefore(band, layer.firstChild);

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

    // Placed in the script's own coordinates: its layer scrolls it
    band.style.top = top + 'px';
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
async function loadCharacters() {
    try {
        const response = await apiRequest(`/api/storyboards/${storyboardId}/characters`);
        characters = (response.characters || []).filter(c => !pendingCharacterDeletes.has(c.id));
        renderCharacters();
    } catch (error) {
        console.error('Failed to load characters:', error);
        showFlashMessage("Couldn't load the characters. Check your connection and try again.", 'danger');
    }
}

// Who the script names and where (issue 328): shots and speaking time for
// each character, read with the same rules the server uses to add them
function characterStats() {
    const editor = document.getElementById('markdown-editor');
    const script = editor ? editor.value : (savedScript || '');
    const known = characters.flatMap(c => [c.name, ...(c.aliases || [])]);
    const found = findCharacters(script, { actionCapitals: writingStyle() === 'film', known });
    const byKey = new Map(found.map(f => [f.key, f]));
    const totalShots = (script.match(/^\s*!\s*\S/gm) || []).length;
    const stats = new Map(characters.map(c => {
        const keys = [c.name, ...(c.aliases || [])].map(characterKey);
        const mine = keys.map(k => byKey.get(k)).filter(Boolean);
        const shots = new Set(mine.flatMap(f => f.shots));
        const words = mine.reduce((sum, f) => sum + f.words, 0);
        return [c.id, { shots: shots.size, seconds: speakingSeconds(words), speaks: mine.some(f => f.speaks) }];
    }));
    return { stats, totalShots };
}

function characterStatsText({ shots, seconds }) {
    if (!shots) return 'Not in a shot yet';
    return `${countOf(shots, 'shot')}${seconds ? ` · ${formatDuration(seconds)} speaking` : ''}`;
}

// "Kev speaks in every shot" when one person does all the talking
function charactersSummaryText(stats, totalShots) {
    const speakers = characters.filter(c => stats.get(c.id)?.speaks);
    if (speakers.length !== 1 || !totalShots) return '';
    const { shots } = stats.get(speakers[0].id);
    return shots >= totalShots
        ? `${speakers[0].name} speaks in every shot.`
        : `${speakers[0].name} is the only one who speaks, in ${shots} of ${countOf(totalShots, 'shot')}.`;
}

// Render characters list
function renderCharacters() {
    const listEl = document.getElementById('characters-list');
    const emptyEl = document.getElementById('characters-empty');
    const summaryEl = document.getElementById('characters-summary');

    if (characters.length === 0) {
        listEl.innerHTML = '';
        emptyEl.hidden = false;
        if (summaryEl) summaryEl.hidden = true;
        return;
    }

    emptyEl.hidden = true;
    const { stats, totalShots } = characterStats();
    if (summaryEl) {
        summaryEl.textContent = charactersSummaryText(stats, totalShots);
        summaryEl.hidden = !summaryEl.textContent;
    }
    listEl.innerHTML = characters.map(char => createCharacterItemHTML(char, stats.get(char.id))).join('');
}

// Create character item HTML
function createCharacterItemHTML(character, stats = { shots: 0, seconds: 0 }) {
    const initials = character.name.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2);
    const description = character.description ? `<div class="character-description">${escapeHtml(character.description)}</div>` : '';
    const aliases = (character.aliases || []).length ? ` <span class="character-aliases">also ${escapeHtml(character.aliases.join(', '))}</span>` : '';

    return `
        <div class="character-item" onclick="editCharacterModal(${character.id})">
            <div class="character-avatar">${escapeHtml(initials)}</div>
            <div class="character-info">
                <div class="character-name">${escapeHtml(character.name)}${aliases}</div>
                <div class="character-stats">${characterStatsText(stats)}</div>
                ${description}
            </div>
        </div>
    `;
}

// Merge the character open in the editor into another (issue 355)
async function mergeCharacter() {
    const characterId = Number(document.getElementById('edit-character-id').value);
    const intoId = Number(document.getElementById('merge-character-into').value);
    if (!characterId || !intoId) {
        showFlashMessage('Choose who to merge with first.', 'warning');
        return;
    }
    const source = characters.find(c => c.id === characterId);
    const target = characters.find(c => c.id === intoId);
    try {
        await apiRequest(`/api/storyboards/${storyboardId}/characters/${characterId}/merge`, {
            method: 'POST',
            body: JSON.stringify({ into_id: intoId }),
        });
        bootstrap.Modal.getInstance(document.getElementById('characterEditorModal'))?.hide();
        showFlashMessage(`${source ? source.name : 'They'} and ${target ? target.name : 'the other'} are now one, as ${target ? target.name : 'one name'}.`, 'success');
        await loadCharacters(false);
    } catch (error) {
        console.error('Failed to merge characters:', error);
        showFlashMessage("Couldn't merge them. Check your connection and try again.", 'danger');
    }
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
    const mergeSelect = document.getElementById('merge-character-into');
    if (mergeSelect) {
        const others = characters.filter(c => c.id !== character.id);
        mergeSelect.innerHTML = '<option value="">Choose who this is…</option>'
            + others.map(c => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('');
        document.getElementById('merge-character-field').hidden = others.length === 0;
    }

    bootstrap.Modal.getOrCreateInstance(document.getElementById('characterEditorModal')).show();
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
            body: `${name} speaks in ${uses === 1 ? '1 shot' : `${uses} shots`}. Those lines stay in the script, so ${name} comes back on the next save while the script still has them.`,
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
// Script PDF Pane Management
// ============================================

let scriptPdfBlob = null;
let scriptPdfUrl = null;
// Counts renders, so a slow one that is overtaken does not replace a newer PDF
let scriptRenderSeq = 0;

// The PDF as a screenplay or as two columns, picture beside sound (#367).
// Two-column is the usual read for a YouTube script, so it is that style's
// default; a choice made on a project is remembered for it on this device.
const SCRIPT_LAYOUT_KEY = 'filmcolab.scriptLayout.';

function scriptLayout() {
    let chosen = null;
    try {
        chosen = localStorage.getItem(SCRIPT_LAYOUT_KEY + storyboardId);
    } catch (error) {
        // Storage is off: go by the writing style
    }
    if (chosen === 'av' || chosen === 'screenplay') return chosen;
    return writingStyle() === 'youtube' ? 'av' : 'screenplay';
}

function showScriptLayout() {
    const layout = scriptLayout();
    for (const name of ['screenplay', 'av']) {
        const button = document.getElementById(`script-layout-${name}`);
        if (!button) continue;
        button.classList.toggle('active', name === layout);
        button.setAttribute('aria-pressed', String(name === layout));
    }
}

function setScriptLayout(layout) {
    try {
        localStorage.setItem(SCRIPT_LAYOUT_KEY + storyboardId, layout === 'av' ? 'av' : 'screenplay');
    } catch (error) {
        // Storage is off: the choice lasts until the page is left
    }
    showScriptLayout();
    renderScript();
}

// Render script to PDF. The Render button calls this, and so does opening the
// PDF tab (quiet: an empty script then shows the empty state without a warning).
async function renderScript({ quiet = false } = {}) {
    const seq = ++scriptRenderSeq;
    const loadingEl = document.getElementById('script-loading');
    const emptyEl = document.getElementById('script-empty');
    const frameEl = document.getElementById('script-pdf-frame');
    const renderBtn = document.getElementById('render-script-btn');
    const downloadBtn = document.getElementById('download-script-btn');

    const layout = scriptLayout();
    showScriptLayout();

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
                use_vector: true,
                layout,
                words_per_minute: Math.min(400, Math.max(60, Math.round(Number(storyboard?.words_per_minute) || 150)))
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
    a.download = `${storyboard?.title || 'script'}${scriptLayout() === 'av' ? ' (two-column)' : ''}.pdf`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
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
    'breakdown': 'Breakdown',
    'byscene': 'What each scene needs',
    'bring': 'Everything to bring',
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


// The Breakdown list's code (issue #359) is fetched when the list is first
// chosen, so the project page does not pay for it on every visit
const BREAKDOWN_SCRIPTS = ['breakdown_words.js', 'breakdown_names.js', 'breakdown_scan.js', 'breakdown.js', 'breakdown_panel.js'];
let breakdownScriptsLoading = null;
function loadBreakdownScripts() {
    if (typeof loadBreakdown === 'function') return Promise.resolve();
    if (!breakdownScriptsLoading) {
        const version = document.querySelector('#list-type-select option[value="breakdown"]')?.dataset.version || '';
        breakdownScriptsLoading = BREAKDOWN_SCRIPTS.reduce((before, name) => before.then(() => new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = `/static/js/${name}?v=${encodeURIComponent(version)}`;
            script.onload = resolve;
            script.onerror = () => reject(new Error(`${name} did not load`));
            document.head.append(script);
        })), Promise.resolve()).catch(error => {
            breakdownScriptsLoading = null; // let the next ask try again
            throw error;
        });
    }
    return breakdownScriptsLoading;
}

async function loadSelectedList({ quiet = false } = {}) {
    const select = document.getElementById('list-type-select');
    // Presenters is the Characters panel under its YouTube name (issue 374):
    // picking it opens that panel and leaves the list that was showing
    if (select.value === 'presenters') {
        select.value = currentListType || '';
        openSidebarTab('characters');
        return;
    }
    const listType = select.value;

    // The breakdown is worked out in the browser (issue #359, breakdown_panel.js)
    if (listType === 'breakdown') {
        currentListType = listType;
        document.getElementById('download-list-btn').disabled = true;
        if (!quiet) {
            document.getElementById('lists-loading').hidden = false;
            document.getElementById('lists-content').innerHTML = '';
        }
        try {
            await loadBreakdownScripts();
        } catch (error) {
            console.error('Failed to load the breakdown:', error);
            document.getElementById('lists-loading').hidden = true;
            document.getElementById('lists-content').innerHTML = `
                <div class="alert alert-danger m-2">
                    <i class="bi bi-exclamation-triangle" aria-hidden="true"></i> Couldn't load the breakdown. Check your connection and try again.
                </div>`;
            return;
        }
        if (currentListType !== listType) return;
        initBreakdownPanel();
        await loadBreakdown({ quiet });
        return;
    }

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



// The Notes panel (issue #27) shows and edits the script's `// Notes` block
// (script_props.js), so notes travel with the script: versions, undo, export.
// The panel follows the script as it changes, except while you type in it.
function loadNotes() {
    const textarea = document.getElementById('notes-textarea');
    const editor = document.getElementById('markdown-editor');
    if (!textarea || !editor) return;
    // Until the script has loaded there is nothing to show or write to
    textarea.disabled = savedScript === null;
    if (savedScript === null) return;
    if (moveOldNotesIntoScript(editor)) return;
    if (document.activeElement !== textarea) textarea.value = scriptNotes(editor.value);
}

// Notes typed before #27 were kept on the project, outside the script. The
// first time an editor opens the project they move into the script's notes.
function moveOldNotesIntoScript(editor) {
    const old = storyboard && (storyboard.notes || '').trim();
    if (!old || isViewOnlyProject(storyboard)) return false;
    storyboard.notes = null;
    const inScript = scriptNotes(editor.value);
    setScriptNotes(inScript ? `${inScript}\n\n${old}` : old);
    apiRequest(`/api/storyboards/${storyboardId}`, { method: 'PUT', body: JSON.stringify({ notes: '' }) })
        .catch(error => console.error('Failed to clear the old notes:', error));
    document.getElementById('notes-textarea').value = scriptNotes(editor.value);
    return true;
}

// Writes the notes into the script without moving the caret or the view in
// the editor, then saves it as typing there would
function setScriptNotes(notes) {
    const editor = document.getElementById('markdown-editor');
    if (!editor || savedScript === null || isViewOnlyProject(storyboard)) return false;
    const old = editor.value;
    const text = withScriptNotes(old, notes);
    if (text === old) return false;
    let start = 0;
    while (start < old.length && start < text.length && old[start] === text[start]) start++;
    let oldEnd = old.length;
    let newEnd = text.length;
    while (oldEnd > start && newEnd > start && old[oldEnd - 1] === text[newEnd - 1]) {
        oldEnd--;
        newEnd--;
    }
    const { scrollTop, scrollHeight } = editor;
    editor.setRangeText(text.slice(start, newEnd), start, oldEnd, 'preserve');
    // Lines added above what you were reading push it down; keep it in view
    if (start < editor.selectionStart) editor.scrollTop = scrollTop + (editor.scrollHeight - scrollHeight);
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
}

function initializeNotesSave() {
    const textarea = document.getElementById('notes-textarea');
    if (!textarea) return;
    textarea.addEventListener('input', () => setScriptNotes(textarea.value));
    // Typing in the script, or someone else's change, shows here
    document.getElementById('markdown-editor')?.addEventListener('input', () => {
        if (document.activeElement !== textarea) loadNotes();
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
    // The column beside the script on a wide screen, the sheet's tab otherwise
    Promise.resolve(commentsOnShow() ? null : openSidebarTab('comments')).then(() => {
        activeCommentId = null;
        setActiveComment(id);
    });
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
    if (commentsInColumn()) {
        layoutCommentsColumn();
    } else if (id !== null) {
        document.querySelector(`.comment-thread[data-comment-id="${id}"]`)
            ?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    }
}

// Whether the person can see the threads now, in the column or in the sheet
function commentsOnShow() {
    return commentsInColumn() || (sidebarState.open && sidebarState.tab === 'comments');
}

// Whether the threads are in the column beside the script (comments_column.js) and not in the sheet
function commentsInColumn() {
    return typeof layoutCommentsColumn === 'function' && typeof commentsColumnMounted === 'function' && commentsColumnMounted();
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

    if (typeof updateSheetTabs === 'function') updateSheetTabs();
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
    renderCommentsAskAll();
    noteCommentsChanged();
}

// Tell the column beside the script (comments_column.js) that the threads
// changed. Its code is fetched when there is first something for it to draw:
// a count beside a line of the script.
function noteCommentsChanged() {
    if (typeof commentsChanged === 'function') {
        commentsChanged();
        return;
    }
    if (typeof loadCommentsColumn !== 'function' || typeof commentsUseColumn !== 'function' || !commentsUseColumn()) return;
    const pinned = comments.some(thread => !thread.resolved && (commentPlacements.get(thread.id) || {}).range);
    if (pinned) loadCommentsColumn().then(() => commentsChanged()).catch(error => console.error(error));
}

// ---- The AI coach in a thread: it answers the comment, on the asker's own AI account ----

const commentsAsking = new Set();   // threads the coach is answering now

function canAskCoachAboutComments() {
    return !(typeof storyboard !== 'undefined' && typeof isViewOnlyProject === 'function' && isViewOnlyProject(storyboard));
}

// Open threads the coach has not had the last word on
function commentsToAskAbout() {
    return comments.filter(thread => !thread.resolved && !((thread.replies || []).at(-1) || {}).ai_model);
}

function renderCommentsAskAll() {
    const button = document.getElementById('comments-ask-all');
    if (!button) return;
    const count = canAskCoachAboutComments() ? commentsToAskAbout().length : 0;
    button.hidden = count < 2;
    button.disabled = commentsAsking.size > 0;
    button.querySelector('span').textContent = `Ask about all ${count}`;
}

// Has the coach answer one thread. Returns whether it did.
async function askCoachAboutComment(threadId, { quiet = false } = {}) {
    if (commentsAsking.has(threadId)) return false;
    commentsAsking.add(threadId);
    renderComments();
    let answered = false;
    try {
        // The coach reads the saved script, so typing still waiting goes first
        if (typeof flushScriptSave === 'function') await flushScriptSave();
        const thread = await apiRequest(`/api/storyboards/${storyboardId}/comments/${threadId}/ask-coach`, { method: 'POST' });
        const index = comments.findIndex(t => t.id === threadId);
        if (thread && index !== -1) comments[index] = thread;
        answered = true;
    } catch (error) {
        if (!quiet) showFlashMessage(error.message || "Couldn't reach the AI coach. Check your connection and try again.", 'danger');
        else throw error;
    } finally {
        commentsAsking.delete(threadId);
        renderComments();
    }
    return answered;
}

// One answer after another, so a problem with the key stops the rest
async function askCoachAboutAllComments() {
    const threads = commentsToAskAbout();
    if (!threads.length) return;
    const go = await askConfirm({
        title: `Ask the AI coach about ${threads.length} comments?`,
        body: 'Each answer is written on your own AI account, about a cent a comment. Nothing in your script changes unless you use a rewrite.',
        confirmLabel: 'Ask',
        danger: false,
    });
    if (!go) return;
    let done = 0;
    try {
        for (const thread of threads) {
            await askCoachAboutComment(thread.id, { quiet: true });
            done += 1;
        }
    } catch (error) {
        const so = done ? `Answered ${done} of ${threads.length}. ` : '';
        showFlashMessage(so + (error.message || "Couldn't reach the AI coach. Check your connection and try again."), 'danger');
    }
}

// Writes the coach's rewrite over the words the thread is pinned to, then resolves the thread
async function useCoachSuggestion(threadId, replyId) {
    const thread = comments.find(t => t.id === threadId);
    const reply = thread && (thread.replies || []).find(r => r.id === replyId);
    const placed = commentPlacements.get(threadId);
    const editor = document.getElementById('markdown-editor');
    if (!reply || !reply.suggestion || !editor || !placed || !placed.range || placed.status !== 'ok') return;
    editor.focus();
    // As typed, so the editor's undo, save and pins follow it
    if (!insertEditorText(editor, placed.range.from, placed.range.to, reply.suggestion)) {
        editor.dispatchEvent(new Event('input', { bubbles: true }));
    }
    await setCommentResolved(threadId, true);
    showFlashMessage('Used the rewrite and resolved the comment. Undo puts your words back.', 'success');
}

// A reply the coach wrote: its answer, its rewrite and whose account it ran on
function createCoachReplyHTML(reply, thread) {
    const placed = commentPlacements.get(thread.id);
    const usable = reply.suggestion && !thread.resolved && canAskCoachAboutComments();
    const fits = placed && placed.range && placed.status === 'ok';
    const use = !usable ? '' : fits
        ? `<button type="button" class="btn btn-light" onclick="useCoachSuggestion(${thread.id}, ${reply.id})">Use this</button>`
        : '<span class="comment-coach-by">The words have changed since, so this can\'t be dropped in.</span>';
    return `
        <div class="comment-item comment-coach" data-comment-item-id="${reply.id}">
            <div class="comment-header">
                <span class="comment-author"><i class="fc-icon-ai" aria-hidden="true"></i> AI coach</span>
                <span class="comment-time">${formatRelativeTime(reply.created_at)}</span>
            </div>
            <div class="comment-content">${escapeHtml(reply.content)}</div>
            ${reply.suggestion ? `<div class="comment-try"><b>Try</b>${escapeHtml(reply.suggestion)}</div>` : ''}
            ${use ? `<div class="comment-coach-actions">${use}</div>` : ''}
            <p class="comment-coach-by">${escapeHtml(reply.ai_model)} · asked by ${escapeHtml(reply.username)}</p>
            <div class="comment-actions">
                <button class="btn btn-link text-muted p-0" onclick="deleteComment(${reply.id})" title="Delete" aria-label="Delete the AI coach's reply">
                    <i class="bi bi-trash"></i>
                </button>
            </div>
        </div>
    `;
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
    const replies = (thread.replies || []).map(reply => (reply.ai_model
        ? createCoachReplyHTML(reply, thread) : createCommentItemHTML(reply))).join('');
    const asking = commentsAsking.has(thread.id);
    const asked = (thread.replies || []).some(reply => reply.ai_model);
    const askCoach = thread.resolved || !canAskCoachAboutComments() ? '' : `
        <button type="button" class="btn btn-light comment-ask-coach" onclick="askCoachAboutComment(${thread.id})"${asking ? ' disabled' : ''}>
            <i class="fc-icon-ai" aria-hidden="true"></i> ${asked ? 'Ask again' : 'Ask AI coach'}
        </button>`;
    const busy = !asking ? '' : `
        <p class="comment-coach-busy" role="status"><span class="spinner-border spinner-border-sm" aria-hidden="true"></span>
            The AI coach is reading this part of your script…</p>`;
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
            ${busy}
            ${resolvedNote}
            <div class="comment-thread-actions">
                ${replyForm}
                ${askCoach}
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

// A quick note put in the script (issue #456): show the script with it
document.addEventListener('filmcolab:script-changed', () => updateMarkdownFromCards({ force: true }));
// Slides for Keynote in the tools menu (issue 448): the download code is only
// fetched when asked for, so the project page loads no more than before
const SLIDES_SCRIPT_VERSION = new URLSearchParams((document.currentScript?.src || '').split('?')[1] || '').get('v') || '';

// Download as notes (issue #462): fetched only when asked for, like the slides
function downloadNotesFolder() {
    if (typeof downloadProjectNotes === 'function') return downloadProjectNotes();
    const script = document.createElement('script');
    script.src = `/static/js/project_download.js${SLIDES_SCRIPT_VERSION ? `?v=${SLIDES_SCRIPT_VERSION}` : ''}`;
    script.onload = () => downloadProjectNotes();
    script.onerror = () => showFlashMessage('Couldn\'t download the notes. Check your connection and try again.', 'danger');
    document.body.appendChild(script);
}

function downloadProjectSlides() {
    if (typeof downloadSlidesKeynote === 'function') return downloadSlidesKeynote(storyboardId);
    const script = document.createElement('script');
    script.src = `/static/js/slides_download.js${SLIDES_SCRIPT_VERSION ? `?v=${SLIDES_SCRIPT_VERSION}` : ''}`;
    script.onload = () => downloadSlidesKeynote(storyboardId);
    script.onerror = () => showFlashMessage('Couldn\'t download the slides. Check your connection and try again.', 'danger');
    document.body.appendChild(script);
}
