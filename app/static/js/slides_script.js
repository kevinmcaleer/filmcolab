// Slides and the script (epic 451, issue 446): make a first deck from the
// script, mark slides whose section has changed since, show the difference
// and let the creator choose, and copy a slide cue for the script.

let slideSections = null; // key -> {key, title, hash, markdown}, as the script makes them now

// "hook 18f99ed8" from <!-- section: hook 18f99ed8 --> as { key, hash }
function slideSection(slide) {
    const value = slideSetting(slide, 'section');
    if (!value) return null;
    const [key, hash = ''] = value.split(/\s+/);
    return { key, hash };
}

// 'changed', 'gone' or null for a slide made from the script
function slideScriptState(slide) {
    const link = slideSection(slide);
    if (!link || !slideSections) return null;
    const section = slideSections[link.key];
    if (!section) return 'gone';
    return section.hash === link.hash ? null : 'changed';
}

async function loadScriptSections() {
    try {
        const sections = await apiRequest(`/api/storyboards/${slidesStoryboardId}/slides/script-sections`);
        slideSections = Object.fromEntries(sections.map(section => [section.key, section]));
    } catch (error) {
        slideSections = null;
    }
    renderSlidePreview();
}

// A quiet marker under a slide whose section has changed or gone (slides.js asks for it)
function slideScriptBadge(slide, index) {
    const state = slideScriptState(slide);
    if (!state) return null;
    const span = document.createElement('span');
    span.className = 'slide-script-state';
    if (state === 'gone') {
        span.textContent = 'Not in the script now';
        return span;
    }
    span.textContent = 'Script changed';
    if (slidesCanEdit) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn-link slide-script-review';
        button.textContent = 'Review';
        button.addEventListener('click', () => openSlideReview(index));
        span.append(' ', button);
    }
    return span;
}

// A slide cue for the script, copied to paste where the slide comes up
function slideCueLine(slide) {
    return `// Slide: ${slide.title || 'Untitled'}`;
}

async function copySlideCue(slide) {
    try {
        await navigator.clipboard.writeText(slideCueLine(slide));
        showFlashMessage('Cue copied. Paste it into the script where the slide comes up.', 'success');
    } catch (error) {
        showFlashMessage(`Couldn't copy the cue. Type it in the script: ${slideCueLine(slide)}`, 'warning');
    }
}

// ---- A slide's lines in the editor ----

// The slide's lines, without blank lines either side, as [first, last] line numbers
function slideSpan(slide, lines) {
    let first = slide.start;
    let last = slide.end;
    while (first < last && !lines[first].trim()) first++;
    while (last > first && !lines[last].trim()) last--;
    return [first, last];
}

function slideText(slide) {
    const lines = slidesEditor().value.split('\n');
    const [first, last] = slideSpan(slide, lines);
    return lines.slice(first, last + 1).join('\n');
}

function replaceSlideText(slide, text) {
    const editor = slidesEditor();
    const lines = editor.value.split('\n');
    const [first, last] = slideSpan(slide, lines);
    lines.splice(first, last - first + 1, ...text.split('\n'));
    editor.value = lines.join('\n');
    onSlidesInput();
}

// The script's version of a slide, keeping the slide's own settings and notes
function scriptVersionOf(slide, section) {
    const lines = slideText(slide).split('\n');
    const notesAt = lines.findIndex(line => line.trim() === '???');
    const settings = lines.slice(0, notesAt < 0 ? lines.length : notesAt)
        .filter(line => /^<!--/.test(line.trim()) && !/^<!--\s*section:/.test(line.trim()));
    const made = section.markdown.split('\n');
    const notes = notesAt < 0 ? [] : ['', ...lines.slice(notesAt)];
    return [made[0], ...settings, ...made.slice(1), ...notes].join('\n');
}

// Keep the slide as it is, and mark it up to date with the script
function keepSlideAgainstScript(slide, section) {
    const text = slideText(slide).replace(/<!--\s*section:\s*\S+(?:\s+[0-9a-f]+)?\s*-->/, `<!-- section: ${section.key} ${section.hash} -->`);
    replaceSlideText(slide, text);
}

let slideReviewIndex = null;

function openSlideReview(index) {
    const slide = slidesParsed[index];
    const section = slideSections[slideSection(slide).key];
    slideReviewIndex = index;
    document.getElementById('slide-review-title').textContent = `Slide ${index + 1}: ${slide.title || 'no title'}`;
    renderScriptDiff(document.getElementById('slide-review-diff'), diffScriptLines(slideText(slide), scriptVersionOf(slide, section)));
    bootstrap.Modal.getOrCreateInstance(document.getElementById('slideReviewModal')).show();
}

function finishSlideReview(useScript) {
    const slide = slidesParsed[slideReviewIndex];
    const section = slide && slideSections[slideSection(slide)?.key];
    if (slide && section) {
        if (useScript) replaceSlideText(slide, scriptVersionOf(slide, section));
        else keepSlideAgainstScript(slide, section);
    }
    bootstrap.Modal.getOrCreateInstance(document.getElementById('slideReviewModal')).hide();
}

async function makeSlidesFromScript() {
    await saveSlides();
    try {
        const deck = await apiRequest(`/api/storyboards/${slidesStoryboardId}/slides/from-script`, { method: 'POST' });
        if (!deck.added) {
            showFlashMessage('Every section of the script already has a slide.', 'info');
            return;
        }
        slidesSaved = deck.markdown;
        slidesEditor().value = deck.markdown;
        await loadScriptSections();
        showFlashMessage(`Added ${countOf(deck.added, 'slide')} from the script. Earlier slides are in History.`, 'success');
        if (typeof refreshStageBar === 'function') refreshStageBar();
    } catch (error) {
        showFlashMessage(`Couldn't make slides from the script. ${error.message}`, 'danger');
    }
}

function initSlidesScript() {
    document.querySelectorAll('.slides-from-script').forEach(button => {
        button.hidden = !slidesCanEdit;
        button.addEventListener('click', makeSlidesFromScript);
    });
    document.getElementById('slide-review-use').addEventListener('click', () => finishSlideReview(true));
    document.getElementById('slide-review-keep').addEventListener('click', () => finishSlideReview(false));
    // The script may have changed in another tab
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') loadScriptSections();
    });
    return loadScriptSections();
}

if (typeof document !== 'undefined') {
    document.addEventListener('slides:ready', () => initSlidesScript());
}
