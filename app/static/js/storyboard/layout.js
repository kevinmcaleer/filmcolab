// ============================================
// Pane Divider Resize
// ============================================

(function initPaneDividerResize() {
    const divider = document.getElementById('pane-divider');
    if (!divider) return;

    let isDragging = false;

    divider.addEventListener('mousedown', (e) => {
        e.preventDefault();
        isDragging = true;
        document.body.classList.add('is-resizing');
    });

    document.addEventListener('mousemove', (e) => {
        if (!isDragging) return;
        const container = divider.parentElement;
        const editorPane = container.querySelector('.editor-pane');
        const cardsPane = container.querySelector('.cards-pane');
        const containerRect = container.getBoundingClientRect();
        const offset = e.clientX - containerRect.left;
        const totalWidth = containerRect.width;
        const minPaneWidth = 200;

        if (offset < minPaneWidth || offset > totalWidth - minPaneWidth) return;

        editorPane.style.flex = 'none';
        editorPane.style.width = offset + 'px';
        cardsPane.style.flex = '1';
    });

    document.addEventListener('mouseup', () => {
        if (!isDragging) return;
        isDragging = false;
        document.body.classList.remove('is-resizing');
    });
})();

// ============================================
// Filmstrip
// ============================================
// Folded under the script, the storyboard is one row of small pictures in
// script order, grouped by section (issue 372). It took the place of the
// timeline band: a press on a picture moves the script and the playhead there.

const DEFAULT_SCENE_SECONDS = 5;
const DEFAULT_SHOT_SECONDS = 3;

// A scene lasts as long as its own duration or its shots together, whichever is longer
function getSceneDuration(scene) {
    const sceneDur = scene.duration || DEFAULT_SCENE_SECONDS;
    const shotsDur = (scene.shots || []).reduce((s, shot) => s + (shot.duration || DEFAULT_SHOT_SECONDS), 0);
    return Math.max(sceneDur, shotsDur);
}

function getTotalDuration(sceneList) {
    return sceneList.reduce((sum, scene) => sum + getSceneDuration(scene), 0);
}

function filmstripShotHTML(shot, number) {
    const title = shotDisplayTitle(shot) || `Shot ${number}`;
    return `<button type="button" class="filmstrip-shot${shot.pending ? ' is-pending' : ''}" data-card-id="${shot.id}" onclick="showFilmstripShot(${shot.id})" title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}">${shotThumbnailSvg(shot)}</button>`;
}

function filmstripGroupHTML(scene, index) {
    const shots = scene.shots || [];
    const title = calmCaps(scene.title) || 'Untitled';
    return `
        <div class="filmstrip-group ${sceneColourClass(index)}" role="group" aria-label="${escapeHtml(title)}">
            <button type="button" class="filmstrip-name" data-scene-id="${scene.id}" onclick="showFilmstripScene(${scene.id})" title="${escapeHtml(title)}: show it in the script">
                <span class="filmstrip-title">${escapeHtml(title)}</span>
                <span class="filmstrip-time">${formatTimecode(getSceneDuration(scene))}</span>
            </button>
            <div class="filmstrip-shots">${shots.map((shot, i) => filmstripShotHTML(shot, i + 1)).join('') || '<span class="filmstrip-none">No shots</span>'}</div>
        </div>`;
}

function renderFilmstrip() {
    renderTimeRail();
    renderScriptOutline();
    const strip = document.getElementById('filmstrip');
    if (!strip) return;
    if (!scenes || scenes.length === 0) {
        strip.innerHTML = '<p class="filmstrip-empty">No shots yet. Each ### heading in the script becomes a section with its shots.</p>';
        return;
    }
    const left = strip.scrollLeft;
    strip.innerHTML = scenes.map(filmstripGroupHTML).join('');
    strip.scrollLeft = left;
    updateStoryboardShotHighlight();
}

// ============================================
// Time rail
// ============================================
// The timeline, kept quiet: a 6px rail under the script with each section as
// wide as its share of the planned time, and a tick at the playhead. Pointed
// at or focused it grows into a band with the sections' names and times and
// the total. A touch screen cannot point, so there a tap opens it, a tap on a
// section goes there and closes it, and a tap elsewhere closes it.

