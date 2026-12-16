// Story beats: helper cards beside the script for telling a better story.
//
// A card is one idea (a hook, a setback, a payoff) with a question to answer
// and an example. Using a card writes a line into the section, `// Beat: Setback`,
// the same way a tag is a line, so the script stays the one record and the
// outline can show the story's shape. A story shape is a short list of beats
// in order; the panel says which of them the script has and offers the card
// for the one that is missing nearest to where you are writing.
//
// Fetched when the Story panel is first opened (loadStoryBeats in
// script_outline.js), so the project page does not pay for it on every visit.
// The first half is plain rules, shared with the tests; the second half is the
// panel.

const STORY_GROUPS = { opening: 'Opening', character: 'Character', conflict: 'Conflict', middle: 'Middle', ending: 'Ending' };

// `example` is for a maker or tutorial video, `film` for a drama. `missing`
// is said when the chosen shape wants the beat and the script has none.
const STORY_CARDS = [
    { name: 'Hook', group: 'opening',
        question: 'What do you promise in the first 15 seconds, and why would someone stay for it?',
        example: '“What if a robot arm could pass you a biscuit, for under twenty pounds? By the end of this video yours will.”',
        film: 'Open on the one picture that makes us ask what happened here.',
        missing: 'There is no hook yet. Say what the viewer gets, before anything else.' },
    { name: 'Open loop', group: 'opening',
        question: 'What question can you raise now and only answer near the end?',
        example: '“One of these four servos is about to ruin my afternoon. I’ll show you which, and why, later on.”',
        film: 'A locked drawer in scene one that nobody opens until the last act.' },
    { name: 'Stakes', group: 'opening',
        question: 'Why does this matter, and what is lost if it does not work?',
        example: '“Most arm kits cost over a hundred pounds and hide how they work. This one you can understand in an afternoon.”',
        film: 'If she misses the train, the letter arrives before she does.',
        missing: 'Nothing is at stake yet. Say why it matters before you start building.' },
    { name: 'Your arc', group: 'character',
        question: 'Where do you start, what do you want, and how are you different at the end?',
        example: 'Start: “I have never soldered anything.” End: “I fixed a joint on camera and it held.”',
        film: 'She begins by hiding the mistake and ends by owning it in front of everyone.' },
    { name: 'The viewer as hero', group: 'character',
        question: 'Who is watching, what do they want, and what will they be able to do afterwards?',
        example: '“If you have a Pico in a drawer and no idea what to do with it, this is for you.”',
        film: 'Give the audience someone whose want they share in the first minute.' },
    { name: 'Want and need', group: 'character',
        question: 'What does the character chase, and what do they really need instead?',
        example: 'You wanted a faster build. You needed to understand why the slow way works.',
        film: 'He wants the promotion. He needs to stop measuring himself against his brother.' },
    { name: 'Attempt', group: 'conflict',
        question: 'What is the first thing you try, and what do you expect to happen?',
        example: '“The obvious way is to power all four servos from the Pico. Let’s try it.”',
        film: 'She asks politely first, sure that will be enough.' },
    { name: 'Setback', group: 'conflict',
        question: 'What went wrong the first time, and what did it cost you?',
        example: '“The arm twitched, then the Pico reset. Four servos pull more current than USB can give.”',
        film: 'The door she counted on is already locked from the other side.',
        missing: 'Nothing goes wrong yet. A setback is what makes the payoff feel earned.' },
    { name: 'Turning point', group: 'conflict',
        question: 'What did you learn or change that made it work?',
        example: '“A separate five volt supply for the servos, and one shared ground. That is the whole fix.”',
        film: 'He stops arguing and hands over the keys.',
        missing: 'There is no turning point yet. Show the moment the problem gives way.' },
    { name: 'Payoff', group: 'ending',
        question: 'Where do we see the promise from the hook kept, on screen?',
        example: '“And there it is. One biscuit, delivered by a robot you built yourself.”',
        film: 'The drawer opens, and it holds what we feared and hoped for.',
        missing: 'The promise is never paid off. End on the thing working.' },
    { name: 'Next step', group: 'ending',
        question: 'What is the one thing the viewer should do or watch next?',
        example: '“Next week we teach it to see. The link is on screen now.”',
        film: 'Leave one door open for what these people do tomorrow.' },
    // Before and after
    { name: 'After', group: 'opening',
        question: 'What does the finished thing look like, shown before you explain anything?',
        example: 'Ten seconds of the tidy desk, cables gone, before a word about how.',
        film: 'Begin at the wedding, then go back a year.',
        missing: 'Show the end result first. It is the reason to keep watching.' },
    { name: 'Before', group: 'opening',
        question: 'What was it like before, in a way the viewer will recognise?',
        example: '“This was my desk in March. I could not find the soldering iron for a week.”',
        film: 'The same kitchen, a year earlier, with one more chair at the table.',
        missing: 'There is no before yet. Without it the after has nothing to beat.' },
    { name: 'The change', group: 'middle',
        question: 'What single decision turned the before into the after?',
        example: '“I stopped buying storage and started throwing parts away.”',
        film: 'The afternoon she decides not to go back.',
        missing: 'Name the one change. It is the idea people will take away.' },
    { name: 'How', group: 'middle',
        question: 'What are the steps, in the order someone else could follow?',
        example: 'Three steps on screen: sort, label, mount.',
        film: 'The work itself, shown plainly, one piece at a time.',
        missing: 'The steps are missing. Show how, so the viewer can do it too.' },
    // Three acts
    { name: 'Set-up', group: 'opening',
        question: 'Who is this, where are we, and what is normal for them?',
        example: 'Your bench on an ordinary evening, and the project that has sat unfinished.',
        film: 'A night porter, a quiet hotel, and the routine he has kept for years.',
        missing: 'There is no set-up yet. Show what normal looks like first.' },
    { name: 'Inciting moment', group: 'opening',
        question: 'What happens that means things cannot stay as they were?',
        example: 'A viewer’s comment: “Bet you can’t make it walk.”',
        film: 'A guest checks in under the name of a man who died there.',
        missing: 'Nothing sets the story going yet. What breaks the routine?' },
    { name: 'Midpoint', group: 'middle',
        question: 'What changes halfway that raises the stakes or turns the goal around?',
        example: 'It walks, but only backwards, and now you want to know why.',
        film: 'He learns the guest came looking for him.',
        missing: 'The middle has no turn. Change the goal or raise the stakes halfway.' },
    { name: 'Crisis', group: 'conflict',
        question: 'What is the worst moment, when it looks as if it will fail?',
        example: 'The last spare servo strips its gears the night before filming.',
        film: 'He has the proof and nobody left to show it to.',
        missing: 'There is no low point yet. Let it nearly fail before it works.' },
    { name: 'Resolution', group: 'ending',
        question: 'How does it end, and what is the new normal?',
        example: 'It walks across the bench, and the comment gets its reply.',
        film: 'The same desk at dawn, and a different man behind it.',
        missing: 'The story does not resolve yet. Show how things stand at the end.' },
    // Question and answer
    { name: 'Question', group: 'opening',
        question: 'What one question does this video answer, in the viewer’s own words?',
        example: '“Why do cheap servos jitter?”',
        film: 'What did she see from the window that night?',
        missing: 'Ask the question first, the way a viewer would type it.' },
    { name: 'First answer', group: 'middle',
        question: 'What is the answer most people give, and where does it fall short?',
        example: '“People say it is bad code. It is not, and here is the test that shows it.”',
        film: 'The version everyone in the village already believes.',
        missing: 'Start with the common answer, so you can show why it falls short.' },
    { name: 'Better answer', group: 'middle',
        question: 'What gets closer to the truth, and what does it still leave out?',
        example: '“A capacitor helps. Watch the trace. But it still twitches under load.”',
        film: 'What the neighbour saw, which fits better and still leaves a gap.',
        missing: 'Add a better answer between the common one and the real one.' },
    { name: 'Real answer', group: 'ending',
        question: 'What is the real answer, and how can the viewer check it themselves?',
        example: '“The supply sags. Measure yours with a meter and you will see the same dip.”',
        film: 'What really happened, shown and not told.',
        missing: 'The real answer is missing. Give it, and a way to check it.' },
];

