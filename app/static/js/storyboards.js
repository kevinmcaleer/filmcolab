// Storyboards list page

// Check authentication
if (!requireAuth()) {
    throw new Error('Not authenticated');
}

let storyboards = [];
let showArchived = false;
// What is typed in Find a project; empty lets every project through (issue #483)
let projectFind = '';

// Load storyboards on page load
document.addEventListener('DOMContentLoaded', async () => {
    readFolderPrefs();
    applyFolderPanelState();
    setupFolderDragAndDrop();
    // A project starts loading while the pointer is still on its tile (issue #471)
    warmProjectsOnHover(document.getElementById('storyboards-container'));
    await loadStoryboards();
    // A link to /storyboards/new opens the tile
    if (window.location.pathname === '/storyboards/new') startNewProject();
});

// The chooser builds its folder tree from one page of every project
const PROJECTS_PAGE_SIZE = 100;

// The list as the server last sent it, kept so the next visit can draw the
// tiles before the server answers (issue #470). It belongs to one login: a
// new login, or logging out, drops it.
const PROJECTS_CACHE_KEY = 'filmcolab.projects';

function projectsCacheOwner() {
    return (getAuthToken() || '').slice(-16);
}

function readProjectsCache() {
    try {
        const kept = JSON.parse(localStorage.getItem(PROJECTS_CACHE_KEY));
        return kept && kept.owner === projectsCacheOwner() && Array.isArray(kept.storyboards) ? kept : null;
    } catch (error) {
        return null;
    }
}

function saveProjectsCache(list) {
    try {
        localStorage.setItem(PROJECTS_CACHE_KEY, JSON.stringify({ owner: projectsCacheOwner(), ...list }));
    } catch (error) {
        // No room, or storage is off: the next visit waits for the server as before
    }
}

let currentPlan = null; // the plan as last sent, kept in step with deletes made here

// Draw the page from a list: { storyboards, folders, plan }
function showProjects(list) {
    storyboards = list.storyboards || [];
    folders = list.folders || [];
    if (typeof selectedFolder === 'number' && !findFolder(selectedFolder)) selectedFolder = ALL_PROJECTS;
    document.getElementById('storyboards-loading').hidden = true;
    currentPlan = list.plan || null;
    fillSeriesOptions(storyboards);
    renderFolderTree();
    renderStoryboards();
    if (currentPlan) updatePlanInfo(currentPlan);
}

const listText = (list) => JSON.stringify([list.storyboards, list.folders, list.plan]);

// Load storyboards and folders from the API. On arriving, the last list this
// browser saw is drawn at once and the server's replaces it only if it
// differs, so there is no spinner on a return visit.
let projectsLoaded = false;
async function loadStoryboards() {
    const loadingEl = document.getElementById('storyboards-loading');
    // A delete still waiting behind its Undo toast is carried out first, so the list is true
    if (typeof finishPendingUndoToasts === 'function') await finishPendingUndoToasts();
    const kept = !projectsLoaded && !showArchived ? readProjectsCache() : null;
    projectsLoaded = true;
    if (kept) showProjects(kept);

    try {
        const query = `?page_size=${PROJECTS_PAGE_SIZE}${showArchived ? '&include_archived=true' : ''}`;
        const [response] = await Promise.all([apiRequest(`/api/storyboards${query}`), loadFolders()]);
        const list = { storyboards: response.storyboards || [], folders, plan: response.plan || null };
        if (!kept || listText(kept) !== listText(list)) showProjects(list);
        if (!showArchived) saveProjectsCache(list);
    } catch (error) {
        console.error('Failed to load storyboards:', error);
        showFlashMessage("Couldn't load your projects. Check your connection and try again.", 'danger');
        loadingEl.hidden = true;
    }
}

const PLAN_NAMES = { free: 'Free', premium: 'Premium', pro: 'Pro' };

// "1 of 1 on the Free plan", or "12 projects on the Pro plan" when there is no limit
function planCountText(plan) {
    const planName = `on the ${PLAN_NAMES[plan.account_type] || 'Free'} plan`;
    if (plan.storyboard_limit === -1) {
        return `${countOf(plan.storyboard_count, 'project')} ${planName}`;
    }
    return `${plan.storyboard_count} of ${plan.storyboard_limit} ${planName}`;
}

// Show how much of the plan is used as a quiet count. At the limit, New
// project says why it can't start one when it is pressed, with a link to
// upgrade, rather than greeting a first project with "you have run out" (#320).
let planIsFull = false;
function updatePlanInfo(plan) {
    const countEl = document.getElementById('plan-count');
    const noticeEl = document.getElementById('plan-limit-message');
    if (!countEl) return;

    countEl.textContent = planCountText(plan);
    countEl.hidden = false;

    planIsFull = !plan.can_create;
    document.getElementById('plan-limit-text').textContent =
        `You have used every project on your plan. ${plan.upgrade_message || ''}`.trim();
    if (!planIsFull) noticeEl.hidden = true;
}

