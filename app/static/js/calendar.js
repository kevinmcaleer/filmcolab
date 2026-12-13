// Content calendar (issue #459): projects on their publish dates by month or
// as a list, embargoes, ideas pencilled into a slot, slots of the cadence
// with no video, the schedule template and the calendar feed.

const calState = { month: null, view: 'month', data: null, template: null, ideas: null, editing: null };
const CAL_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const CAL_STAGES = { develop: 'Develop', script: 'Script', storyboard: 'Storyboard', build: 'Build', rehearse: 'Rehearse',
    shoot: 'Shoot', edit: 'Edit', publish: 'Publish', learn: 'Learn' };
const CAL_VIEW_KEY = 'filmcolab.calendar';

function calText(value) {
    const span = document.createElement('span');
    span.textContent = value == null ? '' : String(value);
    return span.innerHTML;
}

// Dates as YYYY-MM-DD in local time, so a day never slips across midnight UTC
function isoDay(day) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
}

function dayOf(iso) {
    const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
    return new Date(y, m - 1, d);
}

function addDays(day, count) {
    const next = new Date(day);
    next.setDate(next.getDate() + count);
    return next;
}

// The weeks shown for a month: Monday on or before the 1st to Sunday on or after the last day
function monthRange(month) {
    const first = new Date(month.getFullYear(), month.getMonth(), 1);
    const last = new Date(month.getFullYear(), month.getMonth() + 1, 0);
    const start = addDays(first, -((first.getDay() + 6) % 7));
    const end = addDays(last, (7 - last.getDay()) % 7);
    return { start, end };
}

function monthName(month) {
    return month.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
}

function shortDay(iso) {
    return dayOf(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

function embargoDay(project) {
    return project.embargo_until ? isoDay(new Date(project.embargo_until)) : null;
}

function inSlot(iso) {
    return (calState.data.empty_slots || []).find(slot => slot.start <= iso && iso <= slot.end) || null;
}

// What goes on one day: publishing projects, embargoes lifting, pencilled ideas, the start of an empty slot
function dayItems(iso) {
    const data = calState.data;
    const items = [];
    for (const project of data.projects) {
        if (project.publish_date === iso) items.push({ type: 'publish', project });
        if (embargoDay(project) === iso) items.push({ type: 'embargo', project });
    }
    for (const idea of data.ideas) if (idea.planned_date === iso) items.push({ type: 'idea', idea });
    for (const slot of data.empty_slots || []) if (slot.start === iso) items.push({ type: 'slot', slot });
    return items;
}

function itemHtml(item) {
    if (item.type === 'publish') {
        const late = item.project.late_stage ? ' late' : '';
        const title = item.project.late_stage ? ` title="${CAL_STAGES[item.project.late_stage]} is late"` : '';
        return `<a class="cal-chip cal-publish${late}" href="/storyboards/${item.project.id}"${title}>${calText(item.project.title)}</a>`;
    }
    if (item.type === 'embargo') {
        return `<a class="cal-chip cal-embargo" href="/storyboards/${item.project.id}" title="${calText(item.project.embargo_note || 'Embargo lifts')}"><i class="bi bi-hourglass-split" aria-hidden="true"></i> ${calText(item.project.title)}</a>`;
    }
    if (item.type === 'idea') {
        return `<a class="cal-chip cal-idea" href="/ideas#idea-${item.idea.id}"><i class="bi bi-lightbulb" aria-hidden="true"></i> ${calText(item.idea.title)}</a>`;
    }
    return `<button type="button" class="cal-chip cal-slot" data-cal-pencil="${item.slot.start}">No video yet</button>`;
}

function renderMonth() {
    const { start, end } = monthRange(calState.month);
    const today = isoDay(new Date());
    const cells = CAL_DAYS.map(name => `<div class="cal-day-name" role="columnheader">${name}</div>`);
    for (let day = start; day <= end; day = addDays(day, 1)) {
        const iso = isoDay(day);
        const classes = ['cal-day'];
        if (day.getMonth() !== calState.month.getMonth()) classes.push('other-month');
        if (iso === today) classes.push('today');
        if (inSlot(iso)) classes.push('empty-slot');
        cells.push(`
            <div class="${classes.join(' ')}" role="gridcell" data-day="${iso}"${iso === today ? ' aria-current="date"' : ''}>
                <span class="cal-day-number">${day.getDate()}</span>
                ${dayItems(iso).map(itemHtml).join('')}
            </div>`);
    }
    document.getElementById('cal-grid').innerHTML = cells.join('');
}

function listRowHtml(project) {
    const dues = Object.entries(project.stage_dues || {}).filter(([stage]) => stage !== 'publish');
    const current = (project.stage_dues || {})[project.stage];
    const due = current && project.stage !== 'publish'
        ? `<span class="cal-due${project.late_stage ? ' late' : ''}">${CAL_STAGES[project.stage]} ${project.late_stage ? 'was due' : 'due'} ${shortDay(current)}</span>`
        : '';
    const editable = Boolean(project.can_edit);
    return `
        <li class="cal-row" data-project-id="${project.id}">
            <div class="cal-row-when">${project.publish_date ? shortDay(project.publish_date) : 'No date'}</div>
            <div class="cal-row-body">
                <a class="cal-row-title" href="/storyboards/${project.id}">${calText(project.title)}</a>
                <span class="cal-row-stage">${CAL_STAGES[project.stage] || ''}</span>
                ${due}
                ${project.embargo_until ? `<span class="cal-row-embargo"><i class="bi bi-hourglass-split" aria-hidden="true"></i> Embargo until ${calText(new Date(project.embargo_until).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }))}${project.embargo_note ? `: ${calText(project.embargo_note)}` : ''}</span>` : ''}
                ${dues.length ? `<details class="cal-row-dues"><summary>Stage due dates</summary><ul class="list-unstyled">${dues.map(([stage, when]) => `<li>${CAL_STAGES[stage]}: ${shortDay(when)}</li>`).join('')}</ul></details>` : ''}
            </div>
            ${editable ? `
            <div class="cal-row-tools">
                <input class="form-control" type="date" value="${project.publish_date || ''}" data-cal-date="${project.id}" aria-label="Publish date for ${calText(project.title)}">
                <button type="button" class="btn btn-light" data-cal-embargo="${project.id}">Embargo</button>
            </div>` : ''}
        </li>`;
}

