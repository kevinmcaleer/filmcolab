// FilmColab's service worker, served at /sw.js so it covers the whole site.
//
// It keeps the app shell only: versioned static files (?v=...), the pinned
// Bootstrap files from the CDN and an offline page. Pages, /api requests and
// websockets always go to the network, so live collaboration, saves and
// logins behave exactly as they do in a browser tab.
//
// pwa.js registers it as /sw.js?v=<app_version>. A deploy changes the version,
// which installs a new worker and drops the old cache.

const VERSION = new URL(self.location.href).searchParams.get('v') || 'dev';
const CACHE_PREFIX = 'filmcolab-shell-';
const CACHE = `${CACHE_PREFIX}${VERSION}`;
const OFFLINE_URL = '/offline';
const CDN_ORIGIN = 'https://cdn.jsdelivr.net';

// What the offline page needs, fetched when the worker installs
const OFFLINE_SHELL = [
    OFFLINE_URL,
    `/static/css/tokens.css?v=${VERSION}`,
    `/static/css/offline.css?v=${VERSION}`,
    `/static/js/theme.js?v=${VERSION}`,
    `/static/js/offline.js?v=${VERSION}`,
    '/static/img/logo.svg',
];

self.addEventListener('install', event => {
    event.waitUntil(
        caches.open(CACHE)
            .then(cache => cache.addAll(OFFLINE_SHELL))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', event => {
    event.waitUntil(
        caches.keys()
            .then(keys => Promise.all(
                keys.filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE).map(key => caches.delete(key))
            ))
            .then(() => self.clients.claim())
    );
});

// A static file whose URL changes when its content does
function isVersionedShellFile(url) {
    if (url.origin === self.location.origin) {
        return url.pathname.startsWith('/static/') && url.searchParams.has('v');
    }
    return url.origin === CDN_ORIGIN && /^\/npm\/[^/]+@\d/.test(url.pathname);
}

async function cacheFirst(request) {
    const cached = await caches.match(request);
    // CDN files carry integrity hashes (#62), so the page asks for them with
    // CORS; an opaque copy cached before that can't satisfy the check
    if (cached && !(cached.type === 'opaque' && request.mode === 'cors')) return cached;
    const response = await fetch(request);
    if (response.ok || response.type === 'opaque') {
        const cache = await caches.open(CACHE);
        cache.put(request, response.clone());
    }
    return response;
}

async function pageOrOffline(request) {
    try {
        return await fetch(request);
    } catch (error) {
        const offline = await caches.match(OFFLINE_URL);
        if (offline) return offline;
        throw error;
    }
}

self.addEventListener('fetch', event => {
    const { request } = event;
    if (request.method !== 'GET') return;

    if (request.mode === 'navigate') {
        event.respondWith(pageOrOffline(request));
        return;
    }

    if (isVersionedShellFile(new URL(request.url))) {
        event.respondWith(cacheFirst(request));
    }
    // Anything else (the API, uploads, video, unversioned files) is left to the browser
});
