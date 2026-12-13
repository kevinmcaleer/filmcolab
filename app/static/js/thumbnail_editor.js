// Thumbnail editor for the Edit shot dialog: the picture's layers as a list,
// like an inspector (issue 378). Each layer can be hidden, swapped for another
// drawing and adjusted. Until something is changed the picture is automatic,
// composed from the shot's own lines (shot_thumbnails.js); once changed, the
// layers are saved with the card in placeholder_config.layers.

// The shot being edited
let thumbnailCard = null;
// Layers set by hand, hidden ones included; null while the picture is automatic
let thumbnailLayers = null;
// A thumbnail saved with the old editor (no layers), kept until something changes
let thumbnailLegacy = null;
// Which layer's options are open, by its place in the list; -1 for none
let thumbnailOpenLayer = -1;
let thumbnailPreviewTimer = null;
// Your own picture (issue 329): a file chosen or pasted, sent when the shot is
// saved, or the card's picture marked to go; a local link shows the new one
let thumbnailPictureFile = null;
let thumbnailPictureRemoved = false;
let thumbnailPictureLocalUrl = null;
const THUMBNAIL_PREVIEW_DELAY = 150;

// Base64url JSON, as /api/placeholders/image?config= expects
function encodePlaceholderConfig(config) {
    // UTF-8 bytes as a binary string, so labels with any characters survive btoa
    const binary = encodeURIComponent(JSON.stringify(config))
        .replace(/%([0-9A-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// A card's thumbnail as a PNG from the server: its own placeholder config, else
// the picture for its camera direction. The page draws thumbnails itself
// (shot_thumbnails.js); this is the still the Final Cut export carries.
function placeholderImageUrl(card) {
    if (card.placeholder_config) {
        // The still is drawn from the settings; the layers are the page's own
        const { layers, ...settings } = card.placeholder_config;
        return `/api/placeholders/image?config=${encodePlaceholderConfig(settings)}`;
    }
    return `/api/placeholders/image${card.camera_direction ? `?camera_direction=${encodeURIComponent(card.camera_direction)}` : ''}`;
}

// ---- The shot and its layers ----

// The shot as the form has it now, so the picture follows what is being typed
function thumbnailFormCard() {
    const value = (id) => document.getElementById(id)?.value || '';
    return {
        id: thumbnailCard?.id,
        title: value('card-title'),
        markdown_content: value('card-content'),
        camera_direction: value('card-camera'),
        picture_url: thumbnailPictureUrl(),
    };
}

// ---- Your own picture ----

// The picture the shot will have once saved, or null for the drawing
function thumbnailPictureUrl() {
    if (thumbnailPictureFile) return thumbnailPictureLocalUrl;
    if (thumbnailPictureRemoved) return null;
    return thumbnailCard?.picture_url || null;
}

function forgetThumbnailPictureFile() {
    if (thumbnailPictureLocalUrl && typeof URL !== 'undefined' && URL.revokeObjectURL) URL.revokeObjectURL(thumbnailPictureLocalUrl);
    thumbnailPictureFile = null;
    thumbnailPictureLocalUrl = null;
}

// A picture chosen, pasted or dropped in the dialog; kept until Save
function useThumbnailPicture(file) {
    const problem = typeof pictureProblem === 'function' ? pictureProblem(file) : null;
    if (problem) {
        showFlashMessage(problem, 'danger');
        return;
    }
    forgetThumbnailPictureFile();
    thumbnailPictureFile = file;
    thumbnailPictureLocalUrl = URL.createObjectURL(file);
    thumbnailPictureRemoved = false;
    renderThumbnailLayers();
    refreshThumbnailPreview();
    showThumbnailCustomised();
}

function removeThumbnailPicture() {
    forgetThumbnailPictureFile();
    thumbnailPictureRemoved = true;
    renderThumbnailLayers();
    refreshThumbnailPreview();
    showThumbnailCustomised();
    document.querySelector('#thumbnail-controls [data-action="choose-picture"]')?.focus();
}

function chooseThumbnailPicture() {
    document.getElementById('thumbnail-picture-input')?.click();
}

// Called by the card form after the shot is saved: send or remove the picture
async function saveThumbnailPicture(cardId) {
    if (!cardId) return;
    try {
        if (thumbnailPictureFile) {
            await uploadCardPicture(cardId, thumbnailPictureFile);
        } else if (thumbnailPictureRemoved && thumbnailCard?.picture_url) {
            await removeCardPicture(cardId);
        }
    } catch (error) {
        // The shot itself is saved; only the picture didn't go
        showFlashMessage(error.message || "Couldn't save the picture. Try again.", 'danger');
    }
    forgetThumbnailPictureFile();
    thumbnailPictureRemoved = false;
}

function thumbnailPictureSection() {
    const has = !!thumbnailPictureUrl();
    const choose = `<button type="button" class="btn btn-light" data-action="choose-picture" data-focus="choose-picture"><i class="bi bi-image" aria-hidden="true"></i> ${has ? 'Replace picture' : 'Use your own picture'}</button>`;
    return `<div class="thumbnail-picture">
        ${has
            ? `<p class="thumbnail-layers-note">Your picture is on this shot. Remove it to see the drawing again.</p>
               <div class="thumbnail-picture-actions">${choose}<button type="button" class="btn btn-light" data-action="remove-picture" data-focus="remove-picture"><i class="bi bi-x-lg" aria-hidden="true"></i> Remove picture</button></div>`
            : `${choose}<p class="thumbnail-picture-hint">Or paste a screenshot, or drop a picture on the shot card.</p>`}
    </div>`;
}

// What the card form saves: null for an automatic picture
function thumbnailConfigForSave() {
    if (thumbnailLayers) return { ...thumbnailLegacyFields(thumbnailLayers), layers: thumbnailLayers };
    return thumbnailLegacy;
}

// The layers the list shows: the hand-set ones, else the automatic ones
function thumbnailListLayers() {
    if (thumbnailLayers) return thumbnailLayers;
    const card = thumbnailFormCard();
    const automatic = thumbnailLegacy ? thumbnailLayersFromConfig(thumbnailLegacy) : composeThumbnailLayers(card);
    return thumbnailEditorLayers(automatic, card);
}

// Make a change to the layers. From here on the picture stays as set.
function changeThumbnailLayers(change) {
    const layers = thumbnailListLayers().map(layer => ({ ...layer }));
    change(layers);
    thumbnailLayers = layers;
    renderThumbnailLayers();
    refreshThumbnailPreview();
    showThumbnailCustomised();
}

function thumbnailIsTopDown(layers) {
    return layers.some(layer => layer.slot === 'setting' && layer.art === 'mat' && !layer.hidden);
}

// ---- Drawing the list ----

// Front to back, as the picture is stacked
const THUMBNAIL_LIST_ORDER = ['text', 'props', 'screen', 'subject', 'setting', 'badge'];

function thumbnailSegments(index, key, label, choices, current) {
    const id = `thumbnail-layer-${index}-${key}`;
    return `<div class="thumbnail-choice"><span class="thumbnail-choice-label" id="${id}">${label}</span>
        <div class="thumbnail-segments" role="group" aria-labelledby="${id}">${choices.map(([value, name]) =>
            `<button type="button" data-action="set" data-index="${index}" data-key="${key}" data-value="${value}" data-focus="${index}:${key}:${value}" aria-pressed="${String(value) === String(current)}">${name}</button>`).join('')}</div></div>`;
}

function thumbnailPicker(index, layer) {
    const arts = thumbnailArtList().filter(item => item.slot === layer.slot);
    if (arts.length < 2) return '';
    const id = `thumbnail-layer-${index}-art`;
    return `<div class="thumbnail-choice"><span class="thumbnail-choice-label" id="${id}">Swap for</span>
        <div class="thumbnail-picker" role="group" aria-labelledby="${id}">${arts.map(item =>
            `<button type="button" class="thumbnail-pick" data-action="art" data-index="${index}" data-value="${item.art}" data-focus="${index}:art:${item.art}" aria-pressed="${item.art === layer.art}"><span class="thumbnail-pick-picture">${thumbnailSvg(item.layers)}</span><span class="thumbnail-pick-name">${thumbnailEscape(item.name)}</span></button>`).join('')}</div></div>`;
}

function thumbnailTextField(index, label, layer, max) {
    const id = `thumbnail-layer-${index}-text`;
    return `<div class="thumbnail-choice"><label class="thumbnail-choice-label" for="${id}">${label}</label>
        <input type="text" class="form-control form-control-sm" id="${id}" data-index="${index}" data-key="text" data-focus="${index}:text" maxlength="${max}" value="${thumbnailEscape(layer.text || '')}"></div>`;
}

// The controls under an open layer
function thumbnailLayerOptions(index, layer) {
    const choices = thumbnailLayerChoices(layer);
    const parts = [thumbnailPicker(index, layer)];
    if (layer.slot === 'text') parts.push(thumbnailTextField(index, 'Text', layer, THUMBNAIL_MAX_TEXT));
    if (layer.slot === 'screen') parts.push(thumbnailTextField(index, 'First line', layer, THUMBNAIL_MAX_TEXT));
    if (layer.slot === 'badge' && layer.art === 'label') parts.push(thumbnailTextField(index, 'Label', layer, 24));
    if (layer.slot === 'badge' && layer.art === 'move') parts.push(thumbnailSegments(index, 'kind', 'Move', THUMBNAIL_MOVES, layer.kind));
    if (layer.slot === 'subject' && ['presenter', 'figure', 'overhead'].includes(layer.art)) {
        if (choices.framing) parts.push(thumbnailSegments(index, 'framing', 'Framing', THUMBNAIL_FRAMINGS, choices.framing));
        if (choices.count === 1) parts.push(thumbnailSegments(index, 'side', 'Side', THUMBNAIL_SIDES, choices.side));
        parts.push(thumbnailSegments(index, 'count', 'People', [1, 2, 3, 4].map(n => [n, String(n)]), choices.count));
    }
    if (layer.slot === 'props') {
        if (!THUMBNAIL_FIXED_PROPS.includes(layer.art)) {
            parts.push(thumbnailSegments(index, 'size', 'Size', THUMBNAIL_SIZES, choices.size));
            parts.push(thumbnailSegments(index, 'side', 'Side', THUMBNAIL_SIDES, choices.side));
        }
        parts.push(`<div class="thumbnail-choice"><button type="button" class="btn btn-light" data-action="remove" data-index="${index}" data-focus="${index}:remove"><i class="bi bi-trash" aria-hidden="true"></i> Remove this prop</button></div>`);
    }
    return parts.join('');
}

// Words are too small to read in a swatch, so these two layers wear an icon
const THUMBNAIL_LAYER_ICONS = { text: 'bi-fonts', badge: 'bi-tag' };

function thumbnailLayerRow(layer, index) {
    const open = index === thumbnailOpenLayer;
    const name = thumbnailLayerName(layer);
    const slot = THUMBNAIL_SLOT_NAMES[layer.slot];
    return `<li class="thumbnail-layer${open ? ' is-open' : ''}${layer.hidden ? ' is-hidden' : ''}" data-index="${index}">
        <div class="thumbnail-layer-row">
            <button type="button" class="thumbnail-layer-eye" data-action="toggle" data-index="${index}" data-focus="${index}:toggle" aria-pressed="${!layer.hidden}" aria-label="Show ${thumbnailEscape(name)}" title="${layer.hidden ? 'Show' : 'Hide'}"><i class="bi bi-eye${layer.hidden ? '-slash' : ''}" aria-hidden="true"></i></button>
            <button type="button" class="thumbnail-layer-open" data-action="open" data-index="${index}" data-focus="${index}:open" aria-expanded="${open}">
                <span class="thumbnail-layer-swatch">${THUMBNAIL_LAYER_ICONS[layer.slot] ? `<i class="bi ${THUMBNAIL_LAYER_ICONS[layer.slot]}" aria-hidden="true"></i>` : thumbnailSvg(thumbnailSwatchLayers(layer))}</span>
                <span class="thumbnail-layer-name"><b>${thumbnailEscape(name)}</b><span>${slot}${layer.hidden ? ', hidden' : ''}</span></span>
                <i class="bi bi-chevron-${open ? 'down' : 'right'}" aria-hidden="true"></i>
            </button>
        </div>
        ${open ? `<div class="thumbnail-layer-options">${thumbnailLayerOptions(index, layer)}</div>` : ''}
    </li>`;
}

// Redraw the list, keeping the keyboard where it was
function renderThumbnailLayers() {
    const controls = document.getElementById('thumbnail-controls');
    if (!controls) return;
    const focused = controls.contains(document.activeElement) ? document.activeElement.dataset.focus : null;
    const layers = thumbnailListLayers();
    const rows = [];
    for (const slot of THUMBNAIL_LIST_ORDER) {
        layers.forEach((layer, index) => { if (layer.slot === slot) rows.push(thumbnailLayerRow(layer, index)); });
        if (slot === 'props' && layers.filter(layer => layer.slot === 'props').length < THUMBNAIL_EDITOR_MAX_PROPS) {
            rows.push('<li class="thumbnail-layer-add"><button type="button" class="btn btn-light" data-action="add-prop" data-focus="add-prop"><i class="bi bi-plus" aria-hidden="true"></i> Add a prop</button></li>');
        }
    }
    const note = thumbnailLayers || thumbnailLegacy
        ? 'Set by you. Reset to automatic to choose it from the script again.'
        : 'Chosen from the script. Change anything and it stays as you set it.';
    // With your own picture on the shot the drawing is out of sight, so its layers are too
    controls.innerHTML = thumbnailPictureSection()
        + (thumbnailPictureUrl() ? '' : `<p class="thumbnail-layers-note">${note}</p><ul class="thumbnail-layers">${rows.join('')}</ul>`);
    if (focused) controls.querySelector(`[data-focus="${focused}"]`)?.focus();
}

// ---- Changing layers ----

function addThumbnailProp() {
    changeThumbnailLayers(layers => {
        const used = layers.filter(layer => layer.slot === 'props').map(layer => layer.art);
        const art = THUMBNAIL_PROP_WORDS.map(([name]) => name).find(name => !used.includes(name));
        const person = layers.some(layer => layer.slot === 'subject' && !layer.hidden && layer.art !== 'hands');
        const side = used.length % 2 === 0 ? 'left' : 'right';
        layers.push(thumbnailLayerWith({ slot: 'props', art }, { size: person ? 'small' : 'medium', side }, { topDown: thumbnailIsTopDown(layers) }));
        thumbnailOpenLayer = layers.length - 1;
    });
}

function onThumbnailLayerClick(event) {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const index = Number(button.dataset.index);
    const { action, key, value } = button.dataset;
    if (action === 'choose-picture') {
        chooseThumbnailPicture();
    } else if (action === 'remove-picture') {
        removeThumbnailPicture();
    } else if (action === 'open') {
        // Looking is not changing: the picture stays automatic
        thumbnailOpenLayer = thumbnailOpenLayer === index ? -1 : index;
        renderThumbnailLayers();
    } else if (action === 'add-prop') {
        addThumbnailProp();
    } else if (action === 'toggle') {
        changeThumbnailLayers(layers => { layers[index].hidden = !layers[index].hidden; });
    } else if (action === 'remove') {
        changeThumbnailLayers(layers => { layers.splice(index, 1); thumbnailOpenLayer = -1; });
    } else if (action === 'art') {
        changeThumbnailLayers(layers => {
            const next = thumbnailLayerWith(layers[index], { art: value }, { topDown: thumbnailIsTopDown(layers) });
            if (next.slot === 'badge' && value === 'move' && !next.kind) next.kind = 'pan';
            next.hidden = false;
            layers[index] = next;
        });
    } else if (action === 'set') {
        changeThumbnailLayers(layers => {
            const change = { [key]: key === 'count' ? Number(value) : value };
            layers[index] = key === 'kind' ? { ...layers[index], ...change } : thumbnailLayerWith(layers[index], change, { topDown: thumbnailIsTopDown(layers) });
            layers[index].hidden = false;
        });
    }
}

// Typing a layer's text: the picture follows each key, the list catches up when typing stops
function onThumbnailLayerInput(event) {
    const input = event.target.closest('input[data-key="text"]');
    if (!input) return;
    const index = Number(input.dataset.index);
    const layers = thumbnailListLayers().map(layer => ({ ...layer }));
    layers[index].text = input.value;
    layers[index].hidden = !input.value.trim();
    // Text typed here is no longer the shot's title
    delete layers[index].from_title;
    thumbnailLayers = layers;
    scheduleThumbnailPreview();
    showThumbnailCustomised();
    if (event.type === 'change') renderThumbnailLayers();
}

// ---- Preview ----

// The section's colour, so the preview matches the card
function thumbnailSceneClass(card) {
    if (!card || typeof cards === 'undefined' || typeof sceneColourClass !== 'function') return '';
    const scenes = cards.filter(c => c.card_type === 'scene').sort((a, b) => a.position - b.position);
    const index = scenes.findIndex(scene => scene.id === card.parent_card_id);
    return index < 0 ? '' : sceneColourClass(index);
}

function paintThumbnailScene() {
    const colour = thumbnailSceneClass(thumbnailCard);
    ['card-thumbnail-preview', 'thumbnail-panel-preview', 'thumbnail-controls'].forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        Array.from(el.classList).filter(name => name.startsWith('scene-colour-')).forEach(name => el.classList.remove(name));
        if (colour) el.classList.add(colour);
    });
}

// Both previews: the one in the form and the one at the top of the panel
function refreshThumbnailPreview() {
    const card = { ...thumbnailFormCard(), placeholder_config: thumbnailConfigForSave() };
    [['card-thumbnail-preview', 'Shot preview'], ['thumbnail-panel-preview', 'Thumbnail preview']].forEach(([id, label]) => {
        const picture = document.getElementById(id);
        if (picture) picture.innerHTML = shotThumbnailSvg(card, { label });
    });
}

function scheduleThumbnailPreview() {
    clearTimeout(thumbnailPreviewTimer);
    thumbnailPreviewTimer = setTimeout(refreshThumbnailPreview, THUMBNAIL_PREVIEW_DELAY);
}

// The shot's fields changed: an automatic picture is composed again
function onThumbnailShotInput() {
    scheduleThumbnailPreview();
    if (!thumbnailLayers && isThumbnailPanelOpen()) renderThumbnailLayers();
}

function showThumbnailCustomised() {
    const badge = document.getElementById('thumbnail-custom-badge');
    if (badge) badge.classList.toggle('d-none', !thumbnailConfigForSave() && !thumbnailPictureUrl());
}

// ---- Panel open/close ----

function thumbnailPanel() {
    return document.getElementById('thumbnail-panel');
}

function isThumbnailPanelOpen() {
    return thumbnailPanel()?.classList.contains('open') || false;
}

function openThumbnailPanel() {
    const panel = thumbnailPanel();
    renderThumbnailLayers();
    refreshThumbnailPreview();
    showThumbnailCustomised();

    panel.classList.add('open');
    panel.closest('.modal-dialog')?.classList.add('thumbnail-open');
    panel.setAttribute('aria-hidden', 'false');
    panel.inert = false;
    document.getElementById('thumbnail-edit-btn')?.setAttribute('aria-expanded', 'true');
    document.querySelector('#thumbnail-controls .thumbnail-layer-open')?.focus();
}

function closeThumbnailPanel() {
    const panel = thumbnailPanel();
    if (!panel) return;
    panel.classList.remove('open');
    panel.closest('.modal-dialog')?.classList.remove('thumbnail-open');
    panel.setAttribute('aria-hidden', 'true');
    panel.inert = true;
    const button = document.getElementById('thumbnail-edit-btn');
    button?.setAttribute('aria-expanded', 'false');
    if (panel.contains(document.activeElement)) button?.focus();
}

// Back to the picture chosen from the script, without your own picture
function resetThumbnail() {
    forgetThumbnailPictureFile();
    thumbnailPictureRemoved = !!thumbnailCard?.picture_url;
    thumbnailLayers = null;
    thumbnailLegacy = null;
    thumbnailOpenLayer = -1;
    renderThumbnailLayers();
    refreshThumbnailPreview();
    showThumbnailCustomised();
}

// Esc closes the panel before the modal. Tab moves on to the dialog's
// footer: the panel is a column of the dialog, not a layer over it (#330)
function onThumbnailPanelKeydown(event) {
    if (!isThumbnailPanelOpen()) return;
    if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        closeThumbnailPanel();
    }
}

// Called each time the card modal opens for a card
function resetThumbnailEditor(card) {
    const config = card?.placeholder_config || null;
    thumbnailCard = card || null;
    thumbnailLayers = config && Array.isArray(config.layers) ? config.layers.map(layer => ({ ...layer })) : null;
    thumbnailLegacy = config && !thumbnailLayers ? { ...config } : null;
    thumbnailOpenLayer = -1;
    forgetThumbnailPictureFile();
    thumbnailPictureRemoved = false;
    closeThumbnailPanel();
    paintThumbnailScene();
    showThumbnailCustomised();
    refreshThumbnailPreview();
}

function onThumbnailPaste(event) {
    const file = typeof pictureFromTransfer === 'function' ? pictureFromTransfer(event.clipboardData) : null;
    if (!file) return;
    event.preventDefault();
    useThumbnailPicture(file);
}

function initThumbnailEditor() {
    const panel = thumbnailPanel();
    if (!panel) return;
    panel.inert = true;
    const controls = document.getElementById('thumbnail-controls');
    controls.addEventListener('click', onThumbnailLayerClick);
    controls.addEventListener('input', onThumbnailLayerInput);
    controls.addEventListener('change', onThumbnailLayerInput);
    ['card-title', 'card-content'].forEach(id => document.getElementById(id)?.addEventListener('input', onThumbnailShotInput));
    // Capture phase, so Esc is handled before Bootstrap's modal handler sees it
    const modal = document.getElementById('cardEditorModal');
    modal.addEventListener('keydown', onThumbnailPanelKeydown, true);
    // A screenshot pasted anywhere in the dialog becomes the shot's picture
    modal.addEventListener('paste', onThumbnailPaste);
    document.getElementById('thumbnail-picture-input')?.addEventListener('change', (event) => {
        const file = event.target.files && event.target.files[0];
        if (file) useThumbnailPicture(file);
        event.target.value = '';
    });
}

document.addEventListener('DOMContentLoaded', initThumbnailEditor);
