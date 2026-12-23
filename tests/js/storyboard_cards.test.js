const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { loadStoryboardPage } = require('./storyboard_page');

describe('flattenScenes', () => {
    let window;
    beforeEach(async () => { ({ window } = await loadStoryboardPage()); });

    test('lists each scene followed by its shots, linked to the scene', () => {
        const flat = window.flattenScenes([
            { id: 1, title: 'INT. LAB', duration: 10, created_at: 'c', updated_at: 'u', shots: [{ id: 2, title: 'WIDE' }, { id: 3, title: 'CLOSE' }] },
            { id: 4, title: 'EXT. ROOF' },
        ]);
        assert.deepEqual(Array.from(flat, c => c.id), [1, 2, 3, 4]);
        assert.equal(flat[0].card_type, 'scene');
        assert.equal(flat[0].updated_at, 'u');
        assert.equal(flat[1].parent_card_id, 1);
        assert.equal(flat[2].title, 'CLOSE');
        assert.equal(flat[3].parent_card_id, undefined);
    });
});

describe('legacy flat-card view', () => {
    test('is gone, leaving one definition of formatDuration', async () => {
        const { window } = await loadStoryboardPage();
        for (const name of ['renderCards', 'createCardElement', 'initializeSortable', 'insertCardAtPosition', 'addCard', 'addCardFromButton', 'syncMarkdownToCards']) {
            assert.equal(typeof window[name], 'undefined', name);
        }
        assert.equal(window.formatDuration(45), '0:45');
        assert.equal(window.formatDuration(65), '1:05');
    });

    test('loading the page builds the flat cards list from the hierarchy', async () => {
        const { window, api } = await loadStoryboardPage();
        api.cards = [
            { id: 1, title: 'INT. LAB', card_type: 'scene', position: 1, parent_card_id: null },
            { id: 2, title: 'WIDE', card_type: 'shot', position: 1, parent_card_id: 1 },
        ];
        await window.loadCards(true);
        assert.deepEqual(Array.from(window.eval('cards'), c => c.id), [1, 2]);
    });
});

