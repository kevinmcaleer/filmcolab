const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { findCharacters, characterKey, characterDisplayName } = require('../../app/static/js/script_characters.js');
const { loadStoryboardPage } = require('./storyboard_page');
const { fakeBootstrap } = require('./helpers');
const CASES = require('../fixtures/script_characters.json');

describe('characters found in the script (issues 328 and 355)', () => {
    for (const c of CASES) {
        test(`matches the shared case: ${c.name}`, () => {
            const found = findCharacters(c.script, { actionCapitals: c.action_capitals, known: c.known })
                .map(f => ({ name: f.name, speaks: f.speaks, shots: f.shots, words: f.words }));
            assert.deepEqual(found, c.expected);
        });
    }

    test('KEV, Kev and KEV (V.O.) are one name', () => {
        assert.equal(characterKey('KEV (V.O.)'), 'KEV');
        assert.equal(characterKey(' kev '), 'KEV');
        assert.equal(characterDisplayName("O'BRIEN"), "O'Brien");
    });
});

describe('the Characters tab', () => {
    async function page(script, characters, style = 'youtube') {
        const loaded = await loadStoryboardPage();
        const { window } = loaded;
        window.eval(`storyboard = { id: 7, title: 'Test', effective_writing_style: '${style}' }`);
        window.document.getElementById('markdown-editor').value = script;
        window.eval(`characters = ${JSON.stringify(characters)}`);
        window.applyWritingStyle();
        window.renderCharacters();
        return loaded;
    }
    const MAKER = '### Hook\n\n! TALKING HEAD\n@KEV\nToday we build a robot arm.\n\n! B-ROLL\n@KEV\nIt picks up sweets.\n';

    test('lists each character with shots and speaking time, and says when one person speaks throughout', async () => {
        const { window } = await page(MAKER, [{ id: 1, name: 'Kev', aliases: [] }]);
        const doc = window.document;
        assert.equal(doc.querySelector('.character-stats').textContent, '2 shots · 0:04 speaking'.replace('0:04', window.formatDuration(window.speakingSeconds(9))));
        assert.equal(doc.getElementById('characters-summary').textContent, 'Kev speaks in every shot.');
        assert.equal(doc.getElementById('characters-summary').hidden, false);
    });

    test('a merged name counts for the character it was merged into', async () => {
        const { window } = await page('! WIDE\n@BOB\nHi.\n\n! CLOSE ON\n@ROBERT\nHello.\n\n! WIDE\nNobody.\n',
            [{ id: 1, name: 'Robert', aliases: ['Bob'] }], 'film');
        const doc = window.document;
        assert.match(doc.querySelector('.character-stats').textContent, /^2 shots/);
        assert.match(doc.querySelector('.character-aliases').textContent, /also Bob/);
        assert.equal(doc.getElementById('characters-summary').textContent, 'Robert is the only one who speaks, in 2 of 3 shots.');
    });

    test('the add button has words, and says presenter in the YouTube style', async () => {
        const { window } = await page('', []);
        const button = window.document.querySelector('#characters-pane .editor-header .btn');
        assert.match(button.textContent, /Add presenter/);
        assert.equal(window.document.getElementById('characters-empty').hidden, false);
        assert.equal(window.document.querySelector('[onclick="harvestCharacters()"]'), null);
    });

    test('Merge with offers the others and posts the merge', async () => {
        const { window, api } = await page(MAKER, [{ id: 1, name: 'Kev', aliases: [] }, { id: 2, name: 'Kevin', aliases: [] }]);
        const doc = window.document;
        window.bootstrap = fakeBootstrap(window);
        window.editCharacterModal(1);
        const options = [...doc.querySelectorAll('#merge-character-into option')].map(o => o.textContent);
        assert.deepEqual(options, ['Choose who this is…', 'Kevin']);
        doc.getElementById('merge-character-into').value = '2';
        const requests = [];
        window.apiRequest = async (endpoint, options = {}) => {
            requests.push([options.method || 'GET', endpoint, options.body ? JSON.parse(options.body) : null]);
            return endpoint.endsWith('/characters') ? { characters: [{ id: 2, name: 'Kevin', aliases: ['Kev'] }] } : {};
        };
        await window.mergeCharacter();
        assert.deepEqual(requests[0], ['POST', '/api/storyboards/7/characters/1/merge', { into_id: 2 }]);
        assert.equal(doc.querySelectorAll('.character-item').length, 1);
    });
});
