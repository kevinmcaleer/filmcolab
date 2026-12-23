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

async function loadShoot({ role = 'owner', refuse = false, prefs = null, bring = null } = {}) {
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
        if (endpoint.startsWith('/api/lists/storyboards/7/bring') && bring) return { items: bring, labels: { parts: 'Parts', props: 'Props', tools: 'Tools' } };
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
        // Each group says how long its shots run (issue 334)
        assert.match(headings(doc), /^WORKSHOP 1 of 3 shots filmed · 0:10\|GARDEN/);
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

describe('shoot list by setup (issue 334)', () => {
    async function loadSetups(extra = {}) {
        const loaded = await loadShoot(extra);
        return loaded;
    }

    function useScenes(window, scenes) {
        window.eval(`shoot.scenes = ${JSON.stringify(scenes)}; renderShoot();`);
    }

    const MAKER = [
        { id: 1, title: 'Hook', shots: [
            { id: 11, title: 'TALKING HEAD', camera_direction: 'TALKING HEAD', duration: 15, markdown_content: '@KEV\nToday we are building a robot arm that picks up sweets for you', shot_status: 'filmed' },
            { id: 12, title: 'B-ROLL', camera_direction: 'B-ROLL', duration: 8, markdown_content: 'The arm drops a jelly bean.', shot_status: 'planned' },
        ] },
        { id: 2, title: 'Parts', shots: [
            { id: 21, title: 'TOP DOWN', camera_direction: 'TOP DOWN', duration: 20, markdown_content: 'Parts on the mat.', shot_status: 'planned' },
            { id: 22, title: 'Intro to parts', camera_direction: 'TALKING HEAD', duration: 10, markdown_content: '@KEV\nHere is what you need.', shot_status: 'planned' },
            { id: 23, title: 'SCREEN', camera_direction: 'SCREEN', duration: 12, markdown_content: 'Thonny open.', shot_status: 'planned' },
            { id: 24, title: 'WIDE', camera_direction: 'WIDE', duration: 5, markdown_content: '@KEV (V.O.)\nAnd that is it.', shot_status: 'planned' },
        ] },
    ];

    test('groups shots by setup, in filming order, each with its count and time', async () => {
        const { window, doc } = await loadSetups();
        useScenes(window, MAKER);
        window.setShootGrouping('setup');
        assert.equal(headings(doc), [
            'Talking head 1 of 2 shots filmed · 0:25',
            'Top-down 0 of 1 shot filmed · 0:20',
            'Screen recording 0 of 1 shot filmed · 0:12',
            'B-roll 0 of 1 shot filmed · 0:08',
            'Other shots 0 of 1 shot filmed · 0:05',
        ].join('|'));
        assert.equal(doc.getElementById('group-setup').getAttribute('aria-pressed'), 'true');
        assert.equal(JSON.parse(window.localStorage.getItem('filmcolab.shoot')).grouping, 'setup');
    });

    test('the setup grouping is remembered', async () => {
        const { window, doc } = await loadSetups({ prefs: { grouping: 'setup' } });
        window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
        await settle();
        assert.equal(doc.getElementById('group-setup').getAttribute('aria-pressed'), 'true');
    });

    test('an untitled shot shows its first words, not its shot type twice', async () => {
        const { window, doc } = await loadSetups();
        useScenes(window, MAKER);
        const titles = shotTitles(doc).split('|');
        assert.equal(titles[0], '1.1 Today we are building a robot arm that…');
        assert.equal(titles[1], '1.2 The arm drops a jelly bean.');
        assert.equal(titles[3], '2.2 Intro to parts');
    });

    test('screen recordings and voice-over are ticked as recorded', async () => {
        const { window, doc } = await loadSetups();
        useScenes(window, MAKER);
        const label = (id) => doc.querySelector(`[data-card-id="${id}"] .shoot-mark`).getAttribute('aria-label');
        assert.match(label(23), /^Mark recorded/);
        assert.match(label(24), /^Mark recorded/);
        assert.match(label(21), /^Mark filmed/);
    });

    test('Read on teleprompter sends the teleprompter to that shot and opens it', async () => {
        const { window, doc } = await loadSetups();
        useScenes(window, MAKER);
        const sent = [];
        const opened = [];
        window.WebSocket = { OPEN: 1 };
        window.eval('shootSocket = { readyState: 1, send: (m) => window.sentMessages.push(JSON.parse(m)) }');
        window.sentMessages = sent;
        window.open = (url, name) => opened.push([url, name]);
        doc.querySelector('[data-card-id="21"] .shoot-read').click();
        assert.equal(JSON.stringify(sent), JSON.stringify([{ type: 'teleprompter_seek', card_id: 21, line: 0 }]));
        assert.equal(JSON.stringify(opened), JSON.stringify([['/storyboards/7/teleprompter', 'filmcolab-teleprompter-7']]));
    });
});

describe('what to bring on the shoot list (issue 363)', () => {
    const BRING = {
        parts: [{ name: 'Raspberry Pi Pico', quantity: 1, shots: ['1.1', '1.2'] }, { name: 'Display', quantity: 1, shots: ['2.1'] }],
        tools: [],
        props: [{ name: 'Screwdriver', quantity: 2, shots: ['3.1'] }, { name: 'Tripod', quantity: 1, shots: [] }],
    };
    const bringText = (doc) => doc.getElementById('shoot-bring').textContent.replace(/\s+/g, ' ').trim();

    test('lists the parts and props of the shots still to film', async () => {
        const { doc } = await loadShoot({ bring: BRING });
        assert.equal(doc.getElementById('shoot-bring').hidden, false);
        assert.equal(bringText(doc), 'What to bring 3 things Parts Raspberry Pi Pico Props Screwdriver (2), Tripod');
        assert.equal(doc.querySelector('.shoot-bring').open, false);
    });

    test('a thing drops off once every shot that needs it is filmed, and stays open while you tick', async () => {
        const { window, doc } = await loadShoot({ bring: BRING });
        doc.querySelector('.shoot-bring').open = true;
        await window.toggleFilmed(31);
        assert.equal(bringText(doc), 'What to bring 2 things Parts Raspberry Pi Pico Props Tripod');
        assert.equal(doc.querySelector('.shoot-bring').open, true);
    });

    test('is not shown when the script lists nothing', async () => {
        const { doc } = await loadShoot();
        assert.equal(doc.getElementById('shoot-bring').hidden, true);
        assert.equal(doc.getElementById('shoot-bring').innerHTML, '');
    });
});
