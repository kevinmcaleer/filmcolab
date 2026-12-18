// The script's right-click menu (script_menu.js): which items a place in the script offers.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { scriptMenuGroups, scriptMenuSpellingGroup, scriptMenuNoteAt, scriptMenuIsCoachNote, scriptMenuQuote, scriptMenuLine } = require('../../app/static/js/script_menu.js');

const SCRIPT = '// Title: Arm\n\n### Intro\n// Beat: Hook\n! TALKING HEAD\nHey everyone, welcome back.\n\n### Parts\n! TOP DOWN\nThe servos use PWM.\n';
const at = (words, select = 0) => {
    const offset = SCRIPT.indexOf(words) + 1;
    return { text: SCRIPT, offset, from: select ? offset - 1 : offset, to: select ? offset - 1 + select : offset };
};
const coachNote = { id: 4, kind: 'review', written_by: 'Stanley', written_source: 'agent', suggestion: 'Each servo listens for a pulse.' };
const check = { id: 5, kind: 'fact_check', written_by: 'Fact checker', written_source: 'agent', suggestion: null };
const all = { canEdit: true, canComment: true, canPaste: true, inSection: true, taggable: true };
const labels = groups => groups.map(group => group.map(item => item.label + (item.disabled ? ' (off)' : '')));

describe('scriptMenuGroups', () => {
    test('a line the AI coach has a note on leads with the note', () => {
        const groups = scriptMenuGroups(at('The servos'), { ...all, note: coachNote, word: 'The' });
        assert.deepEqual(labels(groups), [
            ['See the AI coach’s note', 'Use the AI coach’s rewrite', 'Dismiss this note'],
            ['Comment on this line'],
            ['Tag “The” as…', 'Add a story beat here…'],
            ['Cut (off)', 'Copy (off)', 'Paste'],
        ]);
        assert.equal(groups[0][0].icon, 'ai');
    });

    test('another check is named as a check, with no rewrite when it suggests none', () => {
        const groups = scriptMenuGroups(at('The servos'), { ...all, note: check });
        assert.deepEqual(labels(groups)[0], ['See this check', 'Dismiss this check']);
    });

    test('someone who can only read sees the note and Copy, and nothing that writes', () => {
        const groups = scriptMenuGroups(at('The servos', 10), { note: coachNote, canComment: true });
        assert.deepEqual(labels(groups), [['See the AI coach’s note'], ['Comment on “The servos”'], ['Copy']]);
    });

    test('a comment on the words is offered before a new one, and a long selection is not quoted', () => {
        const groups = scriptMenuGroups({ text: SCRIPT, offset: 60, from: 40, to: 90 }, { ...all, commentId: 3 });
        assert.deepEqual(labels(groups)[0], ['See the comment', 'Comment on the selection']);
        assert.equal(groups[0][1].pin, 'selection');
        assert.equal(scriptMenuGroups(at('The servos'), all)[0][0].pin, 'line');
    });

    test('a shot line offers its type and a beat line offers to remove the beat', () => {
        const shot = scriptMenuGroups(at('! TOP DOWN'), { ...all, taggable: false });
        assert.deepEqual(labels(shot)[1], ['Change the shot type…', 'Add a story beat here…']);
        assert.equal(shot[1][0].line, 8);
        const beat = scriptMenuGroups(at('// Beat: Hook'), { ...all, taggable: false });
        assert.deepEqual(labels(beat)[1], ['Remove this beat']);
        assert.equal(beat[1][0].beat, 'Hook');
    });

    test('a tagged word offers to change its tag, and no beat is offered above the first section', () => {
        const groups = scriptMenuGroups(at('The servos'), { ...all, tag: 'servos', word: 'servos' });
        assert.equal(groups[1][0].label, 'Change the tag on “servos”…');
        const top = scriptMenuGroups(at('// Title'), { ...all, inSection: false, taggable: false });
        assert.deepEqual(labels(top), [['Comment on this line'], ['Cut (off)', 'Copy (off)', 'Paste']]);
    });

    test('Cut and Copy work on a selection, and Paste waits for a browser that allows it', () => {
        const groups = scriptMenuGroups(at('The servos', 3), { ...all, canPaste: false, word: 'The' });
        assert.deepEqual(labels(groups).at(-1), ['Cut', 'Copy']);
    });
});

describe('the helpers', () => {
    test('scriptMenuNoteAt finds the shortest note over a place, ends included', () => {
        const marks = [{ id: 4, from: 10, to: 40 }, { id: 5, from: 20, to: 30 }];
        const findings = [coachNote, check];
        assert.equal(scriptMenuNoteAt(marks, findings, 25), check);
        assert.equal(scriptMenuNoteAt(marks, findings, 40), coachNote);
        assert.equal(scriptMenuNoteAt(marks, findings, 41), null);
    });

    test('scriptMenuIsCoachNote knows a review by Stanley, under either of its names', () => {
        assert.equal(scriptMenuIsCoachNote(coachNote), true);
        assert.equal(scriptMenuIsCoachNote({ ...coachNote, written_by: 'Coach' }), true);
        assert.equal(scriptMenuIsCoachNote({ ...coachNote, written_source: 'assistant' }), false);
        assert.equal(scriptMenuIsCoachNote(check), false);
        assert.equal(scriptMenuIsCoachNote(null), false);
    });

    test('scriptMenuQuote cuts long words short and scriptMenuLine reads the line at a place', () => {
        assert.equal(scriptMenuQuote('  servo   horn '), '“servo horn”');
        assert.equal(scriptMenuQuote('a'.repeat(40)), `“${'a'.repeat(23)}…”`);
        const line = scriptMenuLine(SCRIPT, SCRIPT.indexOf('TOP DOWN'));
        assert.deepEqual([line.text, line.index], ['! TOP DOWN', 8]);
    });
});

describe('spelling in the script menu', () => {
    const at = { text: 'Teh end', offset: 1, from: 1, to: 1 };
    const spelling = { word: 'Teh', from: 0, to: 3 };

    test('a misspelt word offers its spellings first, then Add and Ignore', () => {
        const groups = scriptMenuGroups(at, { canEdit: true, spelling, suggestions: ['The', 'Tea'] });
        assert.deepEqual(groups[0].map(item => item.label), ['The', 'Tea', 'Add “Teh” to your dictionary', 'Ignore “Teh”']);
    });

    test('while spellings are being worked out, a quiet line says so', () => {
        const groups = scriptMenuGroups(at, { canEdit: true, spelling, suggestions: null });
        assert.equal(groups[0][0].id, 'spell-wait');
        assert.equal(groups[0][0].disabled, true);
    });

    test('no spellings found', () => {
        assert.equal(scriptMenuSpellingGroup('Zzq', [])[0].id, 'spell-none');
    });

    test('someone who only reads the script sees no spelling', () => {
        const groups = scriptMenuGroups(at, { canEdit: false, spelling, suggestions: ['The'] });
        assert.ok(groups.flat().every(item => !item.id.startsWith('spell')));
    });
});
