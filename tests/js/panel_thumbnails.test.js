const { test } = require('node:test');
const assert = require('node:assert/strict');
const { panelThumbnailShots, panelSceneColourClass } = require('../../app/static/js/panel_thumbnails.js');

test('every shot is listed with its section, which sets its colour', () => {
    const outline = { scenes: [
        { id: 1, shots: [{ id: 11 }, { id: 12 }] },
        { id: 2, shots: [] },
        { id: 3, shots: [{ id: 31 }] },
    ] };
    assert.deepEqual(panelThumbnailShots(outline).map(({ shot, sceneIndex }) => [shot.id, sceneIndex]), [[11, 0], [12, 0], [31, 2]]);
    assert.deepEqual(panelThumbnailShots(null), []);
    assert.deepEqual(panelThumbnailShots({ scenes: [{ id: 1 }] }), []);
});

test('section colours repeat after eight, as on the storyboard', () => {
    assert.equal(panelSceneColourClass(0), 'scene-colour-1');
    assert.equal(panelSceneColourClass(7), 'scene-colour-8');
    assert.equal(panelSceneColourClass(8), 'scene-colour-1');
});
