const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage } = require('./helpers');

const REPORT = {
    script_hash: 'abc',
    can_edit: true,
    counts: { said: 2, changed: 1, dropped: 1, moved: 0, added: 1 },
    lines: [
        { line: 4, scene_id: 1, text: 'Hello and welcome.', status: 'said', said: '', seconds: 0 },
        { line: 5, scene_id: 1, text: 'Grab screws and glue.', status: 'changed', said: 'Grab some screws.', seconds: 3.2 },
        { line: 9, scene_id: 2, text: 'Never said.', status: 'dropped', said: '', seconds: null },
        { line: 12, scene_id: 3, text: 'Thanks for watching.', status: 'said', said: '', seconds: 61 },
    ],
    added: [{ after_line: 5, text: 'I forgot the battery.', seconds: 5 }],
    moved_scenes: [],
    chapters: [
        { scene_id: 1, title: 'Intro', seconds: 0, start_frame: 0, current_frame: 0, placed: false, moved: false },
        { scene_id: 3, title: 'Wrap up', seconds: 61, start_frame: 1525, current_frame: 1200, placed: false, moved: true },
    ],
    changes: [
        { id: 'change-5', kind: 'change', line: 5, before: 'Grab screws and glue.', after: 'Grab some screws.' },
        { id: 'drop-9', kind: 'drop', line: 9, before: 'Never said.', after: '' },
        { id: 'add-5-0', kind: 'add', line: 5, before: '', after: 'I forgot the battery.', seconds: 5 },
    ],
};

async function setup({ report = REPORT, fail = null } = {}) {
    const window = await loadPage({
        template: 'cut_review.html',
        context: { cut_id: 4 },
        url: 'http://localhost/cuts/4',
        scripts: ['app.js', 'script_match.js'],
    });
    const flashes = [];
    window.showFlashMessage = (message, type) => flashes.push([type, message]);
    const seeks = [];
    const player = { frame: 0, fps: 25, seekToFrame: (f) => seeks.push(f), on: () => {} };
    const calls = [];
    const api = {
        get: async () => { if (fail) throw new Error(fail); return report; },
        placeChapters: async (hash, ids) => { calls.push(['chapters', hash, [...ids]]); return []; },
        updateScript: async (hash, ids) => { calls.push(['script', hash, [...ids]]); return { changed: ids.length }; },
    };
    const placed = [];
    const dialog = window.document.getElementById('script-match-dialog');
    const match = window.createScriptMatch(dialog, player, api, { onChapters: (c) => placed.push(c) });
    await match.load();
    return { window, dialog, match, seeks, calls, flashes, placed };
}

describe('the script against what was said (issue 441)', () => {
    test('the summary counts each kind of line', async () => {
        const { window } = await setup();
        assert.equal(window.matchSummary(REPORT.counts),
            '2 lines said as written, 1 said differently, 1 dropped, 1 line added on the day.');
        assert.equal(window.matchSummary({ said: 1 }), '1 line said as written.');
        assert.equal(window.matchSummary({ said: 0, dropped: 2 }), 'No line said as written, 2 dropped.');
        assert.equal(window.matchTime(61.9), '1:01');
    });

    test('rows put added lines after the line they follow, and can hide lines said as written', async () => {
        const { window } = await setup();
        const statuses = (rows) => [...rows].map(row => row.status);
        assert.deepEqual(statuses(window.matchRows(REPORT)), ['changed', 'added', 'dropped']);
        assert.deepEqual(statuses(window.matchRows(REPORT, false)), ['said', 'changed', 'added', 'dropped', 'said']);
        const first = { ...REPORT, added: [{ after_line: -1, text: 'Cold open.', seconds: 0 }] };
        assert.equal(window.matchRows(first)[0].text, 'Cold open.');
        assert.deepEqual([...window.chaptersToPlace(REPORT)].map(c => c.title), ['Wrap up']);
    });

    test('the dialog lists the differences and a time plays from there', async () => {
        const { dialog, seeks } = await setup();
        const rows = [...dialog.querySelectorAll('.script-match-line')];
        assert.deepEqual(rows.map(row => row.querySelector('.script-match-status').textContent),
            ['Said differently', 'Added on the day', 'Dropped']);
        assert.equal(rows[0].querySelector('.script-match-said').textContent, 'Grab some screws.');
        rows[1].querySelector('.script-match-time').click();
        assert.deepEqual(seeks, [125]);
        const toggle = dialog.querySelector('#script-match-differences');
        toggle.checked = false;
        toggle.dispatchEvent(new dialog.ownerDocument.defaultView.Event('change'));
        assert.equal(dialog.querySelectorAll('.script-match-line').length, 5);
    });

    test('chosen chapters are placed and the scene bar is told', async () => {
        const { dialog, calls, placed, flashes } = await setup();
        assert.match(dialog.textContent, /said out of order/);
        const place = [...dialog.querySelectorAll('button')].find(b => b.textContent === 'Place chosen chapters');
        place.click();
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.deepEqual(calls, [['chapters', 'abc', [3]]]);
        assert.equal(placed.length, 1);
        assert.deepEqual(flashes[0], ['success', 'Chapter placed.']);
    });

    test('only the ticked changes update the script', async () => {
        const { dialog, calls, flashes } = await setup();
        dialog.querySelector('#match-change-drop-9').checked = false;
        const update = [...dialog.querySelectorAll('button')].find(b => b.textContent === 'Update the script');
        update.click();
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.deepEqual(calls, [['script', 'abc', ['change-5', 'add-5-0']]]);
        assert.deepEqual(flashes[0], ['success', 'Script updated with 2 changes.']);
    });

    test('viewers see the comparison without the choices', async () => {
        const { dialog } = await setup({ report: { ...REPORT, can_edit: false } });
        assert.equal(dialog.querySelectorAll('.script-match-line').length, 3);
        assert.ok(![...dialog.querySelectorAll('button')].some(b => b.textContent === 'Update the script'));
    });

    test('nothing to change says so, and a failed load says why', async () => {
        const same = { ...REPORT, counts: { said: 2 }, lines: [REPORT.lines[0]], added: [], chapters: [REPORT.chapters[0]], changes: [] };
        const { dialog } = await setup({ report: same });
        assert.match(dialog.textContent, /Every line was said as written/);
        assert.match(dialog.textContent, /already starts where it was said/);
        assert.match(dialog.textContent, /already says what the video says/);
        const broken = await setup({ fail: 'This cut has no transcript yet.' });
        assert.match(broken.dialog.textContent, /Couldn't compare with the script. This cut has no transcript yet./);
    });
});
