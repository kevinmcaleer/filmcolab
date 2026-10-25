// Typing "/" at the start of a line (or after a space) in the script editor
// opens a menu of md2script elements. Typing more filters it; arrows move,
// Enter or Tab picks, Escape closes. Picking one swaps "/query" for the
// element's markdown, with the cursor (or a selected placeholder) where you'd
// type next. Ported from Markdown Studio's CodeMirror slash menu to work on a
// plain <textarea>.

const SLASH_MAX_QUERY = 24;

/*
 * Each command:
 *   label, keywords (other words it is found by), group (a divider is drawn between groups),
 *   icon (Bootstrap icon name), block (starts on its own line),
 *   blankBefore (needs an empty line above it, e.g. to end a dialogue block),
 *   insert() -> { before, placeholder, after }: the placeholder is selected,
 *   or the cursor goes there when it is empty.
 */
const SLASH_COMMANDS = [
    {
        id: 'scene',
        label: 'Scene heading',
        keywords: ['###', 'slug', 'int', 'ext', 'location'],
        group: 'structure',
        icon: 'film',
        block: true,
        blankBefore: true,
        insert: () => ({ before: '### ', placeholder: 'INT. LOCATION - DAY' }),
    },
    {
        id: 'shot',
        label: 'Shot',
        keywords: ['!', 'camera', 'angle', 'wide', 'close'],
        group: 'structure',
        icon: 'camera-video',
        block: true,
        blankBefore: true,
        insert: () => ({ before: '! ', placeholder: 'WIDE SHOT' }),
    },
    {
        id: 'shot-title',
        label: 'Shot title',
        keywords: ['##', 'name', 'storyboard'],
        group: 'structure',
        icon: 'card-heading',
        block: true,
        blankBefore: true,
        insert: () => ({ before: '## ', placeholder: 'Shot title' }),
    },
    {
        id: 'transition',
        label: 'Transition',
        keywords: ['>>', 'cut', 'fade', 'dissolve'],
        group: 'structure',
        icon: 'arrow-right-square',
        block: true,
        blankBefore: true,
        insert: () => ({ before: '>> ', placeholder: 'CUT TO:' }),
    },
    {
        id: 'action',
        label: 'Action',
        keywords: ['description', 'direction', 'stage'],
        group: 'script',
        icon: 'person-walking',
        block: true,
        blankBefore: true,
        insert: () => ({ before: '', placeholder: 'Describe what happens.' }),
    },
    {
        id: 'dialogue',
        label: 'Dialogue',
        keywords: ['@', 'character', 'speech', 'line', 'dialog'],
        group: 'script',
        icon: 'chat-quote',
        block: true,
        blankBefore: true,
        insert: () => ({ before: '@', placeholder: 'CHARACTER', after: '\n' }),
    },
    {
        id: 'parenthetical',
        label: 'Parenthetical',
        keywords: ['()', 'parenthesis', 'wryly', 'aside'],
        group: 'script',
        icon: 'parentheses',
        block: true,
        insert: () => ({ before: '(', placeholder: 'quietly', after: ')\n' }),
    },
    {
        id: 'comment',
        label: 'Comment',
        keywords: ['//', 'remark', 'hidden'],
        group: 'notes',
        icon: 'chat-left-dots',
        block: true,
        insert: () => ({ before: '// ' }),
    },
    {
        id: 'note',
        label: 'Note',
        keywords: ['//', 'todo', 'reminder'],
        group: 'notes',
        icon: 'sticky',
        block: true,
        insert: () => ({ before: '// Note: ' }),
    },
    {
        id: 'duration',
        label: 'Duration',
        keywords: ['time', 'seconds', 'length'],
        group: 'notes',
        icon: 'clock',
        block: true,
        insert: () => ({ before: '// Duration: ', placeholder: '5', after: 's' }),
    },
    {
        id: 'separator',
        label: 'Separator',
        keywords: ['---', 'break', 'divider', 'rule'],
        group: 'notes',
        icon: 'dash-lg',
        block: true,
        blankBefore: true,
        insert: () => ({ before: '---\n\n' }),
    },
];

// A dialogue command for a known character, so "/kev" starts KEV's next line.
function characterSlashCommand(name) {
    const cue = name.trim().toUpperCase();
    return {
        id: `character-${cue}`,
        label: `Dialogue: ${cue}`,
        keywords: [cue.toLowerCase(), '@', 'character'],
        group: 'characters',
        icon: 'person',
        block: true,
        blankBefore: true,
        insert: () => ({ before: `@${cue}\n` }),
    };
}

