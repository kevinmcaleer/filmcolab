// Escape HTML
// Status bar
function updateStatusBar(warnings, errors) {
    const bar = document.getElementById('status-bar');
    const text = document.getElementById('status-bar-text');
    if (!bar || !text) return;

    bar.classList.remove('has-warnings', 'has-errors', 'has-messages');
    // The section and shot counts sit with the other stats on the right, so
    // the left of the line stays for the buttons and any warning
    const counts = document.getElementById('script-counts');
    if (counts) counts.textContent = '';
    text.textContent = '';
    const action = document.getElementById('status-bar-action');
    const editor = document.getElementById('markdown-editor');
    const hint = editor ? sceneHint(editor.value) : null;
    if (action) action.hidden = !(hint && hint.canMakeScenes && !(errors && errors.length) && !isViewOnlyProject(storyboard));

    if (errors && errors.length > 0) {
        bar.classList.add('has-errors', 'has-messages');
        text.innerHTML = `<i class="bi bi-x-circle"></i> ${escapeHtml(errors[0])}${errors.length > 1 ? ` (+${errors.length - 1} more)` : ''}`;
    } else if (hint) {
        // Words but no scene heading: say so rather than count an untitled scene (#323)
        bar.classList.add('has-warnings', 'has-messages');
        text.innerHTML = `<i class="bi bi-exclamation-triangle"></i> ${escapeHtml(hint.text)}`;
    } else if (warnings && warnings.length > 0) {
        bar.classList.add('has-warnings', 'has-messages');
        text.innerHTML = `<i class="bi bi-exclamation-triangle"></i> ${escapeHtml(warnings[0])}${warnings.length > 1 ? ` (+${warnings.length - 1} more)` : ''}`;
    } else {
        // No message: the counts go beside the words and time
        const sceneCount = scenes ? scenes.length : 0;
        const shotCount = scenes ? scenes.reduce((sum, s) => sum + (s.shots || []).length, 0) : 0;
        const progress = filmedProgress((scenes || []).flatMap(s => s.shots || []));
        const sceneWord = writingStyle() === 'youtube' ? 'section' : 'scene';
        const summary = `${sceneCount} ${sceneWord}${sceneCount !== 1 ? 's' : ''}, ${shotCount} shot${shotCount !== 1 ? 's' : ''}${progress ? `, ${progress}` : ''}`;
        if (counts) counts.textContent = summary;
        else text.textContent = summary;
    }
    updateScriptStats();
}

// Words, time against the target and the shot or selection you are on (#326)
function updateScriptStats() {
    const editor = document.getElementById('markdown-editor');
    const words = document.getElementById('script-words');
    if (!editor || !words) return;
    const parsedCards = parseMarkdownToScenes(editor.value).cards;
    const totals = scriptTotals(parsedCards);
    words.textContent = countOf(totals.words, 'word');
    const time = document.getElementById('script-time');
    const progress = targetProgress(totals.seconds, storyboard?.target_seconds);
    time.textContent = progress.text;
    time.classList.toggle('is-over', progress.over);
    document.getElementById('script-focus').textContent =
        focusStat(editor.value, parsedCards, editor.selectionStart, editor.selectionEnd);
}

let scriptStatsFrame = null;
function scheduleScriptStats() {
    if (scriptStatsFrame !== null) return;
    scriptStatsFrame = requestAnimationFrame(() => {
        scriptStatsFrame = null;
        updateScriptStats();
    });
}

// Saved, Saving…, Not saved, retrying, or offline (#326)
let scriptSaveState = 'saved';
function setScriptSaveState(state) {
    scriptSaveState = state;
    const bar = document.getElementById('bar-save-state');
    if (bar) {
        bar.dataset.state = state;
        bar.lastElementChild.textContent = saveStateText(state);
    }
    const el = document.getElementById('script-save-state');
    if (!el) return;
    el.textContent = saveStateText(state);
    el.dataset.state = state;
}

// Turns plain `#` headings into scenes and paragraphs into shots, as one
// change Undo takes back (#323)
function makeScenesFromScriptHeadings() {
    const editor = document.getElementById('markdown-editor');
    if (!editor || isViewOnlyProject(storyboard)) return;
    const made = makeScenesFromHeadings(editor.value);
    if (!made) return;
    replaceScriptText(editor, made.markdown);
    showFlashMessage(`Made ${countOf(made.scenes, 'scene')} and ${countOf(made.shots, 'shot')} from your headings. Undo puts the text back.`, 'success');
}

function escapeHtml(text) {
    // Escape quotes too: results are also interpolated into attribute values
    return String(text ?? '').replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
}

// Render user-supplied markdown to sanitized HTML (marked does not sanitize)
function renderMarkdown(markdown) {
    return DOMPurify.sanitize(marked.parse(markdown));
}

const DEFAULT_SHOT_MARKER = '! SHOT';
let isInsertingShotMarkers = false; // markers being added; their input events are not edits

// Lines that already open a shot or end the scene, so no marker is needed before them
function isShotOrSceneBoundary(trimmed) {
    return trimmed.startsWith('!') || trimmed.startsWith('##') || trimmed === '---';
}

/**
 * Insert a `! SHOT` marker wherever text would otherwise belong to no shot:
 *
 * - after every `###` scene heading that is followed directly by content.
 *   Blank lines and `//` comments are looked past when deciding, but the
 *   marker goes directly after the heading (before any comments) so the shot
 *   owns them, as cardsToMarkdown places `// Duration` inside the shot.
 *   Headings followed by a shot (`!`), shot title (`##`), separator (`---`),
 *   another heading or nothing are left alone.
 * - before text that no shot is open for: text above the first heading, after
 *   a `---` separator, or after a scene heading's shot title (issue 323), so
 *   plainly written scripts still give a scene, a shot and teleprompter text.
 *
 * With looseText false, only the first rule applies (for pasted text).
 *
 * Returns the fixed markdown and the insertions as {at, text}, where `at` is
 * an offset in the original markdown.
 */
function insertMissingShotMarkers(markdown, { looseText = true } = {}) {
    const lines = markdown.split('\n');
    const insertions = [];
    let lineStart = 0;
    let inShot = false;

    lines.forEach((line, i) => {
        const lineEnd = lineStart + line.length;
        const trimmed = line.trim();
        if (trimmed.startsWith('###')) {
            inShot = false;
            let next = i + 1;
            while (next < lines.length && (!lines[next].trim() || lines[next].trim().startsWith('//'))) {
                next++;
            }
            if (next < lines.length && !isShotOrSceneBoundary(lines[next].trim())) {
                // Keep one blank line either side of the marker
                const followedByBlank = i + 1 < lines.length && !lines[i + 1].trim();
                const text = `\n\n${DEFAULT_SHOT_MARKER}${followedByBlank ? '' : '\n'}`;
                insertions.push({ at: lineEnd, text });
                inShot = true;
            }
        } else if (trimmed.startsWith('!') && trimmed.length > 1) {
            inShot = true;
        } else if (trimmed === '---') {
            inShot = false;
        } else if (looseText && trimmed && !trimmed.startsWith('//') && !trimmed.startsWith('##') && !inShot) {
            insertions.push({ at: lineStart, text: `${DEFAULT_SHOT_MARKER}\n\n` });
            inShot = true;
        }
        lineStart = lineEnd + 1;
    });

    let fixed = markdown;
    for (const { at, text } of [...insertions].reverse()) {
        fixed = fixed.slice(0, at) + text + fixed.slice(at);
    }
    return { markdown: fixed, insertions };
}

