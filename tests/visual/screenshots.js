// Screenshot checks of the component gallery and the main pages, in Light and Dark.
//
//   npm run visual              compare with the baselines; a missing one is written
//   npm run visual -- --update  accept the pages as they look now
//
// Needs a running FilmColab started with DEBUG=true (for /gallery) and an empty
// database, and Playwright with Chromium. Baselines are in tests/visual/baselines/
// and belong to the machine that made them: fonts differ between systems, so
// make them where you will compare them. Exits 1 when a page has drifted, and
// writes what it saw beside the baseline as <name>.actual.png.
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { BASE, seed, openPage } = require('../browser_setup');

const BASELINES = path.join(__dirname, 'baselines');
const UPDATE = process.argv.includes('--update');
// The share of pixels that may differ before a page counts as changed
const TOLERANCE = 0.001;
// Text that changes with the clock, hidden so it cannot fail a comparison
const VOLATILE = '#profile-created, .project-tile-meta, #api-token-list, .whats-new-date';

function pagesToShoot(projectId) {
    const project = `/storyboards/${projectId}`;
    return [
        ['gallery', '/gallery', { fullPage: true }],
        ['home', '/', { signedOut: true }],
        ['log-in', '/login', { signedOut: true }],
        ['projects', '/storyboards'],
        ['project', project],
        ['profile', '/profile'],
        ['billing', '/billing'],
        ['teleprompter', `${project}/teleprompter`],
        // Edit shot with the thumbnail editor open beside its fields (#330)
        ['edit-shot-thumbnail', project, {
            viewport: { width: 1440, height: 900 },
            before: (page) => page.evaluate(() => editCardThumbnail(cards.find(c => c.card_type === 'shot').id)),
        }],
    ];
}

// Counts the pixels that differ between two PNGs, in the browser so no image library is needed
async function differingShare(page, baseline, actual) {
    return page.evaluate(async ([a, b]) => {
        const load = async (base64) => {
            const image = new Image();
            image.src = `data:image/png;base64,${base64}`;
            await image.decode();
            const canvas = new OffscreenCanvas(image.width, image.height);
            const context = canvas.getContext('2d');
            context.drawImage(image, 0, 0);
            return context.getImageData(0, 0, image.width, image.height);
        };
        const [first, second] = [await load(a), await load(b)];
        if (first.width !== second.width || first.height !== second.height) return 1;
        let different = 0;
        for (let i = 0; i < first.data.length; i += 4) {
            const delta = Math.abs(first.data[i] - second.data[i]) + Math.abs(first.data[i + 1] - second.data[i + 1])
                + Math.abs(first.data[i + 2] - second.data[i + 2]);
            if (delta > 24) different++;
        }
        return different / (first.width * first.height);
    }, [baseline.toString('base64'), actual.toString('base64')]);
}

async function main() {
    fs.mkdirSync(BASELINES, { recursive: true });
    const browser = await chromium.launch();
    const { token, projectId } = await seed(browser);
    const comparer = await (await browser.newContext()).newPage();
    const drifted = [];
    const written = [];

    for (const theme of ['light', 'dark']) {
        for (const [name, url, options = {}] of pagesToShoot(projectId)) {
            const page = await openPage(browser, { theme, token, signedOut: options.signedOut, viewport: options.viewport });
            await page.goto(BASE + url, { waitUntil: 'networkidle' });
            if (options.before) {
                await options.before(page);
                await page.waitForTimeout(800);
            }
            await page.addStyleTag({ content: `${VOLATILE} { visibility: hidden !important; } * { caret-color: transparent !important; }` });
            await page.waitForTimeout(500);
            const actual = await page.screenshot({ fullPage: Boolean(options.fullPage), animations: 'disabled' });
            await page.context().close();

            const file = path.join(BASELINES, `${name}-${theme}.png`);
            const actualFile = file.replace(/\.png$/, '.actual.png');
            if (UPDATE || !fs.existsSync(file)) {
                fs.writeFileSync(file, actual);
                fs.rmSync(actualFile, { force: true });
                written.push(path.basename(file));
                continue;
            }
            const share = await differingShare(comparer, fs.readFileSync(file), actual);
            if (share > TOLERANCE) {
                fs.writeFileSync(actualFile, actual);
                drifted.push(`${path.basename(file)}: ${(share * 100).toFixed(2)}% of pixels differ`);
            } else {
                fs.rmSync(actualFile, { force: true });
            }
        }
    }
    await browser.close();

    if (written.length) console.log(`Baselines written: ${written.join(', ')}`);
    if (drifted.length) {
        console.error(`${drifted.join('\n')}\n\nLook at the .actual.png files. If the change is meant, run: npm run visual -- --update`);
        process.exit(1);
    }
    console.log('visual: every page matches its baseline.');
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
