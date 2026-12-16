// The storyboard drawn from the script (issue #301)
const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { loadStoryboardPage } = require('./storyboard_page');

describe('alignCardKeys', () => {
    let window;
    beforeEach(async () => { ({ window } = await loadStoryboardPage()); });
    const align = (a, b) => Array.from(window.alignCardKeys(a, b));
    const k = (kind, text) => `${kind}\u0000${text}`;

    test('unchanged cards match where they stand', () => {
        const keys = [k('scene', 'A'), k('shot', '1'), k('shot', '2')];
        assert.deepEqual(align(keys, keys), [0, 1, 2]);
    });

    test('a card typed in the middle is new and the rest keep their match', () => {
        assert.deepEqual(align([k('scene', 'A'), k('scene', 'B')], [k('scene', 'A'), k('scene', 'NEW'), k('scene', 'B')]), [0, null, 1]);
    });

    test('an edited card keeps the old card of its kind', () => {
        assert.deepEqual(align([k('scene', 'A'), k('shot', 'old')], [k('scene', 'A'), k('shot', 'new')]), [0, 1]);
    });

    test('a changed shot never takes a scene', () => {
        assert.deepEqual(align([k('scene', 'A'), k('scene', 'B')], [k('scene', 'A'), k('shot', 'x')]), [0, null]);
    });

    test('a moved card finds its old self', () => {
        const a = [k('scene', 'A'), k('shot', '1'), k('scene', 'B'), k('shot', '2')];
        const b = [k('scene', 'B'), k('shot', '2'), k('scene', 'A'), k('shot', '1')];
        assert.deepEqual(align(a, b), [2, 3, 0, 1]);
    });
});

describe('scenesFromScript', () => {
    let window;
    beforeEach(async () => { ({ window } = await loadStoryboardPage()); });

    const records = [
        { id: 1, card_type: 'scene', title: 'ONE', markdown_content: '', shots: [
            { id: 2, card_type: 'shot', title: 'WIDE', camera_direction: 'WIDE', markdown_content: 'First.', duration: 3, placeholder_config: { framing: 'wide' }, shot_status: 'filmed' },
        ] },
        { id: 3, card_type: 'scene', title: 'TWO', markdown_content: '', shots: [
            { id: 4, card_type: 'shot', title: 'CLOSE', camera_direction: 'CLOSE', markdown_content: 'Second.', duration: 3 },
        ] },
    ];

    function draw(text) {
        return window.scenesFromScript(window.parseMarkdownToScenes(text).cards, records);
    }

    test('a scene typed above keeps the pictures and status on the shots below', () => {
        const scenes = draw('### NEW\n\n! WIDE\n\nNew.\n// Duration: 3s\n\n### ONE\n\n! WIDE\n\nFirst.\n// Duration: 3s\n\n### TWO\n\n! CLOSE\n\nSecond.\n// Duration: 3s\n');
        assert.deepEqual(JSON.parse(JSON.stringify(scenes.map(s => [s.id, s.title, s.pending]))), [[null, 'NEW', true], [1, 'ONE', false], [3, 'TWO', false]]);
        const first = scenes[1].shots[0];
        assert.equal(first.id, 2);
        assert.equal(first.placeholder_config.framing, 'wide');
        assert.equal(first.shot_status, 'filmed');
        assert.equal(scenes[0].shots[0].pending, true);
    });

    test('the text wins over the record for what it says', () => {
        const scenes = draw('### ONE\n\n! WIDE\n\nFirst, rewritten.\n\n### TWO\n\n! CLOSE\n\nSecond.\n// Duration: 3s\n');
        const shot = scenes[0].shots[0];
        assert.equal(shot.id, 2);
        assert.equal(shot.markdown_content, 'First, rewritten.');
        assert.equal(shot.shot_status, 'filmed');
    });

    test('shots before any scene go under an untitled scene', () => {
        const scenes = window.scenesFromScript(window.parseMarkdownToScenes('! WIDE\n\nHi\n').cards, []);
        assert.equal(scenes[0].title, 'Untitled Scene');
        assert.equal(scenes[0].shots[0].title, 'WIDE');
    });
});