function renderTimeRail() {
    const rail = document.getElementById('time-rail');
    const parts = document.getElementById('time-rail-parts');
    if (!rail || !parts) return;
    if (!scenes || scenes.length === 0) {
        rail.hidden = true;
        rail.classList.remove('is-open');
        parts.innerHTML = '';
        return;
    }
    const focused = document.activeElement?.closest?.('.time-rail-part')?.dataset.sceneId;
    parts.innerHTML = scenes.map((scene, index) => {
        const title = escapeHtml(calmCaps(scene.title) || 'Untitled');
        const time = formatTimecode(getSceneDuration(scene));
        return `<button type="button" class="time-rail-part ${sceneColourClass(index)}" data-scene-id="${scene.id}" tabindex="${index === 0 ? 0 : -1}" title="${title} (${time})"><span class="time-rail-name">${title}</span> <span class="time-rail-time">${time}</span></button>`;
    }).join('') + '<span class="time-rail-playhead" id="time-rail-playhead" aria-hidden="true"></span>';
    // As wide as its share of the time
    parts.querySelectorAll('.time-rail-part').forEach((part, index) => {
        part.style.flexGrow = String(getSceneDuration(scenes[index]));
    });
    document.getElementById('time-rail-total').textContent = formatTimecode(getTotalDuration(scenes));
    rail.hidden = false;
    if (focused) focusTimeRailPart(parts.querySelector(`.time-rail-part[data-scene-id="${focused}"]`));
    updateTimeRailPlayhead();
}

function updateTimeRailPlayhead() {
    const tick = document.getElementById('time-rail-playhead');
    if (!tick) return;
    const total = getTotalDuration(scenes);
    const seconds = cueTimelineSeconds(ensurePlayheadCue(), scenes);
    tick.hidden = seconds === null || !total;
    if (!tick.hidden) tick.style.left = `${(100 * seconds / total).toFixed(2)}%`;
}

function timeRailNeedsTap() {
    return typeof window.matchMedia === 'function' && window.matchMedia('(hover: none)').matches;
}

// One part is in the Tab order; the arrow keys move along the rail
function focusTimeRailPart(part) {
    if (!part) return;
    part.parentElement.querySelectorAll('.time-rail-part').forEach(p => { p.tabIndex = p === part ? 0 : -1; });
    part.focus();
}

function onTimeRailClick(event) {
    const rail = event.currentTarget;
    if (timeRailNeedsTap() && !rail.classList.contains('is-open')) {
        rail.classList.add('is-open');
        return;
    }
    const part = event.target.closest('.time-rail-part');
    if (!part) return;
    showFilmstripScene(Number(part.dataset.sceneId));
    if (timeRailNeedsTap()) rail.classList.remove('is-open');
}

function onTimeRailKeydown(event) {
    const part = event.target.closest('.time-rail-part');
    if (!part) return;
    if (event.key === 'Escape') {
        event.currentTarget.classList.remove('is-open');
        part.blur();
        return;
    }
    const all = [...part.parentElement.querySelectorAll('.time-rail-part')];
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    let next;
    if (step) next = all[all.indexOf(part) + step];
    else if (event.key === 'Home') next = all[0];
    else if (event.key === 'End') next = all[all.length - 1];
    else return;
    event.preventDefault();
    focusTimeRailPart(next);
}

function initTimeRail() {
    const rail = document.getElementById('time-rail');
    if (!rail) return;
    rail.addEventListener('click', onTimeRailClick);
    rail.addEventListener('keydown', onTimeRailKeydown);
    // A tap anywhere else closes a rail a tap opened
    document.addEventListener('pointerdown', (event) => {
        if (!rail.contains(event.target)) rail.classList.remove('is-open');
    });
}

// A press on a picture: the script goes to that shot, and so does the playhead
function showFilmstripShot(cardId) {
    showShotInScript(cardId);
}

function showFilmstripScene(sceneId) {
    movePlayhead({ card_id: sceneId, line: -1 });
    scrollMarkdownToScene(sceneId);
}

// ============================================
// Card-to-Markdown Scroll
// ============================================

function handleShotCardClick(event, cardId) {
    if (event.target.closest('.shot-card-overlay') || event.target.closest('.shot-card-insert')
        || event.target.closest('.shot-card-menu')) return;
    showShotInScript(cardId);
}