describe('shot card footer', () => {
    let window;
    let doc;
    beforeEach(async () => {
        ({ window } = await loadStoryboardPage());
        doc = window.document;
    });

    function card(shot) {
        const el = doc.createElement('div');
        el.innerHTML = window.createShotCardHTML({ id: 9, card_type: 'shot', parent_card_id: 1, ...shot }, 1);
        return el;
    }

    test('shows only the duration when the camera direction names no kind', () => {
        const el = card({ title: 'PAN LEFT', camera_direction: 'PAN LEFT', duration: 65 });
        const meta = el.querySelector('.shot-card-meta');
        assert.equal(meta.textContent.trim(), '1:05');
        // One quiet line: no icon, and the length sits at the far end (issue 375)
        assert.equal(meta.querySelector('.bi-clock'), null);
        assert.ok(meta.querySelector('.shot-duration'));
        assert.equal(meta.querySelector('.bi-camera-video'), null);
    });

    test('shows the shot kind the ! line names (issue 325)', () => {
        const el = card({ title: 'Hook', camera_direction: 'TALKING HEAD', duration: 5 });
        assert.equal(el.querySelector('.shot-kind-badge').textContent, 'Talking head');
        assert.equal(card({ title: 'Look', camera_direction: 'CLOSE ON THE SERVO', duration: 5 })
            .querySelector('.shot-kind-badge').textContent, 'Close-up');
    });

    test('the title appears once per card', () => {
        const el = card({ title: 'Opening', camera_direction: 'WIDE SHOT', duration: 4 });
        assert.equal(el.textContent.split('Opening').length - 1, 1);
    });

    test('a shot named only by its ! line is shown in sentence case (issue 375)', () => {
        const title = (shot) => card(shot).querySelector('.shot-card-title').textContent;
        assert.equal(title({ title: 'SHOT', camera_direction: 'SHOT' }), 'Shot');
        assert.equal(title({ title: 'TALKING HEAD', camera_direction: 'TALKING HEAD' }), 'Talking head');
        // A title someone typed is left as typed
        assert.equal(title({ title: 'USB-C', camera_direction: 'CLOSE UP' }), 'USB-C');
        assert.equal(title({ title: 'Replacing the wire', camera_direction: 'TALKING HEAD' }), 'Replacing the wire');
    });

    test('a shot with no duration shows the default, muted', () => {
        const meta = card({ title: 'CLOSE', camera_direction: 'CLOSE' }).querySelector('.shot-card-meta');
        const span = meta.querySelector('.shot-duration-default');
        assert.ok(span);
        assert.equal(span.textContent.trim(), window.formatDuration(window.eval('DEFAULT_SHOT_SECONDS')));
    });

    test('the actions are in one menu on the card', () => {
        const el = card({ title: 'WIDE SHOT', camera_direction: 'WIDE SHOT' });
        const button = el.querySelector('.shot-card-menu-button');
        assert.equal(button.getAttribute('aria-label'), 'More for WIDE SHOT');
        const labels = [...el.querySelectorAll('.shot-card-menu .dropdown-item')].map(b => b.textContent.trim());
        assert.equal(labels.join('|'), 'Edit|Edit thumbnail|Mark as filmed|Mark as needing a pickup|Mark as edited|Mark as cut from the edit|Delete');
        assert.equal(el.querySelector('.shot-card-overlay .btn'), null, 'no buttons that only show on hover');
    });

    test('a scene takes one of the eight scene colours by its position', () => {
        assert.equal(window.sceneColourClass(0), 'scene-colour-1');
        assert.equal(window.sceneColourClass(7), 'scene-colour-8');
        assert.equal(window.sceneColourClass(8), 'scene-colour-1');
    });

    test('the missing ! marker badge stays on the image, not in the footer', () => {
        const el = card({ title: 'Untitled' });
        assert.ok(el.querySelector('.shot-card-overlay .shot-warning-badge'));
        assert.equal(el.querySelector('.shot-card-meta .shot-warning-badge'), null);
    });
});

