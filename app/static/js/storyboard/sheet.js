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
