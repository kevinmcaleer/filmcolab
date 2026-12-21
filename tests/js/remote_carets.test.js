// Other people's carets and selections in the script (issue #587)
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const {
    shiftOffset, caretFlagText, caretsToDraw, textPoint, drawRemoteCarets,
} = require('../../app/static/js/remote_carets.js');
const { renderPresence } = require('../../app/static/js/presence.js');
const { loadStoryboardPage } = require('./storyboard_page');

const person = (session_id, more = {}) => ({
    session_id, user_id: 1, name: 'Kevin McAleer', initials: 'KM', colour: 0,
    device: 'Mac', mode: 'editing', can_edit: true, caret: null, ...more,
});
const mac = person('mac');
const phone = person('phone', { device: 'iPhone', colour: 1, caret: [4, 4] });
const sam = person('sam', { user_id: 2, name: 'Sam Jones', colour: 3, caret: [2, 6] });
const ana = person('ana', { user_id: 3, name: 'Ana', can_edit: false, caret: [1, 1] });

describe('shiftOffset', () => {
    test('text before a caret moves it along', () => assert.equal(shiftOffset(10, 2, 0, 3), 13));
    test('text after it leaves it', () => assert.equal(shiftOffset(10, 12, 0, 3), 10));
    test('text typed right at it pushes it on', () => assert.equal(shiftOffset(10, 10, 0, 2), 12));
    test('a deletion around it takes it to the start', () => assert.equal(shiftOffset(10, 5, 10, 0), 5));
    test('a deletion before it', () => assert.equal(shiftOffset(10, 2, 3, 0), 7));
    test('a replacement around it puts it after the new text', () => assert.equal(shiftOffset(10, 8, 4, 1), 9));
});

describe('caretFlagText', () => {
    const people = [mac, phone, sam];
    test('your other device says which', () => assert.equal(caretFlagText(phone, people, 'mac'), 'Kevin · iPhone'));
    test('someone else is their first name', () => assert.equal(caretFlagText(sam, people, 'mac'), 'Sam'));
    test('someone on two devices says which', () => {
        const samPhone = { ...sam, session_id: 'sam2', device: 'iPhone' };
        assert.equal(caretFlagText(samPhone, [...people, samPhone], 'mac'), 'Sam · iPhone');
    });
});

describe('caretsToDraw', () => {
    test('others who can edit and have a caret in the text', () => {
        const far = person('far', { user_id: 4, caret: [99, 99] });
        assert.deepEqual(caretsToDraw([mac, phone, sam, ana, far], 'mac', 50).map(p => p.session_id), ['phone', 'sam']);
    });
});

describe('measuring on the highlight layer', () => {
    const dom = new JSDOM('<div id="h"><span>ab</span>c<b>de</b>\n</div><div id="l"></div><textarea id="e">abcde</textarea>');
    const doc = dom.window.document;

    test('finds the text node for an offset across tags', () => {
        const point = textPoint(doc.getElementById('h'), 3);
        assert.equal(point.node.nodeValue, 'c');
        assert.equal(point.offset, 1);
        assert.equal(textPoint(doc.getElementById('h'), 99), null);
    });

    test('draws nothing without a browser layout, and nothing for a mismatched highlight', () => {
        const layer = doc.getElementById('l');
        assert.equal(drawRemoteCarets(layer, doc.getElementById('h'), doc.getElementById('e'), [mac, phone], 'mac'), 0);
        assert.equal(layer.children.length, 0);
        assert.equal(drawRemoteCarets(null, null, null, [], 'mac'), 0);
    });
});

describe('in the new script editor', () => {
    test('draws from the editor\'s own measurements, though the highlight layer is empty', () => {
        const dom = new JSDOM('<div id="h"></div><div id="l"></div><div id="e"></div>');
        const doc = dom.window.document;
        const editor = doc.getElementById('e');
        editor.value = 'abcdefgh';
        editor.cmView = { coordsAtPos: (at) => ({ left: at * 8, top: 20, bottom: 40 }) };
        const layer = doc.getElementById('l');
        assert.equal(drawRemoteCarets(layer, doc.getElementById('h'), editor, [mac, phone], 'mac'), 1);
        const caret = layer.querySelector('.remote-caret');
        assert.equal(caret.style.left, '32px');
        assert.equal(caret.style.height, '20px');
        assert.equal(caret.textContent, 'Kevin · iPhone');
    });
});

describe('Go to in the Who\'s here menu', () => {
    test('is offered for someone else in the script', () => {
        const dom = new JSDOM('<div id="p"><button class="presence-button"></button><ul class="presence-menu"></ul></div>');
        const el = dom.window.document.getElementById('p');
        const went = [];
        renderPresence(el, [mac, phone, ana], 'mac', { onGoTo: (p) => went.push(p.session_id) });
        const buttons = [...el.querySelectorAll('.presence-go')];
        assert.equal(buttons.length, 1);
        assert.equal(buttons[0].getAttribute('aria-label'), 'Go to You, on an iPhone in the script');
        buttons[0].click();
        assert.deepEqual(went, ['phone']);
    });
});

describe('on the project page', () => {
    test('a caret moves with typing above it and a dot marks the outline', async () => {
        const { window } = await loadStoryboardPage();
        const doc = window.document;
        const editor = doc.getElementById('markdown-editor');
        window.handleWebSocketMessage({ type: 'welcome', session_id: 'mac' });
        window.handleWebSocketMessage({ type: 'presence', people: [{ ...mac, caret: null }, { ...phone, caret: null }] });
        const end = editor.value.length;
        window.handleWebSocketMessage({ type: 'caret', session_id: 'phone', start: end, end });
        // Typing at the top of the script moves their caret along
        editor.value = `// note\n${editor.value}`;
        window.refreshRemoteCarets();
        window.handleWebSocketMessage({ type: 'presence', people: [{ ...mac }, { ...phone, caret: [end + 8, end + 8] }] });
        assert.ok(doc.querySelector('.editor-highlight-wrapper .remote-carets'));
    });
});
