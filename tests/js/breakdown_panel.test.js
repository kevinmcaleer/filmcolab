const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const nlp = require('../../app/static/vendor/compromise-two.js');
const { scanScript } = require('../../app/static/js/breakdown_scan.js');
const { parseThings } = require('../../app/static/js/breakdown_words.js');
const { loadStoryboardPage, STORYBOARD_ID } = require('./storyboard_page');

const things = parseThings(fs.readFileSync(path.join(__dirname, '../../app/static/data/things.txt'), 'utf8'));
const SCRIPT = [
    '### Parts', '! TOP DOWN', 'A Raspberry Pi Pico and two SG90 servos on the bench.', '',
    '@KEV', 'You need a breadboard and a cup.', '',
    '### Build', '! CLOSE UP', 'Kev pushes the servo into the breadboard with a screwdriver.', '',
    '! SCREEN RECORDING', 'Thonny opens main.py.', '',
].join('\n');

// The Breakdown list (issue 359): the page with the scan run in this process, not a worker
async function panel({ role = 'owner', style = 'youtube', choices = null, script = SCRIPT } = {}) {
    const { window, api } = await loadStoryboardPage();
    const doc = window.document;
    const flashes = [];
    window.showFlashMessage = (text, type) => flashes.push([type, text]);
    window.loadThings = async () => things;
    window.scanScriptInBackground = async (markdown, { characters }) => scanScript(nlp, markdown, { characters });
    window.rewriteScriptText = async (transform) => {
        const editor = doc.getElementById('markdown-editor');
        const text = transform(editor.value);
        if (text === null || text === editor.value) return false;
        editor.value = text;
        return true;
    };
    window.eval(`storyboard = ${JSON.stringify({ id: STORYBOARD_ID, title: 'Robot arm', role, effective_writing_style: style, breakdown_choices: choices })};
        characters = [{ id: 1, name: 'KEV', aliases: [] }];`);
    window.initBreakdownPanel();
    doc.getElementById('markdown-editor').value = script;
    doc.getElementById('list-type-select').value = 'breakdown';
    await window.loadSelectedList();
    const rows = () => [...doc.querySelectorAll('.breakdown-group .breakdown-row')];
    const row = (name) => rows().find(el => el.querySelector('.breakdown-name').textContent === name);
    const groupNames = (title) => {
        const section = [...doc.querySelectorAll('.breakdown-group')].find(el => el.querySelector('h4').textContent === title);
        return section ? [...section.querySelectorAll('.breakdown-name')].map(el => el.textContent) : [];
    };
    const settle = () => new Promise(resolve => setTimeout(resolve, 0));
    return { window, doc, api, flashes, rows, row, groupNames, settle, editor: doc.getElementById('markdown-editor') };
}

