const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, fakeBootstrap } = require('./helpers');

function video(id, title, values = {}) {
    return { storyboard_id: id, project_title: title, video_id: id, video_title: `${title} video`, thumbnail_url: null,
        url: `https://www.youtube.com/watch?v=${id}`, video_format: 'tutorial', series: null, tags: [], hook_style: null,
        length_seconds: 725, published_at: '2026-10-01T00:00:00', views_7d: null, views_28d: null, views_total: null,
        avg_view_percent: null, ctr_percent: null, subscribers_gained: null, ...values };
}

const DATA = {
    group: 'format', metric: 'views_28d', channel_median: 2000, min_group_size: 5,
    videos: [
        video(1, 'Robot arm', { views_28d: 4000, ctr_percent: 5.25, published_at: '2026-10-01T00:00:00' }),
        video(2, 'Servo test', { views_28d: 1000, video_format: 'review', published_at: '2026-11-01T00:00:00' }),
        video(3, 'No stats', { video_format: null, published_at: null }),
    ],
    groups: [
        { name: 'tutorial', videos: 6, measured: 6, median: 4000, vs_channel: 2, too_few: false, storyboard_ids: [1] },
        { name: 'review', videos: 1, measured: 1, median: 1000, vs_channel: 0.5, too_few: true, storyboard_ids: [2] },
        { name: 'No format', videos: 1, measured: 0, median: null, vs_channel: null, too_few: true, storyboard_ids: [3] },
    ],
};

const LEARNINGS = { text: 'Channel learnings from FilmColab.', edited: false, edited_at: null,
    generated_text: 'Channel learnings from FilmColab.', data: { measured_videos: 2, published_videos: 3 } };

async function loadPerformance({ data = DATA, fail = false, saved = null } = {}) {
    const requests = [];
    const learningsCalls = [];
    const flashes = [];
    const window = await loadPage({
        template: 'performance.html',
        url: 'http://localhost/performance',
        scripts: ['app.js', 'performance.js'],
        setup: (w) => {
            w.localStorage.setItem('auth_token', 'tok');
            if (saved) w.localStorage.setItem('filmcolab.performance', saved);
            w.bootstrap = fakeBootstrap(w);
            w.fetch = () => new Promise(() => {});
        },
    });
    window.apiRequest = async (endpoint, options = {}) => {
        requests.push(endpoint);
        if (fail) throw new Error('Offline');
        if (endpoint === '/api/performance/learnings') {
            const method = options.method || 'GET';
            learningsCalls.push([method, options.body ? JSON.parse(options.body) : null]);
            if (method === 'PUT') return { ...LEARNINGS, text: JSON.parse(options.body).text, edited: true, edited_at: '2026-12-09T10:00:00Z' };
            return LEARNINGS;
        }
        return JSON.parse(JSON.stringify(data));
    };
    window.showFlashMessage = (message) => flashes.push(message);
    window.restorePerformanceView();
    await window.loadPerformance();
    return { window, doc: window.document, requests, flashes, learningsCalls };
}

const rowTitles = (doc) => [...doc.querySelectorAll('#perf-rows .perf-project')].map(a => a.textContent);

