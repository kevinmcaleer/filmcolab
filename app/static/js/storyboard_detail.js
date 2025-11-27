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
let websocket = null;
let wsReconnectAttempts = 0;
const MAX_RECONNECT_ATTEMPTS = 5;

// Load data on page load
document.addEventListener('DOMContentLoaded', async () => {
    await loadStoryboard();
    await loadCharacters(false); // Load characters first (for Resources section)
    await loadLocations(); // Load locations (for Locations section)
    await loadCards(true); // Then load cards and update markdown (includes Resources)
    initializeSortable();
    initializeMarkdownEditor();
    initializeWebSocket();
});

// Load storyboard details
async function loadStoryboard() {
    try {
        storyboard = await apiRequest(`/api/storyboards/${storyboardId}`);
        document.getElementById('storyboard-title').textContent = storyboard.title;
    } catch (error) {
        console.error('Failed to load storyboard:', error);
        showFlashMessage('Failed to load storyboard', 'danger');
    }
}

// Load cards
async function loadCards(forceUpdateMarkdown = false) {
    const loadingEl = document.getElementById('cards-loading');
    const containerEl = document.getElementById('cards-container');
    const emptyEl = document.getElementById('cards-empty');

    try {
        const response = await apiRequest(`/api/storyboards/${storyboardId}/cards`);
        cards = response.cards || [];

        loadingEl.style.display = 'none';

        if (cards.length === 0) {
            emptyEl.style.display = 'block';
            containerEl.style.display = 'none';
        } else {
            emptyEl.style.display = 'none';
            containerEl.style.display = 'grid';
            renderCards();
        }

        // Only sync markdown editor if user isn't editing it
        const editor = document.getElementById('markdown-editor');
        if (forceUpdateMarkdown || !editor || document.activeElement !== editor) {
            updateMarkdownFromCards();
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
        // Create wrapper with insertion point
        const wrapper = document.createElement('div');
        wrapper.className = 'card-wrapper';

        // Add insertion point (+ button on hover)
        const insertPoint = document.createElement('div');
        insertPoint.className = 'card-insert-point';
        insertPoint.innerHTML = '<button class="card-insert-btn" title="Insert card here">+</button>';
        insertPoint.addEventListener('click', (e) => {
            e.stopPropagation();
            insertCardAtPosition(index + 1); // Position is 1-indexed
        });
        wrapper.appendChild(insertPoint);

        // Add the card
        const cardEl = createCardElement(card, index + 1);
        wrapper.appendChild(cardEl);

        container.appendChild(wrapper);
    });

    // Add permanent "+" button at the end
    const addWrapper = document.createElement('div');
    addWrapper.className = 'card-add-wrapper';
    addWrapper.innerHTML = `
        <div class="card-add-btn">
            <i class="bi bi-plus-circle"></i>
            <span>Add Card</span>
        </div>
    `;
    addWrapper.addEventListener('click', () => {
        insertCardAtPosition(cards.length + 1); // Add at the end
    });
    container.appendChild(addWrapper);
}

// Insert a new card at a specific position
async function insertCardAtPosition(position) {
    try {
        const newCard = await apiRequest(`/api/storyboards/${storyboardId}/cards`, {
            method: 'POST',
            body: JSON.stringify({
                title: 'New Card',
                card_type: 'scene',
                position: position
            })
        });

        if (newCard) {
            // Reload cards to get correct ordering
            await loadCards(true);

            // Highlight the new card
            setTimeout(() => {
                const container = document.getElementById('cards-container');
                const cardElements = container.querySelectorAll('.storyboard-card');
                const newCardEl = cardElements[position - 1];
                if (newCardEl) {
                    newCardEl.style.transition = 'box-shadow 0.3s, transform 0.3s';
                    newCardEl.style.boxShadow = '0 0 15px rgba(13, 110, 253, 0.5)';
                    newCardEl.style.transform = 'scale(1.02)';

                    setTimeout(() => {
                        newCardEl.style.boxShadow = '';
                        newCardEl.style.transform = '';
                    }, 1500);
                }
            }, 100);
        }
    } catch (error) {
        console.error('Failed to insert card:', error);
        showFlashMessage('Failed to add card', 'danger');
    }
}

