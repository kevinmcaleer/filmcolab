// Scripts written as plain headings and paragraphs (issue #323): tell the
// writer their text isn't in a scene yet, and turn `#` headings into scenes
// and paragraphs into shots when they ask.

const SCENE_HINT_TEXT = "This text isn't in a scene yet.";
const SCENE_HINT_EXAMPLE = "This text isn't in a scene yet. Start one with a line such as ### Intro.";
const PLAIN_SHOT_MARKER = '! SHOT';

function isCommentLine(trimmed) {
    return trimmed.startsWith('//');
}

// The heading level a plainly written script uses: '#' if any line starts with
// a single #, else '##', else null. Scene headings (###) are never plain.
function plainHeadingLevel(lines) {
    const trimmedLines = lines.map(line => line.trim());
    if (trimmedLines.some(t => /^#(?!#)\s*\S/.test(t))) return '#';
    if (trimmedLines.some(t => /^##(?!#)\s*\S/.test(t))) return '##';
    return null;
}

function isPlainHeading(trimmed, level) {
    if (level === '#') return /^#(?!#)\s*\S/.test(trimmed);
    return level === '##' && /^##(?!#)\s*\S/.test(trimmed);
}

function hasSceneHeading(lines) {
    return lines.some(line => line.trim().startsWith('###'));
}

function hasWords(lines) {
    return lines.some(line => {
        const trimmed = line.trim();
        return trimmed && !isCommentLine(trimmed) && !(trimmed.startsWith('!') && trimmed.length > 1);
    });
}

// What to say under the editor about a script with words but no scene
// heading: { text, canMakeScenes }, or null when there is nothing to say
function sceneHint(markdown) {
    const lines = (markdown || '').split('\n');
    if (hasSceneHeading(lines) || !hasWords(lines)) return null;
    if (plainHeadingLevel(lines)) return { text: SCENE_HINT_TEXT, canMakeScenes: true };
    return { text: SCENE_HINT_EXAMPLE, canMakeScenes: false };
}

function isListItem(trimmed) {
    return /^([-*+]|\d+[.)])\s/.test(trimmed);
}

function nextContentLine(lines, from) {
    for (let i = from; i < lines.length; i++) {
        if (lines[i].trim()) return lines[i].trim();
    }
    return '';
}

/**
 * The script with each plain heading (`# Hook`, or `## Hook` when the script
 * has no single-# headings) as a scene heading and each paragraph under it as
 * a shot. A list stays in the shot of the paragraph above it, and a section
 * that already has a shot marker is left as written. `! SHOT` lines added
 * above a heading when the text was saved are taken out. Text above the first
 * heading is kept as it is.
 *
 * Returns { markdown, scenes, shots }, or null when there are no headings.
 */
function makeScenesFromHeadings(markdown) {
    const lines = (markdown || '').split('\n');
    const level = plainHeadingLevel(lines);
    if (!level) return null;

    const out = [];
    let scenes = 0;
    let shots = 0;
    let inSection = false;
    let sectionHasMarker = false;
    let inParagraph = false;
    let lastParagraphWasShot = false;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const trimmed = line.trim();

        if (trimmed === PLAIN_SHOT_MARKER && isPlainHeading(nextContentLine(lines, i + 1), level)) {
            // Added when the text was saved; the heading becomes a scene instead
            while (i + 1 < lines.length && !lines[i + 1].trim()) i++;
            continue;
        }
        if (isPlainHeading(trimmed, level)) {
            out.push(`### ${trimmed.replace(/^#+\s*/, '')}`);
            scenes++;
            inSection = true;
            sectionHasMarker = false;
            inParagraph = false;
            lastParagraphWasShot = false;
            continue;
        }
        if (!trimmed) {
            inParagraph = false;
            out.push(line);
            continue;
        }
        if (trimmed.startsWith('!') && trimmed.length > 1) {
            sectionHasMarker = true;
            out.push(line);
            continue;
        }
        const startsParagraph = !inParagraph && !isCommentLine(trimmed) && !trimmed.startsWith('##');
        if (startsParagraph) inParagraph = true;
        if (startsParagraph && inSection && !sectionHasMarker) {
            if (isListItem(trimmed) && lastParagraphWasShot) {
                out.push(line);
                continue;
            }
            if (out.length && out[out.length - 1].trim()) out.push('');
            out.push(PLAIN_SHOT_MARKER, '');
            shots++;
            lastParagraphWasShot = true;
        }
        out.push(line);
    }
    return { markdown: out.join('\n'), scenes, shots };
}

if (typeof module !== 'undefined') {
    module.exports = { sceneHint, makeScenesFromHeadings };
}
