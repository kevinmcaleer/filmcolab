// The outline beside the script (issue 393, epic 381): the sections and their
// shots as a tree, for finding your way around a long script. It is closed
// until asked for, sits in the left margin the centred script leaves free, and
// is not offered on a narrow window, where the filmstrip does the job.
//
// Reads the page's own `scenes`, so it redraws with every editor sync
// (renderFilmstrip calls renderScriptOutline) without a save.
//
// It can also be written in, to sketch a video: rows are renamed in place and
// new sections and shots typed one after another. Every change goes into the
// script through editScript, so the script stays the one source.

const OUTLINE_PREFS_KEY = 'filmcolab.outline';
// Narrower than this there is no margin to put it in (the stylesheet hides it too)
const OUTLINE_MEDIA = '(min-width: 1100px)';

// Sections folded in the outline, by id. Kept for the visit, not stored.
const outlineFolded = new Set();
let outlineSortable = null;

function outlineElements() {
    return {
        outline: document.getElementById('script-outline'),
        tree: document.getElementById('script-outline-tree'),
        toggle: document.getElementById('outline-toggle'),
    };
}

function scriptOutlineOpen() {
    const { outline } = outlineElements();
    return !!outline && !outline.hidden;
}

function scriptOutlineOffered() {
    return typeof window.matchMedia !== 'function' || window.matchMedia(OUTLINE_MEDIA).matches;
}

function readOutlinePref() {
    try {
        return localStorage.getItem(OUTLINE_PREFS_KEY) === 'open';
    } catch (error) {
        return false;
    }
}

function setScriptOutlineOpen(open, { remember = true } = {}) {
    const { outline, toggle } = outlineElements();
    if (!outline) return;
    outline.hidden = !open;
    outline.closest('.editor-content')?.classList.toggle('outline-open', open);
    toggle?.setAttribute('aria-pressed', String(open));
    if (remember) {
        try {
            localStorage.setItem(OUTLINE_PREFS_KEY, open ? 'open' : 'closed');
        } catch (error) {
            // Private browsing: the outline still opens, it is just not remembered
        }
    }
    if (open) renderScriptOutline();
}

function toggleScriptOutline() {
    setScriptOutlineOpen(!scriptOutlineOpen());
}

// ---- Drawing ----

function outlineShotHTML(shot, number, group) {
    if (outlineIsEditing({ kind: 'rename', group, shot: number - 1 })) return outlineFieldHTML(2, 'Shot name');
    const title = shotDisplayTitle(shot) || `Shot ${number}`;
    return `<li role="none"><button type="button" class="outline-row outline-shot" role="treeitem" aria-level="2" tabindex="-1" data-card-id="${shot.id}" data-group="${group}" data-shot="${number - 1}">`
        + `<span class="outline-name">${escapeHtml(title)}</span> <span class="outline-time">${formatDuration(shot.duration || DEFAULT_SHOT_SECONDS)}</span></button></li>`;
}

// A heading typed in capitals reads as a shout in a list: show it in sentence
// case here. The script and the stored title are left alone.
function outlineSectionName(scene) {
    const title = scene.title || 'Untitled';
    const shouted = title === title.toUpperCase() && /[A-Z]/.test(title);
    return shouted ? title.charAt(0) + title.slice(1).toLowerCase() : title;
}

// ---- Story beats (story_beats.js) ----
// A `// Beat: Hook` line under a section's heading is shown on its row. The
// rules live in story_beats.js, fetched with the Story panel; this is only
// enough of them to draw the outline without it.

// The beats of each section, by the order of the `###` headings
function outlineBeats(text) {
    const sections = [];
    String(text || '').split('\n').forEach((line) => {
        if (/^\s*###(?!#)/.test(line)) {
            sections.push([]);
            return;
        }
        const beat = /^\s*\/\/\s*beats?\s*:\s*(.+?)\s*$/i.exec(line);
        if (beat && sections.length) sections[sections.length - 1].push(beat[1]);
    });
    return sections;
}

// Text above the first heading is a section of its own in `scenes`, so the
// headings line up with the end of the list
function outlineBeatChips(index, count, beats) {
    const heading = index - (count - beats.length);
    const names = beats[heading] || [];
    const wanted = typeof window !== 'undefined' ? window.storySuggestion : null;
    const chips = names.map(name => `<span class="outline-beat">${escapeHtml(name)}</span>`);
    if (wanted && wanted.section === heading && storyPanelOpen()) {
        chips.push(`<span class="outline-beat outline-beat-missing">${escapeHtml(wanted.name)}?</span>`);
    }
    return chips.length ? `<span class="outline-beats">${chips.join('')}</span>` : '';
}

