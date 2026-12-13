const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { styleSummary } = require('../../app/static/js/slide_styles.js');
const { loadPage, fakeBootstrap } = require('./helpers');

const WIPE = {
    transition: { effect: 'wipe', duration: 0.75, direction: null },
    title_build: { effect: 'wipe', duration: 1, start: 'on click', delay: 0, direction: 'from left' },
    subtitle_build: { effect: 'wipe', duration: 1, start: 'after previous', delay: 0.1, direction: 'from left' },
    body_build: { effect: 'fade and move', duration: 0.3, start: 'on click', delay: 0, direction: null, delivery: 'by bullet' },
    image_build: null,
};
const PLAIN = { transition: null, title_build: null, subtitle_build: null, body_build: null, image_build: null };
const STYLES = [
    { ref: 'builtin:wipe-and-fade', name: 'Wipe and fade', builtin: true, settings: WIPE },
    { ref: 'builtin:plain', name: 'No builds', builtin: true, settings: PLAIN },
    { ref: 'style:5', name: 'Push', builtin: false, settings: { ...PLAIN, transition: { effect: 'push', duration: 0.5, direction: 'from right' } } },
];

describe('slide style summaries (issue 447)', () => {
    test('say what a style does in a line', () => {
        assert.equal(styleSummary(WIPE), 'Wipe 0.75s · title wipe from left · subtitle wipe from left · body fade and move by bullet');
        assert.equal(styleSummary(PLAIN), 'No transition or builds');
        assert.equal(styleSummary(STYLES[2].settings), 'Push 0.5s from right');
    });
});

async function loadStylesPage({ role = 'owner', styleRef = null, confirm = true } = {}) {
    const window = await loadPage({
        template: 'slides.html',
        context: { storyboard_id: 3, stage_page: 'slides' },
        url: 'http://localhost/storyboards/3/slides',
        scripts: ['app.js', 'slides_markdown.js', 'slides_download.js', 'slides.js', 'slide_styles.js'],
        setup: (w) => w.localStorage.setItem('auth_token', 'test-token'),
    });
    const requests = [];
    const flashes = [];
    let defaultRef = 'builtin:wipe-and-fade';
    window.bootstrap = fakeBootstrap(window);
    window.showFlashMessage = (message, type) => flashes.push([type, message]);
    window.askConfirm = async () => confirm;
    window.apiRequest = async (endpoint, options = {}) => {
        const method = options.method || 'GET';
        const body = options.body ? JSON.parse(options.body) : null;
        requests.push([method, endpoint, body]);
        if (endpoint === '/api/storyboards/3') return { id: 3, title: 'Robot arm', role };
        if (endpoint === '/api/storyboards/3/slides' && method === 'GET') return { markdown: '# One', style_ref: styleRef, pictures: {} };
        if (endpoint === '/api/storyboards/3/slides/style') return { style_ref: body.ref };
        if (endpoint === '/api/storyboards/3/cards') return { cards: [] };
        if (endpoint === '/api/slide-styles/default') { defaultRef = body.ref; return { styles: STYLES, default_ref: defaultRef }; }
        if (endpoint === '/api/slide-styles' && method === 'GET') return { styles: STYLES, default_ref: defaultRef };
        return {};
    };
    await window.initSlidesPage();
    await new Promise(resolve => setTimeout(resolve, 0));
    return { window, doc: window.document, requests, flashes };
}

