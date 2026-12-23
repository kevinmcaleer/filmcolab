const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage } = require('./helpers');

const SHOT = (id, camera_direction, markdown_content = '', extra = {}) => ({ id, title: camera_direction, camera_direction, markdown_content, ...extra });
const PROJECT = (id, extra = {}) => ({ id, title: 'Robot arm', role: 'owner', folder_id: null, stage: 'script', created_at: '2026-10-01T00:00:00Z', ...extra });

async function loadChooser(storyboards) {
    const window = await loadPage({
        template: 'storyboards.html',
        url: 'http://localhost/storyboards',
        scripts: ['app.js', 'dialogs.js', 'shot_kinds.js', 'shot_thumbnails.js', 'project_actions.js', 'project_folders.js', 'project_covers.js', 'storyboards.js'],
        stubs: { bootstrap: { Modal: { getOrCreateInstance: () => ({ show() {}, hide() {} }) } } },
        setup: (w) => w.localStorage.setItem('auth_token', 'test-token'),
    });
    window.showFlashMessage = () => {};
    window.apiRequest = async (endpoint) => (endpoint === '/api/folders' ? { folders: [] } : { storyboards });
    await window.loadStoryboards();
    const doc = window.document;
    const tile = (id) => doc.querySelector(`.storyboard-card[data-storyboard-id="${id}"]`);
    return { window, doc, tile };
}

describe('project covers (issue #479)', () => {
    test('the cover is the first shot that shows something, not the first talking head', async () => {
        const shots = [SHOT(1, 'TALKING HEAD', 'Hello and welcome.'), SHOT(2, 'B-ROLL', 'The robot arm and its servo.'), SHOT(3, 'TOP DOWN')];
        const { window, tile } = await loadChooser([PROJECT(1, { cover_shots: shots })]);
        assert.equal(window.coverShot({ cover_shots: shots }).id, 2);
        assert.ok(tile(1).querySelector('.project-cover svg [data-art="robot"]'), 'the robot the shot names is drawn');
    });

    test('a talking head that names a thing counts as showing something', async () => {
        const { window } = await loadChooser([]);
        const shots = [SHOT(1, 'TALKING HEAD', 'Today we solder a Pico.'), SHOT(2, 'B-ROLL')];
        assert.equal(window.coverShot({ cover_shots: shots }).id, 1);
    });

    test('with nothing telling, the first shot is the cover', async () => {
        const { window } = await loadChooser([]);
        const shots = [SHOT(1, 'TALKING HEAD', 'Hello.'), SHOT(2, 'CLOSE ON', 'A smile.')];
        assert.equal(window.coverShot({ cover_shots: shots }).id, 1);
    });

    test('a shot chosen on the project page wins', async () => {
        const { window } = await loadChooser([]);
        const shots = [SHOT(3, 'TALKING HEAD', 'Hello.'), SHOT(1, 'B-ROLL', 'A robot.')];
        assert.equal(window.coverShot({ cover_card_id: 3, cover_shots: shots }).id, 3);
    });

    test('a project with no shots still gets a cover, drawn from its name', async () => {
        const { tile } = await loadChooser([PROJECT(4, { title: 'Soldering tips', cover_shots: [] })]);
        const cover = tile(4).querySelector('.project-cover svg');
        assert.ok(cover.querySelector('[data-art="soldering_iron"]'));
        // The cover carries no words: the name is said once, under it (issue 694)
        assert.doesNotMatch(cover.textContent, /Soldering tips/);
    });

    test('a published video\'s thumbnail is the cover', async () => {
        const main_video = { video_id: 'abc', title: 'Robot arm', thumbnail_url: 'https://i.ytimg.com/a.jpg', url: 'https://www.youtube.com/watch?v=abc' };
        const { tile } = await loadChooser([PROJECT(1, { main_video, cover_shots: [SHOT(1, 'B-ROLL')] })]);
        assert.equal(tile(1).querySelector('.project-cover img').getAttribute('src'), main_video.thumbnail_url);
        assert.equal(tile(1).querySelector('.project-cover svg'), null);
    });

    test('the chip says where the video has got to', async () => {
        const { window, tile } = await loadChooser([
            PROJECT(1), PROJECT(2, { stage: 'shoot', scene_shots: [2, 5], shots_filmed: 3 }),
            PROJECT(3, { stage: 'learn' }), PROJECT(4, { stage: 'publish', main_video: { video_id: 'a', url: 'https://y/a' } }),
            PROJECT(5, { stage: 'publish' }), PROJECT(6, { stage: 'shoot', scene_shots: [] }),
        ]);
        const chip = (id) => tile(id).querySelector('.project-stage');
        assert.equal(chip(1).textContent, 'Script');
        assert.equal(chip(2).textContent, 'Shoot 3 of 7');
        assert.equal(chip(3).textContent, 'Published');
        assert.ok(chip(3).classList.contains('is-done'));
        assert.equal(chip(4).textContent, 'Published');
        assert.equal(chip(5).textContent, 'Publish');
        assert.equal(chip(6).textContent, 'Shoot');
        assert.equal(window.stageChipText({ stage: 'unknown' }), 'Script');
    });

    test('a project keeps its tint, and the scene strip sits under the cover', async () => {
        const { window, tile } = await loadChooser([PROJECT(11, { scene_shots: [1, 3] })]);
        assert.equal(window.coverColour({ id: 11 }), window.coverColour({ id: 11 }));
        assert.ok(tile(11).querySelector('.project-cover').className.includes('scene-colour-4'));
        assert.equal(tile(11).querySelectorAll('.project-tile-top .project-strip-scene').length, 2);
    });
});
