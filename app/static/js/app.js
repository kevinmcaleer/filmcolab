// Global app utilities and authentication helpers

// API base URL
const API_BASE_URL = '';

// A personal API token (fc_...) handed over in #token=... by a host such as the
// Final Cut panel (issue #338). It is kept in memory only, never in
// localStorage, and taken out of the address as soon as it is read.
const hostedAuthToken = (() => {
    const match = window.location.hash.match(/[#&]token=(fc_[^&]+)/);
    if (!match) return null;
    history.replaceState(null, '', window.location.pathname + window.location.search);
    return decodeURIComponent(match[1]);
})();

// The hosted token if there is one, else the login token from localStorage
function getAuthToken() {
    return hostedAuthToken || localStorage.getItem('auth_token');
}

// Set auth token in localStorage
function setAuthToken(token) {
    localStorage.setItem('auth_token', token);
}

// Remove auth token
function removeAuthToken() {
    localStorage.removeItem('auth_token');
    localStorage.removeItem('current_user');
    // The projects page's kept list belongs to this login (issue #470)
    localStorage.removeItem('filmcolab.projects');
}

// Check if user is authenticated
function isAuthenticated() {
    return !!getAuthToken();
}

// Get current user from localStorage
function getCurrentUser() {
    const userStr = localStorage.getItem('current_user');
    return userStr ? JSON.parse(userStr) : null;
}

// Set current user in localStorage
function setCurrentUser(user) {
    localStorage.setItem('current_user', JSON.stringify(user));
}

// Sockets send the token as a subprotocol, not in the URL (#94)
function socketUrl(path) {
    return `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host.replace('0.0.0.0', 'localhost')}${path}`;
}
function tokenProtocols(token) { return token ? ['bearer', token] : []; }
function openSocket(path, token = getAuthToken()) { return new WebSocket(socketUrl(path), tokenProtocols(token)); }

// Logout function: forget the refresh cookie too (#94)
async function logout() {
    removeAuthToken();
    try {
        await fetch('/api/auth/logout', { method: 'POST', keepalive: true });
    } catch (error) {
        // Logged out on this page either way
    }
    window.location.href = '/login';
}

// ---- Sessions (#94): 15-minute tokens, renewed from an httpOnly cookie ----

// Right after logging in or registering: keep the token and get the cookie
async function startSession(token) {
    setAuthToken(token);
    try {
        await fetch('/api/auth/session', { method: 'POST', headers: { 'Authorization': `Bearer ${token}` } });
    } catch (error) {
        console.warn('Could not start a refresh session', error);
    }
    scheduleSessionRefresh();
}

// The claims of a login token, or null for an API token or nonsense
function tokenClaims(token) {
    try {
        const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
        return JSON.parse(atob(part));
    } catch (error) {
        return null;
    }
}

// Only a login token kept by this page can be refreshed
function canRefreshSession() {
    const token = hostedAuthToken ? null : localStorage.getItem('auth_token');
    const claims = token && tokenClaims(token);
    return !!claims && !claims.scope;
}

let refreshing = null;

// Swap the refresh cookie for a new login token; true when that worked
function refreshSession() {
    if (!canRefreshSession()) return Promise.resolve(false);
    refreshing ??= (async () => {
        try {
            const response = await fetch('/api/auth/refresh', { method: 'POST' });
            if (!response.ok) return false;
            setAuthToken((await response.json()).access_token);
            scheduleSessionRefresh();
            return true;
        } catch (error) {
            return false;
        } finally {
            refreshing = null;
        }
    })();
    return refreshing;
}

// Renew the token a few minutes before it runs out (one timer)
const REFRESH_MARGIN_SECONDS = 5 * 60;
let refreshTimer = null;

function scheduleSessionRefresh() {
    clearTimeout(refreshTimer);
    refreshTimer = null;
    if (!canRefreshSession()) return;
    const claims = tokenClaims(localStorage.getItem('auth_token'));
    if (!claims.exp) return;
    const wait = Math.max(0, (claims.exp - REFRESH_MARGIN_SECONDS) * 1000 - Date.now());
    refreshTimer = setTimeout(async () => {
        if (await refreshSession()) scheduleSessionRefresh();
    }, wait);
}

scheduleSessionRefresh();
// A laptop waking from sleep: timers may have slept through the refresh
document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') scheduleSessionRefresh();
});

// "1 shot", "3 shots"
function countOf(count, noun) {
    return `${count} ${count === 1 ? noun : `${noun}s`}`;
}