function outlineSectionHTML(scene, index, list = [], beats = []) {
    const shots = scene.shots || [];
    const adding = outlineEditing && outlineEditing.kind !== 'rename' && outlineEditing.group === index ? outlineEditing : null;
    // A section being typed in shows its shots, or there is nowhere to put the new row
    const folded = outlineFolded.has(scene.id) && !adding && !(outlineEditing?.group === index && outlineEditing.shot >= 0);
    const expanded = shots.length ? ` aria-expanded="${!folded}"` : '';
    const chevron = shots.length ? `<i class="bi bi-chevron-${folded ? 'right' : 'down'}"></i>` : '';
    const add = outlineEditable() ? '<span class="outline-add" aria-hidden="true" title="Add a shot"><i class="bi bi-plus"></i></span>' : '';
    const head = outlineIsEditing({ kind: 'rename', group: index, shot: -1 })
        ? outlineFieldHTML(1, writingStyle() === 'youtube' ? 'Section name' : 'Scene heading', true)
        : `<button type="button" class="outline-row outline-section-row" role="treeitem" aria-level="1"${expanded} tabindex="-1" data-scene-id="${scene.id}" data-group="${index}">`
            + `<span class="outline-chevron" aria-hidden="true">${chevron}</span><span class="outline-square" aria-hidden="true"></span>`
            + `<span class="outline-name">${escapeHtml(outlineSectionName(scene))}</span> ${outlineBeatChips(index, list.length, beats)}<span class="outline-time">${formatTimecode(getSceneDuration(scene))}</span>${add}</button>`;
    const rows = folded ? [] : shots.map((shot, i) => outlineShotHTML(shot, i + 1, index));
    // A new row goes in before the shot at its place
    if (adding) rows.splice(adding.shot, 0, outlineFieldHTML(adding.kind === 'section' ? 1 : 2, outlineFieldLabel(adding.kind)));
    return `<li class="outline-section ${sceneColourClass(index)}" role="none" data-scene-id="${scene.id}">`
        + head
        + (folded ? '' : `<ul role="group" class="outline-shots" data-group="${index}">${rows.join('')}</ul>`)
        + '</li>';
}

// The name field of a row being renamed or added. `own` is a section heading's
// field, which sits on the section's own <li> rather than in one of its own.
function outlineFieldHTML(level, label, own = false) {
    const kind = outlineEditing.kind === 'section' || (outlineEditing.kind === 'rename' && outlineEditing.shot === -1) ? 'section' : 'shot';
    const field = `<div class="outline-row outline-editing outline-editing-${kind}" role="treeitem" aria-level="${level}">`
        + `<input type="text" class="outline-field" aria-label="${label}" placeholder="${label}" maxlength="${SCRIPT_TITLE_LIMIT}"></div>`;
    return own ? field : `<li role="none">${field}</li>`;
}

function outlineFieldLabel(kind) {
    if (kind === 'shot') return 'Shot name';
    return writingStyle() === 'youtube' ? 'Section name' : 'Scene heading';
}

function outlineRows() {
    const { tree } = outlineElements();
    return tree ? [...tree.querySelectorAll('.outline-row')] : [];
}

function outlineRowKey(row) {
    return row ? (row.dataset.cardId ? `card:${row.dataset.cardId}` : `scene:${row.dataset.sceneId}`) : null;
}

// ---- The Story tab: the same script through the chosen story shape ----
// story_beats.js draws it (renderOutlineStory), fetched when first asked for.

const OUTLINE_TAB_KEY = 'filmcolab.outline.tab';
let outlineTab = 'sections';

function setOutlineTab(tab, { remember = true } = {}) {
    const { outline } = outlineElements();
    const story = document.getElementById('outline-story');
    if (!outline || !story) return;
    outlineTab = tab === 'story' ? 'story' : 'sections';
    outline.dataset.tab = outlineTab;
    outline.querySelectorAll('[data-outline-tab]').forEach((button) => {
        button.setAttribute('aria-pressed', String(button.dataset.outlineTab === outlineTab));
    });
    story.hidden = outlineTab !== 'story';
    if (remember) {
        try {
            localStorage.setItem(OUTLINE_TAB_KEY, outlineTab);
        } catch (error) {
            // Not remembered, and that is all
        }
    }
    renderScriptOutline();
}

function drawOutlineStory() {
    loadStoryBeats().then(() => renderOutlineStory()).catch((error) => {
        console.error(error);
        setOutlineTab('sections', { remember: false });
        if (typeof showToast === 'function') showToast("Couldn't load the story view. Check your connection and try again.", 'error');
    });
}

function renderScriptOutline() {
    const { outline, tree } = outlineElements();
    if (!outline || !tree || outline.hidden) return;
    if (outlineTab === 'story') {
        const total = document.getElementById('script-outline-total');
        const all = typeof scenes !== 'undefined' ? scenes : [];
        if (total) total.textContent = all.length ? formatTimecode(getTotalDuration(all)) : '';
        drawOutlineStory();
        return;
    }
    const focused = outlineRowKey(document.activeElement?.closest?.('#script-outline .outline-row'));
    const scroll = outline.scrollTop;
    const list = typeof scenes !== 'undefined' ? scenes : [];
    outlineDrawing = true;
    const beats = outlineBeats(document.getElementById('markdown-editor')?.value);
    tree.innerHTML = list.map((scene, index) => outlineSectionHTML(scene, index, list, beats)).join('')
        // A first section, in a script with none yet
        + (outlineEditing && outlineEditing.kind === 'section' && outlineEditing.group >= list.length ? outlineFieldHTML(1, outlineFieldLabel('section')) : '');
    outlineDrawing = false;
    updateOutlineAdding();
    const total = document.getElementById('script-outline-total');
    if (total) total.textContent = list.length ? formatTimecode(getTotalDuration(list)) : '';
    const empty = document.getElementById('script-outline-empty');
    if (empty) empty.hidden = list.length > 0 || !!outlineEditing;
    outline.scrollTop = scroll;
    updateScriptOutlineCurrent();
    const rows = outlineRows();
    const again = focused && rows.find(row => outlineRowKey(row) === focused);
    if (outlineEditing) startOutlineField();
    else if (again) again.focus();
    initOutlineSortable();
    // Where other people are (issue #587)
    if (typeof markOutlinePeople === 'function') markOutlinePeople();
}

