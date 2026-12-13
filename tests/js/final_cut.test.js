const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, fakeBootstrap } = require('./helpers');

const READY = { id: 7, storyboard_id: 3, title: 'Rough cut', status: 'ready', progress: 100, size_bytes: 10, received_bytes: 10, chunk_size: 4, open_notes: 0, is_final: false };
const REPORT = {
    cut_id: 7, title: 'Final', real_seconds: 725.4, target_seconds: 600, planned_seconds: 690,
    words: 1800, measured_words_per_minute: 149, words_per_minute: 170, suggest_words_per_minute: 149,
    all_placed: false,
    sections: [
        { card_id: 1, title: 'Intro', colour: 1, planned_seconds: 60, real_seconds: 61, placed: true },
        { card_id: 2, title: 'Build', colour: 2, planned_seconds: 300, real_seconds: 380, placed: false },
    ],
};

async function loadEditPage({ cuts = [READY], role = 'owner', report = null } = {}) {
    const window = await loadPage({
        template: 'edit.html',
        context: { storyboard_id: 3 },
        url: 'http://localhost/storyboards/3/edit',
        scripts: ['app.js', 'dialogs.js', 'cuts.js', 'final_cut.js', 'edit_stage.js'],
        setup: (w) => w.localStorage.setItem('auth_token', 'test-token'),
    });
    const flashes = [];
    window.bootstrap = fakeBootstrap(window);
    window.showFlashMessage = (message, type) => flashes.push([type, message]);
    const requests = [];
    window.apiRequest = async (endpoint, options = {}) => {
        const body = options.body ? JSON.parse(options.body) : null;
        requests.push([options.method || 'GET', endpoint, body]);
        if (endpoint === '/api/storyboards/3') return { id: 3, title: 'Launch film', role };
        if (endpoint === '/api/storyboards/3/cuts') return cuts;
        if (endpoint === '/api/storyboards/3/final-cut') return report;
        if (endpoint === '/api/storyboards/3/edit-checklist') return { items: [], count: 0 };
        if (endpoint === '/api/storyboards/3/steps?include_hidden=true') return { steps: [] };
        if (endpoint === '/api/cuts/7/final') {
            cuts = cuts.map(cut => ({ ...cut, is_final: body.final }));
            report = body.final ? REPORT : null;
            return cuts[0];
        }
        if (endpoint === '/api/auth/me') {
            report = { ...report, words_per_minute: body.words_per_minute, suggest_words_per_minute: null };
            return {};
        }
        return null;
    };
    await window.initCutsPage();
    await window.initEditStage();
    return { window, doc: window.document, flashes, requests };
}

describe('the final cut (issue 438)', () => {
    test('lengthDifferenceText says long, short or on time', async () => {
        const { window } = await loadEditPage();
        assert.equal(window.lengthDifferenceText(725.4, 600), '2m 5s long');
        assert.equal(window.lengthDifferenceText(40, 85), '45s short');
        assert.equal(window.lengthDifferenceText(61, 60), 'on time');
    });

    test('summary lines leave out what is not known', async () => {
        const { window } = await loadEditPage();
        assert.deepEqual([...window.finalSummaryLines(REPORT)], [
            '"Final" runs 12m 5s.', 'Your target was 10m, so it is 2m 5s long.', 'The storyboard planned 11m 30s.',
        ]);
        assert.deepEqual([...window.finalSummaryLines({ ...REPORT, target_seconds: null, planned_seconds: 0 })], ['"Final" runs 12m 5s.']);
    });

    test('the section stays hidden until a cut is final', async () => {
        const { doc } = await loadEditPage();
        assert.equal(doc.getElementById('edit-final').hidden, true);
    });

    test('marking a cut as final from its menu shows the badge and the report', async () => {
        const { doc, requests } = await loadEditPage();
        const item = doc.querySelector('.cut-row [data-action="final"]');
        assert.match(item.textContent, /Mark as final/);
        item.click();
        await new Promise(resolve => setTimeout(resolve, 0));
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.deepEqual(requests.find(r => r[1] === '/api/cuts/7/final'), ['PUT', '/api/cuts/7/final', { final: true }]);
        assert.equal(doc.querySelector('.cut-final-badge').textContent, 'Final');
        assert.match(doc.querySelector('.cut-row [data-action="final"]').textContent, /Not the final cut/);
        const section = doc.getElementById('edit-final');
        assert.equal(section.hidden, false);
        const rows = [...section.querySelectorAll('tbody tr')].map(row => [...row.cells].map(cell => cell.textContent));
        assert.deepEqual(rows, [
            ['Intro', '1m', '1m 1s', 'on time'],
            ['Build', '5m', 'About 6m 20s', '1m 20s long'],
        ]);
        assert.ok(section.querySelector('tbody tr:nth-child(2)').classList.contains('final-cut-estimated'));
        assert.equal(section.querySelector('.final-cut-hint a').getAttribute('href'), '/cuts/7');
    });

    test('taking the measured speed saves it and drops the offer', async () => {
        const { doc, requests, flashes } = await loadEditPage({ cuts: [{ ...READY, is_final: true }], report: REPORT });
        const offer = doc.querySelector('#edit-final .final-cut-speed');
        assert.match(offer.textContent, /about 149 words a minute in this cut\. Script timings use 170\./);
        offer.querySelector('button').click();
        await new Promise(resolve => setTimeout(resolve, 0));
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.deepEqual(requests.find(r => r[1] === '/api/auth/me'), ['PUT', '/api/auth/me', { words_per_minute: 149 }]);
        assert.deepEqual(flashes.at(-1), ['success', 'Script timings now use 149 words a minute.']);
        assert.equal(doc.querySelector('#edit-final .final-cut-speed'), null);
    });

    test('all placed: no hint about estimates', async () => {
        const report = { ...REPORT, all_placed: true, sections: REPORT.sections.map(s => ({ ...s, placed: true })) };
        const { doc } = await loadEditPage({ cuts: [{ ...READY, is_final: true }], report });
        assert.equal(doc.querySelector('#edit-final .final-cut-hint'), null);
    });

    test('viewers get no final menu item', async () => {
        const { doc } = await loadEditPage({ role: 'viewer' });
        assert.equal(doc.querySelector('.cut-row [data-action="final"]'), null);
    });
});