// New project at the limit shows the notice instead of the dialog
function showPlanLimit() {
    const noticeEl = document.getElementById('plan-limit-message');
    noticeEl.hidden = false;
    noticeEl.querySelector('a')?.focus();
}

// The scene colours repeat after eight scenes, as they do on the timeline
const SCENE_COLOURS = 8;
// A strip shows at most this many scenes, so a long project stays readable
const STRIP_SCENES = 24;

// A thin line under the cover with one block per scene, as wide as its share of the shots
function sceneStrip(sb) {
    const strip = document.createElement('div');
    strip.className = 'project-strip';
    strip.setAttribute('aria-hidden', 'true');
    (sb.scene_shots || []).slice(0, STRIP_SCENES).forEach((shots, index) => {
        const block = document.createElement('span');
        block.className = `project-strip-scene scene-colour-${(index % SCENE_COLOURS) + 1}`;
        block.style.flexGrow = Math.max(shots, 1);
        strip.appendChild(block);
    });
    return strip;
}

// ---- Covers (issue #479) ----
// Every tile has a 16:9 cover so projects can be told apart at a glance: the
// published video's own thumbnail, else a shot of the project drawn with the
// layered thumbnails (shot_thumbnails.js).

// Kinds of shot that show the subject of the video, not just someone talking
const COVER_TELLING_KINDS = ['screen_recording', 'top_down', 'broll'];

function isTellingShot(shot) {
    return Boolean(shot.placeholder_config)
        || COVER_TELLING_KINDS.includes(shotKind(shot.camera_direction))
        || thumbnailPropsIn(`${shot.title || ''} ${shot.markdown_content || ''}`).length > 0;
}

// The shot a cover is drawn from: the one chosen on the project page, else
// the first that shows something, else the first; null when there are no shots
function coverShot(sb) {
    const shots = sb.cover_shots || [];
    return shots.find(shot => shot.id === sb.cover_card_id) || shots.find(isTellingShot) || shots[0] || null;
}

// A colour for the cover's tint: its series' colour, so a series reads as a
// set (issue #480), else one that is the same every time for the project
function coverColour(sb) {
    return sb.series_colour || (sb.id % SCENE_COLOURS) + 1;
}

const STAGE_CHIPS = {
    develop: 'Develop', script: 'Script', storyboard: 'Storyboard', rehearse: 'Rehearse',
    shoot: 'Shoot', edit: 'Edit', publish: 'Publish', learn: 'Published',
};

// Where the video is: "Script", "Shoot 3 of 14", "Published"
function stageChipText(sb) {
    const shots = (sb.scene_shots || []).reduce((sum, n) => sum + n, 0);
    if (sb.stage === 'shoot' && shots) return `Shoot ${sb.shots_filmed || 0} of ${shots}`;
    if (sb.stage === 'publish' && sb.main_video) return 'Published';
    return STAGE_CHIPS[sb.stage] || STAGE_CHIPS.script;
}

function coverHTML(sb) {
    const video = sb.main_video;
    const shot = coverShot(sb);
    // With no shots yet the cover is drawn from the project's name
    const picture = video && video.thumbnail_url
        ? `<img src="${escapeHtml(video.thumbnail_url)}" alt="" loading="lazy">`
        : shotThumbnailSvg(shot || { id: sb.id, title: sb.title }, { title: !shot });
    const chip = stageChipText(sb);
    return `
        <div class="project-cover scene-colour-${coverColour(sb)}" aria-hidden="true">${picture}</div>
        <span class="project-stage${chip === 'Published' ? ' is-done' : ''}">${chip}</span>`;
}

// "3 scenes, 5 shots, 0:59", or "No shots yet"
function projectSummary(sb) {
    const scenes = sb.scene_shots || [];
    const shots = scenes.reduce((sum, n) => sum + n, 0);
    if (shots === 0) return scenes.length ? `${countOf(scenes.length, 'scene')}, no shots yet` : 'No shots yet';
    return `${countOf(scenes.length, 'scene')}, ${countOf(shots, 'shot')}, ${formatTimecode(sb.duration_seconds || 0)}`;
}

