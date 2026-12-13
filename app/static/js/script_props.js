// Props a shot needs, read from "// Prop:" lines in its script (issue 360).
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

if (typeof module !== 'undefined') {
    module.exports = { parseProp, propsIn, propLine, withProps, projectPropNames };
}
