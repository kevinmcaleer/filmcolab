const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const JS = path.join(__dirname, '../../app/static/js');
const tags = require(path.join(JS, 'script_tags.js'));
// The menu's rules build on script_tags.js, as they do on the page
Object.assign(global, tags, { TAG_KINDS: tags.TAG_KINDS, TAG_STYLE_KINDS: tags.TAG_STYLE_KINDS });
const { tagMenuKinds, tagCategoryNameError, tagCounts, retagLines } = require(path.join(JS, 'script_tags_menu.js'));
const breakdown = require(path.join(JS, 'breakdown.js'));
const { loadStoryboardPage, STORYBOARD_ID } = require('./storyboard_page');

const { setTagCategories, readTagLine, scriptTags, tagMarks, addTag, removeTag, tagKindsInUse, tagKindInfo, tagClass, tagKindHidden } = tags;

const SCRIPT = [
    '### Intro',
    '',
    '! TOP DOWN',
    'The overhead rig looks down on a cutting mat and a softbox.',
    '// Camera gear: overhead rig, softbox x2',
    '// Part: Pico',
    '// Lighting: key light',
    '',
].join('\n');
const OWN = { own: [{ name: 'Camera gear', colour: 5 }], show: [], hide: [] };

describe('a project\'s own categories: the rules (issue 362)', () => {
    beforeEach(() => setTagCategories(OWN));

    test('a line that starts with a category\'s name is a tag line; any other comment is not', () => {
        const line = readTagLine('// camera gear: overhead rig, softbox x2');
        assert.equal(line.kind, 'own:camera gear');
        assert.deepEqual(line.names.map(n => n.name), ['overhead rig', 'softbox']);
        assert.equal(readTagLine('// Lighting: key light'), null);
        assert.equal(readTagLine('// Note: check focus'), null);
        setTagCategories(null);
        assert.equal(readTagLine('// Camera gear: overhead rig'), null);
    });

    test('its things are tags like any other, tinted where the script says them', () => {
        assert.deepEqual(scriptTags(SCRIPT).map(t => [t.name, t.kind, t.shot]), [
            ['overhead rig', 'own:camera gear', '1.1'], ['softbox', 'own:camera gear', '1.1'], ['Pico', 'part', '1.1']]);
        const said = tagMarks(SCRIPT).filter(mark => mark.tag === 'own:camera gear').map(mark => SCRIPT.slice(mark.from, mark.to));
        assert.deepEqual(said, ['overhead rig', 'softbox', 'overhead rig', 'softbox']);
        assert.deepEqual(tagKindsInUse(SCRIPT, 'youtube'), ['part', 'own:camera gear']);
    });

    test('it has a name, a colour and a colour class; a built-in kind keeps its own class', () => {
        assert.deepEqual(tagKindInfo('own:camera gear'), { word: 'Camera gear', label: 'Camera gear', plural: 'Camera gear', colour: 5, own: true });
        assert.equal(tagClass('own:camera gear'), 'c5');
        assert.equal(tagClass('part'), 'part');
        assert.equal(tagKindInfo('own:nothing'), null);
    });

    test('tagging writes the category\'s name, and removing takes it out', () => {
        const made = addTag(SCRIPT, SCRIPT.indexOf('cutting mat'), 'cutting mat', 'own:camera gear');
        assert.ok(made.text.includes('\n// Camera gear: cutting mat\n'));
        assert.equal(removeTag(made.text, 'cutting mat').text, SCRIPT);
        // Tagged as another kind in the same shot, it moves
        const moved = addTag(SCRIPT, SCRIPT.indexOf('The overhead'), 'softbox', 'tool');
        assert.ok(moved.text.includes('// Camera gear: overhead rig\n'));
        assert.ok(moved.text.includes('// Tool: softbox'));
    });

    test('the menu offers the style\'s kinds, any shown from the other style, then the project\'s own', () => {
        assert.deepEqual(tagMenuKinds('youtube'), ['part', 'tool', 'software', 'prop', 'own:camera gear']);
        setTagCategories({ ...OWN, show: ['wardrobe'], hide: ['props', 'own:camera gear'] });
        assert.deepEqual(tagMenuKinds('youtube'), ['part', 'tool', 'software', 'wardrobe']);
        assert.deepEqual(tagMenuKinds('film'), ['wardrobe', 'vehicle', 'animal', 'set']);
        assert.equal(tagKindHidden('prop', 'youtube'), true);
        assert.equal(tagKindHidden('vehicle', 'youtube'), true);
        assert.equal(tagKindHidden('wardrobe', 'youtube'), false);
    });

    test('a name must be short, plain, new and not a word the script already reads', () => {
        assert.equal(tagCategoryNameError('Lighting'), '');
        assert.equal(tagCategoryNameError("Kev's kit & more"), '');
        assert.match(tagCategoryNameError('  '), /Give the category a name/);
        assert.match(tagCategoryNameError('Rig: top'), /up to 24 letters/);
        assert.match(tagCategoryNameError('x'.repeat(25)), /up to 24 letters/);
        for (const taken of ['Props', 'part', 'B-roll', 'On screen', 'Title', 'note']) assert.match(tagCategoryNameError(taken), /already uses/);
        assert.match(tagCategoryNameError('camera  GEAR'), /already have a category/);
        assert.equal(tagCategoryNameError('Camera Gear', { except: 'Camera gear' }), '');
    });

    test('counts are of things, each once', () => {
        const twice = `${SCRIPT}\n! WIDE\nThe softbox again.\n// Camera gear: softbox\n// Part: Pico\n// Part: servo\n`;
        assert.deepEqual(tagCounts(twice), { 'own:camera gear': 2, part: 2 });
    });

    test('retagging rewrites only the first word of that kind\'s lines', () => {
        const renamed = retagLines(SCRIPT, 'own:camera gear', 'Filming kit');
        assert.equal(renamed.lines, 1);
        assert.ok(renamed.text.includes('// Filming kit: overhead rig, softbox x2\n// Part: Pico'));
        const props = '### A\n! WIDE\n  //Props: mug, kettle\n// Prop: map\n// Part: Pico\n';
        const moved = retagLines(props, 'prop', 'Part');
        assert.equal(moved.lines, 2);
        assert.equal(moved.text, '### A\n! WIDE\n  // Part: mug\n  // Part: kettle\n// Part: map\n// Part: Pico\n');
        assert.equal(retagLines(SCRIPT, 'wardrobe', 'Prop').lines, 0);
    });
});