// Clicking a shot, on its card or in the filmstrip, shows it in the script:
// the highlight moves to the shot and the script scrolls to its line
function showShotInScript(cardId) {
    movePlayhead({ card_id: cardId, line: -1 });
    scrollMarkdownToCard(cardId);
}

// The card's own line in the script. Shots are found by their place, not by
// their words: a script often has several "! SHOT" lines, and searching for
// the words always found the first.
function scrollMarkdownToCard(cardId) {
    const card = cards.find(c => c.id === cardId);
    if (!card) return;

    if (!scriptIsOnShow()) return;

    const editor = document.getElementById('markdown-editor');
    if (!editor) return;

    const lineIndex = editorLineForCue({ card_id: cardId, line: -1 }, editor.value);
    if (lineIndex === -1) return;

    scrollEditorToLine(editor, lineIndex);
}

function scrollMarkdownToScene(sceneId) {
    const scene = scenes.find(s => s.id === sceneId);
    if (!scene) return;

    if (!scriptIsOnShow()) return;

    const editor = document.getElementById('markdown-editor');
    if (!editor) return;

    // By its place, so two sections with one name each scroll to their own heading
    const lineIndex = editorLineForCue({ card_id: sceneId, line: -1 }, editor.value);
    if (lineIndex === -1) return;
    scrollEditorToLine(editor, lineIndex);
}

function findCardLineInMarkdown(card) {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return -1;

    const lines = editor.value.split('\n');

    if (card.card_type === 'scene') {
        const searchTitle = card.title.toUpperCase().trim();
        return lines.findIndex(line => {
            const trimmed = line.trim();
            return trimmed.startsWith('### ') && trimmed.substring(4).trim().toUpperCase() === searchTitle;
        });
    }

    if (card.camera_direction) {
        const searchDirection = card.camera_direction.toUpperCase().trim();
        return lines.findIndex(line => {
            const trimmed = line.trim();
            return trimmed.startsWith('! ') && trimmed.substring(2).trim().toUpperCase() === searchDirection;
        });
    }

    if (card.title) {
        const searchTitle = card.title.toUpperCase().trim();
        return lines.findIndex(line => {
            const trimmed = line.trim();
            return trimmed.startsWith('! ') && trimmed.substring(2).trim().toUpperCase() === searchTitle;
        });
    }

    return -1;
}

function scrollEditorToLine(editor, lineIndex) {
    const lines = editor.value.split('\n');
    const charOffset = lines.slice(0, lineIndex).reduce((sum, line) => sum + line.length + 1, 0);
    const lineEnd = charOffset + lines[lineIndex].length;

    // Measure the true pixel offset using a mirror div
    const pixelTop = measureEditorLineTop(editor, charOffset);
    const lineHeight = parseFloat(getComputedStyle(editor).lineHeight) || 22.4;
    const editorHeight = editor.clientHeight;

    // On a phone or tablet focusing would open the keyboard and fold the sheet.
    // Focus first and without its own scroll: focusing a textarea scrolls back
    // to its old caret, which undid the scroll below on the first click (#666)
    if (!isNarrowSheet()) {
        editor.focus({ preventScroll: true });
        editor.setSelectionRange(charOffset, lineEnd);
    }

    editor.scrollTop = Math.max(0, pixelTop - (editorHeight / 3));

    // Sync highlight backdrop scroll
    syncHighlightScroll();

    flashEditorLine(editor, pixelTop - editor.scrollTop, lineHeight);
}

// Measure the pixel Y offset of a character position in the textarea,
// accounting for word wrap at the current width.
function measureEditorLineTop(editor, charOffset) {
    if (editor.cmView) return scriptCmLineTop(editor, charOffset);
    // Create or reuse a mirror div that matches the textarea layout
    let mirror = document.getElementById('editor-measure-mirror');
    if (!mirror) {
        mirror = document.createElement('div');
        mirror.id = 'editor-measure-mirror';
        mirror.className = 'editor-measure-mirror';
        document.body.appendChild(mirror);
    }

    // Copy textarea styles that affect layout
    const cs = getComputedStyle(editor);
    mirror.style.font = cs.font;
    mirror.style.lineHeight = cs.lineHeight;
    mirror.style.padding = cs.padding;
    mirror.style.border = cs.border;
    mirror.style.boxSizing = cs.boxSizing;
    mirror.style.letterSpacing = cs.letterSpacing;
    mirror.style.tabSize = cs.tabSize;
    mirror.style.width = editor.clientWidth + 'px';

    // Insert text up to the target position, plus a marker as tall as a row
    // and pinned to the top of it: an inline marker's top is where its font
    // starts, half the leading below the row (#582)
    const textBefore = editor.value.substring(0, charOffset);
    const marker = document.createElement('span');
    marker.className = 'editor-measure-marker';
    marker.style.height = cs.lineHeight;
    marker.textContent = '\u200b'; // zero-width space

    mirror.textContent = '';
    mirror.appendChild(document.createTextNode(textBefore));
    mirror.appendChild(marker);

    const top = marker.offsetTop;

    return top;
}

