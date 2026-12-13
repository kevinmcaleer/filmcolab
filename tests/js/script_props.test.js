const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { parseProp, propsIn, withProps, projectPropNames } = require('../../app/static/js/script_props.js');
const { loadStoryboardPage } = require('./storyboard_page');
const CASES = require('../fixtures/script_props.json');

describe('props in a shot\'s script (issue 360)', () => {
    test('match the cases the server is tested against', () => {
        for (const [text, expected] of Object.entries(CASES.parse)) {
            const prop = parseProp(text);
            assert.deepEqual([prop.name, prop.quantity], expected, text);
        }
        for (const shot of CASES.shots) {
            assert.deepEqual(propsIn(shot.text).map(p => [p.name, p.quantity]), shot.props, shot.text);
        }
    });

    test('new props go at the end of a shot that has none', () => {
        assert.equal(withProps('Mara lifts it.\n', [{ name: 'crowbar', quantity: 1 }, { name: 'torch', quantity: 2 }]),
            'Mara lifts it.\n// Prop: crowbar\n// Prop: torch x2');
        assert.equal(withProps('', [{ name: 'crowbar', quantity: 1 }]), '// Prop: crowbar');
    });

    test('props are rewritten where the first prop line was, and other lines stay', () => {
        const text = '// B-roll: docks\n// Props: crowbar, torch\n@MARA\nGo.\n// Prop: map';
        assert.equal(withProps(text, [{ name: 'torch', quantity: 1 }]), '// B-roll: docks\n// Prop: torch\n@MARA\nGo.');
        assert.equal(withProps(text, []), '// B-roll: docks\n@MARA\nGo.');
    });

    test('a project\'s props are listed once each, by name', () => {
        const cards = [{ markdown_content: '// Prop: torch\n// Prop: Crowbar' }, { markdown_content: '// Prop: crowbar x2' }, {}];
        assert.deepEqual(projectPropNames(cards), ['Crowbar', 'torch']);
    });
});

describe('Props in the Edit shot dialog (issue 360)', () => {
    async function dialog(content) {
        const loaded = await loadStoryboardPage();
        const { window } = loaded;
        window.eval(`cards = [
            { id: 1, card_type: 'shot', title: 'Break in', markdown_content: ${JSON.stringify(content)} },
            { id: 2, card_type: 'shot', title: 'Run', markdown_content: '// Prop: map' }]`);
        window.document.getElementById('card-content').value = content;
        window.renderCardProps();
        return loaded;
    }
    const names = (doc) => [...doc.querySelectorAll('#card-props-list .prop-name')].map(el => el.textContent);

    test('shows the props the script names and offers the project\'s others', async () => {
        const { window } = await dialog('Mara lifts it.\n// Prop: crowbar x2');
        const doc = window.document;
        assert.deepEqual(names(doc), ['crowbar']);
        assert.equal(doc.querySelector('.prop-quantity').value, '2');
        assert.deepEqual([...doc.querySelectorAll('#card-prop-suggestions option')].map(o => o.value), ['map']);
    });

    test('adding a prop writes a line into the script, and Enter does not save the shot', async () => {
        const { window } = await dialog('Mara lifts it.');
        const doc = window.document;
        const input = doc.getElementById('card-prop-input');
        input.value = 'torch x2, map';
        const enter = new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
        input.dispatchEvent(enter);
        assert.equal(enter.defaultPrevented, true);
        assert.equal(doc.getElementById('card-content').value, 'Mara lifts it.\n// Prop: torch x2\n// Prop: map');
        assert.deepEqual(names(doc), ['torch', 'map']);
        assert.equal(input.value, '');
    });

    test('removing a prop and changing how many rewrite the script', async () => {
        const { window } = await dialog('// Prop: crowbar\n// Prop: torch');
        const doc = window.document;
        const quantity = doc.querySelectorAll('.prop-quantity')[1];
        quantity.value = '3';
        quantity.dispatchEvent(new window.Event('change', { bubbles: true }));
        doc.querySelector('.prop-remove').click();
        assert.equal(doc.getElementById('card-content').value, '// Prop: torch x3');
    });

    test('typing a prop line in the script field shows it in the list', async () => {
        const { window } = await dialog('');
        const doc = window.document;
        assert.equal(doc.getElementById('card-props-list').hidden, true);
        const field = doc.getElementById('card-content');
        field.value = '// Prop: kettle';
        field.dispatchEvent(new window.Event('input', { bubbles: true }));
        assert.deepEqual(names(doc), ['kettle']);
    });

    test('every icon button in the list has a name', async () => {
        const { window } = await dialog('// Prop: crowbar');
        const remove = window.document.querySelector('.prop-remove');
        assert.equal(remove.getAttribute('aria-label'), 'Remove crowbar');
        assert.equal(remove.getAttribute('title'), 'Remove crowbar');
    });
});