describe('own categories in the Breakdown list', () => {
    const { setBreakdownCategories, breakdownGroups, scriptCues, addCueLines, removeCueLines, cueForGroup, groupForCue, buildBreakdown } = breakdown;
    beforeEach(() => setBreakdownCategories(OWN));

    test('the groups are the style\'s, any shown as well, then the project\'s own', () => {
        assert.deepEqual(breakdownGroups('youtube').map(g => g.id), ['parts', 'tools', 'software', 'props', 'own:camera gear']);
        setBreakdownCategories({ ...OWN, show: ['wardrobe'], hide: ['props'] });
        const groups = breakdownGroups('youtube');
        assert.deepEqual(groups.map(g => [g.id, g.hidden]), [['parts', false], ['tools', false], ['software', false], ['props', true], ['wardrobe', false], ['own:camera gear', false]]);
        assert.equal(groups.at(-1).title, 'Camera gear');
    });

    test('its lines are read, written and removed', () => {
        assert.deepEqual(scriptCues(SCRIPT).map(c => [c.name, c.cue]), [['overhead rig', 'own:camera gear'], ['softbox', 'own:camera gear'], ['Pico', 'part']]);
        assert.equal(cueForGroup('own:camera gear'), 'own:camera gear');
        assert.equal(groupForCue('own:camera gear', 'film'), 'own:camera gear');
        const added = addCueLines(SCRIPT, 'tripod', 'own:camera gear', ['1.1']);
        assert.ok(added.markdown.includes('// Camera gear: tripod'));
        assert.ok(removeCueLines(SCRIPT, 'softbox').markdown.includes('// Camera gear: overhead rig\n'));
    });

    test('what the script lists under it shows as its own group, and a hidden group keeps only what is in the script', () => {
        const built = buildBreakdown({ style: 'youtube', markdown: SCRIPT });
        assert.deepEqual(built.groups.map(g => [g.id, g.title, g.items.map(i => i.name)]), [
            ['parts', 'Parts', ['Pico']], ['own:camera gear', 'Camera gear', ['overhead rig', 'softbox']]]);
        setBreakdownCategories({ ...OWN, hide: ['parts', 'own:camera gear'] });
        const candidates = [{ key: 'servo', phrase: 'servo', described: 'servo', head: 'servo', action: 1, dialogue: 0, found: [{ line: 3, shot: '1.1', source: 'action' }] }];
        const things = new Map([['servo', 'object'], ['pico', 'object']]);
        const hidden = buildBreakdown({ style: 'youtube', markdown: SCRIPT, candidates, things });
        // "servo" would be a part, but parts are switched off; Pico is already in the script
        assert.deepEqual(hidden.groups.map(g => [g.id, g.items.map(i => i.name)]), [['parts', ['Pico']], ['own:camera gear', ['overhead rig', 'softbox']]]);
        assert.equal(hidden.total, 3);
    });
});

