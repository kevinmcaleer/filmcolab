// Script checks (issue #457): findings on the script's lines and the impact score
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage } = require('./helpers');

const SCRIPT = '### Hook\n! TALKING HEAD\nThis rover has **no camera**, yet it drew my whole room.\n';

function finding(fields) {
    return { kind: 'review', pass_number: 1, quote: '', finding: 'x', severity: 'medium', verdict: null, source: null,
        suggestion: null, status: 'open', reason: null, written_by: 'Claude pipeline', written_source: 'assistant',
        ...fields };
}

async function loadChecks(answer) {
    const window = await loadPage({
        template: 'storyboard_detail.html',
        url: 'http://localhost/storyboards/5',
        scripts: ['app.js', 'sidebar.js', 'comment_pins.js', 'script_checks.js', 'script_checks_pane.js'],
    });
    const doc = window.document;
    doc.getElementById('markdown-editor').value = SCRIPT;
    const requests = [];
    const flashes = [];
    window.showFlashMessage = (message) => flashes.push(message);
    window.askText = async () => 'It is how I talk';
    window.apiRequest = async (endpoint, options = {}) => {
        const body = options.body ? JSON.parse(options.body) : null;
        requests.push([options.method || 'GET', endpoint, body]);
        if (endpoint.endsWith('/checks')) return answer;
        if (endpoint.endsWith('/impact/clear')) return { ...answer.impact, holds_publish: false, cleared_by: 'kev' };
        const id = Number(endpoint.split('/').pop());
        return { ...answer.findings.find(f => f.id === id), ...body };
    };
    window.wireScriptChecks();
    await new Promise(resolve => setTimeout(resolve, 0));
    await new Promise(resolve => setTimeout(resolve, 0));
    return { window, doc, requests, flashes };
}

const ANSWER = () => ({
    can_edit: true,
    counts: { open: 3 },
    impact: { verdict: 'revise', overall: 58, holds_publish: true, dimensions: [{ name: 'Hook', score: 6, weight: 20 }],
              summary: 'Muddled middle', cleared_by: null },
    findings: [
        finding({ id: 1, quote: 'yet it drew my whole room', finding: 'Say how', severity: 'high',
                  suggestion: 'yet it mapped my whole room by sound' }),
        finding({ id: 2, kind: 'fact_check', quote: 'no camera', verdict: 'Unclear', source: 'datasheet' }),
        finding({ id: 3, quote: 'a line that was cut', finding: 'Lost' }),
        finding({ id: 4, quote: 'This rover', status: 'dismissed', reason: 'Fine' }),
    ],
});

