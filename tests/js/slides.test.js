const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { parseSlides, slideAtLine, slideSetting } = require('../../app/static/js/slides_markdown.js');
const { loadPage, fakeBootstrap } = require('./helpers');

const DECK = [
    '<!-- transition: wipe 0.75s -->',
    '# Robot arms',
    '## Build one on your desk',
    '',
    '---',
    '',
    '<!-- build: body, fade and move, by bullet -->',
    '# Why robots?',
    '',
    '- They\'re fun',
    '  - Mostly',
    'A plain line',
    'that carries on',
    '',
    '| Robot | Legs |',
    '| --- | --- |',
    '| Dog | 4 |',
    '',
    '![A robot arm](https://example.com/arm.png)',
    '![Demo](demo.mp4 "100,600 640x360")',
    '',
    '???',
    'Keep this short.',
    '- not a bullet',
].join('\n');

describe('slide markdown (issue 445)', () => {
    test('splits slides on --- and reads titles, subtitles and settings', () => {
        const slides = parseSlides(DECK);
        assert.equal(slides.length, 2);
        assert.equal(slides[0].title, 'Robot arms');
        assert.equal(slides[0].subtitle, 'Build one on your desk');
        assert.equal(slideSetting(slides[0], 'transition'), 'wipe 0.75s');
        assert.equal(slideSetting(slides[0], 'layout'), null);
        assert.deepEqual([slides[0].start, slides[1].start], [0, 5]);
    });

    test('reads bullets with their level, paragraphs, tables, images and notes', () => {
        const slide = parseSlides(DECK)[1];
        assert.deepEqual(slide.paragraphs, [
            { text: 'They\'re fun', level: 0, bullet: true },
            { text: 'Mostly', level: 1, bullet: true },
            { text: 'A plain line that carries on', level: 0, bullet: false },
        ]);
        assert.deepEqual(slide.tables, [{ rows: [['Robot', 'Legs'], ['Dog', '4']], headerRows: 1 }]);
        assert.deepEqual(slide.images.map(i => [i.alt, i.frame, i.media]),
            [['A robot arm', null, false], ['Demo', '100,600 640x360', true]]);
        assert.equal(slide.notes, 'Keep this short.\n- not a bullet');
        assert.equal(slideSetting(slide, 'build'), 'body, fade and move, by bullet');
    });

    test('a ## after body text is not a subtitle, and --- in a code fence is not a new slide', () => {
        const slides = parseSlides('# One\nText\n## Later\n```\n---\n```\n\n---\n\n---\n');
        assert.equal(slides.length, 1);
        assert.equal(slides[0].subtitle, null);
    });

    test('finds the slide at a line', () => {
        const slides = parseSlides(DECK);
        assert.equal(slideAtLine(slides, 0), 0);
        assert.equal(slideAtLine(slides, 4), 0);
        assert.equal(slideAtLine(slides, 9), 1);
        assert.equal(slideAtLine([], 3), -1);
    });
});

async function loadSlidesPage({ markdown = DECK, role = 'owner', versions = [], cards = [], pictures = {} } = {}) {
    const window = await loadPage({
        template: 'slides.html',
        context: { storyboard_id: 3, stage_page: 'slides' },
        url: 'http://localhost/storyboards/3/slides',
        scripts: ['app.js', 'slides_markdown.js', 'slides_download.js', 'slides.js'],
        setup: (w) => w.localStorage.setItem('auth_token', 'test-token'),
    });
    const requests = [];
    const flashes = [];
    window.bootstrap = fakeBootstrap(window);
    window.showFlashMessage = (message, type) => flashes.push([type, message]);
    window.apiRequest = async (endpoint, options = {}) => {
        const method = options.method || 'GET';
        requests.push([method, endpoint, options.body ? JSON.parse(options.body) : null]);
        if (endpoint === '/api/storyboards/3') return { id: 3, title: 'Robot arm', role };
        if (endpoint === '/api/storyboards/3/slides' && method === 'GET') return { markdown, slides: 2, exists: true, pictures };
        if (endpoint === '/api/storyboards/3/cards') return { cards };
        if (endpoint === '/api/storyboards/3/slides' && method === 'PUT') return { markdown: JSON.parse(options.body).markdown };
        if (endpoint === '/api/storyboards/3/slides/versions') return versions;
        if (endpoint.endsWith('/restore')) return { markdown: '# Put back' };
        return null;
    };
    await window.initSlidesPage();
    return { window, doc: window.document, requests, flashes };
}

