// `//` lines that a panel edits: the props a shot needs, read from "// Prop:"
// lines in its script (issue 360), and your notes (issue #27, below).
// The same rules as app/services/script_props.py; tests/fixtures/script_props.json
// holds the cases both are tested against.

const PROP_LINE = /^\/\/\s*props?\s*:\s*(.*)$/i;
const PROP_QUANTITY_AFTER = /^(.*?)(?:\s+|\s*\()[x×]\s*(\d{1,3})\s*\)?$/i;
const PROP_QUANTITY_BEFORE = /^(\d{1,3})\s*[x×]\s+(.+)$/i;

// "servo x4", "servo (x4)" and "4 x servo" are four servos
function parseProp(text) {
    const trimmed = String(text || '').trim();
    const after = trimmed.match(PROP_QUANTITY_AFTER);
    if (after && after[1].trim()) return { name: after[1].trim(), quantity: Math.max(Number(after[2]), 1) };
    const before = trimmed.match(PROP_QUANTITY_BEFORE);
    if (before) return { name: before[2].trim(), quantity: Math.max(Number(before[1]), 1) };
    return { name: trimmed, quantity: 1 };
}

// The props a shot's text names, in order; a prop named twice is counted once
function propsIn(markdown) {
    const found = [];
    for (const raw of String(markdown || '').replace(/\r\n/g, '\n').split('\n')) {
        const match = raw.trim().match(PROP_LINE);
        if (!match) continue;
        for (const piece of match[1].split(',')) {
            if (!piece.trim()) continue;
            const prop = parseProp(piece);
            const same = found.find(p => p.name.toLowerCase() === prop.name.toLowerCase());
            if (same) same.quantity = Math.max(same.quantity, prop.quantity);
            else if (prop.name) found.push(prop);
        }
    }
    return found;
}

function propLine(prop) {
    return `// Prop: ${prop.name}${prop.quantity > 1 ? ` x${prop.quantity}` : ''}`;
}

// The shot's text with its "// Prop:" lines replaced by these props, one a line.
// They go where the first prop line was, or at the end of the shot.
function withProps(markdown, props) {
    const lines = String(markdown || '').replace(/\r\n/g, '\n').split('\n');
    const first = lines.findIndex(line => PROP_LINE.test(line.trim()));
    const kept = lines.filter(line => !PROP_LINE.test(line.trim()));
    const fresh = props.filter(p => p.name.trim()).map(propLine);
    if (first === -1) {
        while (kept.length && !kept[kept.length - 1].trim()) kept.pop();
        return [...kept, ...fresh].join('\n');
    }
    const before = lines.slice(0, first).filter(line => !PROP_LINE.test(line.trim())).length;
    kept.splice(before, 0, ...fresh);
    return kept.join('\n');
}

// Every prop named in these cards, once each, for the "pick one you already have" list
function projectPropNames(cardList) {
    const names = new Map();
    for (const card of cardList || []) {
        for (const prop of propsIn(card.markdown_content)) {
            if (!names.has(prop.name.toLowerCase())) names.set(prop.name.toLowerCase(), prop.name);
        }
    }
    return [...names.values()].sort((a, b) => a.localeCompare(b));
}

// Notes to yourself, kept in the script (issue #27): talking points and
// things to remember, typed in the Notes panel from anywhere in the script.
// Like props they are `//` lines a panel edits: a block of `//` lines under a `// Notes` line, at the end of the
// script, out of the way of the writing (they were at the top until Dec 2026).
// Like every `//` line they take no time, make no shot and stay off the
// teleprompter:
//
//     // Notes
//     // - Mention the servo kit
//     //
//     // - Sponsor read before the build

const NOTES_HEADING = /^\s*\/\/\s*notes\s*$/i;

function isScriptCommentLine(line) {
    return line.trim().startsWith('//');
}

// Where the notes block is: { start, end } lines (end is past its last line), or null
function notesBlock(lines) {
    const start = lines.findIndex(line => NOTES_HEADING.test(line));
    if (start === -1) return null;
    let end = start + 1;
    while (end < lines.length && isScriptCommentLine(lines[end])) end++;
    return { start, end };
}

// The notes in the script, as the Notes panel shows them: one line for each
// `//` line, '' when the script has none
function scriptNotes(markdown) {
    const lines = String(markdown || '').split('\n');
    const block = notesBlock(lines);
    if (!block) return '';
    return lines.slice(block.start + 1, block.end)
        .map(line => line.trim().replace(/^\/\/ ?/, '').trimEnd())
        .join('\n')
        .replace(/^\n+|\n+$/g, '');
}

// The notes as script lines, the heading first; [] for no notes
function notesLines(notes) {
    const text = String(notes || '').replace(/\r\n?/g, '\n').replace(/^(\s*\n)+|\s+$/g, '');
    if (!text) return [];
    return ['// Notes', ...text.split('\n').map(line => (line.trimEnd() ? `// ${line.trimEnd()}` : '//'))];
}

// The script with its notes set to `notes`: the block is rewritten where it
// is, or added at the end of the script; empty notes remove it
function withScriptNotes(markdown, notes) {
    const text = String(markdown || '');
    const lines = text.split('\n');
    const wanted = notesLines(notes);
    const block = notesBlock(lines);

    if (block) {
        const last = !lines.slice(block.end).some(line => line.trim());
        // Taking the last thing in the script out leaves it ending as before them
        if (!wanted.length && last && block.start > 0) {
            return `${lines.slice(0, block.start).join('\n').replace(/\s+$/, '')}\n`;
        }
        let end = block.end;
        // Taking the notes out takes the blank line under them too
        if (!wanted.length && end < lines.length && !lines[end].trim()) end++;
        lines.splice(block.start, end - block.start, ...wanted);
        return lines.join('\n');
    }
    if (!wanted.length) return text;
    if (!text.trim()) return `${wanted.join('\n')}\n`;
    // A blank line above, so the notes never join the last shot's lines
    return `${text.replace(/\s+$/, '')}\n\n${wanted.join('\n')}\n`;
}

// The script with its notes block moved to the end, for scripts written
// while notes went at the top; unchanged when they are already last
function withNotesAtEnd(markdown) {
    const text = String(markdown || '');
    const lines = text.split('\n');
    const block = notesBlock(lines);
    if (!block || !lines.slice(block.end).some(line => line.trim())) return text;
    const notes = lines.slice(block.start, block.end);
    let end = block.end;
    if (end < lines.length && !lines[end].trim()) end++;
    lines.splice(block.start, end - block.start);
    return `${lines.join('\n').replace(/\s+$/, '')}\n\n${notes.join('\n')}\n`;
}

if (typeof module !== 'undefined') {
    module.exports = { parseProp, propsIn, propLine, withProps, projectPropNames, scriptNotes, withScriptNotes, withNotesAtEnd, notesLines };
}
