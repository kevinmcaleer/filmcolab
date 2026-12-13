// Slide cues in the script (epic 451, issue 449): `// Slide: What you need`
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { shotCues } = require('../../app/static/js/shot_kinds.js');
const { loadPage } = require('./helpers');

describe('slide cues (issue 449)', () => {
    test('are a kind of shot cue', () => {
        assert.deepEqual(shotCues('// Slide: What you need\n// On screen: Parts\n// B-roll: arm\n// slide:  \nWords'), [
            { kind: 'slide', text: 'What you need' }, { kind: 'on_screen', text: 'Parts' }, { kind: 'broll', text: 'arm' },
        ]);
    });

    test('the teleprompter shows a quiet marker, never words to read', async () => {
        const window = await loadPage({
            template: 'teleprompter.html',
            context: { storyboard_id: 42, app_version: 'test' },
            scripts: ['app.js', 'teleprompter.js'],
            stubs: { requestAnimationFrame: () => 1, cancelAnimationFrame: () => {}, WebSocket: class { send() {} close() {} } },
            setup: (w) => w.localStorage.setItem('auth_token', 'test-token'),
        });
        const el = window.document.createElement('div');
        el.innerHTML = window.extractDialogueHTML('// Slide: Robot arms\n@KEV\nHello.\n// Slide: What you need\nYou need a Pico.');
        const markers = [...el.querySelectorAll('.prompter-slide')];
        assert.deepEqual(markers.map(m => m.textContent.trim()), ['Robot arms', 'What you need']);
        assert.equal(markers[0].tagName, 'DIV');
        assert.ok(markers[1].classList.contains('prompter-slide-inline'), 'inside a speech it sits among the words');
        assert.equal(el.querySelector('.dialogue-text').textContent.replace(/\s+/g, ' ').trim(), 'Hello. What you need You need a Pico.');
        assert.equal(el.querySelector('.character-name').textContent, 'KEV');

        window.eval('readsPlainText = true');
        el.innerHTML = window.extractDialogueHTML('// Slide: Intro\nWelcome back.\n// Slide: Parts\nHere they are.');
        assert.deepEqual([...el.querySelectorAll('.prompter-slide')].map(m => m.textContent.trim()), ['Intro', 'Parts']);
        assert.ok(!el.textContent.includes('//'));
    });

    test('the shoot list names the slides each group shows', async () => {
        const window = await loadPage({
            template: 'shoot.html',
            context: { storyboard_id: 7 },
            scripts: ['app.js', 'shot_kinds.js', 'shoot.js'],
            setup: (w) => { w.localStorage.setItem('auth_token', 'test-token'); w.WebSocket = undefined; },
        });
        const shots = [
            { markdown_content: '// Slide: Parts\nHello' },
            { markdown_content: '// Slide: Wiring\n// Slide: Parts' },
            { markdown_content: 'No slide' },
        ];
        assert.deepEqual([...window.groupSlides(shots)], ['Parts', 'Wiring']);
        assert.match(window.groupSlidesHTML(shots), /Slides: Parts, Wiring/);
        assert.match(window.groupSlidesHTML(shots.slice(0, 1)), /Slide: Parts/);
        assert.equal(window.groupSlidesHTML([shots[2]]), '');
        assert.match(window.shotCuesHTML('// Slide: Parts'), /bi-easel.*Slide: Parts/);
    });

    test('the companion shows the slide up at the shot', async () => {
        const window = await loadPage({
            template: 'companion.html',
            context: { storyboard_id: 9 },
            scripts: ['app.js', 'companion.js'],
            setup: (w) => w.localStorage.setItem('auth_token', 'test-token'),
        });
        const scenes = [
            { id: 1, title: 'Hook', markdown_content: '// Slide: Title', shots: [
                { id: 11, title: 'A', duration: 3, markdown_content: 'Hi' },
                { id: 12, title: 'B', duration: 3, markdown_content: 'Look.\n// Slide: Parts' },
            ] },
            { id: 2, title: 'Build', markdown_content: '', shots: [{ id: 21, title: 'C', duration: 3, markdown_content: 'Next.' }] },
        ];
        const shots = window.buildShotTimeline(scenes);
        assert.deepEqual([...shots.map(shot => window.slideAtShot(shots, shot))], ['Title', 'Parts', 'Parts']);
        assert.equal(window.slideAtShot([], null), null);
        assert.equal(window.scriptLineClass('// Slide: Parts'), 'slide');
    });

    test('the / menu offers a slide cue in both writing styles', async () => {
        const window = await loadPage({ template: 'storyboard_detail.html', context: { storyboard_id: 1 }, scripts: ['slash_menu.js'] });
        for (const style of ['film', 'youtube']) {
            const cue = window.slashCommandsForStyle(style).find(c => c.id === 'slide-cue');
            assert.deepEqual({ ...cue.insert() }, { before: '// Slide: ', placeholder: 'Slide title' }, style);
        }
    });
});