function renderList() {
    const data = calState.data;
    const rows = [];
    const entries = [
        ...data.projects.map(project => ({ when: project.publish_date || embargoDay(project), html: listRowHtml(project) })),
        ...data.ideas.map(idea => ({ when: idea.planned_date, html: `
            <li class="cal-row cal-row-idea">
                <div class="cal-row-when">${shortDay(idea.planned_date)}</div>
                <div class="cal-row-body"><i class="bi bi-lightbulb" aria-hidden="true"></i> <a href="/ideas">${calText(idea.title)}</a> <span class="cal-row-stage">Pencilled in</span></div>
                <div class="cal-row-tools"><button type="button" class="btn btn-light" data-cal-unpencil="${idea.id}">Take out</button></div>
            </li>` })),
        ...(data.empty_slots || []).map(slot => ({ when: slot.start, html: `
            <li class="cal-row cal-row-slot">
                <div class="cal-row-when">${shortDay(slot.start)} to ${shortDay(slot.end)}</div>
                <div class="cal-row-body">No video in this slot</div>
                <div class="cal-row-tools"><button type="button" class="btn btn-light" data-cal-pencil="${slot.start}">Pencil in an idea</button></div>
            </li>` })),
    ].sort((a, b) => String(a.when).localeCompare(String(b.when)));
    for (const entry of entries) rows.push(entry.html);
    document.getElementById('cal-list').innerHTML = rows.join('') || '<li class="cal-hint">Nothing this month.</li>';
}

function renderCalendar() {
    document.getElementById('cal-month').textContent = monthName(calState.month);
    const list = calState.view === 'list';
    document.getElementById('cal-grid').hidden = list;
    document.getElementById('cal-list').hidden = !list;
    document.querySelectorAll('[data-cal-view]').forEach(button => {
        const on = button.dataset.calView === calState.view;
        button.setAttribute('aria-pressed', String(on));
        button.classList.toggle('active', on);
    });
    const data = calState.data;
    const month = calState.month;
    const publishing = data.projects.filter(p => p.publish_date
        && dayOf(p.publish_date).getMonth() === month.getMonth() && dayOf(p.publish_date).getFullYear() === month.getFullYear()).length;
    const gaps = (data.empty_slots || []).length;
    document.getElementById('cal-summary').textContent =
        `${publishing} ${publishing === 1 ? 'video' : 'videos'} to publish${gaps ? `, ${gaps} empty ${gaps === 1 ? 'slot' : 'slots'}` : ''}.`;
    if (list) renderList();
    else renderMonth();
}