describe('own categories on the project page', () => {
    async function page({ style = 'youtube', choices = null, script = SCRIPT, role = 'owner' } = {}) {
        const { window } = await loadStoryboardPage();
        const doc = window.document;
        const flashes = [];
        const saves = [];
        window.showFlashMessage = (text, type) => flashes.push([type, text]);
        window.textareaCaretCoordinates = () => ({ top: 10, left: 10, height: 20 });
        const editor = doc.getElementById('markdown-editor');
        window.rewriteScriptText = async (transform) => {
            const text = transform(editor.value);
            if (text === null || text === undefined || text === editor.value) return false;
            editor.value = text;
            window.updateHighlight();
            return true;
        };
        // As the server: what is sent replaces that part of the choices, the rest stays
        let stored = choices;
        window.apiRequest = async (url, options) => {
            const body = JSON.parse(options.body);
            saves.push(body.breakdown_choices);
            if (window.failSave) throw new Error('offline');
            stored = { ...(stored || {}), ...body.breakdown_choices };
            return { breakdown_choices: stored };
        };
        window.asked = [];
        window.askConfirm = async (options) => { window.asked.push(options); return window.answer !== false; };
        window.eval(`storyboard = ${JSON.stringify({ id: STORYBOARD_ID, title: 'Robot arm', role, effective_writing_style: style, breakdown_choices: choices })};`);
        window.localStorage.removeItem('filmcolab.tags');
        window.initScriptTags();
        window.initTagMenu();
        editor.value = script;
        window.updateHighlight();
        const select = (words) => {
            editor.focus();
            const from = editor.value.indexOf(words);
            editor.setSelectionRange(from, from + words.length);
        };
        const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 0)); };
        const submit = form => form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
        return { window, doc, editor, flashes, saves, select, settle, submit, highlight: doc.getElementById('markdown-highlight') };
    }

    test('the legend and the tints show a category of the project\'s own in its colour', async () => {
        const { doc, highlight } = await page({ choices: OWN });
        assert.deepEqual([...highlight.querySelectorAll('.script-tag-c5')].map(el => el.textContent), ['overhead rig', 'softbox', 'overhead rig', 'softbox']);
        assert.deepEqual([...doc.querySelectorAll('#tag-legend .tag-legend-item')].map(el => el.textContent), ['Parts', 'Camera gear']);
        assert.ok(doc.querySelector('#tag-legend .tag-dot-c5'));
        assert.equal(doc.getElementById('tag-categories-button').hidden, false);
    });

    test('New category in the Tag as menu adds it and tags the words with it', async () => {
        const { window, doc, editor, saves, flashes, select, settle, submit } = await page();
        select('cutting mat');
        assert.equal(window.openTagMenu(), true);
        const items = [...doc.querySelectorAll('#tag-menu .tag-menu-item')];
        assert.equal(items.at(-1).textContent.trim(), 'New category…');
        items.at(-1).click();
        const form = doc.querySelector('#tag-menu .tag-category-form');
        assert.equal(doc.activeElement, form.elements.name);
        assert.match(form.textContent, /New category for “cutting mat”/);
        assert.equal(form.querySelectorAll('.tag-swatch input').length, 8);
        // Blue, orange, teal and pink are in the menu already: green is offered first
        assert.equal(form.elements.colour.value, '2');

        form.elements.name.value = 'Props';
        submit(form);
        await settle();
        assert.equal(form.querySelector('.tag-category-error').hidden, false);
        assert.equal(saves.length, 0);

        form.elements.name.value = 'Lighting';
        form.querySelector('input[name="colour"][value="6"]').checked = true;
        submit(form);
        await settle();
        assert.deepEqual(saves[0], { own: [{ name: 'Lighting', colour: 6 }], show: [], hide: [] });
        assert.ok(editor.value.includes('// Lighting: key light\n// Lighting: cutting mat\n'));
        assert.deepEqual(flashes.at(-1), ['success', 'Tagged cutting mat as a Lighting in shot 1.1. Undo takes it out.']);
        assert.equal(doc.getElementById('tag-menu').hidden, true);
        // The line already in the script that used the name is now a tag too
        assert.ok([...doc.querySelectorAll('#markdown-highlight .script-tag-c6')].some(el => el.textContent === 'key light'));
    });

    test('typing in the form does not pick a kind by number, and Escape closes it', async () => {
        const { window, doc, editor, select } = await page();
        select('cutting mat');
        window.openTagMenu();
        doc.querySelector('#tag-menu [data-new-category]').click();
        const name = doc.querySelector('#tag-menu input[name="name"]');
        name.dispatchEvent(new window.KeyboardEvent('keydown', { key: '1', bubbles: true, cancelable: true }));
        assert.equal(editor.value, SCRIPT);
        name.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        assert.equal(doc.getElementById('tag-menu').hidden, true);
    });

    test('the Categories list shows every category with its count and a switch', async () => {
        const { window, doc } = await page({ choices: OWN });
        const button = doc.getElementById('tag-categories-button');
        window.toggleTagCategories();
        const panel = doc.getElementById('tag-categories');
        assert.equal(panel.hidden, false);
        assert.equal(button.getAttribute('aria-expanded'), 'true');
        assert.deepEqual([...panel.querySelectorAll('.tag-menu-title')].map(el => el.textContent), ['Categories in this project', 'Your own', 'From film scripts']);
        const rows = [...panel.querySelectorAll('.tag-category-row')].map(row => [
            row.querySelector('.tag-category-name').textContent, row.querySelector('.tag-category-count').textContent, row.querySelector('input').checked]);
        assert.deepEqual(rows, [
            ['Parts', '1 tagged', true], ['Tools', 'none yet', true], ['Software and files', 'none yet', true], ['Props', 'none yet', true],
            ['Camera gear', '2 tagged', true],
            ['Wardrobe', 'none yet', false], ['Vehicles', 'none yet', false], ['Animals', 'none yet', false], ['Set', 'none yet', false]]);
        // Every switch is named by its label
        for (const input of panel.querySelectorAll('input[role="switch"]')) assert.ok(panel.querySelector(`label[for="${input.id}"]`));
        panel.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        assert.equal(panel.hidden, true);
        assert.equal(doc.activeElement, button);
    });

    test('switching a category off hides it from the menu; one from the other style can be switched on', async () => {
        const { window, doc, saves, select, settle } = await page({ choices: OWN });
        window.toggleTagCategories();
        const flip = async (kind) => {
            const input = doc.querySelector(`#tag-categories input[data-kind="${kind}"]`);
            input.checked = !input.checked;
            input.dispatchEvent(new window.Event('change', { bubbles: true }));
            await settle();
        };
        await flip('prop');
        await flip('wardrobe');
        await flip('own:camera gear');
        assert.deepEqual(saves.at(-1), { own: OWN.own, show: ['wardrobe'], hide: ['props', 'own:camera gear'] });
        window.closeTagCategories();
        select('cutting mat');
        window.openTagMenu();
        assert.deepEqual([...doc.querySelectorAll('#tag-menu [data-kind]')].map(el => el.dataset.kind), ['part', 'tool', 'software', 'wardrobe']);
        // Hidden, its things are still tinted and in the legend
        assert.ok(doc.querySelector('#tag-legend .tag-dot-c5'));
        // Switching back on takes it off the hidden list
        window.closeTagMenu();
        window.toggleTagCategories();
        await flip('prop');
        await flip('wardrobe');
        assert.deepEqual(saves.at(-1), { own: OWN.own, show: [], hide: ['own:camera gear'] });
    });

    test('a switch that could not be saved goes back', async () => {
        const { window, doc, flashes, settle } = await page({ choices: OWN });
        window.toggleTagCategories();
        window.failSave = true;
        const input = doc.querySelector('#tag-categories input[data-kind="prop"]');
        input.checked = false;
        input.dispatchEvent(new window.Event('change', { bubbles: true }));
        await settle();
        assert.equal(input.checked, true);
        assert.deepEqual(flashes.at(-1), ['danger', "Couldn't save the categories. Check your connection and try again."]);
    });

    test('renaming a category rewrites its lines and what the Breakdown list filed under it', async () => {
        const choices = { ...OWN, hide: ['own:camera gear'], groups: { tripod: 'own:camera gear', cup: 'props' } };
        const { window, doc, editor, saves, settle, submit } = await page({ choices });
        window.toggleTagCategories();
        doc.querySelector('#tag-categories [data-edit="own:camera gear"]').click();
        const form = doc.querySelector('#tag-categories .tag-category-edit');
        assert.equal(form.elements.name.value, 'Camera gear');
        assert.equal(form.elements.colour.value, '5');
        form.elements.name.value = 'Filming kit';
        form.querySelector('input[name="colour"][value="7"]').checked = true;
        submit(form);
        await settle();
        assert.ok(editor.value.includes('// Filming kit: overhead rig, softbox x2'));
        assert.deepEqual(saves.at(-1), {
            own: [{ name: 'Filming kit', colour: 7 }], show: [], hide: ['own:filming kit'],
            groups: { tripod: 'own:filming kit', cup: 'props' },
        });
        assert.ok(doc.querySelector('#markdown-highlight .script-tag-c7'));
        assert.ok(doc.querySelector('#tag-categories [data-edit="own:filming kit"]'));
    });

    test('a new colour alone leaves the script as it is', async () => {
        const { window, doc, editor, saves, settle, submit } = await page({ choices: OWN });
        window.toggleTagCategories();
        doc.querySelector('#tag-categories [data-edit]').click();
        const form = doc.querySelector('#tag-categories .tag-category-edit');
        form.querySelector('input[name="colour"][value="3"]').checked = true;
        submit(form);
        await settle();
        assert.equal(editor.value, SCRIPT);
        assert.deepEqual(saves.at(-1), { own: [{ name: 'Camera gear', colour: 3 }], show: [], hide: [] });
    });

    test('deleting asks first and says the tagged things stay as comments', async () => {
        const { window, doc, editor, saves, flashes, settle } = await page({ choices: OWN });
        window.toggleTagCategories();
        doc.querySelector('#tag-categories [data-edit]').click();
        window.answer = false;
        doc.querySelector('#tag-categories [data-delete]').click();
        await settle();
        assert.equal(window.asked[0].title, 'Delete the category “Camera gear”?');
        assert.equal(window.asked[0].body, 'The 2 things tagged with it stay in the script as plain comments.');
        assert.equal(saves.length, 0);

        window.answer = true;
        window.toggleTagCategories();
        doc.querySelector('#tag-categories [data-edit]').click();
        doc.querySelector('#tag-categories [data-delete]').click();
        await settle();
        assert.deepEqual(saves.at(-1), { own: [], show: [], hide: [] });
        assert.equal(editor.value, SCRIPT);
        assert.equal(doc.querySelectorAll('#markdown-highlight .script-tag-c5').length, 0);
        assert.deepEqual(flashes.at(-1), ['success', 'Deleted the category Camera gear.']);
    });

    test('New category at the foot of the list adds one without tagging', async () => {
        const { window, doc, editor, saves, settle, submit } = await page({ choices: OWN });
        window.toggleTagCategories();
        doc.querySelector('#tag-categories [data-new]').click();
        const form = doc.querySelector('#tag-categories .tag-categories-foot form');
        form.elements.name.value = 'camera gear';
        submit(form);
        await settle();
        assert.match(form.querySelector('.tag-category-error').textContent, /already have/);
        form.elements.name.value = 'Lighting';
        submit(form);
        await settle();
        assert.equal(saves.at(-1).own.length, 2);
        assert.equal(saves.at(-1).own[1].name, 'Lighting');
        assert.ok(editor.value === SCRIPT);
        assert.ok(doc.querySelector('#tag-categories [data-edit="own:lighting"]'));
    });

    test('a viewer has no Categories button', async () => {
        const { doc } = await page({ choices: OWN, role: 'viewer' });
        assert.equal(doc.getElementById('tag-categories-button').hidden, true);
    });

    test('changing to the YouTube style offers to move props to parts, and leaves them when declined', async () => {
        const props = '### A\n\n! WIDE\nA mug and a map.\n// Props: mug, map\n// Wardrobe: raincoat\n';
        const { window, editor, flashes } = await page({ script: props });
        window.answer = false;
        assert.equal(await window.offerTagMoveForStyle('film', 'youtube'), false);
        assert.equal(window.asked[0].title, 'Move 2 props to parts?');
        assert.equal(window.asked[0].confirmLabel, 'Move to parts');
        assert.equal(editor.value, props);

        window.answer = true;
        assert.equal(await window.offerTagMoveForStyle('film', 'youtube'), true);
        assert.ok(editor.value.includes('// Part: mug\n// Part: map\n// Wardrobe: raincoat'));
        assert.deepEqual(flashes.at(-1), ['success', 'Moved 2 props to parts. Undo puts them back.']);
        // And back the other way; with nothing to move, nothing is asked
        assert.equal(await window.offerTagMoveForStyle('youtube', 'film'), true);
        assert.equal(window.asked.at(-1).title, 'Move 2 parts to props?');
        assert.ok(editor.value.includes('// Prop: mug\n// Prop: map\n'));
        const asked = window.asked.length;
        assert.equal(await window.offerTagMoveForStyle('youtube', 'film'), false);
        assert.equal(await window.offerTagMoveForStyle('film', 'film'), false);
        assert.equal(window.asked.length, asked);
    });
});
