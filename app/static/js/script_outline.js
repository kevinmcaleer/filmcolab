// The outline beside the script (issue 393, epic 381): the sections and their
// shots as a tree, for finding your way around a long script. It is closed
// until asked for, sits in the left margin the centred script leaves free, and
// is not offered on a narrow window, where the filmstrip does the job.
//
// Reads the page's own `scenes`, so it redraws with every editor sync
// (renderFilmstrip calls renderScriptOutline) without a save.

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

function outlineShotHTML(shot, number) {
    const title = shotDisplayTitle(shot) || `Shot ${number}`;
    return `<li role="none"><button type="button" class="outline-row outline-shot" role="treeitem" aria-level="2" tabindex="-1" data-card-id="${shot.id}">`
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
    const folded = outlineFolded.has(scene.id);
    const expanded = shots.length ? ` aria-expanded="${!folded}"` : '';
    const chevron = shots.length ? `<i class="bi bi-chevron-${folded ? 'right' : 'down'}"></i>` : '';
    return `<li class="outline-section ${sceneColourClass(index)}" role="none" data-scene-id="${scene.id}">`
        + `<button type="button" class="outline-row outline-section-row" role="treeitem" aria-level="1"${expanded} tabindex="-1" data-scene-id="${scene.id}">`
        + `<span class="outline-chevron" aria-hidden="true">${chevron}</span><span class="outline-square" aria-hidden="true"></span>`
        + `<span class="outline-name">${escapeHtml(outlineSectionName(scene))}</span> ${outlineBeatChips(index, list.length, beats)}<span class="outline-time">${formatTimecode(getSceneDuration(scene))}</span></button>`
        + (shots.length && !folded ? `<ul role="group">${shots.map((shot, i) => outlineShotHTML(shot, i + 1)).join('')}</ul>` : '')
        + '</li>';
}

function outlineRows() {
    const { tree } = outlineElements();
    return tree ? [...tree.querySelectorAll('.outline-row')] : [];
}

function outlineRowKey(row) {
    return row ? (row.dataset.cardId ? `card:${row.dataset.cardId}` : `scene:${row.dataset.sceneId}`) : null;
}

function renderScriptOutline() {
    const { outline, tree } = outlineElements();
    if (!outline || !tree || outline.hidden) return;
    const focused = outlineRowKey(document.activeElement?.closest?.('#script-outline .outline-row'));
    const scroll = outline.scrollTop;
    const list = typeof scenes !== 'undefined' ? scenes : [];
    const beats = outlineBeats(document.getElementById('markdown-editor')?.value);
    tree.innerHTML = list.map((scene, index) => outlineSectionHTML(scene, index, list, beats)).join('');
    const total = document.getElementById('script-outline-total');
    if (total) total.textContent = list.length ? formatTimecode(getTotalDuration(list)) : '';
    const empty = document.getElementById('script-outline-empty');
    if (empty) empty.hidden = list.length > 0;
    outline.scrollTop = scroll;
    updateScriptOutlineCurrent();
    const rows = outlineRows();
    const again = focused && rows.find(row => outlineRowKey(row) === focused);
    if (again) again.focus();
    initOutlineSortable();
}

// The row for where the playhead is: the shot, or its section when that is folded
function updateScriptOutlineCurrent() {
    if (!scriptOutlineOpen()) return;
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
    if (!row) return;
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
    if (!row) return;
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

// Drag a section's row to move the section, as dragging its lane in the storyboard does
function initOutlineSortable() {
    const { tree } = outlineElements();
    if (outlineSortable) {
        outlineSortable.destroy();
        outlineSortable = null;
    }
    if (!tree || typeof Sortable === 'undefined' || tree.children.length < 2) return;
    outlineSortable = new Sortable(tree, {
        animation: 150,
        draggable: '.outline-section',
        handle: '.outline-section-row',
        ghostClass: 'sortable-ghost',
        onEnd: (evt) => {
            if (evt.oldIndex === evt.newIndex) return;
            const order = [...tree.querySelectorAll(':scope > .outline-section')].map(li => Number(li.dataset.sceneId));
            reorderScenes(order);
        },
    });
}

// ---- The Story panel: helper cards for the story's beats ----
// Its code is fetched the first time it is opened, so the project page does
// not pay for it on every visit.

const STORY_PREFS_KEY = 'filmcolab.story';
let storyBeatsLoading = null;

function storyPanelOpen() {
    const panel = typeof document !== 'undefined' ? document.getElementById('story-panel') : null;
    return !!panel && !panel.hidden;
}

function loadStoryBeats() {
    if (typeof initStoryPanel === 'function') return Promise.resolve();
    if (!storyBeatsLoading) {
        const own = document.querySelector('script[src*="/js/script_outline.js"]');
        const from = own ? own.src : '/static/js/script_outline.js';
        const fetched = (tag, attr, url, what) => new Promise((resolve, reject) => {
            const el = document.createElement(tag);
            if (tag === 'link') el.rel = 'stylesheet';
            el[attr] = url;
            el.onload = resolve;
            el.onerror = () => reject(new Error(`${what} did not load`));
            document.head.append(el);
        });
        storyBeatsLoading = Promise.all([
            fetched('link', 'href', from.replace('/js/script_outline.js', '/css/story_beats.css'), 'The story cards’ styles'),
            fetched('script', 'src', from.replace('/js/script_outline.js', '/js/story_beats.js'), 'The story cards'),
        ]).catch((error) => {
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
    panel.hidden = !open;
    panel.closest('.editor-content')?.classList.toggle('story-open', open);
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
        panel.closest('.editor-content')?.classList.remove('story-open');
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

function initScriptOutline() {
    initStoryToggle();
    const { outline, tree, toggle } = outlineElements();
    if (!outline || !tree) return;
    toggle?.addEventListener('click', toggleScriptOutline);
    tree.addEventListener('click', onOutlineClick);
    tree.addEventListener('keydown', onOutlineKeydown);
    // Alt+O opens and closes it from anywhere on the page
    document.addEventListener('keydown', (event) => {
        if (event.altKey && !event.ctrlKey && !event.metaKey && event.code === 'KeyO' && scriptOutlineOffered()) {
            event.preventDefault();
            toggleScriptOutline();
            if (scriptOutlineOpen()) focusOutlineRow(outlineRows().find(row => row.tabIndex === 0) || outlineRows()[0]);
        }
    });
    setScriptOutlineOpen(readOutlinePref() && scriptOutlineOffered(), { remember: false });
}

if (typeof module !== 'undefined') {
    module.exports = { OUTLINE_PREFS_KEY, OUTLINE_MEDIA, STORY_PREFS_KEY, outlineBeats, outlineBeatChips };
}