describe('shot status', () => {
    let window;
    let api;
    let doc;
    beforeEach(async () => {
        ({ window, api } = await loadStoryboardPage());
        doc = window.document;
    });

    function card(shot) {
        const el = doc.createElement('div');
        el.innerHTML = window.createShotCardHTML({ id: 9, card_type: 'shot', parent_card_id: 1, title: 'WIDE', ...shot }, 1);
        return el;
    }

    test('a planned shot has no badge; filmed and edited do, with the note as a tip', () => {
        assert.equal(card({ shot_status: 'planned' }).querySelector('.shot-status-badge'), null);
        const filmed = card({ shot_status: 'filmed', shoot_note: 'Take 3 <best>' }).querySelector('.shot-status-badge');
        assert.ok(filmed.classList.contains('is-filmed'));
        assert.equal(filmed.textContent.trim(), 'Filmed');
        assert.equal(filmed.getAttribute('title'), 'Take 3 <best>');
        assert.equal(card({ shot_status: 'edited' }).querySelector('.shot-status-badge').textContent.trim(), 'Edited');
    });

    test('the menu offers the other two statuses', () => {
        const labels = [...card({ shot_status: 'filmed' }).querySelectorAll('.shot-card-menu .dropdown-item')].map(b => b.textContent.trim());
        assert.ok(labels.includes('Mark as planned'));
        assert.ok(labels.includes('Mark as edited'));
        assert.ok(!labels.includes('Mark as filmed'));
    });

    test('progress counts edited shots as filmed and is empty while nothing is filmed', () => {
        const shots = [{ shot_status: 'filmed' }, { shot_status: 'edited' }, { shot_status: 'planned' }];
        assert.equal(window.filmedCount(shots), 2);
        assert.equal(window.filmedProgress(shots), '2 of 3 filmed');
        assert.equal(window.filmedProgress([{ shot_status: 'planned' }]), '');
    });

    test('the scene marker shows how many shots are filmed', () => {
        const marker = window.createSceneMarkerElement({ id: 1, title: 'Intro', shots: [{ shot_status: 'filmed' }, {}] }, 1);
        assert.match(marker.querySelector('.scene-marker-label').textContent, /1\. Intro · 1 of 2 filmed/);
        const none = window.createSceneMarkerElement({ id: 2, title: 'Outro', shots: [{}] }, 2);
        assert.doesNotMatch(none.textContent, /filmed/);
    });

    test('a section head has its number, name, time and one menu (issue 375)', () => {
        const marker = window.createSceneMarkerElement({ id: 4, title: 'Hook', duration: 5, shots: [{ duration: 4 }, { duration: 8 }] }, 2);
        assert.match(marker.querySelector('.scene-marker-label').textContent.trim(), /^2\. Hook$/);
        assert.equal(marker.querySelector('.scene-marker-time').textContent, '0:12');
        assert.equal(marker.querySelector('.scene-marker-line').getAttribute('aria-label'), 'Show Hook in the script');
        const labels = [...marker.querySelectorAll('.scene-marker-actions .dropdown-item')].map(b => b.textContent.trim());
        assert.deepEqual(labels, ['Add shot', 'Rename', 'Edit', 'Delete']);
        assert.equal(marker.querySelector('.scene-marker-menu-button').getAttribute('aria-label'), 'More for Hook');
    });

    test('there is no "+" column: an empty section has one quiet line, a full one has none', () => {
        window.eval(`
            scenes = [
                { id: 1, title: 'Hook', shots: [{ id: 2, card_type: 'shot', title: 'Wide', camera_direction: 'WIDE SHOT' }] },
                { id: 3, title: 'Outro', shots: [] },
            ];
            cards = flattenScenes(scenes);
        `);
        window.renderSwimlanes();
        assert.equal(doc.querySelector('.add-shot-card'), null);
        assert.equal(doc.querySelector('.scene-marker-add'), null);
        const lines = [...doc.querySelectorAll('.add-shot-line')];
        assert.equal(lines.length, 1);
        assert.equal(lines[0].textContent.trim(), 'Add a shot');
        assert.equal(lines[0].closest('.scene-shots-group').dataset.sceneId, '3');
    });

    test('setShotStatus saves the status and reloads the cards', async () => {
        api.cards.push({ id: 1, card_type: 'scene', title: 'A' }, { id: 2, card_type: 'shot', parent_card_id: 1, title: 'B' });
        await window.setShotStatus(2, 'filmed');
        const put = api.requests.find(r => r.method === 'PUT');
        assert.equal(put.endpoint, '/api/storyboards/7/cards/2');
        assert.equal(put.body.shot_status, 'filmed');
        assert.ok(api.requests.slice(api.requests.indexOf(put)).some(r => r.endpoint.endsWith('/hierarchy')));
    });

    test('a refused change says so', async () => {
        const flashes = [];
        window.showFlashMessage = (message) => flashes.push(message);
        window.apiRequest = async () => { throw new Error('Viewers cannot modify this storyboard'); };
        await window.setShotStatus(2, 'filmed');
        assert.equal(flashes[0], "Couldn't change the shot. Viewers cannot modify this storyboard");
    });

    test('the project menu holds every tool, and the stage bar the stages (issues 331, 371)', () => {
        const items = [...doc.querySelectorAll('.bar-more + .dropdown-menu .dropdown-item')];
        assert.deepEqual(items.map(item => item.textContent.trim()), ['Share', 'Comments', 'Teleprompter', 'Documents', 'Slides', 'Script as a PDF', 'Export to Final Cut Pro', 'Slides for Keynote', 'Export to JSON', 'Export the script (.md)', 'Download as notes', 'Import a script', 'Undo in the script', 'Redo in the script', 'Script history', 'New script editor', 'Screenplay layout', 'Check spelling', 'Edit details', 'Archive', 'Delete']);
        assert.ok(doc.getElementById('stage-bar'), 'the stage bar takes the shoot list, map and videos');
    });
});