// The row for where the playhead is: the shot, or its section when that is folded
function updateScriptOutlineCurrent() {
    if (!scriptOutlineOpen()) return;
    if (outlineTab === 'story') {
        if (typeof markOutlineStoryCurrent === 'function') markOutlineStoryCurrent();
        return;
    }
    const rows = outlineRows();
    const cue = typeof playheadCue !== 'undefined' ? playheadCue : null;
    const id = cue ? cue.card_id : null;
    let current = id === null ? null : rows.find(row => Number(row.dataset.cardId) === id)
        || rows.find(row => !row.dataset.cardId && Number(row.dataset.sceneId) === id);
    if (!current && id !== null) {
        const scene = (typeof scenes !== 'undefined' ? scenes : []).find(s => (s.shots || []).some(shot => shot.id === id));
        if (scene) current = rows.find(row => !row.dataset.cardId && Number(row.dataset.sceneId) === scene.id);
    }
    rows.forEach(row => {
        row.classList.toggle('is-current', row === current);
        if (row === current) row.setAttribute('aria-current', 'true');
        else row.removeAttribute('aria-current');
    });
    // One row is in the Tab order: the focused one, else the current one, else the first
    const focused = rows.find(row => row === document.activeElement);
    const stop = focused || current || rows[0];
    rows.forEach(row => { row.tabIndex = row === stop ? 0 : -1; });
}

// ---- Using it ----

function setOutlineFolded(sceneId, folded) {
    if (folded) outlineFolded.add(sceneId);
    else outlineFolded.delete(sceneId);
    renderScriptOutline();
    const row = outlineRows().find(r => !r.dataset.cardId && Number(r.dataset.sceneId) === sceneId);
    if (row) focusOutlineRow(row);
}

function focusOutlineRow(row) {
    if (!row) return;
    outlineRows().forEach(r => { r.tabIndex = r === row ? 0 : -1; });
    row.focus();
}

function onOutlineClick(event) {
    const row = event.target.closest('.outline-row');
    if (!row || row.classList.contains('outline-editing')) return;
    if (event.target.closest('.outline-add')) {
        const group = Number(row.dataset.group);
        outlineFolded.delete(scenes[group]?.id);
        startOutlineAdding('shot', group, (scenes[group]?.shots || []).length);
        return;
    }
    const sceneId = Number(row.dataset.sceneId);
    if (row.dataset.cardId) {
        showFilmstripShot(Number(row.dataset.cardId));
    } else if (event.target.closest('.outline-chevron') && row.hasAttribute('aria-expanded')) {
        setOutlineFolded(sceneId, row.getAttribute('aria-expanded') === 'true');
    } else {
        showFilmstripScene(sceneId);
    }
}

function onOutlineKeydown(event) {
    const row = event.target.closest('.outline-row');
    if (!row || row.classList.contains('outline-editing')) return;
    if (event.key === 'F2') {
        event.preventDefault();
        startOutlineRename(row);
        return;
    }
    const rows = outlineRows();
    const index = rows.indexOf(row);
    const isSection = !row.dataset.cardId;
    const expanded = row.getAttribute('aria-expanded');
    let next = null;
    switch (event.key) {
    case 'ArrowDown': next = rows[index + 1]; break;
    case 'ArrowUp': next = rows[index - 1]; break;
    case 'Home': next = rows[0]; break;
    case 'End': next = rows[rows.length - 1]; break;
    case 'ArrowRight':
        if (isSection && expanded === 'false') { event.preventDefault(); setOutlineFolded(Number(row.dataset.sceneId), false); return; }
        if (isSection && expanded === 'true') next = rows[index + 1];
        break;
    case 'ArrowLeft':
        if (isSection && expanded === 'true') { event.preventDefault(); setOutlineFolded(Number(row.dataset.sceneId), true); return; }
        if (!isSection) next = row.closest('.outline-section').querySelector('.outline-section-row');
        break;
    default: return;
    }
    event.preventDefault();
    if (next) focusOutlineRow(next);
}

// Drag a row to move it: a section with its shots, or a shot to any place in
// any section. The move is made in the script's text (moveScriptScene and
// moveScriptShot say what goes with a card), as one edit that Undo takes back.
let outlineShotSortables = [];

