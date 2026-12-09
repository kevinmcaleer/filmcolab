const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, fakeBootstrap } = require('./helpers');

const VIDEO = { id: 1, video_id: 'dQw4w9WgXcQ', kind: 'main', is_main: true, title: 'Robot arm build',
    thumbnail_url: null, url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    published_at: '2026-11-01T17:00:00Z', duration_seconds: 725 };

function day(date, values, source = 'youtube') {
    return { day: date, source, views: null, likes: null, comments: null, impressions: null, ctr_percent: null,
        avg_view_percent: null, avg_view_seconds: null, watch_minutes: null, subscribers_gained: null, ...values };
}

const STATS = {
    video_id: 1, published_at: '2026-11-01T17:00:00Z', can_fetch: true,
    days: [day('2026-11-02', { views: 100 }), day('2026-11-08', { views: 900, impressions: 12000, ctr_percent: 4.5 }, 'manual')],
    milestones: { '24h': day('2026-11-02', { views: 100 }), '7d': day('2026-11-08', { views: 900, impressions: 12000, ctr_percent: 4.5 }), '28d': null },
};

async function loadStats({ role = 'owner', stats = STATS, fail = null } = {}) {
    const window = await loadPage({
        template: 'storyboard_detail.html',
        url: 'http://localhost/storyboards/7',
        scripts: ['app.js', 'dialogs.js', 'published_videos.js', 'video_stats.js'],
        setup: (w) => { w.bootstrap = fakeBootstrap(w); },
    });
    window.eval(`var storyboardId = 7; var storyboard = { id: 7, role: '${role}' };`);
    const requests = [];
    const flashes = [];
    window.showFlashMessage = (message) => flashes.push(message);
    window.apiRequest = async (endpoint, options = {}) => {
        const method = options.method || 'GET';
        requests.push([method, endpoint, options.body ? JSON.parse(options.body) : null]);
        if (endpoint === '/api/storyboards/7/videos') return { videos: [VIDEO] };
        if (fail && method !== 'GET') throw new Error(fail);
        if (endpoint.endsWith('/import')) return { imported: 2, first_day: '2026-11-02', last_day: '2026-11-03' };
        return stats;
    };
    await window.loadProjectVideos();
    return { window, doc: window.document, requests, flashes };
}

const panel = (doc) => doc.getElementById('video-stats-1');

