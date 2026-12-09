// Opens every page in Light and Dark in a real browser and runs axe on it.
// Exits 1 when axe reports a serious or critical issue.
//
//   BASE_URL=http://localhost:8000 node tests/a11y/axe_pages.js
//
// Needs a running FilmColab with an empty database, and Playwright with
// Chromium (npm install --no-save playwright && npx playwright install chromium).
// CDN_DIR, if set, is a node_modules folder to serve the CDN's files from,
// for machines that cannot reach jsDelivr.
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const BASE = process.env.BASE_URL || 'http://localhost:8000';
const CDN_DIR = process.env.CDN_DIR;
const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const BLOCKING = ['serious', 'critical'];
const USER = { email: 'axe@example.com', username: 'axe-check', full_name: 'Axe Check', password: 'axe-check-password' };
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

// Each entry opens a page, or a state of one, and leaves it ready to check
function pagesToCheck(projectId) {
    const project = `/storyboards/${projectId}`;
    return [
        ['Home', '/'],
        ['Log in', '/login', { signedOut: true }],
        ['Create account', '/register', { signedOut: true }],
        ['Verify email', '/verify-email', { signedOut: true }],
        ['Projects', '/storyboards'],
        ['New project', '/storyboards/new'],
        ['Project', project],
        ['Project, side panel open', project, { prepare: (page) => page.click('#sidebar-tab-characters') }],
        ['Profile', '/profile'],
        ['Billing', '/billing'],
        ['Teleprompter', `${project}/teleprompter`],
        ['Teleprompter, shortcuts', `${project}/teleprompter`, { prepare: (page) => page.click('#btn-shortcuts') }],
    ];
}

async function main() {
    const browser = await chromium.launch();
    const failures = [];
    let checked = 0;

    const setup = await browser.newContext();
    const api = setup.request;
    await api.post(`${BASE}/api/auth/register`, { data: USER });
    const login = await (await api.post(`${BASE}/api/auth/login`, { data: USER })).json();
    const headers = { Authorization: `Bearer ${login.access_token}` };
    const project = await (await api.post(`${BASE}/api/storyboards`, { headers, data: { title: 'Axe check' } })).json();
    await api.put(`${BASE}/api/script/storyboards/${project.id}/markdown`, { headers, data: { markdown: SCRIPT } });
    await setup.close();

    for (const theme of ['light', 'dark']) {
        for (const [name, url, options = {}] of pagesToCheck(project.id)) {
            const context = await browser.newContext({ colorScheme: theme, viewport: { width: 1280, height: 800 } });
            if (CDN_DIR) await serveCdnLocally(context);
            if (!options.signedOut) {
                await context.addInitScript((token) => localStorage.setItem('auth_token', token), login.access_token);
            }
            const page = await context.newPage();
            await page.goto(BASE + url, { waitUntil: 'networkidle' });
            if (options.prepare) await options.prepare(page);
            await page.waitForTimeout(400);
            await page.evaluate(AXE);
            const results = await page.evaluate(() => window.axe.run(document, {
                runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
            }));
            checked++;
            for (const violation of results.violations.filter(v => BLOCKING.includes(v.impact))) {
                failures.push(`${name} (${theme}): ${violation.id} [${violation.impact}] ${violation.help}\n`
                    + violation.nodes.slice(0, 5).map(n => `    ${n.target.join(' ')}  ${n.failureSummary.split('\n')[1] || ''}`).join('\n'));
            }
            await context.close();
        }
    }
    await browser.close();

    if (failures.length) {
        console.error(failures.join('\n'));
        console.error(`\n${failures.length} serious or critical issues on ${checked} page checks.`);
        process.exit(1);
    }
    console.log(`axe: no serious or critical issues on ${checked} page checks.`);
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