function initOutlineSortable() {
    const { tree } = outlineElements();
    if (outlineSortable) {
        outlineSortable.destroy();
        outlineSortable = null;
    }
    outlineShotSortables.forEach(sortable => sortable.destroy());
    outlineShotSortables = [];
    if (!tree || typeof Sortable === 'undefined' || !outlineEditable() || outlineEditing) return;
    if (tree.children.length > 1) {
        outlineSortable = new Sortable(tree, {
            animation: 150,
            draggable: '.outline-section',
            handle: '.outline-section-row',
            filter: '.outline-add',
            preventOnFilter: false,
            ghostClass: 'sortable-ghost',
            onEnd: (evt) => {
                if (evt.oldDraggableIndex === evt.newDraggableIndex) return;
                moveOutlineSection(evt.oldDraggableIndex, evt.newDraggableIndex);
            },
        });
    }
    tree.querySelectorAll('.outline-shots').forEach(list => {
        outlineShotSortables.push(new Sortable(list, {
            group: 'outline-shots',
            animation: 150,
            draggable: 'li',
            ghostClass: 'sortable-ghost',
            onEnd: (evt) => {
                const from = Number(evt.from.dataset.group);
                const to = Number(evt.to.dataset.group);
                if (from === to && evt.oldIndex === evt.newIndex) return;
                moveOutlineShot(from, evt.oldIndex, to, evt.newIndex);
            },
        }));
    });
}

// ---- The Story panel: helper cards for the story's beats ----
// Its code is fetched the first time it is opened, so the project page does
// not pay for it on every visit.

const STORY_PREFS_KEY = 'filmcolab.story';
let storyBeatsLoading = null;

// The script's box, which holds the panels beside the script on a wide window
function scriptEditorContent() {
    return typeof document !== 'undefined' ? document.querySelector('.editor-pane > .editor-content') : null;
}

// ---- On a phone the Story and coach panels slide up from the bottom ----
// Beside the script there is no room on a phone: the panel squashed the script
// to a few letters a line. So below this width a panel takes the storyboard
// sheet's place, under the script and its status line, and is sized, dragged
// and folded the way the storyboard sheet is (storyboard_sheet.js). The script
// above it keeps its full width.
const STORY_SHEET_MEDIA = '(max-width: 767.98px)';
const STORY_SHEET_PANELS = ['story-panel', 'coach-panel'];

function storyPanelsAsSheet() {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        && window.matchMedia(STORY_SHEET_MEDIA).matches;
}

// Put the panels where they belong for the window's width: in the sheet's
// place on a phone, beside the script otherwise. Moving keeps their listeners.
function placeStoryPanels() {
    const column = document.querySelector('.split-pane-container');
    const content = scriptEditorContent();
    if (!column || !content) return;
    const asSheet = storyPanelsAsSheet();
    const before = content.querySelector('.editor-highlight-wrapper');
    STORY_SHEET_PANELS.forEach((id) => {
        const panel = document.getElementById(id);
        if (!panel) return;
        if (asSheet && panel.parentElement !== column) column.append(panel);
        else if (!asSheet && panel.parentElement !== content) content.insertBefore(panel, before);
    });
}

// A panel opened as a sheet should not open folded behind its own head
function raiseStorySheet() {
    if (storyPanelsAsSheet() && typeof raiseSheetIfFolded === 'function') raiseSheetIfFolded();
}

// The panel's head is its sheet's bar: drag it to resize, tap it to step
// between the stops, as on the storyboard sheet. Its buttons stay buttons.
function initStorySheetHeads() {
    STORY_SHEET_PANELS.forEach((id) => {
        const head = document.getElementById(id)?.querySelector('.story-panel-head');
        if (!head || head.dataset.sheetReady) return;
        head.dataset.sheetReady = 'true';
        head.addEventListener('pointerdown', (event) => {
            if (!storyPanelsAsSheet() || event.target.closest('button')) return;
            if (typeof onSheetPointerDown === 'function') onSheetPointerDown(event);
        });
        if (typeof onSheetClickCapture === 'function') head.addEventListener('click', onSheetClickCapture, true);
        head.addEventListener('click', (event) => {
            if (!storyPanelsAsSheet() || event.target.closest('button')) return;
            if (typeof stepSheet === 'function') stepSheet();
        });
    });
    placeStoryPanels();
    window.matchMedia?.(STORY_SHEET_MEDIA).addEventListener?.('change', placeStoryPanels);
}

function storyPanelOpen() {
    const panel = typeof document !== 'undefined' ? document.getElementById('story-panel') : null;
    return !!panel && !panel.hidden;
}

// Fetches a panel's stylesheets and script from beside this file, once
function fetchPanelFiles(files) {
    const own = document.querySelector('script[src*="/js/script_outline.js"]');
    const from = own ? own.src : '/static/js/script_outline.js';
    return Promise.all(files.map((file) => new Promise((resolve, reject) => {
        const css = file.endsWith('.css');
        const el = document.createElement(css ? 'link' : 'script');
        if (css) el.rel = 'stylesheet';
        el[css ? 'href' : 'src'] = from.replace('/js/script_outline.js', css ? `/css/${file}` : `/js/${file}`);
        el.onload = resolve;
        el.onerror = () => reject(new Error(`${file} did not load`));
        document.head.append(el);
    })));
}

function loadStoryBeats() {
    if (typeof initStoryPanel === 'function') return Promise.resolve();
    if (!storyBeatsLoading) {
        storyBeatsLoading = fetchPanelFiles(['story_beats.css', 'story_beats.js']).catch((error) => {
            storyBeatsLoading = null; // let the next ask try again
            throw error;
        });
    }
    return storyBeatsLoading;
}

