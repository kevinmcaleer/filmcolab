// Storyboards list page

// Check authentication
if (!requireAuth()) {
    throw new Error('Not authenticated');
}

let storyboards = [];
let showArchived = false;

// Load storyboards on page load
document.addEventListener('DOMContentLoaded', async () => {
    await loadStoryboards();
});

// Load storyboards from API
async function loadStoryboards() {
    const loadingEl = document.getElementById('storyboards-loading');
    const containerEl = document.getElementById('storyboards-container');
    const emptyEl = document.getElementById('storyboards-empty');

    try {
        const query = showArchived ? '?include_archived=true' : '';
        const response = await apiRequest(`/api/storyboards${query}`);
        storyboards = response.storyboards || [];

        loadingEl.style.display = 'none';
        emptyEl.style.display = storyboards.length === 0 ? 'block' : 'none';
        containerEl.style.display = storyboards.length === 0 ? 'none' : 'flex';
        renderStoryboards();

        // Update plan info
        if (response.plan) {
            updatePlanInfo(response.plan);
        }
    } catch (error) {
        console.error('Failed to load storyboards:', error);
        showFlashMessage('Failed to load storyboards', 'danger');
        loadingEl.style.display = 'none';
    }
}

// Update plan info display
function updatePlanInfo(plan) {
    const planInfoEl = document.getElementById('plan-info');
    const planCountEl = document.getElementById('plan-count');
    const newBtn = document.getElementById('new-storyboard-btn');
    const limitMsgEl = document.getElementById('plan-limit-message');

    if (!planInfoEl || !planCountEl) return;

    // Show storyboard count
    planInfoEl.style.display = 'block';
    if (plan.storyboard_limit === -1) {
        planCountEl.textContent = `${plan.storyboard_count} storyboard(s) (unlimited)`;
    } else {
        planCountEl.textContent = `${plan.storyboard_count} of ${plan.storyboard_limit} storyboard(s)`;
    }

    // Handle create button state
    if (!plan.can_create && newBtn) {
        newBtn.classList.remove('btn-primary');
        newBtn.classList.add('btn-secondary', 'disabled');
        newBtn.removeAttribute('href');
        newBtn.style.pointerEvents = 'none';

        if (limitMsgEl && plan.upgrade_message) {
            limitMsgEl.style.display = 'block';
            limitMsgEl.innerHTML = `<i class="bi bi-exclamation-triangle"></i> ${plan.upgrade_message}`;
        }
    }
}

// Render storyboards grid
function renderStoryboards() {
    const container = document.getElementById('storyboards-container');
    container.innerHTML = '';

    storyboards.forEach(sb => {
        const card = document.createElement('div');
        card.className = 'col-sm-6 col-lg-4 col-xl-3';
        card.innerHTML = `
            <div class="card h-100 storyboard-card${sb.archived_at ? ' storyboard-archived' : ''}" role="button" data-storyboard-id="${sb.id}">
                <div class="card-body">
                    <h5 class="card-title">${escapeHtml(sb.title)}${sb.archived_at ? ' <span class="badge text-bg-secondary align-middle">Archived</span>' : ''}</h5>
                    ${sb.description ? `<p class="card-text text-muted small">${escapeHtml(sb.description)}</p>` : ''}
                </div>
                <div class="card-footer bg-transparent">
                    <div class="d-flex justify-content-between align-items-center">
                        <small class="text-muted">
                            <i class="bi bi-calendar"></i> ${formatDate(sb.created_at)}
                        </small>
                        ${canManageProject(sb) ? `<div class="btn-group storyboard-actions">
                            <button class="btn btn-sm btn-outline-secondary" onclick="event.stopPropagation(); editStoryboardModal(${sb.id})" title="Rename" aria-label="Rename ${escapeHtml(sb.title)}">
                                <i class="bi bi-pencil"></i>
                            </button>
                            ${sb.archived_at
                                ? `<button class="btn btn-sm btn-outline-secondary" onclick="event.stopPropagation(); archiveStoryboard(${sb.id}, false)" title="Unarchive" aria-label="Unarchive ${escapeHtml(sb.title)}"><i class="bi bi-box-arrow-up"></i></button>`
                                : `<button class="btn btn-sm btn-outline-secondary" onclick="event.stopPropagation(); archiveStoryboard(${sb.id}, true)" title="Archive" aria-label="Archive ${escapeHtml(sb.title)}"><i class="bi bi-archive"></i></button>`}
                            <button class="btn btn-sm btn-outline-danger" onclick="event.stopPropagation(); deleteStoryboardConfirm(${sb.id})" title="Delete" aria-label="Delete ${escapeHtml(sb.title)}">
                                <i class="bi bi-trash"></i>
                            </button>
                        </div>` : `<span class="badge text-bg-light" title="Shared with you">${escapeHtml(sb.role || 'shared')}</span>`}
                    </div>
                </div>
            </div>
        `;

        // Make the whole card clickable
        card.querySelector('.storyboard-card').addEventListener('click', () => {
            window.location.href = `/storyboards/${sb.id}`;
        });

        container.appendChild(card);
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
        
        showFlashMessage('Storyboard created successfully!', 'success');
        
        // Close modal
        const modal = bootstrap.Modal.getInstance(document.getElementById('createStoryboardModal'));
        modal.hide();
        
        // Redirect to new storyboard
        setTimeout(() => {
            window.location.href = `/storyboards/${newStoryboard.id}`;
        }, 500);
        
    } catch (error) {
        console.error('Failed to create storyboard:', error);
        showFlashMessage('Failed to create storyboard', 'danger');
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
