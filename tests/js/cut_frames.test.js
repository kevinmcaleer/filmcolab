const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, fakeBootstrap } = require('./helpers');

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

async function setup({ canEdit = true, shot = { card_id: 9, title: 'Solder', scene_title: 'Build', has_picture: false }, preview = [], confirm = true } = {}) {
    const window = await loadPage({
        template: 'cut_review.html',
        context: { cut_id: 4 },
        url: 'http://localhost/cuts/4',
        scripts: ['app.js', 'dialogs.js', 'cut_frames.js'],
    });
    window.bootstrap = fakeBootstrap(window);
    const flashes = [];
    const calls = [];
    const asked = [];
    window.showFlashMessage = (message, type) => flashes.push([type, message]);
    window.askConfirm = async (options) => { asked.push(options); return confirm; };
    const player = { frame: 120, paused: false, pause() { this.paused = true; } };
    const api = {
        shotAt: async (frame) => { calls.push(['shotAt', frame]); return shot; },
        toShot: async (frame, replace) => { calls.push(['toShot', frame, replace]); return {}; },
        fillPreview: async () => preview,
        fill: async (ids) => { calls.push(['fill', ids]); return { filled: ids, failed: [] }; },
        frameUrl: (frame) => `/api/cuts/4/frames/${frame}.jpg`,
    };
    const container = window.document.getElementById('cut-frame-tools');
    const tools = window.createFrameTools(container, player, api, { canEdit, cutTitle: 'Final' });
    return { window, doc: window.document, tools, player, calls, flashes, asked, container };
}

const choices = (container) => [...container.querySelectorAll('.cut-frame-choice')].map(b => b.textContent.trim());

describe('frames from a cut (issue 443)', () => {
    test('shotNamesText lists a few names', async () => {
        const { window } = await setup();
        const shots = ['A', 'B', 'C', 'D', 'E', 'F'].map(title => ({ title }));
        assert.equal(window.shotNamesText(shots.slice(0, 1)), 'A');
        assert.equal(window.shotNamesText(shots.slice(0, 3)), 'A, B and C');
        assert.equal(window.shotNamesText(shots), 'A, B, C, D and 2 more');
    });

    test('opening pauses and offers the shot under the playhead: two clicks put the frame on it', async () => {
        const { container, player, calls, flashes } = await setup();
        container.querySelector('.cut-frame-button').click();
        await tick();
        assert.equal(player.paused, true);
        assert.deepEqual(calls[0], ['shotAt', 120]);
        assert.deepEqual(choices(container), ['Put on "Solder"', 'Download this frame', 'Fill shot pictures from this cut…']);
        container.querySelector('.cut-frame-choice').click();
        await tick();
        assert.deepEqual(calls.at(-1), ['toShot', 120, false]);
        assert.equal(container.querySelector('.cut-frame-menu').hidden, true);
        assert.deepEqual(flashes.at(-1), ['success', 'This frame is now the picture on "Solder".']);
    });

    test('a picture already on the shot is only replaced after asking', async () => {
        const shot = { card_id: 9, title: 'Solder', scene_title: 'Build', has_picture: true };
        const declined = await setup({ shot, confirm: false });
        await declined.tools.open();
        assert.match(choices(declined.container)[0], /Replace the picture on "Solder"/);
        await declined.tools.putOnShot(120, shot);
        assert.equal(declined.asked[0].confirmLabel, 'Replace');
        assert.equal(declined.calls.some(c => c[0] === 'toShot'), false);
        const agreed = await setup({ shot, confirm: true });
        await agreed.tools.putOnShot(120, shot);
        assert.deepEqual(agreed.calls.at(-1), ['toShot', 120, true]);
    });

    test('viewers can only download', async () => {
        const { container, tools, calls } = await setup({ canEdit: false });
        await tools.open();
        assert.deepEqual(choices(container), ['Download this frame']);
        assert.equal(calls.length, 0);
    });

    test('no shot under the playhead: no shot item', async () => {
        const { container, tools } = await setup({ shot: null });
        await tools.open();
        assert.deepEqual(choices(container), ['Download this frame', 'Fill shot pictures from this cut…']);
    });

    test('fill shows the list first, then fills those shots', async () => {
        const preview = [{ card_id: 1, title: 'Wave' }, { card_id: 2, title: 'Parts' }];
        const { tools, calls, asked, flashes } = await setup({ preview });
        await tools.fillShots();
        assert.equal(asked[0].title, 'Fill 2 shots from this cut?');
        assert.match(asked[0].body, /^Wave and Parts get the frame from the middle/);
        assert.deepEqual(calls.at(-1), ['fill', [1, 2]]);
        assert.deepEqual(flashes.at(-1), ['success', 'Filled 2 shots from this cut.']);
    });

    test('fill with nothing to do says why', async () => {
        const { tools, asked, flashes } = await setup({ preview: [] });
        await tools.fillShots();
        assert.equal(asked.length, 0);
        assert.match(flashes.at(-1)[1], /already has a picture/);
    });

    test('download fetches the full-size frame with the token', async () => {
        const { window, tools, flashes } = await setup();
        const fetched = [];
        window.fetch = async (url, options) => { fetched.push([url, options.headers.Authorization]); return { ok: true, blob: async () => new window.Blob(['x']) }; };
        window.URL.createObjectURL = () => 'blob:x';
        window.URL.revokeObjectURL = () => {};
        await tools.downloadFrame(30);
        assert.equal(fetched[0][0], '/api/cuts/4/frames/30.jpg');
        assert.equal(flashes.length, 0);
        window.fetch = async () => ({ ok: false, json: async () => ({ detail: "This cut's original file is missing." }) });
        await tools.downloadFrame(30);
        assert.deepEqual(flashes.at(-1), ['danger', "Couldn't download the frame. This cut's original file is missing."]);
    });

    test('Escape closes the menu', async () => {
        const { window, container, tools } = await setup();
        await tools.open();
        tools.menu.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        assert.equal(container.querySelector('.cut-frame-menu').hidden, true);
    });
});
