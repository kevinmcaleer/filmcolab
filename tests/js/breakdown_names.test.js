const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { namesInLine, findNames } = require('../../app/static/js/breakdown_names.js');

const line = (text, source = 'action', shot = '1.1') => ({ text, line: 0, source, section: 'Bench', shot });
const names = (text) => namesInLine(text).map(found => found.name);

describe('product and file names in a script (issue 358)', () => {
    test('a capital in the middle of a sentence starts a name', () => {
        assert.deepEqual(names('Parts laid out: a Raspberry Pi Pico, four SG90 servos and a breadboard.'), ['Raspberry Pi Pico', 'SG90']);
        assert.deepEqual(names("There's a link to the code on GitHub in the description."), ['GitHub']);
    });

    test('letters mixed with digits and file endings are names', () => {
        assert.deepEqual(namesInLine('Thonny open with main.py and an ESP32.'), [
            { name: 'main.py', kind: 'file' }, { name: 'ESP32', kind: 'name' }]);
        assert.deepEqual(names('Flash firmware.uf2 to the board.'), ['firmware.uf2']);
    });

    test('a first word, an abbreviation alone and everyday capitals are not names', () => {
        assert.deepEqual(names('Parts are on the mat. Then I plug in the USB cable on Monday.'), []);
        assert.deepEqual(names('Power comes from the GPIO pin.'), []);
    });

    test('an abbreviation beside a name belongs to it', () => {
        assert.deepEqual(names('Flash the Pico W with the new build.'), ['Pico W']);
    });

    test('"the 3D printer" is a thing and "3D print it" is not', () => {
        assert.deepEqual(names('Timelapse of the 3D printer laying down the base.'), ['3D printer']);
        assert.deepEqual(names('You can 3D print every part yourself.'), []);
    });

    test('a possessive and punctuation come off the name', () => {
        assert.deepEqual(names("We use the Pico's pins (see GitHub)."), ['Pico', 'GitHub']);
    });

    test('a short name joins the longer one already given', () => {
        const found = findNames([
            line('A Raspberry Pi Pico sits on the mat.'),
            line('Power comes from the battery, not the Pico.', 'dialogue', '1.2'),
        ]);
        assert.equal(found.length, 1);
        assert.equal(found[0].name, 'Raspberry Pi Pico');
        assert.deepEqual([found[0].action, found[0].dialogue], [1, 1]);
        assert.deepEqual(found[0].found.map(at => at.shot), ['1.1', '1.2']);
    });

    test('a first word counts once the script uses it as a name elsewhere', () => {
        const found = findNames([line('Thonny opens.'), line('Kev types into Thonny.')], { characters: ['KEV'] });
        assert.deepEqual(found.map(item => [item.name, item.found.length]), [['Thonny', 2]]);
    });

    test('characters are left out, whole name or one word of it', () => {
        const found = findNames([line('Then Mara hands Jonah Reed the Pico.')], { characters: ['MARA', 'Jonah Reed'] });
        assert.deepEqual(found.map(item => item.name), ['Pico']);
    });

    test('no lines, no names', () => {
        assert.deepEqual(findNames([]), []);
        assert.deepEqual(findNames(null), []);
        assert.deepEqual(namesInLine(''), []);
    });
});
