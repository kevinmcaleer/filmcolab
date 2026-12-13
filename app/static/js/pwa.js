// Makes FilmColab installable: registers the service worker (sw.js) and, where
// the browser offers its own install prompt (Chrome, Edge, Android), shows
// "Install app" in the account menu. Safari installs from Share > Add to Home
// Screen or File > Add to Dock, which no page can trigger.

let deferredInstallPrompt = null;

// The ?v= this script was loaded with, so the worker's cache follows deploys
const pwaVersion = new URL(document.currentScript.src).searchParams.get('v') || 'dev';

function isInstalledApp() {
    return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
}

function setInstallItemVisible(visible) {
    const item = document.getElementById('install-app-item');
    if (item) item.hidden = !visible;
}

async function installApp() {
    if (!deferredInstallPrompt) return;
    const prompt = deferredInstallPrompt;
    deferredInstallPrompt = null;
    setInstallItemVisible(false);
    await prompt.prompt();
}

function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register(`/sw.js?v=${encodeURIComponent(pwaVersion)}`, { scope: '/' })
        .catch(() => {
            // No worker (private window, blocked storage): the site still works, just not offline
        });
}

window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    deferredInstallPrompt = event;
    setInstallItemVisible(!isInstalledApp());
});

window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    setInstallItemVisible(false);
});

document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('install-app-button')?.addEventListener('click', installApp);
});

window.addEventListener('load', registerServiceWorker);