describe('drawing as you type', () => {
    let window;
    let api;
    beforeEach(async () => { ({ window, api } = await loadStoryboardPage()); });

    test('a new scene shows before the save, pending until the server makes it', async () => {
        const editor = window.document.getElementById('markdown-editor');
        editor.value = '### A\n\n! WIDE\n\nHi\n';
        await window.syncMarkdownToCardsRealtime();
        const requests = api.requests.length;
        editor.value += '\n### B\n\n! CLOSE\n\nThere\n';
        window.renderFromScript();
        assert.equal(api.requests.length, requests, 'drawn without asking the server');
        const markers = [...window.document.querySelectorAll('.scene-marker[data-scene-id]')];
        assert.equal(markers.length, 2);
        assert.ok(markers[1].classList.contains('is-pending'));
        assert.ok(window.document.querySelector('.shot-card.is-pending'));
        await window.syncMarkdownToCardsRealtime();
        assert.equal(window.document.querySelectorAll('.is-pending').length, 0);
    });
});

describe('script blocks', () => {
    let window;
    beforeEach(async () => { ({ window } = await loadStoryboardPage()); });
    const SCRIPT = '// Title: X\n// top\n\n### A\n// under A\n\n! WIDE\n\n// mine\nHi\n\n! CLOSE\n## Face\n\nThere\n### B\n\n! DRONE\nUp\n';

    test('split and join give back the text exactly', () => {
        const split = window.splitScriptGroups(SCRIPT);
        assert.equal(split.preamble, '// Title: X\n// top\n\n');
        assert.deepEqual(JSON.parse(JSON.stringify(split.groups.map(g => g.shots.length))), [2, 1]);
        assert.equal(window.joinScriptGroups(split), SCRIPT);
    });

    test('the notes at the end stay last when cards are added or moved', () => {
        const text = '### A\n\n! WIDE\nHi\n\n! CLOSE\nBye\n\n// Notes\n// remember\n';
        const split = window.splitScriptGroups(text);
        assert.equal(split.tail, '\n// Notes\n// remember\n');
        assert.equal(window.joinScriptGroups(split), text);
        split.groups.push({ scene: window.newSceneBlock('B'), shots: [] });
        assert.equal(window.joinScriptGroups(split), '### A\n\n! WIDE\nHi\n\n! CLOSE\nBye\n\n### B\n\n// Notes\n// remember\n');
        const moved = window.moveScriptShot(window.splitScriptGroups(text), 0, 1, 0, 0);
        assert.equal(window.joinScriptGroups(moved), '### A\n\n! CLOSE\nBye\n\n! WIDE\nHi\n\n// Notes\n// remember\n');
    });

    test('a script with notes and no cards yet gets its first card above them', () => {
        const split = window.splitScriptGroups('// Title: X\n\n// Notes\n// one\n');
        assert.equal(split.preamble, '// Title: X\n');
        split.groups.push({ scene: window.newSceneBlock('A'), shots: [] });
        assert.equal(window.joinScriptGroups(split), '// Title: X\n\n### A\n\n// Notes\n// one\n');
    });

    test('shots before any scene make a group with no scene', () => {
        const split = window.splitScriptGroups('! WIDE\n\nHi\n### A\n');
        assert.equal(split.groups[0].scene, null);
        assert.equal(window.joinScriptGroups(split), '! WIDE\n\nHi\n### A\n');
    });

    test('renaming a scene keeps its comments', () => {
        const block = window.splitScriptGroups(SCRIPT).groups[0].scene;
        assert.equal(window.renameSceneBlock(block, 'A2').text, '### A2\n// under A\n\n');
    });

    test('a shot title is added, changed or taken out', () => {
        const [wide, close] = window.splitScriptGroups(SCRIPT).groups[0].shots;
        assert.equal(window.renameShotBlock(wide, 'Opening').text, '! WIDE\n\n## Opening\n\n// mine\nHi\n\n');
        assert.equal(window.renameShotBlock(close, 'Eyes').text, '! CLOSE\n## Eyes\n\nThere\n');
        assert.equal(window.renameShotBlock(close, 'close').text, '! CLOSE\n\nThere\n');
    });

    test('the card editor rewrites a shot and keeps its comments', () => {
        const wide = window.splitScriptGroups(SCRIPT).groups[0].shots[0];
        const text = window.rewriteBlock(wide, { title: 'WIDE', camera_direction: 'WIDE', markdown_content: 'Hello', duration: window.calculateDuration('Hello') }).text;
        assert.equal(text, '! WIDE\n\n// mine\n\nHello\n\n');
        const timed = window.rewriteBlock(wide, { title: 'WIDE', camera_direction: 'WIDE', markdown_content: 'Hello', duration: 30 }).text;
        assert.match(timed, /\/\/ Duration: 30s\n\n$/);
    });
});