// The "..." menu on a tile the user owns
function projectMenuHTML(sb) {
    const name = escapeHtml(sb.title);
    const item = (action, icon, label, extra = '') =>
        `<li><button type="button" class="dropdown-item${extra}" onclick="${action}"><i class="bi ${icon}"></i> ${label}</button></li>`;
    return `
        <div class="dropdown storyboard-actions">
            <button type="button" class="btn btn-light project-menu-button" data-bs-toggle="dropdown" aria-expanded="false"
                    title="More" aria-label="More for ${name}">
                <i class="bi bi-three-dots"></i>
            </button>
            <ul class="dropdown-menu dropdown-menu-end">
                ${item(`togglePin(${sb.id})`, sb.pinned ? 'bi-pin-angle-fill' : 'bi-pin-angle', sb.pinned ? 'Unpin' : 'Pin to Home')}
                ${item(`editStoryboardModal(${sb.id})`, 'bi-pencil', 'Edit details')}
                ${item(`openMoveProjectModal(${sb.id})`, 'bi-folder-symlink', 'Move to series or folder')}
                ${sb.folder_id != null ? item(`moveEpisodeBy(${sb.id}, -1)`, 'bi-arrow-left', 'Move earlier')
                    + item(`moveEpisodeBy(${sb.id}, 1)`, 'bi-arrow-right', 'Move later') : ''}
                ${sb.archived_at
                    ? item(`archiveStoryboard(${sb.id}, false)`, 'bi-box-arrow-up', 'Unarchive')
                    : item(`archiveStoryboard(${sb.id}, true)`, 'bi-archive', 'Archive')}
                <li><hr class="dropdown-divider"></li>
                ${item(`deleteProjectFromTile(${sb.id})`, 'bi-trash', 'Delete', ' text-danger')}
            </ul>
        </div>`;
}

const ROLE_NAMES = { editor: 'Can edit', viewer: 'Can view' };

// ---- Find as you type (issue #483) ----
// One field narrows the tiles by name, series, tag or format. Every word
// typed has to be somewhere in the project. While finding, the tiles are one
// grid of everything that matches, wherever it is filed.

function findWords() {
    return projectFind.toLowerCase().split(/\s+/).filter(Boolean);
}

function findText(sb) {
    const tags = (sb.tags || []).flatMap(tag => [tag, `#${tag}`]);
    return [sb.title, sb.series, VIDEO_FORMAT_NAMES[sb.video_format] || sb.video_format, ...tags]
        .filter(Boolean).join(' ').toLowerCase();
}

function matchesProjectFind(sb) {
    const words = findWords();
    if (!words.length) return true;
    const text = findText(sb);
    return words.every(word => text.includes(word));
}

function setProjectFind(value) {
    projectFind = value;
    const field = document.getElementById('project-find');
    if (field && field.value !== value) field.value = value;
    renderStoryboards();
}

// The tile's format, series and publish date as small tags, and its topic tags
function projectAttributesHTML(sb) {
    const tags = [];
    if (sb.video_format) tags.push(VIDEO_FORMAT_NAMES[sb.video_format] || sb.video_format);
    if (sb.series) tags.push(sb.series);
    const attributes = tags.map(text => `<span class="project-tile-tag">${escapeHtml(text)}</span>`).join('');
    const topics = (sb.tags || []).map(tag => `<span class="project-topic">${escapeHtml(tag)}</span>`).join('');
    const plan = [];
    if (sb.target_seconds) plan.push(`${formatDuration(sb.target_seconds)} planned`);
    if (sb.target_publish_date) plan.push(`publish by ${formatDate(`${sb.target_publish_date}T00:00:00`)}`);
    return (attributes ? `<div class="project-tile-tags">${attributes}</div>` : '')
        + (plan.length ? `<p class="project-tile-meta">${escapeHtml(plan.join(', ').replace(/^./, c => c.toUpperCase()))}</p>` : '')
        + (topics ? `<div class="project-topics">${topics}</div>` : '');
}

// The main published video: its thumbnail and a link to watch it on YouTube
function mainVideoHTML(sb) {
    const video = sb.main_video;
    if (!video) return '';
    const label = `Watch "${video.title || video.video_id}" on YouTube`;
    return `
        <a class="project-tile-video" href="${escapeHtml(video.url)}" target="_blank" rel="noopener" title="${escapeHtml(label)}">
            <span><i class="bi bi-youtube" aria-hidden="true"></i> ${escapeHtml(video.title || 'Watch on YouTube')}</span>
        </a>`;
}

// ---- Pins (issue #478) ----
// A pin is your own: it puts the project in the Pinned row on Home, for you only.

function pinButtonHTML(sb) {
    const label = `${sb.pinned ? 'Unpin' : 'Pin'} ${escapeHtml(sb.title)}`;
    return `<button type="button" class="btn btn-light project-pin${sb.pinned ? ' is-pinned' : ''}" onclick="togglePin(${sb.id})"
                aria-pressed="${sb.pinned ? 'true' : 'false'}" title="${sb.pinned ? 'Unpin' : 'Pin to Home'}" aria-label="${label}">
                <i class="bi ${sb.pinned ? 'bi-pin-angle-fill' : 'bi-pin-angle'}" aria-hidden="true"></i>
            </button>`;
}

// The tile changes at once; the server is told behind it
async function togglePin(id) {
    const project = findStoryboard(id);
    if (!project) return;
    const show = (pinned) => {
        project.pinned = pinned;
        refreshProjects();
    };
    const pinned = !project.pinned;
    show(pinned);
    try {
        await apiRequest(`/api/storyboards/${id}/pin`, { method: 'PUT', body: JSON.stringify({ pinned }) });
    } catch (error) {
        show(!pinned);
        showFlashMessage(`Couldn't ${pinned ? 'pin' : 'unpin'} "${project.title}". ${error.message}`, 'danger');
    }
}