async function loadCalendar() {
    const { start, end } = monthRange(calState.month);
    try {
        calState.data = await apiRequest(`/api/calendar?start=${isoDay(start)}&end=${isoDay(end)}`);
    } catch (error) {
        showFlashMessage("Couldn't load the calendar. Check your connection and try again.", 'danger');
        return;
    }
    renderCalendar();
}

function moveMonth(step) {
    calState.month = new Date(calState.month.getFullYear(), calState.month.getMonth() + step, 1);
    loadCalendar();
}

function setCalendarView(view) {
    calState.view = view;
    try { localStorage.setItem(CAL_VIEW_KEY, view); } catch (e) { /* private mode */ }
    renderCalendar();
}

// A new publish date: the stage due dates move with it, or stay if the creator says so
async function changePublishDate(projectId, value) {
    const project = calState.data.projects.find(p => p.id === projectId);
    let move = true;
    if (project && project.publish_date && value) {
        move = await askConfirm({ title: 'Move the stage due dates too?',
            body: 'Each stage moves by the same number of days. Choose Cancel to keep them where they are.',
            confirmLabel: 'Move them', danger: false });
    }
    try {
        await apiRequest(`/api/storyboards/${projectId}/schedule`, { method: 'PUT',
            body: JSON.stringify({ publish_date: value || null, move_dues: move }) });
        await loadCalendar();
    } catch (error) {
        showFlashMessage(error.message, 'danger');
    }
}

// ---- schedule template ----

function renderSchedule() {
    const template = calState.template;
    document.getElementById('cal-schedule-stages').innerHTML = Object.entries(template.stages).map(([stage, days]) => `
        <div class="cal-schedule-stage">
            <label class="form-label" for="cal-stage-${stage}">${calText(template.stage_names[stage] || stage)}</label>
            <input class="form-control" type="number" id="cal-stage-${stage}" data-stage="${stage}" min="0" max="365" value="${days}">
        </div>`).join('');
    document.getElementById('cal-cadence').value = template.cadence_days;
}

async function loadSchedule() {
    calState.template = await apiRequest('/api/schedule-template');
    renderSchedule();
}

async function saveSchedule(event) {
    event.preventDefault();
    const stages = {};
    document.querySelectorAll('#cal-schedule-stages [data-stage]').forEach(input => {
        stages[input.dataset.stage] = Number(input.value || 0);
    });
    try {
        calState.template = await apiRequest('/api/schedule-template', { method: 'PUT',
            body: JSON.stringify({ stages, cadence_days: Number(document.getElementById('cal-cadence').value) || null }) });
        bootstrap.Modal.getOrCreateInstance(document.getElementById('calScheduleModal')).hide();
        await loadCalendar();
    } catch (error) {
        showFlashMessage(error.message, 'danger');
    }
}

async function resetSchedule() {
    calState.template = await apiRequest('/api/schedule-template', { method: 'DELETE' });
    renderSchedule();
}

// ---- pencilling in ideas ----

async function openPencil(day) {
    if (!calState.ideas) {
        const answer = await apiRequest('/api/ideas?view=all&sort=rating');
        calState.ideas = (answer.ideas || []).filter(idea => !idea.storyboard_id && !['done', 'dropped'].includes(idea.status));
    }
    const select = document.getElementById('cal-pencil-idea');
    select.innerHTML = calState.ideas.length
        ? calState.ideas.map(idea => `<option value="${idea.id}">${calText(idea.title)}</option>`).join('')
        : '<option value="">No ideas to pencil in</option>';
    document.getElementById('cal-pencil-date').value = day;
    bootstrap.Modal.getOrCreateInstance(document.getElementById('calPencilModal')).show();
}

async function savePencil(event) {
    event.preventDefault();
    const id = document.getElementById('cal-pencil-idea').value;
    const day = document.getElementById('cal-pencil-date').value;
    if (!id || !day) return;
    await setPlannedDate(Number(id), day);
    bootstrap.Modal.getOrCreateInstance(document.getElementById('calPencilModal')).hide();
}

