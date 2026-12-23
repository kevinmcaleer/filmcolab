// Takes the picture of a project on the landing page (issue 701) from a
// running FilmColab, so the front page shows the app as it is today.
//
//   BASE_URL=http://localhost:8000 node scripts/landing_screenshot.js
//
// Set CDN_DIR to a node_modules folder on machines that cannot reach
// jsDelivr (see tests/browser_setup.js). It writes
// app/static/img/home-project.png at 1440 by 900.
const path = require('node:path');
const { chromium } = require('playwright');
const { BASE, openPage } = require('../tests/browser_setup.js');

const OUT = path.join(__dirname, '..', 'app', 'static', 'img', 'home-project.png');
const USER = { email: 'landing@example.com', username: 'landing-shot', full_name: 'Kev', password: 'landing-shot-password' };
const SCRIPT = `// Title: Build a robot arm for under 30 quid
// Description: A cheap arm that picks up a coffee cup

### Hook

! B-ROLL
The arm lifts a coffee cup off the bench and sets it down again.

! TALKING HEAD
@KEV
This robot arm cost me under thirty pounds, and it can pick up a coffee cup. Let me show you how I built it.

### Parts

! TOP DOWN
@KEV
Four servos, a Pico, and a handful of 3D printed parts. That's the whole list.

### Build

! CLOSE ON THE SERVO
@KEV
The trick is the base. Get this wrong and the whole arm wobbles.

! SCREEN RECORDING
@KEV (V.O.)
Here's the code that moves each joint in turn.

### Outro

! TALKING HEAD
@KEV
If you build one, send me a picture. See you next time.
`;

async function seed(browser) {
    const context = await browser.newContext();
    const api = context.request;
    await api.post(`${BASE}/api/auth/register`, { data: USER });
    const login = await (await api.post(`${BASE}/api/auth/login`, { data: USER })).json();
    const headers = { Authorization: `Bearer ${login.access_token}` };
    const existing = await (await api.get(`${BASE}/api/storyboards`, { headers })).json();
    let project = (existing.storyboards || existing)[0];
    if (!project) {
        project = await (await api.post(`${BASE}/api/storyboards`, { headers, data: { title: 'Build a robot arm for under 30 quid' } })).json();
    }
    await api.put(`${BASE}/api/script/storyboards/${project.id}/markdown`, { headers, data: { markdown: SCRIPT } });
    await context.close();
    return { token: login.access_token, projectId: project.id };
}

(async () => {
    const browser = await chromium.launch();
    const { token, projectId } = await seed(browser);
    const page = await openPage(browser, { theme: 'light', token, viewport: { width: 1440, height: 900 } });
    await page.addInitScript(() => localStorage.setItem('filmcolab.newScriptEditor', 'on'));
    await page.goto(`${BASE}/storyboards/${projectId}`, { waitUntil: 'load' });
    // The cards come from the script once the page has synced it
    await page.waitForSelector('.shot-card', { timeout: 20000 });
    await page.waitForTimeout(1500);
    await page.addStyleTag({ content: '#flash-messages { display: none !important; }' });
    await page.screenshot({ path: OUT });
    await browser.close();
    console.log(`Wrote ${OUT}`);
})();