// Create card element
function createCardElement(card, number) {
    const div = document.createElement('div');
    div.className = 'storyboard-card';
    div.dataset.cardId = card.id;

    const typeClass = `card-type-${card.card_type}`;
    const scriptContent = card.markdown_content ? marked.parse(card.markdown_content) : '';

    // Generate placeholder image URL based on camera direction
    const placeholderUrl = `/api/placeholders/image${card.camera_direction ? `?camera_direction=${encodeURIComponent(card.camera_direction)}` : ''}`;

    div.innerHTML = `
        <div class="card-header-bar">
            <span class="card-number">#${number}</span>
            <div class="card-header-right">
                <span class="card-type-badge ${typeClass}">${card.card_type}</span>
                <button class="btn btn-sm btn-outline-primary card-edit-btn" onclick="event.stopPropagation(); editCard(${card.id})" title="Edit card">
                    <i class="bi bi-pencil"></i>
                </button>
                <button class="btn btn-sm btn-outline-danger card-delete-btn" onclick="event.stopPropagation(); deleteCardDirect(${card.id})" title="Delete card">
                    <i class="bi bi-trash"></i>
                </button>
            </div>
        </div>
        <div class="card-placeholder-image">
            <img src="${placeholderUrl}" alt="Shot placeholder" loading="lazy">
        </div>
        <div class="card-title-text">${escapeHtml(card.title)}</div>
        ${scriptContent ? `
        <div class="card-script">
            <div class="card-script-label">Script</div>
            <div class="card-script-content">${scriptContent}</div>
        </div>
        ` : ''}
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
    `;
    
    // Make card clickable to edit
    div.style.cursor = 'pointer';
    div.onclick = (e) => {
        if (!e.target.closest('.card-edit-btn') && !e.target.closest('.card-delete-btn')) {
            editCard(card.id);
        }
    };

    return div;
}

// Delete card directly from card view with confirmation
async function deleteCardDirect(cardId) {
    if (!confirm('Are you sure you want to delete this card? This action cannot be undone.')) {
        return;
    }

    try {
        await apiRequest(`/api/storyboards/${storyboardId}/cards/${cardId}`, {
            method: 'DELETE'
        });

        // Remove from local array and re-render
        cards = cards.filter(c => c.id !== cardId);
        renderCards();

        // Update empty state if needed
        const containerEl = document.getElementById('cards-container');
        const emptyEl = document.getElementById('cards-empty');
        if (cards.length === 0) {
            containerEl.style.display = 'none';
            emptyEl.style.display = 'block';
        }

        // Update markdown editor
        updateMarkdownFromCards();
    } catch (error) {
        console.error('Failed to delete card:', error);
        showFlashMessage('Failed to delete card', 'danger');
    }
}

