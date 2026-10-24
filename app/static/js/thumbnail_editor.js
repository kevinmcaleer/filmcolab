// Thumbnail editor for the card details modal: a slide-out panel of the layered
// placeholder generator's controls, built from GET /api/placeholders/options so
// the page never hard-codes the options. The preview redraws as controls change
// and the config is saved with the card (placeholder_config).

// The config being edited; null means the card uses its camera direction picture
let thumbnailConfig = null;
let thumbnailOptions = null;
let thumbnailPreviewTimer = null;
const THUMBNAIL_PREVIEW_DELAY = 150;

// Base64url JSON, as /api/placeholders/image?config= expects
function encodePlaceholderConfig(config) {
    // UTF-8 bytes as a binary string, so labels with any characters survive btoa
    const binary = encodeURIComponent(JSON.stringify(config))
        .replace(/%([0-9A-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// A card's thumbnail: its own placeholder config, else the picture for its camera direction
function placeholderImageUrl(card) {
    if (card.placeholder_config) {
        return `/api/placeholders/image?config=${encodePlaceholderConfig(card.placeholder_config)}`;
    }
    return `/api/placeholders/image${card.camera_direction ? `?camera_direction=${encodeURIComponent(card.camera_direction)}` : ''}`;
}

async function loadThumbnailOptions() {
    if (!thumbnailOptions) {
        thumbnailOptions = await apiRequest('/api/placeholders/options');
    }
    return thumbnailOptions;
}

// ---- Building the panel ----

function buildThumbnailControl(field) {
    const id = `thumb-${field.name}`;
    const wrapper = document.createElement('div');
    wrapper.className = field.type === 'toggle' ? 'form-check form-switch mb-2' : 'mb-2';

    let input;
    if (field.type === 'select') {
        input = document.createElement('select');
        input.className = 'form-select form-select-sm';
        field.options.forEach(([value, label]) => input.add(new Option(label, value)));
    } else if (field.type === 'toggle') {
        input = document.createElement('input');
        input.type = 'checkbox';
        input.className = 'form-check-input';
        input.setAttribute('role', 'switch');
    } else {
        input = document.createElement('input');
        input.className = 'form-control form-control-sm';
        input.type = field.type === 'number' ? 'number' : 'text';
        if (field.type === 'number') {
            input.min = field.min;
            input.max = field.max;
        }
        if (field.maxlength) input.maxLength = field.maxlength;
    }
    input.id = id;
    input.dataset.field = field.name;
    input.dataset.type = field.type;

    const label = document.createElement('label');
    label.htmlFor = id;
    label.className = field.type === 'toggle' ? 'form-check-label' : 'form-label small mb-1';
    label.textContent = field.label;

    if (field.type === 'toggle') {
        wrapper.append(input, label);
    } else {
        wrapper.append(label, input);
    }
    return wrapper;
}

// Fill `container` with one fieldset per option group
function buildThumbnailPanel(container, groups) {
    container.replaceChildren();
    groups.forEach(group => {
        const fieldset = document.createElement('fieldset');
        fieldset.className = 'thumbnail-group';
        const legend = document.createElement('legend');
        legend.textContent = group.group;
        fieldset.append(legend, ...group.fields.map(buildThumbnailControl));
        container.append(fieldset);
    });
}

function readThumbnailPanel(container) {
    const config = {};
    container.querySelectorAll('[data-field]').forEach(input => {
        const name = input.dataset.field;
        if (input.dataset.type === 'toggle') {
            config[name] = input.checked;
        } else if (input.dataset.type === 'number') {
            const min = Number(input.min), max = Number(input.max);
            const value = parseInt(input.value, 10);
            config[name] = Math.min(max, Math.max(min, Number.isNaN(value) ? min : value));
        } else if (input.dataset.type === 'text') {
            config[name] = input.value.trim() || null;
        } else {
            config[name] = input.value;
        }
    });
    return config;
}

function setThumbnailPanel(container, config) {
    container.querySelectorAll('[data-field]').forEach(input => {
        const value = config[input.dataset.field];
        if (input.dataset.type === 'toggle') {
            input.checked = Boolean(value);
        } else {
            input.value = value ?? '';
        }
    });
}

// ---- Preview ----

function cameraDirectionInput() {
    return document.getElementById('card-camera').value;
}

// Both previews: the one in the form and the one at the top of the panel
function refreshThumbnailPreview() {
    const url = placeholderImageUrl({ placeholder_config: thumbnailConfig, camera_direction: cameraDirectionInput() });
    ['card-thumbnail-preview', 'thumbnail-panel-preview'].forEach(id => {
        const img = document.getElementById(id);
        if (img) img.src = url;
    });
}

function scheduleThumbnailPreview() {
    clearTimeout(thumbnailPreviewTimer);
    thumbnailPreviewTimer = setTimeout(refreshThumbnailPreview, THUMBNAIL_PREVIEW_DELAY);
}

function onThumbnailControlChange() {
    thumbnailConfig = readThumbnailPanel(document.getElementById('thumbnail-controls'));
    scheduleThumbnailPreview();
    showThumbnailCustomised();
}

function showThumbnailCustomised() {
    const badge = document.getElementById('thumbnail-custom-badge');
    if (badge) badge.classList.toggle('d-none', !thumbnailConfig);
}

// ---- Panel open/close ----

function thumbnailPanel() {
    return document.getElementById('thumbnail-panel');
}

function isThumbnailPanelOpen() {
    return thumbnailPanel()?.classList.contains('open') || false;
}

async function openThumbnailPanel() {
    const panel = thumbnailPanel();
    const controls = document.getElementById('thumbnail-controls');
    if (!controls.childElementCount) {
        const options = await loadThumbnailOptions();
        buildThumbnailPanel(controls, options.groups);
    }
    if (!thumbnailConfig) {
        thumbnailConfig = await thumbnailDefaults();
    }
    setThumbnailPanel(controls, thumbnailConfig);
    refreshThumbnailPreview();
    showThumbnailCustomised();

    panel.classList.add('open');
    panel.setAttribute('aria-hidden', 'false');
    panel.inert = false;
    document.getElementById('thumbnail-edit-btn')?.setAttribute('aria-expanded', 'true');
    controls.querySelector('[data-field]')?.focus();
}

function closeThumbnailPanel() {
    const panel = thumbnailPanel();
    if (!panel) return;
    panel.classList.remove('open');
    panel.setAttribute('aria-hidden', 'true');
    panel.inert = true;
    const button = document.getElementById('thumbnail-edit-btn');
    button?.setAttribute('aria-expanded', 'false');
    if (panel.contains(document.activeElement)) button?.focus();
}

function thumbnailDefaults() {
    return apiRequest(`/api/placeholders/defaults?camera_direction=${encodeURIComponent(cameraDirectionInput())}`);
}

// Back to what the camera direction suggests
async function resetThumbnail() {
    thumbnailConfig = await thumbnailDefaults();
    setThumbnailPanel(document.getElementById('thumbnail-controls'), thumbnailConfig);
    refreshThumbnailPreview();
    showThumbnailCustomised();
}

// Drop the custom thumbnail: the card goes back to its camera direction picture
function clearThumbnail() {
    thumbnailConfig = null;
    closeThumbnailPanel();
    refreshThumbnailPreview();
    showThumbnailCustomised();
}

// Esc closes the panel before the modal; Tab stays inside the open panel
function onThumbnailPanelKeydown(event) {
    if (!isThumbnailPanelOpen()) return;
    if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        closeThumbnailPanel();
        return;
    }
    if (event.key !== 'Tab') return;
    const focusable = Array.from(thumbnailPanel().querySelectorAll('button, input, select, textarea'))
        .filter(el => !el.disabled);
    if (!focusable.length) return;
    const first = focusable[0], last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
    }
}

// Called each time the card modal opens for a card
function resetThumbnailEditor(card) {
    thumbnailConfig = card?.placeholder_config ? { ...card.placeholder_config } : null;
    closeThumbnailPanel();
    showThumbnailCustomised();
    refreshThumbnailPreview();
}

// What the card form saves
function thumbnailConfigForSave() {
    return thumbnailConfig;
}

function initThumbnailEditor() {
    const panel = thumbnailPanel();
    if (!panel) return;
    panel.inert = true;
    document.getElementById('thumbnail-controls').addEventListener('input', onThumbnailControlChange);
    document.getElementById('thumbnail-controls').addEventListener('change', onThumbnailControlChange);
    // Capture phase, so Esc is handled before Bootstrap's modal handler sees it
    document.getElementById('cardEditorModal').addEventListener('keydown', onThumbnailPanelKeydown, true);
}

document.addEventListener('DOMContentLoaded', initThumbnailEditor);
