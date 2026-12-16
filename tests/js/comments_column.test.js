/**
 * Comments beside the script (comments_column.js): where each thread goes in
 * the column, and the counts beside the lines while it is closed.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { commentsColumnTops, commentsLineCounts } = require('../../app/static/js/comments_column.js');

describe('commentsColumnTops', () => {
    const item = (want, height = 100) => ({ want, height });

    test('a thread sits level with its line when there is room', () => {
        assert.deepEqual(commentsColumnTops([item(40), item(300), item(900)], -1, 12), [40, 300, 900]);
    });

    test('threads on neighbouring lines stack, each below the one before', () => {
        assert.deepEqual(commentsColumnTops([item(40), item(60), item(80)], -1, 12), [40, 152, 264]);
    });

    test('the thread in use keeps to its line and the ones above move up', () => {
        assert.deepEqual(commentsColumnTops([item(200), item(220), item(240)], 2, 12), [16, 128, 240]);
    });

    test('the threads below the one in use start from it', () => {
        assert.deepEqual(commentsColumnTops([item(200), item(220), item(240)], 0, 12), [200, 312, 424]);
    });

    test('with no room above, the stack starts at the top', () => {
        assert.deepEqual(commentsColumnTops([item(10), item(20), item(30)], 2, 12), [0, 112, 224]);
    });

    test('a thread with no line follows the last one', () => {
        assert.deepEqual(commentsColumnTops([item(50), item(null), item(null, 40)], -1, 12), [50, 162, 274]);
        assert.deepEqual(commentsColumnTops([item(null)], 0, 12), [0]);
    });

    test('no threads, no places', () => {
        assert.deepEqual(commentsColumnTops([], -1), []);
    });
});

describe('commentsLineCounts', () => {
    test('one count a line, adding up the threads on it', () => {
        const lines = commentsLineCounts([
            { id: 1, top: 40, count: 1 },
            { id: 2, top: 40, count: 3 },
            { id: 3, top: 120, count: 2 },
        ]);
        assert.deepEqual(lines, [
            { top: 40, ids: [1, 2], count: 4 },
            { top: 120, ids: [3], count: 2 },
        ]);
    });

    test('nothing to count', () => {
        assert.deepEqual(commentsLineCounts([]), []);
    });
});