// ---- Tiles ----

// Home shows this many of the projects you opened last
const RECENT_PROJECTS = 5;

function projectTile(sb) {
    const tile = document.createElement('article');
    tile.className = `project-tile storyboard-card${sb.archived_at ? ' storyboard-archived' : ''}`;
    tile.dataset.storyboardId = sb.id;
    if (canManageProject(sb)) {
        tile.draggable = true;
        tile.dataset.projectId = sb.id;
    }
    tile.innerHTML = `
        <div class="project-tile-body">
            <div class="project-tile-head">
                <a class="project-tile-name" href="/storyboards/${sb.id}">${escapeHtml(sb.title)}</a>
                ${canManageProject(sb) ? projectMenuHTML(sb)
                    : `<span class="project-tile-tag">${ROLE_NAMES[sb.role] || 'Shared'}</span>`}
            </div>
            ${sb.archived_at ? '<span class="project-tile-tag">Archived</span>' : ''}
            ${projectAttributesHTML(sb)}
            ${mainVideoHTML(sb)}
            <p class="project-tile-meta">${projectSummary(sb)}</p>
            <p class="project-tile-meta">Edited ${formatRelativeTime(sb.edited_at || sb.updated_at || sb.created_at)}</p>
        </div>
    `;
    const top = document.createElement('div');
    top.className = 'project-tile-top';
    top.innerHTML = coverHTML(sb) + pinButtonHTML(sb);
    top.append(sceneStrip(sb));
    tile.prepend(top);
    return tile;
}

// Home in rows: what you pinned, what you opened last, then the rest. With
// no pins and only a few projects there is nothing to separate, so no rows.
function homeSections(projects) {
    const pinned = projects.filter(sb => sb.pinned);
    const rest = projects.filter(sb => !sb.pinned);
    const recent = rest.slice(0, RECENT_PROJECTS);
    const more = rest.slice(RECENT_PROJECTS);
    if (!pinned.length && !more.length) return null;
    return [
        { key: 'pinned', title: 'Pinned', icon: 'bi-pin-angle', projects: pinned },
        { key: 'recent', title: 'Recent', icon: 'bi-clock-history', projects: recent },
        { key: 'more', title: 'More projects', icon: 'bi-collection', projects: more },
    ].filter(section => section.projects.length);
}

function projectSection(section) {
    const el = document.createElement('section');
    el.className = 'project-section';
    el.dataset.section = section.key;
    const title = document.createElement('h3');
    title.className = 'project-section-title';
    title.innerHTML = `<i class="bi ${section.icon}" aria-hidden="true"></i> ${section.title}`;
    const grid = document.createElement('div');
    grid.className = 'project-grid';
    grid.append(...section.projects.map(projectTile));
    el.append(title, grid);
    return el;
}

// ---- Shelves (issue #482) ----
// All projects is one shelf per series, season and folder, each in episode
// order. A tile drags along its shelf to reorder and onto another to move.

const TILE_TOUCH_HOLD_MS = 250; // as shot cards: a swipe scrolls, a press and hold picks up
let newProjectFolder = null; // the folder whose New episode tile is naming a project
let shelfSortables = [];

// Placed projects first, in their order; the rest after, as the list had them
function episodeOrder(projects) {
    const place = (sb) => sb.series_position ?? Number.MAX_SAFE_INTEGER;
    return projects.slice().sort((a, b) => place(a) - place(b));
}

function projectShelves(visible) {
    if (!folders.length) return null;
    const shelves = [];
    const add = (folder, trail) => {
        const projects = episodeOrder(visible.filter(sb => canManageProject(sb) && sb.folder_id === folder.id));
        // An empty series still shows, so its first episode can be started there
        if (projects.length || isSeries(folder)) {
            shelves.push({ key: `folder-${folder.id}`, folder, title: [...trail, folder.name].join(', '), projects });
        }
        childFolders(folder.id).forEach(child => add(child, [...trail, folder.name]));
    };
    childFolders(null).forEach(folder => add(folder, []));
    const loose = visible.filter(sb => canManageProject(sb) && sb.folder_id == null);
    if (loose.length || (creatingProject && newProjectFolder == null)) {
        shelves.push({ key: 'loose', folder: null, title: 'Not in a series', projects: loose });
    }
    const shared = visible.filter(sb => !canManageProject(sb));
    if (shared.length) shelves.push({ key: 'shared', shared: true, title: 'Shared with me', projects: shared });
    // Nothing filed anywhere: one plain grid says it better than one shelf
    if (shelves.length === 1 && shelves[0].key === 'loose') return null;
    return shelves;
}

