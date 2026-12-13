const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { SHOT_KIND_LABELS, shotKind } = require('../../app/static/js/shot_kinds.js');
global.shotKind = shotKind;
const {
    THUMBNAIL_SLOTS, THUMBNAIL_ART, thumbnailLayersForKind, thumbnailLayersFromConfig,
    shotThumbnailLayers, thumbnailSvg, shotThumbnailSvg,
} = require('../../app/static/js/shot_thumbnails.js');
const { loadStoryboardPage } = require('./storyboard_page');

const parse = (svg) => new JSDOM(`<body>${svg}</body>`).window.document.querySelector('svg');
const arts = (layers) => layers.map(l => `${l.slot}:${l.art}`);

// Issue 376: thumbnails are SVG layers drawn in the browser
describe('thumbnail layers', () => {
    test('there are six slots, drawn back to front', () => {
        assert.deepEqual(THUMBNAIL_SLOTS, ['setting', 'subject', 'props', 'screen', 'text', 'badge']);
        assert.deepEqual(Object.keys(THUMBNAIL_ART), THUMBNAIL_SLOTS);
    });

    test('every kind of shot has a picture made of art that exists', () => {
        for (const kind of [...Object.keys(SHOT_KIND_LABELS), null]) {
            const layers = thumbnailLayersForKind(kind);
            assert.equal(layers[0].slot, 'setting', kind);
            for (const layer of layers) {
                assert.equal(typeof THUMBNAIL_ART[layer.slot][layer.art], 'function', `${kind} ${layer.slot}:${layer.art}`);
            }
        }
    });

    test('a creator\'s setups each look different', () => {
        assert.deepEqual(arts(thumbnailLayersForKind('talking_head')), ['setting:studio', 'subject:presenter']);
        assert.deepEqual(arts(thumbnailLayersForKind('screen_recording')), ['setting:screen', 'screen:window']);
        assert.deepEqual(arts(thumbnailLayersForKind('broll')), ['setting:bench', 'props:objects']);
        assert.deepEqual(arts(thumbnailLayersForKind('top_down')), ['setting:mat', 'props:parts', 'subject:hands']);
        const pictures = new Set(Object.keys(SHOT_KIND_LABELS).map(kind => thumbnailSvg(thumbnailLayersForKind(kind))));
        assert.equal(pictures.size, Object.keys(SHOT_KIND_LABELS).length);
    });

    test('closer framings draw the person bigger', () => {
        const scale = (kind) => thumbnailLayersForKind(kind).find(l => l.art === 'presenter').scale;
        assert.ok(scale('medium') < scale('medium_close'));
        assert.ok(scale('medium_close') < scale('close'));
        assert.ok(scale('close') < scale('extreme_close'));
    });

    test('a card takes its picture from its camera direction', () => {
        assert.deepEqual(shotThumbnailLayers({ camera_direction: 'TALKING HEAD' }), thumbnailLayersForKind('talking_head'));
        assert.deepEqual(shotThumbnailLayers({ camera_direction: 'SHOT' }), thumbnailLayersForKind(null));
        assert.deepEqual(shotThumbnailLayers({}), thumbnailLayersForKind(null));
    });
});

describe('thumbnails saved with the old editor', () => {
    const base = { framing: 'medium', people: 1, figure: 'neutral', background: 'interior', sky: false, angle: 'eye_level', move: 'none', orientation: 'landscape', label: null };

    test('a card with its own thumbnail keeps it', () => {
        const card = { camera_direction: 'TALKING HEAD', placeholder_config: { ...base, people: 2 } };
        const layers = shotThumbnailLayers(card);
        assert.equal(layers.find(l => l.art === 'presenter').count, 2);
        assert.equal(layers[0].art, 'room');
    });

    test('background, sky and angle choose the setting', () => {
        const setting = (extra) => thumbnailLayersFromConfig({ ...base, ...extra })[0];
        assert.equal(setting({}).art, 'room');
        assert.equal(setting({ background: 'exterior' }).art, 'outdoors');
        assert.equal(setting({ sky: true }).art, 'outdoors');
        assert.equal(setting({ background: 'none' }).art, 'plain');
        assert.equal(setting({ angle: 'high' }).horizon, 'high');
        assert.equal(setting({ angle: 'low' }).horizon, 'low');
        assert.equal(setting({ angle: 'aerial', background: 'exterior' }).art, 'aerial');
        assert.equal(setting({ angle: 'aerial' }).art, 'mat');
    });

    test('people sets how many figures, from none to four', () => {
        const count = (extra) => parse(thumbnailSvg(thumbnailLayersFromConfig({ ...base, ...extra }))).querySelectorAll('.th-layer-subject > g[transform]').length;
        assert.equal(count({ people: 0 }), 0);
        assert.equal(count({ people: 1 }), 1);
        assert.equal(count({ people: 4 }), 4);
        assert.equal(count({ people: 9 }), 4);
        assert.equal(count({ framing: 'wide', people: 3 }), 3);
        assert.equal(count({ angle: 'aerial', people: 2 }), 2);
    });

    test('every framing maps onto layers', () => {
        for (const framing of ['wide', 'medium', 'medium_close_up', 'close_up', 'extreme_close_up', 'two_shot', 'ots', 'pov']) {
            const layers = thumbnailLayersFromConfig({ ...base, framing });
            assert.ok(layers.some(l => l.slot === 'subject'), framing);
            assert.ok(thumbnailSvg(layers).includes('th-layer-subject'), framing);
        }
        assert.ok(arts(thumbnailLayersFromConfig({ ...base, framing: 'ots' })).includes('subject:shoulder'));
        assert.ok(arts(thumbnailLayersFromConfig({ ...base, framing: 'pov', people: 0 })).includes('subject:hands'));
    });

    test('the label becomes on-screen text and the move a badge', () => {
        const layers = thumbnailLayersFromConfig({ ...base, label: 'Parts list', move: 'pan' });
        assert.deepEqual(layers.find(l => l.slot === 'text'), { slot: 'text', art: 'lower_third', text: 'Parts list' });
        assert.deepEqual(layers.find(l => l.slot === 'badge'), { slot: 'badge', art: 'move', kind: 'pan' });
        assert.equal(thumbnailLayersFromConfig(base).some(l => l.slot === 'text' || l.slot === 'badge'), false);
    });
});

