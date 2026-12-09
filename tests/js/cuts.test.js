const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, fakeBootstrap } = require('./helpers');

const READY = {
    id: 7, storyboard_id: 3, title: 'Rough cut', status: 'ready', progress: 100, size_bytes: 5 * 1024 ** 3,
    received_bytes: 5 * 1024 ** 3, chunk_size: 4, duration_seconds: 65.2, fps_num: 30000, fps_den: 1001,
    width: 1920, height: 1080, poster_url: '/api/cuts/7/media/poster?token=t', proxy_url: '/api/cuts/7/media/proxy?token=t',
};

async function loadCutsPage({ cuts = [], role = 'owner' } = {}) {
    const window = await loadPage({
        template: 'cuts.html',
        context: { storyboard_id: 3 },
        url: 'http://localhost/storyboards/3/cuts',
        scripts: ['app.js', 'dialogs.js', 'cuts.js'],
        setup: (w) => w.localStorage.setItem('auth_token', 'test-token'),
    });
    const requests = [];
    const flashes = [];
    window.bootstrap = fakeBootstrap(window);
    window.showFlashMessage = (message, type) => flashes.push([type, message]);
    window.apiRequest = async (endpoint, options = {}) => {
        const method = options.method || 'GET';
        requests.push([method, endpoint, options.body ? JSON.parse(options.body) : null]);
        if (endpoint === '/api/storyboards/3') return { id: 3, title: 'Launch film', role };
        if (endpoint === '/api/storyboards/3/cuts' && method === 'GET') return cuts;
        if (endpoint === '/api/storyboards/3/cuts' && method === 'POST') {
            const body = JSON.parse(options.body);
            const cut = { id: 9, title: 'new', status: 'uploading', progress: 0, size_bytes: body.size, received_bytes: 0, chunk_size: 4 };
            cuts = [cut, ...cuts];
            return cut;
        }
        return null;
    };
    return { window, requests, flashes };
}

describe('cut status text', () => {
    test('a ready cut shows length, frame rate, size and file size', async () => {
        const { window } = await loadCutsPage();
        assert.equal(window.cutStatusText(READY), '1m 5s · 29.97 fps · 1920×1080 · 5.0 GB');
    });

    test('uploading, stopped, processing and failed cuts', async () => {
        const { window } = await loadCutsPage();
        const uploading = { ...READY, status: 'uploading', size_bytes: 200, received_bytes: 50 };
        assert.equal(window.cutStatusText(uploading, { sent: 100 }), 'Uploading… 50%');
        assert.match(window.cutStatusText(uploading), /Upload stopped at 25%\. Pick the same file again/);
        assert.equal(window.cutStatusText({ ...READY, status: 'processing', progress: 40 }), 'Making a playable copy… 40%');
        assert.equal(window.cutStatusText({ ...READY, status: 'failed', error: 'No video.' }), 'No video.');
    });

    test('formatBytes', async () => {
        const { window } = await loadCutsPage();
        assert.equal(window.formatBytes(512), '512 bytes');
        assert.equal(window.formatBytes(1536), '1.5 KB');
        assert.equal(window.formatBytes(350 * 1024 ** 2), '350 MB');
    });
});

describe('the cuts page', () => {
    test('lists cuts and lets an owner upload', async () => {
        const { window } = await loadCutsPage({ cuts: [READY] });
        await window.initCutsPage();
        const doc = window.document;
        assert.equal(doc.getElementById('cuts-project-name').textContent, 'Launch film');
        assert.equal(doc.getElementById('cut-upload-button').hidden, false);
        const row = doc.querySelector('.cut-row');
        assert.equal(row.querySelector('.cut-title').textContent, 'Rough cut');
        assert.equal(row.querySelector('img.cut-thumb').getAttribute('src'), READY.poster_url);
        assert.ok(row.querySelector('[data-action="delete"]'));
    });

    test('viewers see cuts but no upload or menu', async () => {
        const { window } = await loadCutsPage({ cuts: [READY], role: 'viewer' });
        await window.initCutsPage();
        assert.equal(window.document.getElementById('cut-upload-button').hidden, true);
        assert.equal(window.document.querySelector('[data-action="delete"]'), null);
    });

    test('an empty project says so', async () => {
        const { window } = await loadCutsPage();
        await window.initCutsPage();
        assert.equal(window.document.getElementById('cuts-empty').hidden, false);
    });
});