// A press on a shot or scene finds its lines only while the script is on show:
// in the Storyboard view the press stays with the shots
function scriptIsOnShow() {
    return projectView === 'script';
}

function flashEditorLine(editor, topOffset, lineHeight) {
    const existingFlash = document.querySelector('.editor-line-flash');
    if (existingFlash) existingFlash.remove();

    const wrapper = editor.closest('.editor-highlight-wrapper');
    if (!wrapper) return;

    const flash = document.createElement('div');
    flash.className = 'editor-line-flash';
    flash.style.top = topOffset + 'px';
    flash.style.height = lineHeight + 'px';

    wrapper.appendChild(flash);
    setTimeout(() => flash.remove(), 1500);
}

// ============================================
// Playhead
// ============================================
// The playhead is a script line, {card_id, line}: line is a line of that
// card's markdown_content, or -1 for the card's heading. It shows as a
// highlighted row in the markdown editor, a highlighted shot in the storyboard
// and an outlined picture in the filmstrip. Clicking a row or a filmstrip
// picture moves it; an open teleprompter follows it, and moves it as it
// scrolls (it reports the line at the top of its screen).

let playheadCue = null;
let cueLineCache = { cue: null, markdown: null, cards: null, line: -1 }; // skips re-parsing on scroll
let highlightedShotCardId = null;

// Move the playhead to a cue. A null cue (the last teleprompter closed) leaves
// it where it is.
function setPlayheadCue(cue) {
    if (!cue) return;
    playheadCue = cue;
    updateTimeRailPlayhead();
    updateScriptOutlineCurrent();
    updateEditorCueLine(true);
    updateStoryboardShotHighlight(true);
}

// The playhead starts at the first scene, and goes back there if its card is deleted
function ensurePlayheadCue() {
    if (playheadCue && cueTimelineSeconds(playheadCue, scenes) !== null) return playheadCue;
    playheadCue = scenes.length ? { card_id: scenes[0].id, line: -1 } : null;
    return playheadCue;
}

function countLines(text) {
    return text ? text.split('\n').length : 0;
}

// Seconds into the timeline for a cue: the start of its card, plus the share
// of the card's duration that comes before the cued line. null if the card is gone.
function cueTimelineSeconds(cue, sceneList) {
    if (!cue) return null;
    let sceneStart = 0;
    for (const scene of sceneList) {
        if (scene.id === cue.card_id) return sceneStart;
        let shotStart = sceneStart;
        for (const shot of (scene.shots || [])) {
            const shotDuration = shot.duration || DEFAULT_SHOT_SECONDS;
            if (shot.id === cue.card_id) {
                const lineCount = countLines(shot.markdown_content);
                const fraction = cue.line < 0 || lineCount === 0 ? 0 : Math.min(cue.line / lineCount, 1);
                return shotStart + fraction * shotDuration;
            }
            shotStart += shotDuration;
        }
        sceneStart += getSceneDuration(scene);
    }
    return null;
}

// Cue for a row of the editor: the inverse of editorLineForCue. A row between
// lines (blank, comment) belongs to the line above it, or to the card heading.
function cueForEditorLine(markdown, lineIndex) {
    const parsedCards = parseMarkdownToScenes(markdown).cards;
    let cardIndex = -1;
    parsedCards.forEach((parsed, index) => {
        const start = parsed.headerLine ?? parsed.sourceLines[0];
        if (start !== undefined && start <= lineIndex) cardIndex = index;
    });
    const parsed = parsedCards[cardIndex];
    const card = cards[cardIndex];
    if (!parsed || !card || parsed.type !== card.card_type) return null;

    let line = -1;
    parsed.sourceLines.forEach((editorLine, contentLine) => {
        if (editorLine <= lineIndex) line = contentLine;
    });
    return { card_id: card.id, line };
}

