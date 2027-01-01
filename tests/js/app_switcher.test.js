// App switcher: Kev's other Power Tools, from the button before the brand
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage } = require('./helpers');

const offline = async () => { throw new TypeError('offline'); };
const answer = (body, ok = true) => async () => ({ ok, json: async () => body });

async function loadSwitcher(respond = offline) {
    const requests = [];
    const window = await loadPage({
        template: 'base.html',
        scripts: ['app_switcher.js'],
        stubs: {
            AbortSignal,
            fetch: (url, options) => {
                requests.push({ url, options });
                return respond();
            },
        },
    });
    const doc = window.document;
    const open = async () => {
        doc.getElementById('app-switcher').dispatchEvent(new window.Event('show.bs.dropdown'));
        await new Promise((resolve) => setTimeout(resolve, 0));
    };
    const row = (name) => [...doc.querySelectorAll('.app-switcher-tool')]
        .find(tool => tool.querySelector('.app-switcher-name').textContent === name);
    const names = () => [...doc.querySelectorAll('.app-switcher-name')].map(name => name.textContent);
    return { doc, open, row, names, requests };
}

describe('app switcher', () => {
    test('reads the shared list only when it is opened', async () => {
        const { open, requests } = await loadSwitcher();
        assert.equal(requests.length, 0);

        await open();
        assert.equal(requests[0].url, 'https://kevspowertools.com/apps.json');
        assert.equal(requests[0].options.credentials, 'omit');
    });

    test('links to live tools, with other sites in a new tab', async () => {
        const { row } = await loadSwitcher();

        assert.equal(row('Redworks').href, 'https://redworks.kevspowertools.com/');
        assert.equal(row('Redworks').target, '');
        assert.equal(row('NoodlePlanner').href, 'https://noodleplanner.com/');
        assert.equal(row('NoodlePlanner').target, '_blank');
        assert.equal(row('NoodlePlanner').rel, 'noopener noreferrer');
    });

    test('marks FilmColab as the current app, and links neither it nor a tool still to come', async () => {
        const { row } = await loadSwitcher();

        assert.equal(row('FilmColab').getAttribute('aria-current'), 'true');
        assert.equal(row('FilmColab').tagName, 'SPAN');
        assert.equal(row('Wellyboot BI').tagName, 'SPAN');
        assert.match(row('Wellyboot BI').textContent, /Coming soon/);
    });

    test('shows the shared list once it arrives', async () => {
        const { open, names } = await loadSwitcher(answer({
            apps: [
                { id: 'new', name: '<b>New</b>', url: 'https://new.kevspowertools.com/' },
                { id: 'filmcolab', name: 'FilmColab', url: 'https://www.filmcolab.com/' },
            ],
        }));
        await open();

        assert.deepEqual(names(), ['<b>New</b>', 'FilmColab']);
    });

    test("leaves out entries that don't lead to one of Kev's sites", async () => {
        const bad = ['http://x.kevspowertools.com/', 'https://evilkevspowertools.com/', 'https://filmcolab.com/', 'javascript:alert(1)', undefined];
        const { open, names } = await loadSwitcher(answer({
            apps: [
                null,
                ...bad.map((url, i) => ({ id: `bad-${i}`, name: 'Bad', url })),
                { id: 'good', name: 'Good', url: 'https://good.kevspowertools.com/' },
            ],
        }));
        await open();

        assert.deepEqual(names(), ['Good']);
    });

    for (const [name, respond] of [
        ['no connection', offline],
        ['an error page', answer({}, false)],
        ['an empty list', answer({ apps: [] })],
        ['something else', answer({ apps: 'no' })],
    ]) {
        test(`keeps the bundled list on ${name}`, async () => {
            const { open, names } = await loadSwitcher(respond);
            await open();

            assert.equal(names().length, 7);
        });
    }
});
