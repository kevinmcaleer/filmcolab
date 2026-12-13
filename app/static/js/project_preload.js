// Opening a project quickly (issue #471).
//
// The project page needs five answers before it can show the script and the
// shots. It used to ask for them one after another; here they are all asked
// for at once, as soon as this file runs, while the page's other scripts are
// still arriving.
//
// The projects page goes one step earlier: when the pointer rests on a tile,
// or presses it, it fetches the same five and leaves them for the project
// page to pick up. A warmed project is only used for a few seconds, so what
// opens is never stale.

const WARM_KEY = 'filmcolab.warm';
const WARM_SECONDS = 10;
const WARM_HOVER_MS = 150;

// What the project page reads first. `peek` reads the project without
// counting as opening it.
function projectLoadEndpoints(id, { peek = false } = {}) {
    return [
        `/api/storyboards/${id}${peek ? '?peek=true' : ''}`,
        `/api/storyboards/${id}/characters`,
        '/api/locations',
        `/api/storyboards/${id}/cards/hierarchy`,
        `/api/script/storyboards/${id}/markdown`,
    ];
}

// ---- On the projects page ----

let warmingProject = null;

// Is this project's warm copy still good?
function isWarm(id, now = Date.now()) {
    try {
        const warm = JSON.parse(sessionStorage.getItem(WARM_KEY));
        return Boolean(warm) && warm.id === id && now - warm.at < WARM_SECONDS * 1000;
    } catch (error) {
        return false;
    }
}

async function warmProject(id) {
    if (warmingProject === id || isWarm(id)) return;
    warmingProject = id;
    try {
        const answers = await Promise.all(projectLoadEndpoints(id, { peek: true }).map(endpoint => apiRequest(endpoint)));
        sessionStorage.setItem(WARM_KEY, JSON.stringify({ id, at: Date.now(), answers }));
    } catch (error) {
        // Not warmed: the project page asks for itself
    }
    if (warmingProject === id) warmingProject = null;
}

// Warm a project when the pointer rests on its tile, or presses it
function warmProjectsOnHover(container, tileSelector = '[data-storyboard-id]') {
    let timer = null;
    const tileId = (event) => Number(event.target.closest?.(tileSelector)?.dataset.storyboardId) || null;
    container.addEventListener('pointerover', (event) => {
        const id = tileId(event);
        clearTimeout(timer);
        if (id && event.pointerType === 'mouse') timer = setTimeout(() => warmProject(id), WARM_HOVER_MS);
    });
    container.addEventListener('pointerout', () => clearTimeout(timer));
    container.addEventListener('pointerdown', (event) => {
        const id = tileId(event);
        if (id) warmProject(id);
    });
}

// ---- On the project page ----

// The answers the projects page left for this project, if they are fresh
function takeWarmProject(id, now = Date.now()) {
    if (!isWarm(id, now)) return null;
    const warm = JSON.parse(sessionStorage.getItem(WARM_KEY));
    sessionStorage.removeItem(WARM_KEY);
    return Array.isArray(warm.answers) ? warm.answers : null;
}

function preloadProject(id) {
    const endpoints = projectLoadEndpoints(id);
    const warm = takeWarmProject(id);
    if (!warm || warm.length !== endpoints.length) {
        preloadApi(endpoints);
        return;
    }
    // The warm copy was a peek: tell the server it has now been opened
    apiRequest(endpoints[0]).catch(() => {});
    endpoints.forEach((endpoint, index) => givePreloadedApi(endpoint, warm[index]));
}

const openingProject = window.location.pathname.match(/^\/storyboards\/(\d+)\/?$/);
if (openingProject && typeof isAuthenticated === 'function' && isAuthenticated()) {
    preloadProject(Number(openingProject[1]));
}
