// Shared by the real-browser checks (tests/a11y, tests/visual): a seeded
// account and project on a running FilmColab, and a signed-in browser context.
const fs = require('node:fs');
const path = require('node:path');

const BASE = process.env.BASE_URL || 'http://localhost:8000';
// A node_modules folder to serve the CDN's files from, for machines that cannot reach jsDelivr
const CDN_DIR = process.env.CDN_DIR;
const USER = { email: 'check@example.com', username: 'page-check', full_name: 'Page Check', password: 'page-check-password' };
const SCRIPT = `### INT. WORKSHOP - DAY
## Cold open
! WIDE SHOT
Kev sits at the bench.

@KEV
(to camera)
Today we're building a robot arm.

### EXT. GARDEN - DAY
## Outro
! CLOSE ON
@KEV
See you next time.
`;

async function serveCdnLocally(context) {
    const types = { css: 'text/css', js: 'application/javascript', woff2: 'font/woff2', woff: 'font/woff' };
    await context.route('https://cdn.jsdelivr.net/npm/**', (route) => {
        const [, name, file] = new URL(route.request().url()).pathname.match(/^\/npm\/([^@/]+)(?:@[^/]+)?\/(.*)$/);
        const local = path.join(CDN_DIR, name, file);
        if (!fs.existsSync(local)) return route.abort();
        return route.fulfill({ body: fs.readFileSync(local), contentType: types[local.split('.').pop()] });
    });
}

// Registers the account (or logs in to it) and makes sure it has one project with a script
async function seed(browser) {
    const context = await browser.newContext();
    const api = context.request;
    await api.post(`${BASE}/api/auth/register`, { data: USER });
    const login = await (await api.post(`${BASE}/api/auth/login`, { data: USER })).json();
    const headers = { Authorization: `Bearer ${login.access_token}` };
    const existing = await (await api.get(`${BASE}/api/storyboards`, { headers })).json();
    let project = (existing.storyboards || existing)[0];
    if (!project) {
        project = await (await api.post(`${BASE}/api/storyboards`, { headers, data: { title: 'Build a robot arm' } })).json();
        await api.put(`${BASE}/api/script/storyboards/${project.id}/markdown`, { headers, data: { markdown: SCRIPT } });
    }
    await context.close();
    return { token: login.access_token, projectId: project.id };
}

// A page in the given theme, signed in unless `signedOut`
async function openPage(browser, { theme, token, signedOut = false, viewport }) {
    viewport = viewport || { width: 1280, height: 800 };
    const context = await browser.newContext({ colorScheme: theme, viewport });
    if (CDN_DIR) await serveCdnLocally(context);
    if (!signedOut) {
        await context.addInitScript((value) => localStorage.setItem('auth_token', value), token);
    }
    return context.newPage();
}

module.exports = { BASE, seed, openPage };
