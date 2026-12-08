// Storyboards list page

// Check authentication
if (!requireAuth()) {
    throw new Error('Not authenticated');
}

let storyboards = [];
let showArchived = false;

// Load storyboards on page load
document.addEventListener('DOMContentLoaded', async () => {
    readFolderPrefs();
    applyFolderPanelState();
    setupFolderDragAndDrop();
    await loadStoryboards();
});

// The chooser builds its folder tree from one page of every project
const PROJECTS_PAGE_SIZE = 100;

// Load storyboards and folders from the API
async function loadStoryboards() {
    const loadingEl = document.getElementById('storyboards-loading');

    try {
        const query = `?page_size=${PROJECTS_PAGE_SIZE}${showArchived ? '&include_archived=true' : ''}`;
        const [response] = await Promise.all([apiRequest(`/api/storyboards${query}`), loadFolders()]);
        storyboards = response.storyboards || [];

        loadingEl.hidden = true;
        renderFolderTree();
        renderStoryboards();

        // Update plan info
        if (response.plan) {
            updatePlanInfo(response.plan);
        }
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

// Show how much of the plan is used. At the limit New project is switched off
// and a notice beside it says why, with a link to upgrade.
function updatePlanInfo(plan) {
    const countEl = document.getElementById('plan-count');
    const newBtn = document.getElementById('new-storyboard-btn');
    const noticeEl = document.getElementById('plan-limit-message');
    if (!countEl) return;

    countEl.textContent = planCountText(plan);
    countEl.hidden = false;

    const full = !plan.can_create;
    noticeEl.hidden = !full;
    newBtn.classList.toggle('disabled', full);
    if (full) {
        document.getElementById('plan-limit-text').textContent =
            `You have used every project on your plan. ${plan.upgrade_message || ''}`.trim();
        newBtn.setAttribute('aria-disabled', 'true');
        newBtn.setAttribute('aria-describedby', 'plan-limit-message');
        newBtn.setAttribute('tabindex', '-1');
    } else {
        newBtn.removeAttribute('aria-disabled');
        newBtn.removeAttribute('aria-describedby');
        newBtn.removeAttribute('tabindex');
    }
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
                ${item(`editStoryboardModal(${sb.id})`, 'bi-pencil', 'Rename')}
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

// Render the selected folder's projects as tiles
function renderStoryboards() {
    const container = document.getElementById('storyboards-container');
    const visible = visibleStoryboards();
    const none = storyboards.length === 0;
    container.innerHTML = '';
    document.getElementById('folder-heading').textContent = selectedFolderName();
    document.getElementById('storyboards-empty').hidden = !none;
    document.getElementById('chooser-layout').hidden = none;
    document.getElementById('folder-empty').hidden = none || visible.length > 0;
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
                <p class="project-tile-meta">${projectSummary(sb)}</p>
                <p class="project-tile-meta">Edited ${formatRelativeTime(sb.edited_at || sb.updated_at || sb.created_at)}</p>
            </div>
        `;
        tile.prepend(sceneStrip(sb));
        container.appendChild(tile);
    });
}

// Create storyboard form handler
document.getElementById('create-storyboard-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    
    const formData = new FormData(e.target);
    const data = {
        title: formData.get('title'),
        description: formData.get('description') || null
    };
    
    try {
        const newStoryboard = await apiRequest('/api/storyboards', {
            method: 'POST',
            body: JSON.stringify(data)
        });
        
        
        // Close modal
        const modal = bootstrap.Modal.getInstance(document.getElementById('createStoryboardModal'));
        modal.hide();
        
        // Redirect to new storyboard
        setTimeout(() => {
            window.location.href = `/storyboards/${newStoryboard.id}`;
        }, 500);
        
    } catch (error) {
        console.error('Failed to create storyboard:', error);
        showFlashMessage("Couldn't create the project. Check your connection and try again.", 'danger');
    }
});

// Handle /storyboards/new route
if (window.location.pathname === '/storyboards/new') {
    const modal = new bootstrap.Modal(document.getElementById('createStoryboardModal'));
    modal.show();
    
    // Redirect to /storyboards when modal is closed
    document.getElementById('createStoryboardModal').addEventListener('hidden.bs.modal', () => {
        window.location.href = '/storyboards';
    });
}

function findStoryboard(id) {
    return storyboards.find(sb => sb.id === id);
}

// Rename a project from its card, updating the card in place
function editStoryboardModal(id) {
    openEditProjectModal(findStoryboard(id), (updated) => {
        Object.assign(findStoryboard(id), updated);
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