describe('choosing and making slide styles (issue 447)', () => {
    test('the picker offers the default, then every style, and saves a choice', async () => {
        const { window, doc, requests } = await loadStylesPage({ styleRef: 'style:5' });
        const select = doc.getElementById('slides-style-select');
        assert.deepEqual([...select.options].map(o => o.textContent), ['Your default (Wipe and fade)', 'Wipe and fade', 'No builds', 'Push']);
        assert.equal(select.value, 'style:5');
        select.value = 'builtin:plain';
        select.dispatchEvent(new window.Event('change'));
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.deepEqual(requests.at(-1), ['PUT', '/api/storyboards/3/slides/style', { ref: 'builtin:plain' }]);
        select.value = '';
        select.dispatchEvent(new window.Event('change'));
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.deepEqual(requests.at(-1)[2], { ref: null });
    });

    test('a viewer sees the style but cannot change it', async () => {
        const { doc } = await loadStylesPage({ role: 'viewer' });
        assert.equal(doc.getElementById('slides-style-select').disabled, true);
    });

    test('the dialog lists styles: built-ins can be copied, your own edited or deleted', async () => {
        const { window, doc } = await loadStylesPage();
        window.openSlideStyles();
        const rows = [...doc.querySelectorAll('#slide-style-list .slide-style')];
        assert.deepEqual(rows.map(r => [...r.querySelectorAll('button')].map(b => b.textContent)), [
            ['Copy'], ['Make default', 'Copy'], ['Make default', 'Edit', 'Delete'],
        ]);
        assert.match(rows[0].textContent, /Your default/);
    });

    test('copying a built-in fills the form, and saving makes a new style', async () => {
        const { window, doc, requests } = await loadStylesPage();
        window.openSlideStyles();
        doc.querySelector('#slide-style-list .slide-style button').click();
        assert.equal(doc.getElementById('slide-style-form').hidden, false);
        assert.equal(doc.getElementById('slide-style-name').value, 'Wipe and fade copy');
        assert.equal(doc.getElementById('slide-style-body_build-delivery').value, 'by bullet');
        assert.equal(doc.getElementById('slide-style-image_build-duration').disabled, true, 'no picture build');
        assert.equal(doc.getElementById('slide-style-body_build-direction').disabled, false);
        const effect = doc.getElementById('slide-style-title_build-effect');
        effect.value = 'dissolve';
        effect.dispatchEvent(new window.Event('change'));
        assert.equal(doc.getElementById('slide-style-title_build-direction').disabled, true, 'dissolve goes no way');
        doc.getElementById('slide-style-form').dispatchEvent(new window.Event('submit', { cancelable: true }));
        await new Promise(resolve => setTimeout(resolve, 0));
        const [method, endpoint, body] = requests.find(([m, e]) => m === 'POST' && e === '/api/slide-styles');
        assert.equal(body.name, 'Wipe and fade copy');
        assert.equal(body.settings.title_build.effect, 'dissolve');
        assert.equal(body.settings.image_build, null);
        assert.deepEqual(body.settings.body_build, { effect: 'fade and move', duration: 0.3, direction: null, start: 'on click', delay: 0, delivery: 'by bullet' });
        assert.equal(doc.getElementById('slide-style-form').hidden, true);
        assert.ok(method && endpoint);
    });

    test('a style needs a name', async () => {
        const { window, doc, requests, flashes } = await loadStylesPage();
        window.openStyleForm(null, null);
        doc.getElementById('slide-style-form').dispatchEvent(new window.Event('submit', { cancelable: true }));
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.deepEqual(flashes.at(-1), ['warning', 'Give the style a name.']);
        assert.ok(!requests.some(([m]) => m === 'POST'));
    });

    test('editing, deleting and making a default', async () => {
        const { window, doc, requests } = await loadStylesPage();
        window.openSlideStyles();
        const mine = doc.querySelectorAll('#slide-style-list .slide-style')[2];
        mine.querySelector('button').click();
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.deepEqual(requests.at(-1), ['PUT', '/api/slide-styles/default', { ref: 'style:5' }]);
        assert.match(doc.getElementById('slides-style-select').options[0].textContent, /Push/);
        const row = doc.querySelectorAll('#slide-style-list .slide-style')[2];
        [...row.querySelectorAll('button')].find(b => b.textContent === 'Edit').click();
        assert.equal(doc.getElementById('slide-style-transition-direction').value, 'from right');
        doc.getElementById('slide-style-form').dispatchEvent(new window.Event('submit', { cancelable: true }));
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.ok(requests.some(([m, e]) => m === 'PUT' && e === '/api/slide-styles/5'));
        window.openSlideStyles();
        const again = doc.querySelectorAll('#slide-style-list .slide-style')[2];
        [...again.querySelectorAll('button')].find(b => b.textContent === 'Delete').click();
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.ok(requests.some(([m, e]) => m === 'DELETE' && e === '/api/slide-styles/5'));
    });
});