// "New episode" in a series or season, "New project" in a plain folder
function newEpisodeTile(folder) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'project-new-episode';
    button.dataset.newEpisode = folder.id;
    button.innerHTML = `<i class="bi bi-plus-lg" aria-hidden="true"></i> New ${folderWord(folder) === 'folder' ? 'project' : 'episode'}`;
    button.addEventListener('click', () => startNewProject(folder.id));
    return button;
}

function shelfElement(shelf) {
    const el = document.createElement('section');
    el.className = 'project-section project-shelf';
    el.dataset.section = shelf.key;
    const title = document.createElement('h3');
    title.className = 'project-section-title';
    const published = shelf.projects.filter(sb => stageChipText(sb) === 'Published').length;
    const count = shelf.projects.length
        ? `${countOf(shelf.projects.length, 'project')}${published ? `, ${published} published` : ''}` : 'No projects yet';
    const series = shelf.folder ? seriesOfFolder(shelf.folder.id) : null;
    const mark = series ? `<span class="series-dot scene-colour-${series.colour || 1}" aria-hidden="true"></span>`
        : `<i class="bi ${shelf.shared ? 'bi-people' : shelf.folder ? 'bi-folder' : 'bi-collection'}" aria-hidden="true"></i>`;
    title.innerHTML = `${mark}
        ${shelf.folder
            ? `<button type="button" class="btn btn-link project-shelf-name" onclick="selectFolder(${shelf.folder.id})">${escapeHtml(shelf.title)}</button>`
            : `<span>${shelf.title}</span>`}
        <span class="project-shelf-count">${count}</span>`;
    const grid = document.createElement('div');
    grid.className = 'project-grid';
    if (!shelf.shared) grid.dataset.shelf = shelf.folder ? shelf.folder.id : '';
    grid.append(...shelf.projects.map(projectTile));
    if (shelf.folder && !planIsFull) grid.append(newEpisodeTile(shelf.folder));
    el.append(title, grid);
    return el;
}

// Tiles drag along a shelf and between shelves; on a touch screen after a press and hold
function makeShelvesSortable() {
    shelfSortables.forEach(sortable => sortable.destroy());
    shelfSortables = [];
    if (typeof Sortable === 'undefined') return;
    document.querySelectorAll('#storyboards-container[data-shelf], #storyboards-container [data-shelf]').forEach((grid) => {
        shelfSortables.push(new Sortable(grid, {
            animation: 150,
            group: 'projects',
            draggable: '.storyboard-card[data-project-id]',
            filter: '.dropdown, .project-pin',
            preventOnFilter: false,
            ghostClass: 'project-tile-ghost',
            chosenClass: 'project-tile-picked',
            delay: TILE_TOUCH_HOLD_MS,
            delayOnTouchOnly: true,
            touchStartThreshold: 5,
            // The rail's rows take the same drag
            setData: (dataTransfer, tile) => dataTransfer.setData(PROJECT_DRAG_TYPE, tile.dataset.projectId),
            onEnd: shelfDropped,
        }));
    });
}

function shelfDropped(event) {
    // Dropped on a row of the rail: that move is already under way
    if (Date.now() - railDropAt < 500) return undefined;
    if (event.to === event.from && event.oldIndex === event.newIndex) return undefined;
    const ids = [...event.to.querySelectorAll('.storyboard-card[data-project-id]')].map(tile => Number(tile.dataset.projectId));
    if (event.to.dataset.shelf === '') {
        // Projects outside a series have no order of their own
        if (event.to === event.from) return refreshProjects();
        return moveProject(Number(event.item.dataset.projectId), null);
    }
    return orderShelf(Number(event.to.dataset.shelf), ids);
}

// Show a folder's projects in this order at once, then tell the server. A
// project from elsewhere is filed in the folder.
async function orderShelf(folderId, ids) {
    const before = ids.map(id => ({ ...findStoryboard(id) }));
    const left = projectsInSeries();
    ids.forEach((id, position) => Object.assign(findStoryboard(id), { folder_id: folderId, series_position: position }));
    followFolders(left);
    refreshProjects();
    try {
        await apiRequest('/api/storyboards/order', {
            method: 'PUT',
            body: JSON.stringify({ folder_id: folderId, storyboard_ids: ids })
        });
    } catch (error) {
        before.forEach(was => Object.assign(findStoryboard(was.id), {
            folder_id: was.folder_id ?? null, series_position: was.series_position ?? null, series: was.series ?? null,
        }));
        followFolders();
        refreshProjects();
        showFlashMessage(`Couldn't move the project. ${error.message}`, 'danger');
    }
}

// Move earlier and Move later in a tile's menu: the keyboard's way to reorder
function moveEpisodeBy(id, step) {
    const project = findStoryboard(id);
    if (!project || project.folder_id == null) return undefined;
    const ids = episodeOrder(ownedProjectsIn(project.folder_id)).map(sb => sb.id);
    const from = ids.indexOf(id);
    const to = from + step;
    if (to < 0 || to >= ids.length) return undefined;
    ids.splice(to, 0, ...ids.splice(from, 1));
    return orderShelf(project.folder_id, ids);
}