// Insert text into the focused editor through the browser's editing commands,
// so the change joins the undo stack (and fires `input`). Falls back to
// setRangeText, which fires nothing, when unsupported or the editor lost focus.
// Returns true when the browser fired `input` itself.
function insertEditorText(editor, start, end, text) {
    editor.setSelectionRange(start, end);
    if (document.activeElement === editor) {
        try {
            if (document.execCommand('insertText', false, text)) return true;
        } catch (e) {
            // execCommand is unsupported here; use the fallback
        }
    }
    editor.setRangeText(text, start, end, 'end');
    return false;
}

// Add missing shot markers to the editor in place, keeping the caret on the same character
function fixMissingShotMarkers(editor) {
    const { insertions } = insertMissingShotMarkers(editor.value);
    if (insertions.length === 0) return false;

    const caret = editor.selectionStart;
    const shift = insertions
        .filter(({ at }) => at < caret)
        .reduce((sum, { text }) => sum + text.length, 0);

    // Insert from the end so earlier offsets stay valid; these are not user typing
    isInsertingShotMarkers = true;
    for (const { at, text } of [...insertions].reverse()) {
        insertEditorText(editor, at, at, text);
    }
    isInsertingShotMarkers = false;
    // Undo takes the markers back with the typing (a no-op when `input` recorded them)
    noteScriptEdit(editor);
    // The draft kept on this device matches what is about to be saved
    if (readScriptDraft(storyboardId) !== null) saveScriptDraft(storyboardId, editor.value);
    editor.setSelectionRange(caret + shift, caret + shift);
    updateHighlight();
    return true;
}

// Paste with missing shot markers already added, as one undoable edit
function handleEditorPaste(e) {
    const pasted = e.clipboardData ? e.clipboardData.getData('text') : '';
    // Pasted text lands inside the script, so only its own scene headings are looked at
    const { markdown: fixed, insertions } = insertMissingShotMarkers(pasted, { looseText: false });
    if (insertions.length === 0) return;

    e.preventDefault();
    const editor = e.target;
    if (!insertEditorText(editor, editor.selectionStart, editor.selectionEnd, fixed)) {
        editor.dispatchEvent(new Event('input', { bubbles: true }));
    }
}

