const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { shotKind, shotKindLabel, shotCues } = require('../../app/static/js/shot_kinds.js');
const { loadStoryboardPage } = require('./storyboard_page');
const CASES = require('../fixtures/shot_kinds.json');

describe('shot kinds (issue 325)', () => {
    test('match the cases the server is tested against', () => {
        for (const [direction, kind] of Object.entries(CASES)) {
            assert.equal(shotKind(direction), kind, direction);
        }
    });

    test('have labels people read', () => {
        assert.equal(shotKindLabel('B-ROLL OF SERVOS'), 'B-roll');
        assert.equal(shotKindLabel('TOP DOWN'), 'Top-down');
        assert.equal(shotKindLabel('PAN LEFT'), null);
    });

    test('cues come from // B-roll: and // On screen: lines', () => {
        const text = 'Hi.\n// B-roll: servo close-up\n//on-screen text: Parts list\n// Note: lens\n// B-roll:';
        assert.deepEqual(shotCues(text), [
            { kind: 'broll', text: 'servo close-up' },
            { kind: 'on_screen', text: 'Parts list' },
        ]);
    });
});

describe('writing style on the project page (issue 325)', () => {
    async function page(style) {
        const loaded = await loadStoryboardPage();
        loaded.window.eval(`storyboard = { id: 7, title: 'Test', effective_writing_style: '${style}' }`);
        loaded.window.applyWritingStyle();
        return loaded;
    }
    const labels = (window) => Array.from(window.scriptSlashCommands(), c => c.label);

    test('YouTube: the slash menu leads with sections, setups and cues', async () => {
        const { window } = await page('youtube');
        assert.deepEqual(labels(window).slice(0, 9), ['Section', 'Talking head', 'B-roll', 'Screen recording',
            'Top-down', 'Close-up', 'On-screen text', 'B-roll cue', 'Part or link']);
        assert.ok(!labels(window).includes('Scene heading'));
    });

    test('Film: the slash menu is the screenplay one', async () => {
        const { window } = await page('film');
        assert.equal(labels(window)[0], 'Scene heading');
        assert.ok(!labels(window).includes('Talking head'));
    });

    test('a YouTube pick inserts the setup with no camera term to type', async () => {
        const { window } = await page('youtube');
        const talking = window.scriptSlashCommands().find(c => c.id === 'talking-head');
        const edit = window.slashCommandEdit('### Hook\n\n/talk', talking, 10, 15);
        assert.equal(edit.insert, '! TALKING HEAD\n\n');
        const section = window.scriptSlashCommands().find(c => c.id === 'section');
        assert.equal(window.slashCommandEdit('/sec', section, 0, 4).insert, '### Hook');
    });

    test('YouTube says Presenters and Add section, and shows its own help', async () => {
        const { window } = await page('youtube');
        const doc = window.document;
        assert.equal(doc.querySelector('#characters-pane .panel-title').textContent, 'Presenters');
        assert.equal(doc.querySelector('#sidebar-tab-characters .sheet-tab-label').textContent, 'Presenters');
        // Presenters is a choice in Lists, not a tab of its own (issue 374)
        assert.equal(doc.getElementById('sidebar-tab-characters').hidden, true);
        assert.equal(doc.querySelector('#list-type-select option[value="presenters"]').disabled, false);
        assert.equal(doc.getElementById('new-character-name').getAttribute('placeholder'), 'Presenter name');
        assert.match(doc.querySelector('.cards-pane .editor-header .btn-primary').textContent, /Add section/);
        assert.equal(doc.querySelector('.script-help [data-writing="youtube"]').hidden, false);
        assert.equal(doc.querySelector('.script-help [data-writing="film"]').hidden, true);
    });

    test('switching back to Film puts the film words back', async () => {
        const { window } = await page('youtube');
        window.eval("storyboard = { ...storyboard, effective_writing_style: 'film' }");
        window.applyWritingStyle();
        const doc = window.document;
        assert.equal(doc.querySelector('#characters-pane .panel-title').textContent, 'Characters');
        assert.equal(doc.getElementById('sidebar-tab-characters').hidden, false);
        assert.equal(doc.getElementById('sidebar-tab-characters').getAttribute('title'), 'Characters (Alt+1)');
        assert.equal(doc.querySelector('#list-type-select option[value="presenters"]').disabled, true);
        assert.match(doc.querySelector('.cards-pane .editor-header .btn-primary').textContent, /Add scene/);
        assert.equal(doc.querySelector('.script-help [data-writing="film"]').hidden, false);
    });

    test('the Shot type list follows the kind the ! line names', async () => {
        const { window } = await page('youtube');
        window.eval(`shotTypesCache = [
            { id: 'talking_head', description: 'Talking head', example_directions: ['TALKING HEAD'] },
            { id: 'close', description: 'Close-up', example_directions: ['CLOSE UP'] },
        ]`);
        const select = window.document.getElementById('card-shot-type');
        select.innerHTML = '<option value="">-- Select --</option><option value="TALKING HEAD">Talking head</option><option value="CLOSE UP">Close-up</option>';
        window.matchShotTypeSelect(select, 'close on the board');
        assert.equal(select.value, 'CLOSE UP');
        window.matchShotTypeSelect(select, 'talking head, desk');
        assert.equal(select.value, 'TALKING HEAD');
        window.matchShotTypeSelect(select, 'PAN LEFT');
        assert.equal(select.value, '');
    });
});
