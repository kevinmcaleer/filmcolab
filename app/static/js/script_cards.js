// The storyboard drawn from the script (issue #301). The editor's text is the
// truth; the card records from the server only add what the text has no room
// for (ids, pictures, placeholders, shot status). Cards are matched to records
// by content, the same way the server matches them when the script is saved
// (align_cards in app/services/script_store.py), so a card keeps its picture
// while scenes are typed above it.

const SCRIPT_TITLE_LIMIT = 255;

function trimmed(text) {
    return (text || '').trim();
}

// A parsed card ({type, title, content, cameraDirection, duration}) as a key
function parsedCardKey(card) {
    const title = (card.title || '').slice(0, SCRIPT_TITLE_LIMIT).trim();
    if (card.type === 'scene') return ['scene', title.toUpperCase(), trimmed(card.content)].join('\u0000');
    return ['shot', title, trimmed(card.content), card.cameraDirection || '', card.duration ?? ''].join('\u0000');
}

// A card record from /cards/hierarchy as the same key
function recordCardKey(card) {
    if (card.card_type === 'scene') {
        return ['scene', trimmed(card.title).toUpperCase(), trimmed(card.markdown_content)].join('\u0000');
    }
    return ['shot', trimmed(card.title), trimmed(card.markdown_content), card.camera_direction || '', card.duration ?? ''].join('\u0000');
}

function keyKind(key) {
    return key.slice(0, key.indexOf('\u0000'));
}

// For each new key, the index of the old one it continues, or null: unchanged
// cards keep their place in a longest common run, a moved card finds its old
// self, and a changed card takes an old card of its kind from the gap it fills.
function alignCardKeys(oldKeys, newKeys) {
    const n = oldKeys.length;
    const m = newKeys.length;
    // Longest common subsequence, from the end so it can be walked forwards
    const lcs = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
        for (let j = m - 1; j >= 0; j--) {
            lcs[i][j] = oldKeys[i] === newKeys[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
        }
    }
    const result = new Array(m).fill(null);
    const used = new Array(n).fill(false);
    const gaps = []; // [oldFrom, oldTo, newFrom, newTo] between matched runs
    let i = 0;
    let j = 0;
    let gapI = 0;
    let gapJ = 0;
    while (i < n && j < m) {
        if (oldKeys[i] === newKeys[j]) {
            if (gapI < i || gapJ < j) gaps.push([gapI, i, gapJ, j]);
            result[j] = i;
            used[i] = true;
            i++;
            j++;
            gapI = i;
            gapJ = j;
        } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
            i++;
        } else {
            j++;
        }
    }
    if (gapI < n || gapJ < m) gaps.push([gapI, n, gapJ, m]);

    // Moves first, so a moved card is never taken as another card's old self
    for (const [, , b1, b2] of gaps) {
        for (let b = b1; b < b2; b++) {
            const a = oldKeys.findIndex((key, index) => !used[index] && key === newKeys[b]);
            if (a !== -1) {
                result[b] = a;
                used[a] = true;
            }
        }
    }
    for (const [a1, a2, b1, b2] of gaps) {
        for (let b = b1; b < b2; b++) {
            if (result[b] !== null) continue;
            for (let a = a1; a < a2; a++) {
                if (!used[a] && keyKind(oldKeys[a]) === keyKind(newKeys[b])) {
                    result[b] = a;
                    used[a] = true;
                    break;
                }
            }
        }
    }
    return result;
}

// Parsed cards grouped as the server groups them: shots before any scene go
// under an "Untitled Scene"
function parsedSceneCards(parsedCards) {
    const flat = [];
    for (const card of parsedCards) {
        if (card.type === 'shot' && flat.length === 0) {
            flat.push({ type: 'scene', title: 'Untitled Scene', content: '' });
        }
        flat.push(card);
    }
    return flat;
}

function recordsInOrder(recordScenes) {
    const flat = [];
    for (const scene of recordScenes || []) {
        flat.push({ ...scene, card_type: 'scene' });
        for (const shot of scene.shots || []) flat.push(shot);
    }
    return flat;
}

