// Tab writes what comes next in the script (issue #580), like a screenplay
// app: after a section, a shot; after a shot, a character or action; after a
// character, their dialogue. When only one thing fits, Tab writes it; when
// several do, it opens a numbered list in the "/" menu (slash_menu.js). On an
// empty line a faint hint says what Tab will offer. Keyboards only: a phone
// has no Tab key, so nothing shows there.

// What a line of the script is, on its own: blank, scene (a scene or section
// heading), shot-title, shot, character, parenthetical, transition,
// separator, comment, or text (action or dialogue, which depends on the lines
// above it)
function scriptLineKind(line) {
    const trimmed = String(line || '').trim();
    if (!trimmed) return 'blank';
    if (trimmed.startsWith('###')) return 'scene';
    if (trimmed.startsWith('##')) return 'shot-title';
    if (trimmed.startsWith('!') && trimmed.length > 1) return 'shot';
    if (trimmed.startsWith('//')) return 'comment';
    if (trimmed.startsWith('>>')) return 'transition';
    if (trimmed === '---') return 'separator';
    // A cue is a name alone on its line; "@KEV waves." is action that mentions him
    if (/^@[^\s@]/.test(trimmed) && trimmed.length <= 40 && !/[.!?,;:]$/.test(trimmed)) return 'character';
    if (trimmed.startsWith('(') && trimmed.endsWith(')')) return 'parenthetical';
    return 'text';
}

