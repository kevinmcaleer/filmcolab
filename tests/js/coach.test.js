// The coach panel (coach.js, epic #636): a script review on the person's own AI account.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { readStaticScript, renderTemplate } = require('./helpers');
const { coachCost, coachSectionAt, coachFindings, coachImpact, coachBarLevel, coachInsertion, coachChatMessages, coachChatMenuHtml } = require('../../app/static/js/coach.js');

const SCRIPT = '// Title: Arm\n\n### Intro\n! TALKING HEAD\nHey everyone, welcome back.\n\n### Parts\n! TOP DOWN\nThe servos use PWM.\n';
const RUBRIC = [{ key: 'hook', name: 'Hook', checks: 'The first 30 seconds' }, { key: 'clarity', name: 'Clarity', checks: 'Plain words' }];
const note = (id, extra) => ({ id, kind: 'review', status: 'open', written_by: 'Stanley', written_source: 'agent', pass_number: 1, ...extra });
const NOTES = [
    note(2, { quote: 'The servos use PWM.', category: 'clarity', severity: 'medium', finding: 'PWM is not explained.', suggestion: 'Each servo listens for a pulse.' }),
    note(1, { quote: 'Hey everyone, welcome back.', category: 'hook', severity: 'high', finding: 'A greeting tells a new viewer nothing.', suggestion: null }),
];
const IMPACT = { verdict: 'revise', overall: 54, advisory: true, written_by: 'Stanley', written_model: 'Claude Sonnet 5.5', summary: 'Open on the arm.',
    created_at: new Date().toISOString(), dimensions: [{ name: 'Hook', score: 4, weight: 3 }, { name: 'Clarity', score: 8, weight: 2 }] };
const info = (extra) => ({ available: true, can_review: true, connected: true, rubric: RUBRIC, rules: ['Always show the finished build first', 'Never open with a greeting'], own_rules: true, learnings: false, last_review: null,
    model: 'sonnet', model_label: 'Claude Sonnet 5.5', estimate_microdollars: 36000,
    models: [{ id: 'opus', label: 'Claude Opus 5.5' }, { id: 'sonnet', label: 'Claude Sonnet 5.5' }], ...extra });
const tick = () => new Promise(r => setTimeout(r, 0));

// The panel with the script checks it builds on; `answers` maps "METHOD path-ending" to a reply
function loadPanel(answers, { findings = [], impact = null } = {}) {
    const dom = new JSDOM(`<div class="editor-content"><aside id="coach-panel"><div id="coach-body"></div>
        <form id="coach-chat-form" hidden><textarea id="coach-chat-input"></textarea><ul id="coach-chat-menu"></ul><button type="submit" id="coach-chat-send">Send</button></form></aside>
        <textarea id="markdown-editor"></textarea></div>`, { url: 'http://localhost/storyboards/7', runScripts: 'dangerously' });
    const { window } = dom;
    const requests = [];
    window.document.getElementById('markdown-editor').value = SCRIPT;
    window.apiRequest = async (endpoint, options = {}) => {
        const method = options.method || 'GET';
        requests.push([method, endpoint, options.body ? JSON.parse(options.body) : null]);
        const key = Object.keys(answers).find(each => each.startsWith(`${method} `) && endpoint.endsWith(each.split(' ')[1]));
        const answer = answers[key];
        if (answer instanceof Error) throw answer;
        return typeof answer === 'function' ? answer() : answer;
    };
    window.formatRelativeTime = () => 'just now';
    window.showFlashMessage = () => {};
    for (const name of ['script_checks.js', 'script_checks_pane.js', 'coach.js']) {
        const element = window.document.createElement('script');
        element.textContent = readStaticScript(name).replace('document.addEventListener(\'DOMContentLoaded\', wireScriptChecks);', '');
        window.document.body.appendChild(element);
    }
    window.eval(`checksState.findings = ${JSON.stringify(findings)}; checksState.impact = ${JSON.stringify(impact)}; checksState.canEdit = true;
        renderFindings = () => {}; loadChecksPane = async () => {};`);
    return { window, document: window.document, requests, body: window.document.getElementById('coach-body') };
}

