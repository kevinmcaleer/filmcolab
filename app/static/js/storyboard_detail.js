// Storyboard detail page with cards

// Check authentication
if (!requireAuth()) {
    throw new Error('Not authenticated');
}

// Get storyboard ID from URL
const storyboardId = parseInt(window.location.pathname.split('/')[2]);
let storyboard = null;
let cards = [];
let sortable = null;

// Load data on page load
document.addEventListener('DOMContentLoaded', async () => {
    await loadStoryboard();
    await loadCards();
    initializeSortable();
});

// Load storyboard details
async function loadStoryboard() {
    try {
        storyboard = await apiRequest(`/api/storyboards/${storyboardId}`);
        document.getElementById('storyboard-title').textContent = storyboard.title;
        if (storyboard.description) {
            document.getElementById('storyboard-description').textContent = storyboard.description;
        }
    } catch (error) {
        console.error('Failed to load storyboard:', error);
        showFlashMessage('Failed to load storyboard', 'danger');
    }
}

// Load cards
async function loadCards() {
    const loadingEl = document.getElementById('cards-loading');
    const containerEl = document.getElementById('cards-container');
    const emptyEl = document.getElementById('cards-empty');
    
    try {
        const response = await apiRequest(`/api/storyboards/${storyboardId}/cards`);
        cards = response.cards || [];
        
        loadingEl.style.display = 'none';
        
        if (cards.length === 0) {
            emptyEl.style.display = 'block';
        } else {
            containerEl.style.display = 'grid';
            renderCards();
        }
    } catch (error) {
        console.error('Failed to load cards:', error);
        showFlashMessage('Failed to load cards', 'danger');
        loadingEl.style.display = 'none';
    }
}

// Render cards
function renderCards() {
    const container = document.getElementById('cards-container');
    container.innerHTML = '';
    
    cards.forEach((card, index) => {
        const cardEl = createCardElement(card, index + 1);
        container.appendChild(cardEl);
    });
}

// Create card element
function createCardElement(card, number) {
    const div = document.createElement('div');
    div.className = 'storyboard-card';
    div.dataset.cardId = card.id;
    
    const typeClass = `card-type-${card.card_type}`;
    const content = card.markdown_content ? marked.parse(card.markdown_content) : '';
    
    div.innerHTML = `
        <div class="card-header-bar">
            <span class="card-number">#${number}</span>
            <span class="card-type-badge ${typeClass}">${card.card_type}</span>
        </div>
        <div class="card-title-text">${escapeHtml(card.title)}</div>
        <div class="card-content">${content}</div>
        ${card.duration || card.camera_direction ? `
        <div class="card-meta">
            ${card.duration ? `
                <div class="card-meta-item">
                    <i class="bi bi-clock"></i>
                    <span>${formatDuration(card.duration)}</span>
                </div>
            ` : ''}
            ${card.camera_direction ? `
                <div class="card-meta-item">
                    <i class="bi bi-camera-video"></i>
                    <span>${escapeHtml(card.camera_direction)}</span>
                </div>
            ` : ''}
        </div>
        ` : ''}
        <div class="card-actions">
            <button class="btn btn-sm btn-outline-primary" onclick="editCard(${card.id})">
                <i class="bi bi-pencil"></i>
            </button>
        </div>
    `;
    
    // Make card clickable to edit
    div.style.cursor = 'pointer';
    div.onclick = (e) => {
        if (!e.target.closest('.card-actions')) {
            editCard(card.id);
        }
    };
    
    return div;
}

// Initialize drag-and-drop sorting
function initializeSortable() {
    const container = document.getElementById('cards-container');
    if (!container) return;
    
    sortable = new Sortable(container, {
        animation: 150,
        ghostClass: 'sortable-ghost',
        dragClass: 'sortable-drag',
        onEnd: async (evt) => {
            const cardId = parseInt(evt.item.dataset.cardId);
            const newPosition = evt.newIndex + 1;
            
            try {
                await apiRequest(`/api/storyboards/${storyboardId}/cards/${cardId}/reorder`, {
                    method: 'PUT',
                    body: JSON.stringify({ new_position: newPosition })
                });
                
                await loadCards();
            } catch (error) {
                console.error('Failed to reorder card:', error);
                showFlashMessage('Failed to reorder card', 'danger');
                await loadCards();
            }
        }
    });
}