// The scenes and shots the script describes, each carrying its record's
// fields when it has one. A card the server has not made yet has id null and
// `pending` set.
function scenesFromScript(parsedCards, recordScenes) {
    const wanted = parsedSceneCards(parsedCards);
    const records = recordsInOrder(recordScenes);
    const matches = alignCardKeys(records.map(recordCardKey), wanted.map(parsedCardKey));

    const result = [];
    wanted.forEach((card, index) => {
        const record = matches[index] === null ? null : records[matches[index]];
        const fields = {
            title: card.title,
            markdown_content: card.content || '',
        };
        if (card.type === 'scene') {
            const { shots, ...rest } = record || {};
            result.push({ ...rest, ...fields, card_type: 'scene', id: record ? record.id : null, pending: !record, shots: [] });
            return;
        }
        const scene = result[result.length - 1];
        scene.shots.push({
            ...(record || {}),
            ...fields,
            card_type: 'shot',
            camera_direction: card.cameraDirection || null,
            duration: card.duration || null,
            duration_set: Boolean(card.durationSet),
            id: record ? record.id : null,
            parent_card_id: scene.id,
            pending: !record,
        });
    });
    return result;
}

// ============================================
// Card actions as edits to the script
// ============================================

// A line that starts a card's block: a scene heading, a shot marker, or a
// shot title written above its marker (#324)
function isScriptHeading(lines, index) {
    const text = lines[index].trim();
    if (text.startsWith('###') || (text.startsWith('!') && text.length > 1)) {
        // A marker under its own leading title is already in the title's block
        return !(text.startsWith('!') && leadingTitleAbove(lines, index));
    }
    return isLeadingShotTitle(lines, index);
}

function leadingTitleAbove(lines, index) {
    let before = index - 1;
    while (before >= 0 && !lines[before].trim()) before--;
    return before >= 0 && isLeadingShotTitle(lines, before);
}

// The script as its text before the first heading and a group per scene, each
// holding the scene's block and its shots' blocks. A block runs from a card's
// heading to the next heading, so comments travel with the card above them.
// Shots before any scene form a group whose scene is null. Joining the groups
// back gives the same text.
function splitScriptGroups(markdown) {
    const lines = markdown.match(/[^\n]*\n|[^\n]+$/g) || [];
    let preamble = '';
    const blocks = [];
    const trimmedLines = lines.map(line => line.replace(/\n$/, ''));
    for (const [index, line] of lines.entries()) {
        if (isScriptHeading(trimmedLines, index)) blocks.push({ text: line });
        else if (blocks.length) blocks[blocks.length - 1].text += line;
        else preamble += line;
    }
    const groups = [];
    let previous = null;
    for (const block of blocks) {
        const card = parseMarkdownToScenes(block.text).cards[0];
        if (!card || card.headerLine !== 0) {
            // A heading the parser makes no card from stays with the text before it
            if (previous) previous.text += block.text;
            else preamble += block.text;
            continue;
        }
        block.type = card.type;
        if (card.type === 'scene') groups.push({ scene: block, shots: [] });
        else {
            if (!groups.length) groups.push({ scene: null, shots: [] });
            groups[groups.length - 1].shots.push(block);
        }
        previous = block;
    }
    // With no cards yet, the notes may end the text before them
    const last = previous || { text: preamble };
    const tail = takeTrailingNotes(last);
    return { preamble: previous ? preamble : last.text, groups, tail };
}

// The notes block at the end of the script (script_props.js) is kept apart,
// with the blank lines above it, so cards added or moved to the end go above it
function takeTrailingNotes(last) {
    if (!last || typeof notesBlock !== 'function') return '';
    const lines = last.text.split('\n');
    const block = notesBlock(lines);
    if (!block || lines.slice(block.end).some(line => line.trim())) return '';
    let start = block.start;
    while (start > 0 && !lines[start - 1].trim()) start--;
    const tail = lines.slice(start).join('\n');
    last.text = start ? `${lines.slice(0, start).join('\n')}\n` : '';
    return tail;
}

// Back to text. A block made or moved by an action (`fresh`) starts after a
// blank line; the others are joined exactly as they were written.
function joinScriptGroups({ preamble, groups, tail = '' }) {
    let out = preamble;
    for (const group of groups) {
        for (const block of [group.scene, ...group.shots]) {
            if (!block) continue;
            if (out && !out.endsWith('\n')) out += '\n';
            if (block.fresh && out && !out.endsWith('\n\n')) out += '\n';
            out += block.text;
        }
    }
    if (tail) out = `${out.replace(/\n*$/, '\n')}${tail}`;
    return out;
}

function endsInBlankLine(text) {
    return text.replace(/\n*$/, '') + '\n\n';
}

