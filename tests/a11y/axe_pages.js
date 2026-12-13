// Opens every page in Light and Dark in a real browser and runs axe on it.
// Exits 1 when axe reports a serious or critical issue.
//
//   BASE_URL=http://localhost:8000 node tests/a11y/axe_pages.js
//
// Needs a running FilmColab with an empty database, and Playwright with
// Chromium (npm install --no-save playwright && npx playwright install chromium).
// CDN_DIR: see tests/browser_setup.js.
const fs = require('node:fs');
const { chromium } = require('playwright');
const { BASE, seed, openPage } = require('../browser_setup');

const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const BLOCKING = ['serious', 'critical'];

// Each entry opens a page, or a state of one, and leaves it ready to check
function pagesToCheck(projectId) {
    const project = `/storyboards/${projectId}`;
    return [
        ['Home', '/'],
        ['Component gallery', '/gallery'],
        ['Log in', '/login', { signedOut: true }],
        ['Create account', '/register', { signedOut: true }],
        ['Verify email', '/verify-email', { signedOut: true }],
        ['Projects', '/storyboards'],
        ['New project', '/storyboards/new'],
        ['Project', project],
        ['Project, side panel open', project, { prepare: (page) => page.click('#sidebar-tab-characters') }],
        ['Your next video', '/welcome'],
        ['Profile', '/profile'],
        ['Billing', '/billing'],
        ['Edit', `${project}/edit`],
        ['Teleprompter', `${project}/teleprompter`],
        ['Teleprompter, shortcuts', `${project}/teleprompter`, { prepare: (page) => page.click('#btn-shortcuts') }],
    ];
}

async function main() {
    const browser = await chromium.launch();
    const failures = [];
    let checked = 0;

    const { token, projectId } = await seed(browser);

    for (const theme of ['light', 'dark']) {
        for (const [name, url, options = {}] of pagesToCheck(projectId)) {
            const page = await openPage(browser, { theme, token, signedOut: options.signedOut });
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
            await page.context().close();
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
