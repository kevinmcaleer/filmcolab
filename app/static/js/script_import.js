// Import a script written elsewhere (issue 366): Fountain (.fountain, .txt)
// and Final Draft (.fdx) files become md2script text, in the browser. The
// project page fetches this file the first time "Import a script" is chosen.
//
// Both formats are read into the same list of parts, { type, text }, with the
// types scene, shot, action, character, parenthetical, dialogue, transition
// and note. `partsToScript` writes the parts out as md2script.

const IMPORT_MAX_CHARS = 1000000;
const IMPORT_TYPES = '.fountain,.spmd,.txt,.fdx';

const FOUNTAIN_SCENE = /^(?:INT\.?\/EXT|EXT\.?\/INT|INT|EXT|EST|I\/E)[. ]/i;
const FOUNTAIN_TITLE_KEY = /^([A-Za-z][A-Za-z ]{0,30}):\s*(.*)$/;
// A line of capitals that opens with one of these is a shot, not an action
const IMPORT_SHOT_WORDS = /^(?:CLOSE(?:[ -]UP)?|EXTREME CLOSE|ECU|CU|WIDE|ANGLE|REVERSE ANGLE|POV|INSERT|AERIAL|TRACKING|PAN|TILT|ZOOM|DOLLY|CRANE|HANDHELD|OVERHEAD|TOP DOWN|TWO SHOT|OVER THE SHOULDER|OTS|ESTABLISHING|MEDIUM|MS|LS|LONG SHOT|BACK TO|B-ROLL|MONTAGE|SERIES OF SHOTS)\b/;

function isCapitals(text) {
    return /[A-Z]/.test(text) && text === text.toUpperCase();
}

function cleanImportText(text) {
    return String(text || '').replace(/\r\n?/g, '\n').replace(/ /g, ' ');
}

// Fountain's title page: "Key: value" lines at the very top, up to a blank line
function fountainTitlePage(lines) {
    if (!lines.length || !FOUNTAIN_TITLE_KEY.test(lines[0]) || FOUNTAIN_SCENE.test(lines[0])) return { title: '', rest: 0 };
    let title = '';
    let key = '';
    let i = 0;
    for (; i < lines.length && lines[i].trim(); i++) {
        const pair = FOUNTAIN_TITLE_KEY.exec(lines[i]);
        if (pair && !/^\s/.test(lines[i])) {
            key = pair[1].trim().toLowerCase();
            if (key === 'title' && pair[2]) title = pair[2];
        } else if (key === 'title' && !title) {
            title = lines[i].trim();
        }
    }
    return { title: title.replace(/[*_]/g, '').trim(), rest: i };
}

/**
 * A Fountain script as { title, parts }.
 *
 * Follows the Fountain syntax: scene headings (INT., EXT., or forced with a
 * dot), character cues in capitals above their lines (or forced with @),
 * parentheticals, transitions (ending "TO:", or forced with >), notes in
 * [[double brackets]], synopses, sections, centred text and the boneyard.
 */
