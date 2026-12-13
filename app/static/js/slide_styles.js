// Slide styles (epic 451, issue 447): the transition and builds every slide
// gets in Keynote, picked for the project on the Slides page and made or
// changed in the Slide styles dialog.

const STYLE_TRANSITIONS = ['dissolve', 'wipe', 'push', 'magic move'];
const STYLE_BUILDS = ['dissolve', 'wipe', 'move in', 'fade and move'];
const STYLE_TRANSITION_DIRECTIONAL = ['wipe', 'push'];
const STYLE_BUILD_DIRECTIONAL = ['wipe', 'move in', 'fade and move'];
const STYLE_DIRECTIONS = ['from left', 'from right', 'from top', 'from bottom'];
const STYLE_STARTS = ['on click', 'after previous', 'with previous'];
// [key, heading]: the parts of a slide a style builds
const STYLE_GROUPS = [
    ['transition', 'Transition'], ['title_build', 'Title'], ['subtitle_build', 'Subtitle'],
    ['body_build', 'Body'], ['image_build', 'Pictures'],
];

let slideStyles = [];        // {ref, name, builtin, settings}
let slideStyleDefault = null; // the person's default ref
let slideStyleEditing = null; // the ref being edited, or null for a new style
let slideStyleDeckRef = null; // the deck's own choice, or null for the default

function capitalise(text) {
    return text.charAt(0).toUpperCase() + text.slice(1);
}

function seconds(value) {
    return `${Number(value)}s`;
}

// "Wipe 0.75s · title wipe from left · body fade and move by bullet"
function styleSummary(settings) {
    const parts = [];
    const t = settings.transition;
    parts.push(t ? `${capitalise(t.effect)} ${seconds(t.duration)}${t.direction ? ` ${t.direction}` : ''}` : 'No transition');
    for (const [key, heading] of STYLE_GROUPS.slice(1)) {
        const build = settings[key];
        if (!build) continue;
        const how = [build.effect, build.direction, key === 'body_build' && build.delivery === 'by bullet' ? 'by bullet' : '']
            .filter(Boolean).join(' ');
        parts.push(`${heading.toLowerCase()} ${how}`);
    }
    if (parts.length === 1 && !t) return 'No transition or builds';
    return parts.join(' · ');
}

function styleByRef(ref) {
    return slideStyles.find(style => style.ref === ref) || null;
}

function styleOption(value, text) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = text;
    return option;
}

// The project's style picker: the default first, then every style
function renderStylePicker() {
    const select = document.getElementById('slides-style-select');
    const fallback = styleByRef(slideStyleDefault);
    select.replaceChildren(
        styleOption('', `Your default (${fallback ? fallback.name : 'Wipe and fade'})`),
        ...slideStyles.map(style => styleOption(style.ref, style.name)),
    );
    select.value = slideStyleDeckRef && styleByRef(slideStyleDeckRef) ? slideStyleDeckRef : '';
    select.disabled = !slidesCanEdit;
}

async function loadSlideStyles() {
    const list = await apiRequest('/api/slide-styles');
    slideStyles = list.styles;
    slideStyleDefault = list.default_ref;
    renderStylePicker();
    renderStyleList();
}

async function chooseDeckStyle(ref) {
    try {
        const deck = await apiRequest(`/api/storyboards/${slidesStoryboardId}/slides/style`, {
            method: 'PUT', body: JSON.stringify({ ref: ref || null }),
        });
        slideStyleDeckRef = deck.style_ref;
    } catch (error) {
        showFlashMessage(`Couldn't change the style. ${error.message}`, 'danger');
        renderStylePicker();
    }
}