function setStoryPanelOpen(open, { remember = true } = {}) {
    const panel = document.getElementById('story-panel');
    const toggle = document.getElementById('story-toggle');
    if (!panel) return Promise.resolve();
    // One panel at a time on this side of the script
    if (open && coachPanelOpen()) setCoachPanelOpen(false);
    if (open && commentsPanelOpen()) setCommentsPanelOpen(false);
    panel.hidden = !open;
    if (open) raiseStorySheet();
    scriptEditorContent()?.classList.toggle('story-open', open);
    toggle?.setAttribute('aria-pressed', String(open));
    if (remember) {
        try {
            localStorage.setItem(STORY_PREFS_KEY, open ? 'open' : 'closed');
        } catch (error) {
            // Private browsing: the panel still opens, it is just not remembered
        }
    }
    if (!open) {
        window.storySuggestion = null;
        renderScriptOutline();
        return Promise.resolve();
    }
    return loadStoryBeats().then(() => {
        initStoryPanel();
        renderStoryPanel();
    }).catch((error) => {
        console.error(error);
        panel.hidden = true;
        scriptEditorContent()?.classList.remove('story-open');
        toggle?.setAttribute('aria-pressed', 'false');
        if (typeof showToast === 'function') showToast("Couldn't load the story cards. Check your connection and try again.", 'error');
    });
}

function initStoryToggle() {
    const toggle = document.getElementById('story-toggle');
    if (!toggle || toggle.dataset.ready) return;
    toggle.dataset.ready = 'true';
    toggle.addEventListener('click', () => setStoryPanelOpen(!storyPanelOpen()));
    document.getElementById('story-close')?.addEventListener('click', () => {
        setStoryPanelOpen(false);
        toggle.focus();
    });
    let wanted = false;
    try {
        wanted = localStorage.getItem(STORY_PREFS_KEY) === 'open';
    } catch (error) {
        wanted = false;
    }
    if (wanted) setStoryPanelOpen(true, { remember: false });
}

// ---- The coach panel (epic #636): a review of the script by the person's own AI ----
// Like the story cards, its code is fetched the first time it is opened. It is
// never opened for the person: a review costs money, so it waits for a click.

let coachLoading = null;

function coachPanelOpen() {
    const panel = typeof document !== 'undefined' ? document.getElementById('coach-panel') : null;
    return !!panel && !panel.hidden;
}

function loadCoach() {
    if (typeof initCoachPanel === 'function') return Promise.resolve();
    if (!coachLoading) {
        // The panel's shell is the story cards' shell, so their stylesheet comes too
        const files = ['coach.css', 'coach.js'];
        if (!document.querySelector('link[href*="/css/story_beats.css"]')) files.unshift('story_beats.css');
        coachLoading = fetchPanelFiles(files).catch((error) => {
            coachLoading = null;
            throw error;
        });
    }
    return coachLoading;
}

function setCoachPanelOpen(open) {
    const panel = document.getElementById('coach-panel');
    const toggle = document.getElementById('coach-toggle');
    if (!panel) return Promise.resolve();
    if (open && storyPanelOpen()) setStoryPanelOpen(false);
    if (open && commentsPanelOpen()) setCommentsPanelOpen(false);
    panel.hidden = !open;
    if (open) raiseStorySheet();
    scriptEditorContent()?.classList.toggle('story-open', open);
    toggle?.setAttribute('aria-pressed', String(open));
    if (!open) return Promise.resolve();
    return loadCoach().then(() => initCoachPanel()).catch((error) => {
        console.error(error);
        panel.hidden = true;
        scriptEditorContent()?.classList.remove('story-open');
        toggle?.setAttribute('aria-pressed', 'false');
        if (typeof showToast === 'function') showToast("Couldn't load the AI coach. Check your connection and try again.", 'error');
    });
}

function initCoachToggle() {
    const toggle = document.getElementById('coach-toggle');
    if (!toggle || toggle.dataset.ready) return;
    toggle.dataset.ready = 'true';
    toggle.addEventListener('click', () => setCoachPanelOpen(!coachPanelOpen()));
    document.getElementById('coach-close')?.addEventListener('click', () => {
        setCoachPanelOpen(false);
        toggle.focus();
    });
}

// ---- Comments beside the script (comments_column.js) ----
// On a wide screen the comments sit in a column on this side of the script,
// each thread level with its line, in place of the Comments tab in the sheet.
// While the column is closed, lines with comments carry a small count. The
// code is fetched when the column first opens or the first count is drawn.

const COMMENTS_COLUMN_MEDIA = '(min-width: 1100px)';
const COMMENTS_COLUMN_KEY = 'filmcolab.comments.column';
let commentsColumnLoading = null;

// Is there room for the column, and a script on show to put it beside?
function commentsUseColumn() {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    if (!window.matchMedia(COMMENTS_COLUMN_MEDIA).matches) return false;
    const panel = document.getElementById('comments-panel');
    const content = scriptEditorContent();
    return !!panel && !!content && content.offsetHeight > 0;
}

function commentsPanelOpen() {
    const panel = typeof document !== 'undefined' ? document.getElementById('comments-panel') : null;
    return !!panel && !panel.hidden;
}