describe('performance dashboard', () => {
    test('counts are whole numbers', async () => {
        const { window } = await loadPerformance();
        assert.equal(window.perfCount(7119.5), '7,120');
    });

    test('groups show their median against the channel, too-few groups marked', async () => {
        const { doc } = await loadPerformance();
        assert.match(doc.getElementById('perf-channel').textContent, /Channel median: 2,000 views at 28 days/);
        const rows = [...doc.querySelectorAll('.perf-bar-row')];
        assert.equal(rows.length, 3);
        assert.match(rows[0].textContent, /Tutorial[\s\S]*4,000[\s\S]*2\.0× channel[\s\S]*6 of 6 videos/);
        assert.ok(rows[1].classList.contains('is-too-few'));
        assert.match(rows[1].textContent, /too few to judge/);
        assert.match(rows[2].textContent, /No numbers/);
        assert.equal(rows[0].querySelector('.perf-bar').style.width, '100%');
        assert.equal(rows[1].querySelector('.perf-bar').style.width, '25%');
        assert.equal(rows[0].querySelector('.perf-bar-channel').style.left, '50%');
        assert.equal(doc.getElementById('perf-count').textContent, '3 published videos');
    });

    test('the table is newest first, links to the project, and sorts by a column', async () => {
        const { window, doc } = await loadPerformance();
        assert.deepEqual(rowTitles(doc), ['Servo test', 'Robot arm', 'No stats']);
        assert.equal(doc.querySelector('#perf-rows .perf-project').getAttribute('href'), '/storyboards/2');
        const cells = [...doc.querySelectorAll('#perf-rows tr')[1].querySelectorAll('td')].map(td => td.textContent);
        assert.deepEqual(cells, ['Tutorial', '12:05', 'Oct 1, 2026', '–', '4,000', '–', '5.3%', '–']);
        window.sortPerformance('views_28d');
        assert.deepEqual(rowTitles(doc), ['Robot arm', 'Servo test', 'No stats']);
        assert.equal(doc.querySelector('[aria-sort]').getAttribute('aria-sort'), 'descending');
        window.sortPerformance('views_28d');
        assert.deepEqual(rowTitles(doc), ['Servo test', 'Robot arm', 'No stats'], 'unknowns stay last');
        window.sortPerformance('project_title');
        assert.deepEqual(rowTitles(doc), ['No stats', 'Robot arm', 'Servo test']);
        assert.equal(JSON.parse(window.localStorage.getItem('filmcolab.performance')).sort, 'project_title');
    });

    test('changing the grouping or measure reloads and is remembered', async () => {
        const { window, requests } = await loadPerformance({ saved: '{"group":"tag","metric":"bogus"}' });
        assert.equal(requests[0], '/api/performance?group=tag&metric=views_28d');
        window.setPerformanceView('metric', 'ctr_percent');
        assert.equal(requests.at(-1), '/api/performance?group=tag&metric=ctr_percent');
    });

    test('no videos shows how to link one; nothing measured says so', async () => {
        const empty = await loadPerformance({ data: { ...DATA, videos: [], groups: [] } });
        assert.equal(empty.doc.getElementById('perf-empty').hidden, false);
        assert.equal(empty.doc.getElementById('perf-content').hidden, true);
        const none = await loadPerformance({ data: { ...DATA, channel_median: null, videos: [DATA.videos[2]], groups: [DATA.groups[2]] } });
        assert.match(none.doc.getElementById('perf-channel').textContent, /No video has views at 28 days yet/);
        assert.equal(none.doc.getElementById('perf-count').textContent, '1 published video');
        assert.equal(none.doc.querySelector('.perf-bar-channel'), null);
    });

    test('a failed load says so', async () => {
        const { doc, flashes } = await loadPerformance({ fail: true });
        assert.match(flashes[0], /Couldn't load the numbers\. Offline/);
        assert.equal(doc.getElementById('perf-loading').hidden, true);
    });

    test('Export CSV downloads the file with the sign-in header', async () => {
        const { window, flashes } = await loadPerformance();
        const fetched = [];
        window.fetch = async (url, options) => {
            fetched.push([url, options.headers.Authorization]);
            return { ok: true, text: async () => 'a,b\n' };
        };
        window.URL.createObjectURL = () => 'blob:x';
        window.URL.revokeObjectURL = () => {};
        const clicked = [];
        window.HTMLAnchorElement.prototype.click = function () { clicked.push(this.download); };
        await window.exportPerformanceCsv();
        assert.deepEqual(fetched, [['/api/performance/export.csv', 'Bearer tok']]);
        assert.deepEqual(clicked, ['filmcolab_performance.csv']);
        window.fetch = async () => ({ ok: false });
        await window.exportPerformanceCsv();
        assert.match(flashes.at(-1), /Couldn't export the table/);
    });

    test('learnings for agents: the summary, an edit, and back to the summary', async () => {
        const { window, doc, learningsCalls } = await loadPerformance();
        await window.loadLearnings();
        const textarea = doc.getElementById('perf-learnings-text');
        assert.equal(textarea.value, 'Channel learnings from FilmColab.');
        assert.equal(doc.getElementById('perf-learnings-status').textContent, 'Built from the numbers of 2 of 3 videos.');
        assert.equal(doc.getElementById('perf-learnings-reset').hidden, true);
        textarea.value = '  Builds win.  ';
        await window.saveLearnings();
        assert.deepEqual(learningsCalls.at(-1), ['PUT', { text: 'Builds win.' }]);
        assert.match(doc.getElementById('perf-learnings-status').textContent, /Agents get your wording, saved Dec 9, 2026/);
        assert.equal(doc.getElementById('perf-learnings-reset').hidden, false);
        await window.resetLearnings();
        assert.equal(learningsCalls.at(-1)[0], 'DELETE');
        assert.equal(doc.getElementById('perf-learnings-reset').hidden, true);
        textarea.value = ' ';
        await window.saveLearnings();
        assert.match(doc.getElementById('perf-learnings-status').textContent, /Type the learnings/);
    });

    test('learnings that fail to load or save say so', async () => {
        const { window, doc } = await loadPerformance({ fail: true });
        await window.loadLearnings();
        assert.match(doc.getElementById('perf-learnings-status').textContent, /Couldn't load the learnings/);
        doc.getElementById('perf-learnings-text').value = 'x';
        await window.saveLearnings();
        assert.match(doc.getElementById('perf-learnings-status').textContent, /Couldn't save\. Offline/);
        await window.resetLearnings();
        assert.match(doc.getElementById('perf-learnings-status').textContent, /Couldn't go back to the summary/);
    });
});
