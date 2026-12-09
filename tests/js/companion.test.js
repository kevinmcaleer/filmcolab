const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, settle } = require('./helpers');

const SCENES = [
    { id: 1, title: 'INT. WORKSHOP - DAY', markdown_content: '', shots: [
        { id: 11, title: 'Intro', duration: 5, camera_direction: 'WIDE SHOT', markdown_content: '@KEV\nToday we build a robot arm.' },
        { id: 12, title: 'Servo', duration: 4, camera_direction: 'CLOSE UP', markdown_content: 'The servo turns.' },
    ] },
    { id: 2, title: 'INT. DESK - DAY', markdown_content: '', shots: [
        { id: 21, title: 'Wiring', duration: null, camera_direction: null, markdown_content: '>> CUT TO:' },
    ] },
];
const COMMENTS = [
    { id: 1, username: 'kev', content: 'Trim this.', quote: 'The servo turns.', resolved: false, created_at: new Date().toISOString(), replies: [] },
    { id: 2, username: 'sam', content: 'Nice intro.', quote: 'Today we build', resolved: false, created_at: new Date().toISOString(), replies: [{ id: 3 }] },
    { id: 4, username: 'kev', content: 'Done already.', quote: 'The servo turns.', resolved: true, created_at: new Date().toISOString(), replies: [] },
];

async function loadCompanion({ webkit = null, scenes = SCENES, token = 'test-token', role = 'viewer', projectNotes = 'Use the lower-third.', refuse = false } = {}) {
    const window = await loadPage({
        template: 'companion.html',
        context: { storyboard_id: 9 },
        url: 'http://localhost/storyboards/9/companion',
        scripts: ['app.js', 'companion.js'],
        setup: (w) => {
            if (token) w.localStorage.setItem('auth_token', token);
            if (webkit) w.webkit = webkit;
        },
    });
    const requests = [];
    window.apiRequest = async (endpoint, options = {}) => {
        requests.push(endpoint);
        if (options.method === 'PUT') {
            if (refuse) throw new Error('Viewers cannot modify this storyboard');
            window.lastPut = [endpoint, JSON.parse(options.body)];
            return {};
        }
        if (endpoint === '/api/storyboards/9') return { id: 9, title: 'Robot arm', notes: projectNotes, role };
        if (endpoint.includes('/api/lists/storyboards/9/shots')) {
            return { shots: [{ card_id: 11, cast: ['Kev'], props: [{ name: 'Pico', quantity: 2 }], locations: ['Workshop'] }] };
        }
        if (endpoint.endsWith('/cards/hierarchy')) return { scenes };
        if (endpoint.endsWith('/comments')) return { comments: COMMENTS };
        throw new Error(`Unexpected ${endpoint}`);
    };
    await window.loadCompanion();
    return { window, doc: window.document, requests };
}

const text = (doc, id) => doc.getElementById(id).textContent.trim();

describe('companion timing', () => {
    test('shots run end to end; a shot with no length counts as 3s', async () => {
        const { window } = await loadCompanion();
        const shots = window.buildShotTimeline(SCENES);
        assert.equal(JSON.stringify(shots.map(s => [s.start, s.end])), '[[0,5],[5,9],[9,12]]');
        assert.equal(window.shotIndexAt(shots, 0), 0);
        assert.equal(window.shotIndexAt(shots, 5), 1);
        assert.equal(window.shotIndexAt(shots, 99), 2);
        assert.equal(window.shotIndexAt([], 3), -1);
    });

    test('timecodes parse as seconds, Final Cut frames are dropped', async () => {
        const { window } = await loadCompanion();
        assert.equal(window.parseTimecode('14'), 14);
        assert.equal(window.parseTimecode(' 1:05 '), 65);
        assert.equal(window.parseTimecode('1:02:05'), 3725);
        assert.equal(window.parseTimecode('00:01:02:12'), 62);
        assert.equal(window.parseTimecode('00;01;02;12'), 62);
        assert.equal(window.parseTimecode('1:75'), null);
        assert.equal(window.parseTimecode('soon'), null);
    });
});