// A form field's error: words under the field, and the field marked invalid.
// An empty message clears it.
function setFieldError(input, message) {
    const id = `${input.id}-error`;
    let error = document.getElementById(id);
    const described = (input.getAttribute('aria-describedby') || '').split(' ').filter(part => part && part !== id);
    if (!message) {
        error?.remove();
        input.removeAttribute('aria-invalid');
    } else {
        if (!error) {
            error = document.createElement('p');
            error.id = id;
            error.className = 'form-error';
            // Under the field and any hint it has
            const field = input.closest('.form-field');
            if (field) field.appendChild(error);
            else input.insertAdjacentElement('afterend', error);
        }
        error.textContent = message;
        input.setAttribute('aria-invalid', 'true');
        described.push(id);
    }
    if (described.length) {
        input.setAttribute('aria-describedby', described.join(' '));
    } else {
        input.removeAttribute('aria-describedby');
    }
}

// Clears a form's errors, then marks each empty required field with `messages[name]`.
// Returns true when nothing is missing, and puts the cursor in the first field that is.
function checkRequiredFields(form, messages) {
    let first = null;
    for (const input of form.querySelectorAll('.form-control')) {
        const missing = input.required && !input.value.trim();
        setFieldError(input, missing ? (messages[input.name] || 'Fill this in.') : '');
        if (missing && !first) first = input;
    }
    first?.focus();
    return !first;
}

// A toast's icon and the word a screen reader hears before the message
const FLASH_KINDS = {
    success: { icon: 'bi-check-circle', word: 'Done' },
    info: { icon: 'bi-info-circle', word: 'Note' },
    warning: { icon: 'bi-exclamation-triangle', word: 'Warning' },
    danger: { icon: 'bi-exclamation-circle', word: 'Error' },
};
const FLASH_SECONDS = 5;

// Show a toast, top right. The message is plain text. An error stays until it
// is dismissed; anything else goes after a few seconds.
function showFlashMessage(message, type = 'info') {
    const container = document.getElementById('flash-messages');
    const kind = FLASH_KINDS[type] || FLASH_KINDS.info;
    const alert = document.createElement('div');
    alert.className = `alert alert-${type} alert-dismissible fade show`;
    alert.setAttribute('role', type === 'danger' ? 'alert' : 'status');

    const icon = document.createElement('i');
    icon.className = `bi ${kind.icon} flash-icon`;
    icon.setAttribute('aria-hidden', 'true');
    const word = document.createElement('span');
    word.className = 'visually-hidden';
    word.textContent = `${kind.word}: `;
    const text = document.createElement('span');
    text.className = 'flash-text';
    text.textContent = message;
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'btn-close';
    close.setAttribute('data-bs-dismiss', 'alert');
    close.setAttribute('aria-label', 'Dismiss');
    alert.append(icon, word, text, close);
    container.appendChild(alert);

    // Keep the stack short: drop the oldest once more than four are showing
    while (container.children.length > 4) {
        container.firstElementChild.remove();
    }

    if (type !== 'danger') {
        setTimeout(() => {
            alert.classList.remove('show');
            setTimeout(() => alert.remove(), 150);
        }, FLASH_SECONDS * 1000);
    }
    return alert;
}

// Answers asked for ahead of time (issue #471). A page asks for everything it
// needs at once with preloadApi; the first apiRequest for each of them takes
// the answer that is already on its way, so nothing waits its turn.
const preloadedApi = new Map();

function preloadApi(endpoints) {
    endpoints.forEach((endpoint) => {
        if (preloadedApi.has(endpoint)) return;
        const answer = apiRequest(endpoint);
        // Whoever takes the answer handles a failure; nobody taking it is not an error
        answer.catch(() => {});
        preloadedApi.set(endpoint, answer);
    });
}

// An answer already in hand, such as one the last page fetched
function givePreloadedApi(endpoint, data) {
    preloadedApi.set(endpoint, Promise.resolve(data));
}

function takePreloadedApi(endpoint, options) {
    if (options.method && options.method !== 'GET') return null;
    const answer = preloadedApi.get(endpoint);
    preloadedApi.delete(endpoint);
    return answer || null;
}