function loadCommentsColumn() {
    if (typeof mountCommentsColumn === 'function') return Promise.resolve();
    if (!commentsColumnLoading) {
        const files = ['comments_column.css', 'comments_column.js'];
        if (!document.querySelector('link[href*="/css/story_beats.css"]')) files.unshift('story_beats.css');
        commentsColumnLoading = fetchPanelFiles(files).catch((error) => {
            commentsColumnLoading = null;
            throw error;
        });
    }
    return commentsColumnLoading;
}

function rememberCommentsColumn(open) {
    try {
        localStorage.setItem(COMMENTS_COLUMN_KEY, open ? 'open' : 'closed');
    } catch (error) {
        // Private browsing: the column still opens, it is just not remembered
    }
}

function setCommentsPanelOpen(open, { remember = true } = {}) {
    const panel = document.getElementById('comments-panel');
    const toggle = document.getElementById('comments-toggle');
    if (!panel) return Promise.resolve();
    if (open && !commentsUseColumn()) return Promise.resolve();
    if (open === commentsPanelOpen()) return commentsColumnLoading || Promise.resolve();
    if (open && storyPanelOpen()) setStoryPanelOpen(false);
    if (open && coachPanelOpen()) setCoachPanelOpen(false);
    panel.hidden = !open;
    scriptEditorContent()?.classList.toggle('story-open', open);
    toggle?.setAttribute('aria-pressed', String(open));
    if (remember) rememberCommentsColumn(open);
    if (!open) {
        if (typeof unmountCommentsColumn === 'function') unmountCommentsColumn();
        return Promise.resolve();
    }
    return loadCommentsColumn().then(() => {
        if (commentsPanelOpen()) mountCommentsColumn();
    }).catch((error) => {
        console.error(error);
        panel.hidden = true;
        scriptEditorContent()?.classList.remove('story-open');
        toggle?.setAttribute('aria-pressed', 'false');
        if (typeof showToast === 'function') showToast("Couldn't load the comments column. Check your connection and try again.", 'error');
    });
}

// The window grew or shrank past the width the column needs: the comments
// move between the column and the sheet's tab with it
function onCommentsColumnMedia() {
    const sheetShowsComments = typeof sidebarState !== 'undefined' && sidebarState.open && sidebarState.tab === 'comments';
    if (commentsUseColumn()) {
        if (sheetShowsComments) {
            if (typeof closeSidebar === 'function') closeSidebar();
            setCommentsPanelOpen(true);
        }
    } else if (commentsPanelOpen()) {
        setCommentsPanelOpen(false, { remember: false });
        if (typeof openSidebarTab === 'function') openSidebarTab('comments');
    }
    if (typeof updateSheetTabs === 'function') updateSheetTabs();
    if (typeof commentsChanged === 'function') commentsChanged();
}

function initCommentsToggle() {
    const toggle = document.getElementById('comments-toggle');
    if (!toggle || toggle.dataset.ready) return;
    toggle.dataset.ready = 'true';
    toggle.addEventListener('click', () => setCommentsPanelOpen(!commentsPanelOpen()));
    document.getElementById('comments-close')?.addEventListener('click', () => {
        setCommentsPanelOpen(false);
        toggle.focus();
    });
    window.matchMedia?.(COMMENTS_COLUMN_MEDIA).addEventListener?.('change', onCommentsColumnMedia);
    let wanted = false;
    try {
        wanted = localStorage.getItem(COMMENTS_COLUMN_KEY) === 'open';
    } catch (error) {
        wanted = false;
    }
    const sheetShowsComments = typeof sidebarState !== 'undefined' && sidebarState.open && sidebarState.tab === 'comments';
    if (commentsUseColumn() && sheetShowsComments) {
        if (typeof closeSidebar === 'function') closeSidebar();
        wanted = true;
    }
    if (wanted) setCommentsPanelOpen(true, { remember: false });
}

// ---- The script's right-click menu (script_menu.js), fetched on the first right-click ----

let scriptMenuLoading = null;

function onScriptContextMenu(event) {
    // Shift, or a finger, keeps the browser's own menu
    if (event.shiftKey || event.pointerType === 'touch' || event.pointerType === 'pen') return;
    if (typeof openScriptMenu === 'function') {
        openScriptMenu(event);
        return;
    }
    event.preventDefault();
    if (!scriptMenuLoading) {
        scriptMenuLoading = fetchPanelFiles(['script_menu.css', 'script_menu.js']).catch((error) => {
            scriptMenuLoading = null;
            throw error;
        });
    }
    scriptMenuLoading.then(() => openScriptMenu(event)).catch((error) => {
        console.error(error);
        if (typeof showToast === 'function') showToast("Couldn't open the menu. Check your connection and try again.", 'error');
    });
}

function initScriptMenu() {
    const editor = document.getElementById('markdown-editor');
    if (!editor || editor.dataset.menu) return;
    editor.dataset.menu = 'ready';
    editor.addEventListener('contextmenu', onScriptContextMenu);
}

async function moveOutlineSection(group, toGroup) {
    await writeOutlineMove((script) => moveScriptScene(script, group, toGroup));
}

async function moveOutlineShot(group, shot, toGroup, toShot) {
    await writeOutlineMove((script) => moveScriptShot(script, group, shot, toGroup, toShot));
}

async function writeOutlineMove(move) {
    const saved = await editScript((groups, find, script) => { move(script); });
    // Put the rows back as the script has them, moved or not
    renderScriptOutline();
    if (!saved) showFlashMessage("Couldn't move it in the script. Check your connection and try again.", 'danger');
}