// Commands matching what's been typed after the slash, best first.
function filterSlashCommands(query, commands = SLASH_COMMANDS) {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    const score = (c) => {
        const label = c.label.toLowerCase();
        if (label.startsWith(q)) return 0;
        if (c.keywords.some((k) => k.toLowerCase() === q)) return 1;
        if (label.split(/[\s:]+/).some((w) => w.startsWith(q))) return 2;
        if (c.keywords.some((k) => k.toLowerCase().startsWith(q))) return 3;
        if (label.includes(q)) return 4;
        return -1;
    };
    return commands
        .map((c, i) => ({ c, i, s: score(c) }))
        .filter((m) => m.s >= 0)
        .sort((a, b) => a.s - b.s || a.i - b.i)
        .map((m) => m.c);
}

// The edit that replaces text[from..to] (the "/query") with the command's markdown.
function slashCommandEdit(text, command, from, to) {
    const lineStart = text.lastIndexOf('\n', from - 1) + 1;
    const textBefore = text.slice(lineStart, from);
    let lead = '';
    if (command.block && textBefore.trim()) {
        lead = command.blankBefore ? '\n\n' : '\n';
    } else if (command.blankBefore && lineStart > 0) {
        const previousLineStart = text.lastIndexOf('\n', lineStart - 2) + 1;
        if (text.slice(previousLineStart, lineStart - 1).trim()) lead = '\n';
    }
    const { before, placeholder = '', after = '' } = command.insert();
    const start = from + lead.length + before.length;
    return {
        from,
        to,
        insert: lead + before + placeholder + after,
        selectionStart: start,
        selectionEnd: start + placeholder.length,
    };
}

// Where "/" may open the menu: at the start of a line or after a space, where it can't be part of a URL.
function slashAllowed(text, pos) {
    return pos === 0 || /\s/.test(text[pos - 1]);
}

// The menu's state for the editor's current text and caret, or null when it should be closed.
function nextSlashMenuState(menu, text, selectionStart, selectionEnd, commands) {
    if (!menu || selectionStart !== selectionEnd) return null;
    const head = selectionStart;
    if (head <= menu.from || text[menu.from] !== '/') return null;
    const query = text.slice(menu.from + 1, head);
    if (query.includes('\n') || query.length > SLASH_MAX_QUERY) return null;
    // A space after a query nothing matches means you've moved on.
    if (/\s$/.test(query) && !filterSlashCommands(query, commands).length) return null;
    return { from: menu.from, query, selected: query === menu.query ? menu.selected : 0 };
}

// Pixel position of a character in a textarea, measured with a mirror element.
function textareaCaretCoordinates(textarea, position) {
    const style = window.getComputedStyle(textarea);
    const mirror = document.createElement('div');
    for (const prop of ['boxSizing', 'width', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
        'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
        'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight', 'letterSpacing', 'tabSize']) {
        mirror.style[prop] = style[prop];
    }
    Object.assign(mirror.style, {
        position: 'absolute', visibility: 'hidden', top: '0', left: '-9999px',
        whiteSpace: 'pre-wrap', wordWrap: 'break-word', overflow: 'hidden',
    });
    mirror.textContent = textarea.value.slice(0, position);
    const marker = document.createElement('span');
    marker.textContent = textarea.value.slice(position) || '.';
    mirror.appendChild(marker);
    document.body.appendChild(mirror);
    const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2 || 16;
    const coordinates = {
        top: marker.offsetTop - textarea.scrollTop,
        left: marker.offsetLeft - textarea.scrollLeft,
        height: lineHeight,
    };
    mirror.remove();
    return coordinates;
}

/*
 * Adds the "/" menu to a textarea. `getCommands` returns the commands to offer
 * (defaults to SLASH_COMMANDS), so a page can add its characters.
 * Returns { close, isOpen, destroy }.
 */