// The character a cue line names: "@kev (V.O.)" -> "KEV"
function cueName(line) {
    return String(line).trim().slice(1).replace(/\(.*$/, '').trim().toUpperCase();
}

/**
 * The script element on lines[index], reading comments past and telling
 * dialogue (a line in a block under a character's cue) from action.
 * Returns { kind, speaker } where kind is one of scriptLineKind's, with
 * 'dialogue' or 'action' for text; speaker is the cue's name for dialogue,
 * parentheticals and cues.
 */
function scriptElementAt(lines, index) {
    const kind = scriptLineKind(lines[index]);
    if (kind === 'character') return { kind, speaker: cueName(lines[index]) };
    if (kind !== 'text' && kind !== 'parenthetical') return { kind, speaker: null };
    for (let above = index - 1; above >= 0; above--) {
        const aboveKind = scriptLineKind(lines[above]);
        if (aboveKind === 'character') return { kind: kind === 'text' ? 'dialogue' : kind, speaker: cueName(lines[above]) };
        if (aboveKind === 'blank' || !['text', 'parenthetical', 'comment'].includes(aboveKind)) break;
    }
    return { kind: kind === 'text' ? 'action' : kind, speaker: null };
}

// The element the next line follows: the nearest line above `index` that
// isn't blank or a comment, or { kind: 'start' } at the top of the script
function scriptElementBefore(lines, index) {
    for (let above = index - 1; above >= 0; above--) {
        const kind = scriptLineKind(lines[above]);
        if (kind !== 'blank' && kind !== 'comment') return scriptElementAt(lines, above);
    }
    return { kind: 'start', speaker: null };
}

// The commands the Tab list offers for a shot, in the writing style's order
function nextShotCommands(style) {
    if (style === 'youtube') {
        const ids = ['talking-head', 'screen-recording', 'b-roll', 'top-down', 'close-up'];
        return [
            ...ids.map(id => YOUTUBE_SLASH_COMMANDS.find(c => c.id === id)),
            { ...slashCommandById('shot'), id: 'other-shot', label: 'Other shot', insert: () => ({ before: '! ', placeholder: 'PRODUCT SHOT' }) },
        ];
    }
    return [
        setupCommand('wide', 'Wide shot', 'WIDE SHOT', [], 'camera-video'),
        setupCommand('medium', 'Medium shot', 'MEDIUM SHOT', [], 'camera-video'),
        setupCommand('close', 'Close-up', 'CLOSE-UP', [], 'zoom-in'),
        setupCommand('ots', 'Over the shoulder', 'OVER THE SHOULDER', [], 'person'),
        { ...slashCommandById('shot'), id: 'other-shot', label: 'Other shot' },
    ];
}

// A new line of dialogue under a cue or parenthetical: just the line
const NEXT_DIALOGUE = {
    id: 'dialogue-line', label: 'Dialogue', keywords: [], group: 'next', icon: 'chat-quote', block: true,
    insert: () => ({ before: '' }),
};

function nextCommands(element, { style = 'film', characters = [] } = {}) {
    const heading = style === 'youtube' ? YOUTUBE_SLASH_COMMANDS.find(c => c.id === 'section') : slashCommandById('scene');
    const newScene = { ...heading, label: style === 'youtube' ? 'New section' : 'New scene' };
    const action = { ...slashCommandById('action'), insert: () => ({ before: '' }) };
    const newShot = {
        id: 'new-shot', label: 'New shot', keywords: ['!', 'camera'], group: 'next', icon: 'camera-video',
        block: true, blankBefore: true, insert: () => ({ before: '' }),
        then: () => ({ title: 'Shot type', commands: nextShotCommands(style) }),
    };
    const newCharacter = {
        id: 'new-character', label: style === 'youtube' ? 'New presenter' : 'New character', keywords: ['@'], group: 'next',
        icon: 'person-plus', block: true, blankBefore: true, insert: () => ({ before: '@' }),
    };
    // The people who could speak next: someone other than the last speaker first
    const cues = (speaker) => {
        const names = characters.map(name => name.trim().toUpperCase()).filter(Boolean);
        const ordered = [...names.filter(name => name !== speaker), ...names.filter(name => name === speaker)];
        return [...new Set(ordered)].map(name => ({ ...characterSlashCommand(name), label: name }));
    };
    switch (element.kind) {
    case 'start':
    case 'separator':
    case 'transition':
        return { hint: style === 'youtube' ? 'section' : 'scene heading', commands: [heading] };
    case 'scene':
    case 'shot-title':
        return { hint: 'shot', title: 'Shot type', commands: nextShotCommands(style) };
    case 'shot':
        return { hint: characters.length ? 'action or who speaks' : 'action', title: 'Next', commands: [...cues(null), action, newCharacter] };
    case 'character':
    case 'parenthetical':
        return { hint: 'dialogue', commands: [NEXT_DIALOGUE] };
    case 'dialogue':
    case 'action':
        return { hint: 'what comes next', title: 'Next', commands: [...cues(element.speaker), action, newShot, newScene] };
    default:
        return null;
    }
}

/**
 * What Tab does at the caret: { hint, title, commands, blankLine } or null
 * when Tab is left alone (a selection, or the caret inside a line's words).
 * On an empty line it follows the element above; at the end of a line it
 * follows that line.
 */
function tabNextAt(text, selectionStart, selectionEnd, options = {}) {
    if (selectionStart !== selectionEnd) return null;
    const lineStart = text.lastIndexOf('\n', selectionStart - 1) + 1;
    let lineEnd = text.indexOf('\n', selectionStart);
    if (lineEnd === -1) lineEnd = text.length;
    const line = text.slice(lineStart, lineEnd);
    const lines = text.split('\n');
    const index = text.slice(0, lineStart).split('\n').length - 1;
    const blankLine = !line.trim();
    if (!blankLine && text.slice(selectionStart, lineEnd).trim()) return null;
    const element = blankLine ? scriptElementBefore(lines, index) : scriptElementAt(lines, index);
    if (!blankLine && element.kind === 'comment') return null;
    const next = nextCommands(element, options);
    return next && next.commands.length ? { ...next, blankLine } : null;
}

// ---------------------------------------------------------------------------
// On the project page
// ---------------------------------------------------------------------------

function hasTabKey() {
    return !(typeof window.matchMedia === 'function' && window.matchMedia('(hover: none)').matches);
}

function tabNextOptions() {
    const editor = document.getElementById('markdown-editor');
    return {
        style: typeof writingStyle === 'function' ? writingStyle() : 'film',
        characters: typeof scriptCharacterNames === 'function' ? scriptCharacterNames(editor ? editor.value : '') : [],
    };
}

function canWriteScript() {
    return typeof isViewOnlyProject !== 'function' || !isViewOnlyProject(typeof storyboard !== 'undefined' ? storyboard : null);
}

// Tab on an empty line or at the end of one writes what comes next
function onScriptTab(event) {
    if (event.key !== 'Tab' || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
    const editor = event.target;
    const menu = typeof slashMenus !== 'undefined' ? slashMenus['markdown-editor'] : null;
    if (!menu || menu.isOpen() || !canWriteScript()) return;
    const next = tabNextAt(editor.value, editor.selectionStart, editor.selectionEnd, tabNextOptions());
    if (!next) return;
    event.preventDefault();
    hideTabHint();
    if (next.commands.length === 1) menu.insert(next.commands[0]);
    else menu.openList(next.commands, next.title);
}

function tabHintElement(wrapper) {
    let hint = wrapper.querySelector('.script-tab-hint');
    if (!hint) {
        hint = document.createElement('div');
        hint.className = 'script-tab-hint';
        hint.setAttribute('aria-hidden', 'true');
        hint.hidden = true;
        wrapper.append(hint);
    }
    return hint;
}

function hideTabHint() {
    const hint = document.querySelector('.script-tab-hint');
    if (hint) hint.hidden = true;
}

// The faint "Tab  shot" on an empty line, where the next words will go
function updateTabHint() {
    const editor = document.getElementById('markdown-editor');
    const wrapper = editor && editor.closest('.editor-highlight-wrapper');
    if (!wrapper) return;
    const hint = tabHintElement(wrapper);
    const menu = typeof slashMenus !== 'undefined' ? slashMenus['markdown-editor'] : null;
    const next = document.activeElement === editor && canWriteScript() && !(menu && menu.isOpen())
        ? tabNextAt(editor.value, editor.selectionStart, editor.selectionEnd, tabNextOptions())
        : null;
    if (!next || !next.blankLine) {
        hint.hidden = true;
        return;
    }
    const lineStart = editor.value.lastIndexOf('\n', editor.selectionStart - 1) + 1;
    const style = getComputedStyle(editor);
    hint.replaceChildren();
    const key = document.createElement('kbd');
    key.textContent = 'Tab';
    hint.append(key, ` ${next.hint}`);
    hint.style.top = `${measureEditorLineTop(editor, lineStart) - editor.scrollTop}px`;
    hint.style.left = style.paddingLeft;
    hint.style.lineHeight = style.lineHeight;
    hint.hidden = false;
}

let tabHintFrame = null;
function scheduleTabHint() {
    if (tabHintFrame !== null) return;
    tabHintFrame = requestAnimationFrame(() => {
        tabHintFrame = null;
        updateTabHint();
    });
}

function initScriptNext() {
    const editor = document.getElementById('markdown-editor');
    if (!editor || editor.dataset.tabNext || !hasTabKey()) return;
    editor.dataset.tabNext = 'on';
    editor.addEventListener('keydown', onScriptTab);
    for (const type of ['input', 'keyup', 'click', 'focus', 'scroll']) editor.addEventListener(type, scheduleTabHint);
    editor.addEventListener('blur', hideTabHint);
    document.addEventListener('selectionchange', () => {
        if (document.activeElement === editor) scheduleTabHint();
    });
}

if (typeof module !== 'undefined') {
    module.exports = { scriptLineKind, scriptElementAt, scriptElementBefore, nextCommands, tabNextAt };
}
