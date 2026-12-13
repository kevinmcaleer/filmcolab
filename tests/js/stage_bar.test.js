const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage } = require('./helpers');

// The default steps, as the steps API lists them for a person (no agent has run)
function defaultSteps(done = []) {
    return [
        ['finish_script', 'Finish the script', 'script', 'project'],
        ['check_shots', 'Check the shots and timing', 'storyboard', 'project'],
        ['read_through', 'Read through on the teleprompter', 'rehearse', 'teleprompter'],
        ['film', 'Film every shot', 'shoot', 'shoot'],
        ['export_fcpxml', 'Send the timeline to Final Cut Pro', 'edit', 'edit'],
        ['edit', 'Edit the video and upload a cut', 'edit', 'edit'],
        ['upload', 'Upload to YouTube', 'publish', 'videos'],
        ['review_results', 'Review how the video did', 'learn', 'videos'],
    ].map(([key, name, stage, page], index) => ({
        id: index + 1, key, name, stage, page, kind: 'human', status: done.includes(key) ? 'done' : 'todo',
    }));
}

const PAGES = { 'shoot.html': 'shoot', 'edit.html': 'edit' };

async function loadBar({ template = 'shoot.html', done = [], shots = [0, 6], steps = null, refuse = false, editLeft = 0 } = {}) {
    const window = await loadPage({
        template,
        context: { storyboard_id: 7, stage_page: PAGES[template] },
        url: 'http://localhost/storyboards/7/shoot',
        scripts: ['app.js', 'stage_bar.js'],
        setup: (w) => w.localStorage.setItem('auth_token', 'test-token'),
    });
    const list = steps || defaultSteps(done);
    window.apiRequest = async (endpoint) => {
        if (refuse) throw new Error('Not found');
        assert.equal(endpoint, '/api/storyboards/7/steps');
        return {
            steps: list, done: list.filter(s => s.status === 'done').length, total: list.length,
            agent_steps_hidden: 0, shots_filmed: shots[0], shots_total: shots[1], edit_left: editLeft,
        };
    };
    await window.refreshStageBar();
    return { window, doc: window.document };
}

const stage = (doc, key) => doc.querySelector(`.stage-bar a[data-stage="${key}"]`);

describe('the Slides stage (issue 445)', () => {
    test('shows between Storyboard and Rehearse only when the project has a Slides step', async () => {
        const steps = defaultSteps(['finish_script', 'check_shots']);
        steps.splice(2, 0, { id: 99, key: 'make_slides', name: 'Make the slides', stage: 'slides', page: 'slides', kind: 'human', status: 'todo' });
        const { doc } = await loadBar({ steps });
        const links = [...doc.querySelectorAll('.stage-bar-stage a')].map(a => a.dataset.stage);
        assert.deepEqual(links.slice(0, 4), ['script', 'storyboard', 'slides', 'rehearse']);
        assert.equal(stage(doc, 'slides').getAttribute('href'), '/storyboards/7/slides');
        assert.equal(stage(doc, 'slides').getAttribute('aria-current'), 'step');
        const next = doc.getElementById('stage-bar-next');
        assert.equal(next.textContent, 'Next: Make the slides');
        assert.equal(next.getAttribute('href'), '/storyboards/7/slides');
    });

    test('is left out of projects without slides', async () => {
        const { doc } = await loadBar();
        assert.equal(stage(doc, 'slides'), null);
    });
});