describe('the Slides page (issue 445)', () => {
    test('shows the markdown and a preview of each slide', async () => {
        const { doc } = await loadSlidesPage();
        assert.equal(doc.getElementById('slides-editor').value, DECK);
        assert.equal(doc.getElementById('slides-project-name').textContent, 'Robot arm');
        const items = doc.querySelectorAll('#slide-list .slide-item');
        assert.equal(items.length, 2);
        assert.equal(items[0].querySelector('.slide-heading').textContent, 'Robot arms');
        assert.ok(items[0].querySelector('.slide-frame').classList.contains('slide-frame-title'));
        assert.equal(items[0].querySelector('.slide-meta').textContent, '1Transition: wipe 0.75s');
        assert.equal(items[1].querySelectorAll('.slide-body li').length, 2);
        assert.equal(items[1].querySelector('img.slide-picture').getAttribute('src'), 'https://example.com/arm.png');
        assert.equal(items[1].querySelector('.slide-picture-missing').textContent, 'Demo');
        assert.equal(items[1].querySelector('.slide-notes').textContent, 'Keep this short.\n- not a bullet');
        assert.equal(doc.getElementById('slides-count').textContent, '2 slides');
        assert.equal(doc.getElementById('slides-empty').hidden, true);
    });

    test('an empty deck shows how to start', async () => {
        const { doc } = await loadSlidesPage({ markdown: '' });
        assert.equal(doc.getElementById('slides-empty').hidden, false);
        assert.equal(doc.getElementById('slides-count').textContent, '');
    });

    test('typing updates the preview and saves as typed', async () => {
        const { window, doc, requests } = await loadSlidesPage({ markdown: '# One' });
        const editor = doc.getElementById('slides-editor');
        editor.value = '# One\n---\n# Two';
        editor.dispatchEvent(new window.Event('input'));
        assert.equal(doc.querySelectorAll('#slide-list .slide-item').length, 2);
        await window.saveSlides();
        assert.deepEqual(requests.at(-1), ['PUT', '/api/storyboards/3/slides', { markdown: '# One\n---\n# Two' }]);
        assert.equal(doc.getElementById('slides-save-state').textContent, 'Saved');
        await window.saveSlides();
        assert.equal(requests.filter(([method]) => method === 'PUT').length, 1, 'an unchanged deck is not sent again');
    });

    test('pressing a slide puts the cursor on it and marks it', async () => {
        const { window, doc } = await loadSlidesPage();
        window.goToSlide(1);
        const editor = doc.getElementById('slides-editor');
        assert.equal(editor.value.slice(editor.selectionStart).split('\n')[0], '<!-- build: body, fade and move, by bullet -->');
        assert.ok(doc.querySelectorAll('#slide-list .slide-item')[1].classList.contains('here'));
    });

    test('a viewer reads the markdown but cannot change it', async () => {
        const { doc } = await loadSlidesPage({ role: 'viewer', versions: [{ id: 4, created_at: '2026-12-13T09:00:00Z', slides: 1 }] });
        assert.equal(doc.getElementById('slides-editor').readOnly, true);
    });

    test('history lists earlier versions and puts one back', async () => {
        const versions = [{ id: 4, created_at: '2026-12-13T09:00:00Z', author: 'kev', slides: 1 }];
        const { window, doc, requests, flashes } = await loadSlidesPage({ versions });
        await window.openSlidesHistory();
        const rows = doc.querySelectorAll('#slides-version-list .slides-version');
        assert.equal(rows.length, 1);
        assert.match(rows[0].textContent, /kev · 1 slide/);
        rows[0].querySelector('button').click();
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.deepEqual(requests.at(-1).slice(0, 2), ['POST', '/api/storyboards/3/slides/versions/4/restore']);
        assert.equal(doc.getElementById('slides-editor').value, '# Put back');
        assert.equal(flashes.at(-1)[0], 'success');
    });
});

