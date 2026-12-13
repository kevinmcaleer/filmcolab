const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, settle } = require('./helpers');

const USER = {
    username: 'kev', email: 'kev@example.com', full_name: 'Kev', is_active: true, is_verified: false,
    created_at: '2026-10-01T10:00:00Z', account: { account_type: 'free' },
};

async function loadAccountPage(template, user = USER) {
    const flashes = [];
    const window = await loadPage({
        template,
        url: `http://localhost/${template.replace('.html', '')}`,
        scripts: ['app.js', 'api_tokens.js', 'account.js'],
        setup: (w) => w.localStorage.setItem('auth_token', 'test-token'),
    });
    window.showFlashMessage = (message, type) => flashes.push([type, message]);
    window.apiRequest = async () => user;
    return { window, document: window.document, flashes };
}

async function loadAuthPage(template, respond) {
    const requests = [];
    const flashes = [];
    const window = await loadPage({
        template,
        url: 'http://localhost/account-form',
        scripts: ['app.js', 'auth.js'],
        stubs: {
            fetch: async (url, options) => {
                requests.push([url, JSON.parse(options.body)]);
                return respond();
            },
        },
    });
    window.showFlashMessage = (message, type) => flashes.push([type, message]);
    const submit = async (form) => {
        form.dispatchEvent(new window.Event('submit', { cancelable: true }));
        await settle();
    };
    return { window, document: window.document, requests, flashes, submit };
}

const errorOf = (input) => input.ownerDocument.getElementById(`${input.id}-error`)?.textContent;