describe('the rules', () => {
    test('costs', () => {
        assert.equal(coachCost(36000), 'About $0.04');
        assert.equal(coachCost(900), 'Less than $0.01');
    });

    test('the section a place is under', () => {
        assert.equal(coachSectionAt(SCRIPT, SCRIPT.indexOf('Hey everyone')), 'Intro');
        assert.equal(coachSectionAt(SCRIPT, SCRIPT.indexOf('The servos')), 'Parts');
        assert.equal(coachSectionAt(SCRIPT, 3), '');
    });

    test('only the coach\'s open notes and its own score', () => {
        const all = [...NOTES, note(3, { status: 'fixed' }), note(4, { written_by: 'Pipeline' }), note(5, { kind: 'fact_check' }),
            note(6, { written_source: 'assistant' }),
            note(7, { written_by: 'Coach' })];
        // A review signed Coach, from before the name, still counts
        assert.deepEqual(coachFindings(all).map(f => f.id), [2, 1, 7]);
        assert.equal(coachImpact(IMPACT), IMPACT);
        assert.equal(coachImpact({ ...IMPACT, written_by: 'Pipeline', advisory: false }), null);
        assert.equal(coachImpact(null), null);
        assert.deepEqual([3, 5, 6.9, 7, 10].map(coachBarLevel), ['low', 'mid', 'mid', 'good', 'good']);
    });
});

