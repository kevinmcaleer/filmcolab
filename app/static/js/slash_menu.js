// Typing "/" at the start of a line (or after a space) in the script editor
// opens a menu of md2script elements. Typing more filters it; arrows move,
// Enter or Tab picks, Escape closes. Picking one swaps "/query" for the
// element's markdown, with the cursor (or a selected placeholder) where you'd
// type next. Ported from Markdown Studio's CodeMirror slash menu to work on a
// plain <textarea>. Typing "@" the same way opens a list of the storyboard's
// characters, and so does picking "Dialogue" from the "/" menu.

const SLASH_MAX_QUERY = 24;

/*
 * Each command:
 *   label, keywords (other words it is found by), group (a divider is drawn between groups),
 *   icon (Bootstrap icon name), block (starts on its own line),
 *   blankBefore (needs an empty line above it, e.g. to end a dialogue block),
 *   inline (stays in the line when picked mid-line instead of moving to its own),
 *   opens (a trigger whose menu opens in its place, e.g. "@" for the characters),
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
        opens: '@',
        insert: () => ({ before: '@', placeholder: 'CHARACTER', after: '\n' }),
    },
    {
        id: 'parenthetical',
        label: 'Parenthetical',
        keywords: ['()', 'parenthesis', 'wryly', 'aside'],
        group: 'script',
        icon: 'braces',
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
        id: 'prop',
        label: 'Prop',
        keywords: ['//', 'props', 'bring', 'object', 'item'],
        group: 'notes',
        icon: 'box',
        block: true,
        insert: () => ({ before: '// Prop: ', placeholder: 'Crowbar' }),
    },
    {
        id: 'slide-cue',
        label: 'Slide cue',
        keywords: ['//', 'slide', 'keynote', 'deck', 'presentation'],
        group: 'notes',
        icon: 'easel',
        block: true,
        insert: () => ({ before: '// Slide: ', placeholder: 'Slide title' }),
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

// The YouTube writing style (issue 325): a video's sections, setups and cues
// come first, then the film elements that still fit, with no INT./EXT. or
// camera terms to type
const slashCommandById = (id) => SLASH_COMMANDS.find(c => c.id === id);
const setupCommand = (id, label, direction, keywords, icon) => ({
    id, label, keywords: ['!', 'shot', ...keywords], group: 'setups', icon, block: true, blankBefore: true,
    insert: () => ({ before: `! ${direction}\n\n` }),
});
const YOUTUBE_SLASH_COMMANDS = [
    {
        id: 'section',
        label: 'Section',
        keywords: ['###', 'scene', 'hook', 'intro', 'outro', 'part', 'chapter'],
        group: 'setups',
        icon: 'bookmark',
        block: true,
        blankBefore: true,
        insert: () => ({ before: '### ', placeholder: 'Hook' }),
    },
    setupCommand('talking-head', 'Talking head', 'TALKING HEAD', ['to camera', 'a-roll', 'presenter', 'face'], 'person-video'),
    setupCommand('b-roll', 'B-roll', 'B-ROLL', ['broll', 'cutaway', 'footage'], 'film'),
    setupCommand('screen-recording', 'Screen recording', 'SCREEN RECORDING', ['screencast', 'capture', 'desktop', 'code'], 'display'),
    setupCommand('top-down', 'Top-down', 'TOP DOWN', ['overhead', 'bench', 'hands', 'flat lay'], 'grid-3x3'),
    setupCommand('close-up', 'Close-up', 'CLOSE UP', ['detail', 'product', 'macro'], 'zoom-in'),
    {
        id: 'on-screen-text',
        label: 'On-screen text',
        keywords: ['//', 'title', 'caption', 'graphic', 'lower third', 'text'],
        group: 'cues',
        icon: 'fonts',
        block: true,
        insert: () => ({ before: '// On screen: ', placeholder: 'Text to show' }),
    },
    {
        id: 'b-roll-cue',
        label: 'B-roll cue',
        keywords: ['//', 'broll', 'cutaway', 'insert', 'cue'],
        group: 'cues',
        icon: 'camera-reels',
        block: true,
        insert: () => ({ before: '// B-roll: ', placeholder: 'What to show' }),
    },
    {
        id: 'part-or-link',
        label: 'Part or link',
        keywords: ['//', 'link', 'url', 'buy', 'kit', 'component', 'description'],
        group: 'cues',
        icon: 'link-45deg',
        block: true,
        insert: () => ({ before: '// Part: ', placeholder: 'Raspberry Pi Pico W - https://' }),
    },
    { ...slashCommandById('slide-cue'), group: 'cues' },
    slashCommandById('prop'),
    slashCommandById('note'),
    slashCommandById('shot-title'),
    { ...slashCommandById('shot'), label: 'Other shot', insert: () => ({ before: '! ', placeholder: 'PRODUCT SHOT' }) },
    slashCommandById('transition'),
    slashCommandById('dialogue'),
    slashCommandById('parenthetical'),
    slashCommandById('comment'),
    slashCommandById('duration'),
    slashCommandById('separator'),
];

// The "/" menu for a writing style: 'youtube' or 'film'
function slashCommandsForStyle(style) {
    return style === 'youtube' ? YOUTUBE_SLASH_COMMANDS : SLASH_COMMANDS;
}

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

// A character in the "@" list: a dialogue cue at the start of a line, or an
// inline @mention when picked mid-line.
function characterMentionCommand(name) {
    const cue = name.trim().toUpperCase();
    return {
        id: `mention-${cue}`,
        label: cue,
        keywords: [],
        group: 'characters',
        icon: 'person',
        block: true,
        blankBefore: true,
        inline: true,
        insert: ({ midLine } = {}) => ({ before: midLine ? `@${cue}` : `@${cue}\n` }),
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

// The edit that replaces text[from..to] (the "/query" or "@query") with the command's markdown.
function slashCommandEdit(text, command, from, to) {
    const lineStart = text.lastIndexOf('\n', from - 1) + 1;
    const midLine = Boolean(text.slice(lineStart, from).trim());
    let lead = '';
    if (midLine) {
        if (command.block && !command.inline) lead = command.blankBefore ? '\n\n' : '\n';
    } else if (command.blankBefore && lineStart > 0) {
        const previousLineStart = text.lastIndexOf('\n', lineStart - 2) + 1;
        if (text.slice(previousLineStart, lineStart - 1).trim()) lead = '\n';
    }
    const { before, placeholder = '', after = '' } = command.insert({ midLine });
    const start = from + lead.length + before.length;
    return {
        from,
        to,
        insert: lead + before + placeholder + after,
        selectionStart: start,
        selectionEnd: start + placeholder.length,
    };
}

// Makes the editor's text `expected`, replacing only the part that differs
function repairTypedText(textarea, expected) {
    const actual = textarea.value;
    let a = 0;
    while (actual[a] === expected[a] && a < actual.length) a++;
    let z = 0;
    while (z < actual.length - a && z < expected.length - a && actual.at(-1 - z) === expected.at(-1 - z)) z++;
    textarea.setRangeText(expected.slice(a, expected.length - z), a, actual.length - z);
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
}

// Where "/" or "@" may open a menu: at the start of a line or after a space, so not in a URL or an email address.
function slashAllowed(text, pos) {
    return pos === 0 || /\s/.test(text[pos - 1]);
}

// The menu's state for the editor's current text and caret, or null when it should be closed.
function nextSlashMenuState(menu, text, selectionStart, selectionEnd, commands) {
    if (!menu || selectionStart !== selectionEnd) return null;
    const head = selectionStart;
    const trigger = menu.trigger || '/';
    // The Tab list has no trigger character: what's typed from where it opened filters it
    const typedFrom = trigger === 'tab' ? menu.from : menu.from + 1;
    if (head < typedFrom || (trigger !== 'tab' && text[menu.from] !== trigger)) return null;
    const query = text.slice(typedFrom, head);
    if (query.includes('\n') || query.length > SLASH_MAX_QUERY) return null;
    // A space after a query nothing matches means you've moved on.
    if (/\s$/.test(query) && !filterSlashCommands(query, commands).length) return null;
    return { ...menu, trigger, query, selected: query === menu.query ? menu.selected : 0 };
}

// Pixel position of a character in a textarea, measured with a mirror element.
function textareaCaretCoordinates(textarea, position) {
    // The new script editor knows where its characters are (script_editor_cm.js)
    if (textarea.cmView) return scriptCmCaretCoordinates(textarea, position);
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
 * `getCharacters` returns the character names "@" offers; with none, "@" is
 * left as typed. `onClose` runs each time the menu closes.
 * Returns { close, isOpen, destroy, openList, insert }: openList shows a
 * list of commands at the caret (the Tab key's "what comes next", issue
 * 580) and insert writes one command there without a list.
 */