describe('a shot title written above its marker (#324)', () => {
    let window;
    beforeEach(async () => { ({ window } = await loadStoryboardPage()); });
    const TITLE_FIRST = '### INT. WORKSHOP - DAY\n## Hook\n! CLOSE ON\nHello.\n\n## Intro\n! MEDIUM SHOT\nHi robot makers.\n';
    const TITLE_AFTER = '### INT. WORKSHOP - DAY\n! CLOSE ON\n## Hook\nHello.\n\n! MEDIUM SHOT\n## Intro\nHi robot makers.\n';
    const shots = (markdown) => window.parseMarkdownToScenes(markdown).cards
        .filter(c => c.type === 'shot').map(c => [c.title, c.cameraDirection, c.content]);

    test('both orders give the same cards', () => {
        const expected = [['Hook', 'CLOSE ON', 'Hello.'], ['Intro', 'MEDIUM SHOT', 'Hi robot makers.']];
        assert.deepEqual(JSON.parse(JSON.stringify(shots(TITLE_FIRST))), expected);
        assert.deepEqual(JSON.parse(JSON.stringify(shots(TITLE_AFTER))), expected);
    });

    test('works on the first shot of a scene with blank lines between', () => {
        const titles = shots('### A\n\n## Hook\n\n! CLOSE ON\n\nHello.\n\n### B\n\n## Outro\n\n! WIDE\n\nBye.').map(s => s[0]);
        assert.deepEqual(JSON.parse(JSON.stringify(titles)), ['Hook', 'Outro']);
    });

    test('a title straight after a marker stays with that shot', () => {
        const titles = shots('### A\n\n! CLOSE\n\n## Hook\n\n! WIDE\n\n## Next\n\nText.').map(s => s[0]);
        assert.deepEqual(JSON.parse(JSON.stringify(titles)), ['Hook', 'Next']);
    });

    test('the title starts its shot block, so card actions move and rename it with the shot', () => {
        const split = window.splitScriptGroups(TITLE_FIRST);
        const [hook, intro] = split.groups[0].shots;
        assert.equal(hook.text, '## Hook\n! CLOSE ON\nHello.\n\n');
        assert.equal(intro.text, '## Intro\n! MEDIUM SHOT\nHi robot makers.\n');
        assert.equal(window.joinScriptGroups(split), TITLE_FIRST);
        assert.equal(window.renameShotBlock(hook, 'Opening').text, '## Opening\n! CLOSE ON\nHello.\n\n');
        assert.equal(window.renameShotBlock(hook, 'close on').text, '! CLOSE ON\nHello.\n\n');
        const rewritten = window.rewriteBlock(hook, { title: 'Hook', camera_direction: 'WIDE', markdown_content: 'Hello.', duration: window.calculateDuration('Hello.') });
        assert.equal(rewritten.text, '## Hook\n! WIDE\n\nHello.\n\n');
    });

    test('the editor points the title line at its shot', () => {
        const [, hook] = window.parseMarkdownToScenes(TITLE_FIRST).cards;
        assert.equal(hook.headerLine, 1);
    });
});

