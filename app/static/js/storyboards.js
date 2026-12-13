// Storyboards list page

// Check authentication
if (!requireAuth()) {
    throw new Error('Not authenticated');
}

let storyboards = [];
let showArchived = false;
// The chooser's filters; an empty value lets every project through
const projectFilter = { format: '', series: '', tag: '' };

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

// Draw the page from a list: { storyboards, folders, plan }
function showProjects(list) {
    storyboards = list.storyboards || [];
    folders = list.folders || [];
    if (typeof selectedFolder === 'number' && !findFolder(selectedFolder)) selectedFolder = ALL_PROJECTS;
    document.getElementById('storyboards-loading').hidden = true;
    fillSeriesOptions(storyboards);
    renderProjectFilters();
    renderFolderTree();
    renderStoryboards();
    if (list.plan) updatePlanInfo(list.plan);
}

const listText = (list) => JSON.stringify([list.storyboards, list.folders, list.plan]);

// Load storyboards and folders from the API. On arriving, the last list this
// browser saw is drawn at once and the server's replaces it only if it
// differs, so there is no spinner on a return visit.
let projectsLoaded = false;
async function loadStoryboards() {
    const loadingEl = document.getElementById('storyboards-loading');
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

// A strip with one block per scene, as wide as its share of the shots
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
                ${item(`editStoryboardModal(${sb.id})`, 'bi-pencil', 'Edit details')}
                ${item(`openMoveProjectModal(${sb.id})`, 'bi-folder-symlink', 'Move to folder')}
                ${sb.archived_at
                    ? item(`archiveStoryboard(${sb.id}, false)`, 'bi-box-arrow-up', 'Unarchive')
                    : item(`archiveStoryboard(${sb.id}, true)`, 'bi-archive', 'Archive')}
                <li><hr class="dropdown-divider"></li>
                ${item(`deleteStoryboardConfirm(${sb.id})`, 'bi-trash', 'Delete', ' text-danger')}
            </ul>
        </div>`;
}

const ROLE_NAMES = { editor: 'Can edit', viewer: 'Can view' };

// Does the project pass the chooser's format, series and tag filters?
function matchesProjectFilter(sb) {
    return (!projectFilter.format || sb.video_format === projectFilter.format)
        && (!projectFilter.series || sb.series === projectFilter.series)
        && (!projectFilter.tag || (sb.tags || []).includes(projectFilter.tag));
}

function setProjectFilter(key, value) {
    projectFilter[key] = value;
    renderStoryboards();
}

// Fill one filter's options, keeping its choice while that choice still exists
function fillFilter(select, key, allLabel, values) {
    if (!values.some(([value]) => value === projectFilter[key])) projectFilter[key] = '';
    const option = (value, label) => Object.assign(document.createElement('option'), { value, textContent: label });
    select.replaceChildren(option('', allLabel), ...values.map(([value, label]) => option(value, label)));
    select.value = projectFilter[key];
    select.hidden = values.length === 0;
}

// Offer only the formats, series and tags the loaded projects use
function renderProjectFilters() {
    const distinct = (values) => [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const formats = distinct(storyboards.map(sb => sb.video_format)).map(f => [f, VIDEO_FORMAT_NAMES[f] || f]);
    const series = distinct(storyboards.map(sb => sb.series)).map(name => [name, name]);
    const tags = distinct(storyboards.flatMap(sb => sb.tags || [])).map(tag => [tag, tag]);
    fillFilter(document.getElementById('filter-format'), 'format', 'All formats', formats);
    fillFilter(document.getElementById('filter-series'), 'series', 'All series', series);
    fillFilter(document.getElementById('filter-tag'), 'tag', 'All tags', tags);
    document.getElementById('project-filters').hidden = formats.length + series.length + tags.length === 0;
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
            ${video.thumbnail_url ? `<img src="${escapeHtml(video.thumbnail_url)}" alt="">` : ''}
            <span><i class="bi bi-youtube" aria-hidden="true"></i> ${escapeHtml(video.title || 'Watch on YouTube')}</span>
        </a>`;
}

// Render the selected folder's projects as tiles
function renderStoryboards() {
    const container = document.getElementById('storyboards-container');
    const inFolder = visibleStoryboards();
    const visible = inFolder.filter(matchesProjectFilter);
    const none = storyboards.length === 0;
    const typing = parkNewProjectTile();
    container.innerHTML = '';
    document.getElementById('folder-heading').textContent = selectedFolderName();
    document.getElementById('storyboards-empty').hidden = !none;
    document.getElementById('chooser-layout').hidden = none;
    document.getElementById('folder-empty').hidden = none || inFolder.length > 0;
    document.getElementById('filter-empty').hidden = inFolder.length === 0 || visible.length > 0;
    container.hidden = visible.length === 0;

    visible.forEach(sb => {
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
        tile.prepend(sceneStrip(sb));
        container.appendChild(tile);
    });
    placeNewProjectTile(typing);
}

// ---- New project, made in place (issue #474) ----
// New project, or the N key, puts a tile with a name field first in the grid.
// Enter makes the project and opens its script; Esc puts the tile away.

const NEW_TEMPLATE_KEY = 'filmcolab.newProjectTemplate';
let creatingProject = false;
let openingNewProject = false;

const newProjectForm = () => document.getElementById('create-storyboard-form');

function startNewProject() {
    if (planIsFull) {
        showPlanLimit();
        return;
    }
    creatingProject = true;
    renderStoryboards();
    document.getElementById('storyboard-title').focus();
    // Your own templates can change on a project page, so read them each time
    if (typeof loadTemplateChoices === 'function') loadTemplateChoices().then(restoreTemplateChoice);
}

function cancelNewProject() {
    creatingProject = false;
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
    container.prepend(form);
    form.hidden = false;
    container.hidden = false;
    // With the tile showing, nothing is empty
    ['storyboards-empty', 'folder-empty', 'filter-empty'].forEach(id => { document.getElementById(id).hidden = true; });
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
                folder_id: typeof selectedFolder === 'number' ? selectedFolder : null,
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

document.addEventListener('keydown', (event) => {
    if (event.key.toLowerCase() !== 'n' || event.ctrlKey || event.metaKey || event.altKey) return;
    if (isTypingTarget(event.target) || document.querySelector('.modal.show')) return;
    event.preventDefault();
    startNewProject();
});

function findStoryboard(id) {
    return storyboards.find(sb => sb.id === id);
}

// Rename a project from its card, updating the card in place
function editStoryboardModal(id) {
    openEditProjectModal(findStoryboard(id), (updated) => {
        Object.assign(findStoryboard(id), updated);
        fillSeriesOptions(storyboards);
        renderProjectFilters();
        renderFolderTree();
        renderStoryboards();
    });
}

// Delete a project after confirming in a modal (or archive it instead), then reload the list
function deleteStoryboardConfirm(id) {
    openDeleteProjectModal(findStoryboard(id), loadStoryboards, loadStoryboards);
}

// Archive or unarchive from a card, then reload the list
async function archiveStoryboard(id, archived) {
    try {
        await setProjectArchived(findStoryboard(id), archived);
        await loadStoryboards();
    } catch (error) {
        showFlashMessage(error.message, 'danger');
    }
}

// The Show archived switch also lists archived projects, dimmed
async function toggleShowArchived(checked) {
    showArchived = checked;
    await loadStoryboards();
}

// Escape HTML to prevent XSS
function escapeHtml(text) {
    // Escape quotes too: results are also interpolated into attribute values
    return String(text ?? '').replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
}
