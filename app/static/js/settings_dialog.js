// Profile and Billing open in a dialog over the page you are on, so closing
// it puts you back where you were working: the script, the scroll and the
// open panels are all left as they were.
//
// The dialog holds the real page in a frame, loaded with ?embed=1, which
// draws it without the app bar and footer (html.is-embedded). This one file
// runs on both sides:
//   - on an ordinary page app.js fetches it on the first click on a Profile
//     or Billing link and calls openSettingsDialog; when the dialog closes
//     after a change it fires
//     'filmcolab:settings-changed' on window so the page can catch up
//     (reading speed, writing style, a newly connected AI coach);
//   - inside the frame it tells the page around it about saves, closes the
//     dialog on Escape, and sends any link to another part of the app to the
//     whole window rather than into the frame.

const SETTINGS_PAGES = { '/profile': 'Profile', '/billing': 'Billing' };
const SETTINGS_MESSAGE = 'filmcolab:settings';
// Set before leaving for OpenRouter, so the way back reopens the dialog (issue #624)
const SETTINGS_RETURN_KEY = 'filmcolab.settings.return';

const settingsDialogState = { saved: false };

function isEmbeddedSettings() {
    return document.documentElement.classList.contains('is-embedded') && window.parent !== window;
}

function settingsFrameUrl(path, hash = '') {
    return `${path}?embed=1${hash}`;
}

// ---- The page around the dialog ----

function settingsDialogElement() {
    let dialog = document.getElementById('settings-dialog');
    if (dialog) return dialog;
    dialog = document.createElement('div');
    dialog.id = 'settings-dialog';
    dialog.className = 'modal fade settings-dialog';
    dialog.tabIndex = -1;
    dialog.setAttribute('aria-labelledby', 'settings-dialog-title');
    dialog.innerHTML = `
        <div class="modal-dialog modal-xl modal-fullscreen-md-down">
            <div class="modal-content">
                <div class="modal-header">
                    <h2 class="modal-title settings-dialog-title" id="settings-dialog-title">Profile</h2>
                    <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
                </div>
                <div class="modal-body settings-dialog-body">
                    <iframe class="settings-dialog-frame" id="settings-dialog-frame" title="Profile"></iframe>
                </div>
            </div>
        </div>`;
    document.body.appendChild(dialog);
    const frame = dialog.querySelector('iframe');
    // The frame can move between Profile and Billing; the heading follows it
    frame.addEventListener('load', () => {
        const place = frame.contentWindow?.location;
        if (!place || place.href === 'about:blank') return;
        if (SETTINGS_PAGES[place.pathname]) {
            setSettingsTitle(SETTINGS_PAGES[place.pathname]);
        } else {
            // Anywhere else (the log in page after Log out everywhere) is the whole window's
            window.location.assign(place.href);
        }
    });
    dialog.addEventListener('shown.bs.modal', () => frame.focus());
    dialog.addEventListener('hidden.bs.modal', () => {
        // A fresh page next time, and nothing left running behind a closed dialog
        frame.src = 'about:blank';
        if (settingsDialogState.saved) {
            settingsDialogState.saved = false;
            window.dispatchEvent(new CustomEvent('filmcolab:settings-changed'));
        }
    });
    return dialog;
}

function setSettingsTitle(title) {
    const dialog = document.getElementById('settings-dialog');
    if (!dialog) return;
    dialog.querySelector('#settings-dialog-title').textContent = title;
    dialog.querySelector('iframe').title = title;
}

function openSettingsDialog(path = '/profile', hash = '') {
    if (typeof bootstrap === 'undefined') {
        window.location.assign(path + hash);
        return;
    }
    const dialog = settingsDialogElement();
    settingsDialogState.saved = false;
    setSettingsTitle(SETTINGS_PAGES[path] || 'Profile');
    dialog.querySelector('iframe').src = settingsFrameUrl(path, hash);
    bootstrap.Modal.getOrCreateInstance(dialog).show();
}

