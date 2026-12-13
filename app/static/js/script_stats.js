// Under the script (issue #326): how many words, how long they take to say
// against the project's target, the time of the shot or selection you are
// on, and whether the script is saved.

const DEFAULT_WORDS_PER_MINUTE = 150;

// The reading speed every script timing uses: the project owner's, once the
// project has loaded
let readingWordsPerMinute = DEFAULT_WORDS_PER_MINUTE;

function setReadingSpeed(wordsPerMinute) {
    readingWordsPerMinute = Number(wordsPerMinute) || DEFAULT_WORDS_PER_MINUTE;
}

// Words that are said, leaving out `//` comment and note lines
function countSpokenWords(text) {
    const spoken = String(text || '').split('\n').filter(line => !line.trim().startsWith('//')).join(' ');
    return spoken.trim().split(/\s+/).filter(word => word.length > 0).length;
}

// Seconds to say `words` at the reading speed, rounded up
function speakingSeconds(words, wordsPerMinute = readingWordsPerMinute) {
    if (!words) return 0;
    return Math.ceil(Number((words * 60 / (wordsPerMinute || DEFAULT_WORDS_PER_MINUTE)).toFixed(6)));
}

// Words and running time of the shots the editor parsed
function scriptTotals(parsedCards) {
    const shots = parsedCards.filter(card => card.type === 'shot');
    return {
        words: shots.reduce((sum, shot) => sum + countSpokenWords(shot.content), 0),
        seconds: shots.reduce((sum, shot) => sum + (shot.duration || 0), 0),
    };
}

// "2m 45s", "2m 45s of your 8m target" or "1m 10s over your 8m target"
function targetProgress(seconds, targetSeconds) {
    const time = formatDuration(seconds);
    if (!targetSeconds) return { text: time, over: false };
    const target = formatDuration(targetSeconds).replace(/ 0s$/, '');
    if (seconds > targetSeconds) {
        return { text: `${formatDuration(seconds - targetSeconds)} over your ${target} target`, over: true };
    }
    return { text: `${time} of your ${target} target`, over: false };
}

// The shot the editor line is in, or null
function shotAtLine(parsedCards, lineIndex) {
    let found = null;
    for (const card of parsedCards) {
        const start = card.headerLine ?? (card.sourceLines || [])[0];
        if (start === undefined || start > lineIndex) break;
        found = card;
    }
    return found && found.type === 'shot' ? found : null;
}

// "Selection: 24 words, 10s", "This shot: 12s", or '' for neither
function focusStat(markdown, parsedCards, selectionStart, selectionEnd) {
    if (selectionEnd > selectionStart) {
        const words = countSpokenWords(markdown.slice(selectionStart, selectionEnd));
        if (words) return `Selection: ${countOf(words, 'word')}, ${formatDuration(speakingSeconds(words))}`;
    }
    const line = markdown.slice(0, selectionStart).split('\n').length - 1;
    const shot = shotAtLine(parsedCards, line);
    return shot ? `This shot: ${formatDuration(shot.duration || 0)}` : '';
}

// What the save part of the line says for each state
const SAVE_STATES = {
    saved: 'Saved',
    saving: 'Saving…',
    retrying: 'Not saved, retrying',
    unsaved: 'Not saved, kept on this device',
    offline: 'Offline, kept on this device',
};

function saveStateText(state) {
    return SAVE_STATES[state] || '';
}

if (typeof module !== 'undefined') {
    module.exports = { countSpokenWords, speakingSeconds, scriptTotals, targetProgress, shotAtLine, focusStat, saveStateText };
}