describe('Breakdown list (issue 359)', () => {
    test('is a choice in the Lists tab, first', async () => {
        const { doc } = await panel();
        assert.equal(doc.querySelector('#list-type-select option:nth-child(2)').value, 'breakdown');
    });

    test('shows what the script names, in the groups of the YouTube style', async () => {
        const { doc, groupNames } = await panel();
        assert.deepEqual(groupNames('Parts').sort(), ['Breadboard', 'Cup', 'Raspberry Pi Pico', 'SG90 servos']);
        assert.deepEqual(groupNames('Tools'), ['Screwdriver']);
        assert.deepEqual(groupNames('Software and files'), ['Thonny', 'main.py']);
        assert.equal(doc.querySelector('.creator-list-count').textContent, '7 found');
        assert.equal(doc.getElementById('download-list-btn').disabled, true);
    });

    test('a film script gets the departments', async () => {
        const { groupNames } = await panel({ style: 'film', script: '### INT. KITCHEN\n! WIDE\nMara drops a crowbar by her raincoat.\n' });
        assert.deepEqual(groupNames('Props'), ['Crowbar']);
        assert.deepEqual(groupNames('Wardrobe'), ['Raincoat']);
    });

    test('Add writes a line into each shot that names the thing and marks it', async () => {
        const { row, editor, flashes, settle } = await panel();
        row('Breadboard').querySelector('[data-breakdown="add"]').click();
        await settle(); await settle();
        const lines = editor.value.split('\n');
        assert.equal(lines.filter(line => line === '// Part: Breadboard').length, 2);
        assert.equal(lines[lines.indexOf('You need a breadboard and a cup.') + 1], '// Part: Breadboard');
        assert.deepEqual(flashes.at(-1), ['success', 'Added Breadboard to shots 1.1, 2.1. Undo takes it out.']);
        assert.ok(row('Breadboard').classList.contains('is-added'));
        assert.equal(row('Breadboard').querySelector('[data-breakdown="add"]'), null);
    });

    test('a tool is written as a tool line', async () => {
        const { row, editor, settle } = await panel();
        row('Screwdriver').querySelector('[data-breakdown="add"]').click();
        await settle(); await settle();
        assert.ok(editor.value.includes('// Tool: Screwdriver'));
    });

    test('Add all adds every thing of the group not there yet', async () => {
        const { doc, editor, flashes, settle } = await panel();
        doc.querySelector('[data-breakdown="add-all"][data-group="software"]').click();
        await settle(); await settle();
        assert.ok(editor.value.includes('// Software: Thonny') && editor.value.includes('// Software: main.py'));
        assert.deepEqual(flashes.at(-1), ['success', 'Added 2 things to the script. Undo takes them out.']);
        assert.equal(doc.querySelector('[data-breakdown="add-all"][data-group="software"]'), null);
    });

    test('Dismiss takes a thing off the list, saves that, and it can be brought back', async () => {
        const { doc, row, api, settle } = await panel();
        row('Cup').querySelector('[data-breakdown="dismiss"]').click();
        await settle();
        assert.equal(row('Cup'), undefined);
        const saved = api.requests.filter(r => r.method === 'PUT' && r.endpoint === `/api/storyboards/${STORYBOARD_ID}`).at(-1);
        assert.deepEqual(saved.body.breakdown_choices.dismissed, ['cup']);
        const toggle = doc.querySelector('[data-breakdown="toggle-dismissed"]');
        assert.equal(toggle.textContent.trim(), 'Show 1 dismissed');
        toggle.click();
        doc.querySelector('[data-breakdown="restore"]').click();
        await settle();
        assert.ok(row('Cup'));
    });

    test('a thing can be moved to another group and renamed', async () => {
        const { window, row, groupNames, settle } = await panel();
        row('Cup').querySelector('[data-breakdown="move"][data-group="tools"]').click();
        await settle();
        assert.deepEqual(groupNames('Tools').sort(), ['Cup', 'Screwdriver']);
        window.askText = async () => 'Paper cup';
        row('Cup').querySelector('[data-breakdown="rename"]').click();
        await settle(); await settle();
        assert.ok(row('Paper cup'));
    });

    test('a thing in the script can be taken out again', async () => {
        const { row, editor, settle } = await panel({ script: SCRIPT.replace('! CLOSE UP', '! CLOSE UP\n// Part: Breadboard') });
        assert.ok(row('Breadboard').classList.contains('is-added'));
        row('Breadboard').querySelector('[data-breakdown="remove"]').click();
        await settle(); await settle();
        assert.ok(!editor.value.includes('// Part: Breadboard'));
        assert.ok(!row('Breadboard').classList.contains('is-added'));
    });

    test('something the scan missed is added by hand to the first shot', async () => {
        const { doc, window, editor, row, flashes, settle } = await panel();
        doc.getElementById('breakdown-by-hand-input').value = 'Googly eyes';
        doc.querySelector('[data-breakdown-form]').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
        await settle(); await settle();
        assert.ok(editor.value.includes('// Part: Googly eyes'));
        assert.deepEqual(flashes.at(-1), ['success', 'Added Googly eyes to shot 1.1. Undo takes it out.']);
        assert.ok(row('Googly eyes').classList.contains('is-added'));
    });

    test('dismissed things from an earlier visit stay dismissed', async () => {
        const { row, doc } = await panel({ choices: { dismissed: ['cup'], names: {}, groups: {} } });
        assert.equal(row('Cup'), undefined);
        assert.equal(doc.querySelector('.creator-list-count').textContent, '6 found');
    });

    test('a viewer sees the list with nothing to press but Scan again', async () => {
        const { doc, rows } = await panel({ role: 'viewer' });
        assert.ok(rows().length > 0);
        assert.deepEqual([...doc.querySelectorAll('#lists-content button')].map(b => b.textContent.trim()), ['Scan again']);
    });

    test('an empty script says so', async () => {
        const { doc } = await panel({ script: '' });
        assert.match(doc.querySelector('.creator-list-empty').textContent, /Nothing found yet/);
    });
});