function styleRow(style) {
    const li = document.createElement('li');
    li.className = 'slide-style';
    const text = document.createElement('div');
    text.className = 'slide-style-text';
    const name = document.createElement('strong');
    name.textContent = style.name;
    const summary = document.createElement('span');
    summary.className = 'slide-style-summary';
    summary.textContent = styleSummary(style.settings);
    text.append(name, summary);
    const actions = document.createElement('div');
    actions.className = 'slide-style-actions';
    const button = (label, onClick, kind = 'btn-light') => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `btn ${kind}`;
        b.textContent = label;
        b.addEventListener('click', onClick);
        actions.append(b);
        return b;
    };
    if (style.ref === slideStyleDefault) {
        const badge = document.createElement('span');
        badge.className = 'slide-style-default';
        badge.textContent = 'Your default';
        actions.append(badge);
    } else {
        button('Make default', () => setDefaultStyle(style.ref));
    }
    if (style.builtin) {
        button('Copy', () => openStyleForm(null, { name: `${style.name} copy`, settings: style.settings }));
    } else {
        button('Edit', () => openStyleForm(style.ref, style));
        button('Delete', () => deleteStyle(style), 'btn-outline-danger');
    }
    li.append(text, actions);
    return li;
}

function renderStyleList() {
    document.getElementById('slide-style-list').replaceChildren(...slideStyles.map(styleRow));
}

async function setDefaultStyle(ref) {
    try {
        const list = await apiRequest('/api/slide-styles/default', { method: 'PUT', body: JSON.stringify({ ref }) });
        slideStyleDefault = list.default_ref;
        renderStyleList();
        renderStylePicker();
    } catch (error) {
        showFlashMessage(`Couldn't make that your default. ${error.message}`, 'danger');
    }
}

async function deleteStyle(style) {
    const sure = await askConfirm({
        title: `Delete ${style.name}?`,
        body: 'Projects that use it go back to your default style.',
    });
    if (!sure) return;
    try {
        await apiRequest(`/api/slide-styles/${style.ref.slice(6)}`, { method: 'DELETE' });
        if (slideStyleDeckRef === style.ref) slideStyleDeckRef = null;
        await loadSlideStyles();
    } catch (error) {
        showFlashMessage(`Couldn't delete the style. ${error.message}`, 'danger');
    }
}

// ---- The style form ----

function styleField(group, field, label, control) {
    const wrap = document.createElement('div');
    wrap.className = 'form-field';
    const id = `slide-style-${group}-${field}`;
    const labelEl = document.createElement('label');
    labelEl.className = 'form-label';
    labelEl.htmlFor = id;
    labelEl.textContent = label;
    control.id = id;
    control.dataset.group = group;
    control.dataset.field = field;
    wrap.append(labelEl, control);
    return wrap;
}

function styleSelect(values, none) {
    const select = document.createElement('select');
    select.className = 'form-select';
    if (none) select.append(styleOption('', none));
    values.forEach(value => select.append(styleOption(value, capitalise(value))));
    return select;
}

function styleNumber(min, max, step) {
    const input = document.createElement('input');
    input.type = 'number';
    input.className = 'form-control';
    Object.assign(input, { min, max, step });
    return input;
}

function styleGroup(key, heading) {
    const isTransition = key === 'transition';
    const fieldset = document.createElement('fieldset');
    fieldset.className = 'slide-style-group';
    fieldset.dataset.group = key;
    const legend = document.createElement('legend');
    legend.className = 'slide-style-legend';
    legend.textContent = heading;
    fieldset.append(legend);
    const effect = styleSelect(isTransition ? STYLE_TRANSITIONS : STYLE_BUILDS, isTransition ? 'No transition' : 'No build');
    effect.addEventListener('change', () => syncStyleGroup(fieldset));
    fieldset.append(styleField(key, 'effect', 'Effect', effect));
    if (!isTransition) fieldset.append(styleField(key, 'start', 'Start', styleSelect(STYLE_STARTS)));
    if (!isTransition) fieldset.append(styleField(key, 'delay', 'Delay (s)', styleNumber(0, 60, 0.1)));
    fieldset.append(styleField(key, 'duration', 'Duration (s)', styleNumber(0.1, 20, 0.05)));
    fieldset.append(styleField(key, 'direction', 'Direction', styleSelect(STYLE_DIRECTIONS, 'Keynote\'s own')));
    if (key === 'body_build') {
        fieldset.append(styleField(key, 'delivery', 'Delivery', styleSelect(['all at once', 'by bullet'])));
    }
    return fieldset;
}