// `//` lines of a block that are not part of a card's fields
function blockComments(text) {
    return (text || '').split('\n').filter(line => {
        const t = line.trim();
        return t.startsWith('//') && !/Duration:\s*\d+/i.test(t) && !/^\/\/\s*(?:note|props?|b[- ]?roll|on[- ]screen(?: text)?|slide)\s*:/i.test(t);
    });
}

function newSceneBlock(title) {
    return { type: 'scene', text: `### ${title}\n\n`, fresh: true };
}

function newShotBlock(camera) {
    return { type: 'shot', text: `! ${camera}\n\n`, fresh: true };
}

// A scene's heading set to `title`, the rest of its block untouched
function renameSceneBlock(block, title) {
    const lineEnd = block.text.indexOf('\n');
    const rest = lineEnd === -1 ? '\n' : block.text.slice(lineEnd);
    return { ...block, text: `### ${title}${rest}` };
}

// A shot's `## title` set (or taken out when it is the camera direction)
function renameShotBlock(block, title) {
    const lines = block.text.split('\n');
    // The title may be written above the marker (#324)
    const marker = Math.max(0, lines.findIndex(line => isShotMarkerLine(line.trim())));
    const camera = lines[marker].trim().replace(/^!\s*/, '');
    const at = lines.findIndex((line, i) => i !== marker && /^\s*##(?!#)/.test(line));
    const wanted = title.trim() && title.trim().toUpperCase() !== camera.toUpperCase();
    if (at !== -1) {
        if (wanted) lines[at] = `## ${title.trim()}`;
        else if (at === 0) {
            lines.splice(0, 1);
            while (lines.length && lines[0] === '') lines.splice(0, 1);
        } else {
            lines.splice(at, 1);
            // Leave one blank line where there were two
            if (lines[at - 1] === '' && lines[at] === '') lines.splice(at, 1);
        }
    } else if (wanted) {
        const after = lines[1] === '' ? 2 : 1;
        lines.splice(after, 0, `## ${title.trim()}`, '');
        if (after === 1) lines.splice(1, 0, '');
    }
    return { ...block, text: lines.join('\n') };
}

// A card rewritten from the card editor's fields, keeping its comments.
// A `// Duration:` line is written only when the old text had one or the
// duration is not what the words take to say.
function rewriteBlock(block, fields) {
    const comments = blockComments(block.text);
    let text;
    if (block.type === 'scene') {
        text = `### ${fields.title}\n\n`;
    } else {
        const camera = (fields.camera_direction || 'SHOT').trim();
        const titled = fields.title && fields.title.trim().toUpperCase() !== camera.toUpperCase();
        if (titled && /^\s*##(?!#)/.test(block.text)) {
            // Keep a title written above its marker there (#324)
            text = `## ${fields.title.trim()}\n! ${camera}\n\n`;
        } else {
            text = `! ${camera}\n\n`;
            if (titled) text += `## ${fields.title.trim()}\n\n`;
        }
    }
    if (comments.length) text += comments.join('\n') + '\n\n';
    const content = (fields.markdown_content || '').trim();
    if (content) text += content + '\n';
    if (block.type === 'shot' && fields.duration) {
        const hadDuration = /\/\/\s*Duration:\s*\d+/i.test(block.text);
        if (hadDuration || fields.duration !== calculateDuration(content)) {
            text += `\n// Duration: ${fields.duration}s\n`;
        }
    }
    return { ...block, text: endsInBlankLine(text) };
}

// ---- Moving cards in the script's text (issue 592) ----
// A card moves with its heading, words and notes. Two things around it stay
// where they are: a `---` after it, and plain `//` comments written right on
// top of the next heading (no blank line between), which are about the card
// below. Plain comments right on top of the moved card's own heading go with it.

// A `//` line that is a comment and nothing else: not a duration, not a note
function isPlainComment(line) {
    const t = line.trim();
    return t.startsWith('//') && !/Duration:\s*\d+/i.test(t) && !/^\/\/\s*(?:note|props?|b[- ]?roll|on[- ]screen(?: text)?|slide)\s*:/i.test(t);
}

// The plain comments at the end of a block's text, right on top of whatever follows
function takeAttachedComments(text) {
    const lines = text.split('\n');
    if (lines[lines.length - 1] === '') lines.pop();
    let at = lines.length;
    while (at > 0 && isPlainComment(lines[at - 1])) at--;
    if (at === lines.length || at === 0) return { rest: text, comments: '' };
    return { rest: lines.slice(0, at).join('\n') + '\n', comments: lines.slice(at).join('\n') + '\n' };
}

// The blank lines and `---` lines at the end of a block's text
function splitTrailingGap(text) {
    const lines = text.split('\n');
    let at = lines.length;
    while (at > 0 && (lines[at - 1].trim() === '' || lines[at - 1].trim() === '---')) at--;
    const body = lines.slice(0, at).join('\n') + '\n';
    return { body, rule: lines.slice(at).some(line => line.trim() === '---') };
}

function flatScriptBlocks(groups) {
    return groups.flatMap(group => (group.scene ? [group.scene] : []).concat(group.shots));
}

// Back to groups: shots before any scene keep a group with no scene
function groupScriptBlocks(blocks) {
    const groups = [];
    for (const block of blocks) {
        if (block.type === 'scene') groups.push({ scene: block, shots: [] });
        else {
            if (!groups.length) groups.push({ scene: null, shots: [] });
            groups[groups.length - 1].shots.push(block);
        }
    }
    return groups;
}

// Moves `count` blocks from flat place `from` to flat place `to`, counted in
// the list once they are taken out. Changes `script` ({ preamble, groups }).
function moveScriptBlocks(script, from, count, to) {
    const blocks = flatScriptBlocks(script.groups).map(block => ({ ...block }));
    const range = blocks.slice(from, from + count);
    const last = range.length - 1;
    // Comments on top of the next card stay with it
    let staying = '';
    if (from + count < blocks.length) {
        const taken = takeAttachedComments(range[last].text);
        range[last].text = taken.rest;
        staying = taken.comments;
    }
    // Comments on top of the first card come with it
    if (from > 0) {
        const taken = takeAttachedComments(blocks[from - 1].text);
        blocks[from - 1].text = taken.rest;
        range[0].text = taken.comments + range[0].text;
    }
    // A `---` after it stays where it was
    const gap = splitTrailingGap(range[last].text);
    range[last].text = gap.body;
    blocks.splice(from, count);
    if (gap.rule) {
        if (from > 0) blocks[from - 1].text = endsInBlankLine(blocks[from - 1].text) + '---\n\n';
        else script.preamble = (script.preamble ? endsInBlankLine(script.preamble) : '') + '---\n\n';
    }
    if (blocks[from]) blocks[from] = { ...blocks[from], text: staying + blocks[from].text, fresh: true };
    else if (staying) {
        if (from > 0) blocks[from - 1].text = endsInBlankLine(blocks[from - 1].text) + staying;
        else script.preamble += staying;
    }
    range[0].fresh = true;
    blocks.splice(to, 0, ...range);
    if (blocks[to + count]) blocks[to + count] = { ...blocks[to + count], fresh: true };
    script.groups = groupScriptBlocks(blocks);
    return script;
}

// The flat place of a group's scene (shot -1) or of one of its shots
function flatScriptPlace(groups, group, shot) {
    let at = 0;
    for (let g = 0; g < group; g++) at += (groups[g].scene ? 1 : 0) + groups[g].shots.length;
    return at + (groups[group]?.scene ? 1 : 0) + shot;
}

// Moves the shot at (group, shot) to be shot `toShot` of `toGroup`, a place
// counted with the shot already taken out
function moveScriptShot(script, group, shot, toGroup, toShot) {
    const from = flatScriptPlace(script.groups, group, shot);
    const after = script.groups.map((g, i) => (i === group ? { ...g, shots: g.shots.filter((_, s) => s !== shot) } : g));
    return moveScriptBlocks(script, from, 1, flatScriptPlace(after, toGroup, toShot));
}

// Moves the scene at `group`, with its shots, to be scene `toGroup`
function moveScriptScene(script, group, toGroup) {
    const moving = script.groups[group];
    if (!moving.scene) return script;
    const from = flatScriptPlace(script.groups, group, -1);
    const rest = script.groups.filter((_, i) => i !== group);
    // Shots written before any scene stay first
    if (rest[0] && !rest[0].scene) toGroup = Math.max(1, toGroup);
    const to = toGroup >= rest.length ? flatScriptBlocks(rest).length : flatScriptPlace(rest, toGroup, -1);
    return moveScriptBlocks(script, from, 1 + moving.shots.length, to);
}