function readFountain(source) {
    let text = cleanImportText(source).replace(/\/\*[\s\S]*?\*\//g, '');
    const notes = [];
    // A note alone on its lines is kept as a comment; one inside a line is dropped
    text = text.replace(/^[ \t]*\[\[([\s\S]*?)\]\][ \t]*$/gm, (match, note) => {
        notes.push(note.replace(/\s+/g, ' ').trim());
        return `\u0000${notes.length - 1}`;
    }).replace(/[ \t]*\[\[[\s\S]*?\]\]/g, '');

    const lines = text.split('\n');
    const { title, rest } = fountainTitlePage(lines);
    const parts = [];
    const blank = index => index < 0 || index >= lines.length || !lines[index].trim();

    for (let i = rest; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) continue;

        if (line.startsWith('\u0000')) {
            parts.push({ type: 'note', text: notes[Number(line.slice(1))] });
        } else if (/^={3,}$/.test(line)) {
            // A page break means nothing here
        } else if (line.startsWith('=')) {
            parts.push({ type: 'note', text: line.slice(1).trim() });
        } else if (/^#{1,6}\s/.test(line)) {
            parts.push({ type: 'note', text: line.replace(/^#+\s*/, '') });
        } else if (/^\.[^.]/.test(line) || (FOUNTAIN_SCENE.test(line) && blank(i - 1) && blank(i + 1))) {
            parts.push({ type: 'scene', text: line.replace(/^\./, '').replace(/\s*#[^#]*#\s*$/, '').trim() });
        } else if (line.startsWith('>') && line.endsWith('<')) {
            parts.push({ type: 'action', text: line.slice(1, -1).trim() });
        } else if (line.startsWith('>')) {
            parts.push({ type: 'transition', text: line.slice(1).trim() });
        } else if (isCapitals(line) && /TO:$/.test(line) && blank(i - 1) && blank(i + 1)) {
            parts.push({ type: 'transition', text: line });
        } else if (!/^[!~]/.test(line) && blank(i - 1) && !blank(i + 1) && (line.startsWith('@') || isCapitals(line.replace(/\(.*?\)/g, '')))) {
            parts.push({ type: 'character', text: line.replace(/^@/, '').replace(/\s*\^$/, '').trim() });
            for (i++; i < lines.length && lines[i].trim(); i++) {
                const spoken = lines[i].trim();
                parts.push({ type: /^\(.*\)$/.test(spoken) ? 'parenthetical' : 'dialogue', text: spoken });
            }
        } else if (!/^[!~]/.test(line) && isCapitals(line) && IMPORT_SHOT_WORDS.test(line) && blank(i - 1) && blank(i + 1)) {
            parts.push({ type: 'shot', text: line.replace(/[:.]$/, '') });
        } else {
            // An action paragraph runs to the next blank line
            // (a leading ! forces action and ~ marks a lyric: neither is kept)
            const paragraph = [line.replace(/^[!~]\s*/, '')];
            while (!blank(i + 1) && !lines[i + 1].trim().startsWith('\u0000')) paragraph.push(lines[++i].trim());
            parts.push({ type: 'action', text: paragraph.join('\n') });
        }
    }
    return { title, parts };
}

const FDX_TYPES = {
    'scene heading': 'scene',
    action: 'action',
    general: 'action',
    character: 'character',
    parenthetical: 'parenthetical',
    dialogue: 'dialogue',
    transition: 'transition',
    shot: 'shot',
};

function fdxText(paragraph) {
    return [...paragraph.children].filter(child => child.tagName === 'Text')
        .map(child => child.textContent).join('').replace(/\s+/g, ' ').trim();
}

/**
 * A Final Draft .fdx file as { title, parts }, or null when it is not one.
 * The file is XML with a type on each paragraph.
 */
function readFdx(source) {
    const xml = new DOMParser().parseFromString(String(source || ''), 'application/xml');
    const root = xml.documentElement;
    if (!root || root.tagName !== 'FinalDraft' || xml.getElementsByTagName('parsererror').length) return null;
    const content = [...root.children].find(child => child.tagName === 'Content');
    if (!content) return null;

    const parts = [];
    for (const paragraph of content.getElementsByTagName('Paragraph')) {
        const type = FDX_TYPES[(paragraph.getAttribute('Type') || '').toLowerCase()];
        const text = fdxText(paragraph);
        if (type && text) parts.push({ type, text });
    }
    const titlePage = [...root.children].find(child => child.tagName === 'TitlePage');
    const titles = titlePage ? [...titlePage.getElementsByTagName('Paragraph')].map(fdxText).filter(Boolean) : [];
    return { title: titles[0] || '', parts };
}

/**
 * The parts as md2script text. A scene whose first lines are not a shot gets
 * a `! SHOT` line, so every line is in a shot as the editor expects.
 *
 * Returns { markdown, scenes, shots, characters }.
 */
function partsToScript({ title, parts }) {
    const out = [];
    const characters = new Set();
    let scenes = 0;
    let shots = 0;
    let inShot = false;
    const block = (...lines) => {
        if (out.length) out.push('');
        out.push(...lines);
    };
    const needShot = () => {
        if (inShot) return;
        block('! SHOT');
        shots++;
        inShot = true;
    };

    if (title) out.push(`// Title: ${title}`);
    for (const part of parts) {
        if (part.type === 'scene') {
            block(`### ${part.text.toUpperCase()}`);
            scenes++;
            inShot = false;
        } else if (part.type === 'shot') {
            block(`! ${part.text.toUpperCase()}`);
            shots++;
            inShot = true;
        } else if (part.type === 'transition') {
            block(`>> ${part.text.toUpperCase()}`);
        } else if (part.type === 'note') {
            block(...part.text.split('\n').map(line => `// ${line}`));
        } else if (part.type === 'character') {
            needShot();
            const cue = part.text.replace(/^([^(]*)/, name => name.toUpperCase());
            block(`@${cue}`);
            characters.add(cue.replace(/\(.*$/, '').trim());
        } else if (part.type === 'parenthetical') {
            out.push(/^\(.*\)$/.test(part.text) ? part.text : `(${part.text})`);
        } else if (part.type === 'dialogue') {
            out.push(part.text);
        } else {
            needShot();
            // A line that would read as md2script syntax is kept as plain words
            block(...part.text.split('\n').map(line => line.replace(/^(?:[!@>]+|#+|\/\/)\s*/, '')));
        }
    }
    return { markdown: out.join('\n') + (out.length ? '\n' : ''), scenes, shots, characters: characters.size };
}

/**
 * Reads a file's text by its name: .fdx as Final Draft, anything else as
 * Fountain. Returns { markdown, scenes, shots, characters }, or { error }.
 */
function importedScript(name, source) {
    if (String(source || '').length > IMPORT_MAX_CHARS) return { error: 'too-long' };
    const isFdx = /\.fdx$/i.test(name || '') || /^\s*(<\?xml[^>]*>\s*)?<FinalDraft[\s>]/.test(source || '');
    const read = isFdx ? readFdx(source) : readFountain(source);
    if (!read) return { error: 'not-read' };
    const made = partsToScript(read);
    if (!made.scenes && !made.shots) return { error: 'empty' };
    return made;
}

// --- On the project page ---

const IMPORT_ERRORS = {
    'too-long': 'That script is too long to import. Split it into parts and import one.',
    'not-read': "Couldn't read that as a Final Draft file. Save it again from Final Draft and try once more.",
    empty: 'No scenes or lines were found in that file. Import a Fountain or Final Draft script.',
};

function importSummary(made) {
    const counts = [countOf(made.scenes, 'scene'), countOf(made.shots, 'shot'), countOf(made.characters, 'character')];
    return `${counts[0]}, ${counts[1]} and ${counts[2]}`;
}

// Asks before anything is replaced, then swaps the script in as one edit
async function importScriptFile(file) {
    const editor = document.getElementById('markdown-editor');
    if (!file || !editor) return;
    let source;
    try {
        source = await file.text();
    } catch (error) {
        showFlashMessage("Couldn't open that file. Check it is still there and try again.", 'danger');
        return;
    }
    const made = importedScript(file.name, source);
    if (made.error) {
        showFlashMessage(IMPORT_ERRORS[made.error], 'danger');
        return;
    }
    const replacing = editor.value.trim().length > 0;
    const go = await askConfirm({
        title: `Import “${file.name}”?`,
        body: `Found ${importSummary(made)}. ${replacing
            ? 'This replaces the script you have now. The script as it is stays in History, and Undo puts it back.'
            : 'The script goes into this project.'}`,
        confirmLabel: replacing ? 'Replace the script' : 'Import',
        danger: false,
    });
    if (!go) return;
    if (replacing && typeof keepScriptVersionOnNextSave === 'function') keepScriptVersionOnNextSave();
    replaceScriptText(editor, made.markdown);
    showFlashMessage(`Imported ${importSummary(made)}.`, 'success');
}

// Opens the file picker; the import follows the choice
function chooseScriptToImport() {
    let input = document.getElementById('script-import-file');
    if (!input) {
        input = document.createElement('input');
        input.type = 'file';
        input.id = 'script-import-file';
        input.accept = IMPORT_TYPES;
        input.hidden = true;
        input.setAttribute('aria-label', 'Script file to import');
        input.addEventListener('change', () => {
            const file = input.files[0];
            input.value = '';
            importScriptFile(file);
        });
        document.body.append(input);
    }
    input.click();
}

if (typeof module !== 'undefined') {
    module.exports = { readFountain, readFdx, partsToScript, importedScript, importSummary, importScriptFile, chooseScriptToImport };
}