describe('companion page', () => {
    test('starts on the first shot with the project, shot and total time', async () => {
        const { doc } = await loadCompanion();
        assert.equal(text(doc, 'companion-project-link'), 'Robot arm');
        assert.equal(text(doc, 'shot-number'), '1.1');
        assert.equal(text(doc, 'shot-title'), 'Intro');
        assert.match(text(doc, 'shot-meta'), /WIDE SHOT · 0:00–0:05/);
        assert.equal(text(doc, 'companion-total'), 'of 0:12');
    });

    test('setPlayhead from the host moves the current shot without a seek back', async () => {
        const { window, doc } = await loadCompanion();
        const seeks = [];
        window.FilmColabCompanion.onSeek(seconds => seeks.push(seconds));
        window.FilmColabCompanion.setPlayhead(6.5);
        assert.equal(text(doc, 'shot-title'), 'Servo');
        assert.deepEqual(seeks, []);
        assert.equal(doc.getElementById('companion-timecode').value, '0:06');
    });

    test('arrow keys and the buttons step shots and tell the host', async () => {
        const posted = [];
        const webkit = { messageHandlers: { filmcolab: { postMessage: (m) => posted.push(m) } } };
        const { window, doc } = await loadCompanion({ webkit });
        const seeks = [];
        window.FilmColabCompanion.onSeek(seconds => seeks.push(seconds));
        doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        assert.equal(text(doc, 'shot-title'), 'Wiring');
        window.stepShot(1);
        assert.equal(text(doc, 'shot-title'), 'Wiring', 'stays on the last shot');
        doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
        assert.equal(seeks.join(), '5,9,9,5');
        assert.equal(JSON.stringify(posted.at(-1)), '{"type":"seek","seconds":5}');
    });

    test('typing a timecode goes there; a bad one says how to type it', async () => {
        const { window, doc } = await loadCompanion();
        const input = doc.getElementById('companion-timecode');
        const form = doc.getElementById('companion-time-form');
        input.value = '0:10';
        form.dispatchEvent(new window.Event('submit', { cancelable: true }));
        assert.equal(text(doc, 'shot-title'), 'Wiring');
        input.value = 'later';
        form.dispatchEvent(new window.Event('submit', { cancelable: true }));
        assert.match(text(doc, 'companion-time-error'), /1:05/);
    });

    test('the Script tab shows the scene around the current shot', async () => {
        const { window, doc } = await loadCompanion();
        window.FilmColabCompanion.setPlayhead(5);
        const panel = doc.getElementById('tab-script');
        assert.equal(panel.querySelector('.companion-scene-heading').textContent, 'INT. WORKSHOP - DAY');
        const shots = [...panel.querySelectorAll('.companion-script-shot')];
        assert.equal(shots.length, 2);
        assert.ok(shots[1].classList.contains('current'));
        assert.ok(panel.querySelector('.script-line-character'));
        shots[0].querySelector('button').click();
        assert.equal(text(doc, 'shot-title'), 'Intro');
    });

    test('Notes shows the shot facts and the project notes', async () => {
        const { doc } = await loadCompanion();
        const notes = doc.getElementById('tab-notes').textContent;
        assert.match(notes, /Camera\s*WIDE SHOT/);
        assert.match(notes, /Length\s*5s/);
        assert.match(notes, /Use the lower-third\./);
    });

    test('Notes shows the notes, shoot note, scene note cards, cast, props and locations of the shot', async () => {
        const scenes = JSON.parse(JSON.stringify(SCENES));
        scenes[0].shots[0].markdown_content = '// Note: Use the 24mm lens\n@KEV\nHello';
        scenes[0].shots[0].shoot_note = 'Take 3 <best>';
        scenes[0].shots.push({ id: 13, card_type: 'note', title: 'Lighting', markdown_content: 'Key light left' });
        const { window, doc } = await loadCompanion({ scenes });
        const notes = doc.getElementById('tab-notes');
        const items = [...notes.querySelectorAll('.companion-note-list li')].map(li => li.textContent.trim());
        assert.equal(items.join('|'), 'Use the 24mm lens|From the shoot: Take 3 <best>|Lighting Key light left');
        assert.match(notes.textContent, /Cast\s*Kev/);
        assert.match(notes.textContent, /Props\s*Pico \(2\)/);
        assert.match(notes.textContent, /Locations\s*Workshop/);
        // A note card takes no time on the timeline
        assert.equal(window.eval('companion.shots.length'), 3);
        // Viewers can't add notes
        assert.equal(doc.querySelector('.companion-note-form'), null);
        window.FilmColabCompanion.setPlayhead(6);
        assert.match(doc.getElementById('tab-notes').textContent, /No notes on this shot yet\./);
    });

    test('an editor adds a note as a // Note: line on the shot, and a typed note survives a shot change', async () => {
        const { window, doc } = await loadCompanion({ role: 'editor' });
        const input = doc.getElementById('companion-note-input');
        input.value = 'Draft';
        window.FilmColabCompanion.setPlayhead(6);
        assert.equal(doc.getElementById('companion-note-input').value, 'Draft');
        window.FilmColabCompanion.setPlayhead(0);
        doc.getElementById('companion-note-input').value = '  Reshoot   the  ending ';
        await window.addShotNote();
        assert.equal(JSON.stringify(window.lastPut), JSON.stringify(['/api/storyboards/9/cards/11',
            { markdown_content: '@KEV\nToday we build a robot arm.\n// Note: Reshoot the ending' }]));
        assert.equal(doc.getElementById('companion-note-input').value, '');
    });

    test('a refused note says why', async () => {
        const { window, doc } = await loadCompanion({ role: 'editor', refuse: true });
        doc.getElementById('companion-note-input').value = 'Lens';
        await window.addShotNote();
        assert.equal(text(doc, 'companion-message'), "Couldn't add the note. Viewers cannot modify this storyboard");
    });

    test('project notes can be searched', async () => {
        const { window, doc } = await loadCompanion({ projectNotes: 'Lens: 24mm\nLight from the left\n\nMusic: lofi' });
        window.filterProjectNotes('light');
        const shown = [...doc.querySelectorAll('.companion-project-note')].filter(li => !li.hidden).map(li => li.textContent);
        assert.equal(shown.join('|'), 'Light from the left');
        window.filterProjectNotes('drone');
        assert.equal(doc.getElementById('companion-notes-none').hidden, false);
        window.FilmColabCompanion.setPlayhead(6);
        assert.equal(doc.getElementById('companion-notes-none').hidden, false);
        window.filterProjectNotes('');
        assert.equal(doc.querySelectorAll('.companion-project-note:not([hidden])').length, 3);
    });

    test('Timeline lists every shot by scene and marks the current one', async () => {
        const { window, doc } = await loadCompanion();
        window.FilmColabCompanion.setPlayhead(10);
        const rows = [...doc.querySelectorAll('.companion-timeline-shot')];
        assert.equal(rows.length, 3);
        assert.equal(rows[2].getAttribute('aria-current'), 'true');
        assert.match(rows[2].textContent, /0:09\s*2\.1 Wiring\s*3s/);
        rows[0].click();
        assert.equal(text(doc, 'shot-title'), 'Intro');
    });

    test('Timeline draws a block per shot sized by length, with the playhead over them', async () => {
        const { window, doc } = await loadCompanion();
        const blocks = [...doc.querySelectorAll('.companion-block')];
        assert.equal(blocks.map(b => b.style.flexGrow).join(','), '5,4,3');
        assert.ok(blocks[0].classList.contains('current'));
        assert.ok(blocks[2].classList.contains('scene-colour-2'));
        window.FilmColabCompanion.setPlayhead(6);
        assert.equal(doc.getElementById('companion-strip-playhead').style.left, '50%');
        assert.ok(doc.querySelectorAll('.companion-block')[1].classList.contains('current'));
        window.FilmColabCompanion.setPlayhead(7.2);
        assert.equal(doc.getElementById('companion-strip-playhead').style.left, '60%');
        const seeks = [];
        window.FilmColabCompanion.onSeek(seconds => seeks.push(seconds));
        doc.querySelectorAll('.companion-block')[2].click();
        assert.equal(JSON.stringify(seeks), '[9]');
        assert.match(doc.getElementById('tab-timeline').textContent, /0:09 planned/);
        assert.match(doc.getElementById('tab-timeline').textContent, /Lengths are planned from the script/);
    });

    test('viewers see each shot status; editors change it from the timeline', async () => {
        const viewer = await loadCompanion();
        assert.equal(viewer.doc.querySelector('.companion-status-select'), null);
        assert.equal(viewer.doc.querySelector('.companion-status').textContent, 'Planned');
        const { window, doc } = await loadCompanion({ role: 'owner' });
        await window.setCompanionShotStatus(1, 'filmed');
        assert.equal(JSON.stringify(window.lastPut), JSON.stringify(['/api/storyboards/9/cards/12', { shot_status: 'filmed' }]));
        assert.ok(doc.querySelectorAll('.companion-block')[1].classList.contains('is-filmed'));
        assert.equal(doc.querySelectorAll('.companion-status-select')[1].value, 'filmed');
    });

    test('a refused status change goes back and says why', async () => {
        const { window, doc } = await loadCompanion({ role: 'editor', refuse: true });
        await window.setCompanionShotStatus(0, 'edited');
        assert.ok(doc.querySelectorAll('.companion-block')[0].classList.contains('is-planned'));
        assert.equal(text(doc, 'companion-message'), `Couldn't change "Intro". Viewers cannot modify this storyboard`);
    });

    test('an empty project draws no timeline', async () => {
        const { doc } = await loadCompanion({ scenes: [] });
        assert.equal(doc.getElementById('tab-timeline').innerHTML, '');
    });

    test('Comments puts the ones on this shot first and leaves out resolved ones', async () => {
        const { window, doc } = await loadCompanion();
        window.FilmColabCompanion.setPlayhead(6);
        const panel = doc.getElementById('tab-comments');
        const groups = [...panel.querySelectorAll('ul')].map(ul => [...ul.querySelectorAll('.companion-comment-text')].map(p => p.textContent));
        assert.deepEqual(groups, [['Trim this.'], ['Nice intro.']]);
        assert.match(panel.textContent, /1 reply/);
        assert.doesNotMatch(panel.textContent, /Done already/);
    });

    test('tabs switch and the choice is remembered', async () => {
        const { window, doc } = await loadCompanion();
        window.showCompanionTab('timeline');
        assert.equal(doc.getElementById('tab-timeline').hidden, false);
        assert.equal(doc.getElementById('tab-script').hidden, true);
        assert.equal(doc.querySelector('[data-tab="timeline"]').getAttribute('aria-selected'), 'true');
        assert.equal(window.localStorage.getItem('filmcolab.companion.tab'), 'timeline');
    });

    test('setSequence names the Final Cut sequence in the header', async () => {
        const { window, doc } = await loadCompanion();
        window.FilmColabCompanion.setSequence('Robot arm v3');
        assert.equal(doc.getElementById('companion-sequence').hidden, false);
        assert.equal(text(doc, 'companion-sequence'), 'Robot arm v3');
    });

    test('useToken signs API calls with the host token', async () => {
        const { window } = await loadCompanion();
        window.WebSocket = undefined;
        window.FilmColabCompanion.useToken('fc_from_final_cut');
        assert.equal(window.getAuthToken(), 'fc_from_final_cut');
    });

    test('a project with no shots says where they come from', async () => {
        const { doc } = await loadCompanion({ scenes: [] });
        assert.equal(doc.getElementById('companion-message').hidden, false);
        assert.match(text(doc, 'companion-message'), /no shots yet/);
        assert.equal(text(doc, 'shot-title'), 'No shots yet');
    });

    test('script text is escaped', async () => {
        const scenes = [{ id: 1, title: '<b>x</b>', shots: [{ id: 2, title: '<img src=x>', markdown_content: '<img src=y>' }] }];
        const { doc } = await loadCompanion({ scenes });
        assert.equal(doc.querySelector('img'), null);
        assert.equal(doc.querySelector('.companion-scene-heading b'), null);
    });
});
