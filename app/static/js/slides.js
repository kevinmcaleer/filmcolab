// A project's slides (epic 451, issue 445): the slide markdown on the left,
// a simple preview of each slide on the right (not pixel exact), saved as typed
// a moment after you stop, with earlier versions in History.

const SLIDES_SAVE_DELAY = 1000;

let slidesStoryboardId = null;
let slidesCanEdit = false;
let slidesSaved = '';      // the markdown as the server last stored it
let slidesSaveTimer = null;
let slidesSaving = null;   // the save in flight
let slidesParsed = [];
let slidesHere = -1;       // the slide the cursor is in
let slidesPictures = {};   // shot:<id> to a link to that shot's picture

function slidesEditor() {
    return document.getElementById('slides-editor');
}

function setSlidesSaveState(text) {
    document.getElementById('slides-save-state').textContent = text;
}

// An image the browser can show: a web address or a path on this site
function slideImageShowable(src) {
    return /^(https?:)?\/\//i.test(src) || src.startsWith('/');
}

function slidePicture(image) {
    const src = slidesPictures[image.src] || image.src;
    if (!image.media && slideImageShowable(src)) {
        const img = document.createElement('img');
        img.className = 'slide-picture';
        img.src = src;
        img.alt = image.alt;
        img.loading = 'lazy';
        return img;
    }
    const box = document.createElement('div');
    box.className = 'slide-picture slide-picture-missing';
    const icon = document.createElement('i');
    icon.className = image.media ? 'bi bi-film' : 'bi bi-image';
    icon.setAttribute('aria-hidden', 'true');
    const name = document.createElement('span');
    name.textContent = image.alt || image.src.split('/').pop();
    box.append(icon, name);
    return box;
}

function slideTable(table) {
    const el = document.createElement('table');
    el.className = 'slide-table';
    table.rows.forEach((cells, index) => {
        const row = el.insertRow();
        for (const text of cells) {
            const cell = document.createElement(index < table.headerRows ? 'th' : 'td');
            cell.textContent = text;
            row.append(cell);
        }
    });
    return el;
}

function slideBody(slide) {
    const body = document.createElement('div');
    body.className = 'slide-body';
    let list = null;
    for (const para of slide.paragraphs) {
        if (!para.bullet) {
            list = null;
            const p = document.createElement('p');
            p.textContent = para.text;
            body.append(p);
            continue;
        }
        if (!list) {
            list = document.createElement('ul');
            body.append(list);
        }
        const li = document.createElement('li');
        li.className = `slide-level-${Math.min(para.level, 4)}`;
        li.textContent = para.text;
        list.append(li);
    }
    slide.tables.forEach(table => body.append(slideTable(table)));
    return body;
}

// The settings a slide carries, as quiet words under it: "wipe", "3 builds"
function slideSettingWords(slide) {
    const words = [];
    const layout = slideSetting(slide, 'layout');
    if (layout) words.push(layout);
    const transition = slideSetting(slide, 'transition');
    if (transition) words.push(`Transition: ${transition}`);
    const builds = slide.settings.filter(s => s.key === 'build').length;
    if (builds) words.push(countOf(builds, 'build'));
    if (slide.settings.some(s => s.key === 'skipped')) words.push('Skipped');
    return words;
}

function slideCard(slide, index) {
    const li = document.createElement('li');
    li.className = 'slide-item';
    li.dataset.index = index;
    const frame = document.createElement('button');
    frame.type = 'button';
    frame.className = 'slide-frame';
    frame.setAttribute('aria-label', `Slide ${index + 1}: ${slide.title || 'no title'}. Go to it in the markdown`);
    const plain = !slide.paragraphs.length && !slide.tables.length && !slide.images.length;
    frame.classList.toggle('slide-frame-title', plain);
    if (slide.title !== null) {
        const title = document.createElement('div');
        title.className = 'slide-heading';
        title.textContent = slide.title;
        frame.append(title);
    }
    if (slide.subtitle !== null) {
        const subtitle = document.createElement('div');
        subtitle.className = 'slide-subheading';
        subtitle.textContent = slide.subtitle;
        frame.append(subtitle);
    }
    const content = document.createElement('div');
    content.className = 'slide-content';
    if (slide.paragraphs.length || slide.tables.length) content.append(slideBody(slide));
    if (slide.images.length) {
        const pictures = document.createElement('div');
        pictures.className = 'slide-pictures';
        slide.images.forEach(image => pictures.append(slidePicture(image)));
        content.append(pictures);
    }
    if (content.childElementCount) frame.append(content);
    frame.addEventListener('click', () => goToSlide(index));

    const meta = document.createElement('div');
    meta.className = 'slide-meta';
    const number = document.createElement('span');
    number.className = 'slide-number';
    number.textContent = index + 1;
    meta.append(number, ...slideSettingWords(slide).map(word => {
        const span = document.createElement('span');
        span.textContent = word;
        return span;
    }));
    // Made from the script: whether its section has changed (slides_script.js)
    const scriptBadge = typeof slideScriptBadge === 'function' ? slideScriptBadge(slide, index) : null;
    if (scriptBadge) meta.append(scriptBadge);
    if (typeof copySlideCue === 'function' && slide.title) {
        const cue = document.createElement('button');
        cue.type = 'button';
        cue.className = 'btn btn-link slide-cue-copy';
        cue.textContent = 'Copy cue';
        cue.title = 'Copy a // Slide: line to paste into the script';
        cue.addEventListener('click', () => copySlideCue(slide));
        meta.append(cue);
    }
    li.append(frame, meta);
    if (slide.notes) {
        const notes = document.createElement('p');
        notes.className = 'slide-notes';
        notes.textContent = slide.notes;
        li.append(notes);
    }
    return li;
}

