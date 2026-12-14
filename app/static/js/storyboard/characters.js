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