describe('downloading the slides (issue 448)', () => {
    function fakeFetch(window, { ok = true, missing = [], detail = '' } = {}) {
        const calls = [];
        window.URL.createObjectURL = () => 'blob:x';
        window.URL.revokeObjectURL = () => {};
        window.fetch = async (url, options) => {
            calls.push([url, options.headers.Authorization]);
            const headers = new Map([
                ['content-disposition', 'attachment; filename="Robot arm.key"'],
                ['x-slides-missing', JSON.stringify(missing)],
                ['content-type', ok ? 'application/x-iwork-keynote-sffkey' : 'application/json'],
            ]);
            return {
                ok, headers: { get: (name) => headers.get(name.toLowerCase()) || null },
                blob: async () => new window.Blob(['key']), json: async () => ({ detail }),
            };
        };
        return calls;
    }

    test('names each picture left out, by slide', () => {
        const { missingPictureLines } = require('../../app/static/js/slides_download.js');
        assert.deepEqual(missingPictureLines([{ slide: 3, src: 'https://x.com/a/arm.png', reason: "isn't a picture from this project" }]),
            ["Slide 3: arm.png isn't a picture from this project."]);
    });

    test('the menu saves first, then downloads the chosen size', async () => {
        const { window, doc, requests, flashes } = await loadSlidesPage({ markdown: '# One' });
        const calls = fakeFetch(window);
        doc.getElementById('slides-editor').value = '# One changed';
        doc.querySelector('[data-download="keynote"][data-aspect="4:3"]').click();
        await new Promise(resolve => setTimeout(resolve, 10));
        assert.equal(requests.at(-1)[0], 'PUT');
        assert.deepEqual(calls, [['/api/storyboards/3/slides/keynote?aspect=4%3A3', 'Bearer test-token']]);
        assert.deepEqual(flashes.at(-1), ['success', 'Keynote file downloaded.']);
    });

    test('pictures left out are listed in a warning', async () => {
        const { window, flashes } = await loadSlidesPage();
        fakeFetch(window, { missing: [{ slide: 2, src: 'x.png', reason: 'is gone' }] });
        await window.downloadSlidesKeynote(3);
        assert.deepEqual(flashes.at(-1), ['warning', 'Keynote file downloaded without 1 picture. Slide 2: x.png is gone.']);
    });

    test('a refused download says why', async () => {
        const { window, flashes } = await loadSlidesPage();
        fakeFetch(window, { ok: false, detail: 'There are no slides yet. Write one first.' });
        await window.downloadSlidesMarkdown(3);
        assert.deepEqual(flashes.at(-1), ['danger', "Couldn't download the slides. There are no slides yet. Write one first."]);
    });

    test('the slide markdown downloads too', async () => {
        const { window, flashes } = await loadSlidesPage();
        const calls = fakeFetch(window);
        await window.downloadSlidesMarkdown(3);
        assert.equal(calls[0][0], '/api/storyboards/3/slides/markdown');
        assert.deepEqual(flashes.at(-1), ['success', 'Slide markdown downloaded.']);
    });
});

describe('shot pictures on slides (issue 448)', () => {
    const CARDS = [
        { id: 12, card_type: 'shot', title: 'Arm close up', picture_url: '/api/pictures/pictures/3/12-a.jpg?e=1&s=2' },
        { id: 13, card_type: 'shot', title: 'No picture', picture_url: null },
        { id: 2, card_type: 'scene', title: 'Hook' },
    ];

    test('lists the shots with a picture and puts one in at the cursor', async () => {
        const { doc } = await loadSlidesPage({ markdown: '# One', cards: CARDS });
        await new Promise(resolve => setTimeout(resolve, 0));
        const items = doc.querySelectorAll('#slides-shot-menu .slides-shot-item');
        assert.equal(doc.getElementById('slides-shot-picture').hidden, false);
        assert.deepEqual([...items].map(i => i.textContent), ['Arm close up']);
        const editor = doc.getElementById('slides-editor');
        editor.setSelectionRange(5, 5);
        items[0].click();
        assert.equal(editor.value, '# One\n![Arm close up](shot:12)\n');
        assert.equal(doc.querySelector('#slide-list img.slide-picture').getAttribute('src'), CARDS[0].picture_url);
    });

    test('the preview shows a saved shot picture, and viewers get no picker', async () => {
        const pictures = { 'shot:12': '/api/pictures/pictures/3/12-a.jpg' };
        const { doc } = await loadSlidesPage({ markdown: '# One\n![A](shot:12)', pictures, cards: CARDS, role: 'viewer' });
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.equal(doc.querySelector('#slide-list img.slide-picture').getAttribute('src'), pictures['shot:12']);
        assert.equal(doc.getElementById('slides-shot-picture').hidden, true);
    });
});

describe('Slides for Keynote on the project page (issue 448)', () => {
    test('fetches the download code only when asked', async () => {
        const fs = require('node:fs');
        const page = fs.readFileSync(require('node:path').join(__dirname, '..', '..', 'app', 'templates', 'storyboard_detail.html'), 'utf8');
        assert.ok(!page.includes('slides_download.js'), 'not loaded with the page');
        assert.match(page, /data-page-action="downloadProjectSlides"/);
    });
});