// Render the selected folder's projects as tiles
function renderStoryboards() {
    const container = document.getElementById('storyboards-container');
    const finding = findWords().length > 0;
    // Finding looks everywhere, or through the archive while that is open
    const inFolder = finding && selectedFolder !== ARCHIVE ? liveProjects() : visibleStoryboards();
    const visible = inFolder.filter(matchesProjectFind);
    // Archived projects still count on the plan, so the archive stays in reach when nothing else is left
    const none = storyboards.length === 0 && !showArchived && !(currentPlan?.storyboard_count > 0);
    const typing = parkNewProjectTile();
    container.innerHTML = '';
    document.getElementById('folder-heading').textContent = finding
        ? `${visible.length === 0 ? 'No projects' : countOf(visible.length, 'project')} found` : selectedFolderName();
    document.getElementById('storyboards-empty').hidden = !none;
    document.getElementById('chooser-layout').hidden = none;
    const inArchive = selectedFolder === ARCHIVE;
    document.getElementById('folder-empty').hidden = none || finding || inArchive || inFolder.length > 0;
    document.getElementById('archive-empty').hidden = none || finding || !inArchive || inFolder.length > 0;
    document.getElementById('folder-empty-word').textContent =
        typeof selectedFolder === 'number' ? folderWord(findFolder(selectedFolder)) : 'folder';
    document.getElementById('filter-empty').hidden = !finding || visible.length > 0;
    container.hidden = visible.length === 0;

    const sections = !finding && selectedFolder === HOME ? homeSections(visible) : null;
    const shelves = !finding && selectedFolder === ALL_PROJECTS ? projectShelves(visible) : null;
    const inOneFolder = !finding && typeof selectedFolder === 'number' ? findFolder(selectedFolder) : null;
    container.classList.toggle('project-grid', !sections && !shelves);
    container.classList.toggle('project-sections', Boolean(sections || shelves));
    delete container.dataset.shelf;
    if (sections) {
        container.append(...sections.map(projectSection));
    } else if (shelves) {
        container.append(...shelves.map(shelfElement));
        container.hidden = shelves.length === 0;
    } else if (inOneFolder) {
        // One series, season or folder: its projects in episode order
        container.dataset.shelf = inOneFolder.id;
        container.append(...episodeOrder(visible).map(projectTile));
        if (!planIsFull) container.append(newEpisodeTile(inOneFolder));
        container.hidden = false;
    } else {
        container.append(...visible.map(projectTile));
    }
    placeNewProjectTile(typing);
    makeShelvesSortable();
}

// ---- New project, made in place (issue #474) ----
// New project, or the N key, puts a tile with a name field first in the grid.
// Enter makes the project and opens its script; Esc puts the tile away.

const NEW_TEMPLATE_KEY = 'filmcolab.newProjectTemplate';
let creatingProject = false;
let openingNewProject = false;

const newProjectForm = () => document.getElementById('create-storyboard-form');

// With a folder, the project is named on that folder's shelf and made in it (issue #482)
function startNewProject(folderId = null) {
    if (planIsFull) {
        showPlanLimit();
        return;
    }
    newProjectFolder = folderId;
    creatingProject = true;
    renderStoryboards();
    document.getElementById('storyboard-title').focus();
    // Your own templates can change on a project page, so read them each time
    if (typeof loadTemplateChoices === 'function') loadTemplateChoices().then(restoreTemplateChoice);
}

function cancelNewProject() {
    creatingProject = false;
    newProjectFolder = null;
    newProjectForm().reset();
    showTemplateChoice();
    renderStoryboards();
    // /storyboards/new was only ever this tile
    if (window.location.pathname === '/storyboards/new') history.replaceState(null, '', '/storyboards');
    document.getElementById('new-storyboard-btn')?.focus();
}

// Show the tile first in the grid while a project is being named. Called at
// the start and end of every redraw, because a redraw empties the grid.
function parkNewProjectTile() {
    const form = newProjectForm();
    if (!form) return false;
    const typing = form.contains(document.activeElement) ? document.activeElement : null;
    document.querySelector('.chooser-projects').prepend(form);
    form.hidden = true;
    return typing;
}

function placeNewProjectTile(typing) {
    if (!creatingProject) return;
    const form = newProjectForm();
    const container = document.getElementById('storyboards-container');
    // On Home the tile leads the Recent row, since a new project is the most recent
    const episode = newProjectFolder == null ? null : container.querySelector(`[data-new-episode="${newProjectFolder}"]`);
    if (episode) {
        // A new episode is named where it will go: at the end of its shelf
        episode.replaceWith(form);
    } else {
        const grid = container.querySelector('[data-section="recent"] .project-grid')
            || container.querySelector('[data-shelf=""]')
            || container.querySelector('.project-section:not([data-section="pinned"]) .project-grid')
            || container.querySelector('.project-grid') || container;
        grid.prepend(form);
    }
    form.hidden = false;
    container.hidden = false;
    // With the tile showing, nothing is empty
    ['storyboards-empty', 'folder-empty', 'filter-empty', 'archive-empty'].forEach(id => { document.getElementById(id).hidden = true; });
    document.getElementById('chooser-layout').hidden = false;
    if (typing) typing.focus();
}

