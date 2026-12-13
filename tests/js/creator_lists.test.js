const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadStoryboardPage } = require('./storyboard_page');

const LIST_HTML = `
    <div class="creator-list" data-list="broll">
        <ul class="creator-list-items">
            <li class="creator-list-item"><input class="form-check-input creator-list-tick" type="checkbox" id="t0" data-tick-key="Rain||3.2"><div class="creator-list-body"><label for="t0">Rain</label></div></li>
            <li class="creator-list-item"><input class="form-check-input creator-list-tick" type="checkbox" id="t1" data-tick-key="Servos||1.1"><div class="creator-list-body"><label for="t1">Servos</label></div></li>
        </ul>
    </div>`;

async function page(style = 'youtube') {
    const loaded = await loadStoryboardPage();
    const { window } = loaded;
    window.eval(`storyboard = { id: 7, title: 'Test', effective_writing_style: '${style}' }`);
    window.applyWritingStyle();
    const fetches = [];
    window.fetch = async (url) => {
        fetches.push(url);
        const text = url.includes('format=text') ? 'Parts\n- Pico W\n' : LIST_HTML;
        return { ok: true, text: async () => text, json: async () => ({}) };
    };
    return { ...loaded, fetches };
}

const groupOrder = (doc) => [...doc.querySelectorAll('#list-type-select optgroup')].map(g => g.id);

describe('creator lists on the Lists tab (issue 327)', () => {
    test('YouTube style offers the creator lists first, Film the crew lists', async () => {
        const { window } = await page('youtube');
        assert.deepEqual(groupOrder(window.document), ['creator-lists', 'crew-lists']);
        window.eval("storyboard = { ...storyboard, effective_writing_style: 'film' }");
        window.applyWritingStyle();
        assert.deepEqual(groupOrder(window.document), ['crew-lists', 'creator-lists']);
        const values = [...window.document.querySelectorAll('#creator-lists option')].map(o => o.value);
        assert.deepEqual(values, ['broll', 'screen', 'graphics', 'links', 'presenters']);
    });

    test('a list loads from the script and its ticks stay in this browser', async () => {
        const { window, fetches } = await page();
        const doc = window.document;
        doc.getElementById('list-type-select').value = 'broll';
        await window.loadSelectedList();
        assert.match(fetches.at(-1), /\/api\/lists\/storyboards\/7\/broll\?format=html$/);
        const box = doc.getElementById('t0');
        box.checked = true;
        box.dispatchEvent(new window.Event('change'));
        assert.ok(box.closest('li').classList.contains('is-done'));
        assert.deepEqual(JSON.parse(window.localStorage.getItem('filmcolab.listTicks.7.broll')), { 'Rain||3.2': true });

        await window.loadSelectedList();
        assert.equal(doc.getElementById('t0').checked, true, 'the tick is back after a reload');
        assert.equal(doc.getElementById('t1').checked, false);
        assert.equal(doc.getElementById('download-list-btn').disabled, false);
    });

    test('a showing list reloads after the script is saved', async () => {
        const { window, fetches } = await page();
        const doc = window.document;
        doc.getElementById('list-type-select').value = 'screen';
        await window.loadSelectedList();
        doc.getElementById('lists-pane').hidden = false;
        const before = fetches.length;
        window.eval('listRefreshTimer = null');
        window.refreshOpenList();
        await new Promise(resolve => setTimeout(resolve, 900));
        assert.equal(fetches.length, before + 1);
        assert.match(fetches.at(-1), /screen\?format=html$/);
    });

    test('parts and links copy as plain text for the description', async () => {
        const { window, fetches } = await page();
        let copied = null;
        Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: async (text) => { copied = text; } }, configurable: true });
        const flashes = [];
        window.showFlashMessage = (message) => flashes.push(message);
        await window.copyPartsAndLinks();
        assert.match(fetches.at(-1), /links\?format=text$/);
        assert.equal(copied, 'Parts\n- Pico W\n');
        assert.match(flashes.at(-1), /copied/);
    });
});