// Move the playhead to a line picked on this page; any open teleprompter follows
// (the server drops the message when none is open)
function movePlayhead(cue) {
    if (!cue) return;
    if (playheadCue && cue.card_id === playheadCue.card_id && cue.line === playheadCue.line) return;
    setPlayheadCue(cue);
    if (websocket && websocket.readyState === WebSocket.OPEN) {
        websocket.send(JSON.stringify({ type: 'teleprompter_seek', card_id: cue.card_id, line: cue.line }));
    }
}

function editorCaretLine(editor) {
    return editor.value.slice(0, editor.selectionStart).split('\n').length - 1;
}

// Clicking a row in the editor moves the playhead there
function handleEditorClick() {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return;
    movePlayhead(cueForEditorLine(editor.value, editorCaretLine(editor)));
    updateEditorCueLine();
}

// The playhead and the highlighted row follow the caret as you type or move
// it with the keys, so a new line is highlighted where you are writing (#582).
// Once per frame, as the caret moves on every key.
let caretFollowFrame = null;
function followEditorCaret() {
    const editor = document.getElementById('markdown-editor');
    if (!editor || document.activeElement !== editor || caretFollowFrame !== null) return;
    caretFollowFrame = requestAnimationFrame(() => {
        caretFollowFrame = null;
        if (document.activeElement === editor) handleEditorClick();
    });
}

// Editor line for a cue, or -1. Cards appear in the editor in the same order
// as the flat card list, so the cued card's place in that list finds its block.
function editorLineForCue(cue, markdown) {
    if (!cue) return -1;
    const cardIndex = cards.findIndex(c => c.id === cue.card_id);
    if (cardIndex === -1) return -1;
    const card = cards[cardIndex];
    const parsed = parseMarkdownToScenes(markdown).cards[cardIndex];
    if (!parsed || parsed.type !== card.card_type) {
        return findCardLineInMarkdown(card);
    }
    const contentLine = cue.line >= 0 ? parsed.sourceLines[cue.line] : undefined;
    if (contentLine !== undefined) return contentLine;
    return parsed.headerLine ?? (parsed.sourceLines[0] ?? -1);
}

// Highlight the playhead's shot (or scene marker, for a scene heading) in the
// storyboard and in the filmstrip. A scene heading also fills its whole
// section with the playhead colour, so the section stands out, not just its
// name. With autoScroll, bring it to the middle when the playhead reaches a
// new card: along the filmstrip while the sheet is folded, in the storyboard
// otherwise.
function updateStoryboardShotHighlight(autoScroll = false) {
    document.querySelectorAll('.playhead-current').forEach(el => {
        el.classList.remove('playhead-current');
        el.removeAttribute('aria-current');
    });
    document.querySelectorAll('.playhead-section').forEach(el => el.classList.remove('playhead-section'));
    const cue = ensurePlayheadCue();
    if (!cue) return;
    const frame = document.querySelector(`.filmstrip-shot[data-card-id="${cue.card_id}"]`)
        || document.querySelector(`.filmstrip-name[data-scene-id="${cue.card_id}"]`);
    if (frame) {
        frame.classList.add('playhead-current');
        frame.setAttribute('aria-current', 'true');
    }
    const el = document.querySelector(`.shot-card[data-card-id="${cue.card_id}"]`)
        || document.querySelector(`.scene-marker[data-scene-id="${cue.card_id}"]`);
    if (el) el.classList.add('playhead-current');
    // A section heading: the whole section is what is chosen
    const frameSection = frame?.classList.contains('filmstrip-name') ? frame.closest('.filmstrip-group') : null;
    const cardSection = el?.classList.contains('scene-marker') ? el.closest('.scene-group') : null;
    frameSection?.classList.add('playhead-section');
    cardSection?.classList.add('playhead-section');
    const folded = document.getElementById('workspace')?.dataset.sheet === 'min';
    const target = folded ? (frameSection || frame) : (cardSection || el);
    if (autoScroll && target && highlightedShotCardId !== cue.card_id) scrollToMiddle(target);
    highlightedShotCardId = cue.card_id;
}