async function setPlannedDate(ideaId, day) {
    try {
        await apiRequest(`/api/ideas/${ideaId}`, { method: 'PUT', body: JSON.stringify({ planned_date: day }) });
        await loadCalendar();
    } catch (error) {
        showFlashMessage(error.message, 'danger');
    }
}

// ---- embargo ----

function localInputValue(iso) {
    if (!iso) return '';
    const when = new Date(iso);
    return `${isoDay(when)}T${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}`;
}

function openEmbargo(projectId) {
    const project = calState.data.projects.find(p => p.id === projectId);
    calState.editing = projectId;
    document.getElementById('cal-embargo-until').value = localInputValue(project && project.embargo_until);
    document.getElementById('cal-embargo-note').value = (project && project.embargo_note) || '';
    bootstrap.Modal.getOrCreateInstance(document.getElementById('calEmbargoModal')).show();
}

async function saveEmbargo(clear) {
    const value = document.getElementById('cal-embargo-until').value;
    const body = clear || !value
        ? { embargo_until: null, embargo_note: null }
        : { embargo_until: new Date(value).toISOString(), embargo_note: document.getElementById('cal-embargo-note').value };
    try {
        await apiRequest(`/api/storyboards/${calState.editing}/schedule`, { method: 'PUT', body: JSON.stringify(body) });
        bootstrap.Modal.getOrCreateInstance(document.getElementById('calEmbargoModal')).hide();
        await loadCalendar();
    } catch (error) {
        showFlashMessage(error.message, 'danger');
    }
}

// ---- the calendar feed ----

async function showFeedLink() {
    try {
        const { url } = await apiRequest('/api/calendar/feed');
        const copied = await askConfirm({ title: 'Add to your calendar',
            body: `Subscribe to this link in your calendar app. Anyone with it can see your schedule. ${url}`,
            confirmLabel: 'Copy the link', danger: false });
        if (copied && navigator.clipboard) {
            await navigator.clipboard.writeText(url);
            showFlashMessage('Link copied.', 'success');
        }
    } catch (error) {
        showFlashMessage(error.message, 'danger');
    }
}

function wireCalendar() {
    const page = document.getElementById('cal');
    if (!page) return;
    const now = new Date();
    calState.month = new Date(now.getFullYear(), now.getMonth(), 1);
    try { calState.view = localStorage.getItem(CAL_VIEW_KEY) === 'list' ? 'list' : 'month'; } catch (e) { /* private mode */ }
    document.getElementById('cal-prev').addEventListener('click', () => moveMonth(-1));
    document.getElementById('cal-next').addEventListener('click', () => moveMonth(1));
    document.getElementById('cal-today').addEventListener('click', () => {
        calState.month = new Date(now.getFullYear(), now.getMonth(), 1);
        loadCalendar();
    });
    document.querySelectorAll('[data-cal-view]').forEach(button =>
        button.addEventListener('click', () => setCalendarView(button.dataset.calView)));
    page.addEventListener('click', (event) => {
        const pencil = event.target.closest('[data-cal-pencil]');
        if (pencil) openPencil(pencil.dataset.calPencil);
        const embargo = event.target.closest('[data-cal-embargo]');
        if (embargo) openEmbargo(Number(embargo.dataset.calEmbargo));
        const unpencil = event.target.closest('[data-cal-unpencil]');
        if (unpencil) setPlannedDate(Number(unpencil.dataset.calUnpencil), null);
    });
    page.addEventListener('change', (event) => {
        const input = event.target.closest('[data-cal-date]');
        if (input) changePublishDate(Number(input.dataset.calDate), input.value);
    });
    document.getElementById('cal-schedule-form').addEventListener('submit', saveSchedule);
    document.getElementById('cal-schedule-reset').addEventListener('click', resetSchedule);
    document.getElementById('calScheduleModal').addEventListener('show.bs.modal', loadSchedule);
    document.getElementById('cal-pencil-form').addEventListener('submit', savePencil);
    document.getElementById('cal-embargo-form').addEventListener('submit', (event) => { event.preventDefault(); saveEmbargo(false); });
    document.getElementById('cal-embargo-clear').addEventListener('click', () => saveEmbargo(true));
    document.getElementById('cal-feed-button').addEventListener('click', showFeedLink);
    loadCalendar();
}

document.addEventListener('DOMContentLoaded', wireCalendar);