function initScriptOutline() {
    initStorySheetHeads();
    initStoryToggle();
    initCoachToggle();
    initCommentsToggle();
    initScriptMenu();
    const { outline, tree, toggle } = outlineElements();
    if (!outline || !tree) return;
    toggle?.addEventListener('click', toggleScriptOutline);
    tree.addEventListener('click', onOutlineClick);
    tree.addEventListener('dblclick', (event) => startOutlineRename(event.target.closest('.outline-row')));
    tree.addEventListener('keydown', onOutlineKeydown);
    document.getElementById('outline-add-section')?.addEventListener('click', () => {
        const list = typeof scenes !== 'undefined' ? scenes : [];
        const last = list.length - 1;
        startOutlineAdding('section', Math.max(0, last), last < 0 ? 0 : (list[last].shots || []).length);
    });
    // Alt+O opens and closes it from anywhere on the page
    document.addEventListener('keydown', (event) => {
        if (event.altKey && !event.ctrlKey && !event.metaKey && event.code === 'KeyO' && scriptOutlineOffered()) {
            event.preventDefault();
            toggleScriptOutline();
            if (scriptOutlineOpen()) focusOutlineRow(outlineRows().find(row => row.tabIndex === 0) || outlineRows()[0]);
        }
    });
    outline.querySelector('.outline-tabs')?.addEventListener('click', (event) => {
        const tab = event.target.closest('[data-outline-tab]');
        if (tab) setOutlineTab(tab.dataset.outlineTab);
    });
    try {
        if (localStorage.getItem(OUTLINE_TAB_KEY) === 'story') setOutlineTab('story', { remember: false });
    } catch (error) {
        // The Sections tab it is
    }
    setScriptOutlineOpen(readOutlinePref() && scriptOutlineOffered(), { remember: false });
}

// ---- Writing in it: rename in place, and type new rows one after another ----
//
// `outlineEditing` is the row being typed in, kept here so that a redraw
// (another device's change, a save answering) puts the field back as it was:
//   { kind: 'rename', group, shot }   the section (shot -1) or shot at that place
//   { kind: 'shot', group, shot }     a new shot, going in before shot `shot` of `group`
//   { kind: 'section', group, shot }  a new section that starts there: the shots
//                                     of `group` from `shot` on move into it,
//                                     as a heading typed there in the script would
// plus `value`, `start` and `end` of the field. A new row is not in the script
// until its name is entered, so Esc leaves nothing behind.
let outlineEditing = null;
let outlineDrawing = false;
// While a name is written into the script, which moves the keyboard to the editor and back
let outlineWriting = false;

function outlineEditable() {
    return typeof storyboard === 'undefined' || !isViewOnlyProject(storyboard);
}

function outlineIsEditing({ kind, group, shot }) {
    return !!outlineEditing && outlineEditing.kind === kind && outlineEditing.group === group && outlineEditing.shot === shot;
}

function startOutlineRename(row) {
    if (!row || !outlineEditable() || row.classList.contains('outline-editing')) return;
    const group = Number(row.dataset.group);
    const shot = row.dataset.cardId ? Number(row.dataset.shot) : -1;
    const scene = scenes[group];
    if (!scene) return;
    // A section shows the heading as written; a shot the name the outline shows
    const value = shot === -1 ? (scene.title || '') : shotDisplayTitle(scene.shots[shot]);
    outlineEditing = { kind: 'rename', group, shot, value, start: 0, end: value.length, original: value };
    renderScriptOutline();
}

function startOutlineAdding(kind, group, shot, value = '') {
    if (!outlineEditable()) return;
    outlineEditing = { kind, group, shot, value, start: value.length, end: value.length };
    renderScriptOutline();
}

// Puts the field in and gives it the keyboard
function startOutlineField() {
    const field = document.querySelector('#script-outline .outline-field');
    if (!field || !outlineEditing) return;
    field.value = outlineEditing.value;
    field.addEventListener('keydown', onOutlineFieldKeydown);
    field.addEventListener('input', () => {
        outlineEditing.value = field.value;
        outlineEditing.start = field.selectionStart;
        outlineEditing.end = field.selectionEnd;
    });
    field.addEventListener('blur', () => {
        if (!outlineDrawing && !outlineWriting && outlineEditing) finishOutlineField({ next: false });
    });
    field.focus();
    field.setSelectionRange(outlineEditing.start, outlineEditing.end);
    field.closest('.outline-editing').scrollIntoView?.({ block: 'nearest' });
}

// The keys while typing a name: shown under the tree, so they can be found
function updateOutlineAdding() {
    const keys = document.getElementById('script-outline-keys');
    const add = document.getElementById('outline-add-section');
    if (add) add.hidden = !outlineEditable() || !!outlineEditing;
    if (!keys) return;
    keys.hidden = !outlineEditing;
    if (!outlineEditing) return;
    const fresh = outlineEditing.kind !== 'rename';
    document.getElementById('outline-key-tab').hidden = !(fresh && outlineEditing.kind === 'section' && outlineCanBeShot());
    document.getElementById('outline-key-shift-tab').hidden = !(fresh && outlineEditing.kind === 'shot');
    document.getElementById('outline-key-remove').hidden = !fresh;
}

