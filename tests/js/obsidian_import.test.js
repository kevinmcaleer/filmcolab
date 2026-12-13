// Import from Obsidian (issue #461): read the folder, preview, import
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage } = require('./helpers');

function fakeFile(window, path, content, type = 'text/markdown') {
    const file = new window.File([content], path.split('/').pop(), { type });
    Object.defineProperty(file, 'webkitRelativePath', { value: path });
    return file;
}

async function loadImport(what, answer) {
    const window = await loadPage({
        template: 'partials/obsidian_import.html',
        context: { import_what: what },
        scripts: ['obsidian_import.js'],
    });
    const requests = [];
    window.apiRequest = async (endpoint, options) => {
        const body = JSON.parse(options.body);
        requests.push([endpoint, body]);
        return answer(body);
    };
    window.goToVaultImport = (url) => requests.push(['go', url]);
    window.wireVaultImport();
    return { window, doc: window.document, requests };
}

const IDEAS_PLAN = (body) => ({
    what: 'ideas', counts: { add: body.on_existing === 'skip' ? 0 : 2, update: 0, skip: body.on_existing === 'skip' ? 2 : 0 },
    warnings: 1,
    items: [
        { path: 'Ideas/Robot.md', title: 'Robot', action: 'add', warnings: ['status "Someday" read as Draft'] },
        { path: 'Ideas/<b>.md', title: '<b>', action: 'add', warnings: [] },
    ],
});

describe('import from Obsidian', () => {
    test('reads notes as text, pictures as base64 and leaves out settings folders', async () => {
        const { window } = await loadImport('production', IDEAS_PLAN);
        const files = await window.readVaultFiles([
            fakeFile(window, 'V/01 Script - V.md', 'Hello'),
            fakeFile(window, 'V/a.png', 'png!', 'image/png'),
            fakeFile(window, 'V/model.stl', 'solid'),
            fakeFile(window, 'V/.obsidian/app.md', 'x'),
        ], 'production');
        assert.equal(JSON.stringify(files), JSON.stringify([
            { path: 'V/01 Script - V.md', text: 'Hello' },
            { path: 'V/a.png', data: window.btoa('png!') },
            { path: 'V/model.stl' },
        ]));
        const ideas = await window.readVaultFiles([fakeFile(window, 'I/a.png', 'png!', 'image/png')], 'ideas');
        assert.equal(JSON.stringify(ideas), JSON.stringify([{ path: 'I/a.png' }]));
    });

    test('previews ideas, then imports and refreshes the list', async () => {
        const { window, doc, requests } = await loadImport('ideas', IDEAS_PLAN);
        let refreshed = 0;
        doc.addEventListener('filmcolab:idea-added', () => refreshed++);
        window.eval(`vaultImport.files = ${JSON.stringify([{ path: 'Ideas/Robot.md', text: 'x' }])}`);
        await window.previewVaultImport();
        assert.equal(requests[0][0], '/api/import/obsidian');
        assert.equal(requests[0][1].dry_run, true);
        assert.equal(requests[0][1].what, 'ideas');
        assert.equal(doc.getElementById('vault-import-summary').textContent, 'Adds 2 ideas, 1 thing to check.');
        assert.match(doc.getElementById('vault-import-preview').innerHTML, /&lt;b&gt;/);
        assert.match(doc.getElementById('vault-import-preview').textContent, /read as Draft/);
        assert.equal(doc.getElementById('vault-import-go').disabled, false);
        await window.runVaultImport();
        assert.equal(requests[1][1].dry_run, false);
        assert.equal(doc.getElementById('vault-import-summary').textContent, 'Added 2 ideas, 1 thing to check.');
        assert.equal(refreshed, 1);
        assert.equal(doc.querySelector('.modal-footer [data-bs-dismiss]').textContent, 'Close');
        assert.equal(window.vaultSummary({ what: 'ideas', counts: { update: 3 } }, true), 'Updated 3 ideas.');
        assert.equal(window.vaultSummary({ what: 'production', counts: { add: 1, update: 2 } }, false),
            'Adds 1 project, updates 2.');
    });

    test('leaving everything as it is has nothing to import', async () => {
        const { window, doc } = await loadImport('ideas', IDEAS_PLAN);
        window.eval(`vaultImport.files = ${JSON.stringify([{ path: 'Ideas/Robot.md', text: 'x' }])}`);
        doc.getElementById('vault-import-skip').checked = true;
        await window.previewVaultImport();
        assert.equal(doc.getElementById('vault-import-summary').textContent, 'Leaves 2 as they are, 1 thing to check.');
        assert.equal(doc.getElementById('vault-import-go').disabled, true);
    });

    test('a video folder lists what each note becomes and opens the project after', async () => {
        const plan = {
            what: 'production', counts: { add: 1, update: 0, skip: 0 }, warnings: 0,
            projects: [{ title: 'Desk Bot', action: 'add', storyboard_id: 7, items: [
                { path: 'Desk Bot/01 Script - Desk Bot.md', becomes: 'The script', warnings: [] }] }],
        };
        const { window, doc, requests } = await loadImport('production', () => plan);
        window.eval(`vaultImport.files = ${JSON.stringify([{ path: 'Desk Bot/01 Script - Desk Bot.md', text: 'x' }])}`);
        await window.previewVaultImport();
        assert.match(doc.getElementById('vault-import-preview').textContent, /Desk Bot[\s\S]*New[\s\S]*01 Script - Desk Bot.md[\s\S]*The script/);
        await window.runVaultImport();
        assert.deepEqual(requests.at(-1), ['go', '/storyboards/7/documents']);
        plan.projects.push({ title: 'B', action: 'update', storyboard_id: 8, items: [] });
        assert.equal(window.afterVaultImport(plan), '/storyboards');
    });

    test('an error is shown and the button comes back', async () => {
        const { window, doc } = await loadImport('ideas', () => { throw new Error('That is 4000 files.'); });
        window.eval(`vaultImport.files = ${JSON.stringify([{ path: 'a.md', text: 'x' }])}`);
        await window.previewVaultImport();
        assert.equal(doc.getElementById('vault-import-summary').textContent, 'That is 4000 files.');
        await window.runVaultImport();
        assert.equal(doc.getElementById('vault-import-go').disabled, false);
    });
});
