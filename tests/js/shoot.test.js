const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, settle } = require('./helpers');

const HIERARCHY = {
    scenes: [
        { id: 1, title: 'INT. WORKSHOP - DAY', shots: [
            { id: 11, title: 'Intro', camera_direction: 'MCU', duration: 5, markdown_content: '@KEV\nHello there', shot_status: 'filmed', shoot_note: 'Take 3' },
            { id: 12, title: 'Bench', duration: 3, markdown_content: '// Note: Clamp it first\nBench time', shot_status: 'planned', shoot_note: null },
        ] },
        { id: 2, title: 'EXT. GARDEN - NIGHT', shots: [
            { id: 21, title: 'Robot <arm>', duration: 4, markdown_content: 'It moves', shot_status: 'edited', shoot_note: null },
        ] },
        { id: 3, title: 'INT. WORKSHOP - NIGHT', shots: [
            { id: 31, title: 'Outro', duration: 2, markdown_content: '', shot_status: 'planned', shoot_note: null },
        ] },
    ],
};
const SHOT_LIST = { shots: [{ card_id: 11, cast: ['Kev'], props: [{ name: 'Pico', quantity: 2 }] }] };

async function loadShoot({ role = 'owner', refuse = false, prefs = null } = {}) {
    const window = await loadPage({
        template: 'shoot.html',
        context: { storyboard_id: 7 },
        url: 'http://localhost/storyboards/7/shoot',
        scripts: ['app.js', 'shot_kinds.js', 'shoot.js'],
        setup: (w) => {
            w.localStorage.setItem('auth_token', 'test-token');
            w.WebSocket = undefined;
            if (prefs) w.localStorage.setItem('filmcolab.shoot', JSON.stringify(prefs));
        },
    });
    const requests = [];
    const flashes = [];
    const hierarchy = JSON.parse(JSON.stringify(HIERARCHY));
    window.apiRequest = async (endpoint, options = {}) => {
        const method = options.method || 'GET';
        requests.push([method, endpoint, options.body ? JSON.parse(options.body) : null]);
        if (endpoint === '/api/storyboards/7') return { id: 7, title: 'Pico arm', role };
        if (endpoint === '/api/storyboards/7/cards/hierarchy') return hierarchy;
        if (endpoint.startsWith('/api/lists/storyboards/7/shots')) return SHOT_LIST;
        if (method === 'PUT') {
            if (refuse) throw new Error('offline');
            return {};
        }
        throw new Error(`Unexpected ${method} ${endpoint}`);
    };
    window.showFlashMessage = (message) => flashes.push(message);
    await window.loadShoot();
    return { window, doc: window.document, requests, flashes };
}

const shotTitles = (doc) => [...doc.querySelectorAll('.shoot-shot-title')].map(p => p.textContent.trim()).join('|');
const headings = (doc) => [...doc.querySelectorAll('.shoot-group-title')].map(h => h.textContent.trim()).join('|');

describe('shoot list helpers', () => {
    test('sceneLocation takes the place from a scene heading', async () => {
        const { window } = await loadShoot();
        assert.equal(window.sceneLocation('INT. WORKSHOP - DAY'), 'WORKSHOP');
        assert.equal(window.sceneLocation('EXT. GARDEN'), 'GARDEN');
        assert.equal(window.sceneLocation('INT./EXT. CAR - NIGHT'), 'CAR');
        assert.equal(window.sceneLocation('Opening'), 'Opening');
        assert.equal(window.sceneLocation(''), 'No location');
    });

    test('a shot says its kind once, and its B-roll and on-screen cues (issue 325)', async () => {
        const { window } = await loadShoot();
        assert.equal(window.shotSetupText('TALKING HEAD'), 'Talking head');
        assert.equal(window.shotSetupText('MCU'), 'Medium close-up · MCU');
        assert.equal(window.shotSetupText('PAN LEFT'), 'PAN LEFT');
        const html = window.shotCuesHTML('Hi\n// B-roll: servos\n// On screen: Parts list');
        assert.match(html, /bi-camera-reels.*B-roll: servos/);
        assert.match(html, /bi-fonts.*On screen: Parts list/);
    });
});