describe('video stats', () => {
    test('Stats opens the chart and the milestones table, and closes again', async () => {
        const { window, doc } = await loadStats();
        assert.equal(panel(doc).hidden, true);
        window.toggleVideoStats(1);
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.equal(panel(doc).hidden, false);
        assert.equal(doc.querySelector('[aria-controls="video-stats-1"]').getAttribute('aria-expanded'), 'true');
        const line = panel(doc).querySelector('.video-stats-line').getAttribute('points').split(' ');
        assert.equal(line.length, 2);
        assert.match(panel(doc).querySelector('figcaption').textContent, /Total views since publishing, up to 900/);
        const labels = [...panel(doc).querySelectorAll('.video-stats-label')].map(t => t.textContent);
        assert.deepEqual(labels, ['Day 1', 'Day 7']);
        const rows = [...panel(doc).querySelectorAll('tbody tr')].map(tr => [...tr.children].map(c => c.textContent.trim()));
        assert.deepEqual(rows, [
            ['Views', '100', '900', '–'],
            ['Impressions', '–', '12,000', '–'],
            ['Click-through rate', '–', '4.5%', '–'],
        ]);
        window.toggleVideoStats(1);
        assert.equal(panel(doc).hidden, true);
    });

    test('hovering a day shows its views; leaving hides them', async () => {
        const { window, doc } = await loadStats();
        await window.loadVideoStats(1);
        const hit = panel(doc).querySelectorAll('.video-stats-hit')[1];
        hit.dispatchEvent(new window.Event('mouseenter'));
        assert.match(panel(doc).querySelector('.video-stats-tip').textContent, /900 views/);
        assert.equal(panel(doc).querySelector('.video-stats-dot').hasAttribute('hidden'), false);
        panel(doc).querySelector('svg').dispatchEvent(new window.Event('mouseleave'));
        assert.equal(panel(doc).querySelector('.video-stats-tip').textContent, '');
        assert.equal(panel(doc).querySelector('.video-stats-dot').hasAttribute('hidden'), true);
    });

    test('one day of views says the chart comes later; no publish date asks for one', async () => {
        const stats = { ...STATS, published_at: null, days: [STATS.days[0]],
            milestones: { '24h': null, '7d': null, '28d': null } };
        const { window, doc } = await loadStats({ stats });
        await window.loadVideoStats(1);
        assert.match(panel(doc).textContent, /once there are views for two days/);
        assert.match(panel(doc).textContent, /Type the publish date/);
    });

    test('viewers get no tools; without an API key there is no fetch button', async () => {
        const { window, doc } = await loadStats({ role: 'viewer' });
        await window.loadVideoStats(1);
        assert.equal(panel(doc).querySelector('.video-stats-tools'), null);
        const editor = await loadStats({ stats: { ...STATS, can_fetch: false } });
        await editor.window.loadVideoStats(1);
        assert.doesNotMatch(panel(editor.doc).textContent, /Fetch today's numbers/);
        assert.match(panel(editor.doc).textContent, /no YouTube API key/);
    });

    test("Fetch today's numbers posts to refresh", async () => {
        const { window, requests } = await loadStats();
        await window.loadVideoStats(1);
        await window.refreshVideoStats(1);
        assert.deepEqual(requests.at(-1).slice(0, 2), ['POST', '/api/storyboards/7/videos/1/stats/refresh']);
    });

    test('typed numbers send only the filled fields for the day', async () => {
        const { window, doc, requests } = await loadStats();
        await window.loadVideoStats(1);
        const form = panel(doc).querySelector('.video-stats-form');
        form.elements.day.value = '2026-11-29';
        form.elements.impressions.value = '15000.4';
        form.elements.ctr_percent.value = '5.2';
        await window.saveTypedStats({ preventDefault() {}, target: form }, 1);
        assert.deepEqual(requests.at(-1), ['PUT', '/api/storyboards/7/videos/1/stats/2026-11-29',
            { impressions: 15000, ctr_percent: 5.2 }]);
    });

    test('an empty form or a refusal shows a message', async () => {
        const { window, doc } = await loadStats({ fail: 'That day hasn\'t happened yet.' });
        await window.loadVideoStats(1);
        const form = panel(doc).querySelector('.video-stats-form');
        await window.saveTypedStats({ preventDefault() {}, target: form }, 1);
        assert.equal(doc.getElementById('video-stats-error-1').textContent, 'Type at least one number.');
        form.elements.views.value = '5';
        await window.saveTypedStats({ preventDefault() {}, target: form }, 1);
        assert.equal(doc.getElementById('video-stats-error-1').textContent, "That day hasn't happened yet.");
        await window.refreshVideoStats(1);
        await window.importVideoStats(1, { files: [{ text: async () => 'x' }] });
        assert.equal(doc.getElementById('video-stats-error-1').textContent, "That day hasn't happened yet.");
    });

    test('a Studio CSV is sent as text and the result is reported', async () => {
        const { window, requests, flashes } = await loadStats();
        await window.loadVideoStats(1);
        await window.importVideoStats(1, { files: [] });
        await window.importVideoStats(1, { files: [{ text: async () => 'Date,Views\n2026-11-02,100\n' }] });
        const post = requests.find(([method, endpoint]) => method === 'POST' && endpoint.endsWith('/import'));
        assert.deepEqual(post[2], { csv: 'Date,Views\n2026-11-02,100\n' });
        assert.match(flashes.at(-1), /Imported 2 days of numbers/);
    });

    test('a failed load says so; open stats reload when the list is redrawn', async () => {
        const { window, doc, requests } = await loadStats();
        window.apiRequest = async () => { throw new Error('Offline'); };
        await window.loadVideoStats(1);
        assert.match(panel(doc).textContent, /Couldn't load the numbers\. Offline/);
        const again = await loadStats();
        again.window.toggleVideoStats(1);
        await new Promise(resolve => setTimeout(resolve, 0));
        again.window.renderVideoList();
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.equal(panel(again.doc).hidden, false);
        assert.ok(again.requests.filter(([, endpoint]) => endpoint.endsWith('/stats')).length >= 2);
        assert.ok(requests.length > 0);
    });
});

describe('title and thumbnail changes', () => {
    const CHANGES = [
        { id: 5, day: '2026-11-05', field: 'title', before: 'Robot arm build', after: 'I built a <robot> arm', source: 'manual',
            note: 'Curiosity hook', views_per_day_before: 100, views_per_day_after: 300.4 },
        { id: 6, day: '2026-11-07', field: 'thumbnail', before: null, after: 'https://i.ytimg.com/new.jpg', source: 'youtube',
            note: null, views_per_day_before: null, views_per_day_after: null },
        { id: 7, day: '2026-12-30', field: 'thumbnail', before: null, after: null, source: 'manual',
            note: null, views_per_day_before: 5, views_per_day_after: null },
    ];

    test('changes are numbered on the chart and listed with views a day either side', async () => {
        const { window, doc } = await loadStats({ stats: { ...STATS, changes: CHANGES } });
        await window.loadVideoStats(1);
        const labels = [...panel(doc).querySelectorAll('.video-stats-change-label')].map(t => t.textContent);
        assert.deepEqual(labels, ['1', '2'], 'a change outside the chart is listed only');
        const items = [...panel(doc).querySelectorAll('.video-changes li')].map(li => li.textContent.replace(/\s+/g, ' ').trim());
        assert.match(items[0], /Nov 5, 2026: Title changed from "Robot arm build" to "I built a <robot> arm" Curiosity hook Views a day: 100 the week before, 300 the week after Remove/);
        assert.match(items[1], /Thumbnail changed \(new image\), found on YouTube/);
        assert.doesNotMatch(items[1], /Views a day/);
        assert.match(items[2], /5 the week before, unknown the week after/);
        assert.equal(panel(doc).querySelector('.video-changes a').getAttribute('href'), 'https://i.ytimg.com/new.jpg');
    });

    test('an editor logs a change; a viewer has no form or Remove', async () => {
        const { window, doc, requests } = await loadStats({ stats: { ...STATS, changes: CHANGES } });
        await window.loadVideoStats(1);
        const form = panel(doc).querySelector('.video-change-form');
        form.elements.field.value = 'title';
        form.elements.day.value = '2026-11-20';
        form.elements.after.value = 'New title';
        form.elements.note.value = 'Shorter';
        await window.logVideoChange({ preventDefault() {}, target: form }, 1);
        const post = requests.find(([method, endpoint]) => method === 'POST' && endpoint.endsWith('/changes'));
        assert.deepEqual(post, ['POST', '/api/storyboards/7/videos/1/changes',
            { field: 'title', day: '2026-11-20', after: 'New title', note: 'Shorter' }]);
        await window.deleteVideoChange(1, 5);
        assert.deepEqual(requests.at(-1).slice(0, 2), ['DELETE', '/api/storyboards/7/videos/1/changes/5']);
        const viewer = await loadStats({ role: 'viewer', stats: { ...STATS, changes: CHANGES } });
        await viewer.window.loadVideoStats(1);
        assert.equal(panel(viewer.doc).querySelector('.video-change-form'), null);
        assert.doesNotMatch(panel(viewer.doc).textContent, /Remove/);
    });

    test('a refused change shows the reason', async () => {
        const { window, doc } = await loadStats({ fail: 'Type the new title.' });
        await window.loadVideoStats(1);
        const form = panel(doc).querySelector('.video-change-form');
        await window.logVideoChange({ preventDefault() {}, target: form }, 1);
        assert.equal(doc.getElementById('video-stats-error-1').textContent, 'Type the new title.');
        await window.deleteVideoChange(1, 5);
        assert.equal(doc.getElementById('video-stats-error-1').textContent, 'Type the new title.');
    });
});
