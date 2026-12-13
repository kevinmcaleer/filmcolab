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
}

async function loadFinalCut(projectId = finalCutProjectId) {
    finalCutProjectId = projectId;
    if (!projectId) return null;
    try {
        finalCutReport = await apiRequest(`/api/storyboards/${projectId}/final-cut`);
    } catch (error) {
        finalCutReport = null;
    }
    document.querySelectorAll('[data-final-cut]').forEach(container => renderFinalCut(container, finalCutReport));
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
