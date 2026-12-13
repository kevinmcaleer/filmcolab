const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { loadStoryboardPage } = require('./storyboard_page');

const SCRIPT = '### Hook\n\n! TALKING HEAD\nHello there.\n\n## Bench\n! SHOT\nHi.\n\n### Outro\n\n  ! WIDE\nBye.\n';
const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));

// Rest on a shot for half a second and a list of shot types opens to change it
describe('the shot type list', () => {
    let window;
    let doc;
    let editor;
    beforeEach(async () => {
        ({ window } = await loadStoryboardPage());
        doc = window.document;
        window.localStorage.clear();
        window.eval(`
            storyboard = { id: 7, title: 'Test', role: 'owner', effective_writing_style: 'youtube' };
            scenes = [
                { id: 1, title: 'Hook', shots: [
                    { id: 2, card_type: 'shot', title: 'TALKING HEAD', camera_direction: 'TALKING HEAD', markdown_content: 'Hello there.' },
                    { id: 3, card_type: 'shot', title: 'Bench', camera_direction: 'SHOT', markdown_content: 'Hi.' },
                ] },
                { id: 4, title: 'Outro', shots: [
                    { id: 5, card_type: 'shot', title: 'WIDE', camera_direction: 'WIDE', markdown_content: 'Bye.' },
                ] },
            ];
            cards = flattenScenes(scenes);
            projectView = 'script';
        `);
        editor = doc.getElementById('markdown-editor');
        editor.value = SCRIPT;
        window.noteScriptEdit(editor);
        window.renderFilmstrip();
        window.initShotTypeMenu();
    });

    const menu = () => doc.getElementById('shot-type-menu');
    const isOpen = () => !!menu() && !menu().hidden;
    const labels = () => [...menu().querySelectorAll('.shot-type-menu-item')].map(i => i.textContent);
    const checked = () => [...menu().querySelectorAll('[aria-checked="true"]')].map(i => i.textContent);
    const point = (el, type, extra = {}) => el.dispatchEvent(new window.MouseEvent(type, { bubbles: true, ...extra }));
    const frame = (id) => doc.querySelector(`.filmstrip-shot[data-card-id="${id}"]`);

    test('every kind it offers writes a line that reads back as that kind', () => {
        for (const [kind, direction] of Object.entries(window.eval('SHOT_KIND_DIRECTIONS'))) {
            assert.equal(window.shotKind(direction), kind, direction);
        }
        assert.deepEqual(Object.keys(window.eval('SHOT_KIND_DIRECTIONS')).sort(), Object.keys(window.eval('SHOT_KIND_LABELS')).sort());
    });

    test('a YouTube project sees its setups first, a film project its framings', () => {
        assert.deepEqual([...window.shotTypeMenuKinds('youtube').slice(0, 2)], ['talking_head', 'screen_recording']);
        assert.deepEqual([...window.shotTypeMenuKinds('film').slice(0, 2)], ['wide', 'medium']);
        assert.equal(window.shotTypeMenuKinds('film').length, 15);
    });

    test('the edit keeps the indent and rewrites only the "!" line', () => {
        assert.deepEqual({ ...window.shotTypeEdit(SCRIPT, 11, 'aerial') }, { at: SCRIPT.indexOf('  ! WIDE'), removed: '  ! WIDE', inserted: '  ! AERIAL' });
    });

    test('a shot with a title above its "!" line is found by its marker', () => {
        assert.equal(window.shotMarkerLineForCard(SCRIPT, 2), 6);
        assert.equal(window.shotMarkerLineForCard(SCRIPT, 0), -1); // a section, not a shot
    });

    test('a quick pass over a shot shows nothing', async () => {
        point(frame(3), 'pointerover');
        await wait(200);
        point(frame(3), 'pointerout', { relatedTarget: doc.body });
        await wait(400);
        assert.equal(isOpen(), false);
    });

    test('resting on a shot for half a second opens the list with its type ticked', async () => {
        point(frame(2), 'pointerover');
        await wait(550);
        assert.equal(isOpen(), true);
        assert.equal(labels()[0], 'Talking head');
        assert.deepEqual(checked(), ['Talking head']);
        assert.equal(frame(2).getAttribute('aria-expanded'), 'true');
    });

    test('a "! SHOT" with no kind has nothing ticked, and every type is there to pick', async () => {
        point(frame(3), 'pointerover');
        await wait(550);
        assert.deepEqual(checked(), []);
        assert.equal(labels().length, 15);
    });

    test('picking a type rewrites the shot\'s line, and Undo takes it back', async () => {
        point(frame(3), 'pointerover');
        await wait(550);
        menu().querySelector('[data-kind="screen_recording"]').click();
        assert.equal(isOpen(), false);
        assert.match(editor.value, /## Bench\n! SCREEN RECORDING\nHi\./);
        assert.match(editor.value, /! TALKING HEAD/);
        window.scriptHistory('undo');
        assert.equal(editor.value, SCRIPT);
    });

    test('the outline\'s shot rows open it too', async () => {
        window.setScriptOutlineOpen(true, { remember: false });
        const row = doc.querySelector('.outline-shot[data-card-id="5"]');
        point(row, 'pointerover');
        await wait(550);
        assert.deepEqual(checked(), ['Wide']);
        menu().querySelector('[data-kind="close"]').click();
        assert.match(editor.value, /\n {2}! CLOSE-UP\nBye\./);
    });

    test('moving on to the list keeps it open; leaving both closes it', async () => {
        point(frame(2), 'pointerover');
        await wait(550);
        point(frame(2), 'pointerout', { relatedTarget: menu() });
        point(menu(), 'pointerenter');
        await wait(350);
        assert.equal(isOpen(), true);
        point(menu(), 'pointerleave');
        await wait(350);
        assert.equal(isOpen(), false);
    });

    test('selecting a "!" line in the script opens it for that line', async () => {
        const start = SCRIPT.indexOf('! SHOT');
        editor.setSelectionRange(start, start + 6);
        point(editor, 'mouseup');
        await wait(550);
        assert.equal(isOpen(), true);
        menu().querySelector('[data-kind="top_down"]').click();
        assert.match(editor.value, /## Bench\n! TOP DOWN\n/);
    });

    test('typing in the script closes it', async () => {
        const start = SCRIPT.indexOf('! SHOT');
        editor.setSelectionRange(start, start + 6);
        point(editor, 'mouseup');
        await wait(550);
        editor.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'a', bubbles: true }));
        assert.equal(isOpen(), false);
    });

    test('the keys move through it and Escape closes it', async () => {
        point(frame(2), 'pointerover');
        await wait(550);
        window.focusShotTypeMenu();
        assert.equal(doc.activeElement.textContent, 'Talking head');
        doc.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        assert.equal(doc.activeElement.textContent, 'Screen recording');
        doc.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        assert.equal(isOpen(), false);
        assert.equal(doc.activeElement, frame(2));
    });

    test('someone who can only view the project gets no list', async () => {
        window.eval("storyboard = { ...storyboard, role: 'viewer' }");
        point(frame(2), 'pointerover');
        await wait(550);
        assert.equal(isOpen(), false);
    });
});