describe('Log in form', () => {
    test('an empty field is marked and the form is not sent', async () => {
        const { document, requests, submit } = await loadAuthPage('login.html');
        const form = document.getElementById('login-form');
        form.elements.username.value = 'kev';
        await submit(form);

        assert.equal(requests.length, 0);
        assert.equal(form.elements.username.getAttribute('aria-invalid'), null);
        assert.equal(form.elements.password.getAttribute('aria-invalid'), 'true');
        assert.equal(errorOf(form.elements.password), 'Enter your password.');
        assert.equal(form.elements.password.getAttribute('aria-describedby'), 'password-error');
        assert.equal(document.activeElement, form.elements.password);
    });

    test('a wrong password is said under the password field, not in a toast', async () => {
        const { document, flashes, submit } = await loadAuthPage('login.html',
            () => ({ ok: false, status: 401, json: async () => ({ detail: 'Incorrect username or password' }) }));
        const form = document.getElementById('login-form');
        form.elements.username.value = 'kev';
        form.elements.password.value = 'wrong-password';
        await submit(form);

        assert.match(errorOf(form.elements.password), /don't match/);
        assert.deepEqual(flashes, []);
    });

    test('an error clears when the form is sent again', async () => {
        const { document, submit } = await loadAuthPage('login.html',
            () => ({ ok: false, status: 401, json: async () => ({}) }));
        const form = document.getElementById('login-form');
        await submit(form);
        assert.equal(errorOf(form.elements.username), 'Enter your username.');

        form.elements.username.value = 'kev';
        form.elements.password.value = 'secret-password';
        await submit(form);
        assert.equal(errorOf(form.elements.username), undefined);
        assert.equal(form.elements.username.getAttribute('aria-invalid'), null);
    });
});

describe('Create account form', () => {
    const fill = (form, values) => {
        for (const [name, value] of Object.entries(values)) form.elements[name].value = value;
    };
    const VALID = { email: 'kev@example.com', username: 'kev', password: 'long-enough', confirm_password: 'long-enough' };

    test('passwords that differ are said under the second one', async () => {
        const { document, requests, submit } = await loadAuthPage('register.html');
        const form = document.getElementById('register-form');
        fill(form, { ...VALID, confirm_password: 'something-else' });
        await submit(form);

        assert.equal(requests.length, 0);
        assert.match(errorOf(form.elements.confirm_password), /don't match/);
        // The hint stays linked to the password field alongside any error
        assert.equal(form.elements.password.getAttribute('aria-describedby'), 'password-hint');
    });

    test('a short password keeps its hint and gains an error', async () => {
        const { document, submit } = await loadAuthPage('register.html');
        const form = document.getElementById('register-form');
        fill(form, { ...VALID, password: 'short', confirm_password: 'short' });
        await submit(form);

        assert.equal(errorOf(form.elements.password), 'Use at least 8 characters.');
        assert.equal(form.elements.password.getAttribute('aria-describedby'), 'password-hint password-error');
        // The error sits under the hint, inside the field
        assert.equal(form.elements.password.closest('.form-field').lastElementChild.id, 'password-error');
    });

    test('a taken username from the server is said under the username', async () => {
        const { document, requests, flashes, submit } = await loadAuthPage('register.html',
            () => ({ ok: false, status: 400, json: async () => ({ detail: 'Username already taken' }) }));
        const form = document.getElementById('register-form');
        fill(form, VALID);
        await submit(form);

        assert.deepEqual(requests[0][1], { email: 'kev@example.com', username: 'kev', password: 'long-enough' });
        assert.match(errorOf(form.elements.username), /taken/);
        assert.deepEqual(flashes, []);
    });
});

describe('Creating an account signs you in (#320)', () => {
    test('the token from the server is kept and the first video comes next', async () => {
        const { window, document, submit } = await loadAuthPage('register.html',
            () => ({ ok: true, status: 201, json: async () => ({ username: 'kev', access_token: 'new-token', token_type: 'bearer' }) }));
        const form = document.getElementById('register-form');
        for (const [name, value] of Object.entries({ email: 'kev@example.com', username: 'kev', password: 'long-enough', confirm_password: 'long-enough' })) {
            form.elements[name].value = value;
        }
        await submit(form);
        assert.equal(window.localStorage.getItem('auth_token'), 'new-token');
        assert.equal(window.pathAfterRegister(''), '/welcome');
        assert.equal(window.pathAfterRegister('?next=/invite/abc'), '/invite/abc');
        assert.equal(window.pathAfterRegister('?next=https://evil.example'), '/welcome');
    });
});

const TEMPLATES = [
    { key: 'tutorial', name: 'Tutorial', description: "Hook, what you'll learn, steps, recap. About 8m.", mine: false },
    { key: 'short', name: 'Short', description: 'Hook, one idea, call to action. Under 60s.', mine: false },
];

describe('Welcome page (#320)', () => {
    async function loadWelcome(existing = []) {
        const requests = [];
        const window = await loadPage({
            template: 'welcome.html',
            url: 'http://localhost/welcome',
            scripts: ['app.js'],
            setup: (w) => w.localStorage.setItem('auth_token', 'test-token'),
        });
        window.showFlashMessage = () => {};
        window.apiRequest = async (endpoint, options = {}) => {
            requests.push([options.method || 'GET', endpoint, options.body ? JSON.parse(options.body) : null]);
            if (options.method === 'POST') return { id: 42 };
            if (endpoint === '/api/templates') return { templates: TEMPLATES };
            return { storyboards: existing };
        };
        for (const name of ['script_templates.js', 'welcome.js']) {
            const script = window.document.createElement('script');
            script.textContent = require('./helpers').readStaticScript(name);
            window.document.body.appendChild(script);
        }
        await settle();
        return { window, document: window.document, requests };
    }

    test('the title has focus, and an empty one is said under it', async () => {
        const { window, document, requests } = await loadWelcome();
        const field = document.getElementById('welcome-title');
        assert.equal(document.activeElement, field);
        document.getElementById('welcome-form').dispatchEvent(new window.Event('submit', { cancelable: true }));
        await settle();
        assert.equal(errorOf(field), 'Give the video a working title.');
        assert.ok(!requests.some(([method]) => method === 'POST'));
    });

    test('Start writing makes the project with that title', async () => {
        const { window, document, requests } = await loadWelcome();
        document.getElementById('welcome-title').value = 'Build a robot arm';
        document.getElementById('welcome-form').dispatchEvent(new window.Event('submit', { cancelable: true }));
        await settle();
        assert.deepEqual(requests.find(([method]) => method === 'POST'), ['POST', '/api/storyboards', { title: 'Build a robot arm', template: null }]);
    });

    test('offers a blank script, then the templates (issue 321)', async () => {
        const { document } = await loadWelcome();
        const options = [...document.querySelectorAll('#template-choices .template-option')];
        assert.deepEqual(options.map(o => o.querySelector('strong').textContent), ['A blank script', 'Tutorial', 'Short']);
        assert.equal(options[0].querySelector('input').checked, true);
        assert.match(options[1].textContent, /About 8m/);
    });

    test('a chosen template goes with the new project (issue 321)', async () => {
        const { window, document, requests } = await loadWelcome();
        document.getElementById('welcome-title').value = 'Pico weather station';
        document.querySelector('input[name="template"][value="tutorial"]').checked = true;
        document.getElementById('welcome-form').dispatchEvent(new window.Event('submit', { cancelable: true }));
        await settle();
        assert.deepEqual(requests.find(([method]) => method === 'POST')[2], { title: 'Pico weather station', template: 'tutorial' });
    });
});

describe('Profile page', () => {
    test('status is words and the plan names its project limit', async () => {
        const { window, document } = await loadAccountPage('profile.html');
        await window.loadProfile();

        assert.equal(document.getElementById('profile-content').hidden, false);
        assert.equal(document.getElementById('profile-loading').hidden, true);
        assert.equal(document.getElementById('profile-verified').textContent, '(not verified)');
        assert.equal(document.getElementById('profile-status').textContent, 'Active');
        assert.equal(document.getElementById('profile-plan').textContent, 'Free');
        assert.equal(document.getElementById('profile-storyboard-limit').textContent, '1 project');
        assert.equal(document.getElementById('edit-fullname').value, 'Kev');
        assert.equal(document.querySelectorAll('.badge').length, 0);
    });
});

describe('Billing page', () => {
    const buttons = (document) => ['free', 'premium', 'pro'].map((plan) => {
        const button = document.getElementById(`btn-${plan}`);
        return button.hidden ? null : [button.textContent, button.classList.contains('btn-primary')];
    });

    test('the current plan is outlined and the next plan up is the one primary button', async () => {
        const { window, document } = await loadAccountPage('billing.html');
        await window.loadBilling();

        assert.equal(document.getElementById('current-plan-summary').textContent, "You're on the Free plan.");
        assert.ok(document.getElementById('plan-free').classList.contains('is-current'));
        assert.equal(document.getElementById('current-free').hidden, false);
        assert.deepEqual(buttons(document), [null, ['Upgrade to Premium', true], ['Upgrade to Pro', false]]);
        assert.equal(document.getElementById('payment-history-table').hidden, true);
    });

    test('on the top plan there is no primary button', async () => {
        const user = { ...USER, account: { account_type: 'pro', subscription_status: 'active', subscription_end_date: '2027-01-08T00:00:00Z' } };
        const { window, document } = await loadAccountPage('billing.html', user);
        await window.loadBilling();

        assert.match(document.getElementById('current-plan-summary').textContent,
            /^You're on the Pro plan\. It renews on Jan \d+, 2027\.$/);
        assert.deepEqual(buttons(document), [['Switch to Free', false], ['Switch to Premium', false], null]);
        assert.equal(document.querySelectorAll('.plan-card.is-current').length, 1);
    });

    test('an overdue payment is said in words', async () => {
        const user = { ...USER, account: { account_type: 'premium', subscription_status: 'past_due' } };
        const { window, document } = await loadAccountPage('billing.html', user);
        await window.loadBilling();
        assert.equal(document.getElementById('current-plan-summary').textContent,
            "You're on the Premium plan. A payment is overdue.");
    });

    test('payments are listed as plain text rows', async () => {
        const { window, document } = await loadAccountPage('billing.html');
        window.showPayments([{ date: '2026-12-01T00:00:00Z', description: '<b>Premium</b>', amount: '$9.99', status: 'paid' }]);
        const cells = [...document.querySelectorAll('#payment-history-body td')].map(td => td.textContent);
        assert.deepEqual(cells.slice(1), ['<b>Premium</b>', '$9.99', 'Paid']);
        assert.equal(document.getElementById('payment-history-empty').hidden, true);
    });
});

describe('Verify email page', () => {
    async function loadVerify(token, respond) {
        const window = await loadPage({
            template: 'verify_email.html',
            context: { token },
            scripts: ['app.js', 'verify_email.js'],
            stubs: { fetch: async () => respond() },
        });
        window.initVerifyEmail();
        await settle();
        const shown = ['loading', 'success', 'error', 'no-token']
            .filter(name => !window.document.getElementById(`${name}-state`).hidden);
        return { window, shown };
    }

    test('a link with no code says so', async () => {
        assert.deepEqual((await loadVerify('None')).shown, ['no-token']);
    });

    test('a good link shows the verified state only', async () => {
        assert.deepEqual((await loadVerify('abc', () => ({ ok: true }))).shown, ['success']);
    });

    test('a bad link offers a new one', async () => {
        const { window, shown } = await loadVerify('abc', () => ({ ok: false }));
        assert.deepEqual(shown, ['error']);
        assert.ok(window.document.getElementById('resend-verification'));
    });
});
