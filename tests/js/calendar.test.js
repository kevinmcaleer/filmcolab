// Content calendar (issue #459): month grid, list, pencilled ideas, embargoes, publish dates
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, settle, fakeBootstrap } = require('./helpers');

function calendarData() {
    return {
        projects: [
            { id: 1, title: 'Pico arm', stage: 'script', publish_date: '2026-12-18', can_edit: true,
              stage_dues: { script: '2026-12-09', edit: '2026-12-15', publish: '2026-12-18' }, late_stage: 'script',
              embargo_until: null, embargo_note: null },
            { id: 2, title: 'Kit <review>', stage: 'edit', publish_date: null, can_edit: false, stage_dues: {},
              late_stage: null, embargo_until: '2026-12-21T09:00:00Z', embargo_note: 'Lifts at nine' },
        ],
        ideas: [{ id: 5, title: 'Robot dog', planned_date: '2026-12-30' }],
        empty_slots: [{ start: '2026-12-28', end: '2027-01-10' }],
    };
}

async function loadCalendarPage({ view = null, data = calendarData() } = {}) {
    const window = await loadPage({
        template: 'calendar.html',
        url: 'http://localhost/calendar',
        scripts: ['app.js', 'dialogs.js', 'calendar.js'],
        setup: (w) => {
            w.localStorage.setItem('auth_token', 'test-token');
            if (view) w.localStorage.setItem('filmcolab.calendar', view);
        },
    });
    window.bootstrap = fakeBootstrap(window);
    const requests = [];
    const flashes = [];
    window.apiRequest = async (endpoint, options = {}) => {
        const method = options.method || 'GET';
        requests.push([method, endpoint, options.body ? JSON.parse(options.body) : null]);
        if (endpoint.startsWith('/api/calendar?')) return JSON.parse(JSON.stringify(data));
        if (endpoint.startsWith('/api/ideas?')) return { ideas: [
            { id: 5, title: 'Robot dog', status: 'open', storyboard_id: null },
            { id: 6, title: 'Made already', status: 'open', storyboard_id: 3 },
        ] };
        if (endpoint === '/api/schedule-template') return { stages: { develop: 12, script: 9, publish: 0 },
            stage_names: { develop: 'Develop', script: 'Script', publish: 'Publish' }, cadence_days: 14 };
        return {};
    };
    window.showFlashMessage = (message) => flashes.push(message);
    window.wireCalendar();
    await settle();
    window.eval("calState.month = new Date(2026, 11, 1)");
    await window.loadCalendar();
    return { window, doc: window.document, requests, flashes };
}

const day = (doc, iso) => doc.querySelector(`.cal-day[data-day="${iso}"]`);

describe('content calendar', () => {
    test('the month starts on a Monday and runs to a Sunday', async () => {
        const { window } = await loadCalendarPage();
        const range = window.eval('monthRange(new Date(2026, 11, 1))');
        assert.equal(window.eval('isoDay')(range.start), '2026-11-30');
        assert.equal(window.eval('isoDay')(range.end), '2027-01-03');
    });

    test('the month shows videos, embargoes, pencilled ideas and empty slots on their days', async () => {
        const { doc } = await loadCalendarPage();
        assert.equal(doc.getElementById('cal-month').textContent, 'December 2026');
        const publish = day(doc, '2026-12-18').querySelector('.cal-publish');
        assert.equal(publish.textContent, 'Pico arm');
        assert.ok(publish.classList.contains('late'));
        assert.equal(publish.getAttribute('title'), 'Script is late');
        const embargo = day(doc, '2026-12-21').querySelector('.cal-embargo');
        assert.match(embargo.textContent, /Kit <review>/);
        assert.equal(embargo.querySelector('script'), null);
        assert.match(day(doc, '2026-12-30').textContent, /Robot dog/);
        assert.equal(day(doc, '2026-12-28').querySelector('.cal-slot').dataset.calPencil, '2026-12-28');
        assert.ok(day(doc, '2026-12-29').classList.contains('empty-slot'));
        assert.match(doc.getElementById('cal-summary').textContent, /1 video to publish, 1 empty slot/);
    });

    test('the list view is remembered and lists due dates, editing only where allowed', async () => {
        const { doc, window } = await loadCalendarPage({ view: 'list' });
        assert.ok(doc.getElementById('cal-grid').hidden);
        const rows = [...doc.querySelectorAll('#cal-list .cal-row')];
        assert.equal(rows.length, 4);
        const pico = doc.querySelector('.cal-row[data-project-id="1"]');
        assert.match(pico.querySelector('.cal-due').textContent, /Script was due/);
        assert.ok(pico.querySelector('[data-cal-date="1"]'));
        assert.equal(doc.querySelector('.cal-row[data-project-id="2"] [data-cal-date]'), null);
        window.setCalendarView('month');
        assert.equal(window.localStorage.getItem('filmcolab.calendar'), 'month');
        assert.ok(doc.getElementById('cal-list').hidden);
    });

    test('a new publish date asks whether the stage dates move too', async () => {
        const { window, requests } = await loadCalendarPage({ view: 'list' });
        window.askConfirm = async () => false;
        await window.changePublishDate(1, '2026-12-25');
        const put = requests.find(([method]) => method === 'PUT');
        assert.deepEqual(put, ['PUT', '/api/storyboards/1/schedule', { publish_date: '2026-12-25', move_dues: false }]);
    });

    test('pencilling in offers only ideas with no project yet', async () => {
        const { window, doc, requests } = await loadCalendarPage();
        await window.openPencil('2026-12-28');
        const options = [...doc.querySelectorAll('#cal-pencil-idea option')].map(o => o.textContent);
        assert.deepEqual(options, ['Robot dog']);
        doc.getElementById('cal-pencil-form').dispatchEvent(new window.Event('submit', { cancelable: true }));
        await settle();
        assert.ok(requests.some(([m, e, b]) => m === 'PUT' && e === '/api/ideas/5' && b.planned_date === '2026-12-28'));
    });

    test('the embargo is saved as a time and can be cleared', async () => {
        const { window, doc, requests } = await loadCalendarPage();
        window.openEmbargo(2);
        assert.equal(doc.getElementById('cal-embargo-note').value, 'Lifts at nine');
        doc.getElementById('cal-embargo-until').value = '2026-12-22T10:30';
        await window.saveEmbargo(false);
        const saved = requests.filter(([m]) => m === 'PUT').pop();
        assert.equal(saved[1], '/api/storyboards/2/schedule');
        assert.equal(saved[2].embargo_until, new Date('2026-12-22T10:30').toISOString());
        await window.saveEmbargo(true);
        assert.deepEqual(requests.filter(([m]) => m === 'PUT').pop()[2], { embargo_until: null, embargo_note: null });
    });

    test('the schedule form saves days per stage and the cadence', async () => {
        const { window, doc, requests } = await loadCalendarPage();
        await window.loadSchedule();
        doc.getElementById('cal-stage-script').value = '10';
        doc.getElementById('cal-cadence').value = '7';
        await window.saveSchedule({ preventDefault() {} });
        const saved = requests.find(([m, e]) => m === 'PUT' && e === '/api/schedule-template');
        assert.deepEqual(saved[2], { stages: { develop: 12, script: 10, publish: 0 }, cadence_days: 7 });
    });
});
