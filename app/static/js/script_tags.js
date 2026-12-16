// Tags on the things a script names (issue 361). A tag is a line inside a
// shot, "// Part: SG90 servo" or "// Wardrobe: raincoat", so it travels with
// the script: versions, undo, export and the lists all read the same text.
// Every place the script says a tagged name is tinted in its kind's colour.
//
// The first half of this file is rules with no page code (tested in
// tests/js/script_tags.test.js); the second half is the tints' switch and the
// legend on the project page. The menu that tags words is script_tags_menu.js,
// fetched the first time words are selected.

// Each kind of thing: the word its line starts with, what the menu and the
// legend call it, and which of the eight scene colours tints it
const TAG_KINDS = {
    part: { word: 'Part', label: 'Part', plural: 'Parts', colour: 1 },
    tool: { word: 'Tool', label: 'Tool', plural: 'Tools', colour: 3 },
    software: { word: 'Software', label: 'Software or file', plural: 'Software and files', colour: 5 },
    prop: { word: 'Prop', label: 'Prop', plural: 'Props', colour: 4 },
    wardrobe: { word: 'Wardrobe', label: 'Wardrobe', plural: 'Wardrobe', colour: 8 },
    vehicle: { word: 'Vehicle', label: 'Vehicle', plural: 'Vehicles', colour: 2 },
    animal: { word: 'Animal', label: 'Animal', plural: 'Animals', colour: 7 },
    set: { word: 'Set', label: 'Set piece', plural: 'Set', colour: 6 },
};

// The kinds each writing style offers, in menu order
const TAG_STYLE_KINDS = {
    youtube: ['part', 'tool', 'software', 'prop'],
    film: ['prop', 'wardrobe', 'vehicle', 'animal', 'set'],
};

const TAG_LINE = /^\/\/\s*(parts?|props?|tools?|software|wardrobe|vehicles?|animals?|set)\s*:\s*(.*)$/i;
const TAG_NAME_MAX = 80;

// A project's own categories (issue 362): a name and one of the eight colours
// each. Their lines start with the name, "// Camera gear: overhead rig", and
// their kind is "own:" and the name in lower case. A project can also show a
// built-in kind its writing style leaves out, and hide one it does not use.
const TAG_OWN_LINE = /^\/\/\s*([^:/]{1,40}?)\s*:\s*(.*)$/;
const TAG_OWN_PREFIX = 'own:';
// The breakdown's name for each kind's group, which is how the project stores what it shows and hides
const TAG_KIND_GROUPS = {
    part: 'parts', tool: 'tools', software: 'software', prop: 'props',
    wardrobe: 'wardrobe', vehicle: 'vehicles', animal: 'animals', set: 'set',
};

let tagCategories = { own: [], show: [], hide: [] };
let tagCategoriesFrom = null; // the project's stored choices the categories were last read from

// Sets the project's categories: { own: [{ name, colour }], show: [group], hide: [group or "own:key"] }
function setTagCategories(choices) {
    const own = [];
    for (const category of (choices && choices.own) || []) {
        const name = String((category && category.name) || '').replace(/\s+/g, ' ').trim();
        if (!name || own.some(other => tagKey(other.name) === tagKey(name))) continue;
        own.push({ name, colour: Math.min(8, Math.max(1, Number(category.colour) || 1)) });
    }
    tagCategories = { own, show: [...((choices && choices.show) || [])], hide: [...((choices && choices.hide) || [])] };
    return tagCategories;
}

// The categories now: on the project page, read again whenever the project's choices are replaced
function tagCategoriesNow() {
    if (typeof storyboard !== 'undefined' && storyboard && storyboard.breakdown_choices !== tagCategoriesFrom) {
        tagCategoriesFrom = storyboard.breakdown_choices;
        setTagCategories(tagCategoriesFrom);
    }
    return tagCategories;
}

function tagOwnKind(name) {
    return TAG_OWN_PREFIX + tagKey(name);
}

// What a kind is called and its colour, for built-in kinds and the project's own; null for neither
function tagKindInfo(kind) {
    if (TAG_KINDS[kind]) return TAG_KINDS[kind];
    const own = tagCategoriesNow().own.find(category => tagOwnKind(category.name) === kind);
    return own ? { word: own.name, label: own.name, plural: own.name, colour: own.colour, own: true } : null;
}

// The end of a kind's CSS class: its own for a built-in kind, its colour for one of the project's
function tagClass(kind) {
    const info = tagKindInfo(kind);
    return info && info.own ? `c${info.colour}` : kind;
}

// The key the project stores for a kind when it shows or hides it
function tagStoredKey(kind) {
    return TAG_KIND_GROUPS[kind] || kind;
}