function attachSlashMenu(textarea, { getCommands = () => SLASH_COMMANDS, getCharacters = () => [], onClose = null } = {}) {
    let menu = null;
    let commands = [];
    let applying = false;

    // An "@" list with no matches hides, so a new character's name can be typed freely
    const triggers = {
        '/': { label: 'Insert script element', empty: 'No matches', commands: getCommands },
        '@': { label: 'Choose a character', empty: null, commands: () => getCharacters().map(characterMentionCommand) },
        tab: { label: 'Write next', empty: null, commands: () => commands, numbered: true },
    };

    const dom = document.createElement('div');
    dom.className = 'slash-menu';
    dom.setAttribute('role', 'listbox');
    dom.hidden = true;
    // Keep focus in the editor while clicking items
    dom.addEventListener('mousedown', (e) => e.preventDefault());
    document.body.appendChild(dom);

    const items = () => (menu ? filterSlashCommands(menu.query, commands) : []);

    function render() {
        dom.replaceChildren();
        const { label, empty: emptyText, numbered } = triggers[menu.trigger];
        const title = menu.title || label;
        dom.setAttribute('aria-label', title);
        const matches = items();
        dom.hidden = !matches.length && !emptyText;
        if (dom.hidden) return;
        if (numbered) {
            const heading = document.createElement('div');
            heading.className = 'slash-menu-title';
            heading.textContent = title;
            dom.append(heading);
        }
        if (!matches.length) {
            const empty = document.createElement('div');
            empty.className = 'slash-menu-empty';
            empty.textContent = emptyText;
            dom.append(empty);
        }
        matches.forEach((command, i) => {
            if (i > 0 && !numbered && !menu.query.trim() && command.group !== matches[i - 1].group) {
                const divider = document.createElement('div');
                divider.className = 'slash-menu-divider';
                divider.setAttribute('role', 'separator');
                dom.append(divider);
            }
            const item = document.createElement('div');
            item.className = 'slash-menu-item';
            item.dataset.command = command.id;
            item.setAttribute('role', 'option');
            item.setAttribute('aria-selected', String(i === menu.selected));
            const icon = document.createElement('i');
            icon.className = `bi bi-${command.icon}`;
            icon.setAttribute('aria-hidden', 'true');
            item.append(icon, command.label);
            if (numbered && i < 9) {
                const key = document.createElement('kbd');
                key.className = 'slash-menu-key';
                key.textContent = String(i + 1);
                item.append(key);
            }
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
        if (numbered) {
            const help = document.createElement('div');
            help.className = 'slash-menu-help';
            help.textContent = 'Enter picks · Esc closes';
            dom.append(help);
        }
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
        const wasOpen = Boolean(menu);
        menu = next;
        dom.hidden = !menu;
        if (menu) render();
        else if (wasOpen && onClose) onClose();
    }

    function close() {
        setMenu(null);
    }

    // Opens a trigger's menu with the trigger character at `from`, if it has anything to offer
    function open(trigger, from) {
        const offered = triggers[trigger].commands();
        if (!offered.length) return;
        commands = offered;
        setMenu({ trigger, from, query: '', selected: 0 });
    }

    // Writes a command over text[from..to] as one undoable edit
    function apply(command, from, to) {
        // "Dialogue" with characters to choose from types just "@" and lists them
        const opens = command.opens && triggers[command.opens].commands().length ? command.opens : null;
        const chosen = opens ? { ...command, insert: () => ({ before: opens }) } : command;
        const before = textarea.value;
        const edit = slashCommandEdit(before, chosen, from, to);
        const expected = before.slice(0, edit.from) + edit.insert + before.slice(edit.to);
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
        } else if (textarea.value !== expected) {
            // Safari can type a line break at a line's end as two
            repairTypedText(textarea, expected);
        }
        textarea.setSelectionRange(edit.selectionStart, edit.selectionEnd);
        applying = false;
        if (opens) open(opens, edit.selectionStart - 1);
        // A step that leads to a second list, such as "New shot" to the shot types
        else if (command.then) {
            const next = command.then();
            if (next && next.commands.length) openList(next.commands, next.title);
        }
    }

    function pick(command) {
        if (!menu) return;
        const from = menu.from;
        close();
        apply(command, from, textarea.selectionStart);
    }

    // A numbered list of commands at the caret, filtered by what's typed after it
    function openList(offered, title) {
        if (!offered.length) return;
        commands = offered;
        setMenu({ trigger: 'tab', from: textarea.selectionStart, query: '', selected: 0, title });
    }

    function insert(command) {
        apply(command, textarea.selectionStart, textarea.selectionEnd);
    }

    function refresh() {
        if (!menu || applying) return;
        setMenu(nextSlashMenuState(menu, textarea.value, textarea.selectionStart, textarea.selectionEnd, commands));
    }

    function onInput(e) {
        if (applying) return;
        const caret = textarea.selectionStart;
        const typed = e.inputType === 'insertText' && caret === textarea.selectionEnd ? e.data : null;
        const typedTrigger = triggers[typed] && textarea.value[caret - 1] === typed;
        if (!menu && typedTrigger && slashAllowed(textarea.value, caret - 1)) {
            open(typed, caret - 1);
            return;
        }
        refresh();
    }

    function onKeydown(e) {
        if (!menu || dom.hidden) return;
        const count = items().length;
        const move = (step) => {
            if (!count) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            menu.selected = (menu.selected + step + count) % count;
            render();
        };
        const numbered = triggers[menu.trigger].numbered;
        if (numbered && !menu.query && /^[1-9]$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
            const command = items()[Number(e.key) - 1];
            if (command) {
                e.preventDefault();
                e.stopImmediatePropagation();
                pick(command);
            }
            return;
        }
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
        openList,
        insert,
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
