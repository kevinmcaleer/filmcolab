// The final cut against the plan (issue #438): its real length beside the
// target, each section's planned and real time, and an offer to take the
// speed you really spoke at as your words a minute. Shown on the Edit page
// and in the Learn view (published videos), in any element with
// data-final-cut. Needs apiRequest and formatDuration from app.js.

let finalCutProjectId = null;
let finalCutReport = null;

// Within this many seconds of the plan counts as on time
const ON_TIME_SECONDS = 2;

function wholeSeconds(seconds) {
    return Math.round(Number(seconds) || 0);
}

// "12m 5s", "10m" or "45s"
function lengthText(seconds) {
    return formatDuration(wholeSeconds(seconds)).replace(/^(\d+m) 0s$/, '$1');
}

// "2m 5s long", "45s short" or "on time"
function lengthDifferenceText(real, planned) {
    const difference = wholeSeconds(real) - wholeSeconds(planned);
    if (Math.abs(difference) <= ON_TIME_SECONDS) return 'on time';
    return `${lengthText(Math.abs(difference))} ${difference > 0 ? 'long' : 'short'}`;
}

// The lines above the table: the real length, then against the target and the plan
function finalSummaryLines(report) {
    const real = lengthText(report.real_seconds);
    const lines = [`"${report.title}" runs ${real}.`];
    if (report.target_seconds) {
        lines.push(`Your target was ${lengthText(report.target_seconds)}, so it is ${lengthDifferenceText(report.real_seconds, report.target_seconds)}.`);
    }
    if (report.planned_seconds) {
        lines.push(`The storyboard planned ${lengthText(report.planned_seconds)}.`);
    }
    return lines;
}

function finalSectionRow(section) {
    const row = document.createElement('tr');
    const real = lengthText(section.real_seconds);
    const cells = [
        section.title,
        lengthText(section.planned_seconds),
        section.placed ? real : `About ${real}`,
        lengthDifferenceText(section.real_seconds, section.planned_seconds),
    ];
    cells.forEach((text, index) => {
        const cell = document.createElement(index === 0 ? 'th' : 'td');
        if (index === 0) cell.scope = 'row';
        cell.textContent = text;
        row.append(cell);
    });
    if (!section.placed) row.classList.add('final-cut-estimated');
    return row;
}

function finalSectionTable(report) {
    const table = document.createElement('table');
    table.className = 'final-cut-table';
    table.innerHTML = `
        <caption class="visually-hidden">Planned and real time for each section</caption>
        <thead><tr><th scope="col">Section</th><th scope="col">Planned</th><th scope="col">Real</th><th scope="col">Difference</th></tr></thead>
        <tbody></tbody>`;
    table.tBodies[0].append(...report.sections.map(finalSectionRow));
    return table;
}

// The speed you spoke at, when it differs from the one timings use
function speedOffer(report) {
    if (!report.suggest_words_per_minute) return null;
    const offer = document.createElement('p');
    offer.className = 'final-cut-speed';
    offer.append(`You spoke at about ${report.suggest_words_per_minute} words a minute in this cut. Script timings use ${report.words_per_minute}. `);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-light';
    button.textContent = `Use ${report.suggest_words_per_minute} words a minute`;
    button.addEventListener('click', () => useMeasuredSpeed(report.suggest_words_per_minute));
    offer.append(button);
    return offer;
}

function renderFinalCut(container, report) {
    const body = container.querySelector('[data-final-cut-body]') || container;
    body.replaceChildren();
    container.hidden = !report;
    if (!report) return;
    const summary = document.createElement('p');
    summary.className = 'final-cut-summary';
    summary.textContent = finalSummaryLines(report).join(' ');
    body.append(summary);
    if (report.sections.length) {
        body.append(finalSectionTable(report));
        if (!report.all_placed) {
            const hint = document.createElement('p');
            hint.className = 'final-cut-hint';
            hint.append('Times that start with About are estimates. ');
            const link = document.createElement('a');
            link.href = `/cuts/${report.cut_id}`;
            link.textContent = 'Mark the chapters on the cut';
            hint.append(link, ' to make them exact.');
            body.append(hint);
        }
    }
    const offer = speedOffer(report);
    if (offer) body.append(offer);
    if (report.chapters && report.chapters.length) body.append(chaptersBlock(report));
}