// Add new card
async function addCard() {
    document.getElementById('card-id').value = '';
    document.getElementById('card-editor-form').reset();
    document.getElementById('delete-card-btn').style.display = 'none';
    
    const modal = new bootstrap.Modal(document.getElementById('cardEditorModal'));
    modal.show();
}

// Edit card
async function editCard(cardId) {
    const card = cards.find(c => c.id === cardId);
    if (!card) return;
    
    document.getElementById('card-id').value = card.id;
    document.getElementById('card-title').value = card.title;
    document.getElementById('card-type').value = card.card_type;
    document.getElementById('card-content').value = card.markdown_content || '';
    document.getElementById('card-duration').value = card.duration || '';
    document.getElementById('card-camera').value = card.camera_direction || '';
    document.getElementById('card-description').value = card.description || '';
    document.getElementById('delete-card-btn').style.display = 'block';
    
    const modal = new bootstrap.Modal(document.getElementById('cardEditorModal'));
    modal.show();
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
        description: formData.get('description') || null
    };
    
    try {
        if (cardId) {
            // Update existing card
            await apiRequest(`/api/storyboards/${storyboardId}/cards/${cardId}`, {
                method: 'PUT',
                body: JSON.stringify(data)
            });
            showFlashMessage('Card updated successfully', 'success');
        } else {
            // Create new card
            await apiRequest(`/api/storyboards/${storyboardId}/cards`, {
                method: 'POST',
                body: JSON.stringify(data)
            });
            showFlashMessage('Card created successfully', 'success');
        }
        
        const modal = bootstrap.Modal.getInstance(document.getElementById('cardEditorModal'));
        modal.hide();
        
        await loadCards();
    } catch (error) {
        console.error('Failed to save card:', error);
        showFlashMessage('Failed to save card', 'danger');
    }
});

// Delete card
async function deleteCard() {
    const cardId = document.getElementById('card-id').value;
    if (!cardId) return;
    
    if (!confirm('Are you sure you want to delete this card?')) {
        return;
    }
    
    try {
        await apiRequest(`/api/storyboards/${storyboardId}/cards/${cardId}`, {
            method: 'DELETE'
        });
        
        showFlashMessage('Card deleted successfully', 'success');
        
        const modal = bootstrap.Modal.getInstance(document.getElementById('cardEditorModal'));
        modal.hide();
        
        await loadCards();
    } catch (error) {
        console.error('Failed to delete card:', error);
        showFlashMessage('Failed to delete card', 'danger');
    }
}

// Storyboard actions
async function editStoryboard() {
    // TODO: Implement edit storyboard modal
    showFlashMessage('Edit storyboard feature coming soon', 'info');
}

async function shareStoryboard() {
    // TODO: Implement share/collaboration
    showFlashMessage('Share feature coming soon', 'info');
}

async function exportStoryboard() {
    // TODO: Implement export
    showFlashMessage('Export feature coming soon', 'info');
}

async function deleteStoryboard() {
    if (!confirm('Are you sure you want to delete this entire storyboard? This cannot be undone.')) {
        return;
    }
    
    try {
        await apiRequest(`/api/storyboards/${storyboardId}`, {
            method: 'DELETE'
        });
        
        showFlashMessage('Storyboard deleted successfully', 'success');
        setTimeout(() => {
            window.location.href = '/storyboards';
        }, 1000);
    } catch (error) {
        console.error('Failed to delete storyboard:', error);
        showFlashMessage('Failed to delete storyboard', 'danger');
    }
}

// Escape HTML
function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}