function closeSettingsDialog() {
    const dialog = document.getElementById('settings-dialog');
    if (dialog && typeof bootstrap !== 'undefined') bootstrap.Modal.getOrCreateInstance(dialog).hide();
}

function onSettingsMessage(event) {
    if (event.origin !== window.location.origin) return;
    const data = event.data;
    if (!data || data.type !== SETTINGS_MESSAGE) return;
    if (data.action === 'saved') settingsDialogState.saved = true;
    if (data.action === 'close') closeSettingsDialog();
}

// Back from OpenRouter: open the dialog again on the page that was left
function reopenSettingsAfterReturn() {
    let saved = null;
    try {
        saved = JSON.parse(sessionStorage.getItem(SETTINGS_RETURN_KEY) || 'null');
    } catch {
        return;
    }
    if (!saved || !saved.reopen || saved.page !== window.location.pathname + window.location.search) return;
    sessionStorage.removeItem(SETTINGS_RETURN_KEY);
    settingsDialogState.saved = true;
    openSettingsDialog(saved.reopen.path, saved.reopen.hash);
}

// ---- Inside the dialog's frame ----

function tellSettingsParent(action) {
    window.parent.postMessage({ type: SETTINGS_MESSAGE, action }, window.location.origin);
}

// Leaving the app from inside the frame (OpenRouter's sign-in) leaves the whole
// window, and remembers the page underneath so the way back can reopen the dialog.
function leaveSettingsFor(url, { returnHash = '' } = {}) {
    if (!isEmbeddedSettings()) {
        try {
            sessionStorage.removeItem(SETTINGS_RETURN_KEY);
        } catch {
            /* nothing was kept */
        }
        window.location.assign(url);
        return;
    }
    try {
        const page = window.top.location;
        sessionStorage.setItem(SETTINGS_RETURN_KEY, JSON.stringify({
            page: page.pathname + page.search,
            reopen: { path: window.location.pathname, hash: returnHash },
        }));
    } catch {
        /* no storage: the way back lands on the full profile page */
    }
    window.top.location.assign(url);
}

function onEmbeddedLinkClick(event) {
    if (event.defaultPrevented || event.button !== 0) return;
    const link = event.target.closest?.('a[href]');
    if (!link || link.target === '_blank' || link.getAttribute('href').startsWith('#')) return;
    const url = new URL(link.href, window.location.href);
    if (url.origin !== window.location.origin) return;
    event.preventDefault();
    if (SETTINGS_PAGES[url.pathname]) {
        // Profile to Billing and back stays in the dialog
        window.location.assign(settingsFrameUrl(url.pathname, url.hash));
    } else {
        window.top.location.assign(url.href);
    }
}

function onEmbeddedKeydown(event) {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    // A confirm box or an open menu inside the frame closes first
    if (document.querySelector('.modal.show, .dropdown-menu.show')) return;
    tellSettingsParent('close');
}

// Every change sent from the frame counts as a save, so the page underneath
// catches up when the dialog closes. apiRequest is app.js's one way to the API.
function watchEmbeddedSaves() {
    if (typeof window.apiRequest !== 'function' || window.apiRequest.watchedForSettings) return;
    const send = window.apiRequest;
    const watched = async (url, options = {}) => {
        const answer = await send(url, options);
        if ((options.method || 'GET').toUpperCase() !== 'GET') tellSettingsParent('saved');
        return answer;
    };
    watched.watchedForSettings = true;
    window.apiRequest = watched;
}

function initSettingsDialog() {
    if (isEmbeddedSettings()) {
        watchEmbeddedSaves();
        document.addEventListener('click', onEmbeddedLinkClick);
        document.addEventListener('keydown', onEmbeddedKeydown);
        return;
    }
    window.addEventListener('message', onSettingsMessage);
    reopenSettingsAfterReturn();
}

if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initSettingsDialog);
    } else {
        initSettingsDialog();
    }
}