// YouTube chapters from the final cut (issue #439): "0:00 Intro" etc.
function chapterTimestamp(seconds) {
    const total = Math.max(0, Math.floor(seconds));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const secs = String(total % 60).padStart(2, '0');
    return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${secs}` : `${minutes}:${secs}`;
}

let chapterBlockCount = 0;

function chapterRow(chapter, canEdit, first) {
    const row = document.createElement('li');
    row.className = 'final-cut-chapter';
    row.classList.toggle('is-skipped', chapter.skip);
    row.dataset.cardId = chapter.card_id;
    const id = `final-chapter-${++chapterBlockCount}`;
    const time = document.createElement('span');
    time.className = 'final-cut-chapter-time';
    time.textContent = chapter.skip ? '' : chapterTimestamp(first ? 0 : chapter.start_seconds);
    if (canEdit) {
        const include = document.createElement('input');
        include.type = 'checkbox';
        include.className = 'form-check-input';
        include.checked = !chapter.skip;
        include.setAttribute('aria-label', `Include ${chapter.scene_title}`);
        include.addEventListener('change', () => editYouTubeChapter(chapter.card_id, { skip: !include.checked }));
        const name = document.createElement('input');
        name.type = 'text';
        name.className = 'form-control';
        name.id = id;
        name.value = chapter.title;
        name.placeholder = chapter.scene_title;
        name.maxLength = 100;
        name.setAttribute('aria-label', `Chapter name for ${chapter.scene_title}`);
        name.addEventListener('change', () => editYouTubeChapter(chapter.card_id, { title: name.value }));
        name.addEventListener('keydown', (event) => { if (event.key === 'Enter') name.blur(); });
        row.append(include, time, name);
    } else {
        const name = document.createElement('span');
        name.className = 'final-cut-chapter-name';
        name.textContent = chapter.title;
        row.append(time, name);
    }
    if (!chapter.placed && !chapter.skip && !first) {
        const chip = document.createElement('span');
        chip.className = 'final-cut-estimated-chip';
        chip.textContent = 'Estimated';
        row.append(chip);
    }
    return row;
}

function chaptersBlock(report) {
    const block = document.createElement('div');
    block.className = 'final-cut-chapters';
    const titleId = `final-chapters-title-${++chapterBlockCount}`;
    block.innerHTML = `<div class="final-cut-subtitle" id="${titleId}">YouTube chapters</div>`;
    const list = document.createElement('ul');
    list.className = 'final-cut-chapter-list';
    list.setAttribute('aria-labelledby', titleId);
    const firstKept = report.chapters.find(chapter => !chapter.skip);
    list.append(...report.chapters.map(chapter => chapterRow(chapter, report.can_edit, chapter === firstKept)));
    block.append(list);
    if (report.chapter_problems.length) {
        const problems = document.createElement('ul');
        problems.className = 'final-cut-problems';
        problems.setAttribute('role', 'status');
        problems.append(...report.chapter_problems.map(text => {
            const item = document.createElement('li');
            item.textContent = text;
            return item;
        }));
        block.append(problems);
    }
    const textId = `final-chapters-text-${chapterBlockCount}`;
    const label = document.createElement('label');
    label.className = 'visually-hidden';
    label.htmlFor = textId;
    label.textContent = 'Chapters for the video description';
    const text = document.createElement('textarea');
    text.className = 'form-control final-cut-chapters-text';
    text.id = textId;
    text.readOnly = true;
    text.rows = Math.max(2, report.chapters_text.split('\n').length);
    text.value = report.chapters_text;
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'btn btn-light';
    copy.innerHTML = '<i class="bi bi-clipboard" aria-hidden="true"></i> Copy chapters';
    copy.addEventListener('click', () => copyChapters(report));
    block.append(label, text, copy);
    return block;
}

function renderAllFinalCuts() {
    document.querySelectorAll('[data-final-cut]').forEach(container => renderFinalCut(container, finalCutReport));
}

async function editYouTubeChapter(cardId, change) {
    try {
        finalCutReport = await apiRequest(`/api/storyboards/${finalCutProjectId}/youtube-chapters/${cardId}`, {
            method: 'PUT', body: JSON.stringify(change),
        });
        renderAllFinalCuts();
    } catch (error) {
        if (typeof showFlashMessage === 'function') showFlashMessage(`Couldn't change the chapter. ${error.message}`, 'danger');
    }
}

async function copyChapters(report) {
    try {
        await navigator.clipboard.writeText(report.chapters_text);
        const message = report.chapter_problems.length
            ? 'Chapters copied. Fix the problems listed first, or YouTube may not show them.'
            : 'Chapters copied. Paste them into the video description.';
        if (typeof showFlashMessage === 'function') showFlashMessage(message, report.chapter_problems.length ? 'warning' : 'success');
    } catch (error) {
        if (typeof showFlashMessage === 'function') showFlashMessage("Couldn't copy. Select the chapters and copy them yourself.", 'danger');
    }
}

async function loadFinalCut(projectId = finalCutProjectId) {
    finalCutProjectId = projectId;
    if (!projectId) return null;
    try {
        finalCutReport = await apiRequest(`/api/storyboards/${projectId}/final-cut`);
    } catch (error) {
        finalCutReport = null;
    }
    renderAllFinalCuts();
    return finalCutReport;
}

async function useMeasuredSpeed(wordsPerMinute) {
    try {
        await apiRequest('/api/auth/me', { method: 'PUT', body: JSON.stringify({ words_per_minute: wordsPerMinute }) });
        if (typeof showFlashMessage === 'function') {
            showFlashMessage(`Script timings now use ${wordsPerMinute} words a minute.`, 'success');
        }
        await loadFinalCut();
    } catch (error) {
        if (typeof showFlashMessage === 'function') showFlashMessage(`Couldn't change your speed. ${error.message}`, 'danger');
    }
}
