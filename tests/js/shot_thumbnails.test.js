const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { SHOT_KIND_LABELS, shotKind } = require('../../app/static/js/shot_kinds.js');
global.shotKind = shotKind;
const {
    THUMBNAIL_SLOTS, THUMBNAIL_ART, thumbnailLayersForKind, thumbnailLayersFromConfig,
    shotThumbnailLayers, thumbnailSvg, shotThumbnailSvg, composeThumbnailLayers, thumbnailShotFacts, thumbnailPropsIn, THUMBNAIL_PROP_WORDS,
    THUMBNAIL_ART_NAMES, thumbnailArtList,
    thumbnailEditorLayers, thumbnailShownLayers, thumbnailLayerWith, thumbnailLayerChoices, thumbnailLayerName, thumbnailSwatchLayers, thumbnailLegacyFields,
} = require('../../app/static/js/shot_thumbnails.js');
const { loadStoryboardPage } = require('./storyboard_page');
const COMPOSED = require('../fixtures/shot_thumbnails.json');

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
        assert.deepEqual(arts(shotThumbnailLayers({ camera_direction: 'TALKING HEAD' })), arts(thumbnailLayersForKind('talking_head')));
        assert.deepEqual(shotThumbnailLayers({ camera_direction: 'SHOT' }), thumbnailLayersForKind(null));
        assert.deepEqual(shotThumbnailLayers({}), thumbnailLayersForKind(null));
        assert.deepEqual(shotThumbnailLayers(null), thumbnailLayersForKind(null));
    });
});

// Issue 377: the picture is composed from the shot's own lines
describe('composing a thumbnail from the shot', () => {
    for (const example of COMPOSED) {
        test(example.name, () => {
            const layers = composeThumbnailLayers(example.card);
            assert.deepEqual(arts(layers), example.layers);
            if (example.text) assert.equal(layers.find(l => l.slot === 'text').text, example.text);
            if (example.screen_text) assert.equal(layers.find(l => l.slot === 'screen').text, example.screen_text);
            // Whatever it chose can be drawn
            assert.equal(parse(thumbnailSvg(layers)).children.length, layers.length);
        });
    }

    test('reads the cues, parts and spoken lines of a shot', () => {
        const facts = thumbnailShotFacts({ markdown_content: '// B-roll: soldering\n// On screen: Step 1\n// on-screen text: Step 2\n// Part: SG90 servo\n// a note to self\n\nHello.\nBye.' });
        assert.deepEqual(facts, { onScreen: 'Step 1', broll: ['soldering'], parts: ['SG90 servo'], spoken: ['Hello.', 'Bye.'] });
        assert.deepEqual(thumbnailShotFacts({}), { onScreen: '', broll: [], parts: [], spoken: [] });
    });

    test('every prop word has a drawing', () => {
        for (const [art, words] of THUMBNAIL_PROP_WORDS) {
            assert.equal(typeof THUMBNAIL_ART.props[art], 'function', art);
            assert.ok(words.length > 0);
        }
        assert.deepEqual(thumbnailPropsIn('The Servo, the servos and a Pico.'), ['servo', 'pico']);
        assert.deepEqual(thumbnailPropsIn('A Raspberry Pi Pico'), ['pico']);
        assert.deepEqual(thumbnailPropsIn('A Raspberry Pi 5'), ['pi']);
        assert.deepEqual(thumbnailPropsIn(''), []);
    });

    test('cues beat the title, and the title beats what is said', () => {
        const card = { id: 0, camera_direction: 'B-ROLL', title: 'The controller', markdown_content: '// B-roll: the robot\nPlug in the wires.' };
        assert.deepEqual(arts(composeThumbnailLayers(card)).filter(a => a.startsWith('props')), ['props:robot']);
        card.markdown_content = 'Plug in the wires.';
        assert.deepEqual(arts(composeThumbnailLayers(card)).filter(a => a.startsWith('props')), ['props:controller', 'props:wires']);
    });

    test('the title can be left out, for a card that shows it underneath; an on-screen cue stays', () => {
        const card = { id: 0, camera_direction: 'TALKING HEAD', title: 'Intro', markdown_content: 'Hi.' };
        assert.equal(composeThumbnailLayers(card, { title: false }).some(l => l.slot === 'text'), false);
        card.markdown_content = '// On screen: Parts list\nHi.';
        assert.equal(composeThumbnailLayers(card, { title: false }).find(l => l.slot === 'text').text, 'Parts list');
    });

    test('on-screen text takes the room a side prop would use', () => {
        const card = { id: 0, camera_direction: 'TALKING HEAD', title: 'The servo', markdown_content: 'This servo is the one.' };
        assert.deepEqual(arts(composeThumbnailLayers(card)), ['setting:studio', 'subject:presenter', 'text:lower_third']);
    });

    test('the card\'s id varies the details, and the same card always looks the same', () => {
        const head = (id) => composeThumbnailLayers({ id, camera_direction: 'TALKING HEAD', title: 'TALKING HEAD', markdown_content: 'Hi.' });
        assert.deepEqual(head(4), head(4));
        const looks = new Set([0, 1, 2, 3, 4, 5].map(id => JSON.stringify(head(id))));
        assert.ok(looks.size >= 4, String(looks.size));
        // Two in a row never match
        for (let id = 0; id < 12; id++) assert.notDeepEqual(head(id), head(id + 1));
        // An id that is not a number yet (a card being made) still draws
        assert.ok(thumbnailSvg(head('pending-1')).includes('th-layer-subject'));
    });

    test('a thumbnail someone edited is left as they made it', () => {
        const card = { id: 3, camera_direction: 'B-ROLL', title: 'Robot', markdown_content: '// B-roll: robot', placeholder_config: { framing: 'wide', people: 2 } };
        assert.equal(shotThumbnailLayers(card).some(l => l.slot === 'props'), false);
    });
});