describe('shoot list page', () => {
    test('lists every shot by scene with numbers, progress and details', async () => {
        const { doc } = await loadShoot();
        assert.equal(doc.getElementById('shoot-project').textContent, 'Pico arm');
        assert.equal(doc.getElementById('shoot-progress').textContent, '2 of 4 shots filmed');
        assert.equal(shotTitles(doc), '1.1 Intro|1.2 Bench|2.1 Robot <arm>|3.1 Outro');
        assert.match(headings(doc), /^INT\. WORKSHOP - DAY 1 of 2 shots filmed/);
        const intro = doc.querySelector('[data-card-id="11"]');
        assert.ok(intro.classList.contains('is-filmed'));
        assert.match(intro.textContent, /MCU/);
        assert.match(intro.textContent, /Kev/);
        assert.match(intro.textContent, /Pico \(2\)/);
        assert.ok(intro.querySelector('.shoot-line.is-character'));
        assert.equal(intro.querySelector('.shoot-note').value, 'Take 3');
        assert.match(doc.querySelector('[data-card-id="21"]').textContent, /Edited/);
        const bench = doc.querySelector('[data-card-id="12"]');
        assert.match(bench.textContent, /Clamp it first/);
        assert.equal([...bench.querySelectorAll('.shoot-line')].map(p => p.textContent).join('|'), 'Bench time');
        assert.equal(doc.getElementById('shoot-readonly').hidden, true);
    });

    test('grouping by location joins scenes in the same place', async () => {
        const { window, doc } = await loadShoot();
        window.setShootGrouping('location');
        assert.equal(headings(doc).split('|').length, 2);
        assert.match(headings(doc), /^WORKSHOP 1 of 3 shots filmed\|GARDEN/);
        assert.equal(shotTitles(doc), '1.1 Intro|1.2 Bench|3.1 Outro|2.1 Robot <arm>');
        assert.equal(doc.getElementById('group-location').getAttribute('aria-pressed'), 'true');
        assert.equal(JSON.parse(window.localStorage.getItem('filmcolab.shoot')).grouping, 'location');
    });

    test('hide filmed leaves only planned shots and says when all are done', async () => {
        const { window, doc } = await loadShoot();
        window.setHideFilmed(true);
        assert.equal(shotTitles(doc), '1.2 Bench|3.1 Outro');
        await window.toggleFilmed(12);
        await window.toggleFilmed(31);
        assert.equal(shotTitles(doc), '');
        assert.equal(doc.getElementById('shoot-empty').hidden, false);
        assert.equal(doc.getElementById('shoot-empty').textContent, 'Every shot is filmed.');
    });

    test('saved preferences are used on load', async () => {
        const { window } = await loadShoot({ prefs: { grouping: 'location', hideFilmed: true } });
        window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
        await settle();
        assert.equal(window.eval('shoot.grouping'), 'location');
        assert.equal(window.document.getElementById('hide-filmed').checked, true);
    });

    test('one tap marks a shot filmed, another puts it back', async () => {
        const { window, doc, requests } = await loadShoot();
        await window.toggleFilmed(12);
        assert.deepEqual(JSON.stringify(requests.at(-1)), JSON.stringify(['PUT', '/api/storyboards/7/cards/12', { shot_status: 'filmed' }]));
        assert.ok(doc.querySelector('[data-card-id="12"]').classList.contains('is-filmed'));
        assert.equal(doc.getElementById('shoot-progress').textContent, '3 of 4 shots filmed');
        await window.toggleFilmed(11);
        assert.equal(requests.at(-1)[2].shot_status, 'planned');
    });

    test('a note is saved trimmed, and an empty note clears it', async () => {
        const { window, requests } = await loadShoot();
        await window.saveShootNote(12, '  take 2  ');
        assert.equal(requests.at(-1)[2].shoot_note, 'take 2');
        await window.saveShootNote(11, '   ');
        assert.equal(requests.at(-1)[2].shoot_note, null);
    });

    test('a failed save puts the shot back and says what to do', async () => {
        const { window, doc, flashes } = await loadShoot({ refuse: true });
        await window.toggleFilmed(12);
        assert.ok(!doc.querySelector('[data-card-id="12"]').classList.contains('is-filmed'));
        assert.equal(flashes[0], `Couldn't save "Bench". Check your connection and try again.`);
    });

    test('viewers see the list but cannot mark shots', async () => {
        const { window, doc, requests } = await loadShoot({ role: 'viewer' });
        assert.equal(doc.getElementById('shoot-readonly').hidden, false);
        assert.ok(doc.querySelector('.shoot-mark').disabled);
        assert.ok(doc.querySelector('.shoot-note').readOnly);
        await window.toggleFilmed(12);
        assert.equal(requests.filter(r => r[0] === 'PUT').length, 0);
    });

    test('an empty project says where shots come from', async () => {
        const { window, doc } = await loadShoot();
        window.eval('shoot.scenes = []');
        window.renderShoot();
        assert.match(doc.getElementById('shoot-empty').textContent, /no shots yet/);
        assert.equal(doc.getElementById('shoot-progress').textContent, '');
    });

    test('a load failure says what to do next', async () => {
        const { window, flashes } = await loadShoot();
        window.apiRequest = async () => { throw new Error('offline'); };
        await window.loadShoot();
        assert.equal(flashes.at(-1), "Couldn't load the project. Check your connection and try again.");
    });
});
