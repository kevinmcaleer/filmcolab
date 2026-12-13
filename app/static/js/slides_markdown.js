// Slide markdown (epic 451, issue 445): the format pykeynote reads, split into
// slides for the preview. It follows pykeynote's parse_markdown: a line of ---
// starts a slide (not inside a ``` fence), settings are HTML comments, the
// first # heading is the title, a ## straight after it the subtitle, - * + are
// bullets indented two spaces a level, ![alt](src "x,y wxh") is an image or
// video, pipe rows are a table, and everything after a ??? line is notes.

const SLIDE_COMMENT = /^<!--\s*(.*?)\s*-->$/;
const SLIDE_IMAGE = /^!\[([^\]]*)\]\(\s*(\S+?)(?:\s+"([^"]*)")?\s*\)$/;
const SLIDE_HEADING = /^#{1,6}\s+(.*)$/;
const SLIDE_BULLET = /^(\s*)(?:[-*+]|\d+[.)])\s+(.*)$/;
const SLIDE_TABLE_ROW = /^\s*\|.*\|\s*$/;
const SLIDE_TABLE_RULE = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;
const SLIDE_MEDIA = /\.(mp4|m4v|mov|m4a)$/i;

// The markdown's lines grouped into slide blocks, each with the line it starts on
function slideBlocks(markdown) {
    const blocks = [{ start: 0, lines: [] }];
    let inFence = false;
    (markdown || '').split('\n').forEach((line, index) => {
        if (line.trim().startsWith('```')) inFence = !inFence;
        if (!inFence && line.trim() === '---') {
            blocks.push({ start: index + 1, lines: [] });
        } else {
            blocks[blocks.length - 1].lines.push(line);
        }
    });
    return blocks;
}

function cleanSlideText(text) {
    return text.replace(/\\([\\`*_#[\]()!>|-])/g, '$1').trim();
}

function tableCells(line) {
    return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cleanSlideText(cell));
}

function parseTable(lines) {
    const rule = lines.findIndex(line => SLIDE_TABLE_RULE.test(line));
    const rows = lines.filter((_, i) => i !== rule).map(tableCells);
    return { rows, headerRows: rule < 0 ? 0 : rule };
}

// A setting comment as { key, value }: <!-- build: title, wipe --> is { key: 'build', value: 'title, wipe' }
function parseSetting(text) {
    const at = text.indexOf(':');
    if (at < 0) return { key: text.trim().toLowerCase(), value: '' };
    return { key: text.slice(0, at).trim().toLowerCase(), value: text.slice(at + 1).trim() };
}

function parseSlideBlock(block) {
    const slide = {
        start: block.start, end: block.start + block.lines.length - 1,
        title: null, subtitle: null, paragraphs: [], images: [], tables: [], settings: [], notes: null,
    };
    let notes = null;
    let pending = [];
    let table = [];
    const flush = () => {
        if (pending.length) {
            slide.paragraphs.push({ text: cleanSlideText(pending.map(l => l.trim()).join(' ')), level: 0, bullet: false });
            pending = [];
        }
        if (table.length) {
            slide.tables.push(parseTable(table));
            table = [];
        }
    };
    for (const line of block.lines) {
        const stripped = line.trim();
        if (notes !== null) {
            notes.push(line);
            continue;
        }
        if (stripped === '???') {
            flush();
            notes = [];
            continue;
        }
        const comment = stripped.match(SLIDE_COMMENT);
        if (comment) {
            flush();
            slide.settings.push(parseSetting(comment[1]));
            continue;
        }
        const image = stripped.match(SLIDE_IMAGE);
        if (image) {
            flush();
            slide.images.push({ alt: image[1], src: image[2], frame: image[3] || null, media: SLIDE_MEDIA.test(image[2]) });
            continue;
        }
        const heading = stripped.match(SLIDE_HEADING);
        const nothingYet = !slide.paragraphs.length && !pending.length;
        if (heading && slide.title === null && nothingYet) {
            slide.title = cleanSlideText(heading[1]);
            continue;
        }
        if (heading && stripped.startsWith('## ') && slide.title !== null && slide.subtitle === null && nothingYet) {
            slide.subtitle = cleanSlideText(heading[1]);
            continue;
        }
        if (SLIDE_TABLE_ROW.test(line) && !pending.length) {
            table.push(line);
            continue;
        }
        if (table.length) flush();
        const bullet = line.match(SLIDE_BULLET);
        if (bullet) {
            flush();
            const indent = bullet[1].replace(/\t/g, '    ').length;
            slide.paragraphs.push({ text: cleanSlideText(bullet[2]), level: Math.floor(indent / 2), bullet: true });
            continue;
        }
        if (!stripped) {
            flush();
            continue;
        }
        pending.push(line);
    }
    flush();
    if (notes !== null) slide.notes = notes.join('\n').trim();
    return slide;
}

function slideIsEmpty(block) {
    return !block.lines.some(line => line.trim());
}

// The slides in the markdown, skipping empty blocks, each with its first and last line
function parseSlides(markdown) {
    return slideBlocks(markdown).filter(block => !slideIsEmpty(block)).map(parseSlideBlock);
}

// The slide holding the given line, by index in parseSlides, or -1
function slideAtLine(slides, line) {
    let found = -1;
    slides.forEach((slide, index) => {
        if (slide.start <= line) found = index;
    });
    return found;
}

// The value of a slide's setting, such as its layout, or null
function slideSetting(slide, key) {
    const setting = slide.settings.find(s => s.key === key);
    return setting ? setting.value : null;
}

if (typeof module !== 'undefined') {
    module.exports = { parseSlides, slideAtLine, slideSetting, parseSetting };
}