function tagKindHidden(kind, style) {
    const { show, hide } = tagCategoriesNow();
    const key = tagStoredKey(kind);
    if (hide.includes(key)) return true;
    if (!TAG_KINDS[kind]) return false;
    return !(TAG_STYLE_KINDS[style] || TAG_STYLE_KINDS.film).includes(kind) && !show.includes(key);
}

function tagKindOfWord(word) {
    const lower = word.toLowerCase();
    return TAG_KINDS[lower] ? lower : lower.replace(/s$/, '');
}

function tagKey(name) {
    return String(name || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

// The pieces of a tag line's text, each { name, from, to } with offsets into the text.
// A part is one name, with any link after it left off; the others list names
// with commas, and "x2" or "2 x" beside a name is how many, not part of it.
function tagNamesIn(kind, text) {
    const pieces = [];
    const add = (from, raw) => {
        const lead = raw.length - raw.trimStart().length;
        let name = raw.trim();
        let start = from + lead;
        if (kind === 'part') {
            name = name.replace(/\[([^\]\n]+)\]\((?:https?:\/\/)[^)\s]+\)/g, '$1').split(/\s+[-–—]\s+https?:\/\//)[0]
                .replace(/\s*https?:\/\/\S+\s*$/, '').trim();
        } else {
            const before = name.match(/^\d{1,3}\s*[x×]\s+/i);
            if (before) { name = name.slice(before[0].length); start += before[0].length; }
            name = name.replace(/(?:\s+|\s*\()[x×]\s*\d{1,3}\s*\)?$/i, '').trim();
        }
        if (!name) return;
        const at = text.indexOf(name, start);
        pieces.push({ name, from: at === -1 ? start : at, to: (at === -1 ? start : at) + name.length });
    };
    if (kind === 'part') add(0, text);
    else {
        let from = 0;
        for (const piece of text.split(',')) { add(from, piece); from += piece.length + 1; }
    }
    return pieces;
}

// A line read as a tag line: { kind, word, names: [{ name, from, to }] } with
// offsets into the line, or null
function readTagLine(line) {
    let match = line.trim().match(TAG_LINE);
    let kind = match ? tagKindOfWord(match[1]) : null;
    if (!match) {
        match = line.trim().match(TAG_OWN_LINE);
        kind = match ? tagOwnKind(match[1]) : null;
        if (!match || !tagKindInfo(kind)) return null;
    }
    const textStart = line.length - line.trimStart().length + match[0].length - match[2].length;
    return {
        kind,
        word: match[1],
        names: tagNamesIn(kind, match[2]).map(piece => ({ name: piece.name, from: textStart + piece.from, to: textStart + piece.to })),
    };
}

// The shots of a script as line ranges: [{ label: "2.1", start, end }] where
// `start` is the "!" line and `end` is past the shot's last line
function tagShots(lines) {
    const shots = [];
    let sectionNumber = 0;
    let shotNumber = 0;
    const close = (at) => { if (shots.length && shots[shots.length - 1].end === null) shots[shots.length - 1].end = at; };
    lines.forEach((raw, index) => {
        const line = raw.trim();
        if (line.startsWith('###')) {
            close(index);
            sectionNumber += 1;
            shotNumber = 0;
        } else if (line.startsWith('!') && line.length > 1) {
            close(index);
            shotNumber += 1;
            shots.push({ label: `${Math.max(sectionNumber, 1)}.${shotNumber}`, start: index, end: null });
        }
    });
    close(lines.length);
    return shots;
}

function scriptLines(text) {
    return String(text || '').replace(/\r\n/g, '\n').split('\n');
}

// Every tag in a script: [{ name, kind, shot, line }]
function scriptTags(text) {
    const lines = scriptLines(text);
    const shots = tagShots(lines);
    const tags = [];
    lines.forEach((raw, index) => {
        const read = readTagLine(raw);
        if (!read) return;
        const shot = shots.find(s => index > s.start && index < s.end);
        for (const piece of read.names) tags.push({ name: piece.name, kind: read.kind, shot: shot ? shot.label : '', line: index });
    });
    return tags;
}

function escapeTagRegex(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Ways a tagged name is written in the script: "servo" also as "servos", "SG90 servos" also as "SG90 servo"
function tagNameForms(key) {
    const forms = [key, `${key}s`, `${key}es`];
    if (key.endsWith('s') && key.length > 3 && !key.endsWith('ss')) forms.push(key.slice(0, -1));
    return forms;
}

// Where to tint: [{ from, to, tag: kind, name }] with offsets into the text.
// The names in tag lines, and every place the action and dialogue say one.
// A longer name wins over a shorter one inside it.
function tagMarks(text) {
    const source = String(text || '');
    const lines = source.split('\n');
    const kinds = new Map();   // a way of writing a name -> { kind, name }
    for (const raw of lines) {
        const read = readTagLine(raw.replace(/\r$/, ''));
        if (!read) continue;
        for (const piece of read.names) {
            for (const form of tagNameForms(tagKey(piece.name))) {
                if (!kinds.has(form)) kinds.set(form, { kind: read.kind, name: piece.name });
            }
        }
    }
    if (!kinds.size) return [];
    const forms = [...kinds.keys()].sort((a, b) => b.length - a.length).map(form => escapeTagRegex(form).replace(/ /g, '\\s+'));
    const finder = new RegExp(`(?<![\\w-])(?:${forms.join('|')})(?![\\w-])`, 'gi');
    const marks = [];
    let offset = 0;
    for (const raw of lines) {
        const line = raw.replace(/\r$/, '');
        const trimmed = line.trim();
        const read = readTagLine(line);
        if (read) {
            for (const piece of read.names) marks.push({ from: offset + piece.from, to: offset + piece.to, tag: read.kind, name: piece.name });
        } else if (taggableLine(trimmed)) {
            for (const match of line.matchAll(finder)) {
                const known = kinds.get(tagKey(match[0]));
                if (known) marks.push({ from: offset + match.index, to: offset + match.index + match[0].length, tag: known.kind, name: known.name });
            }
        }
        offset += raw.length + 1;
    }
    return marks;
}

// A line whose words can be props, parts or sets: action, dialogue and
// parentheticals. Headings, shot lines, shot titles, character cues,
// transitions, separators and comments name the script's own structure (#581)
function taggableLine(line) {
    const trimmed = String(line || '').trim();
    if (!trimmed || trimmed === '---') return false;
    if (trimmed.startsWith('!') && trimmed.length > 1) return false;
    return !['//', '#', '@', '>>'].some(start => trimmed.startsWith(start));
}

// The tinted name at a place in the text, or null
function tagAt(text, offset, marks = tagMarks(text)) {
    return marks.find(mark => offset >= mark.from && offset <= mark.to) || null;
}

function lineIndexAt(text, offset) {
    return String(text || '').slice(0, offset).split('\n').length - 1;
}

// The word the caret is in, as { from, to }, or null between words
function wordAt(text, offset) {
    const source = String(text || '');
    let from = offset;
    let to = offset;
    while (from > 0 && /[\w.'-]/.test(source[from - 1])) from--;
    while (to < source.length && /[\w'-]/.test(source[to])) to++;
    return to > from ? { from, to } : null;
}

// Selected words as a name to tag: one line, trimmed, punctuation at the ends left off
function tagNameFrom(selected) {
    const name = String(selected || '').replace(/\s+/g, ' ').trim().replace(/^[\s"'“”‘’(.,;:!?-]+|[\s"'“”‘’).,;:!?-]+$/g, '');
    if (!name || name.length > TAG_NAME_MAX || /[\n,]/.test(name) || /\n/.test(String(selected).trim()) || name.startsWith('//')) return '';
    return name;
}

/**
 * The script with `name` tagged as `kind` in the shot at `offset`.
 * The line goes after the shot's last words. A name the shot already tags as
 * another kind is moved to this one. Returns { text, name, shot }, or
 * { error } when there is no shot there, or null when nothing would change.
 */
function addTag(text, offset, name, kind) {
    const lines = scriptLines(text);
    const at = lineIndexAt(text, offset);
    const shot = tagShots(lines).find(s => at >= s.start && at < s.end);
    if (!shot) return { error: 'no-shot' };
    const key = tagKey(name);
    let same = false;
    for (let index = shot.end - 1; index > shot.start; index--) {
        const read = readTagLine(lines[index]);
        if (!read || !read.names.some(piece => tagKey(piece.name) === key)) continue;
        if (read.kind === kind) { same = true; continue; }
        const kept = read.names.filter(piece => tagKey(piece.name) !== key);
        if (kept.length) lines[index] = withoutTagName(lines[index], read, key);
        else lines.splice(index, 1);
        shot.end -= kept.length ? 0 : 1;
    }
    if (same) return null;
    let insertAt = shot.end;
    while (insertAt > shot.start + 1 && !lines[insertAt - 1].trim()) insertAt--;
    lines.splice(insertAt, 0, `// ${tagKindInfo(kind).word}: ${name}`);
    return { text: lines.join('\n'), name, shot: shot.label };
}

// The shots whose action or dialogue says `name` (in any of its forms):
// [{ label, offset }], the offset being its first mention in that shot
function tagMentionShots(text, name) {
    const source = String(text || '').replace(/\r\n/g, '\n');
    const lines = source.split('\n');
    const shots = tagShots(lines);
    const forms = tagNameForms(tagKey(name)).sort((a, b) => b.length - a.length).map(form => escapeTagRegex(form).replace(/ /g, '\\s+'));
    const finder = new RegExp(`(?<![\\w-])(?:${forms.join('|')})(?![\\w-])`, 'i');
    const found = [];
    let offset = 0;
    lines.forEach((line, index) => {
        const match = taggableLine(line) ? finder.exec(line) : null;
        const shot = match && shots.find(s => index > s.start && index < s.end);
        if (shot && !found.some(f => f.label === shot.label)) found.push({ label: shot.label, offset: offset + match.index });
        offset += line.length + 1;
    });
    return found;
}

/**
 * The script with `name` tagged as `kind` in every shot that mentions it, and
 * in the shot at `offset`. Returns { text, name, shots } with the shots that
 * gained a line, or { error } when there is no shot at `offset`.
 */
function addTagEverywhere(text, offset, name, kind) {
    const here = addTag(text, offset, name, kind);
    if (here && here.error) return here;
    const places = tagMentionShots(text, name).map(f => f.offset);
    places.push(offset);
    // From the end back, so each new line leaves the places before it where they were
    const byShot = new Map();
    const shots = tagShots(scriptLines(text));
    for (const at of places) {
        const line = lineIndexAt(text, at);
        const shot = shots.find(s => line >= s.start && line < s.end);
        if (shot && !byShot.has(shot.label)) byShot.set(shot.label, at);
    }
    let result = String(text);
    const tagged = [];
    for (const [label, at] of [...byShot].sort((a, b) => b[1] - a[1])) {
        const made = addTag(result, at, name, kind);
        if (made && made.text) {
            result = made.text;
            tagged.unshift(label);
        }
    }
    return { text: result, name, shots: tagged };
}

// A tag line without one of its names, the others left as written
function withoutTagName(line, read, key) {
    const colon = line.indexOf(':');
    const kept = line.slice(colon + 1).split(',').filter((piece) => {
        const names = tagNamesIn(read.kind, piece);
        return !(names.length && tagKey(names[0].name) === key);
    }).map(piece => piece.trim());
    return `${line.slice(0, colon + 1)} ${kept.join(', ')}`;
}

/**
 * The script without the tag for `name`. With an `offset`, only the shot there
 * loses it; a shot that has no such line leaves the script as it is.
 * Without one, every shot loses it. Returns { text, removed, shots }.
 */
function removeTag(text, name, offset = null) {
    const lines = scriptLines(text);
    const shots = tagShots(lines);
    const key = tagKey(name);
    const here = offset === null ? null : shots.find(s => lineIndexAt(text, offset) >= s.start && lineIndexAt(text, offset) < s.end);
    if (offset !== null && !here) return { text: lines.join('\n'), removed: 0, shots: [] };
    const out = [];
    const touched = [];
    let removed = 0;
    lines.forEach((raw, index) => {
        const read = readTagLine(raw);
        const inRange = !here || (index > here.start && index < here.end);
        if (!read || !inRange || !read.names.some(piece => tagKey(piece.name) === key)) { out.push(raw); return; }
        removed += 1;
        const shot = shots.find(s => index > s.start && index < s.end);
        if (shot && !touched.includes(shot.label)) touched.push(shot.label);
        if (read.names.length > 1) out.push(withoutTagName(raw, read, key));
    });
    return { text: out.join('\n'), removed, shots: touched };
}

// The shots that tag a name, as labels
function shotsTagging(text, name) {
    const key = tagKey(name);
    return [...new Set(scriptTags(text).filter(tag => tagKey(tag.name) === key && tag.shot).map(tag => tag.shot))];
}

// The kinds a script uses, in the order the legend shows them: the style's own first
function tagKindsInUse(text, style) {
    const used = new Set(scriptTags(text).map(tag => tag.kind));
    const order = [...(TAG_STYLE_KINDS[style] || TAG_STYLE_KINDS.film), ...Object.keys(TAG_KINDS),
        ...tagCategoriesNow().own.map(category => tagOwnKind(category.name))];
    return [...new Set(order)].filter(kind => used.has(kind));
}

if (typeof module !== 'undefined') {
    module.exports = {
        TAG_KINDS, TAG_STYLE_KINDS, readTagLine, scriptTags, tagMarks, tagAt, wordAt, tagNameFrom,
        addTag, addTagEverywhere, tagMentionShots, removeTag, shotsTagging, tagKindsInUse, taggableLine,
        setTagCategories, tagCategoriesNow, tagOwnKind, tagKindInfo, tagClass, tagKindHidden, tagStoredKey,
        tagKey, scriptLines,
    };
}

// ---------------------------------------------------------------------------
// On the project page
// ---------------------------------------------------------------------------

const TAGS_PREF_KEY = 'filmcolab.tags';

function tagTintsOn() {
    try {
        return localStorage.getItem(TAGS_PREF_KEY) !== 'off';
    } catch {
        return true;
    }
}

// The marks the highlighter draws, or none when the tints are switched off
function scriptTagMarks(text) {
    return tagTintsOn() ? tagMarks(text) : [];
}

function setTagTints(on) {
    try {
        localStorage.setItem(TAGS_PREF_KEY, on ? 'on' : 'off');
    } catch {
        // No storage: the switch lasts until the page is left
    }
    if (typeof updateHighlight === 'function') updateHighlight();
    renderTagLegend();
}

// The Tags switch and a dot for each kind the script uses
function renderTagLegend() {
    const toggle = document.getElementById('tags-toggle');
    const legend = document.getElementById('tag-legend');
    const editor = document.getElementById('markdown-editor');
    if (!toggle || !legend || !editor) return;
    const on = tagTintsOn();
    const kinds = tagKindsInUse(editor.value, typeof writingStyle === 'function' ? writingStyle() : 'film');
    toggle.hidden = !kinds.length;
    toggle.setAttribute('aria-pressed', String(on));
    legend.hidden = !on || !kinds.length;
    legend.innerHTML = kinds.map(kind =>
        `<span class="tag-legend-item"><span class="tag-dot tag-dot-${tagClass(kind)}" aria-hidden="true"></span>${escapeTagHtml(tagKindInfo(kind).plural)}</span>`).join('');
    const categories = document.getElementById('tag-categories-button');
    if (categories) categories.hidden = !kinds.length || (typeof isViewOnlyProject === 'function' && isViewOnlyProject(typeof storyboard !== 'undefined' ? storyboard : null));
}

function escapeTagHtml(text) {
    return String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// The menu's code is fetched the first time it is needed, so the project page
// does not pay for it on every visit
let tagMenuLoading = null;
function loadTagMenu() {
    if (typeof initTagMenu === 'function') return Promise.resolve();
    if (!tagMenuLoading) {
        tagMenuLoading = new Promise((resolve, reject) => {
            const own = document.querySelector('script[src*="/js/script_tags.js"]');
            const script = document.createElement('script');
            script.src = own ? own.src.replace('/js/script_tags.js', '/js/script_tags_menu.js') : '/static/js/script_tags_menu.js';
            script.onload = resolve;
            script.onerror = () => reject(new Error('The tag menu did not load'));
            document.head.append(script);
        }).catch((error) => {
            tagMenuLoading = null; // let the next ask try again
            throw error;
        });
    }
    return tagMenuLoading;
}

function initScriptTags() {
    const editor = document.getElementById('markdown-editor');
    if (!editor || editor.dataset.tags) return;
    editor.dataset.tags = 'ready';
    editor.addEventListener('input', renderTagLegend);
    document.getElementById('tags-toggle')?.addEventListener('click', () => setTagTints(!tagTintsOn()));
    document.getElementById('tag-categories-button')?.addEventListener('click', (event) => {
        const button = event.currentTarget;
        loadTagMenu().then(() => { initTagMenu(); toggleTagCategories(button); }).catch(error => console.error(error));
    });
    renderTagLegend();
    if (typeof initTagMenu === 'function') {
        initTagMenu();
        return;
    }
    // Selecting words, or Alt+T, brings the menu in; it then listens for itself
    const bring = (event) => {
        const shortcut = event.type === 'keydown';
        if (shortcut && !(event.altKey && !event.ctrlKey && !event.metaKey && event.code === 'KeyT')) return;
        if (!shortcut && editor.selectionStart === editor.selectionEnd) return;
        if (shortcut) event.preventDefault();
        for (const type of ['select', 'mouseup', 'keydown']) editor.removeEventListener(type, bring);
        loadTagMenu().then(() => {
            initTagMenu();
            if (shortcut) openTagMenu();
            else updateTagChip();
        }).catch((error) => {
            console.error(error);
            for (const type of ['select', 'mouseup', 'keydown']) editor.addEventListener(type, bring);
        });
    };
    for (const type of ['select', 'mouseup', 'keydown']) editor.addEventListener(type, bring);
}

if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', initScriptTags);