// API request wrapper
async function apiRequest(endpoint, options = {}) {
    const preloaded = takePreloadedApi(endpoint, options);
    if (preloaded) return preloaded;

    const token = getAuthToken();
    const headers = {
        'Content-Type': 'application/json',
        ...(token && { 'Authorization': `Bearer ${token}` }),
        ...options.headers
    };

    try {
        const response = await fetch(API_BASE_URL + endpoint, {
            ...options,
            headers
        });

        if (response.status === 401) {
            // Expired: renew once from the refresh cookie and try again
            if (!options.isRetry && await refreshSession()) {
                return apiRequest(endpoint, { ...options, isRetry: true, headers: options.headers });
            }
            // Unauthorized - redirect to login
            removeAuthToken();
            window.location.href = '/login';
            return null;
        }

        // Handle empty responses (e.g., 204 No Content, or DELETE with empty body)
        const contentLength = response.headers.get('content-length');
        const contentType = response.headers.get('content-type');

        let data = null;
        if (response.status !== 204 && contentLength !== '0' && contentType?.includes('application/json')) {
            const text = await response.text();
            if (text) {
                data = JSON.parse(text);
            }
        }

        if (!response.ok) {
            throw new Error(data?.detail || 'Something went wrong. Try again.');
        }

        return data;
    } catch (error) {
        console.error('API request failed:', error);
        throw error;
    }
}

// Format date
function formatDate(dateString) {
    const date = new Date(dateString);
    return date.toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric'
    });
}

// Format a length as "0:45" or "1:05": one way everywhere, so a card, the
// status line and the Shoot list read the same
function formatDuration(seconds) {
    return formatTimecode(Math.max(0, Math.round(Number(seconds) || 0)));
}

// A name typed in capitals, such as PROBLEMS or TALKING HEAD, shown in
// sentence case so it doesn't shout. Mixed case is left as typed.
function calmCaps(text) {
    const value = String(text || '');
    if (!/[A-Z]/.test(value) || value !== value.toUpperCase()) return value;
    return value.charAt(0) + value.slice(1).toLowerCase();
}

// "Kev" for a cue such as "KEV" or "DR. SMITH (V.O.)"
function speakerName(cue) {
    const name = String(cue || '').replace(/\(.*?\)/g, '').trim();
    return name.split(/\s+/).map(word => word.charAt(0) + word.slice(1).toLowerCase()).join(' ');
}

// A script passage for a preview: "@KEV" on its own line becomes "**Kev:**"
// in front of the words that follow, so no script markup shows on a card
function speakerPreview(markdown) {
    return String(markdown || '').replace(/^@([^\n]+?)[ \t]*\n(?:[ \t]*\([^\n]*\)[ \t]*\n)?/gm,
        (match, cue) => `**${speakerName(cue)}:** `);
}

