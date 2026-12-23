// A shot's length comes from its words; a `// Duration:` line overrides it (issue #16)
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadStoryboardPage } = require('./storyboard_page');

const SCRIPT = '### INT. LAB\n\n! WIDE\n\nOne two three four five six.\n\n! CLOSE\n\nHello there.\n\n// Duration: 9s\n';

async function loadShots() {
    const { window, api } = await loadStoryboardPage();
    window.bootstrap = {
        Modal: {
            getOrCreateInstance: () => ({ show: () => {}, hide: () => {} }),
            getInstance: () => ({ hide: () => {} }),
        },
    };
    api.script = SCRIPT;
    api.writeScript(SCRIPT);
    await window.loadCards(true);
    const shots = window.eval('cards').filter(c => c.card_type === 'shot');
    return { window, api, doc: window.document, worked: shots[0], set: shots[1] };
}

async function save(window, doc) {
    doc.getElementById('card-editor-form').dispatchEvent(new window.Event('submit', { cancelable: true }));
    await new Promise(resolve => setTimeout(resolve, 50));
}

describe('a shot length worked out from the words', () => {
    test('the parser marks a length set by a // Duration: line', async () => {
        const { window } = await loadStoryboardPage();
        const shots = window.parseMarkdownToScenes(SCRIPT).cards.filter(c => c.type === 'shot');
        assert.equal(shots[0].durationSet, undefined);
        assert.equal(shots[0].duration, window.calculateDuration('One two three four five six.'));
        assert.equal(shots[1].durationSet, true);
        assert.equal(shots[1].duration, 9);
    });

    test('the shots drawn from the script carry whether their length was set', async () => {
        const { worked, set } = await loadShots();
        assert.equal(worked.duration_set, false);
        assert.equal(set.duration_set, true);
    });

    test('the card shows a set length with a pin, and a worked-out one plainly', async () => {
        const { window } = await loadStoryboardPage();
        assert.match(window.shotDurationHTML({ duration: 9, duration_set: true }), /shot-duration-set.*bi-pin-angle.*0:09/);
        assert.match(window.shotDurationHTML({ duration: 5 }), /title="Worked out from the words">0:05/);
        assert.match(window.shotDurationHTML({}), /shot-duration-default/);
    });

    test('the hint names the words and the length they give', async () => {
        const { window } = await loadStoryboardPage();
        assert.equal(window.cardLengthHint('One two three.'), 'Worked out from 3 words: 0:04. Type a length to set your own.');
        assert.equal(window.cardLengthHint('One.'), 'Worked out from 1 word: 0:03. Type a length to set your own.');
        assert.equal(window.cardLengthHint(''), 'No words yet, so it runs 0:03. Type a length to set your own.');
    });
});

describe('the length in the Edit shot dialog', () => {
    test('is blank for a worked-out length, with the length as its placeholder', async () => {
        const { window, doc, worked } = await loadShots();
        await window.editCard(worked.id);
        const field = doc.getElementById('card-duration');
        assert.equal(field.value, '');
        assert.equal(field.placeholder, String(window.calculateDuration('One two three four five six.')));
        assert.match(doc.getElementById('card-duration-help').textContent, /^Worked out from 6 words/);
    });

    test('follows the words as they are typed', async () => {
        const { window, doc, worked } = await loadShots();
        await window.editCard(worked.id);
        const content = doc.getElementById('card-content');
        content.value = 'Just two.';
        content.dispatchEvent(new window.Event('input'));
        assert.match(doc.getElementById('card-duration-help').textContent, /^Worked out from 2 words/);
    });

    test('changing the words of a worked-out shot keeps it worked out', async () => {
        const { window, doc, api, worked } = await loadShots();
        await window.editCard(worked.id);
        doc.getElementById('card-content').value = 'A much longer line of words than there was before, to time again.';
        await save(window, doc);
        const block = api.script.split('! CLOSE')[0];
        assert.doesNotMatch(block, /Duration/);
        assert.match(block, /much longer line/);
    });

    test('shows a length set by hand, and clearing it hands the length back to the words', async () => {
        const { window, doc, api, set } = await loadShots();
        await window.editCard(set.id);
        const field = doc.getElementById('card-duration');
        assert.equal(field.value, '9');
        field.value = '';
        await save(window, doc);
        assert.doesNotMatch(api.script, /Duration/);
        assert.equal(api.cards.find(c => c.id === set.id).duration, window.calculateDuration('Hello there.'));
    });

    test('typing a length sets it in the script', async () => {
        const { window, doc, api, worked } = await loadShots();
        await window.editCard(worked.id);
        doc.getElementById('card-duration').value = '20';
        await save(window, doc);
        assert.match(api.script.split('! CLOSE')[0], /\/\/ Duration: 20s/);
    });
});