// The chosen template's name on the button, remembered for next time
function showTemplateChoice() {
    const chosen = newProjectForm().querySelector('input[name="template"]:checked');
    const name = chosen?.closest('label')?.querySelector('strong')?.textContent || 'A blank script';
    document.getElementById('new-project-template-name').textContent = name;
}

function restoreTemplateChoice() {
    let kept = '';
    try {
        kept = localStorage.getItem(NEW_TEMPLATE_KEY) || '';
    } catch (error) {
        // A blank script
    }
    const option = [...newProjectForm().querySelectorAll('input[name="template"]')].find(input => input.value === kept);
    if (option) option.checked = true;
    showTemplateChoice();
}

newProjectForm()?.addEventListener('change', (event) => {
    if (event.target.name !== 'template') return;
    try {
        localStorage.setItem(NEW_TEMPLATE_KEY, event.target.value);
    } catch (error) {
        // Not remembered
    }
    showTemplateChoice();
});

newProjectForm()?.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
        event.preventDefault();
        cancelNewProject();
    }
});

newProjectForm()?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;
    const title = document.getElementById('storyboard-title');
    const name = title.value.trim();
    if (!name || openingNewProject) return;
    openingNewProject = true;
    title.readOnly = true;
    document.getElementById('new-project-hint').textContent = 'Opening…';

    try {
        const newStoryboard = await apiRequest('/api/storyboards', {
            method: 'POST',
            body: JSON.stringify({
                title: name,
                template: chosenTemplate(form),
                // Made inside the folder you are looking at
                folder_id: newProjectFolder ?? (typeof selectedFolder === 'number' ? selectedFolder : null),
            })
        });
        // Straight into the new project's script (#320)
        window.location.href = `/storyboards/${newStoryboard.id}?start=1`;
    } catch (error) {
        console.error('Failed to create storyboard:', error);
        openingNewProject = false;
        title.readOnly = false;
        document.getElementById('new-project-hint').textContent = 'Enter to start writing. Esc to cancel.';
        if (planIsFull) {
            cancelNewProject();
            showPlanLimit();
            return;
        }
        showFlashMessage("Couldn't create the project. Check your connection and try again.", 'danger');
    }
});

// New project on the page and in the empty state, and the N key
document.addEventListener('click', (event) => {
    if (!event.target.closest?.('[data-new-project]')) return;
    event.preventDefault();
    startNewProject();
});

function isTypingTarget(element) {
    return Boolean(element?.closest?.('input, textarea, select, [contenteditable="true"], [contenteditable=""]'));
}

// ---- Keys (issue #483) ----
// "/" finds, the arrow keys move between tiles, Enter opens the one in
// focus (its name is a link), N starts a project and P pins.

const projectTiles = () => [...document.querySelectorAll('#storyboards-container .storyboard-card')];

function focusTile(tile) {
    tile?.querySelector('.project-tile-name')?.focus();
    return Boolean(tile);
}

// The tile next to this one: along the row, or the nearest in the row above or below
function tileInDirection(current, key) {
    const tiles = projectTiles();
    const at = tiles.indexOf(current);
    if (key === 'ArrowRight') return tiles[at + 1] || null;
    if (key === 'ArrowLeft') return tiles[at - 1] || null;
    const box = current.getBoundingClientRect();
    const down = key === 'ArrowDown';
    const beyond = tiles.map(tile => [tile, tile.getBoundingClientRect()])
        .filter(([, b]) => (down ? b.top > box.top + 1 : b.top < box.top - 1));
    if (!beyond.length) return null;
    const row = (down ? Math.min : Math.max)(...beyond.map(([, b]) => b.top));
    const centre = (b) => b.left + b.width / 2;
    return beyond.filter(([, b]) => Math.abs(b.top - row) <= 1)
        .sort(([, a], [, b]) => Math.abs(centre(a) - centre(box)) - Math.abs(centre(b) - centre(box)))[0][0];
}

document.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (isTypingTarget(event.target) || document.querySelector('.modal.show, .dropdown-menu.show')) return;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    const tile = document.activeElement?.closest?.('.storyboard-card') || null;
    if (key === 'n') {
        event.preventDefault();
        startNewProject();
    } else if (key === '/') {
        event.preventDefault();
        document.getElementById('project-find')?.focus();
    } else if (key === 'p') {
        const target = tile || document.querySelector('#storyboards-container .storyboard-card:hover');
        if (!target) return;
        event.preventDefault();
        const id = Number(target.dataset.storyboardId);
        togglePin(id);
        if (tile) focusTile(document.querySelector(`.storyboard-card[data-storyboard-id="${id}"]`));
    } else if (key.startsWith('Arrow') && !event.target.closest?.('.folder-panel')) {
        const next = tile ? tileInDirection(tile, key) : (key === 'ArrowDown' || key === 'ArrowRight') && projectTiles()[0];
        if (next) {
            event.preventDefault();
            focusTile(next);
        }
    }
});