describe('the panel', () => {
    test('with no AI connected it points at the profile', async () => {
        const { window, body } = loadPanel({ 'GET /coach': info({ connected: false }) });
        window.initCoachPanel();
        await tick();
        assert.match(body.textContent, /Connect an AI to use the AI coach/);
        assert.equal(body.querySelector('a.btn-primary').getAttribute('href'), '/profile#ai-coach');
        assert.equal(body.querySelector('[data-coach-action="review"]'), null);
    });

    test('says so when the server has no master key', async () => {
        const { window, body } = loadPanel({ 'GET /coach': info({ connected: false, available: false }) });
        window.initCoachPanel();
        await tick();
        assert.match(body.textContent, /isn't set up on this server/);
    });

    test('before a review it names the model and the likely cost', async () => {
        const { window, body, requests } = loadPanel({ 'GET /coach': info() });
        window.initCoachPanel();
        await tick();
        assert.deepEqual(requests[0], ['GET', '/api/storyboards/7/coach', null]);
        assert.match(body.textContent, /About \$0\.04 with Claude Sonnet 5\.5, on your own account/);
        assert.deepEqual([...body.querySelectorAll('.coach-chips li')].map(li => li.textContent), ['Hook', 'Clarity', '2 rules of yours']);
        assert.equal(body.querySelectorAll('.btn-primary').length, 1);
    });

    test('a viewer is told who can ask', async () => {
        const { window, body } = loadPanel({ 'GET /coach': info({ can_review: false, connected: false }) });
        window.initCoachPanel();
        await tick();
        assert.match(body.textContent, /Only people who can edit/);
        assert.equal(body.querySelector('[data-coach-action="review"]'), null);
    });

    test('a review fills the panel with notes in script order', async () => {
        const reviewed = { findings: NOTES, counts: {}, impact: IMPACT, can_edit: true, last_review: { script_changed: false } };
        const { window, body, requests } = loadPanel({ 'GET /coach': info(), 'POST /coach/review': reviewed });
        window.initCoachPanel();
        await tick();
        body.querySelector('[data-coach-action="review"]').click();
        assert.match(body.textContent, /Reading your script/);
        assert.equal(body.querySelector('[data-coach-action="review"]').disabled, true);
        await tick();
        await tick();
        assert.deepEqual(requests[1], ['POST', '/api/storyboards/7/coach/review', null]);
        assert.match(body.querySelector('.coach-verdict-line').textContent, /Revise · 54\s+2 notes left/);
        const cards = [...body.querySelectorAll('.coach-note')];
        assert.deepEqual(cards.map(card => card.dataset.coachFinding), ['1', '2']);
        assert.match(cards[0].textContent, /Hook\s+Fix first\s+Intro/);
        assert.match(cards[1].textContent, /Clarity\s+Worth fixing\s+Parts/);
        assert.deepEqual([...cards[0].querySelectorAll('.coach-actions button')].map(b => b.textContent), ['Rewrite it myself', 'Dismiss']);
        assert.deepEqual([...cards[1].querySelectorAll('.coach-actions button')].map(b => b.textContent), ['Use this', 'Rewrite it myself', 'Dismiss']);
        assert.deepEqual([...body.querySelectorAll('.coach-bar')].map(bar => [bar.value, bar.className]),
            [[4, 'coach-bar coach-bar-low'], [8, 'coach-bar coach-bar-good']]);
        assert.equal(body.querySelector('.coach-stale'), null);
    });

    test('a failed review says why and can be tried again', async () => {
        const { window, body } = loadPanel({ 'GET /coach': info(),
            'POST /coach/review': new Error("You've reached your monthly AI limit. Raise it on your profile to carry on.") });
        window.initCoachPanel();
        await tick();
        body.querySelector('[data-coach-action="review"]').click();
        await tick();
        await tick();
        assert.match(body.querySelector('.coach-failed').textContent, /monthly AI limit/);
        assert.equal(body.querySelector('[data-coach-action="review"]').disabled, false);
    });

    test('a changed script is flagged, and a click on a note scrolls to its line and selects it', async () => {
        const { window, document, body } = loadPanel({ 'GET /coach': info({ last_review: { script_changed: true } }) },
            { findings: NOTES, impact: IMPACT });
        window.initCoachPanel();
        await tick();
        assert.match(body.querySelector('.coach-stale').textContent, /The script changed since this review/);
        const scrolled = [];
        window.scrollEditorToLine = (_, line) => scrolled.push(line);
        body.querySelector('[data-coach-finding="2"] .coach-note-text').click();
        // The script scrolls to the note's line, the way the outline does
        assert.deepEqual(scrolled, [8]);
        const editor = document.getElementById('markdown-editor');
        assert.equal(editor.value.slice(editor.selectionStart, editor.selectionEnd), 'The servos use PWM.');
        assert.ok(body.querySelector('[data-coach-finding="2"]').classList.contains('active'));
    });

    test('Use this writes the fix into the script and closes the note; Dismiss closes it', async () => {
        const { window, document, body, requests } = loadPanel({
            'GET /coach': info(),
            'PUT /findings/2': () => ({ ...NOTES[0], status: 'fixed' }),
            'PUT /findings/1': () => ({ ...NOTES[1], status: 'dismissed' }),
        }, { findings: NOTES, impact: IMPACT });
        window.initCoachPanel();
        await tick();
        body.querySelector('[data-coach-finding="2"] [data-coach-action="use"]').click();
        await tick();
        await tick();
        assert.ok(document.getElementById('markdown-editor').value.includes('Each servo listens for a pulse.'));
        assert.deepEqual(requests[1], ['PUT', '/api/storyboards/7/findings/2', { status: 'fixed' }]);
        assert.equal(body.querySelectorAll('.coach-note').length, 1);
        body.querySelector('[data-coach-finding="1"] [data-coach-action="dismiss"]').click();
        await tick();
        await tick();
        assert.deepEqual(requests[2], ['PUT', '/api/storyboards/7/findings/1', { status: 'dismissed' }]);
        assert.match(body.textContent, /Every note is dealt with/);
    });

    test('showCoachNote opens on one note for the script menu, and says when it has no card', async () => {
        const { window, document, body } = loadPanel({ 'GET /coach': info() }, { findings: NOTES, impact: IMPACT });
        window.Element.prototype.scrollIntoView = () => {};
        await window.initCoachPanel();
        assert.equal(window.showCoachNote(1), true);
        const card = body.querySelector('[data-coach-finding="1"]');
        assert.ok(card.classList.contains('active'));
        assert.equal(document.activeElement, card);
        assert.equal(window.showCoachNote(99), false);
    });
});

describe('what Stanley looks for (issue #627)', () => {
    test('the intro links to the rubric and the rules', async () => {
        const { window, body } = loadPanel({ 'GET /coach': info() });
        window.Element.prototype.scrollIntoView = () => {};
        await window.initCoachPanel();
        body.querySelector('.coach-link[data-coach-action="rubric"]').click();
        assert.match(body.textContent, /What Stanley looks for/);
        assert.deepEqual([...body.querySelectorAll('.coach-rubric-item b')].map(b => b.textContent), ['Hook', 'Clarity']);
        assert.match(body.querySelector('#coach-rubric-hook').textContent, /The first 30 seconds/);
        assert.deepEqual([...body.querySelectorAll('.coach-rule-list li')].map(li => li.textContent),
            ['Always show the finished build first', 'Never open with a greeting']);
        assert.equal(body.querySelector('a[href="/profile#channel-profile"]').textContent, 'Edit your rules');
        body.querySelector('[data-coach-action="show-review"]').click();
        assert.match(body.textContent, /Review my script/);
        body.querySelector('.coach-chips [data-coach-item="rules"]').click();
        assert.ok(body.querySelector('#coach-rubric-rules').classList.contains('active'));
    });

    test('a note\'s chip opens its rubric item, and a note from a rule names the rule', async () => {
        const notes = [NOTES[0], { ...NOTES[1], rule: 'Never open with a greeting' }];
        const { window, document, body } = loadPanel({ 'GET /coach': info() }, { findings: notes, impact: IMPACT });
        window.Element.prototype.scrollIntoView = () => {};
        await window.initCoachPanel();
        const rule = body.querySelector('[data-coach-finding="1"] .coach-rule');
        assert.equal(rule.textContent.trim(), 'Your rule: Never open with a greeting');
        assert.equal(body.querySelector('[data-coach-finding="2"] .coach-rule'), null);
        body.querySelector('[data-coach-finding="1"] .coach-chip').click();
        const item = body.querySelector('#coach-rubric-hook');
        assert.ok(item.classList.contains('active'));
        assert.equal(document.activeElement, item);
        assert.ok(!body.querySelector('#coach-rubric-clarity').classList.contains('active'));
        body.querySelector('[data-coach-action="show-review"]').click();
        body.querySelector('[data-coach-finding="1"] .coach-rule').click();
        assert.ok(body.querySelector('#coach-rubric-rules').classList.contains('active'));
    });

    test('someone else\'s project shows its owner\'s rules, without an edit link', async () => {
        const { window, body } = loadPanel({ 'GET /coach': info({ rules: [], own_rules: false, learnings: true }) });
        await window.initCoachPanel();
        body.querySelector('.coach-link[data-coach-action="rubric"]').click();
        assert.match(body.textContent, /The owner of this project has no rules yet/);
        assert.equal(body.querySelector('a[href="/profile#channel-profile"]'), null);
        assert.match(body.querySelector('.coach-learnings').textContent, /learnings from published videos/);
    });
});

describe('the project page', () => {
    test('has the button and the panel shell, and fetches the code only when asked', () => {
        const html = renderTemplate('storyboard_detail.html', {});
        assert.match(html, /id="coach-toggle"[^>]*aria-controls="coach-panel"[^>]*><i class="fc-icon-ai" aria-hidden="true"><\/i> AI coach</);
        assert.match(html, /id="coach-panel-title"[^>]*>AI coach</);
        assert.match(html, /<aside id="coach-panel"[^>]*hidden>/);
        assert.ok(!/<script[^>]*coach\.js/.test(html), 'the coach is not a script tag on the page');
        const outline = fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'static', 'js', 'script_outline.js'), 'utf8');
        assert.match(outline, /fetchPanelFiles\(files\)/);
        // The right-click menu is fetched on the first right-click, the same way
        assert.ok(!/<script[^>]*script_menu\.js/.test(html));
        assert.match(outline, /fetchPanelFiles\(\['script_menu\.css', 'script_menu\.js'\]\)/);
    });
});

