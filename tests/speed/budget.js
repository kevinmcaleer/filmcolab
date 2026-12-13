// Speed budget (issue #477): opens the projects page and a project in a real
// browser and fails when either needs more requests, more script or more
// time than tests/speed/budget.json allows. Run with `npm run speed` against
// a running FilmColab (BASE_URL, default http://localhost:8000).
//
// Requests and bytes are exact, so those budgets sit just above today's
// numbers: a new script tag or a new call on page load fails the check and
// the budget is raised on purpose, in the same pull request. Time depends on
// the machine, so its budget is loose and only catches a page that got
// several times slower.
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { BASE, seed, openPage } = require('../browser_setup');

const BUDGET = JSON.parse(fs.readFileSync(path.join(__dirname, 'budget.json'), 'utf8'));
// The median of a few loads, so one slow start does not fail the run
const RUNS = Number(process.env.SPEED_RUNS || 3);

const median = (values) => values.slice().sort((a, b) => a - b)[Math.floor(values.length / 2)];

// One load of a page: what it asked this server for, and how long until `ready` showed
async function measure(browser, token, url, ready) {
    const page = await openPage(browser, { theme: 'light', token });
    const seen = [];
    page.on('response', (response) => {
        const address = new URL(response.url());
        if (address.origin !== new URL(BASE).origin) return;
        seen.push(response.body().then(
            (body) => ({ path: address.pathname, bytes: body.length }),
            () => ({ path: address.pathname, bytes: 0 })));
    });
    const started = Date.now();
    await page.goto(`${BASE}${url}`, { waitUntil: 'commit' });
    await page.waitForSelector(ready, { timeout: 30000 });
    const ms = Date.now() - started;
    // Calls that start after the page is usable still count as its load
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    const responses = await Promise.all(seen);
    await page.context().close();
    const code = responses.filter(r => /\.(js|css)$/.test(r.path));
    return {
        requests: responses.length,
        api_calls: responses.filter(r => r.path.startsWith('/api/')).length,
        script_kb: Math.round(code.reduce((sum, r) => sum + r.bytes, 0) / 1024),
        ready_ms: ms,
    };
}

async function main() {
    const browser = await chromium.launch();
    const { token, projectId } = await seed(browser);
    const pages = {
        projects_page: { url: '/storyboards', ready: '.storyboard-card' },
        project_page: { url: `/storyboards/${projectId}`, ready: '.shot-card' },
    };
    const failures = [];
    for (const [name, { url, ready }] of Object.entries(pages)) {
        const runs = [];
        for (let run = 0; run < RUNS; run++) runs.push(await measure(browser, token, url, ready));
        const got = Object.fromEntries(Object.keys(runs[0]).map(key => [key, median(runs.map(r => r[key]))]));
        for (const [key, limit] of Object.entries(BUDGET[name])) {
            const over = got[key] > limit;
            console.log(`${over ? 'OVER' : 'ok  '} ${name} ${key}: ${got[key]} (budget ${limit})`);
            if (over) failures.push(`${name} ${key} is ${got[key]}, over its budget of ${limit}`);
        }
    }
    await browser.close();
    if (failures.length) {
        console.error(`\nOver the speed budget:\n- ${failures.join('\n- ')}\n`
            + 'Take the extra work out, or raise the number in tests/speed/budget.json and say why in the pull request.');
        process.exit(1);
    }
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