function renderSlidePreview() {
    slidesParsed = parseSlides(slidesEditor().value);
    const list = document.getElementById('slide-list');
    list.replaceChildren(...slidesParsed.map(slideCard));
    document.getElementById('slides-empty').hidden = slidesParsed.length > 0;
    document.getElementById('slides-count').textContent = slidesParsed.length ? countOf(slidesParsed.length, 'slide') : '';
    slidesHere = -1;
    markSlideHere();
}

function cursorLine(textarea) {
    return textarea.value.slice(0, textarea.selectionStart).split('\n').length - 1;
}

// Bring a slide into view in the preview's own scroll, leaving the page where it is
function scrollSlideIntoList(item) {
    const list = item.parentElement;
    const top = item.offsetTop;
    if (top < list.scrollTop || top + item.offsetHeight > list.scrollTop + list.clientHeight) {
        list.scrollTop = Math.max(0, top - list.clientHeight / 4);
    }
}

// Mark the slide the cursor is in, and bring it into view in the preview
function markSlideHere() {
    const here = slideAtLine(slidesParsed, cursorLine(slidesEditor()));
    if (here === slidesHere) return;
    slidesHere = here;
    document.querySelectorAll('#slide-list .slide-item').forEach(item => {
        const isHere = Number(item.dataset.index) === here;
        item.classList.toggle('here', isHere);
        if (isHere) scrollSlideIntoList(item);
    });
}

// Put the cursor at the start of a slide's markdown
function goToSlide(index) {
    const slide = slidesParsed[index];
    if (!slide) return;
    const editor = slidesEditor();
    const lines = editor.value.split('\n');
    let line = slide.start;
    while (line < slide.end && !lines[line].trim()) line++;
    const offset = lines.slice(0, line).reduce((sum, text) => sum + text.length + 1, 0);
    editor.focus();
    editor.setSelectionRange(offset, offset);
    const lineHeight = parseFloat(getComputedStyle(editor).lineHeight) || 20;
    editor.scrollTop = Math.max(0, line * lineHeight - editor.clientHeight / 3);
    markSlideHere();
}

async function saveSlides() {
    clearTimeout(slidesSaveTimer);
    slidesSaveTimer = null;
    const markdown = slidesEditor().value;
    if (markdown === slidesSaved) return;
    if (slidesSaving) await slidesSaving.catch(() => {});
    setSlidesSaveState('Saving…');
    slidesSaving = apiRequest(`/api/storyboards/${slidesStoryboardId}/slides`, {
        method: 'PUT', body: JSON.stringify({ markdown }),
    });
    try {
        const deck = await slidesSaving;
        slidesSaved = markdown;
        if (deck && deck.pictures && JSON.stringify(deck.pictures) !== JSON.stringify(slidesPictures)) {
            slidesPictures = deck.pictures;
            renderSlidePreview();
        }
        setSlidesSaveState(slidesEditor().value === markdown ? 'Saved' : '');
    } catch (error) {
        setSlidesSaveState('Not saved');
        showFlashMessage(`Couldn't save the slides. ${error.message}`, 'danger');
    } finally {
        slidesSaving = null;
    }
}

function onSlidesInput() {
    renderSlidePreview();
    setSlidesSaveState('');
    clearTimeout(slidesSaveTimer);
    slidesSaveTimer = setTimeout(saveSlides, SLIDES_SAVE_DELAY);
}

// Put new slide markdown in the editor, as when a deck is made from the script, and save it
function replaceSlidesMarkdown(markdown) {
    const editor = slidesEditor();
    editor.value = markdown;
    renderSlidePreview();
    return saveSlides();
}

// Put a line in at the cursor, on a line of its own, and save
function insertSlidesLine(line) {
    const editor = slidesEditor();
    const at = editor.selectionStart;
    const before = editor.value.slice(0, at);
    const text = `${before && !before.endsWith('\n') ? '\n' : ''}${line}\n`;
    editor.focus();
    editor.setRangeText(text, at, editor.selectionEnd, 'end');
    onSlidesInput();
}

