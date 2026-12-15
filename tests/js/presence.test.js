// Who's here: circles and their menu in the project's top bar (issue #586)
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const {
    PRESENCE_MAX_CIRCLES, deviceLabel, personName, personDoing, presenceStack, presenceIsShown,
    presenceSummary, renderPresence,
} = require('../../app/static/js/presence.js');

const person = (session_id, more = {}) => ({
    session_id, user_id: 1, name: 'Kevin McAleer', initials: 'KM', colour: 0,
    device: 'Mac', view: 'script', mode: 'editing', can_edit: true, ...more,
});
const mac = person('mac');
const phone = person('phone', { device: 'iPhone', colour: 1 });
const sam = person('sam', { user_id: 2, name: 'Sam Jones', initials: 'SJ', colour: 3, device: 'Windows PC' });
const ana = person('ana', {
    user_id: 3, name: 'Ana Lee', initials: 'AL', colour: 2, view: 'storyboard', mode: 'viewing', can_edit: false,
});

describe('deviceLabel', () => {
    const cases = [
        ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)', 0, 'iPhone'],
        ['Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)', 5, 'iPad'],
        ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari', 5, 'iPad'],
        ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari', 0, 'Mac'],
        ['Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari', 0, 'Android phone'],
        ['Mozilla/5.0 (Linux; Android 14; SM-X710) Safari', 0, 'Android tablet'],
        ['Mozilla/5.0 (X11; CrOS x86_64 14541.0.0)', 0, 'Chromebook'],
        ['Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 0, 'Windows PC'],
        ['Mozilla/5.0 (X11; Linux x86_64)', 0, 'Linux PC'],
        ['', 0, 'Browser'],
    ];
    for (const [ua, touch, expected] of cases) {
        test(`${expected}`, () => assert.equal(deviceLabel(ua, touch), expected));
    }
});

describe('names and what they are doing', () => {
    const people = [mac, phone, sam, ana];

    test('your own devices say You', () => {
        assert.equal(personName(mac, people, 'mac'), 'You, on this Mac');
        assert.equal(personName(phone, people, 'mac'), 'You, on an iPhone');
        assert.equal(personName(sam, people, 'mac'), 'Sam Jones');
    });

    test('a device that has not said what it is', () => {
        const blank = person('x', { device: '' });
        assert.equal(personName(blank, [blank, phone], 'x'), 'You');
        assert.equal(personName(blank, [blank, phone], 'phone'), 'You, on another device');
    });

    test('before the welcome, everyone is named', () => {
        assert.equal(personName(phone, people, null), 'Kevin McAleer');
    });

    test('what they are doing', () => {
        assert.equal(personDoing(mac), 'Editing the script');
        assert.equal(personDoing(ana), 'Viewing the storyboard');
        assert.equal(personDoing({ mode: 'editing', view: 'shoot' }), 'Editing');
    });

    test('the button reads everyone out', () => {
        assert.equal(presenceSummary([sam, mac, ana], 'mac'),
            '3 here: you on this Mac editing, Sam Jones editing, Ana Lee viewing');
    });
});

describe('the stack', () => {
    test('shows with company only', () => {
        assert.equal(presenceIsShown([mac]), false);
        assert.equal(presenceIsShown([mac, phone]), true);
    });

    test('puts you first and folds the rest into +N', () => {
        const many = [sam, ana, phone, mac, person('e'), person('f')];
        const { shown, more } = presenceStack(many, 'mac');
        assert.equal(shown[0], mac);
        assert.equal(shown.length + 1, PRESENCE_MAX_CIRCLES);
        assert.equal(more, 3);
        assert.deepEqual(presenceStack([mac, sam, ana, phone], 'mac').more, 0);
    });
});

describe('renderPresence', () => {
    const page = () => {
        const dom = new JSDOM(`<div id="presence" hidden><button class="presence-button"></button><ul class="presence-menu"></ul></div>`);
        return dom.window.document.getElementById('presence');
    };

    test('alone, nothing shows', () => {
        const el = page();
        renderPresence(el, [mac], 'mac');
        assert.equal(el.hidden, true);
    });

    test('draws a circle each, a phone mark and a dashed viewer', () => {
        const el = page();
        renderPresence(el, [mac, phone, ana], 'mac');
        assert.equal(el.hidden, false);
        const circles = [...el.querySelectorAll('.presence-button .presence-circle')];
        assert.deepEqual(circles.map(c => c.dataset.text), ['KM', 'KM', 'AL']);
        assert.equal(el.querySelector('.presence-button').textContent, '3 here');
        assert.match(circles[0].className, /is-colour-1/);
        assert.ok(circles[1].querySelector('.bi-phone'));
        assert.match(circles[2].className, /is-viewer/);
        assert.equal(el.querySelector('.presence-count').textContent, '3 here');
        assert.equal(el.querySelector('.presence-others').dataset.text, '+2');
        assert.match(el.querySelector('.presence-button').getAttribute('aria-label'), /^3 here: you on this Mac editing/);
        const rows = [...el.querySelectorAll('.presence-person')].map(r => r.textContent);
        assert.deepEqual(rows, [
            'KMYou, on this MacEditing the script',
            'KMYou, on an iPhoneEditing the script',
            'ALAna LeeViewing the storyboard',
        ]);
    });

    test('names are text, never markup', () => {
        const el = page();
        const sneaky = person('s', { user_id: 9, name: '<img src=x onerror=alert(1)>', initials: '<b>' });
        renderPresence(el, [mac, sneaky], 'mac');
        assert.equal(el.querySelector('img'), null);
        assert.equal(el.querySelector('b'), null);
    });

    test('a missing container is fine', () => {
        assert.doesNotThrow(() => renderPresence(null, [mac, phone], 'mac'));
    });
});
