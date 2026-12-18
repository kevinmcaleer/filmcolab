// The script's right-click menu: what can be done with the words under the
// pointer. A misspelt word offers its closest spellings first. A line the AI coach or a check has a note on offers the note; a comment,
// a tagged word, a beat line and a shot line each offer their own things, and
// Cut, Copy and Paste are always at the bottom. Every item is a shortcut to
// something the page already does elsewhere. script_outline.js fetches this
// file the first time the menu is asked for; Shift with the click, or a
// touch, leaves the browser's own menu alone.
//
// The menu reads the editor through scriptMenuEditor() and
// scriptOffsetAtPoint() only, so another editor needs just those two.

const SCRIPT_MENU_COACH_NAMES = ['Stanley', 'Coach'];
const SCRIPT_MENU_QUOTE_MAX = 24;
const SCRIPT_MENU_BEAT_LINE = /^\s*\/\/\s*beats?\s*:\s*(.+?)\s*$/i;
const SCRIPT_MENU_SHOT_LINE = /^\s*!\s*\S/;

function scriptMenuEscape(value) {
    return String(value == null ? '' : value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// A few words in quotes for a label, cut short with an ellipsis
function scriptMenuQuote(words) {
    const tidy = String(words || '').replace(/\s+/g, ' ').trim();
    return `“${tidy.length > SCRIPT_MENU_QUOTE_MAX ? `${tidy.slice(0, SCRIPT_MENU_QUOTE_MAX - 1).trimEnd()}…` : tidy}”`;
}

function scriptMenuLine(text, offset) {
    const source = String(text || '');
    const from = source.lastIndexOf('\n', Math.max(0, offset) - 1) + 1;
    const end = source.indexOf('\n', offset);
    return { from, to: end === -1 ? source.length : end, index: source.slice(0, from).split('\n').length - 1,
             text: source.slice(from, end === -1 ? source.length : end) };
}

// Whether the note is Stanley's own, so it opens in his panel and not the Checks tab
function scriptMenuIsCoachNote(finding) {
    return Boolean(finding) && finding.kind === 'review' && finding.written_source === 'agent'
        && SCRIPT_MENU_COACH_NAMES.includes(finding.written_by);
}

// The open note whose quoted words cover the place: the shortest when notes overlap
function scriptMenuNoteAt(marks, findings, offset) {
    const here = (marks || []).filter(mark => offset >= mark.from && offset <= mark.to)
        .sort((a, b) => (a.to - a.from) - (b.to - b.from))[0];
    return here ? (findings || []).find(finding => finding.id === here.id) || null : null;
}

/**
 * The menu for one place in the script, as groups of items; a rule is drawn
 * between groups. `at` is { text, offset, from, to } with from/to the
 * selection (equal when there is none); `has` says what is there and what the
 * person may do: { spelling, suggestions, note, commentId, tag, word,
 * taggable, inSection, canEdit, canComment, canPaste }. `spelling` is the
 * misspelt word there ({ word, from, to }) and `suggestions` its closest
 * spellings, or null while they are still being worked out.
 */
function scriptMenuGroups(at, has = {}) {
    const line = scriptMenuLine(at.text, at.offset);
    const selected = at.to > at.from ? at.text.slice(at.from, at.to) : '';
    const groups = [];
    if (has.spelling && has.canEdit) groups.push(scriptMenuSpellingGroup(has.spelling.word, has.suggestions));
    const note = has.note;
    if (note) {
        const coach = scriptMenuIsCoachNote(note);
        const group = [{ id: 'see-note', icon: coach ? 'ai' : 'clipboard-check',
                         label: coach ? 'See the AI coach’s note' : 'See this check' }];
        if (has.canEdit && note.suggestion) group.push({ id: 'use-note', icon: 'check2', label: coach ? 'Use the AI coach’s rewrite' : 'Use the suggestion' });
        if (has.canEdit) group.push({ id: 'dismiss-note', icon: 'x-lg', label: coach ? 'Dismiss this note' : 'Dismiss this check' });
        groups.push(group);
    }

    const talk = [];
    if (has.commentId != null) talk.push({ id: 'see-comment', icon: 'chat', label: 'See the comment' });
    if (has.canComment) {
        const oneLine = selected && !selected.includes('\n') && selected.trim().length <= SCRIPT_MENU_QUOTE_MAX;
        talk.push({ id: 'comment', icon: 'chat-left-dots', pin: selected ? 'selection' : 'line',
                    label: !selected ? 'Comment on this line' : oneLine ? `Comment on ${scriptMenuQuote(selected)}` : 'Comment on the selection' });
    }
    if (talk.length) groups.push(talk);

    const write = [];
    if (has.canEdit) {
        const beat = SCRIPT_MENU_BEAT_LINE.exec(line.text);
        if (has.tag) write.push({ id: 'tag', icon: 'tag', label: `Change the tag on ${scriptMenuQuote(has.tag)}…` });
        else if (has.taggable && has.word) write.push({ id: 'tag', icon: 'tag', label: `Tag ${scriptMenuQuote(has.word)} as…` });
        if (SCRIPT_MENU_SHOT_LINE.test(line.text)) write.push({ id: 'shot-type', icon: 'camera-video', label: 'Change the shot type…', line: line.index });
        if (beat) write.push({ id: 'remove-beat', icon: 'bookmark-x', label: 'Remove this beat', beat: beat[1] });
        else if (has.inSection) write.push({ id: 'add-beat', icon: 'bookmark-plus', label: 'Add a story beat here…' });
    }
    if (write.length) groups.push(write);

    const clip = [];
    if (has.canEdit) clip.push({ id: 'cut', icon: 'scissors', label: 'Cut', disabled: !selected });
    clip.push({ id: 'copy', icon: 'copy', label: 'Copy', disabled: !selected });
    if (has.canEdit && has.canPaste) clip.push({ id: 'paste', icon: 'clipboard', label: 'Paste' });
    groups.push(clip);
    return groups;
}

// A misspelt word's closest spellings, then Add to dictionary and Ignore
function scriptMenuSpellingGroup(word, suggestions) {
    const group = [];
    if (suggestions === null || suggestions === undefined) {
        group.push({ id: 'spell-wait', icon: 'hourglass-split', label: 'Finding spellings…', disabled: true });
    } else if (!suggestions.length) {
        group.push({ id: 'spell-none', icon: 'spellcheck', label: 'No spellings found', disabled: true });
    }
    for (const suggestion of (suggestions || []).slice(0, 5)) {
        group.push({ id: 'spell-fix', icon: '', strong: true, label: suggestion, insert: suggestion });
    }
    group.push({ id: 'spell-add', icon: 'journal-plus', label: `Add ${scriptMenuQuote(word)} to your dictionary` });
    group.push({ id: 'spell-ignore', icon: 'eye-slash', label: `Ignore ${scriptMenuQuote(word)}` });
    return group;
}

// ---- The editor, as the menu sees it ----

function scriptMenuEditor() {
    return document.getElementById('markdown-editor');
}

// The character of the script drawn at a point in the window, or null. The
// words are drawn in the layer under the textarea, so the point is looked up
// there with the textarea out of the way.
function scriptOffsetAtPoint(x, y) {
    const editor = scriptMenuEditor();
    const drawn = document.getElementById('markdown-highlight');
    // The CodeMirror editor (behind its switch) knows its own characters
    if (editor && editor.cmView && typeof scriptCmOffsetAtPoint === 'function') {
        const found = scriptCmOffsetAtPoint(editor, x, y);
        return found >= 0 ? found : null;
    }
    if (!editor || !drawn) return null;
    const before = [editor.style.pointerEvents, drawn.style.pointerEvents];
    editor.style.pointerEvents = 'none';
    drawn.style.pointerEvents = 'auto';
    let node = null;
    let within = 0;
    try {
        if (document.caretPositionFromPoint) {
            const found = document.caretPositionFromPoint(x, y);
            if (found) [node, within] = [found.offsetNode, found.offset];
        } else if (document.caretRangeFromPoint) {
            const found = document.caretRangeFromPoint(x, y);
            if (found) [node, within] = [found.startContainer, found.startOffset];
        }
    } catch (error) {
        node = null;
    }
    [editor.style.pointerEvents, drawn.style.pointerEvents] = before;
    if (!node || !drawn.contains(node)) return null;
    const range = document.createRange();
    range.selectNodeContents(drawn);
    range.setEnd(node, within);
    return Math.min(range.toString().length, editor.value.length);
}

function scriptMenuCanEdit() {
    const editor = scriptMenuEditor();
    if (!editor || editor.readOnly) return false;
    return !(typeof storyboard !== 'undefined' && typeof isViewOnlyProject === 'function' && isViewOnlyProject(storyboard));
}

// What is at a place in the script, for scriptMenuGroups
function scriptMenuHas(at) {
    const editor = scriptMenuEditor();
    const canEdit = scriptMenuCanEdit();
    const line = scriptMenuLine(at.text, at.offset);
    const note = typeof scriptFindingMarks === 'function'
        ? scriptMenuNoteAt(scriptFindingMarks(at.text), checksState.findings, at.offset) : null;
    const commentId = typeof commentMarkAt === 'function' && typeof scriptCommentMarks === 'function'
        ? commentMarkAt(scriptCommentMarks(), at.offset) : null;
    const tagged = canEdit && typeof tagAt === 'function' && typeof scriptTagMarks === 'function'
        ? tagAt(at.text, at.offset, scriptTagMarks(at.text)) : null;
    let word = '';
    if (canEdit && typeof wordAt === 'function' && typeof tagNameFrom === 'function') {
        const range = at.to > at.from ? at : wordAt(at.text, at.offset);
        if (range && range.to - range.from <= 120) word = tagNameFrom(at.text.slice(range.from, range.to));
    }
    const sections = at.text.slice(0, line.to).split('\n').some(each => /^\s*###(?!#)/.test(each));
    const spelling = canEdit && typeof scriptSpellingAt === 'function' ? scriptSpellingAt(at.text, at.offset) : null;
    return {
        spelling,
        suggestions: spelling ? spellingSuggestionsNow(spelling.word) : null,
        note, commentId, canEdit,
        tag: tagged ? tagged.name : '',
        word,
        taggable: typeof taggableLine === 'function' && taggableLine(line.text),
        inSection: sections,
        canComment: Boolean(document.getElementById('new-comment-content')) && typeof openSidebarTab === 'function',
        canPaste: Boolean(navigator.clipboard && navigator.clipboard.readText),
        editor,
    };
}

// ---- What each item does ----

function scriptMenuFlash(message, kind = 'danger') {
    if (typeof showFlashMessage === 'function') showFlashMessage(message, kind);
}

function scriptMenuMarkActive(finding) {
    checksState.active = finding.id;
    if (typeof updateHighlight === 'function') updateHighlight();
    if (typeof renderFindings === 'function') renderFindings();
}

async function scriptMenuSeeCheck(finding) {
    openSidebarTab('checks');
    await loadChecksPane();
    scriptMenuMarkActive(finding);
    const row = document.querySelector(`#checks-pane [data-finding-id="${finding.id}"]`);
    if (row) row.scrollIntoView({ block: 'nearest' });
}

// The AI coach's note opens on its card in its panel. A note from a review whose
// score has since been replaced has no card there, so it opens on the Checks tab.
async function scriptMenuSeeNote(finding) {
    if (scriptMenuIsCoachNote(finding) && typeof setCoachPanelOpen === 'function') {
        await setCoachPanelOpen(true);
        if (typeof showCoachNote === 'function' && showCoachNote(finding.id)) return;
    }
    await scriptMenuSeeCheck(finding);
}

async function scriptMenuUseNote(finding) {
    await loadChecksPane();
    await findingAction(finding, 'suggestion');
    if (typeof renderCoachPanel === 'function') renderCoachPanel();
}

async function scriptMenuDismissNote(finding) {
    await loadChecksPane();
    if (scriptMenuIsCoachNote(finding)) {
        // As the Dismiss on Stanley's card: no reason is asked for
        try {
            await saveFinding(finding, 'dismissed');
        } catch (error) {
            scriptMenuFlash(error.message);
        }
    } else {
        await findingAction(finding, 'dismissed');
    }
    if (typeof renderCoachPanel === 'function') renderCoachPanel();
}

async function scriptMenuSeeComment(id) {
    // On a wide screen this opens the column beside the script, and waits for it
    if (!(typeof commentsOnShow === 'function' && commentsOnShow())) await openSidebarTab('comments');
    if (typeof setActiveComment === 'function') setActiveComment(id);
}

async function scriptMenuComment(item) {
    if (typeof updateCommentPins === 'function') updateCommentPins();
    if (typeof pickCommentPin === 'function') pickCommentPin(item.pin);
    await openSidebarTab('comments');
    document.getElementById('new-comment-content')?.focus();
}

async function scriptMenuTag() {
    try {
        await loadTagMenu();
    } catch (error) {
        scriptMenuFlash("Couldn't open the tags. Check your connection and try again.");
        return;
    }
    scriptMenuEditor().focus({ preventScroll: true });
    openTagMenu();
}

function scriptMenuShotType(item) {
    if (typeof openShotTypeMenu !== 'function' || typeof shotLineElement !== 'function') return;
    openShotTypeMenu({ line: item.line }, shotLineElement(item.line));
    if (typeof focusShotTypeMenu === 'function') focusShotTypeMenu();
}

async function scriptMenuRemoveBeat(item, at) {
    try {
        await loadStoryBeats();
    } catch (error) {
        scriptMenuFlash("Couldn't load the story cards. Check your connection and try again.");
        return;
    }
    const line = scriptMenuLine(at.text, at.offset).index;
    const saved = await rewriteScriptText((text) => {
        const lines = text.split('\n');
        if (!readBeatLine(lines[line])) return null;
        lines.splice(line, 1);
        return lines.join('\n');
    });
    if (saved) scriptMenuFlash(`Removed the ${readBeatLine(`// Beat: ${item.beat}`)} beat. Undo puts it back.`, 'success');
    if (typeof renderStoryPanel === 'function' && typeof storyPanelOpen === 'function' && storyPanelOpen()) renderStoryPanel();
}

// The Story cards open with the caret on the line, and a card's "Add this beat" writes there
async function scriptMenuAddBeat() {
    if (typeof setStoryPanelOpen !== 'function') return;
    await setStoryPanelOpen(true);
    if (typeof noteStoryCaret === 'function') noteStoryCaret();
    const first = document.querySelector('#story-panel [data-story-tab="cards"]');
    if (first && first.getAttribute('aria-pressed') !== 'true') first.click();
}

async function scriptMenuCopy(at, cut) {
    const editor = scriptMenuEditor();
    const words = at.text.slice(at.from, at.to);
    editor.focus({ preventScroll: true });
    editor.setSelectionRange(at.from, at.to);
    try {
        await navigator.clipboard.writeText(words);
    } catch (error) {
        // An older browser: its own command does the copy, and the cut
        document.execCommand(cut ? 'cut' : 'copy');
        return;
    }
    if (cut && !insertEditorText(editor, at.from, at.to, '')) editor.dispatchEvent(new Event('input', { bubbles: true }));
}

async function scriptMenuPaste(at) {
    const editor = scriptMenuEditor();
    let pasted = '';
    try {
        pasted = await navigator.clipboard.readText();
    } catch (error) {
        scriptMenuFlash("Your browser didn't let the menu read the clipboard. Paste with the keyboard instead.", 'warning');
        return;
    }
    if (!pasted) return;
    // As a pasted script from the keyboard: its own scene headings get their shot lines
    const fixed = typeof insertMissingShotMarkers === 'function'
        ? insertMissingShotMarkers(pasted, { looseText: false }).markdown : pasted;
    editor.focus({ preventScroll: true });
    if (!insertEditorText(editor, at.from, at.to, fixed)) editor.dispatchEvent(new Event('input', { bubbles: true }));
}

function scriptMenuRun(item, at, has) {
    switch (item.id) {
    case 'spell-fix': return useSpelling(has.spelling, matchCase(has.spelling.word, item.insert));
    case 'spell-add': return addToDictionary(has.spelling.word);
    case 'spell-ignore': return ignoreSpelling(has.spelling.word);
    case 'see-note': return scriptMenuSeeNote(has.note);
    case 'use-note': return scriptMenuUseNote(has.note);
    case 'dismiss-note': return scriptMenuDismissNote(has.note);
    case 'see-comment': return scriptMenuSeeComment(has.commentId);
    case 'comment': return scriptMenuComment(item);
    case 'tag': return scriptMenuTag();
    case 'shot-type': return scriptMenuShotType(item);
    case 'remove-beat': return scriptMenuRemoveBeat(item, at);
    case 'add-beat': return scriptMenuAddBeat();
    case 'cut': return scriptMenuCopy(at, true);
    case 'copy': return scriptMenuCopy(at, false);
    case 'paste': return scriptMenuPaste(at);
    default: return null;
    }
}

// ---- The menu itself ----

let scriptMenuOpenNow = null; // { at, has, items, since } while it is open

function scriptMenuElement() {
    let menu = document.getElementById('script-menu');
    if (!menu) {
        menu = document.createElement('div');
        menu.id = 'script-menu';
        menu.className = 'dropdown-menu script-menu';
        menu.setAttribute('role', 'menu');
        menu.setAttribute('aria-label', 'Script');
        menu.hidden = true;
        menu.addEventListener('click', onScriptMenuClick);
        // On the window, ahead of Bootstrap: it takes the arrow keys and Escape
        // in anything with its dropdown-menu class before they reach the menu
        window.addEventListener('keydown', (event) => {
            if (scriptMenuOpenNow && menu.contains(event.target)) onScriptMenuKeydown(event);
        }, true);
        menu.addEventListener('contextmenu', event => event.preventDefault());
        document.body.append(menu);
        document.addEventListener('pointerdown', (event) => {
            if (scriptMenuOpenNow && !menu.contains(event.target)) closeScriptMenu({ refocus: false });
        }, true);
        window.addEventListener('resize', () => closeScriptMenu({ refocus: false }));
        window.addEventListener('blur', () => closeScriptMenu({ refocus: false }));
        // Placing the caret can settle the script's scroll just after the menu opens: that is not the person scrolling away
        document.addEventListener('scroll', (event) => {
            if (scriptMenuOpenNow && !menu.contains(event.target) && Date.now() - scriptMenuOpenNow.since > 250) closeScriptMenu({ refocus: false });
        }, true);
    }
    return menu;
}

function scriptMenuHtml(groups) {
    let index = 0;
    return groups.map(group => group.map((item) => {
        const icon = !item.icon ? 'script-menu-no-icon' : item.icon === 'ai' ? 'fc-icon-ai' : `bi bi-${item.icon}`;
        const html = `<button type="button" class="dropdown-item script-menu-item${item.strong ? ' script-menu-strong' : ''}" role="menuitem" data-item="${index}"${item.disabled ? ' disabled' : ''}>
            <i class="${icon}" aria-hidden="true"></i>
            <span>${scriptMenuEscape(item.label)}</span></button>`;
        index += 1;
        return html;
    }).join('')).join('<hr class="dropdown-divider">');
}

function placeScriptMenu(menu, x, y) {
    menu.style.position = 'fixed';
    menu.style.left = '0px';
    menu.style.top = '0px';
    const box = menu.getBoundingClientRect();
    const left = x + box.width + 8 > window.innerWidth ? Math.max(8, x - box.width) : x;
    const top = y + box.height + 8 > window.innerHeight ? Math.max(8, window.innerHeight - box.height - 8) : y;
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
}

function closeScriptMenu({ refocus = true } = {}) {
    const menu = document.getElementById('script-menu');
    if (!menu || !scriptMenuOpenNow) return;
    menu.hidden = true;
    menu.classList.remove('show');
    scriptMenuOpenNow = null;
    if (refocus) scriptMenuEditor()?.focus({ preventScroll: true });
}

function onScriptMenuClick(event) {
    const button = event.target.closest('.script-menu-item');
    const open = scriptMenuOpenNow;
    if (!button || button.disabled || !open) return;
    const item = open.items[Number(button.dataset.item)];
    closeScriptMenu();
    if (item) Promise.resolve(scriptMenuRun(item, open.at, open.has)).catch(error => console.error(error));
}

function onScriptMenuKeydown(event) {
    const items = [...document.querySelectorAll('#script-menu .script-menu-item:not([disabled])')];
    const at = items.indexOf(document.activeElement);
    const move = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 }[event.key];
    if (event.key === 'Escape' || event.key === 'Tab') {
        event.preventDefault();
        event.stopPropagation();
        closeScriptMenu();
    } else if (move !== undefined && items.length) {
        event.preventDefault();
        event.stopPropagation();
        items[(move + items.length) % items.length].focus();
    }
}

/**
 * Opens the menu for a `contextmenu` event on the script. From the keyboard
 * (the Menu key, Shift+F10) it opens at the caret. Returns false when it
 * leaves the event to the browser.
 */
function openScriptMenu(event) {
    const editor = scriptMenuEditor();
    if (!editor || event.shiftKey || event.pointerType === 'touch' || event.pointerType === 'pen') return false;
    const byKey = event.pointerType === '' || (event.clientX === 0 && event.clientY === 0);
    const text = editor.value;
    let { selectionStart: from, selectionEnd: to } = editor;
    let offset = from;
    let [x, y] = [event.clientX, event.clientY];
    if (byKey) {
        const box = editor.getBoundingClientRect();
        const caret = textareaCaretCoordinates(editor, to);
        [x, y] = [box.left + caret.left, box.top + caret.top + caret.height];
    } else {
        const found = scriptOffsetAtPoint(x, y);
        if (found !== null) offset = found;
        // A click outside the selection is about the words clicked, as in any editor
        if (offset < from || offset > to || from === to) {
            [from, to] = [offset, offset];
            editor.setSelectionRange(offset, offset);
        }
    }
    event.preventDefault();
    if (typeof closeTagMenu === 'function') closeTagMenu({ refocus: false });
    if (typeof closeShotTypeMenu === 'function') closeShotTypeMenu();
    const at = { text, offset, from, to };
    const has = scriptMenuHas(at);
    fillScriptMenu(at, has, x, y);
    // The word's spellings, when they weren't ready: the menu fills in as they come
    if (has.spelling && has.suggestions === null) {
        spellingSuggestionsFor(has.spelling.word).then((list) => {
            if (!scriptMenuOpenNow || scriptMenuOpenNow.at !== at) return;
            fillScriptMenu(at, { ...has, suggestions: list }, x, y);
        });
    }
    return true;
}

function fillScriptMenu(at, has, x, y) {
    const groups = scriptMenuGroups(at, has);
    const menu = scriptMenuElement();
    menu.innerHTML = scriptMenuHtml(groups);
    scriptMenuOpenNow = { at, has, items: groups.flat(), since: scriptMenuOpenNow && scriptMenuOpenNow.at === at ? scriptMenuOpenNow.since : Date.now() };
    menu.hidden = false;
    menu.classList.add('show');
    placeScriptMenu(menu, x, y);
    menu.querySelector('.script-menu-item:not([disabled])')?.focus({ preventScroll: true });
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { scriptMenuGroups, scriptMenuSpellingGroup, scriptMenuNoteAt, scriptMenuIsCoachNote, scriptMenuQuote, scriptMenuLine };
}
