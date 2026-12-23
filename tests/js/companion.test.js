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
const CUE_SCENES = [
    { id: 1, title: 'INT. BENCH - DAY', markdown_content: '', shots: [
        { id: 11, title: 'Pins', duration: 4, camera_direction: 'CLOSE UP', markdown_content: 'Three pins.\n// On screen: VCC · GND · DATA' },
    ] },
];
const COMMENTS = [
    { id: 1, username: 'kev', content: 'Trim this.', quote: 'The servo turns.', resolved: false, created_at: new Date().toISOString(), replies: [] },
    { id: 2, username: 'sam', content: 'Nice intro.', quote: 'Today we build', resolved: false, created_at: new Date().toISOString(), replies: [{ id: 3, username: 'kev', content: 'Agreed.', created_at: new Date().toISOString() }] },
    { id: 4, username: 'kev', content: 'Done already.', quote: 'The servo turns.', resolved: true, created_at: new Date().toISOString(), replies: [] },
];
const TIMED = [
    { id: 7, username: 'sam', content: 'Colour is off.', quote: null, card_id: 21, offset_seconds: 1, sequence_seconds: 10, resolved: false, created_at: new Date().toISOString(), replies: [] },
    { id: 6, username: 'kev', content: 'Cut on the turn.', quote: null, card_id: 12, offset_seconds: 2.5, sequence_seconds: 7.5, resolved: false, created_at: new Date().toISOString(), replies: [] },
];