describe('stage bar (issue 331)', () => {
    test('counts checks beside Script and shows Held beside Publish (issue 457)', async () => {
        const { window } = await loadBar();
        assert.equal(window.stageCount('script', { findings_open: 3 }), '3 to check');
        assert.equal(window.stageCount('script', {}), '');
        assert.equal(window.stageCount('publish', { publish_held: true }), 'Held');
        assert.equal(window.stageCount('publish', { requirements_missing: 2 }), '2 missing');
        assert.equal(window.stageCount('shoot', { shots_total: 6, shots_filmed: 1 }), '1 of 6');
        assert.equal(window.stageCount('edit', { late_stage: 'edit' }), 'Late');
        assert.equal(window.stageCount('script', { notes_open: 1 }), '1 note');
        assert.equal(window.stageCount('script', { notes_open: 3 }), '3 notes');
    });

    test('shows Build only on projects that have it (issue 460)', async () => {
        const { window, doc } = await loadBar();
        assert.equal(stage(doc, 'build'), null);
        const bar = doc.querySelector('.stage-bar');
        const list = { steps: defaultSteps(), done: 0, total: 8, shots_total: 0, build_stage: true, build_needed_left: 2 };
        window.renderStageBar(bar, list);
        const links = [...doc.querySelectorAll('.stage-bar-stage a')].map(a => a.dataset.stage);
        assert.deepEqual(links.slice(0, 4), ['script', 'storyboard', 'build', 'rehearse']);
        assert.equal(stage(doc, 'build').getAttribute('href'), '/storyboards/7/build');
        assert.equal(stage(doc, 'build').querySelector('.stage-bar-count').textContent, '2 needed');
    });

    test('names each stage due date and marks the late one (issue 459)', async () => {
        const { window, doc } = await loadBar();
        const bar = doc.querySelector('.stage-bar');
        window.renderStageBar(bar, { steps: defaultSteps(), done: 0, total: 8, shots_total: 0,
            stage_dues: { script: '2026-12-09', edit: '2026-12-15' }, late_stage: 'script' });
        assert.match(stage(doc, 'script').title, /^Script due Dec 9, 2026/);
        assert.ok(stage(doc, 'script').classList.contains('late'));
        assert.equal(stage(doc, 'script').querySelector('.stage-bar-count').textContent, 'Late');
        assert.ok(!stage(doc, 'edit').classList.contains('late'));
    });

    test('lists the stages in order, each a link to its page', async () => {
        const { doc } = await loadBar();
        const links = [...doc.querySelectorAll('.stage-bar-stage a')];
        assert.deepEqual(links.map(a => a.dataset.stage), ['script', 'storyboard', 'rehearse', 'shoot', 'edit', 'publish', 'learn']);
        assert.equal(stage(doc, 'script').getAttribute('href'), '/storyboards/7#script');
        assert.equal(stage(doc, 'rehearse').getAttribute('href'), '/storyboards/7/teleprompter');
        assert.equal(stage(doc, 'shoot').getAttribute('href'), '/storyboards/7/shoot');
        assert.equal(stage(doc, 'edit').getAttribute('href'), '/storyboards/7/edit');
        assert.equal(stage(doc, 'publish').getAttribute('href'), '/storyboards/7#videos');
        assert.equal(stage(doc, 'learn').getAttribute('href'), '/storyboards/7#stats');
        assert.equal(doc.getElementById('stage-bar').hidden, false);
        assert.equal(doc.getElementById('stage-bar-map').getAttribute('href'), '/storyboards/7/workflow');
    });

    test('marks finished stages and the current one, and names the next step', async () => {
        const { doc } = await loadBar({ done: ['finish_script', 'check_shots'] });
        assert.ok(stage(doc, 'script').classList.contains('done'));
        assert.match(stage(doc, 'script').textContent, /Script, done/);
        assert.ok(stage(doc, 'storyboard').classList.contains('done'));
        assert.equal(stage(doc, 'rehearse').getAttribute('aria-current'), 'step');
        assert.equal(stage(doc, 'shoot').getAttribute('aria-current'), null);
        const next = doc.getElementById('stage-bar-next');
        assert.equal(next.textContent, 'Next: Read it through');
        assert.equal(next.getAttribute('href'), '/storyboards/7/teleprompter');
        assert.ok(next.classList.contains('btn-primary'));
        assert.equal(doc.getElementById('stage-bar-map').textContent, 'Workflow map: 2 of 8 steps done');
        assert.ok(doc.getElementById('stage-bar-map').closest('.dropdown-menu'), 'the step count is in the next button\'s menu');
    });

    test('the page you are on is marked', async () => {
        const { doc } = await loadBar();
        assert.ok(stage(doc, 'shoot').classList.contains('here'));
        assert.ok(!stage(doc, 'script').classList.contains('here'));
    });

    test('counts the shots still to film', async () => {
        const { doc } = await loadBar({ done: ['finish_script', 'check_shots', 'read_through'], shots: [1, 6] });
        assert.equal(doc.getElementById('stage-bar-next').textContent, 'Next: Film 5 shots');
        assert.equal(stage(doc, 'shoot').querySelector('.stage-bar-count').textContent, '1 of 6');
    });

    test('moves on as steps tick, the automatic ones included', async () => {
        const later = ['finish_script', 'check_shots', 'read_through', 'film'];
        let { doc } = await loadBar({ done: later });
        assert.equal(doc.getElementById('stage-bar-next').textContent, 'Next: Send to Final Cut Pro');
        assert.equal(doc.getElementById('stage-bar-next').getAttribute('href'), '/storyboards/7/edit');
        assert.equal(stage(doc, 'shoot').querySelector('.stage-bar-count'), null);
        ({ doc } = await loadBar({ done: [...later, 'export_fcpxml', 'edit'] }));
        assert.equal(doc.getElementById('stage-bar-next').textContent, 'Next: Link the published video');
        assert.equal(doc.getElementById('stage-bar-next').getAttribute('href'), '/storyboards/7#videos');
        ({ doc } = await loadBar({ done: defaultSteps().map(s => s.key) }));
        assert.equal(doc.getElementById('stage-bar-next').hidden, true);
        assert.ok(stage(doc, 'learn').classList.contains('done'));
    });

    test('counts what is left in the edit beside Edit (issue 436)', async () => {
        let { doc } = await loadBar({ editLeft: 3 });
        assert.equal(stage(doc, 'edit').querySelector('.stage-bar-count').textContent, '3 left');
        ({ doc } = await loadBar());
        assert.equal(stage(doc, 'edit').querySelector('.stage-bar-count'), null);
    });

    test('the Edit steps point at the Edit page (issue 437)', async () => {
        const later = ['finish_script', 'check_shots', 'read_through', 'film', 'export_fcpxml'];
        let { doc } = await loadBar({ done: later });
        assert.equal(doc.getElementById('stage-bar-next').textContent, 'Next: Edit and upload a cut');
        assert.equal(doc.getElementById('stage-bar-next').getAttribute('href'), '/storyboards/7/edit');
        const client = [
            { id: 1, key: 'share_cut', name: 'Send the cut for review', stage: 'edit', page: 'edit', kind: 'human', status: 'todo' },
            { id: 2, key: 'review_notes', name: 'Work through the review notes', stage: 'edit', page: 'edit', kind: 'human', status: 'todo' },
        ];
        ({ doc } = await loadBar({ steps: client }));
        assert.equal(doc.getElementById('stage-bar-next').textContent, 'Next: Send the cut for review');
        ({ doc } = await loadBar({ steps: [{ ...client[0], status: 'done' }, client[1]] }));
        assert.equal(doc.getElementById('stage-bar-next').textContent, 'Next: Work through the notes');
        assert.equal(doc.getElementById('stage-bar-next').getAttribute('href'), '/storyboards/7/edit');
    });

    test('skips agent steps and names a step of your own', async () => {
        const steps = [
            { id: 1, key: 'titles', name: 'Suggest titles', stage: 'publish', kind: 'agent', status: 'todo' },
            { id: 2, key: 'thumbnail_test', name: 'Test two thumbnails', stage: 'learn', kind: 'human', status: 'todo' },
        ];
        const { doc } = await loadBar({ steps });
        assert.equal(doc.getElementById('stage-bar-next').textContent, 'Next: Test two thumbnails');
        assert.equal(doc.getElementById('stage-bar-next').getAttribute('href'), '/storyboards/7#stats');
        assert.equal(stage(doc, 'learn').getAttribute('aria-current'), 'step');
        assert.ok(stage(doc, 'script').classList.contains('done'));
    });

    test('a page with its own primary button gets a light next button', async () => {
        const { doc } = await loadBar({ template: 'edit.html' });
        const next = doc.getElementById('stage-bar-next');
        assert.ok(next.classList.contains('btn-light'));
        assert.ok(!next.classList.contains('btn-primary'));
    });

    test('sits in the top bar, not in a bar of its own (issue 370)', async () => {
        const { doc } = await loadBar();
        assert.ok(doc.getElementById('stage-bar').closest('header.app-bar'));
    });

    test('a narrow window gets one chip that names the place and opens the stages', async () => {
        const { window, doc } = await loadBar();
        window.initStageBar();
        const bar = doc.getElementById('stage-bar');
        const chip = doc.getElementById('stage-bar-chip');
        assert.equal(doc.getElementById('stage-bar-chip-label').textContent, 'Shoot');
        chip.click();
        assert.ok(bar.classList.contains('open'));
        assert.equal(chip.getAttribute('aria-expanded'), 'true');
        doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }));
        assert.ok(!bar.classList.contains('open'));
        assert.equal(chip.getAttribute('aria-expanded'), 'false');
        chip.click();
        doc.body.click();
        assert.ok(!bar.classList.contains('open'));
    });

    test('the Edit page is the Edit stage (issue 432)', async () => {
        const { doc } = await loadBar({ template: 'edit.html', done: ['finish_script'] });
        assert.ok(stage(doc, 'edit').classList.contains('here'));
        assert.equal(doc.getElementById('stage-bar-chip-label').textContent, 'Edit');
    });

    test('on a page that is no stage the chip names the current stage', async () => {
        const { window, doc } = await loadBar({ template: 'shoot.html', done: ['finish_script'] });
        doc.getElementById('stage-bar').dataset.page = 'map';
        window.markStageBarHere();
        assert.equal(doc.querySelector('.stage-bar a.here'), null);
        assert.equal(doc.getElementById('stage-bar-chip-label').textContent, 'Storyboard');
    });

    test('the project page marks the view on show', async () => {
        const { window, doc } = await loadBar();
        const bar = doc.getElementById('stage-bar');
        bar.dataset.page = 'project';
        window.setStageBarView('storyboard');
        assert.ok(stage(doc, 'storyboard').classList.contains('here'));
        assert.ok(!stage(doc, 'shoot').classList.contains('here'));
        window.setStageBarView('script');
        assert.ok(stage(doc, 'script').classList.contains('here'));
        assert.equal(doc.getElementById('stage-bar-chip-label').textContent, 'Script');
    });

    test('stays hidden when the steps can not be read', async () => {
        const { doc } = await loadBar({ refuse: true });
        assert.equal(doc.getElementById('stage-bar').hidden, true);
    });
});