// Syntax highlight the markdown content, with marks over commented passages
// ({ id, from, to, active } in script offsets; see comment_pins.js).
//
// With `quiet`, the script reads like a page while it is still edited as
// text: the ###, !, ##, @ and brackets that mark each line go see-through and
// their room draws a section number, a camera, a corner or nothing, and ---
// becomes a rule. The lines in `rawLines` ({ from, to }, the caret's or the
// selection's) show their markdown, to be edited. Every character stays in
// the layer at its own width, or the caret would drift from the text.
function highlightMarkdown(text, marks = [], { quiet = false, rawLines = null } = {}) {
    // Process line by line with state tracking
    let needsShotMarker = false; // true after a ### scene heading, until a ! shot marker
    let inDialogue = false; // true under a @ cue, until a blank line or another element
    let section = 0;
    let beatCount = 0;
    let lineStart = 0;

    // A line drawn as a label keeps no wavy line under a misspelt word: the
    // label is drawn over the line's own characters, which stay unseen
    const steadyMarks = marks.filter(m => !m.spelling);
    const sectionBeats = quiet ? scriptSectionBeats(text) : [];
    const pairs = quiet ? scriptBeatPairs(text) : { sections: new Map(), beats: new Set() };
    const html = text.split('\n').map((raw, index) => {
        const at = lineStart;
        const line = markedLineHtml(raw, at, marks);
        lineStart += raw.length + 1;
        const trimmed = raw.trim();
        const hush = quiet && !(rawLines && index >= rawLines.from && index <= rawLines.to);
        // The line from character `from` on, with its marks
        const rest = (from) => markedLineHtml(raw.slice(from), at + from, marks);
        const marker = (from, to, extra = '') => `<span class="hl-marker${extra}">${escapeScriptHtml(raw.slice(from, to))}</span>`;
        const prefix = (pattern) => (pattern.exec(raw) || [''])[0].length;
        // A quiet line drawn from the left edge: its own characters stay, unseen,
        // and `label` is drawn over them, with any icon in the margin, so every
        // line's words start in one column. A line with a pin or a tag in it
        // keeps its characters on show, or the mark would be lost.
        const steady = steadyMarks.length === marks.length ? line : markedLineHtml(raw, at, steadyMarks);
        const drawn = (classes, label, attributes = '') => steady.includes('<') ? null
            : `<span class="${classes} hl-drawn" data-label="${escapeScriptAttribute(label)}"${attributes}>${steady}</span>`;

        // Scene headings (###)
        if (trimmed.startsWith('###')) {
            needsShotMarker = true;
            inDialogue = false;
            section++;
            if (!hush) return `<span class="hl-scene">${line}</span>`;
            const k = prefix(/^\s*###\s*/);
            // Only beats are numbered: a section named after the beat next to
            // it carries that beat's number, and any other a dot in its colour
            const paired = pairs.sections.get(index);
            const beat = paired === undefined ? sectionBeats[section - 1] : paired;
            const quietScene = drawn(`hl-scene hl-quiet-scene${paired ? '' : ' hl-no-number'}${beat ? ` has-beat ${scriptBeatClass(beat)}` : ''}`,
                raw.slice(k).trim(), ` data-number="${paired || ''}"`);
            if (quietScene) return quietScene;
            return `<span class="hl-scene"><span class="hl-marker hl-scene-number" data-number="${section}">`
                + `${escapeScriptHtml(raw.slice(0, k))}</span>${rest(k)}</span>`;
        }

        // Shot markers (!)
        if (trimmed.startsWith('!') && trimmed.length > 1) {
            needsShotMarker = false;
            inDialogue = false;
            if (!hush) return `<span class="hl-shot">${line}</span>`;
            const k = prefix(/^\s*!\s*/);
            const quietShot = drawn('hl-shot hl-quiet-shot', raw.slice(k).trim());
            if (quietShot) return quietShot;
            return `<span class="hl-shot">${marker(0, k, ' hl-shot-mark')}<span class="hl-shot-name">${rest(k)}</span></span>`;
        }

        // Shot titles (##)
        if (trimmed.startsWith('##') && !trimmed.startsWith('###')) {
            inDialogue = false;
            if (!hush) return `<span class="hl-shot-title">${line}</span>`;
            const k = prefix(/^\s*##\s*/);
            const quietTitle = drawn('hl-shot-title hl-quiet-title', raw.slice(k).trim());
            if (quietTitle) return quietTitle;
            return `<span class="hl-shot-title hl-quiet-title">${marker(0, k, ' hl-title-mark')}${rest(k)}</span>`;
        }

        // Separators (---)
        if (trimmed === '---') {
            needsShotMarker = false;
            inDialogue = false;
            return `<span class="hl-separator${hush ? ' hl-rule' : ''}">${line}</span>`;
        }

        // Comments (//)
        // A story beat (story_beats.js) is not a note. Away from the caret it
        // reads as its number in the story shape and its name, from the left
        // edge (issue: beat chips); the line's own characters stay, unseen,
        // so the caret and the other layers keep their places.
        if (trimmed.startsWith('//')) {
            const beat = /^(\s*\/\/\s*beats?\s*:\s*)(.*?)(\s*)$/i.exec(raw);
            if (!beat) return `<span class="hl-comment">${line}</span>`;
            beatCount++;
            // Its section carries its number already: the line reads as a
            // small label under it, never as a blank line
            if (hush && pairs.beats.has(index)) {
                const number = scriptBeatNumber(beat[2], beatCount);
                const label = drawn(`hl-comment hl-beat hl-merged beat-label ${scriptBeatClass(number)}`, `Story beat · ${beat[2]}`);
                if (label) return label;
            }
            if (hush && beat[2]) {
                const number = scriptBeatNumber(beat[2], beatCount);
                const chip = drawn(`hl-comment hl-beat beat-chip ${scriptBeatClass(number)}`,
                    beat[2], ` data-number="${number || ''}"`);
                if (chip) return chip;
            }
            // A comment pin or a tag inside the line keeps its own marks
            if (line.includes('<') || !beat[2]) return `<span class="hl-comment hl-beat">${line}</span>`;
            return `<span class="hl-comment hl-beat"><span class="hl-beat-mark">${escapeScriptHtml(beat[1])}</span>`
                + `<span class="hl-beat-name">${escapeScriptHtml(beat[2])}</span>${beat[3]}</span>`;
        }

        if (!trimmed) inDialogue = false;

        // Content after a scene heading without a shot marker
        if (needsShotMarker && trimmed.length > 0)
            return `<span class="hl-error">${line}</span>`;

        // Parentheticals: a whole line in brackets, such as (to camera)
        if (trimmed.startsWith('(') && trimmed.endsWith(')')) {
            if (!hush) return `<span class="hl-parenthetical">${line}</span>`;
            const quietAside = drawn('hl-parenthetical', trimmed.slice(1, -1).trim());
            if (quietAside) return quietAside;
            const open = raw.indexOf('(');
            const close = raw.lastIndexOf(')');
            return `<span class="hl-parenthetical">${escapeScriptHtml(raw.slice(0, open))}${marker(open, open + 1)}`
                + `${markedLineHtml(raw.slice(open + 1, close), at + open + 1, marks)}${marker(close, close + 1)}`
                + `${escapeScriptHtml(raw.slice(close + 1))}</span>`;
        }

        // A character cue (@KEV) starts their dialogue, which runs to a blank
        // line, as script_parser.py reads it
        if (trimmed.startsWith('@') && trimmed.length > 1) inDialogue = true;
        if (quiet && trimmed.startsWith('@')) {
            if (!hush) return `<span class="hl-character">${line}</span>`;
            const k = raw.indexOf('@') + 1;
            const quietCue = drawn('hl-character hl-cue', raw.slice(k).trim());
            if (quietCue) return quietCue;
            return `<span class="hl-character hl-cue">${escapeScriptHtml(raw.slice(0, k - 1))}${marker(k - 1, k)}${rest(k)}</span>`;
        }

        // Highlight @mentions inline
        const mentioned = line.includes('@')
            ? line.replace(/@(\w+)/g, '<span class="hl-character">@$1</span>')
            : line;
        if (!trimmed || trimmed.startsWith('@')) return mentioned;
        // What a character says reads in full ink; any other line is action,
        // what is seen, a little greyer, as the screenplay sets the two apart
        return `<span class="${inDialogue ? 'hl-dialogue' : 'hl-action'}">${mentioned}</span>`;
    }).join('\n');

    // Trailing newline to keep highlight div height matched
    return html + '\n';
}

// A beat's number in the chosen story shape, as the outline's Story tab
// numbers it (story_beats.js, once loaded; 0 for a beat the shape doesn't
// have), or else its place among the script's beats
function scriptBeatNumber(name, place) {
    return typeof storyBeatNumber === 'function' ? storyBeatNumber(name) : place;
}

// The colour class the outline's Story tab gives a beat's number
function scriptBeatClass(number) {
    return `beat-c${number ? ((number - 1) % 8) + 1 : 0}`;
}

// A shot's ## name under its type (blank lines between or not), drawn on
// the type's row away from the caret: shot line -> name line
function scriptFolds(text) {
    const lines = text.split('\n');
    const titles = new Map();
    lines.forEach((raw, index) => {
        const trimmed = raw.trim();
        if (!trimmed.startsWith('!') || trimmed.length < 2) return;
        let next = index + 1;
        while (next < lines.length && !lines[next].trim()) next += 1;
        if (/^\s*##(?!#)/.test(lines[next] || '')) titles.set(index, next);
    });
    return titles;
}

// Beats written next to a section of the same name ("### Stakes" with
// "// Beat: Stakes" just under or over it, blank lines aside), so the two
// can read as one line: { sections: line -> beat number, beats: lines }
function scriptBeatPairs(text) {
    const lines = text.split('\n');
    const sections = new Map();
    const beats = new Set();
    const name = (value) => value.trim().toLowerCase().replace(/\s+/g, ' ');
    const heading = (index) => {
        const match = index >= 0 && index < lines.length ? /^\s*###\s*(.*)$/.exec(lines[index]) : null;
        return match ? name(match[1]) : null;
    };
    const near = (from, step) => {
        let at = from + step;
        while (at >= 0 && at < lines.length && !lines[at].trim()) at += step;
        return at;
    };
    let place = 0;
    lines.forEach((raw, index) => {
        const beat = /^\s*\/\/\s*beats?\s*:\s*(.*?)\s*$/i.exec(raw);
        if (!beat || !beat[1]) return;
        place += 1;
        const want = name(beat[1]);
        const at = [near(index, -1), near(index, 1)].find((line) => heading(line) === want && !sections.has(line));
        if (at === undefined) return;
        sections.set(at, scriptBeatNumber(beat[1], place));
        beats.add(index);
    });
    return { sections, beats };
}

// Each section's beat number, as the outline's Story tab groups them: the
// first beat written for the section (in it, or just over its heading),
// else the one before it; 0 for none
function scriptSectionBeats(text) {
    const lines = text.split('\n');
    const isHeading = (raw) => raw.trim().startsWith('###');
    const own = [];
    let before = 0; // a beat written before any section
    let section = -1;
    let place = 0;
    lines.forEach((raw, index) => {
        if (isHeading(raw)) {
            section += 1;
            return;
        }
        const beat = /^\s*\/\/\s*beats?\s*:\s*(.*?)\s*$/i.exec(raw);
        if (!beat || !beat[1]) return;
        place += 1;
        let next = index + 1;
        while (next < lines.length && !lines[next].trim()) next += 1;
        // A beat just over a heading is that section's
        const target = next < lines.length && isHeading(lines[next]) ? section + 1 : section;
        if (target < 0) before = scriptBeatNumber(beat[1], place);
        else if (own[target] === undefined) own[target] = scriptBeatNumber(beat[1], place);
    });
    const numbers = [];
    let current = before;
    for (let k = 0; k <= section; k += 1) {
        if (own[k] !== undefined) current = own[k];
        numbers.push(current);
    }
    return numbers;
}

function escapeScriptAttribute(text) {
    return escapeScriptHtml(text).replace(/"/g, '&quot;');
}

// The lines that show their markdown: the caret's, or every line the
// selection touches, while the editor has focus; null otherwise
function scriptRawLines(editor) {
    if (document.activeElement !== editor) return null;
    const lineOf = (offset) => editor.value.slice(0, offset).split('\n').length - 1;
    return { from: lineOf(editor.selectionStart), to: lineOf(editor.selectionEnd) };
}

let drawnRawLines = null;

// Draws the highlight layer under the editor
function drawScriptHighlight(editor, highlight) {
    // Comment pins, the tints on tagged words (issue #361, script_tags.js) and
    // review notes and fact checks (issue #457)
    const tagMarksNow = typeof scriptTagMarks === 'function' ? scriptTagMarks(editor.value) : [];
    const findings = typeof scriptFindingMarks === 'function' ? scriptFindingMarks(editor.value) : [];
    // Misspelt words (script_spelling.js)
    const misspelt = typeof scriptSpellingMarks === 'function' ? scriptSpellingMarks(editor.value) : [];
    // The new script editor draws itself (script_editor_cm.js)
    if (editor.cmView) {
        scriptCmSetMarks(editor, [...scriptCommentMarks(), ...tagMarksNow, ...findings, ...misspelt]);
        return;
    }
    drawnRawLines = scriptRawLines(editor);
    // The playhead's row is drawn in this layer too (updateEditorCueLine): keep it
    const band = highlight.querySelector(':scope > .editor-teleprompter-line');
    highlight.innerHTML = highlightMarkdown(editor.value, [...scriptCommentMarks(), ...tagMarksNow, ...findings, ...misspelt],
        { quiet: true, rawLines: drawnRawLines });
    if (band) highlight.prepend(band);
}

// Draws the layer again for a change outside the text, such as the chosen story shape
function redrawScriptHighlight() {
    const editor = document.getElementById('markdown-editor');
    const highlight = document.getElementById('markdown-highlight');
    if (editor && highlight) drawScriptHighlight(editor, highlight);
}

// The caret moved to another line, or the editor gained or lost focus: the
// line it left goes quiet and the one it reached shows its markdown
function followRawLines() {
    const editor = document.getElementById('markdown-editor');
    const highlight = document.getElementById('markdown-highlight');
    if (!editor || !highlight) return;
    const now = scriptRawLines(editor);
    const same = (a, b) => (a === null || b === null ? a === b : a.from === b.from && a.to === b.to);
    if (same(now, drawnRawLines)) return;
    drawScriptHighlight(editor, highlight);
    if (typeof refreshRemoteCarets === 'function') refreshRemoteCarets();
}

function updateHighlight() {
    const editor = document.getElementById('markdown-editor');
    const highlight = document.getElementById('markdown-highlight');
    if (!editor || !highlight) return;
    trackCommentAnchors(editor.value);
    drawScriptHighlight(editor, highlight);
    if (typeof renderTagLegend === 'function') renderTagLegend();
    // The story cards follow the script once they are open (story_beats.js)
    if (typeof noteStoryCaret === 'function') noteStoryCaret();
    updateEditorCueLine();
    if (typeof noteLiveScriptText === 'function') noteLiveScriptText(editor.value);
    if (typeof refreshRemoteCarets === 'function') refreshRemoteCarets();
}

function syncHighlightScroll() {
    const editor = document.getElementById('markdown-editor');
    const highlight = document.getElementById('markdown-highlight');
    if (!editor || !highlight) return;
    highlight.scrollTop = editor.scrollTop;
    highlight.scrollLeft = editor.scrollLeft;
    // The playhead's row scrolls with the text by itself; the new editor
    // measures lines as they come into view, so its row is placed again
    if (editor.cmView) updateEditorCueLine();
    if (typeof refreshRemoteCarets === 'function') refreshRemoteCarets();
}

// Character names: the storyboard's characters, then any other dialogue cues in the script
function scriptCharacterNames(script = '') {
    const names = new Map();
    const add = (name) => {
        const cue = name.trim().toUpperCase();
        if (cue && !names.has(cue)) names.set(cue, name.trim());
    };
    characters.forEach(c => add(c.name || ''));
    for (const match of script.matchAll(/^@([^(,\n]+)/gm)) add(match[1]);
    return [...names.values()];
}

// The "/" menu's commands: the md2script elements, then dialogue for each character
function scriptSlashCommands() {
    const names = characters.map(c => (c.name || '').trim()).filter(Boolean);
    return [...slashCommandsForStyle(writingStyle()), ...names.map(characterSlashCommand)];
}

// The new script editor (script_editor_cm.js): a switch kept on this device,
// in the project's menu. The editor's files load only where it is on.
const NEW_SCRIPT_EDITOR_KEY = 'filmcolab.newScriptEditor';

function newScriptEditorOn() {
    try {
        return localStorage.getItem(NEW_SCRIPT_EDITOR_KEY) === 'on';
    } catch {
        return false;
    }
}

function toggleNewScriptEditor() {
    try {
        localStorage.setItem(NEW_SCRIPT_EDITOR_KEY, newScriptEditorOn() ? 'off' : 'on');
    } catch {
        return;
    }
    window.location.reload();
}

// The new editor's layout, kept on this device: 'reading' (the markdown,
// quietly drawn) or 'screenplay' (the same markdown laid out like a
// screenplay page). Only the look changes; the script stays as typed.
const SCRIPT_LOOK_KEY = 'filmcolab.scriptLook';

function scriptLook() {
    try {
        return localStorage.getItem(SCRIPT_LOOK_KEY) === 'screenplay' ? 'screenplay' : 'reading';
    } catch {
        return 'reading';
    }
}

function showScriptLook() {
    const screenplay = scriptLook() === 'screenplay';
    const item = document.getElementById('script-look-item');
    if (item) {
        item.hidden = !newScriptEditorOn();
        item.setAttribute('aria-pressed', String(screenplay));
        const tick = item.querySelector('.new-editor-tick');
        if (tick) tick.hidden = !screenplay;
    }
    const host = document.querySelector('.script-cm');
    if (host) host.classList.toggle('sx-screenplay', screenplay);
    const content = host && host.querySelector('.cm-content');
    if (content && content.cmView) content.cmView.requestMeasure();
}

function toggleScriptLook() {
    try {
        localStorage.setItem(SCRIPT_LOOK_KEY, scriptLook() === 'screenplay' ? 'reading' : 'screenplay');
    } catch {
        return;
    }
    showScriptLook();
}

// Swaps the textarea for the new editor where it is switched on; true when it did
async function startNewScriptEditor() {
    const item = document.getElementById('new-script-editor-item');
    if (item) {
        item.setAttribute('aria-pressed', String(newScriptEditorOn()));
        const tick = item.querySelector('.new-editor-tick');
        if (tick) tick.hidden = !newScriptEditorOn();
    }
    showScriptLook();
    if (!newScriptEditorOn()) return false;
    try {
        if (typeof upgradeScriptEditor !== 'function') await fetchPanelFiles(['script_editor_cm.js']);
        const upgraded = await upgradeScriptEditor();
        showScriptLook();
        return upgraded;
    } catch (error) {
        console.warn('The new script editor did not start:', error.message);
        return false;
    }
}

// The "/" and "@" menus, by the id of the textarea they belong to
const slashMenus = {};

// True while the script editor's "/" or "@" menu is showing
function isScriptSlashMenuOpen() {
    const menu = slashMenus['markdown-editor'];
    return Boolean(menu && menu.isOpen());
}

// Add the "/" menu and "@" character list to the script editor and the card editor's script field
function initializeSlashMenus() {
    for (const id of ['markdown-editor', 'card-content']) {
        const textarea = document.getElementById(id);
        if (textarea && !textarea.dataset.slashMenu) {
            slashMenus[id] = attachSlashMenu(textarea, {
                // Picking a command fires `input`, which saves; Escape or leaving the editor does not
                onClose: () => {
                    if (id === 'markdown-editor' && scriptSaveWaitsForMenu) scheduleScriptSave();
                },
                getCommands: scriptSlashCommands,
                getCharacters: () => scriptCharacterNames(textarea.value),
            });
            textarea.dataset.slashMenu = 'on';
        }
    }
}

async function initializeMarkdownEditor() {
    updateHighlight();
    initializeSlashMenus();
    // Tab writes what comes next (#580, script_next.js)
    if (typeof initScriptNext === 'function') initScriptNext();

    const editor = document.getElementById('markdown-editor');
    if (editor) {
        // Track when user is actively editing
        editor.addEventListener('focus', () => {
            isEditingMarkdown = true;
        });

        editor.addEventListener('blur', () => {
            // Keep editing flag true briefly to allow sync to complete
            setTimeout(() => {
                isEditingMarkdown = false;
            }, 1500);
        });

        editor.addEventListener('input', () => {
            if (!applyingServerText) noteScriptEdit(editor);
            if (isInsertingShotMarkers || applyingServerText || isViewOnlyProject(storyboard)) return;
            // Kept on this device first, so a crash or logout loses nothing
            saveScriptDraft(storyboardId, editor.value);
            updateHighlight();
            scheduleScriptRender();
            scheduleScriptSave();
        });

        // Ctrl+Z and Ctrl+Shift+Z (or Ctrl+Y) use the page's own history,
        // which survives other people's changes arriving (#299)
        editor.addEventListener('keydown', (event) => {
            if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
            const key = event.key.toLowerCase();
            const command = key === 'z' ? (event.shiftKey ? 'redo' : 'undo') : (key === 'y' && !event.shiftKey ? 'redo' : null);
            if (!command) return;
            event.preventDefault();
            scriptHistory(command);
        });
        // Undo and Redo from the browser's Edit menu
        editor.addEventListener('beforeinput', (event) => {
            if (event.inputType !== 'historyUndo' && event.inputType !== 'historyRedo') return;
            event.preventDefault();
            scriptHistory(event.inputType === 'historyUndo' ? 'undo' : 'redo');
        });

        editor.addEventListener('paste', handleEditorPaste);
        document.getElementById('status-bar-action')?.addEventListener('click', makeScenesFromScriptHeadings);
        for (const type of ['select', 'keyup', 'mouseup', 'input', 'focus']) {
            editor.addEventListener(type, scheduleScriptStats);
        }
        watchConnectionForScript();
        editor.addEventListener('click', handleEditorClick);
        // The highlighted row follows the caret on keys and taps too (#582)
        editor.addEventListener('keyup', followEditorCaret);
        editor.addEventListener('input', followEditorCaret);
        document.addEventListener('selectionchange', followEditorCaret);
        editor.addEventListener('blur', () => updateEditorCueLine());
        // The caret's line shows its markdown; the rest read quietly
        document.addEventListener('selectionchange', followRawLines);
        editor.addEventListener('focus', followRawLines);
        editor.addEventListener('blur', followRawLines);

        // Sync scroll between editor and highlight backdrop
        editor.addEventListener('scroll', syncHighlightScroll);

        // Ask before leaving with a save still to send
        window.addEventListener('beforeunload', (event) => {
            if (scriptSavePending()) event.preventDefault();
        });

        if (savedScript !== null && !isViewOnlyProject(storyboard)) {
            // Not awaited: the rest of the page starts while the question is open
            offerScriptDraft(storyboardId, savedScript, (text) => replaceScriptText(editor, text));
        }
    }
}

// The storyboard as the editor's text describes it, or null when the text
// has no cards while the project does (it is not saved over them either)
function scenesFromEditor() {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return null;
    const parsed = parseMarkdownToScenes(editor.value);
    if (parsed.cards.length === 0 && cardRecords.length > 0) return null;
    return scenesFromScript(parsed.cards, cardRecords);
}

// Redraw the storyboard, filmstrip and counts from the text, without waiting
// for the save (issue #301)
function renderFromScript() {
    const drawn = scenesFromEditor();
    if (!drawn) return;
    const previousSceneCount = scenes.length;
    scenes = withoutPendingCardDeletes(drawn);
    cards = flattenScenes(scenes);
    const containerEl = document.getElementById('scenes-container');
    const emptyEl = document.getElementById('cards-empty');
    emptyEl.hidden = scenes.length > 0;
    containerEl.hidden = scenes.length === 0;
    if (scenes.length) renderSwimlanes();
    updateStatusBar(parseMarkdownToScenes(document.getElementById('markdown-editor').value).warnings);
    renderFilmstrip();
}

let scriptRenderTimer = null;
function scheduleScriptRender() {
    clearTimeout(scriptRenderTimer);
    scriptRenderTimer = setTimeout(() => {
        scriptRenderTimer = null;
        renderFromScript();
    }, 250);
}

// Saves the script a second after typing stops
const SCRIPT_SAVE_DELAY = 1000;
let scriptSaveTimer = null;
// A save held back while the "/" menu was open, sent once it closes
let scriptSaveWaitsForMenu = false;
// A save held back while a deleted card can still be undone (its text is out
// of the script on screen only), sent once the Undo toast goes
let scriptSaveWaitsForUndo = false;
function scheduleScriptSave() {
    const editor = document.getElementById('markdown-editor');
    scriptSaveWaitsForMenu = false;
    isEditingMarkdown = true;
    lastMarkdownEditTime = Date.now();
    if (scriptSaveState !== 'offline') setScriptSaveState('saving');
    scriptSaveRetriesLeft = SCRIPT_SAVE_RETRIES;
    clearTimeout(scriptSaveTimer);
    scriptSaveTimer = setTimeout(async () => {
        // While the "/" menu is open, the half-typed command is not script
        // text yet: saving now would put a `! SHOT` line above it
        // (the menu's onClose starts the wait again)
        if (isScriptSlashMenuOpen()) {
            scriptSaveTimer = null;
            scriptSaveWaitsForMenu = true;
            return;
        }
        if (scriptDeletesWaiting) {
            scriptSaveTimer = null;
            scriptSaveWaitsForUndo = true;
            return;
        }
        scriptSaveTimer = null;
        await saveScriptNow(editor);
        // Keep editing flag true for a while to prevent regeneration from server updates
        setTimeout(() => {
            // Only clear if no new edits happened
            if (Date.now() - lastMarkdownEditTime > 3000) {
                isEditingMarkdown = false;
            }
        }, 3000);
    }, SCRIPT_SAVE_DELAY);
}

async function saveScriptNow(editor = document.getElementById('markdown-editor')) {
    // A deleted card's text is out of the script on screen until its Undo
    // toast goes: saving now would delete it for good (sendHeldScriptSave)
    if (scriptDeletesWaiting) {
        scriptSaveWaitsForUndo = true;
        return;
    }
    // Give content typed under a new scene heading its shot marker. Live, the
    // server adds it as it saves the room's text and sends it back to every
    // device: adding it here as well races that save, and both lines land
    if (!liveScriptIsActive()) fixMissingShotMarkers(editor);
    if (typeof noteLiveScriptText === 'function') noteLiveScriptText(editor.value);
    // Sync locations from Locations section
    await syncLocationsFromMarkdown();
    // Then save the script, which syncs the cards
    await syncMarkdownToCardsRealtime();
}

// The script is open live (issue #589): the server stores it
function liveScriptIsActive() {
    return typeof liveScript !== 'undefined' && liveScript.active;
}

// Sends typing that is waiting for its save now, so a card change made next
// starts from the script as it is on screen
async function flushScriptSave() {
    if (scriptSaveTimer === null && !scriptSaveWaitsForMenu && !scriptSaveWaitsForUndo) return;
    clearTimeout(scriptSaveTimer);
    scriptSaveTimer = null;
    // Not while a delete can be undone: the script on screen is without it
    if (scriptDeletesWaiting) {
        scriptSaveWaitsForUndo = true;
        return;
    }
    scriptSaveWaitsForMenu = false;
    scriptSaveWaitsForUndo = false;
    await saveScriptNow();
}

// Changes the script for a card action (issue #301). `change(groups, find)`
// edits the scene groups from splitScriptGroups in place and returns false to
// cancel; find(cardId) gives {group, shot} (shot -1 for the scene itself).
// The edit joins the browser's undo history where it can, the storyboard is
// redrawn at once, and the script is saved. Resolves true when it was saved.
// `shown` runs as soon as the storyboard is redrawn, before the save is sent,
// so a new card's name field does not wait for the server (issue #475).
let cardEditSaving = Promise.resolve();
async function editScript(change, { shown = null } = {}) {
    const editor = document.getElementById('markdown-editor');
    if (!editor || isViewOnlyProject(storyboard)) return false;
    // One card edit's save at a time, in the order they were made
    await cardEditSaving;
    // Deletes still showing Undo go through first, so the cards match the text
    if (typeof finishPendingUndoToasts === 'function') await finishPendingUndoToasts();
    await flushScriptSave();
    fixMissingShotMarkers(editor);
    clearTimeout(scriptRenderTimer);
    renderFromScript();

    const script = splitScriptGroups(editor.value);
    if (script.groups.length !== scenes.length) return false;
    const find = (cardId) => {
        for (let group = 0; group < scenes.length; group++) {
            if (scenes[group].id === cardId) return { group, shot: -1 };
            const shot = (scenes[group].shots || []).findIndex(s => s.id === cardId);
            if (shot !== -1) return { group, shot };
        }
        return null;
    };
    // The whole script is there too, for a change that reaches past the groups
    if (change(script.groups, find, script) === false) return false;

    const text = joinScriptGroups(script);
    if (text === editor.value) return true;
    replaceWholeScript(editor, text);
    saveScriptDraft(storyboardId, editor.value);
    renderFromScript();
    if (shown) shown();
    const saving = saveScriptNow(editor);
    cardEditSaving = saving.catch(() => {});
    await saving;
    return true;
}

// Changes the script's text for a tool such as the breakdown (issue #359).
// `transform(text)` returns the new text, or null to leave it. One undoable
// edit, redrawn and saved as editScript does. Resolves true when it was saved.
async function rewriteScriptText(transform) {
    const editor = document.getElementById('markdown-editor');
    if (!editor || isViewOnlyProject(storyboard)) return false;
    await cardEditSaving;
    if (typeof finishPendingUndoToasts === 'function') await finishPendingUndoToasts();
    await flushScriptSave();
    const text = transform(editor.value);
    if (text === null || text === undefined || text === editor.value) return false;
    replaceWholeScript(editor, text);
    saveScriptDraft(storyboardId, editor.value);
    renderFromScript();
    const saving = saveScriptNow(editor);
    cardEditSaving = saving.catch(() => {});
    await saving;
    return true;
}

// One undoable edit where the browser allows it without pulling the keyboard
// up on a touch screen; otherwise the text is set in place
function replaceWholeScript(editor, text) {
    const old = editor.value;
    let start = 0;
    while (start < old.length && start < text.length && old[start] === text[start]) start++;
    let oldEnd = old.length;
    let newEnd = text.length;
    while (oldEnd > start && newEnd > start && old[oldEnd - 1] === text[newEnd - 1]) {
        oldEnd--;
        newEnd--;
    }
    const previousFocus = document.activeElement;
    const touch = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    if (!touch && previousFocus !== editor) editor.focus({ preventScroll: true });
    applyingServerText = true;
    try {
        insertEditorText(editor, start, oldEnd, text.slice(start, newEnd));
    } finally {
        applyingServerText = false;
    }
    noteScriptEdit(editor);
    if (previousFocus && previousFocus !== editor && previousFocus.focus) previousFocus.focus({ preventScroll: true });
    updateHighlight();
}

// Replaces the whole script as one edit that Undo can take back
function replaceScriptText(editor, text) {
    editor.focus();
    editor.select();
    let replaced = false;
    try {
        replaced = document.execCommand('insertText', false, text);
    } catch (error) {
        // execCommand is unsupported here; use the fallback
    }
    if (!replaced) {
        editor.value = text;
        editor.dispatchEvent(new Event('input', { bubbles: true }));
    }
}

// Your edits to the script, kept by the page rather than the browser so that
// other people's changes arriving don't wipe them (#299)
const scriptUndo = new ScriptHistory();

// Records a change you made to the script, typed or made for you
function noteScriptEdit(editor) {
    scriptUndo.record(editor.value);
    updateScriptHistoryButtons();
}

function updateScriptHistoryButtons() {
    const undo = document.getElementById('script-undo');
    const redo = document.getElementById('script-redo');
    if (undo) undo.disabled = !scriptUndo.canUndo;
    if (redo) redo.disabled = !scriptUndo.canRedo;
}

// Undo or redo in the script. The result saves like typing.
function scriptHistory(command) {
    const editor = document.getElementById('markdown-editor');
    if (!editor || editor.readOnly) return;
    noteScriptEdit(editor);
    const result = command === 'redo' ? scriptUndo.redo() : scriptUndo.undo();
    updateScriptHistoryButtons();
    if (!result) return;
    const change = scriptSplice(editor.value, result.text);
    if (change) editor.setRangeText(change.inserted, change.at, change.at + change.removed.length, 'preserve');
    if (document.activeElement !== editor) editor.focus({ preventScroll: true });
    editor.setSelectionRange(result.caret, result.caret);
    editor.dispatchEvent(new Event('input', { bubbles: true }));
}

// True while typing has not reached the server yet
function scriptSavePending() {
    return scriptSaveTimer !== null || scriptSaveWaitsForUndo || readScriptDraft(storyboardId) !== null;
}

// The script is the source of truth (epic #303): save it as typed in one
// request, and the server brings the scene and shot cards in line with it.
let scriptSaveError = false;
async function syncMarkdownToCardsRealtime() {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return;

    const markdown = editor.value;
    const parsed = parseMarkdownToScenes(markdown);

    // Show warnings in status bar
    updateStatusBar(parsed.warnings);

    // A script with no scenes or shots left would delete every card and its
    // pictures: keep it on this device until there is something to save
    if (parsed.cards.length === 0 && scenes.length > 0) return;

    const previousCardCount = cards.length;
    const previousSceneCount = scenes.length;
    // Live (issue #590): the text is already in the room, and the server
    // stores it there; script_saved says when
    // (offline, the typing waits on this device and goes to the room on reconnecting)
    if (liveScriptIsActive()) {
        if (!liveScript.allSaved) saveScriptDraft(storyboardId, markdown);
        if (liveScript.live && liveScript.allSaved && scriptSaveTimer === null) {
            await liveScriptStored();
            return;
        }
        if (!liveScript.live) setScriptSaveState('offline');
        await reloadCardsAfterSave(previousCardCount);
        return;
    }
    try {
        const saved = await apiRequest(`/api/script/storyboards/${storyboardId}/markdown`, {
            method: 'PUT',
            body: JSON.stringify(keepNextScriptVersion ? { markdown, keep_version: true } : { markdown })
        });
        keepNextScriptVersion = false;
        savedScript = markdown;
        // Characters follow the script (issue 328): show who it added or removed, and fresh counts
        if (saved && ((saved.characters_added || []).length || (saved.characters_removed || []).length)) {
            loadCharacters(false);
        } else if (!document.getElementById('characters-pane')?.hidden) {
            renderCharacters();
        }
        settleScriptDraft(storyboardId, markdown);
        refreshOpenList();
        scriptSaveRetryDelay = SCRIPT_SAVE_RETRY_FIRST_MS;
        scriptSaveRetriesLeft = SCRIPT_SAVE_RETRIES;
        if (scriptSaveTimer === null) setScriptSaveState('saved');
        if (scriptSaveError) {
            scriptSaveError = false;
            updateStatusBar(parsed.warnings);
        }
    } catch (error) {
        console.error('Failed to save the script:', error);
        scriptSaveError = true;
        showScriptSaveError(error);
        retryScriptSave();
    }

    await reloadCardsAfterSave(previousCardCount);
}

// The server stored the live script with your typing in it (issue #590):
// the draft on this device can go, and cards and characters catch up
async function liveScriptStored() {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return;
    clearScriptDraft(storyboardId);
    savedScript = editor.value;
    if (scriptSaveTimer === null) setScriptSaveState('saved');
    if (scriptSaveError) {
        scriptSaveError = false;
        updateStatusBar(parseMarkdownToScenes(editor.value).warnings);
    }
    loadCharacters();
    await reloadCardsAfterSave(cards.length);
}

async function reloadCardsAfterSave(previousCardCount) {
    try {
        // Reload cards in hierarchical format but don't update markdown (to avoid cursor jump)
        const response = await apiRequest(`/api/storyboards/${storyboardId}/cards/hierarchy`);
        cardRecords = response.scenes || [];
        // Drawn from the text as it is now, which may be ahead of the save
        scenes = withoutPendingCardDeletes(scenesFromEditor() || cardRecords);

        cards = flattenScenes(scenes);

        const containerEl = document.getElementById('scenes-container');
        const emptyEl = document.getElementById('cards-empty');

        if (scenes.length === 0) {
            emptyEl.hidden = false;
            containerEl.hidden = true;
        } else {
            emptyEl.hidden = true;
            containerEl.hidden = false;
            renderSwimlanes();

            // Highlight new cards briefly
            if (cards.length > previousCardCount) {
                highlightNewCards(previousCardCount);
            }
        }

        renderFilmstrip();
    } catch (error) {
        console.error('Failed to reload cards after saving the script:', error);
    }
}

// A failed save is tried again three times, waiting longer each time, then
// waits for your next edit; it is tried at once when the browser comes back online
const SCRIPT_SAVE_RETRY_FIRST_MS = 5000;
const SCRIPT_SAVE_RETRIES = 3;
let scriptSaveRetryDelay = SCRIPT_SAVE_RETRY_FIRST_MS;
let scriptSaveRetriesLeft = SCRIPT_SAVE_RETRIES;
let scriptSaveRetryTimer = null;
function retryScriptSave() {
    clearTimeout(scriptSaveRetryTimer);
    if (navigator.onLine === false) {
        setScriptSaveState('offline');
        return;
    }
    if (scriptSaveRetriesLeft <= 0) {
        setScriptSaveState('unsaved');
        return;
    }
    setScriptSaveState('retrying');
    scriptSaveRetriesLeft--;
    scriptSaveRetryTimer = setTimeout(() => {
        scriptSaveRetryTimer = null;
        if (scriptSaveTimer === null) saveScriptNow();
    }, scriptSaveRetryDelay);
    scriptSaveRetryDelay *= 2;
}

function watchConnectionForScript() {
    window.addEventListener('offline', () => setScriptSaveState('offline'));
    window.addEventListener('online', () => {
        if (scriptSavePending() || scriptSaveError) {
            setScriptSaveState('saving');
            saveScriptNow();
        } else {
            setScriptSaveState('saved');
        }
    });
}

function showScriptSaveError(error) {
    const reason = error && error.message && !error.message.startsWith('Something went wrong') ? ` ${error.message}` : '';
    updateStatusBar([], [`Couldn't save the script.${reason} Your text is kept on this device.`]);
}

// Highlight newly created cards
function highlightNewCards(startIndex) {
    const container = document.getElementById('scenes-container');
    if (!container) return;

    // Highlight both scene swimlanes and shot cards
    const allCards = container.querySelectorAll('.scene-marker, .shot-card');
    for (let i = startIndex; i < allCards.length; i++) {
        const card = allCards[i];
        card.classList.add('just-added');
        setTimeout(() => card.classList.remove('just-added'), 1500);
    }
}

// The script as the server last sent it; null until it has loaded
let savedScript = null;

// Put the saved script in the editor, unless someone is typing in it
// With `force` (after your own change to a card) it is put in unless you
// have typing that has not been saved yet.
async function updateMarkdownFromCards({ force = false } = {}) {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return;

    // Typing live, the room's text is the script (#589)
    if (typeof liveScript !== 'undefined' && liveScript.live) return;

    // Don't overwrite if user is actively editing or recently edited
    const typing = () => force ? scriptSavePending() : (isEditingMarkdown || Date.now() - lastMarkdownEditTime < 5000);
    if (typing()) return;

    let script;
    try {
        script = await apiRequest(`/api/script/storyboards/${storyboardId}/markdown`);
    } catch (error) {
        console.error('Failed to load the script:', error);
        return;
    }
    if (!script) return;
    savedScript = script.markdown;
    if (typing()) return;
    if (editor.value !== script.markdown) {
        replaceChangedText(editor, script.markdown);
        updateHighlight();
    }
    if (sidebarState.open && sidebarState.tab === 'notes') loadNotes();
}

// Changes only the part of the editor's text that differs, so the caret and
// the scroll stay put. Fires no save: the text came from the server.
let applyingServerText = false;
function replaceChangedText(editor, text) {
    const old = editor.value;
    let start = 0;
    while (start < old.length && start < text.length && old[start] === text[start]) start++;
    let oldEnd = old.length;
    let newEnd = text.length;
    while (oldEnd > start && newEnd > start && old[oldEnd - 1] === text[newEnd - 1]) {
        oldEnd--;
        newEnd--;
    }
    const { selectionStart, selectionEnd } = editor;
    applyingServerText = true;
    try {
        editor.setRangeText(text.slice(start, newEnd), start, oldEnd, 'preserve');
    } finally {
        applyingServerText = false;
    }
    // Your edits after their change move with it, so Undo still works
    scriptUndo.rebase(editor.value);
    updateScriptHistoryButtons();
    if (document.activeElement !== editor) editor.setSelectionRange(selectionStart, selectionEnd);
}

function isShotMarkerLine(trimmed) {
    return trimmed.startsWith('!') && trimmed.length > 1;
}

function isShotTitleLine(trimmed) {
    return trimmed.startsWith('##') && !trimmed.startsWith('###');
}

// True for a `## Title` written above its shot: the next line with text is a
// `!` marker and the line with text before it is not (issue #324). A title
// straight after a marker stays that shot's, as the editor writes cards.
function isLeadingShotTitle(lines, index) {
    if (!isShotTitleLine(lines[index].trim())) return false;
    let before = index - 1;
    while (before >= 0 && !lines[before].trim()) before--;
    if (before >= 0 && isShotMarkerLine(lines[before].trim())) return false;
    let after = index + 1;
    while (after < lines.length && !lines[after].trim()) after++;
    return after < lines.length && isShotMarkerLine(lines[after].trim());
}

// Parse markdown into scene and shot objects
function parseMarkdownToScenes(markdown) {
    const cards = [];
    const warnings = [];
    // The notes block (script_props.js) is the writer's, not the last shot's:
    // its lines are read as blank, so line numbers stay as they are
    const lines = markdown.split('\n');
    const notes = typeof notesBlock === 'function' ? notesBlock(lines) : null;
    if (notes) lines.fill('', notes.start, notes.end);

    let currentCard = null;
    let contentLines = [];
    let contentLineNumbers = []; // editor line of each entry in contentLines
    let currentDuration = null;
    let lastSceneTitle = null;
    let leadingTitle = null; // { title, line } of a `## Title` above the next shot

    // Editor line of each line of the trimmed content
    function trimmedSourceLines() {
        let first = 0;
        let last = contentLines.length;
        while (first < last && !contentLines[first].trim()) first++;
        while (last > first && !contentLines[last - 1].trim()) last--;
        return contentLineNumbers.slice(first, last);
    }

    function addContentLine(line, lineNumber) {
        contentLines.push(line);
        contentLineNumbers.push(lineNumber);
    }

    // Helper to save current card
    function saveCurrentCard() {
        if (currentCard) {
            currentCard.content = contentLines.join('\n').trim();
            currentCard.sourceLines = trimmedSourceLines();
            if (currentDuration !== null) {
                // A `// Duration:` line overrides the length the words give (issue #16)
                currentCard.duration = currentDuration;
                currentCard.durationSet = true;
            } else {
                currentCard.duration = calculateDuration(currentCard.content);
            }
            if (currentCard.title) {
                cards.push(currentCard);
            }
        }
        contentLines = [];
        contentLineNumbers = [];
        currentDuration = null;
    }

    // Helper to create an implicit shot from orphaned content
    function flushOrphanedContent() {
        if (contentLines.length > 0 && contentLines.join('').trim()) {
            const content = contentLines.join('\n').trim();
            const firstLine = content.split('\n')[0].replace(/^#+\s*/, '').substring(0, 40) || 'Untitled Shot';
            cards.push({
                title: firstLine,
                type: 'shot',
                cameraDirection: 'SHOT',
                content: content,
                duration: calculateDuration(content),
                sourceLines: trimmedSourceLines(),
                missingMarker: true
            });
            const sceneCtx = lastSceneTitle ? ` in "${lastSceneTitle}"` : '';
            warnings.push(`No camera direction: start the shot with a line such as ! WIDE SHOT${sceneCtx} — add a shot type (e.g. ! WIDE SHOT) before "${firstLine}"`);
            contentLines = [];
            contentLineNumbers = [];
        }
    }

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const trimmedLine = line.trim();

        // Skip empty lines at the start
        if (!currentCard && !trimmedLine) {
            continue;
        }

        // Front matter comments
        if (trimmedLine.startsWith('//')) {
            const durationMatch = trimmedLine.match(/Duration:\s*(\d+)/i);
            if (durationMatch) {
                currentDuration = parseInt(durationMatch[1]);
            } else if (NOTE_LINE.test(trimmedLine) && currentCard && currentCard.type === 'shot') {
                // A production note stays with its shot (issue #209)
                addContentLine(line, i);
            }
            continue;
        }

        // Scene separator - save current and continue
        if (trimmedLine === '---') {
            saveCurrentCard();
            currentCard = null;
            continue;
        }

        // Scene title (### format) - starts a new scene card
        if (trimmedLine.startsWith('###')) {
            saveCurrentCard();
            // Flush any orphaned content before starting new scene
            flushOrphanedContent();
            lastSceneTitle = trimmedLine.replace(/^###\s*/, '').trim();
            currentCard = {
                title: lastSceneTitle,
                type: 'scene',
                cameraDirection: null,
                content: '',
                duration: null,
                headerLine: i
            };
            continue;
        }

        // Shot marker (! format) - starts a new shot card
        if (trimmedLine.startsWith('!') && trimmedLine.length > 1) {
            saveCurrentCard();
            const cameraDir = trimmedLine.replace(/^!\s*/, '').trim();
            currentCard = {
                title: (leadingTitle && leadingTitle.title) || cameraDir || 'Shot',
                type: 'shot',
                cameraDirection: cameraDir,
                content: '',
                duration: null,
                headerLine: leadingTitle ? leadingTitle.line : i
            };
            leadingTitle = null;
            continue;
        }

        // A shot title above its marker names the shot that follows (#324)
        if (isLeadingShotTitle(lines, i)) {
            leadingTitle = { title: trimmedLine.replace(/^##\s*/, '').trim(), line: i };
            continue;
        }

        // Shot title (## format) - sets title for current shot card
        if (trimmedLine.startsWith('##') && !trimmedLine.startsWith('###')) {
            const shotTitle = trimmedLine.replace(/^##\s*/, '').trim();
            if (currentCard && currentCard.type === 'shot' && shotTitle) {
                currentCard.title = shotTitle;
            }
            continue;
        }

        // Regular content line
        if (currentCard) {
            // If current card is a scene and we hit non-empty content,
            // save the scene and start collecting orphaned content
            if (currentCard.type === 'scene' && trimmedLine) {
                saveCurrentCard();
                currentCard = null;
                addContentLine(line, i);
            } else {
                addContentLine(line, i);
            }
        } else if (trimmedLine) {
            // Content with no parent card — collect as orphaned
            addContentLine(line, i);
        }
    }

    // Save the last card and any trailing orphaned content
    saveCurrentCard();
    flushOrphanedContent();

    return { cards, warnings };
}

// A `// Note:` line: a production note kept in its shot's text (issue #209),
// and so are the `// B-roll:` and `// On screen:` cues (issue 325)
const NOTE_LINE = /^\/\/\s*(?:note|props?|b[- ]?roll|on[- ]screen(?: text)?|slide)\s*:/i;

// Calculate duration from text content, at the project owner's reading speed
// (150 words a minute unless they set their own, issue #326), plus a pause at
// the beginning (1s) and end (1s)
function calculateDuration(text) {
    if (!text || text.trim().length === 0) {
        return 3; // Minimum 3 seconds for empty/visual-only scenes
    }

    const wordCount = countSpokenWords(text);
    if (!wordCount) return 3;
    const speakingTime = speakingSeconds(wordCount);

    // Add pause at beginning (1s) and end (1s)
    const totalDuration = speakingTime + 2;

    // Minimum 3 seconds, maximum reasonable cap at 300 seconds (5 min)
    return Math.max(3, Math.min(totalDuration, 300));
}
