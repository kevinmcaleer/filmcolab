// AI coach on the profile page (issues #158, #160, #624, #625)
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, fakeBootstrap } = require('./helpers');
const { aiMoney, aiModelOption, aiCallsText, aiUsageText } = require('../../app/static/js/ai_settings.js');

const SECRET = 'sk-test-0123456789abcdefWXYZ';
const MODELS = [
    { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', input: 2, output: 10 },
    { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', input: 0.1, output: 0.5 },
];

function account({ key = null, available = true } = {}) {
    return {
        available,
        providers: [
            { provider: 'openrouter', label: 'OpenRouter', key: null },
            { provider: 'anthropic', label: 'Anthropic', key },
            { provider: 'openai', label: 'OpenAI', key: null },
            { provider: 'gemini', label: 'Google Gemini', key: null },
        ],
        settings: key
            ? { provider: 'anthropic', deep_model: 'claude-sonnet-5-5', quick_model: 'claude-haiku-5-5', monthly_cap_cents: 500, tone: 'direct', models: MODELS }
            : { provider: null, deep_model: null, quick_model: null, monthly_cap_cents: 500, tone: 'direct', models: [] },
        usage: { spent_microdollars: key ? 420000 : 0, calls: key ? { script_review: 9 } : {} },
    };
}

const KEY = { provider: 'anthropic', label: 'Anthropic', last4: 'WXYZ', created_at: '2026-12-02T10:00:00Z', last_used_at: null, last_used_for: null };
const tick = () => new Promise(r => setTimeout(r, 0));

async function loadProfile(start = account()) {
    const window = await loadPage({
        template: 'profile.html',
        url: 'http://localhost/profile',
        scripts: ['app.js', 'dialogs.js', 'ai_settings.js'],
        setup: (w) => w.localStorage.setItem('auth_token', 'test-token'),
    });
    const requests = [];
    const flashes = [];
    const state = { current: start, fail: null, went: null };
    window.bootstrap = fakeBootstrap(window);
    window.showFlashMessage = (message, type) => flashes.push([type, message]);
    window.apiRequest = async (endpoint, options = {}) => {
        const method = options.method || 'GET';
        const body = options.body ? JSON.parse(options.body) : null;
        requests.push([method, endpoint, body]);
        if (state.fail) throw new Error(state.fail);
        if (endpoint.endsWith('/openrouter/start')) return { url: 'https://openrouter.ai/auth?code_challenge=abc' };
        if (method === 'PUT' && endpoint.includes('/keys/')) state.current = account({ key: KEY });
        if (method === 'DELETE') state.current = account();
        if (endpoint.endsWith('/settings')) state.current = { ...state.current, settings: { ...state.current.settings, ...body } };
        return state.current;
    };
    window.initAiSettings();
    await tick();
    return { window, document: window.document, requests, flashes, state };
}

describe('money and wording', () => {
    test('costs read as money', () => {
        assert.equal(aiMoney(36000), '$0.04');
        assert.equal(aiMoney(450), 'under $0.01');
        assert.equal(aiMoney(0), '$0.00');
        assert.equal(aiModelOption(MODELS[0], { input: 3000, output: 3000 }, 'a review'), 'Claude Sonnet 5.5, about $0.04 a review');
        assert.equal(aiModelOption(MODELS[1], { input: 1500, output: 300 }, 'a question'), 'Claude Haiku 5.5, under $0.01 a question');
    });

    test('this month', () => {
        assert.equal(aiCallsText({ script_review: 1, ask: 3 }), '1 review, 3 questions');
        assert.equal(aiUsageText({ spent_microdollars: 420000, calls: { script_review: 9 } }, 500), '$0.42 of $5.00 · 9 reviews');
        assert.equal(aiUsageText({ spent_microdollars: 0, calls: {} }, 500), '$0.00 of $5.00 · nothing run yet');
    });
});

describe('the AI coach section', () => {
    test('with nothing connected it offers OpenRouter and a key for each provider', async () => {
        const { document, requests } = await loadProfile();
        assert.deepEqual(requests[0], ['GET', '/api/me/ai', null]);
        assert.equal(document.getElementById('ai-on').hidden, false);
        assert.equal(document.getElementById('ai-off').hidden, true);
        assert.equal(document.querySelectorAll('#ai-connections .ai-row').length, 4);
        assert.ok(document.querySelector('[data-ai-connect]'));
        assert.equal(document.querySelectorAll('[data-ai-add]').length, 3);
        assert.equal(document.getElementById('ai-settings-form').hidden, true);
    });

    test('says so when the server has no master key', async () => {
        const { document } = await loadProfile(account({ available: false }));
        assert.equal(document.getElementById('ai-off').hidden, false);
        assert.equal(document.getElementById('ai-on').hidden, true);
    });

    test('a key is sent once with the password and then cleared from the page', async () => {
        const { document, requests, flashes } = await loadProfile();
        document.querySelector('[data-ai-add="anthropic"]').click();
        const form = document.getElementById('ai-key-form');
        assert.equal(form.hidden, false);
        assert.equal(document.getElementById('ai-key-title').textContent, 'Add an Anthropic key');
        assert.equal(document.getElementById('ai-key-value').type, 'password');
        document.getElementById('ai-key-value').value = SECRET;
        document.getElementById('ai-key-password').value = 'hunter22';
        form.dispatchEvent(new window_Event(document, 'submit'));
        await tick();
        assert.deepEqual(requests[1], ['PUT', '/api/me/ai/keys/anthropic', { key: SECRET, password: 'hunter22' }]);
        assert.equal(document.getElementById('ai-key-value').value, '');
        assert.equal(document.getElementById('ai-key-password').value, '');
        assert.equal(form.hidden, true);
        assert.ok(!document.documentElement.innerHTML.includes(SECRET));
        assert.equal(flashes[0][0], 'success');
        const row = document.querySelector('[data-ai-provider="anthropic"]');
        assert.match(row.textContent, /In use/);
        assert.match(row.textContent, /Key ending WXYZ/);
        assert.match(row.textContent, /never used/);
        assert.equal(document.getElementById('ai-settings-form').hidden, false);
    });

    test('a refused key says why and still leaves nothing in the fields', async () => {
        const { document, state, flashes } = await loadProfile();
        document.querySelector('[data-ai-add="openai"]').click();
        document.getElementById('ai-key-value').value = SECRET;
        document.getElementById('ai-key-password').value = 'wrong';
        state.fail = "That password isn't right. Try again.";
        document.getElementById('ai-key-form').dispatchEvent(new window_Event(document, 'submit'));
        await tick();
        assert.deepEqual(flashes[0], ['danger', "That password isn't right. Try again."]);
        assert.equal(document.getElementById('ai-key-value').value, '');
        assert.equal(document.getElementById('ai-key-form').hidden, false);
    });

    test('choices save as they change, and the month reads in money', async () => {
        const { document, requests } = await loadProfile(account({ key: KEY }));
        const deep = document.getElementById('ai-deep-model');
        assert.equal(deep.options[0].textContent, 'Claude Sonnet 5.5, about $0.04 a review');
        assert.equal(document.getElementById('ai-tone-direct').checked, true);
        assert.equal(document.getElementById('ai-cap').value, '5.00');
        assert.equal(document.getElementById('ai-usage-text').textContent, '$0.42 of $5.00 · 9 reviews');
        assert.equal(document.getElementById('ai-usage-bar').value, 8);
        deep.value = 'claude-haiku-5-5';
        deep.dispatchEvent(new window_Event(document, 'change'));
        await tick();
        assert.deepEqual(requests[1], ['PUT', '/api/me/ai/settings', { deep_model: 'claude-haiku-5-5' }]);
        assert.equal(document.getElementById('ai-settings-status').textContent, 'Saved to your account.');
        const gentle = document.getElementById('ai-tone-gentle');
        gentle.checked = true;
        gentle.dispatchEvent(new window_Event(document, 'change'));
        const cap = document.getElementById('ai-cap');
        cap.value = '12.5';
        cap.dispatchEvent(new window_Event(document, 'change'));
        cap.value = '-3';
        cap.dispatchEvent(new window_Event(document, 'change'));
        await tick();
        assert.deepEqual(requests.slice(2), [['PUT', '/api/me/ai/settings', { tone: 'gentle' }],
            ['PUT', '/api/me/ai/settings', { monthly_cap_cents: 1250 }]]);
    });

    test('removing a key asks first', async () => {
        const { document, requests } = await loadProfile(account({ key: KEY }));
        document.querySelector('[data-ai-remove="anthropic"]').click();
        await tick();
        assert.equal(requests.length, 1);
        assert.match(document.getElementById('app-dialog-title').textContent, /Remove the Anthropic key/);
        document.getElementById('app-dialog-confirm').closest('form').dispatchEvent(new window_Event(document, 'submit'));
        await tick();
        assert.deepEqual(requests[1], ['DELETE', '/api/me/ai/keys/anthropic', null]);
        assert.equal(document.querySelectorAll('[data-ai-remove]').length, 0);
    });

    test('connecting OpenRouter asks for the password in a hidden field', async () => {
        const { window, document, requests } = await loadProfile();
        document.querySelector('[data-ai-connect]').click();
        await tick();
        const input = document.getElementById('app-dialog-input');
        assert.equal(input.type, 'password');
        input.value = 'hunter22';
        // jsdom cannot leave the page, so the call is all there is to see
        input.closest('form').dispatchEvent(new window_Event(document, 'submit'));
        await tick();
        assert.deepEqual(requests[1], ['POST', '/api/me/ai/openrouter/start', { password: 'hunter22' }]);
        // The next plain question gets a plain field back
        const asked = window.askText({ title: 'Name', label: 'Name' });
        assert.equal(input.type, 'text');
        input.closest('.modal').querySelector('[data-bs-dismiss="modal"]').click();
        assert.equal(await asked, null);
    });
});

describe('the page OpenRouter sends you back to', () => {
    async function loadReturn(search, answer) {
        const window = await loadPage({
            template: 'openrouter_return.html',
            url: `http://localhost/profile/openrouter${search}`,
            scripts: ['app.js', 'ai_settings.js'],
            setup: (w) => w.localStorage.setItem('auth_token', 'test-token'),
        });
        const requests = [];
        window.apiRequest = async (endpoint, options = {}) => {
            requests.push([options.method, endpoint, JSON.parse(options.body)]);
            return answer();
        };
        await window.finishOpenRouter();
        return { window, document: window.document, requests };
    }

    test('trades the code and takes it out of the address', async () => {
        const { window, requests } = await loadReturn('?code=one-time', () => ({}));
        assert.deepEqual(requests, [['POST', '/api/me/ai/openrouter/finish', { code: 'one-time' }]]);
        assert.equal(window.location.search, '');
    });

    test('says what to do when there is no code or the exchange fails', async () => {
        const none = await loadReturn('', () => ({}));
        assert.equal(none.requests.length, 0);
        assert.equal(none.document.getElementById('openrouter-failed').hidden, false);
        const failed = await loadReturn('?code=old', () => { throw new Error("OpenRouter didn't hand over a key. Start again from your profile."); });
        assert.match(failed.document.getElementById('openrouter-failed-text').textContent, /Start again from your profile/);
        assert.equal(failed.document.getElementById('openrouter-working').hidden, true);
    });
});

// An event of the page's own window, as a browser would send it
function window_Event(document, type) {
    return new document.defaultView.Event(type, { bubbles: true, cancelable: true });
}