// A new section can become a shot when there is a section above to take it
function outlineCanBeShot() {
    return outlineEditing.group < scenes.length && (outlineEditing.shot > 0 || !!scenes[outlineEditing.group]);
}

function onOutlineFieldKeydown(event) {
    event.stopPropagation();
    const field = event.target;
    const editing = outlineEditing;
    if (!editing) return;
    const fresh = editing.kind !== 'rename';
    if (event.key === 'Enter') {
        event.preventDefault();
        finishOutlineField({ next: true });
    } else if (event.key === 'Escape') {
        event.preventDefault();
        stopOutlineField();
    } else if (event.key === 'Backspace' && fresh && !field.value) {
        event.preventDefault();
        stopOutlineField();
    } else if (event.key === 'Tab' && fresh) {
        // Shift+Tab: a new shot becomes a section starting there. Tab: back again.
        event.preventDefault();
        if (event.shiftKey && editing.kind === 'shot') moveOutlineField('section');
        else if (!event.shiftKey && editing.kind === 'section' && outlineCanBeShot()) moveOutlineField('shot');
    }
}

// The same place in the script, as the other kind of row
function moveOutlineField(kind) {
    const field = document.querySelector('#script-outline .outline-field');
    Object.assign(outlineEditing, { kind, value: field.value, start: field.selectionStart, end: field.selectionEnd });
    // A new section at the very start of a group's shots is a new section after the one before
    if (kind === 'section' && outlineEditing.shot === 0 && outlineEditing.group > 0 && !scenes[outlineEditing.group]?.shots?.length) {
        outlineEditing.shot = 0;
    }
    renderScriptOutline();
}

function stopOutlineField() {
    const row = outlineEditing;
    outlineEditing = null;
    renderScriptOutline();
    // Back to the row it was on, or the one before where the new row was
    const rows = outlineRows();
    const back = row && (row.kind === 'rename' || row.shot === 0
        ? rows.find(r => Number(r.dataset.group) === row.group && (row.kind === 'rename' && row.shot >= 0 ? Number(r.dataset.shot) === row.shot : !r.dataset.cardId))
        : rows.find(r => Number(r.dataset.group) === row.group && Number(r.dataset.shot) === row.shot - 1));
    if (back) focusOutlineRow(back);
    else document.getElementById('outline-toggle')?.focus();
}

// Saves the name into the script. With `next`, starts a new row after it:
// a shot after a shot, and the first shot of a section after its name.
async function finishOutlineField({ next }) {
    const editing = outlineEditing;
    const field = document.querySelector('#script-outline .outline-field');
    if (!editing) return;
    const name = (field ? field.value : editing.value).trim();
    const fresh = editing.kind !== 'rename';
    let following = null;
    if (next && name) {
        following = editing.kind === 'section' || (editing.kind === 'rename' && editing.shot === -1)
            ? { kind: 'shot', group: editing.kind === 'section' ? editing.group + 1 : editing.group, shot: 0 }
            : { kind: 'shot', group: editing.group, shot: (editing.kind === 'rename' ? editing.shot : editing.shot) + 1 };
        if (editing.kind === 'section' && editing.group >= scenes.length) following.group = scenes.length;
    }
    if (next && !name && fresh) return; // Nothing to enter yet: Esc or Backspace stops
    outlineEditing = following ? { ...following, value: '', start: 0, end: 0 } : null;
    const changed = fresh ? !!name : name && name !== editing.original;
    if (!changed) {
        renderScriptOutline();
        return;
    }
    let saved = false;
    outlineWriting = true;
    try {
        saved = await editScript((groups) => writeOutlineRow(groups, editing, name));
    } finally {
        outlineWriting = false;
    }
    if (saved && outlineEditing) document.querySelector('#script-outline .outline-field')?.focus();
    if (!saved) {
        outlineEditing = null;
        renderScriptOutline();
        showFlashMessage("Couldn't change the script from the outline. Check your connection and try again.", 'danger');
    }
}

// The script edit for one row of the outline, on editScript's groups
function writeOutlineRow(groups, editing, name) {
    const { kind, group, shot } = editing;
    if (kind === 'rename') {
        const at = groups[group];
        if (!at || (shot === -1 ? !at.scene : !at.shots[shot])) return false;
        if (shot === -1) at.scene = renameSceneBlock(at.scene, name);
        else at.shots[shot] = renameShotBlock(at.shots[shot], name);
        return true;
    }
    if (kind === 'shot') {
        if (!groups[group]) return false;
        groups[group].shots.splice(shot, 0, renameShotBlock(newShotBlock(newShotTitle()), name));
        return true;
    }
    // A new section: after the last one, or splitting a section where it was typed
    const scene = newSceneBlock(name);
    if (group >= groups.length) {
        groups.push({ scene, shots: [] });
        return true;
    }
    const moving = groups[group].shots.splice(shot);
    if (moving[0]) moving[0] = { ...moving[0], fresh: true };
    groups.splice(group + 1, 0, { scene, shots: moving });
    return true;
}

if (typeof module !== 'undefined') {
    module.exports = { OUTLINE_PREFS_KEY, OUTLINE_MEDIA, STORY_PREFS_KEY, outlineBeats, outlineBeatChips };
}
