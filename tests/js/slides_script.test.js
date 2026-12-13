const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, fakeBootstrap } = require('./helpers');

const DECK = [
    '<!-- section: title aaaa1111 -->',
    '# Robot arm',
    '',
    '---',
    '',
    '<!-- section: parts bbbb2222 -->',
    '<!-- build: body, dissolve -->',
    '# What you need',
    '',
    '- A Pico',
    '',
    '???',
    'Hold them up.',
    '',
    '---',
    '',
    '<!-- section: gone cccc3333 -->',
    '# Old section',
    '',
    '---',
    '',
    '# My own slide',
].join('\n');

const SECTIONS = [
    { key: 'title', title: 'Robot arm', hash: 'aaaa1111', markdown: '<!-- section: title aaaa1111 -->\n# Robot arm' },
    { key: 'parts', title: 'What you need', hash: 'dddd4444', markdown: '<!-- section: parts dddd4444 -->\n# What you need\n\n- A Pico W\n- Servos' },
];

async function loadPageWith({ markdown = DECK, role = 'owner', fromScript = null } = {}) {
    const window = await loadPage({
        template: 'slides.html',
        context: { storyboard_id: 3, stage_page: 'slides' },
        url: 'http://localhost/storyboards/3/slides',
        scripts: ['app.js', 'slides_markdown.js', 'slides_download.js', 'slides.js', 'script_versions.js', 'slides_script.js'],
        setup: (w) => w.localStorage.setItem('auth_token', 'test-token'),
    });
    const requests = [];
    const flashes = [];
    window.bootstrap = fakeBootstrap(window);
    window.showFlashMessage = (message, type) => flashes.push([type, message]);
    window.apiRequest = async (endpoint, options = {}) => {
        const method = options.method || 'GET';
        requests.push([method, endpoint]);
        if (endpoint === '/api/storyboards/3') return { id: 3, title: 'Robot arm', role };
        if (endpoint === '/api/storyboards/3/slides' && method === 'GET') return { markdown, pictures: {} };
        if (endpoint === '/api/storyboards/3/slides' && method === 'PUT') return { markdown: JSON.parse(options.body).markdown, pictures: {} };
        if (endpoint === '/api/storyboards/3/slides/script-sections') return SECTIONS;
        if (endpoint === '/api/storyboards/3/slides/from-script') return fromScript;
        if (endpoint === '/api/storyboards/3/cards') return { cards: [] };
        return {};
    };
    await window.initSlidesPage();
    await new Promise(resolve => setTimeout(resolve, 0));
    return { window, doc: window.document, requests, flashes };
}

const metaOf = (doc, i) => doc.querySelectorAll('#slide-list .slide-item')[i].querySelector('.slide-meta');

describe('slides from the script (issue 446)', () => {
    test('marks slides whose section changed or went, and leaves the rest', async () => {
        const { doc } = await loadPageWith();
        assert.equal(metaOf(doc, 0).querySelector('.slide-script-state'), null);
        assert.equal(metaOf(doc, 1).querySelector('.slide-script-state').textContent, 'Script changed Review');
        assert.equal(metaOf(doc, 2).querySelector('.slide-script-state').textContent, 'Not in the script now');
        assert.equal(metaOf(doc, 3).querySelector('.slide-script-state'), null);
    });

    test('review shows the difference; the script\'s version keeps settings and notes', async () => {
        const { doc } = await loadPageWith();
        metaOf(doc, 1).querySelector('.slide-script-review').click();
        assert.match(doc.getElementById('slide-review-diff').textContent, /- - A Pico\n\+ - A Pico W/);
        doc.getElementById('slide-review-use').click();
        const value = doc.getElementById('slides-editor').value;
        assert.match(value, /<!-- section: parts dddd4444 -->\n<!-- build: body, dissolve -->\n# What you need\n\n- A Pico W\n- Servos\n\n\?\?\?\nHold them up\.\n\n---/);
        assert.equal(metaOf(doc, 1).querySelector('.slide-script-state'), null);
    });

    test('keeping my slide only brings its link up to date', async () => {
        const { doc } = await loadPageWith();
        metaOf(doc, 1).querySelector('.slide-script-review').click();
        doc.getElementById('slide-review-keep').click();
        const value = doc.getElementById('slides-editor').value;
        assert.equal(value, DECK.replace('parts bbbb2222', 'parts dddd4444'));
    });

    test('making slides puts the new deck in and says how many were added', async () => {
        const { window, doc, flashes } = await loadPageWith({ markdown: '', fromScript: { markdown: SECTIONS.map(s => s.markdown).join('\n\n---\n\n'), added: 2 } });
        assert.equal(doc.getElementById('slides-empty').hidden, false);
        await window.makeSlidesFromScript();
        assert.equal(doc.querySelectorAll('#slide-list .slide-item').length, 2);
        assert.deepEqual(flashes.at(-1), ['success', 'Added 2 slides from the script. Earlier slides are in History.']);
    });

    test('nothing new to add says so', async () => {
        const { window, flashes } = await loadPageWith({ fromScript: { markdown: DECK, added: 0 } });
        await window.makeSlidesFromScript();
        assert.deepEqual(flashes.at(-1), ['info', 'Every section of the script already has a slide.']);
    });

    test('viewers get no button and no review', async () => {
        const { doc } = await loadPageWith({ role: 'viewer' });
        assert.equal(doc.getElementById('slides-from-script').hidden, true);
        assert.equal(metaOf(doc, 1).querySelector('.slide-script-review'), null);
    });

    test('copy cue gives a // Slide: line for the script', async () => {
        const { window, doc, flashes } = await loadPageWith();
        let copied = null;
        Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: async (t) => { copied = t; } }, configurable: true });
        metaOf(doc, 1).querySelector('.slide-cue-copy').click();
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.equal(copied, '// Slide: What you need');
        assert.equal(flashes.at(-1)[0], 'success');
    });
});