describe('script checks', () => {
    test('places quotes exactly or loosely', async () => {
        const { window } = await loadChecks(ANSWER());
        const at = SCRIPT.indexOf('whole room');
        assert.equal(JSON.stringify(window.placeFinding(SCRIPT, 'whole room')), JSON.stringify({ from: at, to: at + 10 }));
        const loose = window.placeFinding(SCRIPT, 'has no  CAMERA, yet');
        assert.equal(SCRIPT.slice(loose.from, loose.to), 'has **no camera**, yet');
        assert.equal(window.placeFinding(SCRIPT, 'not there'), null);
        assert.equal(window.placeFinding(SCRIPT, ''), null);
        assert.equal(window.placeFinding(SCRIPT, '...'), null);
    });

    test('open findings mark the script in their own colour', async () => {
        const { window } = await loadChecks(ANSWER());
        const marks = window.scriptFindingMarks(SCRIPT);
        assert.deepEqual(marks.map(m => [m.id, m.level]), [[1, 'high'], [2, 'fact']]);
        const html = window.markedLineHtml('yet it drew my whole room', 0, [{ from: 0, to: 3, id: 1, finding: true, level: 'high' }]);
        assert.match(html, /<mark class="finding-mark finding-high" data-finding-id="1">yet<\/mark>/);
    });

    test('the tab lists placed ones in script order, unplaced apart, and the score', async () => {
        const { doc } = await loadChecks(ANSWER());
        const placed = [...doc.querySelectorAll('#checks-list .checks-item')].map(li => li.dataset.findingId);
        assert.deepEqual(placed, ['2', '1']);
        assert.equal(doc.querySelector('#checks-unplaced .checks-item').dataset.findingId, '3');
        assert.equal(doc.getElementById('checks-unplaced-section').hidden, false);
        assert.equal(doc.getElementById('checks-summary').textContent, '3 to deal with, 1 no longer in the script.');
        assert.match(doc.getElementById('checks-impact').textContent, /Revise · 58\/100[\s\S]*Publish waits/);
        assert.equal(doc.getElementById('sidebar-tab-checks').hidden, false);
        assert.equal(doc.getElementById('sheet-checks-count').textContent, '3');
        doc.getElementById('checks-show-closed').checked = true;
        doc.getElementById('checks-show-closed').dispatchEvent(new doc.defaultView.Event('change'));
        assert.match(doc.getElementById('checks-list').textContent, /Dismissed[\s\S]*Why: Fine/);
    });

    test('rewrite selects the line, the suggestion replaces it, dismiss asks why', async () => {
        const { window, doc, requests } = await loadChecks(ANSWER());
        const editor = doc.getElementById('markdown-editor');
        doc.querySelector('[data-finding-id="1"] [data-finding-action="accepted"]').click();
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.equal(editor.value.slice(editor.selectionStart, editor.selectionEnd), 'yet it drew my whole room');
        assert.deepEqual(requests.at(-1), ['PUT', '/api/storyboards/5/findings/1', { status: 'accepted' }]);
        doc.querySelector('[data-finding-id="1"] [data-finding-action="suggestion"]').click();
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.match(editor.value, /yet it mapped my whole room by sound\./);
        assert.deepEqual(requests.at(-1)[2], { status: 'fixed' });
        doc.querySelector('[data-finding-id="2"] [data-finding-action="dismissed"]').click();
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.deepEqual(requests.at(-1)[2], { status: 'dismissed', reason: 'It is how I talk' });
        assert.equal(window.openFindingCount(), 1);
    });

    test('a person lets a Revise through', async () => {
        const { doc, requests } = await loadChecks(ANSWER());
        doc.getElementById('checks-clear-hold').click();
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.deepEqual(requests.at(-1).slice(0, 2), ['POST', '/api/storyboards/5/impact/clear']);
        assert.match(doc.getElementById('checks-impact').textContent, /Let through by kev/);
    });

    test('viewers see no buttons and a failed load says so', async () => {
        const answer = { ...ANSWER(), can_edit: false };
        const { doc, window, flashes } = await loadChecks(answer);
        assert.equal(doc.querySelectorAll('#checks-pane [data-finding-action]').length, 0);
        window.apiRequest = async () => { throw new Error('offline'); };
        await window.loadFindings();
        assert.equal(flashes.length, 1);
    });
});

describe('the Checks list loads when the tab opens', () => {
    test('the page marks the script without the list code, and fetches it for the open tab', async () => {
        const window = await loadPage({
            template: 'storyboard_detail.html',
            url: 'http://localhost/storyboards/5',
            scripts: ['app.js', 'sidebar.js', 'comment_pins.js', 'script_checks.js'],
        });
        const doc = window.document;
        doc.getElementById('markdown-editor').value = SCRIPT;
        window.apiRequest = async () => ANSWER();
        const fetched = () => [...doc.querySelectorAll('script[src]')]
            .filter(s => s.getAttribute('src').startsWith('/static/js/script_checks_pane.js')).length;
        window.wireScriptChecks();
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.ok(window.openFindingCount() > 0);
        assert.ok(window.scriptFindingMarks(SCRIPT).length > 0);
        assert.equal(fetched(), 0, 'not fetched while the tab is shut');
        doc.getElementById('checks-pane').hidden = false;
        window.loadFindings();
        window.loadFindings();
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.equal(fetched(), 1);
        const page = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', '..', 'app', 'templates', 'storyboard_detail.html'), 'utf8');
        assert.ok(!page.includes('script_checks_pane.js'), 'not loaded with the page');
    });
});