// Issue 379: the starter art library
describe('the art library', () => {
    test('has the settings and props a maker video needs', () => {
        assert.deepEqual(Object.keys(THUMBNAIL_ART.setting), ['plain', 'room', 'studio', 'bench', 'desk', 'mat', 'outdoors', 'aerial', 'screen']);
        for (const prop of ['pico', 'pi', 'breadboard', 'servo', 'motor', 'wires', 'soldering_iron', 'multimeter', 'laptop', 'phone', 'printer', 'controller', 'notebook', 'robot']) {
            assert.equal(typeof THUMBNAIL_ART.props[prop], 'function', prop);
        }
        assert.ok(thumbnailArtList().length >= 25);
    });

    test('every drawing has a name and no two are the same picture', () => {
        const list = thumbnailArtList();
        const pictures = new Set();
        for (const item of list) {
            assert.equal(typeof item.name, 'string', `${item.slot}:${item.art}`);
            assert.ok(item.name.length > 0);
            const svg = parse(thumbnailSvg(item.layers));
            assert.ok(svg.querySelector(`.th-layer-${item.slot}[data-art="${item.art}"]`), `${item.slot}:${item.art} draws`);
            pictures.add(svg.innerHTML);
        }
        assert.equal(pictures.size, list.length);
        // Names cover exactly the art there is
        for (const slot of THUMBNAIL_SLOTS) assert.deepEqual(Object.keys(THUMBNAIL_ART_NAMES[slot]).sort(), Object.keys(THUMBNAIL_ART[slot]).sort());
    });

    test('a prop can be moved and scaled', () => {
        for (const art of Object.keys(THUMBNAIL_ART.props).filter(a => !['objects', 'parts'].includes(a))) {
            const placed = parse(thumbnailSvg([{ slot: 'props', art, x: 40, y: 50, scale: 0.5 }])).querySelector('g[transform]');
            assert.equal(placed.getAttribute('transform'), 'translate(40 50) scale(0.5)', art);
        }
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
        assert.ok(['studio', 'bench'].includes(card.querySelector('.th-layer-setting').dataset.art));
        // The card shows its title underneath, so the picture leaves it out; the filmstrip has no other place for it
        assert.equal(card.querySelector('.th-layer-text'), null);
        assert.equal(doc.querySelector('.filmstrip-shot[data-card-id="2"] .th-layer-text text').textContent, 'Hello');
        assert.equal(doc.querySelector('.shot-card[data-card-id="3"] .th-layer-setting').dataset.art, 'screen');
        // Inside its section, so it takes the section's colour
        assert.ok(card.closest('.scene-colour-1'));
        assert.equal(doc.querySelector('.shot-card img'), null);
        assert.equal(doc.querySelector('.filmstrip-shot[data-card-id="3"] .th-layer-screen').dataset.art, 'window');
    });
});