// Fields that mean nothing for the effect chosen are turned off
function syncStyleGroup(fieldset) {
    const key = fieldset.dataset.group;
    const effect = fieldset.querySelector('[data-field="effect"]').value;
    const directional = key === 'transition' ? STYLE_TRANSITION_DIRECTIONAL : STYLE_BUILD_DIRECTIONAL;
    fieldset.querySelectorAll('[data-field]').forEach(control => {
        if (control.dataset.field === 'effect') return;
        control.disabled = !effect || (control.dataset.field === 'direction' && !directional.includes(effect));
    });
}

function fillStyleGroup(fieldset, value) {
    const set = (field, v) => {
        const control = fieldset.querySelector(`[data-field="${field}"]`);
        if (control) control.value = v;
    };
    set('effect', value ? value.effect : '');
    set('start', (value && value.start) || 'on click');
    set('delay', value ? value.delay ?? 0 : 0);
    set('duration', value ? value.duration ?? 1 : 1);
    set('direction', (value && value.direction) || '');
    set('delivery', (value && value.delivery) || 'all at once');
    syncStyleGroup(fieldset);
}

function readStyleGroup(fieldset) {
    const get = (field) => fieldset.querySelector(`[data-field="${field}"]`);
    const effect = get('effect').value;
    if (!effect) return null;
    const value = { effect, duration: Number(get('duration').value) || 1, direction: get('direction').value || null };
    if (fieldset.dataset.group === 'transition') return value;
    value.start = get('start').value;
    value.delay = Number(get('delay').value) || 0;
    if (fieldset.dataset.group === 'body_build') value.delivery = get('delivery').value;
    return value;
}

function readStyleForm() {
    const settings = {};
    document.querySelectorAll('#slide-style-groups .slide-style-group').forEach(fieldset => {
        settings[fieldset.dataset.group] = readStyleGroup(fieldset);
    });
    return { name: document.getElementById('slide-style-name').value.trim(), settings };
}

function showStyleForm(show) {
    document.getElementById('slide-styles-list-view').hidden = show;
    document.getElementById('slide-style-form').hidden = !show;
}

function openStyleForm(ref, style) {
    slideStyleEditing = ref;
    const groups = document.getElementById('slide-style-groups');
    groups.replaceChildren(...STYLE_GROUPS.map(([key, heading]) => styleGroup(key, heading)));
    document.getElementById('slide-style-name').value = style ? style.name : '';
    groups.querySelectorAll('.slide-style-group').forEach(fieldset => {
        fillStyleGroup(fieldset, style ? style.settings[fieldset.dataset.group] : null);
    });
    showStyleForm(true);
    document.getElementById('slide-style-name').focus();
}

async function saveStyleForm(event) {
    event.preventDefault();
    const body = readStyleForm();
    if (!body.name) {
        showFlashMessage('Give the style a name.', 'warning');
        document.getElementById('slide-style-name').focus();
        return;
    }
    const editing = slideStyleEditing;
    try {
        await apiRequest(editing ? `/api/slide-styles/${editing.slice(6)}` : '/api/slide-styles', {
            method: editing ? 'PUT' : 'POST', body: JSON.stringify(body),
        });
        showStyleForm(false);
        await loadSlideStyles();
    } catch (error) {
        showFlashMessage(`Couldn't save the style. ${error.message}`, 'danger');
    }
}

function openSlideStyles() {
    showStyleForm(false);
    renderStyleList();
    bootstrap.Modal.getOrCreateInstance(document.getElementById('slideStylesModal')).show();
}

function initSlideStyles(deck) {
    slideStyleDeckRef = deck.style_ref || null;
    document.getElementById('slides-style-select').addEventListener('change', (event) => chooseDeckStyle(event.target.value));
    document.getElementById('slides-styles-button').addEventListener('click', openSlideStyles);
    document.getElementById('slide-style-new').addEventListener('click', () => openStyleForm(null, null));
    document.getElementById('slide-style-cancel').addEventListener('click', () => showStyleForm(false));
    document.getElementById('slide-style-form').addEventListener('submit', saveStyleForm);
    return loadSlideStyles().catch(error => showFlashMessage(`Couldn't load the slide styles. ${error.message}`, 'danger'));
}

if (typeof document !== 'undefined') {
    document.addEventListener('slides:ready', (event) => initSlideStyles(event.detail.deck));
}

if (typeof module !== 'undefined') {
    module.exports = { styleSummary };
}
