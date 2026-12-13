const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage } = require('./helpers');

const SHORT = (id, start, end, extra = {}) => ({
    id, title: `Short ${id}`, start_frame: start, end_frame: end, in_timecode: '01:00:01:00',
    out_timecode: '01:00:03:00', seconds: (end - start + 1) / 25, too_long: false, text: '', ...extra,
});

async function setup({ canEdit = true, shorts = [SHORT(1, 25, 74, { text: 'Servos set the size.' })] } = {}) {
    const window = await loadPage({
        template: 'cut_review.html',
        context: { cut_id: 4 },
        url: 'http://localhost/cuts/4',
        scripts: ['app.js', 'cut_shorts.js'],
    });
    const flashes = [];
    window.showFlashMessage = (message, type) => flashes.push([type, message]);
    window.askConfirm = async () => true;
    window.askText = async () => 'The hook';
    const seeks = [];
    const scrub = window.document.createElement('div');
    const marks = window.document.createElement('div');
    scrub.append(marks);
    window.document.body.append(scrub);
    const player = { frame: 100, fps: 25, seekToFrame: (f) => seeks.push(f), lastFrame: () => 2499, scrubMarks: marks };
    const calls = [];
    let list = [...shorts];
    const api = {
        list: async () => ({ limit_seconds: 60, shorts: list }),
        add: async (body) => { calls.push(['add', { ...body }]); return SHORT(9, body.start_frame, body.end_frame); },
        update: async (id, body) => {
            calls.push(['update', id, { ...body }]);
            return { ...list.find(s => s.id === id), ...body };
        },
        remove: async (id) => { calls.push(['remove', id]); list = list.filter(s => s.id !== id); return { shorts: list }; },
        csvUrl: '/api/cuts/4/shorts.csv',
    };
    const container = window.document.getElementById('cut-shorts');
    container.hidden = false;
    const pane = window.createCutShorts(container, player, api, { canEdit, cutTitle: 'Final' });
    await pane.load();
    return { window, container, scrub, pane, seeks, calls, flashes };
}

describe('Shorts on a cut (issue 442)', () => {
    test('helpers: a new range from the playhead, ends that never cross, and text to paste', async () => {
        const { window } = await setup();
        assert.deepEqual({ ...window.newShortRange(100, 25, 2499) }, { start_frame: 100, end_frame: 849 });
        assert.deepEqual({ ...window.newShortRange(2400, 25, 2499) }, { start_frame: 2400, end_frame: 2499 });
        const short = { start_frame: 100, end_frame: 200 };
        assert.deepEqual({ ...window.movedEnd(short, 'start', 300) }, { start_frame: 200 });
        assert.deepEqual({ ...window.movedEnd(short, 'end', 50) }, { end_frame: 100 });
        assert.equal(window.shortsText([SHORT(1, 25, 74, { text: 'Hi.' }), SHORT(2, 0, 9)]),
            'Short 1  01:00:01:00 - 01:00:03:00 (2s)\nHi.\n\nShort 2  01:00:01:00 - 01:00:03:00 (0.4s)');
    });

    test('the list and the band above the scrub bar', async () => {
        const { container, scrub, seeks } = await setup();
        const row = container.querySelector('.cut-short');
        assert.equal(row.querySelector('.cut-short-text').textContent, 'Servos set the size.');
        assert.equal(row.querySelector('.cut-short-times').textContent, '01:00:01:00 to 01:00:03:00');
        row.querySelector('.cut-short-title').click();
        assert.deepEqual(seeks, [25]);
        const band = scrub.querySelector('.player-short');
        assert.equal(band.style.left, '1%');
        assert.equal(band.style.width, '2%');
        assert.equal(band.querySelectorAll('.player-short-grip').length, 2);
    });

    test('a Short over the limit says so', async () => {
        const { container, scrub } = await setup({ shorts: [SHORT(1, 0, 1999, { seconds: 80, too_long: true })] });
        assert.equal(container.querySelector('.cut-short-length').textContent, '80s, over the 60s limit for a Short');
        assert.ok(scrub.querySelector('.player-short.is-long'));
    });

    test('add at the playhead, set ends, rename and remove', async () => {
        const { container, pane, calls } = await setup();
        await pane.addAtPlayhead();
        assert.deepEqual(calls[0], ['add', { start_frame: 100, end_frame: 849 }]);
        assert.equal(container.querySelectorAll('.cut-short').length, 2);
        await pane.setEnd(pane.shorts[0], 'end', 100);
        assert.deepEqual(calls[1], ['update', 1, { end_frame: 100 }]);
        await pane.rename(pane.shorts[0]);
        assert.deepEqual(calls[2], ['update', 1, { title: 'The hook' }]);
        assert.equal(container.querySelector('.cut-short-title').textContent, 'The hook');
        await pane.remove(pane.shorts[0]);
        assert.deepEqual(calls[3], ['remove', 1]);
    });

    test('dragging a grip moves that end and saves on release', async () => {
        const { window, scrub, calls, seeks } = await setup();
        scrub.getBoundingClientRect = () => ({ left: 0, width: 1000, top: 0, height: 28 });
        const grip = scrub.querySelector('.player-short-grip.is-end');
        const fire = (type, x) => {
            const event = new window.Event(type, { bubbles: true, cancelable: true });
            event.clientX = x;
            event.pointerId = 1;
            grip.dispatchEvent(event);
        };
        fire('pointerdown', 30);
        fire('pointermove', 100);
        assert.equal(seeks.at(-1), 250);
        fire('pointerup', 100);
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.deepEqual(calls, [['update', 1, { start_frame: 25, end_frame: 250 }]]);
    });

    test('viewers see the list with no changes offered', async () => {
        const { container, scrub } = await setup({ canEdit: false });
        assert.equal(container.querySelector('.cut-short-actions'), null);
        assert.equal(scrub.querySelector('.player-short-grip'), null);
        assert.ok(![...container.querySelectorAll('button')].some(b => b.textContent.includes('Add a Short')));
        const empty = await setup({ canEdit: false, shorts: [] });
        assert.equal(empty.container.querySelector('.cut-shorts-empty').textContent, 'No Shorts on this cut yet.');
    });
});
