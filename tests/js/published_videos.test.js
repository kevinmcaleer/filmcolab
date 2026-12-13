const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, fakeBootstrap, settle } = require('./helpers');

const MAIN = { id: 1, video_id: 'dQw4w9WgXcQ', kind: 'main', is_main: true, title: 'Robot arm build',
    thumbnail_url: 'https://i.ytimg.com/vi/a/hq.jpg', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    published_at: '2026-12-01T17:00:00Z', duration_seconds: 725 };
const SHORT = { id: 2, video_id: 'abcdefghijk', kind: 'short', is_main: false, title: null, thumbnail_url: null,
    url: 'https://www.youtube.com/shorts/abcdefghijk', published_at: null, duration_seconds: null };

// The project page with only the published videos module, against an in-memory videos API
async function loadVideos({ role = 'owner', videos = [MAIN, SHORT] } = {}) {
    const shown = [];
    const window = await loadPage({
        template: 'storyboard_detail.html',
        url: 'http://localhost/storyboards/7',
        scripts: ['app.js', 'dialogs.js', 'published_videos.js'],
        setup: (w) => {
            const bootstrap = fakeBootstrap(w);
            const instance = bootstrap.Modal.getOrCreateInstance;
            bootstrap.Modal.getOrCreateInstance = (el) => {
                const modal = instance(el);
                return { ...modal, show: () => { shown.push(el.id); modal.show(); } };
            };
            w.bootstrap = bootstrap;
        },
    });
    window.eval(`var storyboardId = 7; var storyboard = { id: 7, role: '${role}' };`);
    let list = videos.map(v => ({ ...v }));
    const requests = [];
    window.apiRequest = async (endpoint, options = {}) => {
        const method = options.method || 'GET';
        const body = options.body ? JSON.parse(options.body) : null;
        requests.push([method, endpoint, body]);
        if (method === 'GET') return { videos: list };
        if (method === 'POST') {
            if (body.url === 'bad') throw new Error("That isn't a YouTube video link.");
            const video = { ...SHORT, id: 3, video_id: 'zzzzzzzzzzz', title: null, is_main: false };
            list.push(video);
            return video;
        }
        const id = Number(endpoint.split('/').pop());
        if (method === 'PUT') {
            if (body.is_main) list.forEach(v => { v.is_main = v.id === id; });
            Object.assign(list.find(v => v.id === id), body);
            return list.find(v => v.id === id);
        }
        if (method === 'DELETE') list = list.filter(v => v.id !== id);
        return null;
    };
    window.showFlashMessage = () => {};
    await window.loadProjectVideos();
    return { window, doc: window.document, requests, shown };
}

const rows = (doc) => [...doc.querySelectorAll('.video-row')];