// Initialize drag-and-drop sorting
function initializeSortable() {
    const container = document.getElementById('cards-container');
    if (!container) return;

    sortable = new Sortable(container, {
        animation: 150,
        ghostClass: 'sortable-ghost',
        dragClass: 'sortable-drag',
        draggable: '.card-wrapper', // Only drag card wrappers, not the add button
        filter: '.card-add-wrapper', // Don't allow dragging the add button
        onEnd: async (evt) => {
            // Get card ID from the nested storyboard-card element
            const cardEl = evt.item.querySelector('.storyboard-card');
            if (!cardEl) return;

            const cardId = parseInt(cardEl.dataset.cardId);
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
        camera_direction: formData.get('camera_direction') || null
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

// Export to Final Cut Pro XML
async function exportFCPXML() {
    try {
        showFlashMessage('Generating Final Cut Pro XML...', 'info');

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

        showFlashMessage('Final Cut Pro XML exported! Extract the ZIP and import the .fcpxml file.', 'success');
    } catch (error) {
        console.error('Failed to export FCPXML:', error);
        showFlashMessage(`Export failed: ${error.message}`, 'danger');
    }
}

// Export to JSON
async function exportJSON() {
    try {
        showFlashMessage('Generating JSON export...', 'info');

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

        showFlashMessage('JSON exported successfully!', 'success');
    } catch (error) {
        console.error('Failed to export JSON:', error);
        showFlashMessage(`Export failed: ${error.message}`, 'danger');
    }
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

// Initialize markdown editor
function initializeMarkdownEditor() {
    updateMarkdownFromCards();

    // Add real-time sync from markdown to cards (debounced)
    const editor = document.getElementById('markdown-editor');
    if (editor) {
        let debounceTimer;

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
            isEditingMarkdown = true;
            clearTimeout(debounceTimer);
            debounceTimer = setTimeout(async () => {
                // Sync characters from Resources section first
                await syncResourcesFromMarkdown();
                // Sync locations from Locations section
                await syncLocationsFromMarkdown();
                // Then sync cards
                await syncMarkdownToCardsRealtime();
                // Clear editing flag after sync completes
                isEditingMarkdown = false;
            }, 1000); // Wait 1 second after user stops typing
        });
    }
}

// Real-time sync from markdown to cards (without full delete/recreate)
async function syncMarkdownToCardsRealtime() {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return;

    const markdown = editor.value;
    const scenes = parseMarkdownToScenes(markdown);

    if (scenes.length === 0) {
        return; // Don't sync if no valid scenes
    }

    try {
        // Compare scenes with existing cards and sync
        const existingCards = [...cards];
        const updates = [];
        const previousCardCount = existingCards.length;

        for (let i = 0; i < scenes.length; i++) {
            const scene = scenes[i];
            const existingCard = existingCards[i];

            if (existingCard) {
                // Update existing card if changed (trim for comparison)
                const titleChanged = (existingCard.title || '').trim() !== (scene.title || '').trim();
                const contentChanged = (existingCard.markdown_content || '').trim() !== (scene.content || '').trim();
                const cameraChanged = (existingCard.camera_direction || '') !== (scene.cameraDirection || '');
                const durationChanged = existingCard.duration !== scene.duration;

                if (titleChanged || contentChanged || cameraChanged || durationChanged) {
                    updates.push(apiRequest(`/api/storyboards/${storyboardId}/cards/${existingCard.id}`, {
                        method: 'PUT',
                        body: JSON.stringify({
                            title: scene.title,
                            markdown_content: scene.content || null,
                            camera_direction: scene.cameraDirection || null,
                            duration: scene.duration || null
                        })
                    }));
                }
            } else {
                // Create new card
                console.log('Creating new card:', scene.title, '(type:', scene.type || 'scene', ')');
                updates.push(apiRequest(`/api/storyboards/${storyboardId}/cards`, {
                    method: 'POST',
                    body: JSON.stringify({
                        title: scene.title,
                        card_type: scene.type || 'scene',
                        markdown_content: scene.content || null,
                        camera_direction: scene.cameraDirection || null,
                        duration: scene.duration || null
                    })
                }));
            }
        }

        // Delete extra cards if markdown has fewer scenes
        for (let i = scenes.length; i < existingCards.length; i++) {
            updates.push(apiRequest(`/api/storyboards/${storyboardId}/cards/${existingCards[i].id}`, {
                method: 'DELETE'
            }));
        }

        if (updates.length > 0) {
            await Promise.all(updates);
            // Reload cards but don't update markdown (to avoid cursor jump)
            const response = await apiRequest(`/api/storyboards/${storyboardId}/cards`);
            cards = response.cards || [];

            const containerEl = document.getElementById('cards-container');
            const emptyEl = document.getElementById('cards-empty');

            if (cards.length === 0) {
                emptyEl.style.display = 'block';
                containerEl.style.display = 'none';
            } else {
                emptyEl.style.display = 'none';
                containerEl.style.display = 'grid';
                renderCards();

                // Highlight new cards briefly
                if (cards.length > previousCardCount) {
                    highlightNewCards(previousCardCount);
                }
            }
        }
    } catch (error) {
        console.error('Failed to sync markdown to cards:', error);
    }
}

// Highlight newly created cards
function highlightNewCards(startIndex) {
    const container = document.getElementById('cards-container');
    if (!container) return;

    const cardElements = container.querySelectorAll('.storyboard-card');
    for (let i = startIndex; i < cardElements.length; i++) {
        const card = cardElements[i];
        card.style.transition = 'box-shadow 0.3s, transform 0.3s';
        card.style.boxShadow = '0 0 15px rgba(13, 110, 253, 0.5)';
        card.style.transform = 'scale(1.02)';

        setTimeout(() => {
            card.style.boxShadow = '';
            card.style.transform = '';
        }, 1500);
    }
}

// Convert cards to markdown format
function cardsToMarkdown() {
    if (!cards || cards.length === 0) {
        let markdown = `// Title: ${storyboard?.title || 'Untitled Storyboard'}\n`;
        // Include Resources section if characters exist
        if (characters && characters.length > 0) {
            markdown += generateResourcesSection();
        }
        // Include Locations section if locations exist
        if (locations && locations.length > 0) {
            markdown += generateLocationsSection();
        }
        markdown += `\n### INT. SCENE - DAY\n\nYour scene description here...\n\n! WIDE SHOT\n\nShot description here...`;
        return markdown;
    }

    let markdown = `// Title: ${storyboard.title}\n`;
    if (storyboard.description) {
        markdown += `// Description: ${storyboard.description}\n`;
    }
    // Include Resources section if characters exist
    if (characters && characters.length > 0) {
        markdown += generateResourcesSection();
    }
    // Include Locations section if locations exist
    if (locations && locations.length > 0) {
        markdown += generateLocationsSection();
    }
    markdown += '\n';

    let lastWasScene = false;

    cards.forEach((card, index) => {
        const isShot = card.card_type === 'shot';

        // Add separator between scenes (but not between shots within a scene)
        if (index > 0 && !isShot && lastWasScene) {
            markdown += '\n---\n\n';
        } else if (index > 0) {
            markdown += '\n';
        }

        if (isShot) {
            // Shot card - use ! marker
            markdown += `! ${card.title}\n\n`;
        } else {
            // Scene card - use ### header
            markdown += `### ${card.title.toUpperCase()}\n\n`;
            lastWasScene = true;
        }

        // Add content
        if (card.markdown_content) {
            markdown += card.markdown_content + '\n';
        }

        // Add duration comment if present
        if (card.duration) {
            markdown += `\n// Duration: ${card.duration}s\n`;
        }
    });

    return markdown;
}

// Update markdown editor from cards
function updateMarkdownFromCards() {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return;

    // Don't overwrite if user is actively editing
    if (isEditingMarkdown) {
        console.log('Skipping markdown update - user is editing');
        return;
    }

    editor.value = cardsToMarkdown();
}

// Parse markdown and create/update cards
async function syncMarkdownToCards() {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return;
    
    const markdown = editor.value;
    
    // Parse the markdown into scenes
    const scenes = parseMarkdownToScenes(markdown);
    
    if (scenes.length === 0) {
        showFlashMessage('No scenes found in markdown', 'warning');
        return;
    }
    
    try {
        // Delete all existing cards
        for (const card of cards) {
            await apiRequest(`/api/storyboards/${storyboardId}/cards/${card.id}`, {
                method: 'DELETE'
            });
        }
        
        // Create new cards from parsed scenes/shots
        for (let i = 0; i < scenes.length; i++) {
            const scene = scenes[i];
            await apiRequest(`/api/storyboards/${storyboardId}/cards`, {
                method: 'POST',
                body: JSON.stringify({
                    title: scene.title,
                    card_type: scene.type || 'scene',
                    markdown_content: scene.content,
                    camera_direction: scene.cameraDirection || null,
                    duration: scene.duration || null
                })
            });
        }
        
        showFlashMessage('Cards updated from markdown!', 'success');
        await loadCards();
        
    } catch (error) {
        console.error('Failed to sync markdown:', error);
        showFlashMessage('Failed to update cards from markdown', 'danger');
    }
}

// Parse markdown into scene and shot objects
function parseMarkdownToScenes(markdown) {
    const cards = [];
    const lines = markdown.split('\n');

    let currentCard = null;
    let contentLines = [];
    let currentDuration = null;

    // Helper to save current card
    function saveCurrentCard() {
        if (currentCard) {
            currentCard.content = contentLines.join('\n').trim();
            // Use explicit duration if set, otherwise auto-calculate from content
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
        currentDuration = null;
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
            // Extract duration if present
            const durationMatch = trimmedLine.match(/Duration:\s*(\d+)/i);
            if (durationMatch) {
                currentDuration = parseInt(durationMatch[1]);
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
            currentCard = {
                title: trimmedLine.replace(/^###\s*/, '').trim(),
                type: 'scene',
                cameraDirection: null,
                content: '',
                duration: null
            };
            continue;
        }

        // Shot marker (! format) - starts a new shot card
        if (trimmedLine.startsWith('!') && trimmedLine.length > 1) {
            saveCurrentCard();
            const shotTitle = trimmedLine.replace(/^!\s*/, '').trim();
            currentCard = {
                title: shotTitle || 'Shot',
                type: 'shot',
                cameraDirection: shotTitle, // Shot title is also the camera direction
                content: '',
                duration: null
            };
            continue;
        }

        // Regular content line
        if (currentCard) {
            contentLines.push(line);
        }
    }

    // Save the last card
    saveCurrentCard();

    return cards;
}

// Add card from button
function addCardFromButton() {
    document.getElementById('card-id').value = '';
    document.getElementById('card-editor-form').reset();
    document.getElementById('card-title').value = 'New Scene';
    document.getElementById('delete-card-btn').style.display = 'none';

    const modal = new bootstrap.Modal(document.getElementById('cardEditorModal'));
    modal.show();
}

// Format duration helper
function formatDuration(seconds) {
    if (seconds < 60) {
        return `${seconds}s`;
    }
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}m ${secs}s`;
}

// Calculate duration from text content
// Based on average speaking pace of ~150 words per minute (2.5 words/second)
// Plus pause at beginning (1s) and end (1s)
function calculateDuration(text) {
    if (!text || text.trim().length === 0) {
        return 3; // Minimum 3 seconds for empty/visual-only scenes
    }

    // Count words (split on whitespace)
    const words = text.trim().split(/\s+/).filter(w => w.length > 0);
    const wordCount = words.length;

    // Calculate speaking time: ~150 words per minute = 2.5 words per second
    const speakingTime = Math.ceil(wordCount / 2.5);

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
            updateConnectionStatus(false);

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
            showFlashMessage(`Another user joined (${message.active_users} online)`, 'info');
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

        case 'pong':
            // Connection is alive
            break;

        default:
            console.log('Unknown message type:', message.type);
    }
}

function handleCardCreated(cardData, userId) {
    // Add the new card to our local array
    cards.push(cardData);
    cards.sort((a, b) => a.position - b.position);

    // Re-render cards
    renderCards();

    // Only update markdown if user isn't editing it
    const editor = document.getElementById('markdown-editor');
    if (!editor || document.activeElement !== editor) {
        updateMarkdownFromCards();
    }
}

function handleCardUpdated(cardData, userId) {
    // Find and update the card in our local array
    const index = cards.findIndex(c => c.id === cardData.id);
    if (index !== -1) {
        cards[index] = { ...cards[index], ...cardData };
    }

    // Re-render cards
    renderCards();

    // Only update markdown if user isn't editing it
    const editor = document.getElementById('markdown-editor');
    if (!editor || document.activeElement !== editor) {
        updateMarkdownFromCards();
    }
}

function handleCardDeleted(cardId, userId) {
    // Remove the card from our local array
    cards = cards.filter(c => c.id !== cardId);

    // Re-render cards
    renderCards();

    // Only update markdown if user isn't editing it
    const editor = document.getElementById('markdown-editor');
    if (!editor || document.activeElement !== editor) {
        updateMarkdownFromCards();
    }

    // Update empty state if needed
    const containerEl = document.getElementById('cards-container');
    const emptyEl = document.getElementById('cards-empty');
    if (cards.length === 0) {
        containerEl.style.display = 'none';
        emptyEl.style.display = 'block';
    }
}

function handleCardReordered(cardId, newPosition, userId) {
    // Reload cards to get correct positions
    loadCards();
}

function updateConnectionStatus(connected) {
    // Update UI to show connection status
    let statusEl = document.getElementById('ws-status');
    if (!statusEl) {
        // Create status indicator if it doesn't exist
        const headerEl = document.querySelector('.d-flex.justify-content-between');
        if (headerEl) {
            statusEl = document.createElement('span');
            statusEl.id = 'ws-status';
            statusEl.className = 'badge ms-2';
            statusEl.style.fontSize = '0.7rem';
            const titleEl = document.getElementById('storyboard-title');
            if (titleEl) {
                titleEl.parentNode.insertBefore(statusEl, titleEl.nextSibling);
            }
        }
    }

    if (statusEl) {
        if (connected) {
            statusEl.className = 'badge bg-success ms-2';
            statusEl.innerHTML = '<i class="bi bi-wifi"></i> Live';
        } else {
            statusEl.className = 'badge bg-secondary ms-2';
            statusEl.innerHTML = '<i class="bi bi-wifi-off"></i> Offline';
        }
    }
}

function updateActiveUsers(count) {
    let usersEl = document.getElementById('active-users');
    if (!usersEl) {
        const statusEl = document.getElementById('ws-status');
        if (statusEl) {
            usersEl = document.createElement('span');
            usersEl.id = 'active-users';
            usersEl.className = 'badge bg-info ms-2';
            usersEl.style.fontSize = '0.7rem';
            statusEl.parentNode.insertBefore(usersEl, statusEl.nextSibling);
        }
    }

    if (usersEl) {
        usersEl.innerHTML = `<i class="bi bi-people"></i> ${count}`;
        usersEl.title = `${count} user(s) online`;
    }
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
        divider.classList.remove('hidden');
        btn.classList.add('active');
    } else {
        pane.classList.add('hidden');
        divider.classList.add('hidden');
        btn.classList.remove('active');
    }
}

// ============================================
// Character Management
// ============================================

let characters = [];
let charactersPaneVisible = false;
let isEditingMarkdown = false; // Flag to prevent overwriting user edits

// Toggle characters pane visibility
function toggleCharactersPane() {
    const pane = document.getElementById('characters-pane');
    const btn = document.getElementById('characters-toggle-btn');

    charactersPaneVisible = !charactersPaneVisible;

    if (charactersPaneVisible) {
        pane.classList.remove('hidden');
        btn.classList.add('active');
        loadCharacters();
    } else {
        pane.classList.add('hidden');
        btn.classList.remove('active');
    }
}

// Load characters from API
async function loadCharacters(updateMarkdown = true) {
    try {
        const response = await apiRequest(`/api/storyboards/${storyboardId}/characters`);
        characters = response.characters || [];
        renderCharacters();

        // Update Resources section in markdown
        if (updateMarkdown) {
            updateResourcesInMarkdown();
        }
    } catch (error) {
        console.error('Failed to load characters:', error);
        showFlashMessage('Failed to load characters', 'danger');
    }
}

// Render characters list
function renderCharacters() {
    const listEl = document.getElementById('characters-list');
    const emptyEl = document.getElementById('characters-empty');

    if (characters.length === 0) {
        listEl.innerHTML = '';
        emptyEl.style.display = 'block';
        return;
    }

    emptyEl.style.display = 'none';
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
    form.style.display = 'block';
    document.getElementById('new-character-name').focus();
}

// Hide add character form
function hideAddCharacterForm() {
    const form = document.getElementById('add-character-form');
    form.style.display = 'none';
    document.getElementById('new-character-name').value = '';
    document.getElementById('new-character-description').value = '';
}

// Create new character
async function createCharacter(event) {
    event.preventDefault();

    const name = document.getElementById('new-character-name').value.trim();
    const description = document.getElementById('new-character-description').value.trim();

    if (!name) {
        showFlashMessage('Character name is required', 'warning');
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

        showFlashMessage('Character created', 'success');
        hideAddCharacterForm();
        await loadCharacters();
    } catch (error) {
        console.error('Failed to create character:', error);
        showFlashMessage('Failed to create character', 'danger');
    }
}

// Open edit character modal
function editCharacterModal(characterId) {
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
        showFlashMessage('Character name is required', 'warning');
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

        showFlashMessage('Character updated', 'success');

        const modal = bootstrap.Modal.getInstance(document.getElementById('characterEditorModal'));
        modal.hide();

        await loadCharacters();
    } catch (error) {
        console.error('Failed to update character:', error);
        showFlashMessage('Failed to update character', 'danger');
    }
}

// Delete character
async function deleteCharacter() {
    const characterId = document.getElementById('edit-character-id').value;
    if (!characterId) return;

    if (!confirm('Are you sure you want to delete this character?')) {
        return;
    }

    try {
        await apiRequest(`/api/storyboards/${storyboardId}/characters/${characterId}`, {
            method: 'DELETE'
        });

        showFlashMessage('Character deleted', 'success');

        const modal = bootstrap.Modal.getInstance(document.getElementById('characterEditorModal'));
        modal.hide();

        await loadCharacters();
    } catch (error) {
        console.error('Failed to delete character:', error);
        showFlashMessage('Failed to delete character', 'danger');
    }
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

// Generate Locations section for markdown
function generateLocationsSection() {
    if (locations.length === 0) return '';

    let section = '// Locations:\n';
    for (const loc of locations) {
        let line = loc.name.toUpperCase();
        if (loc.address) {
            line += ', ' + loc.address;
        }
        section += `// ${line}\n`;
    }
    return section;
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
                resources.push({
                    name: match[1].toUpperCase(),
                    description: match[2]?.trim() || null,
                    notes: match[3] || null
                });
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
                console.error(`Failed to create character ${resource.name}:`, error);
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
    for (const char of characters) {
        const name = `@${char.name.toUpperCase()}`;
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
    }
}

// ============================================
// Script PDF Pane Management
// ============================================

let scriptPaneVisible = false;
let scriptPaneExpanded = false;
let scriptPdfBlob = null;

// Toggle script pane visibility
function toggleScriptPane() {
    const pane = document.getElementById('script-pane');
    const btn = document.getElementById('script-toggle-btn');

    scriptPaneVisible = !scriptPaneVisible;

    if (scriptPaneVisible) {
        pane.classList.remove('hidden');
        btn.classList.add('active');
    } else {
        pane.classList.add('hidden');
        btn.classList.remove('active');
        // Also collapse if expanded
        if (scriptPaneExpanded) {
            toggleScriptExpand();
        }
    }
}

// Toggle script pane expand/contract
function toggleScriptExpand() {
    const pane = document.getElementById('script-pane');
    const btn = document.getElementById('script-expand-btn');
    const icon = btn.querySelector('i');

    scriptPaneExpanded = !scriptPaneExpanded;

    if (scriptPaneExpanded) {
        pane.classList.add('expanded');
        icon.classList.remove('bi-arrows-fullscreen');
        icon.classList.add('bi-fullscreen-exit');
        btn.title = 'Contract';
    } else {
        pane.classList.remove('expanded');
        icon.classList.remove('bi-fullscreen-exit');
        icon.classList.add('bi-arrows-fullscreen');
        btn.title = 'Expand';
    }
}

// Render script to PDF
async function renderScript() {
    const loadingEl = document.getElementById('script-loading');
    const emptyEl = document.getElementById('script-empty');
    const frameEl = document.getElementById('script-pdf-frame');
    const renderBtn = document.getElementById('render-script-btn');
    const downloadBtn = document.getElementById('download-script-btn');

    // Show loading state
    loadingEl.style.display = 'block';
    emptyEl.style.display = 'none';
    frameEl.style.display = 'none';
    renderBtn.disabled = true;

    try {
        // Get the markdown from the editor
        const editor = document.getElementById('markdown-editor');
        const markdown = editor ? editor.value : '';

        if (!markdown.trim()) {
            showFlashMessage('No script content to render', 'warning');
            loadingEl.style.display = 'none';
            emptyEl.style.display = 'block';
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
            throw new Error(`Failed to render script: ${response.status}`);
        }

        // Get the PDF blob
        scriptPdfBlob = await response.blob();

        // Create object URL and display in iframe
        const pdfUrl = URL.createObjectURL(scriptPdfBlob);
        frameEl.src = pdfUrl;

        // Show the PDF frame
        loadingEl.style.display = 'none';
        frameEl.style.display = 'block';
        downloadBtn.disabled = false;

    } catch (error) {
        console.error('Failed to render script:', error);
        showFlashMessage('Failed to render script', 'danger');
        loadingEl.style.display = 'none';
        emptyEl.style.display = 'block';
    } finally {
        renderBtn.disabled = false;
    }
}

// Download the rendered script PDF
function downloadScript() {
    if (!scriptPdfBlob) {
        showFlashMessage('No PDF to download. Render the script first.', 'warning');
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
        showFlashMessage('No @mentions found in markdown', 'info');
        return;
    }

    // Get existing character names (uppercase for comparison)
    const existingNames = new Set(characters.map(c => c.name.toUpperCase()));

    // Find new characters that don't exist yet
    const newCharacters = [...mentions].filter(name => !existingNames.has(name.toUpperCase()));

    if (newCharacters.length === 0) {
        showFlashMessage(`Found ${mentions.size} @mention(s), all already exist`, 'info');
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
            console.error(`Failed to create character ${name}:`, error);
        }
    }

    if (created > 0) {
        showFlashMessage(`Created ${created} new character(s) from @mentions`, 'success');
        await loadCharacters();
    } else {
        showFlashMessage('Failed to create characters', 'danger');
    }
}

// ============================================
// Production Lists Functions
// ============================================

let currentListType = null;

const listTitles = {
    'shots': 'Shot List',
    'callsheet': 'Call Sheet',
    'props': 'Props List',
    'locations': 'Locations'
};

function toggleListsPane() {
    const pane = document.getElementById('lists-pane');
    const btn = document.getElementById('lists-toggle-btn');

    pane.classList.toggle('hidden');
    btn.classList.toggle('active');
}

async function loadSelectedList() {
    const select = document.getElementById('list-type-select');
    const listType = select.value;

    if (!listType) {
        document.getElementById('lists-content').innerHTML = `
            <div id="lists-empty" class="text-center my-4 px-3">
                <i class="bi bi-list-ul" style="font-size: 2rem; color: #ccc;"></i>
                <p class="text-muted mt-2 mb-0 small">Select a list type above</p>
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

    loadingEl.style.display = 'block';
    contentEl.innerHTML = '';
    downloadBtn.disabled = true;

    try {
        const token = getAuthToken();
        const response = await fetch(`/api/lists/storyboards/${storyboardId}/${listType}?format=html`, {
            headers: {
                'Authorization': `Bearer ${token}`
            }
        });

        if (!response.ok) {
            const error = await response.json();
            throw new Error(error.detail || 'Failed to load list');
        }

        loadingEl.style.display = 'none';
        const htmlContent = await response.text();
        contentEl.innerHTML = htmlContent;
        downloadBtn.disabled = false;

    } catch (error) {
        console.error('Failed to load list:', error);
        loadingEl.style.display = 'none';
        contentEl.innerHTML = `
            <div class="alert alert-danger m-2">
                <i class="bi bi-exclamation-triangle"></i> ${error.message}
            </div>
        `;
    }
}

async function downloadCurrentList() {
    if (!currentListType) {
        showFlashMessage('Select a list type first', 'warning');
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
            throw new Error('Failed to download CSV');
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

        showFlashMessage(`${listTitles[currentListType]} downloaded as CSV!`, 'success');
    } catch (error) {
        console.error('Failed to download CSV:', error);
        showFlashMessage(`Download failed: ${error.message}`, 'danger');
    }
}

// ============================================
// Comments Management
// ============================================

let comments = [];
let commentsPaneVisible = false;

// Toggle comments pane visibility
function toggleCommentsPane() {
    const pane = document.getElementById('comments-pane');
    const btn = document.getElementById('comments-toggle-btn');

    commentsPaneVisible = !commentsPaneVisible;

    if (commentsPaneVisible) {
        pane.classList.remove('hidden');
        btn.classList.add('active');
        loadComments();
    } else {
        pane.classList.add('hidden');
        btn.classList.remove('active');
    }
}

// Load comments from API
async function loadComments() {
    try {
        const response = await apiRequest(`/api/storyboards/${storyboardId}/comments`);
        comments = response.comments || [];
        renderComments();
    } catch (error) {
        console.error('Failed to load comments:', error);
        showFlashMessage('Failed to load comments', 'danger');
    }
}

// Render comments list
function renderComments() {
    const listEl = document.getElementById('comments-list');
    const emptyEl = document.getElementById('comments-empty');

    if (comments.length === 0) {
        listEl.innerHTML = '';
        emptyEl.style.display = 'block';
        return;
    }

    emptyEl.style.display = 'none';
    listEl.innerHTML = comments.map(comment => createCommentItemHTML(comment)).join('');
}

// Create comment item HTML
function createCommentItemHTML(comment) {
    const relativeTime = formatRelativeTime(comment.created_at);
    const isEdited = comment.updated_at !== comment.created_at;
    const editedIndicator = isEdited ? ' <span class="text-muted">(edited)</span>' : '';

    return `
        <div class="comment-item" data-comment-id="${comment.id}">
            <div class="comment-header">
                <span class="comment-author">${escapeHtml(comment.username)}</span>
                <span class="comment-time">${relativeTime}${editedIndicator}</span>
            </div>
            <div class="comment-content">${escapeHtml(comment.content)}</div>
            <div class="comment-actions">
                <button class="btn btn-sm btn-link text-muted p-0 me-2" onclick="editComment(${comment.id})" title="Edit">
                    <i class="bi bi-pencil"></i>
                </button>
                <button class="btn btn-sm btn-link text-muted p-0" onclick="deleteComment(${comment.id})" title="Delete">
                    <i class="bi bi-trash"></i>
                </button>
            </div>
        </div>
    `;
}

// Format relative time (e.g., "2 hours ago", "just now")
function formatRelativeTime(dateString) {
    const date = new Date(dateString);
    const now = new Date();
    const diffMs = now - date;
    const diffSeconds = Math.floor(diffMs / 1000);
    const diffMinutes = Math.floor(diffSeconds / 60);
    const diffHours = Math.floor(diffMinutes / 60);
    const diffDays = Math.floor(diffHours / 24);

    if (diffSeconds < 60) {
        return 'just now';
    } else if (diffMinutes < 60) {
        return `${diffMinutes} minute${diffMinutes !== 1 ? 's' : ''} ago`;
    } else if (diffHours < 24) {
        return `${diffHours} hour${diffHours !== 1 ? 's' : ''} ago`;
    } else if (diffDays < 7) {
        return `${diffDays} day${diffDays !== 1 ? 's' : ''} ago`;
    } else {
        // Format as date for older comments
        return date.toLocaleDateString();
    }
}

// Show add comment form
function showAddCommentForm() {
    const form = document.getElementById('add-comment-form');
    form.style.display = 'block';
    document.getElementById('new-comment-content').focus();
}

// Hide add comment form
function hideAddCommentForm() {
    const form = document.getElementById('add-comment-form');
    form.style.display = 'none';
    document.getElementById('new-comment-content').value = '';
}

// Create new comment
async function createComment(event) {
    event.preventDefault();

    const content = document.getElementById('new-comment-content').value.trim();

    if (!content) {
        showFlashMessage('Comment cannot be empty', 'warning');
        return;
    }

    try {
        const newComment = await apiRequest(`/api/storyboards/${storyboardId}/comments`, {
            method: 'POST',
            body: JSON.stringify({ content: content })
        });

        // Add to local array and re-render
        if (newComment) {
            comments.push(newComment);
            renderComments();
        }

        hideAddCommentForm();
    } catch (error) {
        console.error('Failed to create comment:', error);
        showFlashMessage('Failed to post comment', 'danger');
    }
}

// Edit comment (inline editing)
async function editComment(commentId) {
    const comment = comments.find(c => c.id === commentId);
    if (!comment) return;

    const newContent = prompt('Edit your comment:', comment.content);
    if (newContent === null || newContent.trim() === '') return;

    if (newContent.trim() === comment.content) return;

    try {
        const updatedComment = await apiRequest(`/api/storyboards/${storyboardId}/comments/${commentId}`, {
            method: 'PUT',
            body: JSON.stringify({ content: newContent.trim() })
        });

        // Update local array
        if (updatedComment) {
            const idx = comments.findIndex(c => c.id === commentId);
            if (idx !== -1) {
                comments[idx] = updatedComment;
            }
            renderComments();
        }
    } catch (error) {
        console.error('Failed to update comment:', error);
        showFlashMessage(error.message || 'Failed to update comment', 'danger');
    }
}

// Delete comment
async function deleteComment(commentId) {
    if (!confirm('Are you sure you want to delete this comment?')) {
        return;
    }

    try {
        await apiRequest(`/api/storyboards/${storyboardId}/comments/${commentId}`, {
            method: 'DELETE'
        });

        // Remove from local array
        comments = comments.filter(c => c.id !== commentId);
        renderComments();
    } catch (error) {
        console.error('Failed to delete comment:', error);
        showFlashMessage(error.message || 'Failed to delete comment', 'danger');
    }
}
