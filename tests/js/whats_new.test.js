const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadPage } = require('./helpers');

const NOTES = [
    { id: '2026-12-08-c', date: '2026-12-08', day: '8 December 2026', title: 'Third',
      blocks: [{ kind: 'p', spans: [{ kind: 'text', text: 'Use ' }, { kind: 'strong', text: 'Edit' }] }] },
    { id: '2026-12-08-b', date: '2026-12-08', day: '8 December 2026', title: 'Second',
      blocks: [{ kind: 'ul', items: [[{ kind: 'code', text: '/' }], [{ kind: 'text', text: 'Two' }]] }] },
    { id: '2026-12-01-a', date: '2026-12-01', day: '1 December 2026', title: 'First',
      blocks: [{ kind: 'p', spans: [{ kind: 'text', text: '<b>plain</b>' }] }] },
];
const MORE = [
    { id: '2026-12-09-e', date: '2026-12-09', day: '9 December 2026', title: 'Fifth', blocks: [] },
    { id: '2026-12-09-d', date: '2026-12-09', day: '9 December 2026', title: 'Fourth', blocks: [] },
];
const KEY = 'filmcolab.whatsNew.seen';

async function loadWithNotes(notes, seen) {
    const shown = [];
    const window = await loadPage({
        template: 'index.html',
        scripts: ['app.js', 'whats_new.js'],
        setup: (w) => {
            if (seen !== undefined) w.localStorage.setItem(KEY, seen);
            w.fetch = async () => ({ ok: true, json: async () => ({ version: 'main-abc1234', notes }) });
            w.bootstrap = { Modal: { getOrCreateInstance: () => ({ show: () => shown.push(true) }) } };
        },
    });
    await window.eval('checkWhatsNew()');
    return { window, shown };
}

const seenIds = (window) => JSON.parse(window.localStorage.getItem(KEY));

describe('What\'s new', () => {
    test('a first visit shows no card and marks every note seen', async () => {
        const { window } = await loadWithNotes(NOTES);
        assert.equal(window.document.getElementById('whats-new-card'), null);
        assert.deepEqual(seenIds(window), NOTES.map(n => n.id));
    });

    test('garbled storage counts as a first visit', async () => {
        const { window } = await loadWithNotes(NOTES, '{not json');
        assert.equal(window.document.getElementById('whats-new-card'), null);
    });

    test('nothing new shows no card', async () => {
        const { window } = await loadWithNotes(NOTES, JSON.stringify(NOTES.map(n => n.id)));
        assert.equal(window.document.getElementById('whats-new-card'), null);
    });

    test('after an update the card names up to three new features', async () => {
        const { window } = await loadWithNotes([...MORE, ...NOTES], JSON.stringify(['2026-12-01-a']));
        const items = [...window.document.querySelectorAll('#whats-new-card li')].map(li => li.textContent);
        assert.deepEqual(items, ['Fifth', 'Fourth', 'Third', 'and 1 more']);
        assert.equal(window.document.getElementById('app-build').textContent, 'main-abc1234');
    });

    test('dismissing the card marks every note seen', async () => {
        const { window } = await loadWithNotes(NOTES, JSON.stringify(['2026-12-01-a']));
        window.document.querySelector('[data-whats-new="dismiss"]').click();
        assert.equal(window.document.getElementById('whats-new-card'), null);
        assert.deepEqual(seenIds(window), NOTES.map(n => n.id));
    });

    test('See what\'s new lists every note by day with the new ones marked', async () => {
        const { window, shown } = await loadWithNotes(NOTES, JSON.stringify(['2026-12-01-a']));
        window.document.querySelector('[data-whats-new="open"]').click();
        await new Promise(r => setTimeout(r, 0));
        const list = window.document.querySelector('#whatsNewModal .whats-new-list');
        const days = [...list.querySelectorAll('.whats-new-day')].map(h => h.textContent);
        assert.deepEqual(days, ['8 December 2026', '1 December 2026']);
        const titles = [...list.querySelectorAll('h4')].map(h => h.textContent);
        assert.deepEqual(titles, ['ThirdNew', 'SecondNew', 'First']);
        assert.equal(list.querySelector('strong').textContent, 'Edit');
        assert.equal(list.querySelector('ul code').textContent, '/');
        assert.equal(list.querySelector('b'), null, 'note text is never parsed as HTML');
        assert.equal(shown.length, 1);
        assert.equal(window.document.getElementById('whats-new-card'), null);
        assert.deepEqual(seenIds(window), NOTES.map(n => n.id));
    });

    test('the footer link opens the list before the card has loaded', async () => {
        const { window, shown } = await loadWithNotes(NOTES, JSON.stringify(NOTES.map(n => n.id)));
        window.eval('whatsNewNotes = []');
        window.eval('initWhatsNew(60000)');
        window.document.getElementById('whats-new-link').click();
        await new Promise(r => setTimeout(r, 0));
        assert.equal(window.document.querySelectorAll('#whatsNewModal article').length, 3);
        assert.equal(shown.length, 1);
        window.close();
    });

    test('a failed load shows nothing', async () => {
        const window = await loadPage({
            template: 'index.html',
            scripts: ['app.js', 'whats_new.js'],
            setup: (w) => {
                w.localStorage.setItem(KEY, '[]');
                w.fetch = async () => ({ ok: false, status: 500 });
            },
        });
        await window.eval('checkWhatsNew()');
        assert.equal(window.document.getElementById('whats-new-card'), null);
    });
});