describe('layers set by hand (issue 378)', () => {
    global.SHOT_KIND_LABELS = SHOT_KIND_LABELS;

    test('a card with layers draws those, without the hidden ones', () => {
        const card = { id: 4, camera_direction: 'TALKING HEAD', placeholder_config: { framing: 'medium', layers: [
            { slot: 'setting', art: 'outdoors' }, { slot: 'subject', art: 'presenter', hidden: true }, { slot: 'props', art: 'robot' },
        ] } };
        assert.deepEqual(shotThumbnailLayers(card).map(l => l.art), ['outdoors', 'robot']);
        const svg = parse(shotThumbnailSvg(card));
        assert.equal(svg.querySelector('.th-layer-subject'), null);
        assert.equal(svg.querySelector('.th-layer-props').dataset.art, 'robot');
    });

    test('an empty list of layers is an empty picture, not the old settings', () => {
        assert.deepEqual(shotThumbnailLayers({ placeholder_config: { people: 3, layers: [] } }), []);
    });

    test('text that is the title follows the title and stays off the card', () => {
        const layers = thumbnailEditorLayers([{ slot: 'setting', art: 'bench' }, { slot: 'text', art: 'lower_third', text: 'Old name' }], { title: 'Old name' });
        assert.equal(layers.find(l => l.slot === 'text').from_title, true);
        const card = { title: 'New name', placeholder_config: { layers } };
        assert.equal(shotThumbnailLayers(card).find(l => l.slot === 'text').text, 'New name');
        assert.equal(shotThumbnailLayers(card, { title: false }).find(l => l.slot === 'text'), undefined);
        // Text from an "// On screen:" line is not the title, so it shows on the card too
        const cued = thumbnailEditorLayers([{ slot: 'text', art: 'lower_third', text: 'Step 1' }], { title: 'Old name' });
        assert.equal(cued.find(l => l.slot === 'text').from_title, undefined);
        assert.equal(thumbnailShownLayers(cued, { title: 'Old name' }, { title: false }).length, 2);
    });

    test('the editor adds what is missing, switched off', () => {
        const layers = thumbnailEditorLayers([{ slot: 'props', art: 'robot' }], { camera_direction: 'B-ROLL' });
        assert.deepEqual(layers.map(l => [l.slot, Boolean(l.hidden)]), [['setting', false], ['props', false], ['text', true], ['subject', true], ['badge', true]]);
        assert.equal(layers.find(l => l.slot === 'badge').text, 'B-roll');
        assert.equal(thumbnailLayerName(layers.find(l => l.slot === 'text')), 'No text');
        // What it was given is not changed
        assert.equal(thumbnailEditorLayers([{ slot: 'setting', art: 'room' }], {}).length, 4);
    });

    test('framing, side and people set where a person stands', () => {
        const seeded = { slot: 'subject', art: 'presenter', x: 196, scale: 1.05 };
        assert.deepEqual(thumbnailLayerChoices(seeded), { framing: 'close', side: 'right', count: 1 });
        assert.deepEqual(thumbnailLayerWith(seeded, { framing: 'very_close' }), { slot: 'subject', art: 'presenter', framing: 'very_close', scale: 1.5, y: 196, side: 'right', x: 210 });
        assert.deepEqual(thumbnailLayerWith(seeded, { side: 'left' }).x, 110);
        // Several people spread across the frame
        const three = thumbnailLayerWith(seeded, { count: 3 });
        assert.equal(three.count, 3);
        assert.equal(three.x, undefined);
        // A swap keeps the framing where the new drawing has one, and drops it where it has none
        assert.equal(thumbnailLayerWith(seeded, { art: 'figure' }).scale, 0.8);
        assert.deepEqual(thumbnailLayerWith(seeded, { art: 'hands' }), { slot: 'subject', art: 'hands' });
    });

    test('size and side place a prop; a top-down shot keeps it on the mat', () => {
        const prop = thumbnailLayerWith({ slot: 'props', art: 'servo' }, { size: 'small', side: 'left' });
        assert.deepEqual(prop, { slot: 'props', art: 'servo', size: 'small', side: 'left', scale: 0.42, x: 70, y: 150 });
        assert.deepEqual(thumbnailLayerChoices({ slot: 'props', art: 'servo', x: 226, y: 126, scale: 0.62 }), { size: 'medium', side: 'right' });
        assert.equal(thumbnailLayerWith(prop, { size: 'medium' }, { topDown: true }).y, 88);
        assert.equal(thumbnailLayerWith(prop, { size: 'large' }).y, undefined);
        // A bench of things fills the frame as it is
        assert.deepEqual(thumbnailLayerWith(prop, { art: 'objects' }), { slot: 'props', art: 'objects' });
    });

    test('a swatch shows a layer alone and centred, even when it is hidden', () => {
        assert.deepEqual(thumbnailSwatchLayers({ slot: 'props', art: 'pico', x: 70, y: 150, scale: 0.42, hidden: true }),
            [{ slot: 'setting', art: 'plain' }, { slot: 'props', art: 'pico', hidden: false }]);
        assert.deepEqual(thumbnailSwatchLayers({ slot: 'setting', art: 'bench' }), [{ slot: 'setting', art: 'bench', hidden: false }]);
    });

    test('the old settings are worked out from the layers, for the Final Cut still', () => {
        assert.deepEqual(thumbnailLegacyFields([
            { slot: 'setting', art: 'outdoors' }, { slot: 'subject', art: 'presenter', count: 2, scale: 0.85 },
            { slot: 'text', art: 'lower_third', text: ' Hello ' }, { slot: 'badge', art: 'move', kind: 'pan' },
        ]), { framing: 'medium', people: 2, background: 'exterior', sky: true, angle: 'eye_level', move: 'pan', label: 'Hello' });
        assert.deepEqual(thumbnailLegacyFields([{ slot: 'setting', art: 'mat' }, { slot: 'subject', art: 'hands' }, { slot: 'subject', art: 'presenter', hidden: true }]),
            { framing: 'pov', people: 0, background: 'interior', sky: false, angle: 'aerial', move: 'none', label: null });
        // "track" has no still of its own
        assert.equal(thumbnailLegacyFields([{ slot: 'badge', art: 'move', kind: 'track' }]).move, 'none');
    });
});
