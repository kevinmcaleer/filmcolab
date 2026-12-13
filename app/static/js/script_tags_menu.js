// The menu that tags words in the script (issue 361): "Tag as…" under a
// selection, Alt+T, a kind chosen by click or number key. The rules it uses
// are in script_tags.js, which fetches this file the first time it is needed.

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
    const name = tagNameFrom(text.slice(from, to));
    if (!name) return null;
    const covering = existing && existing.from <= from && existing.to >= to ? existing : null;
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
    const kinds = TAG_STYLE_KINDS[style] || TAG_STYLE_KINDS.film;
    const menu = tagMenuElement();
    const shots = target.existing ? shotsTagging(editor.value, target.name) : [];
    const here = target.existing ? removeTag(editor.value, target.name, target.from).removed > 0 : false;
    const item = (attrs, body) => `<button type="button" class="dropdown-item tag-menu-item" role="menuitem" ${attrs}>${body}</button>`;
    menu.innerHTML = `
        <p class="tag-menu-title">Tag “${escapeHtml(target.name)}” as</p>
        ${kinds.map((kind, index) => item(`data-kind="${kind}"${target.existing && target.existing.tag === kind ? ' aria-current="true"' : ''}`,
            `<span class="tag-dot tag-dot-${kind}" aria-hidden="true"></span> ${TAG_KINDS[kind].label} <kbd>${index + 1}</kbd>`)).join('')}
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
    let made = null;
    const saved = await rewriteScriptText((text) => {
        made = addTag(text, target.from, target.name, kind);
        return made && made.text ? made.text : null;
    });
    if (made && made.error) {
        showFlashMessage('Tags sit inside a shot. Add a shot above these words, then tag them.', 'warning');
    } else if (saved) {
        const label = TAG_KINDS[kind].label.toLowerCase();
        showFlashMessage(`Tagged ${made.name} as ${/^[aeiou]/.test(label) ? 'an' : 'a'} ${label} in shot ${made.shot}. Undo takes it out.`, 'success');
    }
}

function onTagMenuClick(event) {
    const button = event.target.closest('.tag-menu-item');
    if (button) applyTagChoice(button);
}

function onTagMenuKeydown(event) {
    const items = [...event.currentTarget.querySelectorAll('.tag-menu-item')];
    const at = items.indexOf(document.activeElement);
    if (event.key === 'Escape') {
        event.preventDefault();
        closeTagMenu();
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
    });
}