describe('chunked upload', () => {
    function fakeFile(window, text) {
        const file = new window.Blob([text]);
        file.name = 'cut.mov';
        file.lastModified = 1;
        return Object.assign(file, { name: 'cut.mov', lastModified: 1 });
    }

    test('sends the file in chunks and follows the server after a conflict', async () => {
        const { window } = await loadCutsPage();
        const sent = [];
        let received = 0;
        let conflictOnce = true;
        window.fetch = async (url, options) => {
            const offset = Number(new URL(url, 'http://x').searchParams.get('offset'));
            const body = '0123456789'.slice(offset, offset + options.body.size);
            if (offset === 4 && conflictOnce) {
                conflictOnce = false;
                return { ok: false, status: 409, json: async () => ({ detail: { received_bytes: 2 } }) };
            }
            sent.push([offset, body]);
            received = offset + body.length;
            return { ok: true, status: 200, json: async () => ({ id: 9, received_bytes: received, chunk_size: 4, status: received === 10 ? 'processing' : 'uploading' }) };
        };
        const file = fakeFile(window, '0123456789');
        const progress = [];
        const done = await window.uploadFile({ id: 9, received_bytes: 0, chunk_size: 4 }, file, (n) => progress.push(n));
        assert.equal(done.status, 'processing');
        assert.deepEqual(sent, [[0, '0123'], [2, '2345'], [6, '6789']]);
        assert.deepEqual(progress, [4, 2, 6, 10]);
    });

    test('retries a dropped chunk, but not a refused one', async () => {
        const { window } = await loadCutsPage();
        window.setTimeout = (fn) => fn();
        let calls = 0;
        window.fetch = async () => {
            calls += 1;
            if (calls === 1) throw new Error('network');
            return { ok: true, status: 200, json: async () => ({ id: 9, received_bytes: 4, chunk_size: 4, status: 'processing' }) };
        };
        const file = fakeFile(window, '0123');
        await window.uploadFile({ id: 9, received_bytes: 0, chunk_size: 4 }, file);
        assert.equal(calls, 2);

        window.fetch = async () => ({ ok: false, status: 403, json: async () => ({ detail: 'Viewers cannot modify this storyboard' }) });
        await assert.rejects(window.uploadFile({ id: 9, received_bytes: 0, chunk_size: 4 }, file), /Viewers cannot/);
    });

    test('picking the same file again carries on the same cut', async () => {
        const { window, requests } = await loadCutsPage();
        await window.initCutsPage();
        const file = fakeFile(window, '0123456789');
        window.localStorage.setItem('fc-cut-uploads', JSON.stringify({ '3:cut.mov:10:1': 9 }));
        const original = window.apiRequest;
        window.apiRequest = async (endpoint, options) => {
            if (endpoint === '/api/cuts/9') return { id: 9, status: 'uploading', size_bytes: 10, received_bytes: 8, chunk_size: 4 };
            return original(endpoint, options);
        };
        const offsets = [];
        window.fetch = async (url) => {
            offsets.push(Number(new URL(url, 'http://x').searchParams.get('offset')));
            return { ok: true, status: 200, json: async () => ({ id: 9, received_bytes: 10, chunk_size: 4, status: 'processing' }) };
        };
        await window.startCutUpload(file);
        assert.deepEqual(offsets, [8]);
        assert.ok(!requests.some(([method, endpoint]) => method === 'POST' && endpoint === '/api/storyboards/3/cuts'));
        assert.deepEqual(JSON.parse(window.localStorage.getItem('fc-cut-uploads')), {});
    });
});