// Where a sideways line should scroll to put an item in its middle. An item
// wider than the line (a long section) starts near its left edge instead, so
// its name and first shots show rather than its middle.
const MIDDLE_SCROLL_EDGE = 24;

function middleScrollLeft(scrollLeft, lineLeft, lineWidth, itemLeft, itemWidth) {
    if (itemWidth > lineWidth - MIDDLE_SCROLL_EDGE * 2) {
        return Math.max(0, scrollLeft + itemLeft - lineLeft - MIDDLE_SCROLL_EDGE);
    }
    return Math.max(0, scrollLeft + (itemLeft + itemWidth / 2) - (lineLeft + lineWidth / 2));
}

// The filmstrip and the shots under the script scroll sideways: the item goes
// to the middle of the line. Wrapped (or in the Storyboard view) the shots
// scroll up and down, and the item only comes into view.
function scrollToMiddle(target) {
    const line = target.closest('.filmstrip, .swimlanes-container');
    const sideways = line && line.scrollWidth > line.clientWidth
        && getComputedStyle(line).overflowX !== 'visible';
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const behavior = reduce ? 'auto' : 'smooth';
    if (!sideways) {
        target.scrollIntoView?.({ behavior, block: 'nearest', inline: 'nearest' });
        return;
    }
    const box = line.getBoundingClientRect();
    const item = target.getBoundingClientRect();
    line.scrollTo({ left: middleScrollLeft(line.scrollLeft, box.left, box.width, item.left, item.width), behavior });
}

// The layer the highlighted row is drawn in: the one that scrolls with the
// script's text, so the row moves with its line as you scroll rather than a
// frame or more behind it. The new editor's scroller scrolls by itself; under
// the textarea it is the highlight that draws the text.
function editorCueLayer(editor) {
    if (editor.cmView) return editor.cmView.scrollDOM;
    return document.getElementById('markdown-highlight')
        || editor.closest('.editor-highlight-wrapper');
}

// Highlight the cued row in the editor. With autoScroll, bring it into view
// unless the user is typing in the editor.
function updateEditorCueLine(autoScroll = false) {
    const editor = document.getElementById('markdown-editor');
    const wrapper = editor && editor.closest('.editor-highlight-wrapper');
    if (!wrapper) return;
    const layer = editorCueLayer(editor);

    let band = wrapper.querySelector('.editor-teleprompter-line');
    const cue = ensurePlayheadCue();
    if (cueLineCache.cue !== cue || cueLineCache.markdown !== editor.value
        || cueLineCache.cards !== cards) {
        cueLineCache = {
            cue,
            markdown: editor.value,
            cards,
            line: editorLineForCue(cue, editor.value),
        };
    }
    // While you write, the row is the caret's own, blank or not; the playhead
    // stays on the script line it stands for
    const lineIndex = document.activeElement === editor ? editorCaretLine(editor) : cueLineCache.line;
    if (lineIndex === -1) {
        if (band) band.hidden = true;
        return;
    }
    if (!band) {
        band = document.createElement('div');
        band.className = 'editor-teleprompter-line';
        band.title = 'Playhead';
    }
    // First in its layer, behind the text, so the row stays readable
    if (layer.firstChild !== band) layer.insertBefore(band, layer.firstChild);

    const lines = editor.value.split('\n');
    const charOffset = lines.slice(0, lineIndex).reduce((sum, line) => sum + line.length + 1, 0);
    const top = measureEditorLineTop(editor, charOffset);
    const lineHeight = parseFloat(getComputedStyle(editor).lineHeight) || 22.4;
    // A long line wraps onto several rows; cover them all
    const nextTop = lineIndex + 1 < lines.length
        ? measureEditorLineTop(editor, charOffset + lines[lineIndex].length + 1)
        : top + lineHeight;
    const height = Math.max(lineHeight, nextTop - top);

    const isTyping = document.activeElement === editor;
    const outOfView = top < editor.scrollTop || top + height > editor.scrollTop + editor.clientHeight;
    if (autoScroll && !isTyping && outOfView) {
        editor.scrollTop = Math.max(0, top - editor.clientHeight / 3);
        syncHighlightScroll();
    }

    // Placed in the script's own coordinates: its layer scrolls it
    band.style.top = top + 'px';
    band.style.height = height + 'px';
    band.hidden = false;
}