describe('talking to the coach', () => {
    test('new lines go after the caret\'s line, a blank line either side', () => {
        const text = 'One\nTwo\n\nThree';
        assert.deepEqual(coachInsertion(text, 1, 'New'), { at: 3, text: '\n\nNew\n' });
        assert.equal((({ at, text: add }) => text.slice(0, at) + add + text.slice(at))(coachInsertion(text, 5, 'New')),
            'One\nTwo\n\nNew\n\nThree');
        assert.deepEqual(coachInsertion(text, text.length, '\nNew\n'), { at: text.length, text: '\n\nNew\n' });
        assert.deepEqual(coachInsertion('', 0, 'New'), { at: 0, text: 'New\n' });
        assert.deepEqual(coachInsertion('A\n\n\nB', 3, 'New'), { at: 3, text: 'New\n' });
    });

    test('the coach\'s script text goes back with its answer', () => {
        assert.deepEqual(coachChatMessages([{ role: 'you', text: 'Hi', selection: 'x' }, { role: 'coach', text: 'Try this', script: 'Line', model: 'M' }]),
            [{ role: 'you', text: 'Hi' }, { role: 'coach', text: 'Try this\n(Script text you offered:\nLine)' }]);
    });

    function sendFrom(document, window, words) {
        document.getElementById('coach-chat-input').value = words;
        document.getElementById('coach-chat-form').dispatchEvent(new window.Event('submit', { cancelable: true }));
    }

    test('the box shows only to someone who can run the coach', async () => {
        for (const [extra, shown] of [[{}, true], [{ connected: false }, false], [{ can_review: false }, false], [{ available: false }, false]]) {
            const { window, document } = loadPanel({ 'GET /coach': info(extra) });
            window.initCoachPanel();
            await tick();
            assert.equal(document.getElementById('coach-chat-form').hidden, !shown, JSON.stringify(extra));
        }
    });

    test('a message is answered in the panel with lines to add', async () => {
        const reply = { answer: 'Here is a cold open.', script: '### Cold open\n! CLOSE UP\nThe arm draws a circle.', model_label: 'Claude Sonnet 5.5' };
        const { window, document, body, requests } = loadPanel({ 'GET /coach': info(), 'POST /coach/chat': reply });
        window.initCoachPanel();
        await tick();
        const editor = document.getElementById('markdown-editor');
        editor.setSelectionRange(SCRIPT.indexOf('The servos'), SCRIPT.indexOf('The servos') + 10);
        sendFrom(document, window, 'Write me a cold open');
        assert.equal(document.getElementById('coach-chat-input').value, '');
        assert.match(body.textContent, /Stanley is writing/);
        assert.match(body.querySelector('.coach-msg-you').textContent, /The servos\s+Write me a cold open/);
        await tick();
        await tick();
        assert.deepEqual(requests[1], ['POST', '/api/storyboards/7/coach/chat', {
            messages: [{ role: 'you', text: 'Write me a cold open' }], section: 'Parts', selection: 'The servos' }]);
        const answer = body.querySelector('.coach-msg-coach');
        assert.match(answer.textContent, /Here is a cold open\.\s+### Cold open/);
        assert.deepEqual([...answer.querySelectorAll('button')].map(b => b.textContent), ['Add to the script', 'Copy']);
        assert.equal(JSON.parse(window.sessionStorage.getItem('filmcolab:coach-chat:7')).length, 2);

        editor.setSelectionRange(SCRIPT.indexOf('welcome'), SCRIPT.indexOf('welcome'));
        answer.querySelector('[data-coach-action="insert"]').click();
        assert.match(editor.value, /Hey everyone, welcome back\.\n\n### Cold open\n! CLOSE UP\nThe arm draws a circle\.\n\n### Parts/);
        assert.equal(body.querySelector('[data-coach-action="insert"]').textContent, 'Add it again');
    });

    test('the review is a click away, and the chat comes back after a reload', async () => {
        const { window, document, body } = loadPanel({ 'GET /coach': info(), 'POST /coach/chat': { answer: 'Yes.', script: '', model_label: 'M' } });
        window.initCoachPanel();
        await tick();
        sendFrom(document, window, 'Is the intro too long?');
        await tick();
        await tick();
        assert.equal(body.querySelector('.coach-script'), null);
        body.querySelector('[data-coach-action="show-review"]').click();
        assert.match(body.textContent, /Get a review of this script/);
        assert.match(body.querySelector('[data-coach-action="show-chat"]').textContent, /Back to your chat \(2 messages\)/);
        body.querySelector('[data-coach-action="show-chat"]').click();
        assert.equal(body.querySelectorAll('.coach-msg').length, 2);
        document.querySelector('#coach-chat-menu [data-coach-action="clear-chat"]').click();
        assert.match(body.textContent, /Get a review of this script/);
        assert.equal(window.sessionStorage.getItem('filmcolab:coach-chat:7'), '[]');
    });

    test('a failed message says why', async () => {
        const { window, document, body } = loadPanel({ 'GET /coach': info(),
            'POST /coach/chat': new Error('Too many requests. Wait a minute and try again.') });
        window.initCoachPanel();
        await tick();
        sendFrom(document, window, 'Hello');
        await tick();
        await tick();
        assert.match(body.querySelector('.coach-failed').textContent, /Too many requests/);
        assert.equal(document.getElementById('coach-chat-send').disabled, false);
    });
});

describe('the menu above Send', () => {
    test('picks the model, clears the chat and links to the settings', async () => {
        let model = 'sonnet';
        const { window, document, requests } = loadPanel({ 'GET /coach': () => info({ model }),
            'PUT /settings': () => { model = 'opus'; return {}; } });
        window.initCoachPanel();
        await tick();
        const menu = document.getElementById('coach-chat-menu');
        const ticked = () => [...menu.querySelectorAll('[role="menuitemradio"]')].map(item => `${item.textContent.trim()} ${item.getAttribute('aria-checked')}`);
        assert.deepEqual(ticked(), ['Claude Opus 5.5 false', 'Claude Sonnet 5.5 true']);
        assert.equal(menu.querySelector('[data-coach-action="clear-chat"]').disabled, true);
        assert.equal(menu.querySelector('a').getAttribute('href'), '/profile#ai-coach');
        menu.querySelector('[data-coach-model="opus"]').click();
        await tick();
        await tick();
        assert.deepEqual(requests[1], ['PUT', '/api/me/ai/settings', { deep_model: 'opus' }]);
        assert.deepEqual(ticked(), ['Claude Opus 5.5 true', 'Claude Sonnet 5.5 false']);
    });

    test('with no models offered there is no model list', () => {
        const html = coachChatMenuHtml({ model: 'a', models: [] }, 0);
        assert.doesNotMatch(html, /Model for Stanley/);
    });
});
