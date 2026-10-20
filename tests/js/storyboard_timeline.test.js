const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { loadStoryboardPage, setTimelineWidth, scriptWithScenes } = require('./storyboard_page');

describe('duration helpers', () => {
    let window;
    beforeEach(async () => { ({ window } = await loadStoryboardPage()); });

    test('a scene lasts as long as its own duration or its shots, whichever is longer', () => {
        assert.equal(window.getSceneDuration({ duration: 20, shots: [{ duration: 4 }] }), 20);
        assert.equal(window.getSceneDuration({ duration: 2, shots: [{ duration: 4 }, { duration: 6 }] }), 10);
    });

    test('missing durations fall back to 5 s per scene and 3 s per shot', () => {
        assert.equal(window.getSceneDuration({}), 5);
        assert.equal(window.getSceneDuration({ shots: [{}, {}] }), 6);
        assert.equal(window.getTotalDuration([{}, { shots: [{}, {}] }]), 11);
    });
});

describe('shouldFitTimeline', () => {
    let window;
    beforeEach(async () => { ({ window } = await loadStoryboardPage()); });

    test('fits after a pasted script', () => {
        assert.equal(window.shouldFitTimeline(4, 4, true), true);
    });

    test('fits when an empty storyboard gets scenes', () => {
        assert.equal(window.shouldFitTimeline(0, 8, false), true);
    });

    test('fits when the scene count jumps by more than one', () => {
        assert.equal(window.shouldFitTimeline(3, 8, false), true);
        assert.equal(window.shouldFitTimeline(8, 2, false), true);
    });

    test('keeps the zoom for ordinary edits', () => {
        assert.equal(window.shouldFitTimeline(4, 4, false), false);
        assert.equal(window.shouldFitTimeline(4, 5, false), false);
    });

    test('never fits an empty timeline', () => {
        assert.equal(window.shouldFitTimeline(3, 0, true), false);
    });
});

describe('paste detection', () => {
    let window;
    beforeEach(async () => {
        ({ window } = await loadStoryboardPage());
        window.initializeMarkdownEditor();
    });

    function paste(text) {
        const event = new window.Event('paste', { bubbles: true, cancelable: true });
        event.clipboardData = { getData: () => text };
        window.document.getElementById('markdown-editor').dispatchEvent(event);
    }

    test('a paste containing a scene heading marks the timeline for fitting', () => {
        paste('### INT. KITCHEN - DAY\n\n! WIDE\n');
        assert.equal(window.eval('timelineFitPending'), true);
    });

    test('pasting plain text does not', () => {
        paste('just a few words');
        assert.equal(window.eval('timelineFitPending'), false);
    });
});

describe('timeline after an editor sync', () => {
    let window;
    let api;
    let editor;
    beforeEach(async () => {
        ({ window, api } = await loadStoryboardPage());
        setTimelineWidth(window, 616); // 600 px of track
        editor = window.document.getElementById('markdown-editor');
    });

    const segments = () => window.document.querySelectorAll('#timeline-track .timeline-segment').length;
    const trackWidth = () => window.document.getElementById('timeline-track').style.width;

    test('pasting 8 scenes into an empty storyboard shows them all, fitted', async () => {
        editor.value = scriptWithScenes(8);
        await window.syncMarkdownToCardsRealtime();
        assert.equal(segments(), 8);
        assert.equal(window.eval('timelineZoomLevel'), 0);
        assert.equal(trackWidth(), '600px');
    });

    test('pasting a different script over an existing one updates and fits', async () => {
        editor.value = scriptWithScenes(3);
        await window.syncMarkdownToCardsRealtime();
        window.timelineZoom(1);
        window.eval('timelineFitPending = true'); // as set by the paste handler
        editor.value = scriptWithScenes(4, 'OTHER');
        await window.syncMarkdownToCardsRealtime();
        assert.equal(segments(), 4);
        assert.equal(window.eval('timelineZoomLevel'), 0);
        assert.equal(window.eval('timelineFitPending'), false);
        const titles = [...window.document.querySelectorAll('.timeline-segment-title')].map(n => n.textContent);
        assert.deepEqual(titles, ['OTHER 1', 'OTHER 2', 'OTHER 3', 'OTHER 4']);
    });

    test('typing inside an existing shot keeps the zoom level', async () => {
        editor.value = scriptWithScenes(3);
        await window.syncMarkdownToCardsRealtime();
        window.timelineZoom(1);
        window.timelineZoom(1);
        const zoom = window.eval('timelineZoomLevel');
        editor.value = editor.value.replace('Line 2.', 'Line 2 and a word.');
        await window.syncMarkdownToCardsRealtime();
        assert.equal(window.eval('timelineZoomLevel'), zoom);
        assert.equal(segments(), 3);
    });

    test('the zoom buttons still work after a paste', async () => {
        editor.value = scriptWithScenes(8);
        await window.syncMarkdownToCardsRealtime();
        window.timelineZoom(1);
        assert.equal(window.eval('timelineZoomLevel'), 1);
        assert.equal(trackWidth(), `${Math.ceil(600 * 1.5)}px`);
        window.timelineZoom('reset');
        assert.equal(window.eval('timelineZoomLevel'), 'reset');
        window.timelineZoom('fit');
        assert.equal(trackWidth(), '600px');
    });

    test('the end-of-timeline label is anchored inside the ruler', async () => {
        editor.value = scriptWithScenes(3);
        await window.syncMarkdownToCardsRealtime();
        const ticks = window.document.querySelectorAll('#timeline-ruler .timeline-tick');
        assert.ok(ticks[ticks.length - 1].classList.contains('timeline-tick-end'));
        assert.equal(window.document.querySelectorAll('.timeline-tick-end').length, 1);
    });

    test('a long storyboard opens fitted instead of overflowing', async () => {
        editor.value = scriptWithScenes(10);
        await window.syncMarkdownToCardsRealtime();
        window.eval("timelineZoomLevel = 'reset'");
        window.fitTimelineIfOverflowing();
        assert.equal(window.eval('timelineZoomLevel'), 0);
    });

    test('a short storyboard opens at the readable zoom', async () => {
        editor.value = scriptWithScenes(2);
        await window.syncMarkdownToCardsRealtime();
        window.eval("timelineZoomLevel = 'reset'");
        window.fitTimelineIfOverflowing();
        assert.equal(window.eval('timelineZoomLevel'), 'reset');
    });
});