// The first few spoken words of a passage, for a shot that has no name
function firstWords(markdown, count = 5) {
    const line = String(markdown || '').split('\n')
        .map(text => text.trim())
        .find(text => text && !/^[@!#/(]|^---$/.test(text));
    if (!line) return '';
    const words = line.replace(/[*_`>]/g, '').split(/\s+/);
    const short = words.slice(0, count).join(' ').replace(/[,;:.]+$/, '');
    return words.length > count ? `${short}...` : short;
}

// Running time as "0:59" or "12:05"
function formatTimecode(seconds) {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
}

// "just now", "5 minutes ago", "2 days ago", then the date after a week
function formatRelativeTime(dateString, now = new Date()) {
    const date = new Date(dateString);
    const minutes = Math.floor((now - date) / 60000);
    const hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);
    if (minutes < 1) return 'just now';
    if (minutes < 60) return `${countOf(minutes, 'minute')} ago`;
    if (hours < 24) return `${countOf(hours, 'hour')} ago`;
    if (days < 7) return `${countOf(days, 'day')} ago`;
    return formatDate(dateString);
}

// Close codes the server uses to refuse a WebSocket; reconnecting cannot succeed
const WS_REFUSAL_REASONS = {
    4001: 'Not signed in',
    4003: 'Access denied',
    4004: 'Project not found'
};

// Human-readable reason for a refused WebSocket, or null if reconnecting may help
function wsRefusalReason(closeCode) {
    return WS_REFUSAL_REASONS[closeCode] || null;
}

// Check authentication on protected pages
function requireAuth() {
    if (!isAuthenticated()) {
        window.location.href = '/login';
        return false;
    }
    return true;
}

// A ?next= value that is safe to redirect to: a path on this site only, so a
// crafted link can't send someone elsewhere after they log in
function safeNextPath(value) {
    if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) {
        return null;
    }
    return value;
}

// Where to go after logging in: the page's ?next= if safe, else the project chooser
function nextPathAfterLogin(search = window.location.search) {
    return safeNextPath(new URLSearchParams(search).get('next')) || '/storyboards';
}

// Redirect if already authenticated
function redirectIfAuthenticated() {
    if (isAuthenticated()) {
        window.location.href = nextPathAfterLogin();
        return true;
    }
    return false;
}

// Update navbar based on authentication state
function updateNavbar() {
    const isLoggedIn = isAuthenticated();
    const user = getCurrentUser();

    // Elements
    const navUserMenu = document.getElementById('nav-user-menu');
    const navUsername = document.getElementById('nav-username');
    const navLogin = document.getElementById('nav-login');
    const navRegister = document.getElementById('nav-register');
    const navStoryboards = document.getElementById('nav-storyboards');

    if (navUsername && isLoggedIn && user) navUsername.textContent = user.username;
    // The account menu is a round initial, the same on every page (issue 693)
    const navAvatar = document.getElementById('nav-avatar');
    const name = user && (user.full_name || user.username);
    if (navAvatar && isLoggedIn && name) navAvatar.textContent = name.trim().charAt(0).toUpperCase();
    // Signed-in pages are the app: no website footer under them (issue 697)
    document.body?.classList.toggle('is-signed-in', isLoggedIn);
    if (navUserMenu) navUserMenu.hidden = !isLoggedIn;
    if (navStoryboards) navStoryboards.hidden = !isLoggedIn;
    const navWorkflow = document.getElementById('nav-workflow');
    if (navWorkflow) navWorkflow.hidden = !isLoggedIn;
    const navPerformance = document.getElementById('nav-performance');
    if (navPerformance) navPerformance.hidden = !isLoggedIn;
    const navSwitcher = document.getElementById('nav-switcher');
    if (navSwitcher) navSwitcher.hidden = !isLoggedIn;
    if (navLogin) navLogin.hidden = isLoggedIn;
    if (navRegister) navRegister.hidden = isLoggedIn;
}

// Run navbar update on page load
document.addEventListener('DOMContentLoaded', updateNavbar);

// Profile and Billing open in a dialog over the page you are on, so closing it
// puts you back where you were working. The dialog's code (settings_dialog.js)
// is fetched on first use, so it costs a page nothing until then.
const SETTINGS_PATHS = ['/profile', '/billing'];
const APP_SCRIPT_VERSION = new URLSearchParams((document.currentScript?.src || '').split('?')[1] || '').get('v') || '';
let settingsDialogLoading = null;

function loadSettingsDialog() {
    if (typeof openSettingsDialog === 'function') return Promise.resolve(true);
    settingsDialogLoading = settingsDialogLoading || new Promise((resolve) => {
        const script = document.createElement('script');
        script.src = `/static/js/settings_dialog.js${APP_SCRIPT_VERSION ? `?v=${APP_SCRIPT_VERSION}` : ''}`;
        script.onload = () => resolve(true);
        script.onerror = () => resolve(false);
        document.body.appendChild(script);
    });
    return settingsDialogLoading;
}

// The settings page a click opens in the dialog ({ path, hash }), or null to let it through
function settingsLinkTarget(event) {
    if (event.defaultPrevented || event.button !== 0) return null;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
    // Inside the dialog's own frame, settings_dialog.js handles links
    if (document.documentElement.classList.contains('is-embedded') && window.parent !== window) return null;
    const link = event.target.closest?.('a[href]');
    if (!link || link.target === '_blank' || link.hasAttribute('download')) return null;
    const url = new URL(link.href, window.location.href);
    if (url.origin !== window.location.origin || !SETTINGS_PATHS.includes(url.pathname)) return null;
    // On the full Profile or Billing page (or OpenRouter's way back) the link just goes there
    const here = window.location.pathname;
    if (SETTINGS_PATHS.includes(here) || here.startsWith('/profile/')) return null;
    return { path: url.pathname, hash: url.hash, link };
}

document.addEventListener('click', (event) => {
    const target = settingsLinkTarget(event);
    if (!target) return;
    event.preventDefault();
    // A link inside a dropdown menu would leave the menu open behind the dialog
    const toggle = target.link.closest('.dropdown')?.querySelector('[data-bs-toggle="dropdown"]');
    if (toggle && typeof bootstrap !== 'undefined') bootstrap.Dropdown.getOrCreateInstance(toggle).hide();
    loadSettingsDialog().then((loaded) => {
        if (loaded && typeof openSettingsDialog === 'function') openSettingsDialog(target.path, target.hash);
        else window.location.assign(target.path + target.hash);
    });
});

// Back from OpenRouter with the dialog to reopen (settings_dialog.js does the rest)
document.addEventListener('DOMContentLoaded', () => {
    try {
        if (sessionStorage.getItem('filmcolab.settings.return')) loadSettingsDialog();
    } catch {
        /* no storage, nothing to reopen */
    }
});
