// The menu that tags words in the script (issue 361): "Tag as…" under a
// selection, Alt+T, a kind chosen by click or number key. The rules it uses
// are in script_tags.js, which fetches this file the first time it is needed.

// The rules the menu and the Categories list need and the page can do without
// until then (issue 362). They build on script_tags.js.

const TAG_OWN_MAX = 12;
const TAG_OWN_NAME = /^[A-Za-z0-9][A-Za-z0-9 '&+-]{0,23}$/;
// Words a line of the script can already start with
const TAG_RESERVED_NAMES = new Set(('part parts prop props tool tools software wardrobe vehicle vehicles animal animals set '
    + 'title style note notes link links b-roll broll duration location locations resources host description http https todo beat beats')
    .split(' ').concat(['b roll', 'on screen', 'on-screen', 'on screen text']));

// The kinds the Tag as menu offers: the style's, any other the project shows, then its own
function tagMenuKinds(style) {
    const usual = TAG_STYLE_KINDS[style] || TAG_STYLE_KINDS.film;
    const all = [...usual, ...Object.keys(TAG_KINDS).filter(kind => !usual.includes(kind)),
        ...tagCategoriesNow().own.map(category => tagOwnKind(category.name))];
    return all.filter(kind => !tagKindHidden(kind, style));
}

// Why a name cannot be a new category, in words for the person, or '' when it can
function tagCategoryNameError(name, { except = null } = {}) {
    const tidy = String(name || '').replace(/\s+/g, ' ').trim();
    if (!tidy) return 'Give the category a name.';
    if (!TAG_OWN_NAME.test(tidy)) return 'Use up to 24 letters, numbers and spaces.';
    if (TAG_RESERVED_NAMES.has(tagKey(tidy))) return `The script already uses “${tidy}” for something else. Try another name.`;
    const taken = tagCategoriesNow().own.some(category => tagKey(category.name) === tagKey(tidy) && tagKey(category.name) !== tagKey(except));
    return taken ? 'You already have a category with that name.' : '';
}

// How many names each kind tags, counted once a name: { kind: count }
function tagCounts(text) {
    const seen = new Set();
    const counts = {};
    for (const tag of scriptTags(text)) {
        const key = `${tag.kind}|${tagKey(tag.name)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        counts[tag.kind] = (counts[tag.kind] || 0) + 1;
    }
    return counts;
}

/**
 * The script with every line of one kind written as another: props become
 * parts, or a renamed category's lines take its new name. `toWord` is the
 * word the lines start with from now on. Returns { text, lines } where
 * `lines` is how many changed.
 */
function retagLines(text, fromKind, toWord) {
    let changed = 0;
    const out = scriptLines(text).flatMap((raw) => {
        const read = readTagLine(raw);
        if (!read || read.kind !== fromKind) return [raw];
        changed += 1;
        const colon = raw.indexOf(':');
        const start = `${raw.slice(0, raw.indexOf('//') + 2)} ${toWord}`;
        // A part line names one part, so a list of props becomes a line each
        if (toWord.toLowerCase() === 'part' && read.names.length > 1) {
            return raw.slice(colon + 1).split(',').map(piece => piece.trim()).filter(Boolean).map(piece => `${start}: ${piece}`);
        }
        return [`${start}${raw.slice(colon)}`];
    });
    return { text: out.join('\n'), lines: changed };
}

// After the writing style changes: offer to carry the things across (issue 362).
// Props are parts in a YouTube script and parts are props in a film; it is
// offered, never done unasked, and the lines stay as they are on Cancel.
async function offerTagMoveForStyle(before, after) {
    const editor = document.getElementById('markdown-editor');
    if (!editor || before === after || typeof askConfirm !== 'function' || typeof rewriteScriptText !== 'function') return false;
    const [from, to] = after === 'youtube' ? ['prop', 'part'] : ['part', 'prop'];
    const count = scriptTags(editor.value).filter(tag => tag.kind === from).length;
    if (!count) return false;
    const things = `${count} ${TAG_KINDS[from].label.toLowerCase()}${count === 1 ? '' : 's'}`;
    const go = await askConfirm({
        title: `Move ${things} to ${TAG_KINDS[to].plural.toLowerCase()}?`,
        body: after === 'youtube'
            ? 'This project is now in the YouTube style, where the things you build with are parts. Keep them as props if that is what they are.'
            : 'This project is now in the Film style, where the things on set are props. Keep them as parts if that is what they are.',
        confirmLabel: `Move to ${TAG_KINDS[to].plural.toLowerCase()}`,
        danger: false,
    });
    if (!go) return false;
    const saved = await rewriteScriptText(text => retagLines(text, from, TAG_KINDS[to].word).text);
    if (saved) showFlashMessage(`Moved ${things} to ${TAG_KINDS[to].plural.toLowerCase()}. Undo puts them back.`, 'success');
    return saved;
}

const TAG_SELECTION_MAX = 120;

let tagMenuState = null; // { from, to, name, existing } while the menu is open

function tagMenuElement() {
    let menu = document.getElementById('tag-menu');
    if (!menu) {
        menu = document.createElement('div');
        menu.id = 'tag-menu';
        menu.className = 'dropdown-menu tag-menu';
        menu.setAttribute('role', 'menu');
        menu.hidden = true;
        menu.addEventListener('click', onTagMenuClick);
        menu.addEventListener('keydown', onTagMenuKeydown);
        document.body.append(menu);
    }
    return menu;
}

function tagChipElement() {
    let chip = document.getElementById('tag-chip');
    if (!chip) {
        chip = document.createElement('button');
        chip.type = 'button';
        chip.id = 'tag-chip';
        chip.className = 'btn btn-light tag-chip';
        chip.hidden = true;
        chip.title = 'Tag as (Alt+T)';
        chip.innerHTML = '<i class="bi bi-tag" aria-hidden="true"></i> Tag as…';
        // Keep the selection: the press must not move focus out of the script
        chip.addEventListener('mousedown', event => event.preventDefault());
        chip.addEventListener('click', () => openTagMenu());
        document.body.append(chip);
    }
    return chip;
}

function placeBySelection(element, editor, offset) {
    const box = editor.getBoundingClientRect();
    const caret = textareaCaretCoordinates(editor, offset);
    const top = box.top + caret.top + caret.height + 4;
    element.style.position = 'fixed';
    element.style.left = `${Math.max(8, Math.min(box.left + caret.left, window.innerWidth - 240))}px`;
    element.style.top = `${Math.min(top, window.innerHeight - 48)}px`;
}

// What the menu would act on: the selection, else the tinted name or word at the caret
function tagTarget(editor) {
    const text = editor.value;
    let from = editor.selectionStart;
    let to = editor.selectionEnd;
    const existing = tagAt(text, from, tagMarks(text));
    if (from === to) {
        if (existing) return { from: existing.from, to: existing.to, name: existing.name, existing };
        const word = wordAt(text, from);
        if (!word) return null;
        ({ from, to } = word);
    }
    if (to - from > TAG_SELECTION_MAX) return null;
    const covering = existing && existing.from <= from && existing.to >= to ? existing : null;
    // Only words in action and dialogue are tagged, not a shot line or heading;
    // a name on a tag line can still be changed (#581)
    if (!covering && !taggableLine(text.split('\n')[lineIndexAt(text, from)])) return null;
    const name = tagNameFrom(text.slice(from, to));
    if (!name) return null;
    return { from, to, name: covering ? covering.name : name, existing: covering };
}

function canTagScript() {
    return typeof isViewOnlyProject !== 'function' || !isViewOnlyProject(typeof storyboard !== 'undefined' ? storyboard : null);
}

// A small "Tag as…" button under a selection, so the menu is one press away
function updateTagChip() {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return;
    const chip = tagChipElement();
    const selecting = document.activeElement === editor && editor.selectionStart !== editor.selectionEnd;
    const target = selecting && canTagScript() && !tagMenuState ? tagTarget(editor) : null;
    chip.hidden = !target;
    if (target) placeBySelection(chip, editor, target.to);
}

function openTagMenu() {
    const editor = document.getElementById('markdown-editor');
    if (!editor || !canTagScript()) return false;
    const target = tagTarget(editor);
    if (!target) return false;
    const style = typeof writingStyle === 'function' ? writingStyle() : 'film';
    const kinds = tagMenuKinds(style);
    const menu = tagMenuElement();
    const shots = target.existing ? shotsTagging(editor.value, target.name) : [];
    const here = target.existing ? removeTag(editor.value, target.name, target.from).removed > 0 : false;
    const item = (attrs, body) => `<button type="button" class="dropdown-item tag-menu-item" role="menuitem" ${attrs}>${body}</button>`;
    // Shots that say the name: with more than one, the menu offers to tag it in each
    const mentions = target.existing ? [] : tagMentionShots(editor.value, target.name);
    target.mentions = mentions.length;
    const every = tagEveryOn();
    menu.innerHTML = `
        <div class="tag-menu-head">
            <p class="tag-menu-label">Tag</p>
            <p class="tag-menu-name">${escapeHtml(target.name)}</p>
        </div>
        <p class="tag-menu-label tag-menu-section">Category</p>
        ${kinds.map((kind, index) => item(`data-kind="${kind}"${target.existing && target.existing.tag === kind ? ' aria-current="true"' : ''}`,
            `<span class="tag-dot tag-dot-${tagClass(kind)}" aria-hidden="true"></span> ${escapeHtml(tagKindInfo(kind).label)}${target.existing && target.existing.tag === kind
                ? ' <i class="bi bi-check2 tag-menu-check" aria-hidden="true"></i>' : index < 9 ? ` <kbd>${index + 1}</kbd>` : ''}`)).join('')}
        ${item('data-new-category', '<i class="bi bi-plus-lg" aria-hidden="true"></i> New category…')}
        ${mentions.length > 1 ? `<hr class="dropdown-divider">
        <button type="button" class="dropdown-item tag-menu-item tag-menu-every" role="menuitemcheckbox" aria-checked="${every}" data-every>
            <span class="tag-menu-box" aria-hidden="true"><i class="bi bi-check2"></i></span> Tag every mention <small>${mentions.length} shots</small></button>` : ''}
        ${!target.existing ? '' : `<hr class="dropdown-divider">${here
            ? item('data-remove="here"', '<i class="bi bi-x-lg" aria-hidden="true"></i> Remove the tag from this shot')
            : item('data-remove="all"', `<i class="bi bi-x-lg" aria-hidden="true"></i> Remove the tag (${shots.length === 1 ? `shot ${shots[0]}` : `${shots.length} shots`})`)}`}`;
    tagMenuState = target;
    tagChipElement().hidden = true;
    menu.hidden = false;
    menu.classList.add('show');
    placeBySelection(menu, editor, target.from);
    (menu.querySelector('[aria-current="true"]') || menu.querySelector('.tag-menu-item')).focus();
    return true;
}

// "Tag every mention", kept on this device
const TAG_EVERY_KEY = 'filmcolab.tagEvery';

function tagEveryOn() {
    try {
        return localStorage.getItem(TAG_EVERY_KEY) === 'on';
    } catch {
        return false;
    }
}

function setTagEvery(on) {
    try {
        localStorage.setItem(TAG_EVERY_KEY, on ? 'on' : 'off');
    } catch {
        // Kept for this menu only
    }
}

function closeTagMenu({ refocus = true } = {}) {
    const menu = document.getElementById('tag-menu');
    if (!menu || menu.hidden) return;
    menu.hidden = true;
    menu.classList.remove('show');
    tagMenuState = null;
    if (refocus) document.getElementById('markdown-editor')?.focus({ preventScroll: true });
}

async function applyTagChoice(button) {
    const target = tagMenuState;
    const editor = document.getElementById('markdown-editor');
    if (!target || !editor) return;
    closeTagMenu();
    if (button.dataset.remove) {
        let taken = null;
        const saved = await rewriteScriptText((text) => {
            taken = removeTag(text, target.name, button.dataset.remove === 'here' ? target.from : null);
            return taken.removed ? taken.text : null;
        });
        if (saved) showFlashMessage(`Removed the tag from ${target.name}. Undo puts it back.`, 'success');
        return;
    }
    const kind = button.dataset.kind;
    const everywhere = target.mentions > 1 && tagEveryOn();
    let made = null;
    const saved = await rewriteScriptText((text) => {
        made = everywhere ? addTagEverywhere(text, target.from, target.name, kind) : addTag(text, target.from, target.name, kind);
        return made && made.text ? made.text : null;
    });
    if (made && made.error) {
        showFlashMessage('Tags sit inside a shot. Add a shot above these words, then tag them.', 'warning');
    } else if (saved) {
        const info = tagKindInfo(kind);
        const label = info.own ? info.label : info.label.toLowerCase();
        const where = made.shots ? (made.shots.length === 1 ? `shot ${made.shots[0]}` : `${made.shots.length} shots`) : `shot ${made.shot}`;
        showFlashMessage(`Tagged ${made.name} as ${/^[aeiou]/.test(label) ? 'an' : 'a'} ${label} in ${where}. Undo takes it out.`, 'success');
    }
}

function onTagMenuClick(event) {
    if (event.target.closest('[data-cancel]')) {
        closeTagMenu();
        return;
    }
    const button = event.target.closest('.tag-menu-item');
    if (!button) return;
    if ('every' in button.dataset) {
        setTagEvery(!tagEveryOn());
        button.setAttribute('aria-checked', String(tagEveryOn()));
    } else if ('newCategory' in button.dataset) showNewCategoryInMenu();
    else applyTagChoice(button);
}

function onTagMenuKeydown(event) {
    const items = [...event.currentTarget.querySelectorAll('.tag-menu-item')];
    const at = items.indexOf(document.activeElement);
    if (event.key === 'Escape') {
        event.preventDefault();
        closeTagMenu();
    } else if (event.target.closest('.tag-category-form')) {
        // Typing a name: digits and arrows are the field's
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        items[(at + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus();
    } else if (/^[1-9]$/.test(event.key)) {
        const pick = items.filter(item => item.dataset.kind)[Number(event.key) - 1];
        if (pick) {
            event.preventDefault();
            applyTagChoice(pick);
        }
    } else if (event.key === 'Tab') {
        closeTagMenu();
    }
}

// ---------------------------------------------------------------------------
// The project's own categories (issue 362)
// ---------------------------------------------------------------------------

const TAG_COLOUR_NAMES = ['Blue', 'Green', 'Orange', 'Pink', 'Teal', 'Red', 'Olive', 'Slate'];

// A colour no category on show is using yet, else the first
function freeTagColour() {
    const style = typeof writingStyle === 'function' ? writingStyle() : 'film';
    const used = new Set(tagMenuKinds(style).map(kind => tagKindInfo(kind).colour));
    return [1, 2, 3, 4, 5, 6, 7, 8].find(colour => !used.has(colour)) || 1;
}

// The fields of a category: its name and a colour to pick. `id` keeps the fields of two forms apart.
function tagCategoryFields(id, { name = '', colour = freeTagColour() } = {}) {
    return `
        <label class="form-label tag-category-label" for="${id}-name">Name</label>
        <input type="text" class="form-control form-control-sm" id="${id}-name" name="name" maxlength="24" autocomplete="off" value="${escapeHtml(name)}">
        <div class="tag-swatches" role="radiogroup" aria-label="Colour">
            ${TAG_COLOUR_NAMES.map((label, index) => `
            <label class="tag-swatch" title="${label}">
                <input type="radio" class="visually-hidden" name="colour" value="${index + 1}"${index + 1 === colour ? ' checked' : ''}>
                <span class="tag-dot tag-dot-c${index + 1}" aria-hidden="true"></span>
                <span class="visually-hidden">${label}</span>
            </label>`).join('')}
        </div>
        <p class="tag-category-error" role="alert" hidden></p>`;
}

// What a category form holds, or null with the reason shown under the name
function readTagCategoryForm(form, { except = null } = {}) {
    const name = form.elements.name.value.replace(/\s+/g, ' ').trim();
    const problem = tagCategoryNameError(name, { except })
        || (!except && tagCategoriesNow().own.length >= TAG_OWN_MAX ? `A project has up to ${TAG_OWN_MAX} categories of its own. Delete one first.` : '');
    const error = form.querySelector('.tag-category-error');
    error.textContent = problem;
    error.hidden = !problem;
    if (problem) {
        form.elements.name.focus();
        return null;
    }
    return { name, colour: Number(form.elements.colour.value) || 1 };
}

// Saves the project's categories and redraws the tints and the legend with them.
// `groups` goes along when a rename moves what the Breakdown list filed under the old name.
async function saveTagCategories(next, { groups = null } = {}) {
    const choices = { own: next.own, show: next.show, hide: next.hide, ...(groups ? { groups } : {}) };
    try {
        const saved = await apiRequest(`/api/storyboards/${storyboardId}`, { method: 'PUT', body: JSON.stringify({ breakdown_choices: choices }) });
        storyboard.breakdown_choices = (saved && saved.breakdown_choices) || { ...(storyboard.breakdown_choices || {}), ...choices };
    } catch (error) {
        console.error('Failed to save the categories:', error);
        showFlashMessage("Couldn't save the categories. Check your connection and try again.", 'danger');
        return false;
    }
    if (typeof updateHighlight === 'function') updateHighlight();
    renderTagLegend();
    if (typeof refreshOpenList === 'function') refreshOpenList();
    return true;
}

// "New category…" in the Tag as menu: the menu becomes a small form, and the
// selected words are tagged with the new category when it is added
function showNewCategoryInMenu() {
    const menu = tagMenuElement();
    const target = tagMenuState;
    if (!target) return;
    menu.innerHTML = `
        <form class="tag-category-form" novalidate>
            <p class="tag-menu-title">New category for “${escapeHtml(target.name)}”</p>
            ${tagCategoryFields('tag-new')}
            <div class="tag-category-actions">
                <button type="submit" class="btn btn-primary">Add and tag</button>
                <button type="button" class="btn btn-light" data-cancel>Cancel</button>
            </div>
        </form>`;
    const form = menu.querySelector('form');
    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const made = readTagCategoryForm(form);
        if (!made) return;
        const now = tagCategoriesNow();
        if (!await saveTagCategories({ ...now, own: [...now.own, made] })) return;
        const button = document.createElement('button');
        button.dataset.kind = tagOwnKind(made.name);
        applyTagChoice(button);
    });
    form.elements.name.focus();
}

function tagCategoriesElement() {
    let panel = document.getElementById('tag-categories');
    if (!panel) {
        panel = document.createElement('div');
        panel.id = 'tag-categories';
        panel.className = 'dropdown-menu tag-categories';
        panel.setAttribute('role', 'dialog');
        panel.setAttribute('aria-label', 'Categories');
        panel.hidden = true;
        panel.addEventListener('change', onTagCategoriesChange);
        panel.addEventListener('click', onTagCategoriesClick);
        panel.addEventListener('submit', onTagCategoriesSubmit);
        panel.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                closeTagCategories();
            }
        });
        document.body.append(panel);
    }
    return panel;
}

let tagCategoriesEditing = null; // the own kind being edited, 'new' for the form at the foot, or null

// Every category with a switch: the style's own, the project's, then the other style's
function renderTagCategories() {
    const panel = tagCategoriesElement();
    const editor = document.getElementById('markdown-editor');
    const style = typeof writingStyle === 'function' ? writingStyle() : 'film';
    const counts = tagCounts(editor ? editor.value : '');
    const usual = TAG_STYLE_KINDS[style] || TAG_STYLE_KINDS.film;
    const others = Object.keys(TAG_KINDS).filter(kind => !usual.includes(kind));
    const own = tagCategoriesNow().own.map(category => tagOwnKind(category.name));
    const row = (kind) => {
        const info = tagKindInfo(kind);
        if (tagCategoriesEditing === kind) {
            return `
            <form class="tag-category-form tag-category-edit" data-kind="${escapeHtml(kind)}" novalidate>
                ${tagCategoryFields('tag-edit', { name: info.label, colour: info.colour })}
                <div class="tag-category-actions">
                    <button type="submit" class="btn btn-primary">Save</button>
                    <button type="button" class="btn btn-light" data-cancel>Cancel</button>
                    <button type="button" class="btn btn-light text-danger tag-category-delete" data-delete="${escapeHtml(kind)}">Delete</button>
                </div>
            </form>`;
        }
        const count = counts[kind] || 0;
        const id = `tag-show-${kind.replace(/[^a-z0-9]+/gi, '-')}`;
        return `
            <div class="tag-category-row">
                <span class="tag-dot tag-dot-${tagClass(kind)}" aria-hidden="true"></span>
                <label class="tag-category-name" for="${id}">${escapeHtml(info.plural)}</label>
                ${info.own ? `<button type="button" class="btn btn-light tag-category-change" data-edit="${escapeHtml(kind)}" title="Rename or recolour" aria-label="Rename or recolour ${escapeHtml(info.label)}"><i class="bi bi-pencil" aria-hidden="true"></i></button>` : ''}
                <span class="tag-category-count">${count ? `${count} tagged` : 'none yet'}</span>
                <span class="form-check form-switch tag-category-switch">
                    <input class="form-check-input" type="checkbox" role="switch" id="${id}" data-kind="${escapeHtml(kind)}"${tagKindHidden(kind, style) ? '' : ' checked'}>
                </span>
            </div>`;
    };
    const block = (title, kinds) => (kinds.length ? `<p class="tag-menu-title">${title}</p>${kinds.map(row).join('')}` : '');
    panel.innerHTML = `
        ${block('Categories in this project', usual)}
        ${block('Your own', own)}
        ${block(style === 'youtube' ? 'From film scripts' : 'From YouTube scripts', others)}
        <div class="tag-categories-foot">${tagCategoriesEditing === 'new' ? `
            <form class="tag-category-form" data-kind="new" novalidate>
                ${tagCategoryFields('tag-add')}
                <div class="tag-category-actions">
                    <button type="submit" class="btn btn-primary">Add</button>
                    <button type="button" class="btn btn-light" data-cancel>Cancel</button>
                </div>
            </form>` : '<button type="button" class="btn btn-light" data-new><i class="bi bi-plus-lg" aria-hidden="true"></i> New category</button>'}
        </div>`;
    panel.querySelector('.tag-category-form input[name="name"]')?.focus();
}

function placeTagCategories() {
    const panel = tagCategoriesElement();
    const button = document.getElementById('tag-categories-button');
    if (!button) return;
    const box = button.getBoundingClientRect();
    panel.style.position = 'fixed';
    panel.style.left = `${Math.max(8, Math.min(box.left, window.innerWidth - panel.offsetWidth - 8))}px`;
    panel.style.top = `${Math.max(8, box.top - panel.offsetHeight - 6)}px`;
}

function openTagCategories() {
    const panel = tagCategoriesElement();
    closeTagMenu({ refocus: false });
    tagCategoriesEditing = null;
    renderTagCategories();
    panel.hidden = false;
    panel.classList.add('show');
    placeTagCategories();
    document.getElementById('tag-categories-button')?.setAttribute('aria-expanded', 'true');
    (panel.querySelector('input[role="switch"]') || panel.querySelector('button'))?.focus();
}

function closeTagCategories({ refocus = true } = {}) {
    const panel = document.getElementById('tag-categories');
    if (!panel || panel.hidden) return;
    panel.hidden = true;
    panel.classList.remove('show');
    const button = document.getElementById('tag-categories-button');
    button?.setAttribute('aria-expanded', 'false');
    if (refocus) button?.focus();
}

function toggleTagCategories() {
    const panel = document.getElementById('tag-categories');
    if (panel && !panel.hidden) closeTagCategories();
    else openTagCategories();
}

// Draws the list again where it is, after a change
function redrawTagCategories(focus = null) {
    renderTagCategories();
    placeTagCategories();
    if (focus) document.querySelector(focus)?.focus();
}

// A switch: show or hide a category
async function onTagCategoriesChange(event) {
    const input = event.target.closest('input[role="switch"]');
    if (!input) return;
    const kind = input.dataset.kind;
    const key = tagStoredKey(kind);
    const style = typeof writingStyle === 'function' ? writingStyle() : 'film';
    const usual = (TAG_STYLE_KINDS[style] || TAG_STYLE_KINDS.film).includes(kind) || !TAG_KINDS[kind];
    const now = tagCategoriesNow();
    const without = list => list.filter(other => other !== key);
    const next = { own: now.own, show: without(now.show), hide: without(now.hide) };
    if (input.checked && !usual) next.show.push(key);
    if (!input.checked && usual) next.hide.push(key);
    if (!await saveTagCategories(next)) input.checked = !input.checked;
    else redrawTagCategories(`#${input.id}`);
}

async function onTagCategoriesClick(event) {
    const edit = event.target.closest('[data-edit]');
    const remove = event.target.closest('[data-delete]');
    if (edit) {
        tagCategoriesEditing = edit.dataset.edit;
        redrawTagCategories();
    } else if (event.target.closest('[data-new]')) {
        tagCategoriesEditing = 'new';
        redrawTagCategories();
    } else if (event.target.closest('[data-cancel]')) {
        tagCategoriesEditing = null;
        redrawTagCategories('#tag-categories [data-new]');
    } else if (remove) {
        const kind = remove.dataset.delete;
        const info = tagKindInfo(kind);
        const editor = document.getElementById('markdown-editor');
        const count = tagCounts(editor ? editor.value : '')[kind] || 0;
        closeTagCategories({ refocus: false });
        const go = await askConfirm({
            title: `Delete the category “${info.label}”?`,
            body: count ? `The ${count === 1 ? 'thing' : `${count} things`} tagged with it stay in the script as plain comments.` : '',
            confirmLabel: 'Delete',
        });
        if (!go) return;
        const now = tagCategoriesNow();
        const saved = await saveTagCategories({
            own: now.own.filter(category => tagOwnKind(category.name) !== kind), show: now.show, hide: now.hide.filter(key => key !== kind),
        });
        if (saved) showFlashMessage(`Deleted the category ${info.label}.`, 'success');
    }
}

async function onTagCategoriesSubmit(event) {
    const form = event.target.closest('.tag-category-form');
    if (!form) return;
    event.preventDefault();
    const now = tagCategoriesNow();
    if (form.dataset.kind === 'new') {
        const made = readTagCategoryForm(form);
        if (!made) return;
        if (!await saveTagCategories({ ...now, own: [...now.own, made] })) return;
        tagCategoriesEditing = null;
        redrawTagCategories('#tag-categories [data-new]');
        return;
    }
    const kind = form.dataset.kind;
    const old = tagKindInfo(kind);
    const made = readTagCategoryForm(form, { except: old.label });
    if (!made) return;
    const newKind = tagOwnKind(made.name);
    // A new name: the script's lines take it first, while the old name is still known
    if (made.name !== old.label) await rewriteScriptText(text => retagLines(text, kind, made.name).text);
    const moved = key => (key === kind ? newKind : key);
    const groups = { ...((storyboard.breakdown_choices || {}).groups || {}) };
    for (const key of Object.keys(groups)) groups[key] = moved(groups[key]);
    const saved = await saveTagCategories({
        own: now.own.map(category => (tagOwnKind(category.name) === kind ? made : category)), show: now.show, hide: now.hide.map(moved),
    }, newKind === kind ? {} : { groups });
    if (!saved) return;
    tagCategoriesEditing = null;
    redrawTagCategories(`#tag-categories [data-edit="${newKind}"]`);
}

function initTagMenu() {
    const editor = document.getElementById('markdown-editor');
    if (!editor || editor.dataset.tagMenu) return;
    editor.dataset.tagMenu = 'ready';
    for (const type of ['select', 'mouseup', 'keyup']) editor.addEventListener(type, updateTagChip);
    for (const type of ['input', 'scroll', 'blur']) editor.addEventListener(type, () => { tagChipElement().hidden = true; });
    editor.addEventListener('keydown', (event) => {
        if (event.altKey && !event.ctrlKey && !event.metaKey && event.code === 'KeyT') {
            if (openTagMenu()) event.preventDefault();
        }
    });
    document.addEventListener('mousedown', (event) => {
        if (tagMenuState && !event.target.closest('#tag-menu')) closeTagMenu({ refocus: false });
        if (!event.target.closest('#tag-categories') && !event.target.closest('#tag-categories-button') && !event.target.closest('#app-dialog')) {
            closeTagCategories({ refocus: false });
        }
    });
}

if (typeof module !== 'undefined') {
    module.exports = { tagMenuKinds, tagCategoryNameError, tagCounts, retagLines, offerTagMoveForStyle };
}