// In the field: typing narrows at once, the down arrow goes to the tiles,
// Enter opens the first match and Esc clears
const findField = document.getElementById('project-find');
findField?.addEventListener('input', () => setProjectFind(findField.value));
findField?.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') {
        if (focusTile(projectTiles()[0])) event.preventDefault();
    } else if (event.key === 'Enter') {
        const first = projectTiles()[0]?.querySelector('.project-tile-name');
        if (first && findWords().length) window.location.href = first.getAttribute('href');
    } else if (event.key === 'Escape') {
        event.preventDefault();
        setProjectFind('');
        findField.blur();
    }
});

function findStoryboard(id) {
    return storyboards.find(sb => sb.id === id);
}

// Rename a project from its card, updating the card in place
function editStoryboardModal(id) {
    openEditProjectModal(findStoryboard(id), (updated) => {
        Object.assign(findStoryboard(id), updated);
        refreshProjects();
    });
}

// ---- Tile actions happen at once (issue #473) ----
// Delete, archive and move change the page first and tell the server behind
// it, with Undo in place of a dialog. Nothing reloads the whole list.

// The page after a change made here: tiles, folders, filters and the kept list
function refreshProjects() {
    fillSeriesOptions(storyboards);
    renderFolderTree();
    renderStoryboards();
    saveProjectsCache({ storyboards: storyboards.filter(sb => !sb.archived_at), folders, plan: currentPlan });
}

// Take a project off the page; the answer puts it back where it was
function takeOutProject(id) {
    const index = storyboards.findIndex(sb => sb.id === id);
    if (index === -1) return null;
    const [project] = storyboards.splice(index, 1);
    return { project, putBack: () => storyboards.splice(Math.min(index, storyboards.length), 0, project) };
}

// Projects you own count toward the plan
function adjustPlanCount(project, change) {
    if (!currentPlan || !canManageProject(project)) return;
    currentPlan.storyboard_count += change;
    currentPlan.can_create = currentPlan.storyboard_limit === -1 || currentPlan.storyboard_count < currentPlan.storyboard_limit;
    updatePlanInfo(currentPlan);
}

// The tile goes at once, with Undo for a few seconds. The project is deleted
// on the server when the toast times out; Undo only has to show it again.
function deleteProjectFromTile(id) {
    const taken = takeOutProject(id);
    if (!taken) return;
    const { project, putBack } = taken;
    const restore = () => {
        putBack();
        adjustPlanCount(project, 1);
        refreshProjects();
    };
    adjustPlanCount(project, -1);
    refreshProjects();
    showUndoToast(`Deleted "${project.title}"`, {
        undo: restore,
        commit: async () => {
            try {
                await apiRequest(`/api/storyboards/${id}`, { method: 'DELETE', keepalive: true });
            } catch (error) {
                restore();
                showFlashMessage(`Couldn't delete "${project.title}". ${error.message}`, 'danger');
            }
        },
    });
}

// Archive or unarchive from a tile. The tile changes at once and the server
// is told behind it; archiving offers Undo, which unarchives.
async function archiveStoryboard(id, archived) {
    const project = findStoryboard(id);
    if (!project) return;
    const before = project.archived_at || null;
    // An archived project leaves every row but Archive, and comes back the same way
    const show = (value) => {
        project.archived_at = value;
        refreshProjects();
    };
    const tell = (value) => apiRequest(`/api/storyboards/${id}/${value ? 'archive' : 'unarchive'}`, { method: 'POST' });

    show(archived ? new Date().toISOString() : null);
    const saving = tell(archived).then(() => true, (error) => {
        show(before);
        showFlashMessage(`Couldn't ${archived ? 'archive' : 'unarchive'} "${project.title}". ${error.message}`, 'danger');
        return false;
    });
    if (archived) {
        showUndoToast(`Archived "${project.title}"`, {
            undo: async () => {
                if (!(await saving)) return;
                show(null);
                tell(false).catch((error) => {
                    show(project.archived_at || new Date().toISOString());
                    showFlashMessage(`Couldn't unarchive "${project.title}". ${error.message}`, 'danger');
                });
            },
            commit: () => {},
        });
    }
    await saving;
}

// Open the Archive row, fetching the archived projects the first time
async function openArchive() {
    selectedFolder = ARCHIVE;
    saveFolderPrefs();
    showArchived = true;
    await loadStoryboards();
}

// Escape HTML to prevent XSS
function escapeHtml(text) {
    // Escape quotes too: results are also interpolated into attribute values
    return String(text ?? '').replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
}