describe('card actions edit the script', () => {
    let window;
    let api;
    let editor;
    const SCRIPT = '// Title: X\n// keep me\n\n### A\n// under A\n\n! WIDE\n\n// mine\nHi\n\n### B\n\n! DRONE\n\nUp\n';
    beforeEach(async () => {
        ({ window, api } = await loadStoryboardPage());
        editor = window.document.getElementById('markdown-editor');
        editor.value = SCRIPT;
        await window.syncMarkdownToCardsRealtime();
        await window.loadCards(true);
        api.requests.length = 0;
    });
    const scriptSaves = () => api.requests.filter(r => r.method !== 'GET');

    test('adding a scene appends it to the script in one save', async () => {
        await window.addSceneFromButton();
        assert.equal(editor.value, SCRIPT + '\n### INT. NEW SCENE - DAY\n\n');
        assert.deepEqual(scriptSaves().map(r => r.endpoint), ['/api/script/storyboards/7/markdown']);
        assert.equal(api.script, editor.value);
    });

    test('adding a shot puts it at the end of its scene', async () => {
        const sceneA = window.eval('scenes')[0].id;
        await window.addShotToScene(sceneA);
        assert.match(editor.value, /\/\/ mine\nHi\n\n! WIDE SHOT\n\n### B/);
        assert.equal(window.eval('scenes')[0].shots.length, 2);
    });

    // The + either side of a card puts the shot between the two cards it sits between
    test('the + after a shot puts the new shot straight after it', async () => {
        editor.value = '### A\n\n! WIDE\n\nOne\n\n! CLOSE\n\nTwo\n\n! DRONE\n\nThree\n';
        await window.syncMarkdownToCardsRealtime();
        await window.loadCards(true);
        const [first, second] = window.eval('scenes')[0].shots;
        window.document.querySelector(`.shot-card[data-card-id="${first.id}"] .shot-card-insert-right`).click();
        await window.eval('cardEditSaving');
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.equal(editor.value, '### A\n\n! WIDE\n\nOne\n\n! WIDE SHOT\n\n! CLOSE\n\nTwo\n\n! DRONE\n\nThree\n');
        const shots = window.eval('scenes')[0].shots;
        assert.equal(shots.length, 4);
        assert.equal(shots[2].id, second.id);
    });

    test('the + before a shot puts the new shot straight before it', async () => {
        editor.value = '### A\n\n! WIDE\n\nOne\n\n! CLOSE\n\nTwo\n';
        await window.syncMarkdownToCardsRealtime();
        await window.loadCards(true);
        const second = window.eval('scenes')[0].shots[1];
        await window.addShotToScene(window.eval('scenes')[0].id, { before: second.id });
        assert.equal(editor.value, '### A\n\n! WIDE\n\nOne\n\n! WIDE SHOT\n\n! CLOSE\n\nTwo\n');
    });

    test('the + after the last shot of a scene adds at its end', async () => {
        const [sceneA] = window.eval('scenes');
        await window.addShotToScene(sceneA.id, { after: sceneA.shots[0].id });
        assert.match(editor.value, /\/\/ mine\nHi\n\n! WIDE SHOT\n\n### B/);
    });

    test('renaming keeps every comment and the ids', async () => {
        const ids = Array.from(window.eval('cards').map(c => c.id));
        await window.updateCardTitle(window.eval('scenes')[0].id, 'A LATER');
        assert.equal(editor.value, SCRIPT.replace('### A\n', '### A LATER\n'));
        assert.deepEqual(Array.from(window.eval('cards').map(c => c.id)), ids);
    });
});

describe('exporting the script', () => {
    test('downloads the text on screen as a .md file named after the project', async () => {
        const { window } = await loadStoryboardPage();
        await window.loadStoryboard();
        let blob;
        window.URL.createObjectURL = (b) => { blob = b; return 'blob:script'; };
        window.URL.revokeObjectURL = () => {};
        let downloaded;
        window.HTMLAnchorElement.prototype.click = function () { downloaded = this.download; };
        window.document.getElementById('markdown-editor').value = '// unsaved comment\n### A\n';
        window.exportMarkdown();
        assert.equal(downloaded, 'Test.md');
        const text = await new Promise(resolve => {
            const reader = new window.FileReader();
            reader.onload = () => resolve(reader.result);
            reader.readAsText(blob);
        });
        assert.equal(text, '// unsaved comment\n### A\n');
    });
});

// Issue 592: what moves with a card when it is dragged
describe('moving cards in the script', () => {
    let window;
    beforeEach(async () => {
        ({ window } = await loadStoryboardPage());
    });
    const move = (text, how) => {
        const script = window.splitScriptGroups(text);
        how(script);
        return window.joinScriptGroups(script);
    };

    test('a shot moves with its name, words and notes', () => {
        const text = '### A\n\n! WIDE\n\n## One\n\nFirst.\n// Note: lens cap\n\n! CLOSE\n\nSecond.\n';
        assert.equal(move(text, s => window.moveScriptShot(s, 0, 0, 0, 1)),
            '### A\n\n! CLOSE\n\nSecond.\n\n! WIDE\n\n## One\n\nFirst.\n// Note: lens cap\n');
    });

    test('a shot moves to another section', () => {
        const text = '### A\n\n! WIDE\n\nOne.\n\n! CLOSE\n\nTwo.\n\n### B\n\n! DRONE\n\nUp.\n';
        assert.equal(move(text, s => window.moveScriptShot(s, 0, 1, 1, 0)),
            '### A\n\n! WIDE\n\nOne.\n\n### B\n\n! CLOSE\n\nTwo.\n\n! DRONE\n\nUp.\n');
        assert.equal(move(text, s => window.moveScriptShot(s, 1, 0, 0, 0)),
            '### A\n\n! DRONE\n\nUp.\n\n! WIDE\n\nOne.\n\n! CLOSE\n\nTwo.\n\n### B\n\n');
    });

    test('a comment right on top of a heading goes with it; one about the next card stays', () => {
        const text = '### A\n\n! WIDE\n\nOne.\n// about the close up\n! CLOSE\n\nTwo.\n// about B\n### B\n\n! DRONE\n\nUp.\n';
        assert.equal(move(text, s => window.moveScriptShot(s, 0, 1, 0, 0)),
            '### A\n\n// about the close up\n! CLOSE\n\nTwo.\n\n! WIDE\n\nOne.\n\n// about B\n### B\n\n! DRONE\n\nUp.\n');
    });

    test('a comment after a blank line stays with the card above it', () => {
        const text = '### A\n\n! WIDE\n\nOne.\n\n// still about the wide\n\n! CLOSE\n\nTwo.\n';
        assert.equal(move(text, s => window.moveScriptShot(s, 0, 0, 0, 1)),
            '### A\n\n! CLOSE\n\nTwo.\n\n! WIDE\n\nOne.\n\n// still about the wide\n');
    });

    test('a --- stays where it was', () => {
        const text = '### A\n\nIntro.\n\n---\n\n### B\n\n! DRONE\n\nUp.\n\n### C\n\n! WIDE\n\nEnd.\n';
        const moved = move(text, s => window.moveScriptScene(s, 0, 2));
        assert.equal(moved, '---\n\n### B\n\n! DRONE\n\nUp.\n\n### C\n\n! WIDE\n\nEnd.\n\n### A\n\nIntro.\n');
    });

    test('a section moves with all its shots', () => {
        const text = '// Title: X\n\n### A\n\n! WIDE\n\nOne.\n\n### B\n\n! DRONE\n\nUp.\n\n! CLOSE\n\nDown.\n';
        assert.equal(move(text, s => window.moveScriptScene(s, 1, 0)),
            '// Title: X\n\n### B\n\n! DRONE\n\nUp.\n\n! CLOSE\n\nDown.\n\n### A\n\n! WIDE\n\nOne.\n\n');
    });

    test('shots written before any section stay first', () => {
        const text = '! WIDE\n\nCold open.\n\n### A\n\nHi.\n\n### B\n\nBye.\n';
        assert.equal(move(text, s => window.moveScriptScene(s, 2, 0)),
            '! WIDE\n\nCold open.\n\n### B\n\nBye.\n\n### A\n\nHi.\n\n');
    });
});