describe('drawing a thumbnail', () => {
    test('is one 16:9 SVG with a group for each layer, in slot order', () => {
        const svg = parse(thumbnailSvg([
            { slot: 'badge', art: 'label', text: 'B-roll' },
            { slot: 'subject', art: 'presenter' },
            { slot: 'setting', art: 'studio' },
        ]));
        assert.equal(svg.getAttribute('viewBox'), '0 0 320 180');
        assert.ok(svg.classList.contains('shot-thumb'));
        assert.deepEqual([...svg.children].map(g => `${g.getAttribute('class')} ${g.dataset.art}`),
            ['th-layer th-layer-setting studio', 'th-layer th-layer-subject presenter', 'th-layer th-layer-badge label']);
    });

    test('is decoration unless it is given a name', () => {
        assert.equal(parse(shotThumbnailSvg({})).getAttribute('aria-hidden'), 'true');
        const named = parse(shotThumbnailSvg({}, { label: 'Shot 3 "wide"' }));
        assert.equal(named.getAttribute('role'), 'img');
        assert.equal(named.getAttribute('aria-label'), 'Shot 3 "wide"');
    });

    test('text is text, never markup, and is cut to fit', () => {
        const svg = parse(thumbnailSvg([{ slot: 'text', art: 'lower_third', text: '<b>Hi</b> & "bye"' }]));
        assert.equal(svg.querySelector('b'), null);
        assert.equal(svg.querySelector('text').textContent, '<b>Hi</b> & "bye"');
        const long = parse(thumbnailSvg([{ slot: 'text', art: 'lower_third', text: 'x'.repeat(200) }]));
        assert.equal(long.querySelector('text').textContent.length, 34);
    });

    test('ignores layers it does not know and options that are not numbers', () => {
        const svg = parse(thumbnailSvg([
            { slot: 'setting', art: 'constructor' },
            { slot: 'nowhere', art: 'room' },
            null,
            { slot: 'subject', art: 'presenter', x: '"><script>', scale: 'big' },
        ]));
        assert.equal(svg.children.length, 1);
        assert.equal(svg.querySelector('script'), null);
        assert.match(svg.querySelector('g[transform]').getAttribute('transform'), /^translate\(160 180\) scale\(1\)$/);
    });

    test('the art holds no colours: every shape takes a class', () => {
        const source = fs.readFileSync(path.join(__dirname, '../../app/static/js/shot_thumbnails.js'), 'utf8');
        assert.equal(/fill="(?!none)|stroke="/.test(source), false);
        const css = fs.readFileSync(path.join(__dirname, '../../app/static/css/theme.css'), 'utf8');
        const used = new Set([...source.matchAll(/class="([^"]+)"/g)].flatMap(m => m[1].split(/\s+/)).filter(c => /^th-(?!layer)/.test(c)));
        for (const name of used) assert.ok(css.includes(`.shot-thumb .${name} `), name);
        assert.match(css, /\.shot-thumb \{\s*--th-accent: var\(--scene, var\(--fc-color-accent\)\)/);
    });
});

describe('thumbnails on the project page', () => {
    test('a shot card and its filmstrip picture are drawn as layers, not fetched', async () => {
        const { window } = await loadStoryboardPage();
        const doc = window.document;
        window.eval(`
            scenes = [{ id: 1, title: 'Hook', shots: [
                { id: 2, card_type: 'shot', title: 'Hello', camera_direction: 'TALKING HEAD', markdown_content: 'Hi.' },
                { id: 3, card_type: 'shot', title: 'Demo', camera_direction: 'SCREEN RECORDING', markdown_content: 'Look.' },
            ] }];
            cards = flattenScenes(scenes);
        `);
        window.renderSwimlanes();
        window.renderFilmstrip();
        const card = doc.querySelector('.shot-card[data-card-id="2"] .shot-card-image svg.shot-thumb');
        assert.equal(card.getAttribute('aria-label'), 'Shot 1');
        assert.equal(card.querySelector('.th-layer-setting').dataset.art, 'studio');
        assert.equal(doc.querySelector('.shot-card[data-card-id="3"] .th-layer-setting').dataset.art, 'screen');
        // Inside its section, so it takes the section's colour
        assert.ok(card.closest('.scene-colour-1'));
        assert.equal(doc.querySelector('.shot-card img'), null);
        assert.equal(doc.querySelector('.filmstrip-shot[data-card-id="3"] .th-layer-screen').dataset.art, 'window');
    });
});
