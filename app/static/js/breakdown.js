// Turns what the scanner found into the breakdown the panel shows (issue 359):
// each thing with a group, the shots that name it and whether it is already in
// the script as a "// Part:" or "// Prop:" line. Also writes those lines.
//
// Reads: breakdown_scan.js (candidates), breakdown_names.js (names),
// breakdown_words.js (the word list). Nothing here touches the page.

const breakdownWords = typeof module !== 'undefined' && typeof thingCategory === 'undefined'
    ? require('./breakdown_words.js') : null;
const categoryOfThing = (things, phrase) => (breakdownWords ? breakdownWords.thingCategory : thingCategory)(things, phrase);

// The groups of each writing style, in the order the panel shows them
const BREAKDOWN_GROUPS = {
    youtube: [['parts', 'Parts'], ['tools', 'Tools'], ['software', 'Software and files'], ['props', 'Props']],
    film: [['props', 'Props'], ['wardrobe', 'Wardrobe'], ['vehicles', 'Vehicles'], ['animals', 'Animals'], ['set', 'Set']],
};

// Things a maker works with rather than builds into the project
const BREAKDOWN_TOOLS = new Set(('soldering iron|iron|solder sucker|screwdriver|knife|craft knife|pliers|cutters|wire cutters|'
    + 'side cutters|wire strippers|strippers|multimeter|drill|saw|hacksaw|hammer|wrench|spanner|allen key|hex key|tweezers|'
    + 'glue gun|hot glue gun|heat gun|3d printer|printer|laser cutter|oscilloscope|file|clamp|vice|ruler|tape measure|'
    + 'calipers|scissors|helping hands|laptop|computer|camera|tripod|microphone|cutting mat|bench power supply|crimper|'
    + 'crimping tool|sandpaper|pencil|pen|marker|brush|paintbrush').split('|'));

// Names that are software wherever the script says them
const BREAKDOWN_SOFTWARE = new Set(('thonny|micropython|python|circuitpython|arduino ide|github|git|vs code|visual studio code|'
    + 'fusion 360|fusion|freecad|blender|cura|prusaslicer|orcaslicer|bambu studio|kicad|linux|raspberry pi os|docker|'
    + 'home assistant|chatgpt|claude|ollama|bettercad|tinkercad|openscad|onshape|final cut pro|davinci resolve|obs|'
    + 'node-red|mqtt|ros|ros2|javascript|html|css|rust|bash|windows|macos|ubuntu|pip|npm|homebrew|wokwi|platformio').split('|'));

// Software names for the names pass to find at the start of a sentence too.
// Only the unmistakable ones: "Python" yes, "Git" and "Fusion" are also words.
const BREAKDOWN_KNOWN_NAMES = [...BREAKDOWN_SOFTWARE].filter(name => !name.includes(' ')
    && !['git', 'fusion', 'claude', 'windows', 'rust', 'bash', 'pip', 'obs', 'ros', 'html', 'css'].includes(name));

// The lines that list a thing inside a shot, one word for each kind (issue 361).
// The same lines script_tags.js writes when words are tagged by hand.
const BREAKDOWN_CUE_LINE = /^\/\/\s*(parts?|props?|tools?|software|wardrobe|vehicles?|animals?|set)\s*:\s*(.*)$/i;
const BREAKDOWN_CUE_GROUPS = {
    part: 'parts', tool: 'tools', software: 'software', prop: 'props',
    wardrobe: 'wardrobe', vehicle: 'vehicles', animal: 'animals', set: 'set',
};
const BREAKDOWN_CUE_WORDS = {
    part: 'Part', tool: 'Tool', software: 'Software', prop: 'Prop',
    wardrobe: 'Wardrobe', vehicle: 'Vehicle', animal: 'Animal', set: 'Set',
};

// A project's own categories (issue 362), set from its stored choices before a
// breakdown is built: { own: [{ name }], show: [group], hide: [group or "own:key"] }.
// An own category's group and cue are both "own:" and its name in lower case,
// and its lines start with its name: "// Camera gear: overhead rig".
const BREAKDOWN_OWN_LINE = /^\/\/\s*([^:/]{1,40}?)\s*:\s*(.*)$/;
let breakdownCategories = { own: [], show: [], hide: [] };