const STORY_SHAPES = [
    { id: 'problem', name: 'Problem, attempt, setback, fix', about: 'Best for builds and tutorials. The setback is the story.',
        beats: ['Hook', 'Stakes', 'Setback', 'Turning point', 'Payoff'] },
    { id: 'before-after', name: 'Before and after', about: 'Show the end result first, then how you got there.',
        beats: ['After', 'Before', 'The change', 'How', 'Payoff'] },
    { id: 'three-acts', name: 'Three acts', about: 'For films and sketches: set up, confront, resolve.',
        beats: ['Set-up', 'Inciting moment', 'Midpoint', 'Crisis', 'Resolution'] },
    { id: 'question', name: 'Question and answer', about: 'For explainers: one question, three attempts at an answer.',
        beats: ['Question', 'First answer', 'Better answer', 'Real answer'] },
];

const BEAT_LINE = /^\s*\/\/\s*beats?\s*:\s*(.+?)\s*$/i;
const SECTION_LINE = /^\s*###(?!#)\s*(.*?)\s*$/;

function beatKey(name) {
    return String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function storyCard(name) {
    const key = beatKey(name);
    return STORY_CARDS.find(card => beatKey(card.name) === key) || null;
}

function storyShape(id) {
    return STORY_SHAPES.find(shape => shape.id === id) || null;
}

// A film opens with the three acts; everything else with the maker's shape
function defaultStoryShape(style) {
    return style === 'film' ? 'three-acts' : 'problem';
}

// The beat a line names, or null. A card's own spelling is used when it is one of ours.
function readBeatLine(line) {
    const match = BEAT_LINE.exec(line || '');
    if (!match) return null;
    const card = storyCard(match[1]);
    return card ? card.name : match[1];
}

// The script's sections: { title, line, end } where `line` is the heading's
// line and `end` the line after the section's last one
function scriptSections(text) {
    const lines = String(text || '').split('\n');
    const sections = [];
    lines.forEach((line, index) => {
        const match = SECTION_LINE.exec(line);
        if (!match) return;
        if (sections.length) sections[sections.length - 1].end = index;
        sections.push({ title: match[1], line: index, end: lines.length });
    });
    return sections;
}

// Every beat in the script: { name, line, section } where `section` is the
// index of the section it is in, or -1 above the first heading
function scriptBeats(text) {
    const beats = [];
    let section = -1;
    String(text || '').split('\n').forEach((line, index) => {
        if (SECTION_LINE.test(line)) {
            section++;
            return;
        }
        const name = readBeatLine(line);
        if (name) beats.push({ name, line: index, section });
    });
    return beats;
}

// The section the character at `offset` is in, or -1 above the first heading
function sectionAtOffset(text, offset) {
    const line = String(text || '').slice(0, Math.max(0, offset)).split('\n').length - 1;
    let found = -1;
    scriptSections(text).forEach((section, index) => {
        if (section.line <= line) found = index;
    });
    return found;
}

// Lines at the top of a script that describe the video. A beat never goes above them.
const SCRIPT_META_LINE = /^\s*\/\/\s*(title|description|style|duration|host|notes?)\s*:/i;

// Writes the beat's line under the section's heading, after any beats already
// there. A caret above the first heading (`section` -1) is in the notes people
// keep at the top, and a beat there would be lost among them, so it goes to the
// first section. A script with no sections takes it at the top, under any
// title and description lines. The same text comes back when the section
// already has the beat.
function addBeat(text, section, name) {
    const source = String(text || '');
    const lines = source.split('\n');
    const key = beatKey(name);
    const sections = scriptSections(source);
    const index = sections.length ? Math.min(Math.max(section, 0), sections.length - 1) : -1;
    if (scriptBeats(source).some(beat => beat.section === index && beatKey(beat.name) === key)) return source;
    let at = 0;
    if (index >= 0) {
        at = sections[index].line + 1;
    } else {
        while (at < lines.length && SCRIPT_META_LINE.test(lines[at])) at++;
    }
    while (at < lines.length && readBeatLine(lines[at])) at++;
    const card = storyCard(name);
    const line = `// Beat: ${card ? card.name : String(name).trim()}`;
    if (!source.trim()) return `${line}\n`;
    lines.splice(at, 0, line);
    return lines.join('\n');
}

// Writes the beat's line where the caret is: on a line of its own above the
// caret's line, so it lands where you are looking. It steps above a `@NAME`
// cue or a (direction) so it never parts them from their words, and on a
// heading's own line it goes under the heading. Above the first heading it
// goes into the first section, as addBeat does. The same text comes back when
// the section already has the beat.
function addBeatAt(text, offset, name) {
    const source = String(text || '');
    const section = sectionAtOffset(source, offset);
    const sections = scriptSections(source);
    if (section < 0 || !source.trim()) return addBeat(source, section, name);
    const key = beatKey(name);
    if (scriptBeats(source).some(beat => beat.section === section && beatKey(beat.name) === key)) return source;
    const lines = source.split('\n');
    let at = source.slice(0, Math.max(0, offset)).split('\n').length - 1;
    if (at <= sections[section].line) return addBeat(source, section, name);
    while (at - 1 > sections[section].line && /^\s*[@(]/.test(lines[at - 1])) at--;
    const card = storyCard(name);
    lines.splice(at, 0, `// Beat: ${card ? card.name : String(name).trim()}`);
    return lines.join('\n');
}

// A beat left above the first heading belongs to the first section: moves
// each one under that heading. The same text when there is none, or no section.
function settleLooseBeats(text) {
    const source = String(text || '');
    const loose = scriptBeats(source).filter(beat => beat.section === -1);
    if (!loose.length || !scriptSections(source).length) return source;
    const drop = new Set(loose.map(beat => beat.line));
    let settled = source.split('\n').filter((line, at) => !drop.has(at)).join('\n');
    loose.forEach((beat) => { settled = addBeat(settled, 0, beat.name); });
    return settled;
}

// Takes the beat's line out of the section (every section when `section` is null)
function removeBeat(text, section, name) {
    const source = String(text || '');
    const key = beatKey(name);
    const drop = new Set(scriptBeats(source)
        .filter(beat => beatKey(beat.name) === key && (section === null || section === undefined || beat.section === section))
        .map(beat => beat.line));
    if (!drop.size) return source;
    return source.split('\n').filter((line, index) => !drop.has(index)).join('\n');
}

// The shape's beats in order, each with whether the script has it
function shapeProgress(shape, beats) {
    const have = new Set(beats.map(beat => beatKey(beat.name)));
    return shape.beats.map(name => ({ name, has: have.has(beatKey(name)) }));
}

// The missing beat to offer while writing in `section` of `count` sections:
// the earliest one that belongs about where the section is in the script,
// else the nearest. `skip` holds the names put off for now. Null when nothing is missing.
function suggestBeat(shape, beats, section, count, skip = []) {
    const skipped = new Set([...skip].map(beatKey));
    const missing = shapeProgress(shape, beats)
        .map((beat, index) => ({ ...beat, index }))
        .filter(beat => !beat.has && !skipped.has(beatKey(beat.name)));
    if (!missing.length) return null;
    const here = count > 1 ? Math.max(0, section) / (count - 1) : 0;
    const step = shape.beats.length > 1 ? 1 / (shape.beats.length - 1) : 1;
    const place = beat => beat.index * (shape.beats.length > 1 ? step : 0);
    // A story is told in order: an earlier beat that is missing comes first
    // when it belongs within a beat's distance of here
    const near = missing.filter(beat => Math.abs(place(beat) - here) <= step + 1e-9);
    if (near.length) return near[0].name;
    missing.sort((a, b) => Math.abs(place(a) - here) - Math.abs(place(b) - here) || a.index - b.index);
    return missing[0].name;
}

// The section a missing beat most likely belongs in: the one nearest its place in the shape
function sectionForBeat(shape, name, count) {
    const index = shape.beats.findIndex(beat => beatKey(beat) === beatKey(name));
    if (index < 0 || count < 1) return -1;
    const place = shape.beats.length > 1 ? index / (shape.beats.length - 1) : 0;
    return Math.round(place * (count - 1));
}

// Adds a section for each beat of the shape the script does not have yet,
// each with its beat line and its card's question as a note to write against.
// A new section goes in front of the section that holds the next beat the
// script does have, so the story stays in order; after the last one, at the
// end. { text, added } where `added` is the number of sections.
function layOutShape(text, shape) {
    const source = String(text || '');
    const beats = scriptBeats(source);
    const progress = shapeProgress(shape, beats);
    if (progress.every(beat => beat.has)) return { text: source, added: 0 };
    const sections = scriptSections(source);
    const lines = source.trim() ? source.replace(/\s+$/, '').split('\n') : [];
    const block = (name) => {
        const card = storyCard(name);
        return [`### ${name}`, `// Beat: ${name}`, ...(card ? [`// ${card.question}`] : []), ''];
    };
    // The heading line each missing beat goes in front of, or the end
    const inserts = new Map();
    let added = 0;
    progress.forEach((beat, index) => {
        if (beat.has) return;
        let at = lines.length;
        for (const later of progress.slice(index + 1)) {
            if (!later.has) continue;
            const found = beats.find(item => beatKey(item.name) === beatKey(later.name));
            if (found && sections[found.section]) at = sections[found.section].line;
            else if (found) at = 0;
            break;
        }
        inserts.set(at, [...(inserts.get(at) || []), ...block(beat.name)]);
        added++;
    });
    [...inserts.keys()].sort((x, y) => y - x).forEach((at) => {
        const extra = inserts.get(at);
        // At the end the new sections need a blank line before them, not after
        if (at === lines.length) lines.push(...(lines.length ? [''] : []), ...extra.slice(0, -1));
        else lines.splice(at, 0, ...extra);
    });
    return { text: `${lines.join('\n')}\n`, added };
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        STORY_CARDS, STORY_SHAPES, STORY_GROUPS, storyCard, storyShape, defaultStoryShape, readBeatLine, scriptSections,
        scriptBeats, sectionAtOffset, addBeat, addBeatAt, settleLooseBeats, removeBeat, shapeProgress, suggestBeat, sectionForBeat, layOutShape,
    };
}

// ---- The panel ----

// `caret` is where the caret last was in the script, or null before it has been there
const storyState = { tab: 'cards', open: null, skipped: new Set(), section: -1, caret: null };

function storyEscape(text) {
    return String(text).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function storyShapeKey() {
    return `filmcolab.storyShape.${typeof storyboardId !== 'undefined' ? storyboardId : ''}`;
}

function chosenStoryShape() {
    let id = null;
    try {
        id = localStorage.getItem(storyShapeKey());
    } catch (error) {
        // Private browsing: the default shape is used
    }
    const style = typeof writingStyle === 'function' ? writingStyle() : 'youtube';
    return storyShape(id) || storyShape(defaultStoryShape(style));
}

function chooseStoryShape(id) {
    try {
        localStorage.setItem(storyShapeKey(), id);
    } catch (error) {
        // Not remembered, and that is all
    }
    storyState.skipped.clear();
    renderStoryPanel();
}

function storyCanWrite() {
    return !(typeof isViewOnlyProject === 'function' && typeof storyboard !== 'undefined' && isViewOnlyProject(storyboard));
}

function storyScriptText() {
    return document.getElementById('markdown-editor')?.value || '';
}

function storyExample(card) {
    const film = typeof writingStyle === 'function' && writingStyle() === 'film';
    return film ? card.film : card.example;
}

// What the panel knows about the script right now
function storyNow() {
    const text = storyScriptText();
    const sections = scriptSections(text);
    const beats = scriptBeats(text);
    const shape = chosenStoryShape();
    // Above the first heading counts as the first section: that is where a beat added there goes
    const section = sections.length ? Math.min(Math.max(storyState.section, 0), sections.length - 1) : -1;
    const suggestion = suggestBeat(shape, beats, section, sections.length, storyState.skipped);
    return { text, sections, beats, shape, section, suggestion };
}

function storySectionName(now, index) {
    const section = now.sections[index];
    return section ? (section.title || 'Untitled') : 'the top of the script';
}

function storyCardBody(card, now, extra = '') {
    const here = now.beats.filter(beat => beatKey(beat.name) === beatKey(card.name));
    const inThisSection = here.some(beat => beat.section === now.section);
    const where = here.length
        ? `<p class="story-card-where">In ${here.map(beat => `“${storyEscape(storySectionName(now, beat.section))}”`).join(', ')}</p>` : '';
    const write = storyCanWrite();
    const add = write && !inThisSection
        ? `<button type="button" class="btn btn-primary" data-story="add" data-beat="${storyEscape(card.name)}">Add this beat</button>` : '';
    const remove = write && here.length
        ? `<button type="button" class="btn btn-light" data-story="remove" data-beat="${storyEscape(card.name)}">Remove</button>` : '';
    return `<p class="story-card-question">${storyEscape(card.question)}</p>`
        + `<div class="story-card-example"><span class="story-card-example-label">For example</span>${storyEscape(storyExample(card))}</div>`
        + where
        + `<div class="story-card-actions">${add}${remove}${extra}</div>`;
}

function storyCardHTML(card, now, { suggested = false } = {}) {
    const open = suggested || storyState.open === card.name;
    const has = now.beats.some(beat => beatKey(beat.name) === beatKey(card.name));
    const head = `<span class="story-dot story-dot-${card.group}" aria-hidden="true"></span><span class="story-card-name">${storyEscape(card.name)}</span>`
        + (has ? '<i class="bi bi-check2 story-card-has" aria-hidden="true"></i><span class="visually-hidden"> (in the script)</span>' : '')
        + `<span class="story-card-group">${STORY_GROUPS[card.group]}</span>`;
    if (suggested) {
        const later = `<button type="button" class="btn btn-light" data-story="skip" data-beat="${storyEscape(card.name)}">Not now</button>`;
        return `<section class="story-card story-card-open story-card-suggested story-group-${card.group}"><h4 class="story-card-head">${head}</h4>`
            + storyCardBody(card, now, later)
            + '</section>';
    }
    return `<section class="story-card${open ? ' story-card-open' : ''} story-group-${card.group}">`
        + `<h4 class="story-card-head"><button type="button" class="story-card-toggle" data-story="open" data-beat="${storyEscape(card.name)}" aria-expanded="${open}">${head}</button></h4>`
        + (open ? storyCardBody(card, now) : '')
        + '</section>';
}

// A beat above the first heading sits among the notes at the top of the
// script, where it is easy to lose: offer to put it in the first section
function storyLooseHTML(now) {
    const loose = now.beats.filter(beat => beat.section === -1);
    if (!loose.length || !now.sections.length || !storyCanWrite()) return '';
    const names = loose.map(beat => beat.name).join(', ');
    const first = now.sections[0].title || 'Untitled';
    return `<p class="story-strip-note">${storyEscape(names)} ${loose.length === 1 ? 'is' : 'are'} above the first section, among the notes.</p>`
        + `<div class="story-card-actions"><button type="button" class="btn btn-light" data-story="settle">Move to “${storyEscape(first)}”</button></div>`;
}

function storyStripHTML(now) {
    const chips = shapeProgress(now.shape, now.beats).map((beat) => {
        if (!beat.has) return `<li class="story-beat story-beat-missing">${storyEscape(beat.name)}<span class="visually-hidden"> (missing)</span></li>`;
        return `<li class="story-beat story-beat-has"><button type="button" data-story="show" data-beat="${storyEscape(beat.name)}">${storyEscape(beat.name)}</button></li>`;
    }).join('');
    const firstMissing = shapeProgress(now.shape, now.beats).find(beat => !beat.has);
    const noteFor = now.suggestion || (firstMissing && firstMissing.name);
    const note = noteFor ? (storyCard(noteFor)?.missing || '') : 'Every beat of this shape is in the script.';
    return `<div class="story-strip"><p class="story-strip-shape">Shape: ${storyEscape(now.shape.name)}</p>`
        + `<ul class="story-beats" aria-label="Beats of this shape">${chips}</ul>`
        + (note ? `<p class="story-strip-note">${storyEscape(note)}</p>` : '') + storyLooseHTML(now) + '</div>';
}

function storyCardsHTML(now) {
    const suggested = now.suggestion ? storyCard(now.suggestion) : null;
    const where = now.sections.length ? `Suggested for “${storyEscape(storySectionName(now, Math.max(0, now.section)))}”` : 'Suggested to start with';
    const rest = STORY_CARDS.filter(card => !suggested || card.name !== suggested.name);
    const inShape = new Set(now.shape.beats.map(beatKey));
    // The chosen shape's cards first, then the rest of the deck
    rest.sort((a, b) => Number(inShape.has(beatKey(b.name))) - Number(inShape.has(beatKey(a.name))));
    return storyStripHTML(now) + '<div class="story-list">'
        + (suggested ? `<h4 class="story-label">${where}</h4>${storyCardHTML(suggested, now, { suggested: true })}` : '')
        + `<h4 class="story-label">${suggested ? 'More cards' : 'Cards'}</h4>`
        + rest.map(card => storyCardHTML(card, now)).join('')
        + '</div>';
}

function storyShapesHTML(now) {
    const write = storyCanWrite();
    return '<div class="story-list">' + STORY_SHAPES.map((shape) => {
        const chosen = shape.id === now.shape.id;
        const missing = shapeProgress(shape, now.beats).filter(beat => !beat.has).length;
        const action = chosen
            ? (write && missing ? '<button type="button" class="btn btn-primary" data-story="layout">Lay out these sections</button>' : '')
            : `<button type="button" class="btn btn-light" data-story="shape" data-shape="${shape.id}">Use this shape</button>`;
        return `<section class="story-shape${chosen ? ' story-shape-chosen' : ''}"><h4 class="story-shape-name">${storyEscape(shape.name)}`
            + (chosen ? '<span class="visually-hidden"> (chosen)</span>' : '') + '</h4>'
            + `<p class="story-shape-about">${storyEscape(shape.about)}</p>`
            + `<ul class="story-beats">${shape.beats.map(name => `<li class="story-beat">${storyEscape(name)}</li>`).join('')}</ul>`
            + (action ? `<div class="story-card-actions">${action}</div>` : '') + '</section>';
    }).join('') + '</div>';
}

function storyPanel() {
    return document.getElementById('story-panel');
}

function renderStoryPanel() {
    const panel = storyPanel();
    if (!panel || panel.hidden) return;
    const body = document.getElementById('story-body');
    const now = storyNow();
    const focused = document.activeElement && body.contains(document.activeElement)
        ? [document.activeElement.dataset.story, document.activeElement.dataset.beat || document.activeElement.dataset.shape] : null;
    const scroll = body.querySelector('.story-list')?.scrollTop || 0;
    panel.querySelectorAll('[data-story-tab]').forEach((tab) => {
        tab.setAttribute('aria-pressed', String(tab.dataset.storyTab === storyState.tab));
    });
    body.innerHTML = storyState.tab === 'shapes' ? storyShapesHTML(now) : storyCardsHTML(now);
    const list = body.querySelector('.story-list');
    if (list) list.scrollTop = scroll;
    if (focused) {
        const again = [...body.querySelectorAll(`[data-story="${focused[0]}"]`)]
            .find(el => (el.dataset.beat || el.dataset.shape) === focused[1]);
        if (again) again.focus();
    }
    // The outline marks where the suggested beat would go (script_outline.js)
    window.storySuggestion = now.suggestion
        ? { section: now.section >= 0 ? now.section : sectionForBeat(now.shape, now.suggestion, now.sections.length), name: now.suggestion } : null;
    if (typeof renderScriptOutline === 'function') renderScriptOutline();
}

async function storyRewrite(transform) {
    if (typeof rewriteScriptText !== 'function') return false;
    try {
        const changed = await rewriteScriptText(transform);
        renderStoryPanel();
        return changed;
    } catch (error) {
        console.error(error);
        if (typeof showToast === 'function') showToast("Couldn't save the script. Check your connection and try again.", 'error');
        return false;
    }
}

// Puts the caret on the beat's line and brings it into view
function showBeatInScript(name) {
    const editor = document.getElementById('markdown-editor');
    const beat = scriptBeats(storyScriptText()).find(item => beatKey(item.name) === beatKey(name));
    if (!editor || !beat) return;
    const offset = editor.value.split('\n').slice(0, beat.line).join('\n').length + (beat.line ? 1 : 0);
    editor.focus();
    editor.setSelectionRange(offset, offset + editor.value.split('\n')[beat.line].length);
    if (typeof scrollEditorToLine === 'function') scrollEditorToLine(editor, beat.line);
}

// Adds the beat at the caret, or under the section's heading when the caret
// has not been in the script yet. The caret stays on the words it was on, and
// the script scrolls only when the beat went somewhere out of sight.
async function addBeatFromPanel(name) {
    const editor = document.getElementById('markdown-editor');
    const { section } = storyNow();
    const caret = storyState.caret === null ? null : Math.min(storyState.caret, storyScriptText().length);
    const before = storyScriptText();
    const changed = await storyRewrite(text => (caret === null ? addBeat(text, section, name) : addBeatAt(text, caret, name)));
    if (!changed || !editor) return;
    const beat = scriptBeats(editor.value).find(item => beatKey(item.name) === beatKey(name) && item.section === Math.max(section, 0))
        || scriptBeats(editor.value).find(item => beatKey(item.name) === beatKey(name));
    if (!beat) return;
    const lineStart = editor.value.split('\n').slice(0, beat.line).join('\n').length + (beat.line ? 1 : 0);
    if (caret !== null) {
        const moved = lineStart <= caret ? caret + (editor.value.length - before.length) : caret;
        editor.focus({ preventScroll: true });
        editor.setSelectionRange(moved, moved);
        storyState.caret = moved;
    }
    const lineHeight = parseFloat(getComputedStyle(editor).lineHeight) || 20;
    const top = beat.line * lineHeight;
    if ((top < editor.scrollTop || top > editor.scrollTop + editor.clientHeight - lineHeight * 2) && typeof scrollEditorToLine === 'function') {
        scrollEditorToLine(editor, beat.line);
    }
}

async function layOutChosenShape() {
    const now = storyNow();
    const missing = shapeProgress(now.shape, now.beats).filter(beat => !beat.has);
    if (!missing.length) return;
    if (now.text.trim() && typeof askConfirm === 'function') {
        const names = missing.map(beat => beat.name).join(', ');
        const ok = await askConfirm({
            title: 'Lay out the missing sections?',
            body: `This adds ${missing.length === 1 ? 'a section' : `${missing.length} sections`} where ${missing.length === 1 ? 'it belongs' : 'they belong'} in the story: ${names}. Nothing you have written changes.`,
            confirmLabel: 'Add sections',
            danger: false,
        });
        if (!ok) return;
    }
    await storyRewrite(text => layOutShape(text, chosenStoryShape()).text);
}

function onStoryClick(event) {
    const tab = event.target.closest('[data-story-tab]');
    if (tab) {
        storyState.tab = tab.dataset.storyTab;
        renderStoryPanel();
        return;
    }
    const button = event.target.closest('[data-story]');
    if (!button) return;
    const { story, beat, shape } = button.dataset;
    if (story === 'open') {
        storyState.open = storyState.open === beat ? null : beat;
        renderStoryPanel();
    } else if (story === 'skip') {
        storyState.skipped.add(beat);
        renderStoryPanel();
    } else if (story === 'add') {
        addBeatFromPanel(beat);
    } else if (story === 'remove') {
        storyRewrite(text => removeBeat(text, null, beat));
    } else if (story === 'settle') {
        storyRewrite(settleLooseBeats);
    } else if (story === 'show') {
        showBeatInScript(beat);
    } else if (story === 'shape') {
        chooseStoryShape(shape);
    } else if (story === 'layout') {
        layOutChosenShape();
    }
}

let storyCaretTimer = null;
function noteStoryCaret() {
    const editor = document.getElementById('markdown-editor');
    if (!editor || !storyPanel() || storyPanel().hidden) return;
    clearTimeout(storyCaretTimer);
    storyCaretTimer = setTimeout(() => {
        // While a button in the panel has the focus the caret has not moved
        if (document.activeElement === editor) {
            storyState.caret = editor.selectionStart;
            storyState.section = sectionAtOffset(editor.value, editor.selectionStart);
        }
        renderStoryPanel();
    }, 150);
}

function initStoryPanel() {
    const panel = storyPanel();
    const editor = document.getElementById('markdown-editor');
    if (!panel || panel.dataset.ready) return;
    panel.dataset.ready = 'true';
    panel.addEventListener('click', onStoryClick);
    if (editor) {
        ['input', 'keyup', 'click', 'focus'].forEach(type => editor.addEventListener(type, noteStoryCaret));
        storyState.section = sectionAtOffset(editor.value, editor.selectionStart);
    }
    renderStoryPanel();
}

if (typeof document !== 'undefined') initStoryPanel();