async function loadCompanion({ webkit = null, scenes = SCENES, token = 'test-token', role = 'viewer', projectNotes = 'Use the lower-third.', refuse = false, comments = COMMENTS } = {}) {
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
    window.sequenceStarts = {};
    window.apiRequest = async (endpoint, options = {}) => {
        requests.push(endpoint);
        if (endpoint.includes('/sequence-starts')) {
            const asList = () => ({ starts: Object.entries(window.sequenceStarts).map(([id, s]) => ({ card_id: Number(id), start_seconds: s })) });
            const id = Number((endpoint.match(/sequence-starts\/(\d+)/) || [])[1]);
            if (options.method === 'PUT') {
                if (refuse) throw new Error('Viewers cannot modify this storyboard');
                window.lastPin = [endpoint, JSON.parse(options.body)];
                window.sequenceStarts[id] = JSON.parse(options.body).start_seconds;
                return asList();
            }
            if (options.method === 'DELETE') {
                delete window.sequenceStarts[id];
                return null;
            }
            return asList();
        }
        if (options.method === 'PUT') {
            if (refuse) throw new Error('Viewers cannot modify this storyboard');
            window.lastPut = [endpoint, JSON.parse(options.body)];
            return {};
        }
        if (options.method === 'POST') {
            if (refuse) throw new Error('Viewers cannot comment at the playhead');
            window.posts = [...(window.posts || []), [endpoint, options.body ? JSON.parse(options.body) : null]];
            return {};
        }
        if (endpoint === '/api/storyboards/9') return { id: 9, title: 'Robot arm', notes: projectNotes, role };
        if (endpoint.includes('/api/lists/storyboards/9/shots')) {
            return { shots: [{ card_id: 11, cast: ['Kev'], props: [{ name: 'Pico', quantity: 2 }], locations: ['Workshop'] }] };
        }
        if (endpoint.endsWith('/cards/hierarchy')) return { scenes };
        if (endpoint.endsWith('/comments')) return { comments };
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
        assert.match(notes, /Length\s*0:05/);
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

    test('project notes come from the script once it has them (issue #27)', async () => {
        const { window, doc } = await loadCompanion({ projectNotes: 'Old note' });
        assert.deepEqual([...doc.querySelectorAll('.companion-project-note')].map(li => li.textContent), ['Old note']);
        window.eval('companion.project.script_notes = "Talk about servos\\n\\nSponsor read"');
        window.renderCompanion();
        assert.deepEqual([...doc.querySelectorAll('.companion-project-note')].map(li => li.textContent), ['Talk about servos', 'Sponsor read']);
    });

    test('Timeline lists every shot by scene and marks the current one', async () => {
        const { window, doc } = await loadCompanion();
        window.FilmColabCompanion.setPlayhead(10);
        const rows = [...doc.querySelectorAll('.companion-timeline-shot')];
        assert.equal(rows.length, 3);
        assert.equal(rows[2].getAttribute('aria-current'), 'true');
        assert.match(rows[2].textContent, /0:09\s*2\.1 Wiring\s*0:03/);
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

    test('the shot at the playhead has status buttons and a note box for editors (#385)', async () => {
        const viewer = await loadCompanion();
        assert.equal(viewer.doc.querySelector('.companion-status-buttons'), null);
        assert.equal(viewer.doc.getElementById('companion-script-note'), null);
        const { window, doc } = await loadCompanion({ role: 'editor' });
        window.FilmColabCompanion.setPlayhead(6.5);
        const buttons = [...doc.querySelectorAll('#tab-script .companion-status-button')];
        assert.deepEqual(buttons.map(b => b.textContent), ['Filmed', 'Needs pickup', 'Edited', 'Cut']);
        await window.toggleCompanionShotStatus(1, 'pickup');
        assert.equal(JSON.stringify(window.lastPut), JSON.stringify(['/api/storyboards/9/cards/12', { shot_status: 'pickup' }]));
        const lit = doc.querySelector('#tab-script .companion-status-button.on');
        assert.equal(lit.textContent, 'Needs pickup');
        assert.equal(lit.getAttribute('aria-pressed'), 'true');
        assert.equal(doc.querySelectorAll('.companion-status-select')[1].value, 'pickup');
        await window.toggleCompanionShotStatus(1, 'pickup');
        assert.equal(JSON.stringify(window.lastPut), JSON.stringify(['/api/storyboards/9/cards/12', { shot_status: 'planned' }]));
        assert.equal(doc.querySelector('#tab-script .companion-status-button.on'), null);
        assert.match(doc.getElementById('companion-script-note').placeholder, /^Note at 0:06/);
        doc.getElementById('companion-script-note').value = 'needs B-roll';
        window.FilmColabCompanion.setPlayhead(7.2);
        assert.equal(doc.getElementById('companion-script-note').value, 'needs B-roll', 'typing survives the playhead');
        await window.addPlayheadComment(null, 'companion-script-note');
        const [endpoint, body] = window.posts.at(-1);
        assert.equal(endpoint, '/api/storyboards/9/comments');
        assert.equal(body.content, 'needs B-roll');
        assert.equal(body.card_id, 12);
        assert.equal(body.sequence_seconds, 7.2);
    });

    test('the next shot shows under the one at the playhead, with its cues and countdown (#387)', async () => {
        const scenes = [{ id: 1, title: 'INT. BENCH - DAY', markdown_content: '', shots: [
            { id: 11, title: 'Pins', duration: 4, camera_direction: 'CLOSE UP', markdown_content: 'Three pins.' },
            { id: 12, title: 'Wires', duration: 5, camera_direction: 'TOP SHOT',
              markdown_content: 'Now the wires.\n// B-roll: jumper wires going in\n// On screen: 3.3V not 5V' },
        ] }];
        const { window, doc } = await loadCompanion({ scenes });
        window.FilmColabCompanion.setPlayhead(1);
        const next = doc.querySelector('#tab-script .companion-next');
        assert.match(next.textContent, /Next\s+1\.2 Wires/);
        assert.match(next.textContent, /TOP SHOT/);
        assert.match(next.textContent, /jumper wires going in/);
        assert.match(next.textContent, /3\.3V not 5V/);
        assert.equal(doc.getElementById('companion-next-in').textContent, 'in 0:03');
        window.FilmColabCompanion.setPlayhead(2.5);
        assert.equal(doc.getElementById('companion-next-in').textContent, 'in 0:02');
        window.FilmColabCompanion.setPlayhead(5);
        assert.equal(doc.querySelector('#tab-script .companion-next'), null, 'the last shot has no next');
    });

    test('pinned starts follow a real cut; unpinned shots follow at their planned length (#390)', async () => {
        const { window } = await loadCompanion();
        const shots = window.buildShotTimeline(SCENES, { 12: 10 });
        assert.equal(JSON.stringify(shots.map(s => [s.id, s.start, s.end, s.pinned])), '[[11,0,10,false],[12,10,14,true],[21,14,17,false]]');
        const backwards = window.buildShotTimeline(SCENES, { 11: 6, 12: 2 });
        assert.equal(JSON.stringify(backwards.map(s => s.start)), '[6,6,10]', 'a pin before the shot before it is clamped');
    });

    test('in a real cut an editor lines shots up with Starts here (#390)', async () => {
        const { window, doc, requests } = await loadCompanion({ role: 'editor' });
        const starts = () => JSON.stringify(window.eval('companion.shots').map(s => s.start));
        await window.FilmColabCompanion.setSequence('Robot arm');
        assert.equal(doc.querySelector('.companion-starts-here'), null, 'not in the export');
        await window.FilmColabCompanion.setSequence('Robot arm cut 1', { realCut: true });
        assert.ok(requests.some(r => r.endsWith('/sequence-starts?sequence=Robot%20arm%20cut%201')));
        window.FilmColabCompanion.setPlayhead(8);
        // The playhead is in shot 1.2 by plan (5s + 4s); the next shot is 2.1
        await window.pinShotStart(2);
        assert.equal(JSON.stringify(window.lastPin),
            JSON.stringify(['/api/storyboards/9/sequence-starts/21', { sequence_name: 'Robot arm cut 1', start_seconds: 8 }]));
        assert.equal(starts(), '[0,5,8]');
        assert.equal(window.eval('companion.current'), 2, 'the pinned shot is now under the playhead');
        assert.match(doc.querySelector('#tab-script .companion-script-shot.current .companion-pin').textContent, /Lined up at 0:08/);
        window.showCompanionTab('timeline');
        assert.match(doc.getElementById('tab-timeline').textContent, /Following Robot arm cut 1: 1 of 3 shots lined up/);
        await window.unpinShotStart(2);
        assert.equal(starts(), '[0,5,9]');
        // Back to the export: pins are not used there
        window.sequenceStarts = { 21: 8 };
        await window.FilmColabCompanion.setSequence('Robot arm');
        assert.equal(starts(), '[0,5,9]');
    });

    test('viewers see no Starts here in a real cut', async () => {
        const { window, doc } = await loadCompanion();
        await window.FilmColabCompanion.setSequence('Cut', { realCut: true });
        assert.equal(doc.querySelector('.companion-starts-here'), null);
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
        const firsts = [...panel.querySelectorAll('.companion-comment')].map(li => li.querySelector('.companion-comment-text').textContent);
        assert.deepEqual(firsts, ['Trim this.', 'Nice intro.']);
        assert.match(panel.textContent, /On this shot's script/);
        assert.match(panel.querySelector('.companion-replies').textContent, /Agreed\./);
        assert.doesNotMatch(panel.textContent, /Done already/);
        assert.equal(doc.getElementById('companion-comment-form'), null, 'viewers get no form');
    });

    test('timed comments are listed by time; the timecode moves the playhead', async () => {
        const { window, doc } = await loadCompanion({ comments: [...TIMED, ...COMMENTS] });
        const seeks = [];
        window.FilmColabCompanion.onSeek(seconds => seeks.push(seconds));
        const panel = doc.getElementById('tab-comments');
        const rows = [...panel.querySelectorAll('.companion-comment[draggable="true"]')];
        assert.deepEqual(rows.map(row => row.dataset.commentId), ['6', '7']);
        assert.match(rows[0].textContent, /0:07\s+Shot 1\.2 · Servo/);
        rows[0].querySelector('.companion-comment-time .btn').click();
        assert.deepEqual(seeks, [7.5]);
        assert.equal(text(doc, 'shot-title'), 'Servo');
        const current = panel.querySelector('.companion-comment.is-current');
        assert.equal(current.dataset.commentId, '6');
    });

    test('dragging a timed comment carries its time and text', async () => {
        const { window, doc } = await loadCompanion({ comments: TIMED });
        const data = {};
        const event = new window.Event('dragstart', { bubbles: true });
        event.dataTransfer = { setData: (type, value) => { data[type] = value; } };
        doc.querySelector('[data-comment-id="7"]').dispatchEvent(event);
        assert.equal(data['text/plain'], '0:10 sam: Colour is off.');
    });

    test('an editor comments at the playhead with the shot and times', async () => {
        const { window, doc } = await loadCompanion({ role: 'editor' });
        window.FilmColabCompanion.setSequence('Robot arm v3');
        window.FilmColabCompanion.setPlayhead(6.5);
        assert.equal(text(doc, 'companion-comment-label'), 'Comment at 0:06 on shot 1.2');
        window.FilmColabCompanion.setPlayhead(7.2);
        assert.equal(text(doc, 'companion-comment-label'), 'Comment at 0:07 on shot 1.2');
        doc.getElementById('companion-comment-input').value = '  Hold longer  ';
        await window.addPlayheadComment();
        const [endpoint, body] = window.posts.at(-1);
        assert.equal(endpoint, '/api/storyboards/9/comments');
        assert.equal(body.content, 'Hold longer');
        assert.equal(body.card_id, 12);
        assert.equal(body.sequence_seconds, 7.2);
        assert.ok(Math.abs(body.offset_seconds - 2.2) < 1e-9);
        assert.equal(body.sequence_name, 'Robot arm v3');
    });

    test('an empty comment is not sent; a refusal shows a message', async () => {
        const { window, doc } = await loadCompanion({ role: 'editor', refuse: true });
        await window.addPlayheadComment();
        assert.equal(window.posts, undefined);
        doc.getElementById('companion-comment-input').value = 'Too dark';
        await window.addPlayheadComment();
        assert.match(text(doc, 'companion-message'), /Couldn't add the comment\. Viewers cannot/);
    });

    test('reply and resolve post to the thread', async () => {
        const { window, doc } = await loadCompanion({ comments: TIMED });
        const form = doc.querySelector('[data-comment-id="6"] .companion-reply-form');
        form.querySelector('input').value = 'On it';
        await window.replyToCompanionComment({ preventDefault() {}, target: form }, 6);
        assert.deepEqual(window.posts.at(-1), ['/api/storyboards/9/comments', { content: 'On it', parent_id: 6 }]);
        form.querySelector('input').value = '';
        await window.replyToCompanionComment({ preventDefault() {}, target: form }, 6);
        assert.equal(window.posts.length, 1, 'an empty reply is not sent');
        await window.resolveCompanionComment(6);
        assert.deepEqual(window.posts.at(-1), ['/api/storyboards/9/comments/6/resolve', null]);
    });

    test('markers go to the Final Cut host, or download in a browser', async () => {
        const posted = [];
        const webkit = { messageHandlers: { filmcolab: { postMessage: (m) => posted.push(m) } } };
        const { window } = await loadCompanion({ webkit, comments: TIMED });
        const fetched = [];
        window.fetch = async (url, options) => {
            fetched.push([url, options.headers.Authorization]);
            return { ok: true, status: 200, text: async () => '<fcpxml/>' };
        };
        window.showCompanionTab('comments');
        assert.match(window.document.getElementById('tab-comments').textContent, /Drag 2 notes to Final Cut/);
        await window.downloadCommentMarkers();
        assert.deepEqual(fetched, [['/api/storyboards/9/comments/markers.fcpxml', 'Bearer test-token']]);
        assert.equal(JSON.stringify(posted.at(-1)), '{"type":"markers","name":"Robot_arm_comments.fcpxml","count":2,"fcpxml":"<fcpxml/>"}');
    });

    test('inside Final Cut an on-screen cue and selected text are offered as titles (#386)', async () => {
        const browser = await loadCompanion({ scenes: CUE_SCENES });
        assert.equal(browser.doc.querySelector('.companion-title-grip'), null, 'no grip in a browser');
        const posted = [];
        const webkit = { messageHandlers: { filmcolab: { postMessage: (m) => posted.push(m) } } };
        const { window, doc } = await loadCompanion({ webkit, scenes: CUE_SCENES });
        const grip = doc.querySelector('#tab-script .companion-title-grip');
        assert.ok(grip, 'the cue has a grip');
        assert.equal(grip.dataset.title, 'VCC · GND · DATA');
        grip.click();
        assert.equal(JSON.stringify(posted.at(-1)), '{"type":"title","text":"VCC · GND · DATA","seconds":4}');
        window.getSelection = () => '  three   pins ';
        window.offerSelectedTitle();
        assert.equal(JSON.stringify(posted.at(-1)), '{"type":"title","text":"three pins","seconds":3}');
        const before = posted.length;
        window.offerSelectedTitle();
        assert.equal(posted.length, before, 'the same selection is not offered twice');
        window.getSelection = () => '';
        window.offerSelectedTitle();
        assert.equal(posted.length, before);
    });

    test('inside Final Cut the shot at the playhead is reported once per change (#391)', async () => {
        const posted = [];
        const webkit = { messageHandlers: { filmcolab: { postMessage: (m) => posted.push(m) } } };
        const { window } = await loadCompanion({ webkit });
        const shots = () => posted.filter(m => m.type === 'shot').map(m => m.id);
        assert.deepEqual(shots(), [11]);
        window.FilmColabCompanion.setPlayhead(1);
        window.FilmColabCompanion.setPlayhead(6);
        assert.deepEqual(shots(), [11, 12]);
    });

    test('markers download as a file without a host, and a 404 is explained', async () => {
        const { window, doc } = await loadCompanion({ comments: TIMED });
        window.URL.createObjectURL = () => 'blob:markers';
        window.URL.revokeObjectURL = () => {};
        const clicked = [];
        window.HTMLAnchorElement.prototype.click = function () { clicked.push(this.download); };
        window.fetch = async () => ({ ok: true, status: 200, text: async () => '<fcpxml/>' });
        await window.downloadCommentMarkers();
        assert.deepEqual(clicked, ['Robot_arm_comments.fcpxml']);
        window.fetch = async () => ({ ok: false, status: 404 });
        await window.downloadCommentMarkers();
        assert.match(text(doc, 'companion-message'), /no open comments at the playhead/);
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