function setBreakdownCategories(choices) {
    const own = [];
    for (const category of (choices && choices.own) || []) {
        const name = String((category && category.name) || '').replace(/\s+/g, ' ').trim();
        if (name && !own.some(other => breakdownKey(other.name) === breakdownKey(name))) own.push({ name });
    }
    breakdownCategories = { own, show: [...((choices && choices.show) || [])], hide: [...((choices && choices.hide) || [])] };
}

function ownGroup(name) {
    return `own:${breakdownKey(name)}`;
}

function ownCategory(group) {
    return breakdownCategories.own.find(category => ownGroup(category.name) === group) || null;
}

// A line read as one that lists things: { cue, text } or null
function readCueLine(raw) {
    const line = raw.trim();
    const match = line.match(BREAKDOWN_CUE_LINE);
    if (match) return { cue: cueKind(match[1]), text: match[2] };
    const mine = line.match(BREAKDOWN_OWN_LINE);
    return mine && ownCategory(ownGroup(mine[1])) ? { cue: ownGroup(mine[1]), text: mine[2] } : null;
}

// The groups a project works with, in the order the list shows them: its
// style's, any built-in one it shows as well, then its own. `hidden: true`
// marks the ones it has switched off, which only show what is already in the script.
function breakdownGroups(style) {
    const usual = BREAKDOWN_GROUPS[style] || BREAKDOWN_GROUPS.film;
    const others = Object.values(BREAKDOWN_GROUPS).flat().filter(([id]) => !usual.some(([own]) => own === id));
    const extra = others.filter(([id], index) => breakdownCategories.show.includes(id) && others.findIndex(([other]) => other === id) === index);
    return [...usual, ...extra, ...breakdownCategories.own.map(category => [ownGroup(category.name), category.name])]
        .map(([id, title]) => ({ id, title, hidden: breakdownCategories.hide.includes(id) }));
}

function cueKind(word) {
    const lower = word.toLowerCase();
    return BREAKDOWN_CUE_GROUPS[lower] ? lower : lower.replace(/s$/, '');
}