describe('published videos', () => {
    test('the main video shows on the top bar, linking to YouTube', async () => {
        const { doc } = await loadVideos();
        const bar = doc.getElementById('bar-video');
        assert.equal(bar.hidden, false);
        assert.equal(bar.getAttribute('href'), MAIN.url);
        assert.equal(bar.querySelector('img').getAttribute('src'), MAIN.thumbnail_url);
        assert.match(bar.getAttribute('aria-label'), /Watch "Robot arm build" on YouTube/);
    });

    test('with no videos the bar link is hidden and the dialog says why to link one', async () => {
        const { window, doc, shown } = await loadVideos({ videos: [] });
        assert.equal(doc.getElementById('bar-video').hidden, true);
        window.openVideosModal();
        assert.deepEqual(shown, ['videosModal']);
        assert.equal(doc.getElementById('videos-empty').hidden, false);
    });

    test('each video row shows title, kind, date and length; an untitled one says how to fix it', async () => {
        const { doc } = await loadVideos();
        const [main, short] = rows(doc);
        assert.match(main.textContent, /Robot arm build/);
        assert.match(main.querySelector('.video-row-meta').textContent, /Main video · Published Dec 1, 2026 · 12m 5s/);
        assert.match(main.textContent, /Main/);
        assert.match(short.textContent, /Untitled video/);
        assert.match(short.textContent, /Choose Edit to type it/);
        assert.match(short.textContent, /Make main/);
        assert.doesNotMatch(main.textContent, /Make main/);
    });

    test('viewers see the videos and their stats but no link form or other actions', async () => {
        const { window, doc } = await loadVideos({ role: 'viewer' });
        window.openVideosModal();
        assert.equal(doc.getElementById('video-link-form').hidden, true);
        const buttons = [...doc.querySelectorAll('.video-row')[0].querySelectorAll('.video-row-actions button')];
        assert.deepEqual(buttons.map(b => b.textContent.trim()), ['Stats']);
    });

    test('linking posts the link and opens Edit when the title could not be found', async () => {
        const { window, doc, requests } = await loadVideos();
        const form = doc.getElementById('video-link-form');
        form.elements.url.value = ' https://youtu.be/zzzzzzzzzzz ';
        form.elements.kind.value = 'short';
        await window.linkVideo(form);
        assert.deepEqual(requests.find(([m]) => m === 'POST'), ['POST', '/api/storyboards/7/videos', { url: 'https://youtu.be/zzzzzzzzzzz', kind: 'short' }]);
        assert.ok(doc.querySelector('.video-row[data-video-id="3"] .video-edit-form'));
    });

    test('a refused link shows the reason under the field', async () => {
        const { window, doc } = await loadVideos();
        const form = doc.getElementById('video-link-form');
        form.elements.url.value = 'bad';
        await window.linkVideo(form);
        assert.match(doc.getElementById('video-link-error').textContent, /isn't a YouTube video link/);
    });

    test('Make main moves the main video', async () => {
        const { window, doc, requests } = await loadVideos();
        await window.makeMainVideo(2);
        assert.deepEqual(requests.find(([m]) => m === 'PUT'), ['PUT', '/api/storyboards/7/videos/2', { is_main: true }]);
        assert.equal(doc.getElementById('bar-video').getAttribute('href'), SHORT.url);
    });

    test('Edit saves typed details', async () => {
        const { window, doc, requests } = await loadVideos();
        window.editVideoDetails(2);
        const form = doc.querySelector('.video-edit-form');
        form.elements.title.value = 'Pico short';
        form.elements.published.value = '2026-12-05';
        form.elements.video_length.value = '0:45';
        await form.onsubmit(new window.Event('submit'));
        assert.deepEqual(requests.find(([m]) => m === 'PUT')[2],
            { title: 'Pico short', kind: 'short', published_at: '2026-12-05T00:00:00Z', duration_seconds: 45 });
    });

    test('a length that is not minutes:seconds is refused in the row', async () => {
        const { window, doc, requests } = await loadVideos();
        window.editVideoDetails(1);
        const form = doc.querySelector('.video-edit-form');
        form.elements.video_length.value = 'long';
        await form.onsubmit(new window.Event('submit'));
        assert.match(form.querySelector('[role="alert"]').textContent, /minutes:seconds/);
        assert.ok(!requests.some(([m]) => m === 'PUT'));
        assert.equal(window.parseVideoLength('1:02:05'), 3725);
    });

    test('Unlink asks first, then removes the row', async () => {
        const { window, doc, requests } = await loadVideos();
        const done = window.unlinkVideo(2);
        await settle();
        assert.equal(doc.getElementById('app-dialog-title').textContent, 'Unlink this video?');
        doc.getElementById('app-dialog-confirm').click();
        await done;
        assert.ok(requests.some(([m, e]) => m === 'DELETE' && e === '/api/storyboards/7/videos/2'));
        assert.equal(rows(doc).length, 1);
    });

    test('titles are escaped', async () => {
        const { doc } = await loadVideos({ videos: [{ ...MAIN, title: '<img src=x onerror=alert(1)>' }] });
        assert.equal(doc.querySelector('.video-row-title img'), null);
    });
});

describe('the final cut in the Learn view (issue 438)', () => {
    test('opening the videos shows the final cut against the plan', async () => {
        const window = await loadPage({
            template: 'storyboard_detail.html',
            url: 'http://localhost/storyboards/7',
            scripts: ['app.js', 'dialogs.js', 'final_cut.js', 'published_videos.js'],
            setup: (w) => { w.bootstrap = fakeBootstrap(w); },
        });
        window.eval("var storyboardId = 7; var storyboard = { id: 7, role: 'owner' };");
        const report = { cut_id: 4, title: 'Final', real_seconds: 615, target_seconds: 600, planned_seconds: 590,
            words: 0, measured_words_per_minute: null, words_per_minute: 150, suggest_words_per_minute: null,
            all_placed: true, sections: [] };
        window.apiRequest = async (endpoint) => (endpoint === '/api/storyboards/7/final-cut' ? report : { videos: [] });
        await window.openVideosModal();
        const section = window.document.getElementById('videos-final');
        assert.equal(section.hidden, false);
        assert.equal(section.querySelector('.final-cut-summary').textContent,
            '"Final" runs 10m 15s. Your target was 10m, so it is 15s long. The storyboard planned 9m 50s.');
    });
});
