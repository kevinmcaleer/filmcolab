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