// The shots with a picture of their own, to put on a slide as ![title](shot:id)
function renderShotPictureMenu(cards) {
    const shots = cards.filter(card => card.card_type === 'shot' && card.picture_url);
    const menu = document.getElementById('slides-shot-menu');
    menu.replaceChildren(...shots.map(card => {
        const li = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'dropdown-item slides-shot-item';
        const img = document.createElement('img');
        img.src = card.picture_url;
        img.alt = '';
        const name = document.createElement('span');
        name.textContent = card.title || 'Untitled shot';
        button.append(img, name);
        button.addEventListener('click', () => {
            slidesPictures[`shot:${card.id}`] = card.picture_url;
            insertSlidesLine(`![${(card.title || 'Shot').replace(/[[\]]/g, '')}](shot:${card.id})`);
        });
        li.append(button);
        return li;
    }));
    document.getElementById('slides-shot-picture').hidden = !slidesCanEdit || shots.length === 0;
}

function slidesVersionLabel(version) {
    const when = new Date(version.created_at);
    const time = when.toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    return [time, version.author, countOf(version.slides, 'slide')].filter(Boolean).join(' · ');
}

function slidesVersionRow(version) {
    const li = document.createElement('li');
    li.className = 'slides-version';
    const label = document.createElement('span');
    label.textContent = slidesVersionLabel(version);
    li.append(label);
    if (slidesCanEdit) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn-light';
        button.textContent = 'Put back';
        button.addEventListener('click', () => restoreSlidesVersion(version));
        li.append(button);
    }
    return li;
}

async function openSlidesHistory() {
    await saveSlides();
    const versions = await apiRequest(`/api/storyboards/${slidesStoryboardId}/slides/versions`);
    document.getElementById('slides-version-list').replaceChildren(...versions.map(slidesVersionRow));
    document.getElementById('slides-history-empty').hidden = versions.length > 0;
    bootstrap.Modal.getOrCreateInstance(document.getElementById('slidesHistoryModal')).show();
}

async function restoreSlidesVersion(version) {
    try {
        const deck = await apiRequest(`/api/storyboards/${slidesStoryboardId}/slides/versions/${version.id}/restore`,
            { method: 'POST' });
        slidesSaved = deck.markdown;
        slidesEditor().value = deck.markdown;
        renderSlidePreview();
        bootstrap.Modal.getOrCreateInstance(document.getElementById('slidesHistoryModal')).hide();
        showFlashMessage('Slides put back. The ones they replaced are in History.', 'success');
    } catch (error) {
        showFlashMessage(`Couldn't put that version back. ${error.message}`, 'danger');
    }
}

async function initSlidesPage() {
    slidesStoryboardId = Number(document.body.dataset.storyboardId);
    const [project, deck] = await Promise.all([
        apiRequest(`/api/storyboards/${slidesStoryboardId}`),
        apiRequest(`/api/storyboards/${slidesStoryboardId}/slides`),
    ]);
    document.getElementById('slides-project-name').textContent = project.title;
    document.title = `Slides - ${project.title} - FilmColab`;
    slidesCanEdit = project.role === 'owner' || project.role === 'editor';
    const editor = slidesEditor();
    editor.value = deck.markdown;
    editor.readOnly = !slidesCanEdit;
    slidesSaved = deck.markdown;
    slidesPictures = deck.pictures || {};
    editor.addEventListener('input', onSlidesInput);
    for (const type of ['keyup', 'click', 'select']) editor.addEventListener(type, markSlideHere);
    editor.addEventListener('blur', () => saveSlides());
    document.querySelectorAll('[data-download]').forEach(item => item.addEventListener('click', async () => {
        await saveSlides();
        if (item.dataset.download === 'markdown') await downloadSlidesMarkdown(slidesStoryboardId);
        else await downloadSlidesKeynote(slidesStoryboardId, item.dataset.aspect);
    }));
    document.getElementById('slides-history-button').addEventListener('click', () => {
        openSlidesHistory().catch(error => showFlashMessage(`Couldn't load the history. ${error.message}`, 'danger'));
    });
    window.addEventListener('beforeunload', (event) => {
        if (slidesEditor().value !== slidesSaved) event.preventDefault();
    });
    apiRequest(`/api/storyboards/${slidesStoryboardId}/cards`)
        .then(list => renderShotPictureMenu(list.cards || []))
        .catch(() => {});
    document.getElementById('slides-loading').hidden = true;
    document.getElementById('slides-split').hidden = false;
    renderSlidePreview();
    document.dispatchEvent(new CustomEvent('slides:ready', { detail: { project, deck } }));
}

if (typeof document !== 'undefined' && document.body && document.body.dataset.storyboardId && requireAuth()) {
    document.addEventListener('DOMContentLoaded', () => {
        initSlidesPage().catch((error) => showFlashMessage(`Couldn't load the slides. ${error.message}`, 'danger'));
    });
}