function attachSlashMenu(textarea, { getCommands = () => SLASH_COMMANDS } = {}) {
    let menu = null;
    let commands = [];
    let applying = false;

    const dom = document.createElement('div');
    dom.className = 'slash-menu';
    dom.setAttribute('role', 'listbox');
    dom.setAttribute('aria-label', 'Insert script element');
    dom.hidden = true;
    // Keep focus in the editor while clicking items
    dom.addEventListener('mousedown', (e) => e.preventDefault());
    document.body.appendChild(dom);

    const items = () => (menu ? filterSlashCommands(menu.query, commands) : []);

    function render() {
        dom.replaceChildren();
        const matches = items();
        if (!matches.length) {
            const empty = document.createElement('div');
            empty.className = 'slash-menu-empty';
            empty.textContent = 'No matches';
            dom.append(empty);
        }
        matches.forEach((command, i) => {
            if (i > 0 && !menu.query.trim() && command.group !== matches[i - 1].group) {
                const divider = document.createElement('div');
                divider.className = 'slash-menu-divider';
                divider.setAttribute('role', 'separator');
                dom.append(divider);
            }
            const item = document.createElement('div');
            item.className = 'slash-menu-item';
            item.setAttribute('role', 'option');
            item.setAttribute('aria-selected', String(i === menu.selected));
            const icon = document.createElement('i');
            icon.className = `bi bi-${command.icon}`;
            icon.setAttribute('aria-hidden', 'true');
            item.append(icon, command.label);
            item.addEventListener('mousemove', () => {
                if (menu && menu.selected !== i) {
                    menu.selected = i;
                    render();
                }
            });
            item.addEventListener('click', () => pick(command));
            dom.append(item);
            if (i === menu.selected && item.scrollIntoView) item.scrollIntoView({ block: 'nearest' });
        });
        position();
    }

    function position() {
        const box = textarea.getBoundingClientRect();
        const caret = textareaCaretCoordinates(textarea, menu.from);
        const caretTop = box.top + caret.top;
        dom.style.left = `${Math.max(0, box.left + caret.left)}px`;
        // Open above the caret when there's no room below it
        const below = caretTop + caret.height;
        const fitsBelow = below + dom.offsetHeight <= window.innerHeight;
        dom.style.top = `${fitsBelow ? below : Math.max(0, caretTop - dom.offsetHeight)}px`;
    }

    function setMenu(next) {
        menu = next;
        dom.hidden = !menu;
        if (menu) render();
    }

    function close() {
        setMenu(null);
    }

    function pick(command) {
        if (!menu) return;
        const edit = slashCommandEdit(textarea.value, command, menu.from, textarea.selectionStart);
        close();
        applying = true;
        textarea.focus();
        textarea.setSelectionRange(edit.from, edit.to);
        let inserted = false;
        try {
            // execCommand keeps the edit on the browser's undo stack
            inserted = document.execCommand('insertText', false, edit.insert);
        } catch (e) {
            inserted = false;
        }
        if (!inserted) {
            textarea.setRangeText(edit.insert, edit.from, edit.to, 'end');
            textarea.dispatchEvent(new Event('input', { bubbles: true }));
        }
        textarea.setSelectionRange(edit.selectionStart, edit.selectionEnd);
        applying = false;
    }

    function refresh() {
        if (!menu || applying) return;
        setMenu(nextSlashMenuState(menu, textarea.value, textarea.selectionStart, textarea.selectionEnd, commands));
    }

    function onInput(e) {
        if (applying) return;
        const caret = textarea.selectionStart;
        const typedSlash = e.inputType === 'insertText' && e.data === '/'
            && caret === textarea.selectionEnd && textarea.value[caret - 1] === '/';
        if (!menu && typedSlash && slashAllowed(textarea.value, caret - 1)) {
            commands = getCommands();
            setMenu({ from: caret - 1, query: '', selected: 0 });
            return;
        }
        refresh();
    }

    function onKeydown(e) {
        if (!menu) return;
        const count = items().length;
        const move = (step) => {
            if (!count) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            menu.selected = (menu.selected + step + count) % count;
            render();
        };
        if (e.key === 'ArrowDown' || (e.ctrlKey && e.key === 'n')) move(1);
        else if (e.key === 'ArrowUp' || (e.ctrlKey && e.key === 'p')) move(-1);
        else if ((e.key === 'Enter' || e.key === 'Tab') && count) {
            e.preventDefault();
            e.stopImmediatePropagation();
            pick(items()[menu.selected]);
        } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopImmediatePropagation();
            close();
        }
    }

    const onSelect = () => refresh();
    textarea.addEventListener('input', onInput);
    textarea.addEventListener('keydown', onKeydown);
    textarea.addEventListener('keyup', onSelect);
    textarea.addEventListener('click', onSelect);
    textarea.addEventListener('blur', close);
    textarea.addEventListener('scroll', close);
    window.addEventListener('resize', close);

    return {
        close,
        isOpen: () => Boolean(menu),
        element: dom,
        destroy() {
            close();
            textarea.removeEventListener('input', onInput);
            textarea.removeEventListener('keydown', onKeydown);
            textarea.removeEventListener('keyup', onSelect);
            textarea.removeEventListener('click', onSelect);
            textarea.removeEventListener('blur', close);
            textarea.removeEventListener('scroll', close);
            window.removeEventListener('resize', close);
            dom.remove();
        },
    };
}