function breakdownKey(name) {
    return String(name || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

// The shots of a script, numbered as breakdown_scan.js numbers them:
// [{ label: "2.1", start, end, direction, section }] with `end` past the last line
function scriptShots(markdown) {
    const lines = String(markdown || '').replace(/\r\n/g, '\n').split('\n');
    const shots = [];
    let section = '';
    let sectionNumber = 0;
    let shotNumber = 0;
    const close = (at) => { if (shots.length && shots[shots.length - 1].end === null) shots[shots.length - 1].end = at; };
    lines.forEach((raw, index) => {
        const line = raw.trim();
        if (line.startsWith('###')) {
            close(index);
            section = line.replace(/^###\s*/, '').trim();
            sectionNumber += 1;
            shotNumber = 0;
        } else if (line.startsWith('!') && line.length > 1) {
            close(index);
            shotNumber += 1;
            shots.push({
                label: `${Math.max(sectionNumber, 1)}.${shotNumber}`,
                start: index,
                end: null,
                direction: line.slice(1).trim(),
                section,
            });
        }
    });
    close(lines.length);
    return shots;
}

// A cue's names: "// Props: tape, servo x4" is two, "// Part: Pico - https://…" is one
function cueNames(cue, text) {
    if (cue === 'part') {
        const name = text.replace(/\[([^\]\n]+)\]\((?:https?:\/\/)[^)\s]+\)/g, '$1').split(/\s+[-–—]\s+https?:\/\//)[0]
            .replace(/\s*https?:\/\/\S+\s*$/, '').trim();
        return name ? [name] : [];
    }
    return text.split(',').map(piece => piece.trim()
        .replace(/(?:\s+|\s*\()[x×]\s*\d{1,3}\s*\)?$/i, '').replace(/^\d{1,3}\s*[x×]\s+/i, '').trim()).filter(Boolean);
}

// The lines already in a script that list a thing:
// [{ name, cue: 'part' | 'prop' | 'tool' | ..., shot, line }]
function scriptCues(markdown) {
    const lines = String(markdown || '').replace(/\r\n/g, '\n').split('\n');
    const shots = scriptShots(markdown);
    const cues = [];
    lines.forEach((raw, index) => {
        const read = readCueLine(raw);
        if (!read) return;
        const shot = shots.find(s => index > s.start && index < s.end);
        for (const name of cueNames(read.cue, read.text)) cues.push({ name, cue: read.cue, shot: shot ? shot.label : '', line: index });
    });
    return cues;
}

// Which line a group's things are written as
function cueForGroup(group) {
    if (ownCategory(group)) return group;
    return Object.keys(BREAKDOWN_CUE_GROUPS).find(cue => BREAKDOWN_CUE_GROUPS[cue] === group) || 'prop';
}

// The group a line written by hand belongs to. A kind the style has no group
// for goes in its first group: a "// Part:" line in a film script is a prop.
function groupForCue(cue, style) {
    if (ownCategory(cue)) return cue;
    const groups = (BREAKDOWN_GROUPS[style] || BREAKDOWN_GROUPS.film).map(([id]) => id);
    const group = BREAKDOWN_CUE_GROUPS[cue];
    return groups.includes(group) ? group : groups[0];
}

function cueLine(cue, name) {
    const own = ownCategory(cue);
    return `// ${own ? own.name : BREAKDOWN_CUE_WORDS[cue] || 'Prop'}: ${name}`;
}

// The script with a line for `name` in each of these shots that has none yet.
// The line goes after the shot's last words. Returns { markdown, added: [labels] }.
function addCueLines(markdown, name, cue, shotLabels) {
    const lines = String(markdown || '').replace(/\r\n/g, '\n').split('\n');
    const key = breakdownKey(name);
    const has = new Set(scriptCues(markdown).filter(c => breakdownKey(c.name) === key).map(c => c.shot));
    const wanted = scriptShots(markdown).filter(shot => shotLabels.includes(shot.label) && !has.has(shot.label));
    // Last shot first, so the line numbers of the earlier ones stay true
    for (const shot of [...wanted].reverse()) {
        let at = shot.end;
        while (at > shot.start + 1 && !lines[at - 1].trim()) at--;
        lines.splice(at, 0, cueLine(cue, name));
    }
    return { markdown: lines.join('\n'), added: wanted.map(shot => shot.label) };
}

// The script without any line for `name`. One name in a "// Props: a, b" line
// is taken out of the line; the others stay.
function removeCueLines(markdown, name) {
    const key = breakdownKey(name);
    const out = [];
    let removed = 0;
    for (const raw of String(markdown || '').replace(/\r\n/g, '\n').split('\n')) {
        const read = readCueLine(raw);
        if (!read) { out.push(raw); continue; }
        const cue = read.cue;
        const match = [raw, cue, read.text];
        const names = cueNames(cue, match[2]);
        if (!names.some(n => breakdownKey(n) === key)) { out.push(raw); continue; }
        removed += 1;
        if (cue !== 'part' && names.length > 1) {
            const kept = match[2].split(',').filter(piece => breakdownKey(cueNames(cue, piece)[0]) !== key).map(piece => piece.trim());
            out.push(`${raw.slice(0, raw.indexOf(':') + 1)} ${kept.join(', ')}`);
        }
    }
    return { markdown: out.join('\n'), removed };
}

function sentenceCase(name) {
    return name ? name[0].toUpperCase() + name.slice(1) : name;
}

// The group and name of one scanned candidate, or null when it is not a thing.
// The words the scanner joined are tried whole, then one at a time from the
// end, because the tagger sometimes takes a verb into the run ("van rolls").
function classifyCandidate(candidate, things) {
    const whole = categoryOfThing(things, candidate.described) || categoryOfThing(things, candidate.phrase);
    if (whole) {
        const phraseWords = candidate.phrase.split(' ').length;
        const matchWords = whole.match.split(' ').length;
        return { category: whole.category, name: matchWords > phraseWords ? whole.match : candidate.phrase, match: whole.match };
    }
    const words = candidate.phrase.split(' ');
    for (let i = words.length - 2; i >= 0; i--) {
        const one = categoryOfThing(things, words[i]);
        if (one) return { category: one.category, name: words.slice(0, i + 1).join(' '), match: one.match };
    }
    return null;
}

function youtubeGroup(category, name, match) {
    if (BREAKDOWN_TOOLS.has(breakdownKey(name)) || BREAKDOWN_TOOLS.has(match)) return 'tools';
    if (category === 'set') return null; // desks and walls are not something to bring
    return 'parts';
}

// A name written inside a longer phrase keeps its capitals: "sg90 servo" -> "SG90 servo"
function withNameCasing(phrase, names) {
    let out = phrase;
    for (const name of names) {
        const at = ` ${out.toLowerCase()} `.indexOf(` ${name.toLowerCase()} `);
        if (at !== -1) out = out.slice(0, at) + name + out.slice(at + name.length);
    }
    return out;
}

// Short forms that are written in capitals: "usb cable" -> "USB cable"
const BREAKDOWN_ACRONYMS = new Set('usb led leds lcd oled gpio pla petg abs pwm hdmi sd pcb dc ac ir i2c spi uart cpu gpu ssd nas rgb usb-c nfc rfid gps'.split(' '));

function withAcronyms(phrase) {
    return phrase.split(' ').map(word => (BREAKDOWN_ACRONYMS.has(word.toLowerCase())
        ? (word.toLowerCase() === 'leds' ? 'LEDs' : word.toUpperCase()) : word)).join(' ');
}

function shotOrder(a, b) {
    const [as, an] = a.split('.').map(Number);
    const [bs, bn] = b.split('.').map(Number);
    return as - bs || an - bn;
}

/**
 * The breakdown of a script.
 *
 * candidates: scanScript's list; names: findNames' list; things: the word list;
 * style: 'youtube' or 'film'; markdown: the script, for its shots and cue lines;
 * screenShots: labels of the shots that are screen recordings;
 * choices: what the owner decided, { dismissed: [key], names: {key: name}, groups: {key: group} }.
 *
 * Returns { groups: [{ id, title, items }], dismissed: [item], total } where an item is
 * { key, name, group, shots: [label], action, dialogue, saidOnly, onScreen, inScript, byHand }.
 */
function buildBreakdown({ candidates = [], names = [], things = new Map(), style = 'film', markdown = '', screenShots = [], choices = {} } = {}) {
    const youtube = style === 'youtube';
    const screen = new Set(screenShots);
    const items = new Map();
    const aliases = new Map(); // every way an item is written -> its key
    const put = (rawName, group, source, { byHand = false, scanKey = breakdownKey(rawName) } = {}) => {
        const renamed = choices.names && choices.names[scanKey];
        const name = renamed || rawName;
        const key = renamed ? breakdownKey(renamed) : scanKey;
        const chosen = choices.groups && (choices.groups[scanKey] || choices.groups[key]);
        const at = aliases.get(key) || key;
        if (!items.has(at)) {
            items.set(at, { key: at, keys: new Set(), name: sentenceCase(name), group: chosen || group, shots: new Set(), action: 0, dialogue: 0, inScript: false, byHand, first: Infinity });
        }
        const item = items.get(at);
        item.keys.add(scanKey);
        aliases.set(key, at);
        aliases.set(breakdownKey(name), at);
        if (source) {
            item.action += source.action || 0;
            item.dialogue += source.dialogue || 0;
            for (const found of source.found || []) {
                if (found.shot) item.shots.add(found.shot);
                item.first = Math.min(item.first, found.line);
            }
            item.byHand = false;
        }
        return item;
    };

    const nameList = names.map(n => n.name).sort((a, b) => b.length - a.length);
    const insideName = (phrase, name) => name.length > phrase.length && ` ${name.toLowerCase()} `.includes(` ${phrase} `);
    for (const candidate of candidates) {
        const sorted = classifyCandidate(candidate, things);
        if (!sorted) continue;
        const group = youtube ? youtubeGroup(sorted.category, sorted.name, sorted.match) : sorted.category;
        if (!group) continue;
        // "raspberry" and "pico" are the Raspberry Pi Pico the names pass lists
        if (youtube && nameList.some(name => insideName(sorted.name, name))) continue;
        const inside = nameList.filter(name => ` ${sorted.name} `.includes(` ${name.toLowerCase()} `));
        const scanKey = sorted.name === candidate.phrase ? candidate.key : breakdownKey(sorted.name);
        put(withAcronyms(withNameCasing(sorted.name, inside)), group, candidate, { scanKey });
    }
    // Names of products, software and files matter to a maker; a film script's
    // names are mostly people and places, so there they only shape the casing above
    if (youtube) {
        for (const found of names) {
            const key = breakdownKey(found.name);
            if (nameList.some(name => insideName(key, name))) continue;
            const within = [...items.values()].find(item => ` ${item.key} `.includes(` ${key} `));
            if (within && within.key !== key) continue; // already shown as "SG90 servo"
            const shots = found.found.map(f => f.shot).filter(Boolean);
            const onlyOnScreen = shots.length > 0 && shots.every(shot => screen.has(shot));
            const software = found.kind === 'file' || BREAKDOWN_SOFTWARE.has(key) || onlyOnScreen;
            const group = software ? 'software' : BREAKDOWN_TOOLS.has(key) ? 'tools' : 'parts';
            const item = put(found.name, within ? within.group : group, found);
            item.name = (choices.names && choices.names[key]) || found.name;
        }
    }
    // "the servo" after "SG90 servos" is the same thing: a single word joins the
    // one longer item that ends with it
    for (const item of [...items.values()]) {
        if (item.key.includes(' ')) continue;
        const longer = [...items.values()].filter(other => other.key.endsWith(` ${item.key}`));
        if (longer.length !== 1) continue;
        const into = longer[0];
        into.action += item.action;
        into.dialogue += item.dialogue;
        item.shots.forEach(shot => into.shots.add(shot));
        item.keys.forEach(key => into.keys.add(key));
        into.first = Math.min(into.first, item.first);
        items.delete(item.key);
        for (const [alias, at] of aliases) if (at === item.key) aliases.set(alias, into.key);
    }
    // Lines already in the script: mark what they name, and list what only they name
    for (const cue of scriptCues(markdown)) {
        const key = breakdownKey(cue.name);
        const item = items.get(aliases.get(key)) || put(cue.name, groupForCue(cue.cue, style), null, { byHand: true });
        if (item.byHand) item.name = cue.name;
        item.inScript = true;
        if (item.byHand && cue.shot) item.shots.add(cue.shot);
        item.first = Math.min(item.first, cue.line);
    }

    const dismissedKeys = new Set(choices.dismissed || []);
    const shownGroups = breakdownGroups(style);
    const known = new Set(shownGroups.map(group => group.id));
    const all = [...items.values()].filter(item => known.has(item.group)).map(item => ({
        key: item.key,
        keys: [...item.keys],
        name: item.name,
        group: item.group,
        shots: [...item.shots].sort(shotOrder),
        action: item.action,
        dialogue: item.dialogue,
        saidOnly: !item.byHand && item.action === 0 && item.dialogue > 0,
        onScreen: item.shots.size > 0 && [...item.shots].every(shot => screen.has(shot)),
        inScript: item.inScript,
        byHand: item.byHand,
        first: item.first,
    }));
    const isDismissed = (item) => !item.inScript && item.keys.some(key => dismissedKeys.has(key));
    // What is seen comes before what is only said, each in script order
    const showing = all.filter(item => !isDismissed(item))
        .sort((a, b) => Number(a.saidOnly) - Number(b.saidOnly) || a.first - b.first);
    // A category switched off suggests nothing, but still lists what the script already has
    const groups = shownGroups
        .map(({ id, title, hidden }) => ({ id, title, items: showing.filter(item => item.group === id && (!hidden || item.inScript)) }))
        .filter(group => group.items.length);
    return { groups, dismissed: all.filter(isDismissed).sort((a, b) => a.first - b.first), total: groups.reduce((sum, group) => sum + group.items.length, 0) };
}

// "Shots 2.1, 4.1 · said aloud": where a thing is, in the panel's words
function breakdownWhere(item) {
    const parts = [];
    if (item.shots.length) parts.push(`${item.shots.length === 1 ? 'Shot' : 'Shots'} ${item.shots.join(', ')}`);
    if (item.byHand) parts.push('added by hand');
    else if (item.saidOnly) parts.push('said aloud only');
    else if (item.dialogue) parts.push('said aloud');
    if (item.onScreen) parts.push('screen recording');
    return parts.join(' · ');
}

if (typeof module !== 'undefined') {
    module.exports = {
        BREAKDOWN_GROUPS, setBreakdownCategories, breakdownGroups, BREAKDOWN_KNOWN_NAMES, breakdownKey, scriptShots, scriptCues, cueForGroup, groupForCue,
        addCueLines, removeCueLines, classifyCandidate, buildBreakdown, breakdownWhere,
    };
}
