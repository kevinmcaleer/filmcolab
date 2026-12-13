// Log in and Create account forms. What is wrong with a field is said under
// that field; a toast is only for a failure no field explains.

function showFieldError(input, message) {
    setFieldError(input, message);
    input.focus();
}

document.getElementById('login-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;
    if (!checkRequiredFields(form, { username: 'Enter your username.', password: 'Enter your password.' })) {
        return;
    }

    const data = {
        username: form.elements.username.value,
        password: form.elements.password.value
    };

    try {
        const response = await fetch('/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
        });
        const result = await response.json();

        if (!response.ok) {
            const messages = {
                401: "That username and password don't match. Check them and try again.",
                403: 'This account is turned off.'
            };
            showFieldError(form.elements.password,
                messages[response.status] || "Couldn't log you in. Try again in a minute.");
            return;
        }

        await startSession(result.access_token);
        setCurrentUser({ username: data.username });
        // Back to the page that sent them here (e.g. an invitation), or their projects
        window.location.href = nextPathAfterLogin();
    } catch (error) {
        console.error('Login error:', error);
        showFlashMessage("Couldn't log you in. Check your connection and try again.", 'danger');
    }
});

document.getElementById('register-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;
    const fields = form.elements;
    const filled = checkRequiredFields(form, {
        email: 'Enter your email address.',
        username: 'Choose a username.',
        password: 'Choose a password.',
        confirm_password: 'Type the password again.'
    });
    if (!filled) return;

    if (!fields.email.checkValidity()) {
        showFieldError(fields.email, 'Enter an email address, such as name@example.com.');
        return;
    }
    if (fields.password.value.length < 8) {
        showFieldError(fields.password, 'Use at least 8 characters.');
        return;
    }
    if (fields.password.value !== fields.confirm_password.value) {
        showFieldError(fields.confirm_password, "The two passwords don't match. Type it again.");
        return;
    }

    try {
        const response = await fetch('/api/auth/register', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                email: fields.email.value,
                username: fields.username.value,
                password: fields.password.value
            })
        });
        const result = await response.json();

        if (!response.ok) {
            const detail = typeof result.detail === 'string' ? result.detail : '';
            if (/email/i.test(detail)) {
                showFieldError(fields.email, 'An account already uses this email. Log in instead.');
            } else if (/username/i.test(detail)) {
                showFieldError(fields.username, 'That username is taken. Choose another.');
            } else {
                showFlashMessage("Couldn't create the account. Check the form and try again.", 'danger');
            }
            return;
        }

        // Signed in at once (issue #320): on to where they were headed, or their first video
        await startSession(result.access_token);
        setCurrentUser({ username: result.username });
        window.location.href = pathAfterRegister();
    } catch (error) {
        console.error('Registration error:', error);
        showFlashMessage("Couldn't create the account. Check your connection and try again.", 'danger');
    }
});

// After creating an account: the page's safe ?next= (an invitation, say), else
// the one question that starts a first project
function pathAfterRegister(search = window.location.search) {
    return safeNextPath(new URLSearchParams(search).get('next')) || '/welcome';
}

// A login/register URL that carries this page's safe ?next= along
function withNext(path) {
    const next = safeNextPath(new URLSearchParams(window.location.search).get('next'));
    return next ? `${path}?next=${encodeURIComponent(next)}` : path;
}

// Switching between login and register keeps ?next=
function keepNextOnAuthLinks() {
    document.querySelectorAll('a[href="/login"], a[href="/register"]').forEach(link => {
        link.href = withNext(link.getAttribute('href'));
    });
}

// Someone already logged in goes straight to their projects
if (window.location.pathname === '/login' || window.location.pathname === '/register') {
    if (!redirectIfAuthenticated()) keepNextOnAuthLinks();
}