describe('production notes in the script (issue #209)', () => {
    test('a // Note: line and a cue stay in their shot and take no time; other comments do not', async () => {
        const { window } = await loadStoryboardPage();
        const { cards } = window.parseMarkdownToScenes('### A\n// Note: scene level\n\n! WIDE\n## Intro\n// Note: Use the 24mm lens\n// B-roll: desk\n// a remark\nHello.');
        const shot = cards.find(c => c.type === 'shot');
        assert.equal(shot.content, '// Note: Use the 24mm lens\n// B-roll: desk\nHello.');
        assert.equal(shot.duration, window.calculateDuration('Hello.'));
        assert.ok(!cards.some(c => c.content.includes('scene level')));
    });
});

describe('scene and card styles', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const read = (file) => fs.readFileSync(path.join(__dirname, '../../app/static', file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const css = read('css/storyboard.css');
    const script = read('js/storyboard_detail.js');
    const rule = (selector) => (css.match(new RegExp(`(?:^|\\})\\s*${selector.replace(/[.:]/g, '\\$&')}\\s*\\{([^}]*)\\}`)) || [])[1];

    test('scene colours come from the tokens, never from hsl in the script', () => {
        assert.doesNotMatch(script, /hsla?\(/);
        assert.match(rule('.scene-marker-line'), /var\(--scene/);
        // No tinted lane: the square and the filmstrip's line carry the colour (issue 375)
        assert.doesNotMatch(rule('.scene-shots-group'), /background/);
        assert.match(rule('.filmstrip-group'), /var\(--scene\)/);
    });

    test('every shot card is the same height: two lines of description and a one-line footer', () => {
        // A fixed height, not a least one: text that just fits two lines must not push the card taller
        assert.match(rule('.shot-card-content'), /[^-]height:\s*2\.8em/);
        assert.doesNotMatch(rule('.shot-card-content'), /min-height/);
        assert.match(rule('.shot-card-content'), /-webkit-line-clamp:\s*2/);
        assert.match(css, /\.shot-card-content > \*\s*\{[^}]*margin-bottom:\s*0/);
        assert.match(rule('.shot-card-meta'), /min-height/);
        assert.match(rule('.shot-card-title'), /white-space:\s*nowrap/);
    });

    test('the menus show on hover and focus, and always where nothing can hover', () => {
        assert.match(rule('.shot-card-menu-button'), /opacity:\s*0/) ;
        assert.match(css, /\.shot-card:hover \.shot-card-menu-button,\s*\.shot-card:focus-within \.shot-card-menu-button,[^{]*\{\s*opacity:\s*1/);
        assert.match(css, /\.scene-group:hover \.scene-marker-actions,\s*\.scene-marker:focus-within \.scene-marker-actions,[^{]*\{\s*opacity:\s*1/);
        assert.match(css, /@media \(hover: none\) \{\s*\.shot-card-menu-button,\s*\.scene-marker-actions\s*\{\s*opacity:\s*1/);
    });

    test('cards do not lift on hover', () => {
        assert.doesNotMatch(rule('.shot-card:hover'), /transform|box-shadow/);
        assert.doesNotMatch(read('css/style.css'), /\.card:hover/);
    });

    test('the shot length is small with tabular numerals', () => {
        assert.match(rule('.shot-card-meta'), /font-variant-numeric:\s*tabular-nums/);
        assert.match(rule('.shot-card-meta'), /var\(--fc-type-micro-size\)/);
    });
});

describe('comments made in the edit companion (issue #211)', () => {
    test('a timed thread shows its time and shot instead of "Whole project"', async () => {
        const { window } = await loadStoryboardPage();
        window.eval('cards = [{ id: 12, title: "Servo", card_type: "shot" }]');
        const timed = window.timedCommentScopeHTML({ sequence_seconds: 67.4, card_id: 12 });
        assert.match(timed, /At 1:07 · Servo/);
        assert.match(window.timedCommentScopeHTML({ sequence_seconds: 5, card_id: 99 }), /At 0:05<\/div>/);
        assert.match(window.timedCommentScopeHTML({ sequence_seconds: null }), /Whole project/);
    });

    test('comments_changed from the socket reloads the comments', async () => {
        const { window } = await loadStoryboardPage();
        let loads = 0;
        window.loadComments = () => { loads += 1; };
        window.handleWebSocketMessage({ type: 'comments_changed', user_id: 2 });
        assert.equal(loads, 1);
    });
});

describe('the "+" buttons beside a shot card', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const css = fs.readFileSync(path.join(__dirname, '../../app/static/css/storyboard.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const rule = (selector) => (css.match(new RegExp(`(?:^|\\})\\s*${selector.replace(/[.:]/g, '\\$&')}\\s*\\{([^}]*)\\}`)) || [])[1];

    test('the "+" between two shots sits in the middle of the gap', () => {
        const insert = rule('.shot-card-insert');
        assert.match(insert, /--insert-offset:\s*calc\(-1px - var\(--insert-gap\) \/ 2 - var\(--insert-size\) \/ 2\)/);
        assert.match(insert, /--insert-gap:\s*var\(--shot-gap/);
        assert.match(rule('.shot-card-insert-left'), /left:\s*var\(--insert-offset\)/);
        assert.match(rule('.shot-card-insert-right'), /right:\s*var\(--insert-offset\)/);
        // The row's gap is the same value the button is centred on
        assert.match(rule('.scene-shots-group'), /gap:\s*var\(--shot-gap/);
        // Section ends face the gap between sections
        assert.match(css, /\.shot-card:first-child > \.shot-card-insert-left,\s*\.shot-card:last-child > \.shot-card-insert-right \{\s*--insert-gap:\s*var\(--section-gap/);
        assert.match(rule('.swimlanes-container'), /gap:\s*var\(--fc-space-5\) var\(--section-gap\)/);
    });

    test('the nearer "+" is the stronger one', async () => {
        const { window } = await loadStoryboardPage();
        const fade = window.insertDotOpacities;
        assert.deepEqual({ ...fade(100, 100, 170) }, { left: 1, right: 0.15 });
        assert.deepEqual({ ...fade(270, 100, 170) }, { left: 0.15, right: 1 });
        const middle = fade(185, 100, 170);
        assert.equal(middle.left, middle.right);
        const nearRight = fade(240, 100, 170);
        assert.ok(nearRight.right > nearRight.left);
        // Past the edge (over the button itself) counts as the edge
        assert.deepEqual({ ...fade(280, 100, 170) }, { left: 0.15, right: 1 });

        window.initInsertDots();
        window.document.getElementById('scenes-container').innerHTML =
            window.createShotCardHTML({ id: 7, card_type: 'shot', title: 'Desk', camera_direction: 'WIDE', parent_card_id: 3 }, 1);
        const card = window.document.querySelector('.shot-card');
        card.getBoundingClientRect = () => ({ left: 100, width: 170 });
        card.querySelector('.shot-card-title').dispatchEvent(
            new window.MouseEvent('mousemove', { bubbles: true, clientX: 270 }));
        assert.equal(card.style.getPropertyValue('--insert-right'), '1');
        assert.equal(card.style.getPropertyValue('--insert-left'), '0.15');
        assert.match(css, /\.shot-card:hover \.shot-card-insert-left \{\s*opacity:\s*var\(--insert-left, 1\)/);
        assert.match(css, /\.shot-card:hover \.shot-card-insert-right \{\s*opacity:\s*var\(--insert-right, 1\)/);
    });

    test('under the script the shots stay on one line that scrolls sideways', async () => {
        const css = fs.readFileSync(path.join(__dirname, '../../app/static/css/storyboard.css'), 'utf8');
        const line = '.workspace:not([data-project-view="storyboard"]) .swimlanes-container:not(.shots-wrap)';
        const rule = (selector) => {
            const at = css.indexOf(selector ? `${line} ${selector} {` : `${line} {`);
            assert.ok(at >= 0, `no one-line rule for ${selector}`);
            return css.slice(at, css.indexOf('}', at));
        };
        assert.match(rule(''), /flex-wrap:\s*nowrap/);
        assert.match(rule(''), /overflow-x:\s*auto/);
        assert.match(rule('.scene-shots-group'), /flex-wrap:\s*nowrap/);
        assert.match(rule('.scene-group'), /flex:\s*none/);

        const { window } = await loadStoryboardPage();
        // A sheet with room for two rows wraps the shots instead
        const fits = window.shotsWrapFits;
        assert.equal(fits(500, 240, 20), true);
        assert.equal(fits(499, 240, 20), false);
        assert.equal(fits(900, 0, 20), false);

        const moves = window.wheelMovesShotsSideways;
        const strip = { scrollWidth: 2000, clientWidth: 800, scrollHeight: 300, clientHeight: 300 };
        const pane = { scrollHeight: 400, clientHeight: 400 };
        const wheel = (deltaY, deltaX = 0, keys = {}) => ({ deltaY, deltaX, ...keys });
        assert.equal(moves(wheel(100), strip, pane), true);
        // A trackpad's sideways swipe, Shift and pinch zoom are left alone
        assert.equal(moves(wheel(10, 100), strip, pane), false);
        assert.equal(moves(wheel(100, 0, { shiftKey: true }), strip, pane), false);
        assert.equal(moves(wheel(100, 0, { ctrlKey: true }), strip, pane), false);
        // Nothing to move along, or the sheet has more to show up and down
        assert.equal(moves(wheel(100), { ...strip, scrollWidth: 800 }, pane), false);
        assert.equal(moves(wheel(100), strip, { scrollHeight: 600, clientHeight: 400 }), false);
        assert.equal(moves(wheel(100), { ...strip, scrollHeight: 500 }, pane), false);
    });
});

describe('clean card text (issue 692)', () => {
    let window;
    beforeEach(async () => { ({ window } = await loadStoryboardPage()); });

    function card(shot) {
        const el = window.document.createElement('div');
        el.innerHTML = window.createShotCardHTML({ id: 9, card_type: 'shot', parent_card_id: 1, ...shot }, 1);
        return el;
    }

    test('a cue shows as the speaker name, never as @NAME', () => {
        assert.equal(window.speakerPreview('@KEV\nHello there.'), '**Kev:** Hello there.');
        assert.equal(window.speakerPreview('@DR. SMITH (V.O.)\n(quietly)\nHi'), '**Dr. Smith:** Hi');
        const el = card({ title: 'Hook', camera_direction: 'WIDE', markdown_content: '@KEV\nThis is my duck.' });
        const preview = el.querySelector('.shot-card-content').textContent;
        assert.match(preview, /Kev:(\*\*)? This is my duck\./);
        assert.doesNotMatch(preview, /@/);
    });

    test('a shot with no name of its own shows its kind, or its first words', () => {
        assert.equal(window.shotDisplayTitle({ card_type: 'shot', title: 'MCU', camera_direction: 'MCU' }), 'Medium close-up');
        assert.equal(window.shotDisplayTitle({ card_type: 'shot', title: 'SHOT', camera_direction: 'SHOT', markdown_content: '@KEV\nThis is my duck robot, and for four' }), 'This is my duck robot...');
        assert.equal(window.shotDisplayTitle({ card_type: 'shot', title: 'PAN LEFT', camera_direction: 'PAN LEFT' }), 'Pan left');
        assert.equal(window.shotDisplayTitle({ card_type: 'shot', title: 'The to-do list', camera_direction: 'SCREEN' }), 'The to-do list');
    });

    test('the kind is said once: not again at the foot of a card named by it', () => {
        assert.equal(card({ title: 'TALKING HEAD', camera_direction: 'TALKING HEAD', duration: 5 }).querySelector('.shot-kind-badge'), null);
        assert.ok(card({ title: 'Hook', camera_direction: 'TALKING HEAD', duration: 5 }).querySelector('.shot-kind-badge'));
    });

    test('a name in capitals is shown in sentence case', () => {
        assert.equal(window.calmCaps('PROBLEMS'), 'Problems');
        assert.equal(window.calmCaps('Open Duck'), 'Open Duck');
    });
});
