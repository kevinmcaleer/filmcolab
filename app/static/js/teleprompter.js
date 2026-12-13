const storyboardId = Number(document.body.dataset.storyboardId);

// A phone paired by QR code uses a display-only token instead of a login
const pairingCode = new URLSearchParams(window.location.search).get('pair');
const DISPLAY_TOKEN_KEY = `teleprompter_display_token_${storyboardId}`;
let displayToken = readDisplayToken();

// Require authentication
if (!pairingCode && !displayToken && !requireAuth()) {
    throw new Error('Not authenticated');
}
let isPlaying = false;
// Mirroring belongs to each device: the phone on the beam splitter is mirrored,
// the laptop running it is not. See initialMirror().
let isMirrored = false;
// What the controller last asked paired displays to do (display_mirror)
let displaysMirrored = true;
let scrollSpeed = 50; // pixels per second
let fontSize = 48;
// Every device lays the script out in a column of this many virtual px and scales
// it to its screen, so line breaks and positions match between laptop and phone.
const VIRTUAL_WIDTH = 900;
// The reading guide sits this far down the screen (matches .reading-guide in CSS)
const READING_GUIDE_RATIO = 0.4;
let scrollPosition = 0; // virtual px of script that have passed the reading guide
let animationId = null;
let lastTimestamp = null;
let mouseTimeout = null;

// Shot selection state
let allShots = []; // Array of {id, title, sceneTitle, markdown_content}
let selectedShotIndex = -1; // -1 means "all shots"

// Storage key for user preferences
const PREFS_KEY = `teleprompter_prefs_${storyboardId}`;

// WebSocket for remote control sync
let ws = null;
let wsReconnectTimeout = null;
let isRemoteUpdate = false; // Flag to prevent broadcast loops

// The device the user last used drives the clock and broadcasts its position;
// the others keep scrolling locally and snap to the positions it sends.
const POSITION_BROADCAST_MS = 250;
// Positions arriving this soon after a local action were sent by the previous
// driver before it heard from us, so they are stale
const STALE_POSITION_MS = 500;
let isDriver = true;

// Where the reader is up to, as last reported to the storyboard editor:
// {cardId, line}, line being a line of that card's markdown (-1 for its heading)
const HEADING_LINE = -1;
let lastCue = null;
let isSeeking = false; // moving to a line the storyboard editor picked
// Card ids in the order the script shows them, including cards with no dialogue
let renderedCardOrder = [];
let lastPositionBroadcast = 0;
let lastLocalActionAt = -Infinity;

// Display mode (?mode=display) shows only the script, for the phone on the mirror rig
const isDisplayMode = new URLSearchParams(window.location.search).get('mode') === 'display';
const DISPLAY_OVERLAY_MS = 3000;
let displayOverlayTimeout = null;
let wakeLock = null;

// Applying a room snapshot in this order keeps the position: choosing the shot
// re-renders the script from the top. A seek (the line the room was last sent
// to from the storyboard page) replaces the position, so it comes after it.
// Names and directions change the script's height, so they come before the position.
const SNAPSHOT_ORDER = ['names', 'directions', 'speed', 'fontSize', 'shot', 'position', 'seek', 'play'];

// ---- One presenter (issue 333) ----
// Speaker names and directions are shown or hidden for the whole room, since
// they change where each line sits. Each is automatic (null) until someone
// picks: with one speaker (or none, read as plain text) the names are hidden
// and the directions shown, with several the other way round. A person's own picks and reading speed are
// kept in this browser for every project.
const READING_KEY = 'teleprompter_reading';
const DEFAULT_WPM = 150;
const MIN_WPM = 60;
const MAX_WPM = 300;
let readingPrefs = { names: null, directions: null, wpm: null };
// What another device in the room chose; it wins over this device's own pick
let roomNames = null;
let roomDirections = null;
let speakerCount = 0;
// The reader's speed from their profile (or the project owner's), for a first visit
let profileWpm = DEFAULT_WPM;
let lastScenes = [];
// Card id -> the section it is in, for the label in the corner
let sectionOfCard = new Map();
let shownSection = null;
let shownTimes = '';
let savedSpeed = false;

function showNames() {
    return roomNames ?? readingPrefs.names ?? speakerCount !== 1;
}

// A script read as plain text has one presenter too, just without cues
function showDirections() {
    return roomDirections ?? readingPrefs.directions ?? (speakerCount === 1 || readsPlainText);
}

function speakerKey(cue) {
    return cue.replace(/\(.*?\)/g, '').trim().toUpperCase();
}

// How many different people have an @ line in the script
function countSpeakers(scenes) {
    const keys = new Set();
    const add = (markdown) => (markdown || '').split('\n').forEach(line => {
        const trimmed = line.trim();
        if (/^@\S/.test(trimmed)) keys.add(speakerKey(trimmed.slice(1)));
    });
    for (const scene of scenes) {
        add(scene.markdown_content);
        (scene.shots || []).forEach(shot => add(shot.markdown_content));
    }
    keys.delete('');
    return keys.size;
}

function loadReadingPrefs() {
    try {
        const saved = JSON.parse(localStorage.getItem(READING_KEY) || 'null');
        if (saved && typeof saved === 'object') {
            if (typeof saved.names === 'boolean') readingPrefs.names = saved.names;
            if (typeof saved.directions === 'boolean') readingPrefs.directions = saved.directions;
            if (Number.isFinite(saved.wpm)) readingPrefs.wpm = clampWpm(saved.wpm);
        }
    } catch (e) {
        console.warn('Could not load reading settings:', e);
    }
}

function saveReadingPrefs() {
    try {
        localStorage.setItem(READING_KEY, JSON.stringify(readingPrefs));
    } catch (e) {
        console.warn('Could not save reading settings:', e);
    }
}

function clampWpm(wpm) {
    return Math.min(MAX_WPM, Math.max(MIN_WPM, Math.round(wpm / 5) * 5));
}

// Words to say per virtual px of script: measured from the page when it has
// been laid out, else estimated from the text size (about six characters a
// word, half an em each, lines 1.5 em apart)
function wordsPerPixel() {
    const content = document.getElementById('teleprompter-content');
    const height = content ? content.offsetHeight : 0;
    const words = spokenWordCount();
    if (height > 0 && words > 0) return words / height;
    const wordsPerLine = (VIRTUAL_WIDTH * 0.9) / (fontSize * 0.5 * 6);
    return wordsPerLine / (fontSize * 1.5);
}

function spokenWordCount() {
    let count = 0;
    document.querySelectorAll('#teleprompter-content .dialogue-text').forEach(el => {
        count += (el.textContent.match(/\S+/g) || []).length;
    });
    return count;
}

// The speed, as words a minute at the current size and settings
function speedWpm(speed = scrollSpeed) {
    return Math.round(speed * 60 * wordsPerPixel());
}

function speedForWpm(wpm) {
    return Math.round((wpm / (60 * wordsPerPixel())) * 10) / 10;
}

// Set the speed in words a minute; this person's speed is remembered
function updateSpeedWpm(wpm) {
    const value = clampWpm(Number(wpm));
    readingPrefs.wpm = value;
    saveReadingPrefs();
    updateSpeed(speedForWpm(value));
}

// After the text size or a setting changes the layout: keep the words a minute
function keepWordsPerMinute(change) {
    const wpm = speedWpm();
    change();
    if (wpm > 0 && !isRemoteUpdate) updateSpeed(speedForWpm(wpm));
    else showSpeed();
}

function clockText(seconds) {
    const whole = Math.max(0, Math.round(seconds));
    return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

// Time read so far and time left at this speed, from the scroll position
function readingTimes() {
    if (!(scrollSpeed > 0)) return { elapsed: 0, left: 0 };
    return {
        elapsed: scrollPosition / scrollSpeed,
        left: Math.max(0, maxScrollPosition() - scrollPosition) / scrollSpeed,
    };
}

function showReadingTimes() {
    const el = document.getElementById('reading-times');
    if (!el) return;
    const { elapsed, left } = readingTimes();
    const text = `${clockText(elapsed)} · ${clockText(left)} left`;
    if (text !== shownTimes) {
        shownTimes = text;
        el.textContent = text;
    }
}

// The section being read, small in the corner, in place of big headings
function showSection() {
    const label = document.getElementById('prompter-section');
    if (!label) return;
    const cue = typeof cueAtReadingGuide === 'function' ? cueAtReadingGuide() : null;
    const title = cue ? sectionOfCard.get(cue.cardId) || '' : '';
    if (title === shownSection) return;
    shownSection = title;
    label.textContent = title;
    label.hidden = !title;
}

function showReadingSettings() {
    setPressed(document.getElementById('btn-names'), showNames());
    setPressed(document.getElementById('btn-directions'), showDirections());
    document.body.classList.toggle('one-presenter', !showNames());
}

// Draw the script again with the reader's line kept on the guide
async function redrawKeepingPlace() {
    const cue = cueAtReadingGuide();
    const anchor = cue && elementForCue(cue.cardId, cue.line);
    const offsetFromAnchor = anchor ? scrollPosition - positionForElement(anchor) : 0;
    isSeeking = true;
    try {
        await renderContent(lastScenes);
        const el = cue && elementForCue(cue.cardId, cue.line);
        if (el) setScrollPosition(positionForElement(el) + offsetFromAnchor);
    } finally {
        isSeeking = false;
    }
    lastTimestamp = null;
}

// From this device's menu: show or hide speaker names or directions for the room
async function chooseReadingSetting(name, value) {
    readingPrefs[name] = value;
    if (name === 'names') roomNames = null; else roomDirections = null;
    saveReadingPrefs();
    await applyReadingSetting(() => {});
    broadcastControl(name, value);
}

// Show or hide names or directions, keeping the line on the guide and, on the
// device that chose it, the words a minute (it tells the room the new speed)
async function applyReadingSetting(change) {
    const remote = isRemoteUpdate;
    const wpm = speedWpm();
    change();
    showReadingSettings();
    await redrawKeepingPlace();
    if (!remote && wpm > 0) updateSpeed(speedForWpm(wpm));
    else showSpeed();
}

// Initialize on load
document.addEventListener('DOMContentLoaded', async () => {
    if (pairingCode && !(await completePairing(pairingCode))) {
        return;
    }
    setupControls();
    setupDisplayMode();
    loadUserPreferences();
    setupMirror();
    await loadDialogue();
    setupKeyboardShortcuts();
    setupManualScrolling();
    setupMouseHiding();
    connectWebSocket();
});

// The saved display token for this storyboard, unless it has expired
function readDisplayToken() {
    try {
        const saved = JSON.parse(localStorage.getItem(DISPLAY_TOKEN_KEY));
        if (saved && saved.expiresAt > Date.now()) {
            return saved.token;
        }
        localStorage.removeItem(DISPLAY_TOKEN_KEY);
    } catch (e) {
        // Missing or unreadable: no display token
    }
    return null;
}

// Paired phones use their display token; everyone else their login
function teleprompterToken() {
    return displayToken || getAuthToken();
}

function teleprompterRequest(endpoint) {
    return apiRequest(endpoint, { headers: { Authorization: `Bearer ${teleprompterToken()}` } });
}

// Swap a scanned pairing code for a display token. Returns false (and says so
// on screen) when the code is used up or expired.
async function completePairing(code) {
    const url = new URL(window.location.href);
    url.searchParams.delete('pair');
    // A used code cannot be exchanged again, so never reload with it
    window.history.replaceState(null, '', url.toString());

    try {
        const response = await fetch('/api/teleprompter/pair', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ code })
        });
        if (!response.ok) {
            throw new Error(`Pairing refused (${response.status})`);
        }
        const data = await response.json();
        displayToken = data.access_token;
        localStorage.setItem(DISPLAY_TOKEN_KEY, JSON.stringify({
            token: displayToken,
            expiresAt: Date.now() + data.expires_in * 1000
        }));
        return true;
    } catch (error) {
        console.error('Pairing failed:', error);
        if (!displayToken && !getAuthToken()) {
            document.getElementById('teleprompter-content').innerHTML = `
                <div class="dialogue-line">
                    <div class="dialogue-text">This pairing code has expired or was already used. Scan a new QR code from the laptop.</div>
                </div>
            `;
            return false;
        }
        // Already signed in or paired before: carry on with that
        return true;
    }
}

// Show a QR code the phone can scan to open this script in display mode
async function showPairingCode() {
    const modal = document.getElementById('pair-modal');
    const qrEl = document.getElementById('pair-qr');
    const linkEl = document.getElementById('pair-link');
    qrEl.innerHTML = '';
    linkEl.textContent = 'Making a pairing code…';
    linkEl.removeAttribute('href');
    modal.classList.add('visible');

    try {
        const pairing = await apiRequest(`/api/storyboards/${storyboardId}/teleprompter/pairing`, { method: 'POST' });
        const url = pairing.absolute_url;
        qrEl.innerHTML = pairing.qr_svg;
        linkEl.textContent = url;
        linkEl.href = url;
        const minutes = Math.round((new Date(pairing.expires_at) - Date.now()) / 60000);
        document.getElementById('pair-expiry').textContent = `Works once, for ${minutes} minutes.`;
    } catch (error) {
        console.error('Could not create a pairing code:', error);
        linkEl.textContent = `Could not create a pairing code: ${error.message}`;
    }
}

function hidePairingCode() {
    document.getElementById('pair-modal').classList.remove('visible');
}

// Load dialogue from storyboard. keepShotId keeps a single-shot view on that
// shot even when shots were added or removed before it.
async function loadDialogue(keepShotId = null) {
    try {
        const response = await teleprompterRequest(`/api/storyboards/${storyboardId}/cards/hierarchy`);
        const scenes = response.scenes || [];
        if (Number.isFinite(response.words_per_minute)) profileWpm = response.words_per_minute;

        if (scenes.length === 0) {
            document.getElementById('teleprompter-content').innerHTML = `
                <div class="dialogue-line">
                    <div class="dialogue-text">No dialogue found in this project.</div>
                </div>
            `;
            return;
        }

        // Collect all shots for the dropdown
        allShots = [];
        for (const scene of scenes) {
            for (const shot of (scene.shots || [])) {
                allShots.push({
                    id: shot.id,
                    sceneId: scene.id,
                    title: shot.title || `Shot ${allShots.length + 1}`,
                    sceneTitle: scene.title || 'Untitled Scene',
                    markdown_content: shot.markdown_content || ''
                });
            }
        }

        if (keepShotId !== null) {
            selectedShotIndex = allShots.findIndex(shot => shot.id === keepShotId);
        }

        // Populate shot selector dropdown
        populateShotSelector();

        // Render content for selected shot (or all)
        await renderContent(scenes);

        // A first visit reads at this person's own speed
        if (!savedSpeed) {
            savedSpeed = true;
            const wpm = readingPrefs.wpm || profileWpm;
            scrollSpeed = speedForWpm(clampWpm(wpm));
            showSpeed();
        }

    } catch (error) {
        console.error('Failed to load dialogue:', error);
        document.getElementById('teleprompter-content').innerHTML = `
            <div class="dialogue-line">
                <div class="dialogue-text dialogue-error">Couldn't load the script. Check your connection and reload the page.</div>
            </div>
        `;
    }
}

// Populate the shot selector dropdown
function populateShotSelector() {
    const selector = document.getElementById('shot-selector');
    selector.innerHTML = '<option value="all">All shots</option>';

    allShots.forEach((shot, index) => {
        const option = document.createElement('option');
        option.value = index;
        option.textContent = shot.title;
        selector.appendChild(option);
    });

    // Restore selected shot if saved
    if (selectedShotIndex >= 0 && selectedShotIndex < allShots.length) {
        selector.value = selectedShotIndex;
    }

    updateNavButtons();
}

// Update prev/next button states
function updateNavButtons() {
    const prevBtn = document.getElementById('btn-prev-shot');
    const nextBtn = document.getElementById('btn-next-shot');

    prevBtn.disabled = selectedShotIndex <= 0;
    nextBtn.disabled = selectedShotIndex < 0 || selectedShotIndex >= allShots.length - 1;
}

// Render content based on selected shot
async function renderContent(scenes = null) {
    // If scenes not provided, fetch them
    if (!scenes) {
        try {
            const response = await teleprompterRequest(`/api/storyboards/${storyboardId}/cards/hierarchy`);
            scenes = response.scenes || [];
        } catch (error) {
            console.error('Failed to reload:', error);
            return;
        }
    }

    let html = '';
    renderedCardOrder = [];
    lastScenes = scenes;
    readsPlainText = scriptReadsPlainText(scenes);
    speakerCount = countSpeakers(scenes);
    showReadingSettings();
    sectionOfCard = new Map();
    shownSection = null;
    const headingClass = showNames() ? 'scene-heading' : 'scene-heading is-quiet';

    if (selectedShotIndex < 0) {
        // Show all shots
        for (const scene of scenes) {
            renderedCardOrder.push(scene.id, ...(scene.shots || []).map(shot => shot.id));
            [scene, ...(scene.shots || [])].forEach(card => sectionOfCard.set(card.id, scene.title || ''));
            if (scene.title) {
                html += `<div class="${headingClass}"${cueAttributes(scene.id, HEADING_LINE)}>${escapeHtml(scene.title)}</div>`;
            }

            if (scene.markdown_content) {
                html += extractDialogueHTML(scene.markdown_content, scene.id);
            }

            for (const shot of (scene.shots || [])) {
                if (shot.markdown_content) {
                    html += extractDialogueHTML(shot.markdown_content, shot.id);
                }
            }
        }
    } else {
        // Show only selected shot
        const shot = allShots[selectedShotIndex];
        if (shot) {
            renderedCardOrder.push(shot.id);
            sectionOfCard.set(shot.id, `${shot.sceneTitle} - ${shot.title}`);
            html += `<div class="${headingClass}"${cueAttributes(shot.id, HEADING_LINE)}>${escapeHtml(shot.sceneTitle)} - ${escapeHtml(shot.title)}</div>`;
            if (shot.markdown_content) {
                html += extractDialogueHTML(shot.markdown_content, shot.id);
            }
        }
    }

    if (!html.trim()) {
        html = `
            <div class="dialogue-line">
                <div class="dialogue-text">No dialogue in this shot.</div>
            </div>
        `;
    }

    document.getElementById('teleprompter-content').innerHTML = html;

    // Reset scroll position when changing shots
    setScrollPosition(0);
    showSpeed();
}

// Select a specific shot
function selectShot(value) {
    selectedShotIndex = value === 'all' ? -1 : parseInt(value);
    updateNavButtons();
    renderContent();
    saveUserPreferences();
    broadcastControl('shot', value);
}

// Go to previous shot
function prevShot() {
    if (selectedShotIndex > 0) {
        selectedShotIndex--;
        document.getElementById('shot-selector').value = selectedShotIndex;
        updateNavButtons();
        renderContent();
        saveUserPreferences();
        broadcastControl('shot', selectedShotIndex);
    } else if (selectedShotIndex < 0 && allShots.length > 0) {
        // From "all" go to last shot
        selectedShotIndex = allShots.length - 1;
        document.getElementById('shot-selector').value = selectedShotIndex;
        updateNavButtons();
        renderContent();
        saveUserPreferences();
        broadcastControl('shot', selectedShotIndex);
    }
}

// Go to next shot
function nextShot() {
    if (selectedShotIndex < allShots.length - 1) {
        selectedShotIndex++;
        document.getElementById('shot-selector').value = selectedShotIndex;
        updateNavButtons();
        renderContent();
        saveUserPreferences();
        broadcastControl('shot', selectedShotIndex);
    }
}

// data-* attributes tying a rendered element to a line of a card's markdown,
// so the teleprompter can report where the reader is up to
function cueAttributes(cardId, line) {
    if (cardId === undefined || cardId === null) return '';
    return ` data-card-id="${Number(cardId)}" data-line="${line}"`;
}

// "// Slide: What you need" (issue 449): the slide that is up from that line.
// The prompter shows it as a quiet marker with the slide's title, never as words to read.
const PROMPTER_SLIDE_CUE = /^\/\/\s*slide\s*:\s*(.+)$/i;

function slideCueTitle(trimmed) {
    return trimmed.match(PROMPTER_SLIDE_CUE)?.[1]?.trim() || null;
}

function slideMarkerHTML(title, inline = false) {
    const tag = inline ? 'span' : 'div';
    return `<${tag} class="prompter-slide${inline ? ' prompter-slide-inline' : ''}" aria-label="Slide: ${escapeHtml(title)}">`
        + `<i class="bi bi-easel" aria-hidden="true"></i> ${escapeHtml(title)}</${tag}>`;
}

// A line of speech, or a slide marker that sits among the words
function spokenSpanHTML(item, cardId) {
    if (item.slide) return slideMarkerHTML(item.slide, true);
    return `<span${cueAttributes(cardId, item.line)}>${escapeHtml(item.text)}</span>`;
}

// Extract dialogue from markdown content. With a cardId, each rendered line
// remembers which line of that card's markdown it came from.
function extractDialogueHTML(markdown, cardId = null) {
    if (!markdown) return '';
    if (readsPlainText) return extractNarrationHTML(markdown, cardId);

    const lines = markdown.split('\n');
    const names = showNames();
    const directions = showDirections();
    let html = '';
    let currentCharacter = null;
    let currentCharacterLine = null;
    let currentParenthetical = null;
    let dialogueLines = []; // {text, line}

    function flushDialogue() {
        if (currentCharacter && dialogueLines.length > 0) {
            html += `<div class="dialogue-line">`;
            if (names) {
                html += `<div class="character-name"${cueAttributes(cardId, currentCharacterLine)}>${escapeHtml(currentCharacter)}</div>`;
            }
            if (currentParenthetical && (names || directions)) {
                html += `<div class="parenthetical">(${escapeHtml(currentParenthetical)})</div>`;
            }
            const spans = dialogueLines.map(item => spokenSpanHTML(item, cardId));
            html += `<div class="dialogue-text">${spans.join(' ')}</div>`;
            html += `</div>`;
        }
        currentCharacter = null;
        currentCharacterLine = null;
        currentParenthetical = null;
        dialogueLines = [];
    }

    lines.forEach((line, lineIndex) => {
        const trimmed = line.trim();

        // With directions shown, a blank line ends what a character says (the
        // md2script rule), so the action after it reads as a direction
        if (!trimmed && directions && currentCharacter) {
            flushDialogue();
            return;
        }

        const slide = trimmed.startsWith('//') ? slideCueTitle(trimmed) : null;
        if (slide) {
            if (currentCharacter) dialogueLines.push({ slide });
            else html += slideMarkerHTML(slide);
            return;
        }

        // Skip comments and empty lines
        if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('>')) {
            return;
        }

        // Skip scene headers and shot markers
        if (trimmed.startsWith('###') || trimmed.startsWith('!') || trimmed.startsWith('>>')) {
            flushDialogue();
            return;
        }

        // Character cue (@CHARACTER)
        if (trimmed.startsWith('@')) {
            flushDialogue();
            currentCharacter = trimmed.substring(1).trim();
            currentCharacterLine = lineIndex;
            return;
        }

        // Parenthetical (text in parentheses at start); outside a speech it is a direction
        if (trimmed.startsWith('(') && trimmed.endsWith(')') && (currentCharacter || !directions)) {
            currentParenthetical = trimmed.slice(1, -1);
            return;
        }

        // Dialogue line (if we have a character)
        if (currentCharacter) {
            dialogueLines.push({ text: trimmed, line: lineIndex });
        } else if (directions) {
            html += directionHTML(trimmed, cardId, lineIndex);
        }
    });

    // Flush remaining dialogue
    flushDialogue();

    return html;
}

function hasCharacterCue(markdown) {
    return (markdown || '').split('\n').some(line => /^@\S/.test(line.trim()));
}

// A script with no character cues anywhere is read as plain text (issue #323);
// one with cues shows only what the characters say
let readsPlainText = false;
function scriptReadsPlainText(scenes) {
    return !scenes.some(scene => hasCharacterCue(scene.markdown_content)
        || (scene.shots || []).some(shot => hasCharacterCue(shot.markdown_content)));
}

// Lines that are directions, not words to say: headings, markers, comments,
// lists and bracketed asides
function isDirectionLine(trimmed) {
    return /^(#|!|>|\/\/|[-*+]\s|\d+[.)]\s)/.test(trimmed) || (trimmed.startsWith('(') && trimmed.endsWith(')'));
}

// What to do rather than say, small and dimmed (issue 333)
function directionHTML(text, cardId, line) {
    return `<div class="direction"${cueAttributes(cardId, line)}>${escapeHtml(text)}</div>`;
}

// Directions in a script with no cues: lists and bracketed asides (headings,
// shot lines and comments are never read out)
function isReadableDirection(trimmed) {
    return !/^(#|!|>|\/\/)/.test(trimmed);
}

// A shot written without character cues is read as it stands: each paragraph
// of plain text is a line to say (issue #323)
function extractNarrationHTML(markdown, cardId = null) {
    let html = '';
    let paragraph = []; // {text, line}
    const flush = () => {
        if (paragraph.length) {
            const spans = paragraph.map(item => spokenSpanHTML(item, cardId));
            html += `<div class="dialogue-line"><div class="dialogue-text">${spans.join(' ')}</div></div>`;
        }
        paragraph = [];
    };
    const directions = showDirections();
    markdown.split('\n').forEach((line, lineIndex) => {
        const trimmed = line.trim();
        const slide = trimmed.startsWith('//') ? slideCueTitle(trimmed) : null;
        if (slide) {
            if (paragraph.length) paragraph.push({ slide });
            else html += slideMarkerHTML(slide);
        } else if (!trimmed) {
            flush();
        } else if (!isDirectionLine(trimmed)) {
            paragraph.push({ text: trimmed, line: lineIndex });
        } else if (directions && isReadableDirection(trimmed)) {
            flush();
            html += directionHTML(trimmed, cardId, lineIndex);
        }
    });
    flush();
    return html;
}

// Play/pause toggle
function togglePlay() {
    setPlaying(!isPlaying);
    broadcastControl('play', isPlaying);
}

// Start or stop playback on this device only
function setPlaying(playing) {
    isPlaying = playing;
    const btn = document.getElementById('btn-play');

    btn.classList.toggle('playing', isPlaying);
    btn.title = isPlaying ? 'Pause (Space)' : 'Play (Space)';
    btn.querySelector('.bi').className = isPlaying ? 'bi bi-pause-fill' : 'bi bi-play-fill';
    btn.querySelector('span').textContent = isPlaying ? 'Pause' : 'Play';

    if (isPlaying) {
        startScrolling();
        scheduleHideControls();
        requestWakeLock();
    } else {
        stopScrolling();
        releaseWakeLock();
    }
}

// Start auto-scrolling
function startScrolling() {
    lastTimestamp = null;
    animationId = requestAnimationFrame(scrollStep);
}

// Stop auto-scrolling
function stopScrolling() {
    if (animationId) {
        cancelAnimationFrame(animationId);
        animationId = null;
    }
}

// Scroll animation step
function scrollStep(timestamp) {
    if (!isPlaying) return;

    if (lastTimestamp === null) {
        lastTimestamp = timestamp;
    }

    const delta = (timestamp - lastTimestamp) / 1000; // seconds
    lastTimestamp = timestamp;

    setScrollPosition(scrollPosition + scrollSpeed * delta);

    // Check if we've reached the end; only the driver tells the others to stop
    if (scrollPosition >= maxScrollPosition()) {
        if (isDriver) {
            togglePlay();
            reportReadThrough();
        } else {
            setPlaying(false);
        }
        return;
    }

    if (isDriver && !isDisplayMode && timestamp - lastPositionBroadcast >= POSITION_BROADCAST_MS) {
        lastPositionBroadcast = timestamp;
        sendControl('position', scrollPosition);
    }

    animationId = requestAnimationFrame(scrollStep);
}

// Jump by a number of virtual px (negative rewinds) and tell the other devices.
// Rewinding while playing pauses, so the reader can find their place.
function jumpBy(virtualDelta) {
    if (virtualDelta < 0 && isPlaying) {
        togglePlay();
    }
    setScrollPosition(scrollPosition + virtualDelta);
    lastTimestamp = null;
    broadcastControl('position', scrollPosition);
}

// Virtual px moved by one line of dialogue, and by half a screen
function lineStep() {
    return fontSize * 1.6;
}

function pageStep() {
    const container = document.getElementById('teleprompter-container');
    return (container.clientHeight / 2) / fitScale(container.clientWidth);
}

// Screen px for a wheel event, whatever unit the browser reports it in
function wheelPixels(event) {
    if (event.deltaMode === 1) return event.deltaY * lineStep();
    if (event.deltaMode === 2) return event.deltaY * pageStep() * 2;
    return event.deltaY;
}

// Gestures over the control bar or exit button belong to those controls
function isOnControls(target) {
    return Boolean(target.closest && target.closest('.controls-panel, .prompter-sheet'));
}

// Scroll wheel, trackpad and touch drag move through the script
function setupManualScrolling() {
    const toVirtual = (screenPx) =>
        screenPx / fitScale(document.getElementById('teleprompter-container').clientWidth);

    document.addEventListener('wheel', (e) => {
        if (isOnControls(e.target)) return;
        e.preventDefault();
        jumpBy(toVirtual(wheelPixels(e)));
    }, { passive: false });

    let lastTouchY = null;
    document.addEventListener('touchstart', (e) => {
        lastTouchY = isOnControls(e.target) ? null : e.touches[0].clientY;
    }, { passive: true });
    document.addEventListener('touchmove', (e) => {
        if (lastTouchY === null) return;
        e.preventDefault();
        const y = e.touches[0].clientY;
        // Dragging the text down brings earlier lines back, like a scroll view
        jumpBy(toVirtual(lastTouchY - y));
        lastTouchY = y;
    }, { passive: false });
    document.addEventListener('touchend', () => { lastTouchY = null; });
}

// Furthest position: the last line has passed the reading guide
function maxScrollPosition() {
    return document.getElementById('teleprompter-content').offsetHeight;
}

// Move the script to a virtual position (clamped to the script) and redraw
function setScrollPosition(position) {
    scrollPosition = Math.min(Math.max(position, 0), maxScrollPosition());
    layoutStage();
}

// Screen px per virtual px for a screen of this width
function fitScale(viewportWidth) {
    return Math.min(1, viewportWidth / VIRTUAL_WIDTH);
}

// CSS transform that shrinks the virtual column to fit narrow screens (wider
// screens show it at its natural size, centred) and puts the line at
// `position` under the reading guide. Mirroring flips it in place.
function stageTransform(viewportWidth, viewportHeight, position, mirrored) {
    const scale = fitScale(viewportWidth);
    const guideY = viewportHeight * READING_GUIDE_RATIO;
    const scaleX = mirrored ? -scale : scale;
    return `translateY(${guideY}px) scale(${scaleX}, ${scale}) translateY(${-position}px)`;
}

// Apply the current scale, position and mirroring to the script column
function layoutStage() {
    const container = document.getElementById('teleprompter-container');
    const content = document.getElementById('teleprompter-content');
    content.style.transform = stageTransform(
        container.clientWidth, container.clientHeight, scrollPosition, isMirrored
    );
    reportCue();
    showReadingTimes();
    showSection();
}

// The script line being read: the last tagged element that has reached the
// reading guide (the first one, before any has). The guide is the same
// position on every device, so they all agree on it. Elements run top to
// bottom, so a binary search keeps this cheap on every animation frame.
function cueAtReadingGuide() {
    const container = document.getElementById('teleprompter-container');
    const elements = document.querySelectorAll('#teleprompter-content [data-line]');
    if (elements.length === 0) return null;
    // A pixel of slack so a line just put on the guide counts as reached
    const guide = container.getBoundingClientRect().top + container.clientHeight * READING_GUIDE_RATIO + 1;
    let low = 0;
    let high = elements.length;
    while (low < high) {
        const mid = (low + high) >> 1;
        if (elements[mid].getBoundingClientRect().top > guide) {
            high = mid;
        } else {
            low = mid + 1;
        }
    }
    const el = elements[Math.max(low - 1, 0)];
    return { cardId: Number(el.dataset.cardId), line: Number(el.dataset.line) };
}

// The driving device tells the storyboard editor which line is on the reading
// guide, whenever that changes
function reportCue() {
    if (!isDriver || isSeeking) return;
    const cue = cueAtReadingGuide();
    if (!cue) return;
    if (lastCue && lastCue.cardId === cue.cardId && lastCue.line === cue.line) return;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    lastCue = cue;
    ws.send(JSON.stringify({ type: 'cue', card_id: cue.cardId, line: cue.line }));
}

// The rendered element for a line of a card's markdown: the last tagged line at
// or before it (the heading counts as line -1), else the card's first one.
// A card with nothing rendered falls through to the next card that has some.
function elementForCue(cardId, line) {
    const start = renderedCardOrder.indexOf(cardId);
    if (start === -1) return null;
    for (let i = start; i < renderedCardOrder.length; i++) {
        const elements = [...document.querySelectorAll(
            `#teleprompter-content [data-card-id="${renderedCardOrder[i]}"]`
        )];
        if (elements.length === 0) continue;
        if (i > start) return elements[0];
        const atOrBefore = elements.filter(el => Number(el.dataset.line) <= line);
        return atOrBefore.length ? atOrBefore[atOrBefore.length - 1] : elements[0];
    }
    return null;
}

// Virtual position that puts an element at the top of the screen
function positionForElement(el) {
    const container = document.getElementById('teleprompter-container');
    const offset = el.getBoundingClientRect().top - container.getBoundingClientRect().top;
    return scrollPosition + offset / fitScale(container.clientWidth);
}

// Virtual position that puts an element on the reading guide. Unlike the top
// of the screen, this is the same on every device whatever its height, so
// devices sent to a line stay matched when one starts playing.
function positionAtReadingGuide(el) {
    const container = document.getElementById('teleprompter-container');
    const guideY = container.clientHeight * READING_GUIDE_RATIO;
    const offset = el.getBoundingClientRect().top - container.getBoundingClientRect().top - guideY;
    return scrollPosition + offset / fitScale(container.clientWidth);
}

// Index in allShots of a shot card, or of a scene card's first shot; -1 if none
function shotIndexForCard(cardId) {
    const shotIndex = allShots.findIndex(shot => shot.id === cardId);
    return shotIndex !== -1 ? shotIndex : allShots.findIndex(shot => shot.sceneId === cardId);
}

// Show one shot on this device only. Every device gets the same seek and
// switches for itself, so nothing is broadcast.
async function showShotLocally(index) {
    selectedShotIndex = index;
    document.getElementById('shot-selector').value = index;
    updateNavButtons();
    saveUserPreferences();
    await renderContent();
}

let seekGeneration = 0; // a newer seek supersedes one still loading

// An editor save changes many cards at once; reload once they have settled
const SCRIPT_RELOAD_DELAY_MS = 400;
let scriptReloadTimeout = null;

function scheduleScriptReload() {
    clearTimeout(scriptReloadTimeout);
    scriptReloadTimeout = setTimeout(reloadScriptKeepingPlace, SCRIPT_RELOAD_DELAY_MS);
}

// Show the edited script without losing the reader's place: the line on the
// reading guide stays there (and playing carries on from it). This device
// does it for itself, so nothing is reported or broadcast.
async function reloadScriptKeepingPlace() {
    const cue = cueAtReadingGuide();
    const anchor = cue && elementForCue(cue.cardId, cue.line);
    const offsetFromAnchor = anchor ? scrollPosition - positionForElement(anchor) : 0;
    const shownShotId = selectedShotIndex >= 0 ? allShots[selectedShotIndex]?.id ?? null : null;
    const generation = ++seekGeneration;

    // The reload shows the script from the top on the way; not reported
    isSeeking = true;
    try {
        await loadDialogue(shownShotId);
    } finally {
        if (generation === seekGeneration) isSeeking = false;
    }
    if (generation !== seekGeneration) return;

    const el = cue && elementForCue(cue.cardId, cue.line);
    if (el) {
        isSeeking = true;
        setScrollPosition(positionForElement(el) + offsetFromAnchor);
        isSeeking = false;
        lastTimestamp = null;
        lastCue = cueAtReadingGuide();
    }
    sharePlace(null);
}

// Tell the room where this device moved to by itself, so a device that joins
// later shows the same shot and line rather than the last ones broadcast.
// Every device in the room makes the same move, so this is not broadcast.
// After a seek it sends the cue too, so a device joining later seeks to the
// same line (on its reading guide) as well.
function sharePlace(cue) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({
        type: 'place',
        shot: selectedShotIndex < 0 ? 'all' : selectedShotIndex,
        position: scrollPosition,
        cue: cue
    }));
}

// The storyboard page moved its playhead: bring that line to the reading
// guide, which puts every device at the same position. Every device does this
// for itself, and none reports it back, since
// the page already shows that line. A card this device has not loaded (the
// script was edited since) reloads the script; a card outside the shot on
// screen switches to its shot.
async function seekToCue(cardId, line) {
    const generation = ++seekGeneration;
    // Switching shots shows the new one from the top on the way; that is not
    // where the reader is going, so it is not reported
    isSeeking = true;
    try {
        if (!renderedCardOrder.includes(cardId) && shotIndexForCard(cardId) === -1) {
            await loadDialogue();
        }
        if (!renderedCardOrder.includes(cardId) && selectedShotIndex >= 0) {
            const shotIndex = shotIndexForCard(cardId);
            if (shotIndex !== -1) await showShotLocally(shotIndex);
        }
    } finally {
        if (generation === seekGeneration) isSeeking = false;
    }
    if (generation !== seekGeneration) return;

    const el = elementForCue(cardId, line) || elementForCue(allShots[selectedShotIndex]?.id, HEADING_LINE);
    if (!el) return;
    isSeeking = true;
    setScrollPosition(positionAtReadingGuide(el));
    isSeeking = false;
    lastTimestamp = null; // keep playing from here on the next frame
    lastCue = cueAtReadingGuide();
    sharePlace({ card_id: cardId, line });
}

window.addEventListener('resize', layoutStage);

// Restart from beginning
function restart() {
    setScrollPosition(0);
    broadcastControl('restart', true);
    if (!isPlaying) {
        togglePlay();
    }
}

// A slider's value as the reader sees it: speed in words a minute, size in pixels
function speedText(speed) {
    return `${speedWpm(speed)} wpm`;
}

function fontSizeText(size) {
    return `${size} px`;
}

function showSpeed() {
    document.getElementById('speed-slider').value = clampWpm(speedWpm());
    document.getElementById('speed-value').textContent = speedText(scrollSpeed);
    shownTimes = '';
    showReadingTimes();
}

function showFontSize() {
    document.getElementById('font-slider').value = fontSize;
    document.getElementById('font-value').textContent = fontSizeText(fontSize);
    document.documentElement.style.setProperty('--font-size', fontSize);
}

// Update scroll speed
function updateSpeed(value) {
    scrollSpeed = Number(value);
    showSpeed();
    saveUserPreferences();
    broadcastControl('speed', scrollSpeed);
}

// Update font size
function updateFontSize(value) {
    keepWordsPerMinute(() => {
        fontSize = parseInt(value);
        showFontSize();
        saveUserPreferences();
        broadcastControl('fontSize', fontSize);
    });
}

// Save user preferences to localStorage
function saveUserPreferences() {
    const prefs = {
        scrollSpeed: scrollSpeed,
        fontSize: fontSize,
        selectedShotIndex: selectedShotIndex,
        mirror: isMirrored,
        face: readingFace
    };
    try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch (e) {
        console.warn('Could not save preferences:', e);
    }
}

// This device's own saved mirror setting, if it has one
let savedMirror = null;

// Whether this device starts mirrored: ?mirror=1/0 wins, then its saved
// choice, then display devices mirrored and controllers not
function initialMirror(search, displayMode, saved) {
    const param = new URLSearchParams(search).get('mirror');
    if (param === '1' || param === '0') return param === '1';
    if (typeof saved === 'boolean') return saved;
    return displayMode;
}

function setupMirror() {
    setMirrored(initialMirror(window.location.search, isDisplayMode, savedMirror));
}

// Load user preferences from localStorage
function loadUserPreferences() {
    loadReadingPrefs();
    try {
        const saved = localStorage.getItem(PREFS_KEY);
        if (saved) {
            const prefs = JSON.parse(saved);

            if (prefs.scrollSpeed !== undefined) {
                scrollSpeed = prefs.scrollSpeed;
                savedSpeed = true;
                showSpeed();
            }

            if (prefs.fontSize !== undefined) {
                fontSize = prefs.fontSize;
                showFontSize();
            }

            if (prefs.selectedShotIndex !== undefined) {
                selectedShotIndex = prefs.selectedShotIndex;
            }

            if (typeof prefs.mirror === 'boolean') {
                savedMirror = prefs.mirror;
            }

            if (READING_FACES.includes(prefs.face)) {
                setReadingFace(prefs.face);
            }
        }
    } catch (e) {
        console.warn('Could not load preferences:', e);
    }
}

// A toggle that is on has the pressed style and says so to a screen reader
function setPressed(button, pressed) {
    if (!button) return;
    button.classList.toggle('active', pressed);
    button.setAttribute('aria-pressed', String(pressed));
}

// The reading face is this device's own choice: a serif or the app's sans
const READING_FACES = ['serif', 'sans'];
let readingFace = 'serif';

function setReadingFace(face) {
    readingFace = face;
    for (const name of READING_FACES) {
        document.body.classList.toggle(`face-${name}`, name === face);
    }
    for (const item of document.querySelectorAll('[data-face]')) {
        item.setAttribute('aria-pressed', String(item.dataset.face === face));
    }
    layoutStage();
}

function chooseReadingFace(face) {
    setReadingFace(face);
    saveUserPreferences();
}

// Mirror or unmirror this screen only; other devices keep their own setting
function setMirrored(mirrored) {
    isMirrored = mirrored;
    document.getElementById('teleprompter-content').classList.toggle('mirrored', mirrored);
    document.getElementById('prompter-section')?.classList.toggle('mirrored', mirrored);
    for (const id of ['btn-mirror', 'btn-display-mirror']) {
        setPressed(document.getElementById(id), mirrored);
    }
    layoutStage();
}

function toggleMirror() {
    setMirrored(!isMirrored);
    saveUserPreferences();
}

// From the controller: flip every paired display-mode device
function toggleDisplaysMirror() {
    displaysMirrored = !displaysMirrored;
    setPressed(document.getElementById('btn-mirror-displays'), displaysMirrored);
    sendControl('display_mirror', displaysMirrored);
}

// Toggle fullscreen
function toggleFullscreen() {
    if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen();
    } else {
        document.exitFullscreen();
    }
}

// Show controls panel
function showControls() {
    document.getElementById('controls-panel').classList.add('visible');
    document.body.classList.add('show-cursor');
}

// The More menu: the reading typeface, display mode and pairing
function setMoreMenuOpen(open) {
    document.getElementById('more-menu').hidden = !open;
    document.getElementById('btn-more').setAttribute('aria-expanded', String(open));
}

function isMoreMenuOpen() {
    return !document.getElementById('more-menu').hidden;
}

// A sheet covers the script: Pair a phone or Keyboard shortcuts
function openSheet() {
    return document.querySelector('.prompter-sheet.visible');
}

function setShortcutsOpen(open) {
    document.getElementById('shortcuts-sheet').classList.toggle('visible', open);
    if (open) document.getElementById('btn-shortcuts-close').focus();
}

// Every control is wired here; the page has no inline handlers
function setupControls() {
    const on = (id, handler, type = 'click') => document.getElementById(id).addEventListener(type, handler);
    on('shot-selector', (e) => selectShot(e.target.value), 'change');
    on('btn-prev-shot', prevShot);
    on('btn-next-shot', nextShot);
    on('btn-play', togglePlay);
    on('btn-restart', restart);
    on('speed-slider', (e) => updateSpeedWpm(e.target.value), 'input');
    on('btn-names', () => chooseReadingSetting('names', !showNames()));
    on('btn-directions', () => chooseReadingSetting('directions', !showDirections()));
    on('font-slider', (e) => updateFontSize(e.target.value), 'input');
    on('btn-mirror', toggleMirror);
    on('btn-display-mirror', toggleMirror);
    on('btn-mirror-displays', toggleDisplaysMirror);
    on('btn-fullscreen', toggleFullscreen);
    on('btn-show-controls', () => setDisplayMode(false));
    on('btn-display', () => setDisplayMode(true));
    on('btn-pair', () => { setMoreMenuOpen(false); showPairingCode(); });
    on('btn-pair-close', hidePairingCode);
    on('btn-shortcuts', () => setShortcutsOpen(true));
    on('btn-shortcuts-close', () => setShortcutsOpen(false));
    on('btn-more', () => setMoreMenuOpen(!isMoreMenuOpen()));
    for (const item of document.querySelectorAll('[data-face]')) {
        item.addEventListener('click', () => chooseReadingFace(item.dataset.face));
    }
    // A click on the dimmed surround closes a sheet; a click elsewhere closes the menu
    for (const sheet of document.querySelectorAll('.prompter-sheet')) {
        sheet.addEventListener('click', (e) => {
            if (e.target === sheet) sheet.classList.remove('visible');
        });
    }
    document.addEventListener('click', (e) => {
        if (!e.target.closest('.prompter-menu-anchor')) setMoreMenuOpen(false);
    });
}

// Hide controls panel
function hideControls() {
    // The bar stays while its menu or a sheet is open
    if (isPlaying && !isMoreMenuOpen() && !openSheet()) {
        document.getElementById('controls-panel').classList.remove('visible');
        document.body.classList.remove('show-cursor');
    }
}

// The bar fades a few seconds into play and returns when the reader moves
// the mouse, clicks or presses a key
const CONTROLS_FADE_MS = 3000;

function scheduleHideControls() {
    clearTimeout(mouseTimeout);
    mouseTimeout = setTimeout(hideControls, CONTROLS_FADE_MS);
}

function setupMouseHiding() {
    if (isDisplayMode) return;
    for (const type of ['mousemove', 'click', 'keydown']) {
        document.addEventListener(type, () => {
            showControls();
            scheduleHideControls();
        });
    }
}

// Setup keyboard shortcuts
function setupKeyboardShortcuts() {
    document.addEventListener('keydown', (e) => {
        // The display is driven by the controller; only Esc works on it
        if (isDisplayMode && e.key !== 'Escape') return;
        // Esc closes the menu or a sheet before it leaves the page, and the
        // other keys wait until the sheet is closed
        if (isMoreMenuOpen() || openSheet()) {
            if (e.key === 'Escape') {
                setMoreMenuOpen(false);
                openSheet()?.classList.remove('visible');
            }
            if (e.key === 'Escape' || openSheet()) return;
        }
        // A key pressed with Ctrl or Cmd belongs to the browser
        if (e.ctrlKey || e.metaKey) return;
        switch (e.key) {
            case '?':
                setShortcutsOpen(true);
                showControls();
                break;
            case ' ':
                e.preventDefault();
                togglePlay();
                break;
            case 'm':
            case 'M':
                toggleMirror();
                break;
            case 'f':
            case 'F':
                toggleFullscreen();
                break;
            case 'r':
            case 'R':
                restart();
                break;
            case 'PageUp':
                e.preventDefault();
                jumpBy(-pageStep());
                break;
            case 'PageDown':
                e.preventDefault();
                jumpBy(pageStep());
                break;
            case 'ArrowUp':
                e.preventDefault();
                if (e.shiftKey) {
                    jumpBy(-lineStep());
                    break;
                }
                updateSpeedWpm(speedWpm() + 10);
                showControls();
                break;
            case 'ArrowDown':
                e.preventDefault();
                if (e.shiftKey) {
                    jumpBy(lineStep());
                    break;
                }
                updateSpeedWpm(speedWpm() - 10);
                showControls();
                break;
            case '+':
            case '=':
                updateFontSize(Math.min(120, fontSize + 4));
                showControls();
                break;
            case '-':
            case '_':
                updateFontSize(Math.max(24, fontSize - 4));
                showControls();
                break;
            case 'Escape':
                window.location.href = `/storyboards/${storyboardId}`;
                break;
            case 'ArrowLeft':
                if (!e.shiftKey) {
                    e.preventDefault();
                    prevShot();
                    showControls();
                }
                break;
            case 'ArrowRight':
                if (!e.shiftKey) {
                    e.preventDefault();
                    nextShot();
                    showControls();
                }
                break;
            case 'a':
            case 'A':
                // Show all shots
                selectedShotIndex = -1;
                document.getElementById('shot-selector').value = 'all';
                updateNavButtons();
                renderContent();
                saveUserPreferences();
                broadcastControl('shot', 'all');
                showControls();
                break;
        }
    });
}

// WebSocket connection for remote control sync
function connectWebSocket() {
    const token = teleprompterToken();
    if (!token) {
        console.warn('No auth token for WebSocket');
        return;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws/teleprompter/${storyboardId}?token=${token}`;

    try {
        ws = new WebSocket(wsUrl);

        ws.onopen = () => {
            console.log('Teleprompter WebSocket connected');
            lastCue = null;
            updateConnectionIndicator(1, true);
        };

        ws.onmessage = (event) => {
            const data = JSON.parse(event.data);
            handleWebSocketMessage(data);
        };

        ws.onclose = (event) => {
            console.log('Teleprompter WebSocket closed', event.code, event.reason);
            const refusal = wsRefusalReason(event.code);
            if (refusal) {
                showConnectionRefused(refusal);
                return;
            }
            updateConnectionIndicator(0, false);
            // Attempt reconnect after 3 seconds
            wsReconnectTimeout = setTimeout(connectWebSocket, 3000);
        };

        ws.onerror = (error) => {
            console.error('Teleprompter WebSocket error:', error);
        };
    } catch (e) {
        console.error('Failed to create WebSocket:', e);
    }
}

// Handle incoming WebSocket messages
function handleWebSocketMessage(data) {
    if (data.type === 'connection_count') {
        updateConnectionIndicator(data.count, true);
    } else if (data.type === 'teleprompter_state') {
        applyTeleprompterState(data.state, data.seek);
    } else if (data.type === 'teleprompter_control') {
        if (data.control === 'position' && Date.now() - lastLocalActionAt < STALE_POSITION_MS) {
            return;
        }
        // Apply remote control change; the sender now drives the clock
        isDriver = false;
        isRemoteUpdate = true;
        applyRemoteControl(data.control, data.value);
        isRemoteUpdate = false;
    } else if (data.type === 'teleprompter_seek') {
        seekToCue(data.cue.card_id, data.cue.line);
    } else if (data.type === 'script_changed') {
        scheduleScriptReload();
    } else if (data.type === 'pong') {
        // Connection alive
    }
}

// Apply a control change from a remote client
function applyRemoteControl(control, value) {
    switch (control) {
        case 'speed':
            scrollSpeed = Number(value);
            showSpeed();
            break;
        case 'names':
            return applyReadingSetting(() => { roomNames = typeof value === 'boolean' ? value : null; });
        case 'directions':
            return applyReadingSetting(() => { roomDirections = typeof value === 'boolean' ? value : null; });
        case 'fontSize':
            fontSize = parseInt(value);
            showFontSize();
            break;
        case 'shot':
            selectedShotIndex = value === 'all' ? -1 : parseInt(value);
            document.getElementById('shot-selector').value = value;
            updateNavButtons();
            return renderContent();
        case 'play':
            if (value && !isPlaying) {
                togglePlay();
            } else if (!value && isPlaying) {
                togglePlay();
            }
            break;
        case 'position':
            setScrollPosition(Number(value));
            lastTimestamp = null; // continue playing from here on the next frame
            break;
        case 'restart':
            setScrollPosition(0);
            break;
        case 'seek':
            return seekToCue(value.card_id, value.line);
        case 'display_mirror':
            if (isDisplayMode && value !== isMirrored) {
                toggleMirror();
            }
            break;
    }
}

// Catch up with a room joined late, or seed a new room with this device's
// preferences. A new room starts at the line picked on the storyboard page
// while no teleprompter was open, if there is one.
async function applyTeleprompterState(state, seek = null) {
    if (!state || Object.keys(state).length === 0) {
        seedRoomState(!seek);
        if (seek) await seekToCue(seek.card_id, seek.line);
        return;
    }
    // Someone else is already here and driving
    isDriver = false;
    for (const control of SNAPSHOT_ORDER) {
        if (!(control in state)) continue;
        isRemoteUpdate = true;
        const pending = applyRemoteControl(control, state[control]);
        isRemoteUpdate = false;
        await pending;
    }
    saveUserPreferences();
}

// The first device in a room shares its saved preferences as the room's state
function seedRoomState(report = true) {
    sendControl('names', showNames());
    sendControl('directions', showDirections());
    sendControl('speed', scrollSpeed);
    sendControl('fontSize', fontSize);
    sendControl('shot', selectedShotIndex < 0 ? 'all' : selectedShotIndex);
    if (report) reportCue();
}

// Switch this device between display mode and the full controller
function setDisplayMode(enabled) {
    const url = new URL(window.location.href);
    if (enabled) {
        url.searchParams.set('mode', 'display');
    } else {
        url.searchParams.delete('mode');
    }
    window.location.href = url.toString();
}

function setupDisplayMode() {
    if (!isDisplayMode) return;
    document.body.classList.add('display-mode');
    document.body.classList.remove('show-cursor');
    document.addEventListener('click', revealDisplayOverlay);
    document.addEventListener('visibilitychange', () => {
        // The browser drops the wake lock when the page is hidden
        if (document.visibilityState === 'visible' && isPlaying) {
            requestWakeLock();
        }
    });
}

// A tap shows the Exit and Controls buttons for a few seconds
function revealDisplayOverlay() {
    document.body.classList.add('overlay-revealed');
    clearTimeout(displayOverlayTimeout);
    displayOverlayTimeout = setTimeout(() => {
        document.body.classList.remove('overlay-revealed');
    }, DISPLAY_OVERLAY_MS);
}

// Keep the display's screen awake while playing, where the Wake Lock API exists
async function requestWakeLock() {
    if (!isDisplayMode || !navigator.wakeLock) return;
    try {
        wakeLock = await navigator.wakeLock.request('screen');
    } catch (e) {
        console.warn('Screen wake lock unavailable:', e);
    }
}

function releaseWakeLock() {
    if (!wakeLock) return;
    wakeLock.release().catch(() => {});
    wakeLock = null;
}

// Broadcast a control change the user made on this device, which makes it the driver
function broadcastControl(control, value) {
    if (isRemoteUpdate) {
        return;
    }
    if (!isDriver) {
        lastCue = null; // report afresh as the new driver
    }
    isDriver = true;
    lastLocalActionAt = Date.now();
    sendControl(control, value);
}

// Reading to the end completes the project's read-through step (issue #198).
// Once per visit, from the signed-in driver only; a viewer's refusal is ignored.
let readThroughReported = false;
function reportReadThrough() {
    if (readThroughReported || isDisplayMode) return;
    readThroughReported = true;
    apiRequest(`/api/storyboards/${storyboardId}/steps/read-through`, { method: 'POST' }).catch(() => {});
}

// Send a control message to the other devices, if connected
function sendControl(control, value) {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
        return;
    }
    ws.send(JSON.stringify({
        type: 'control',
        control: control,
        value: value
    }));
}

// Update the connection indicator
function updateConnectionIndicator(count, connected) {
    const indicator = document.getElementById('connection-indicator');
    const countEl = document.getElementById('connection-count');

    countEl.textContent = count;

    if (connected && count > 1) {
        indicator.classList.add('connected');
        indicator.title = `${count} devices connected`;
    } else {
        indicator.classList.remove('connected');
        indicator.title = connected ? 'Connected' : 'Disconnected';
    }
}

// Show why the server refused the connection (no reconnect will follow)
function showConnectionRefused(reason) {
    const indicator = document.getElementById('connection-indicator');
    indicator.classList.remove('connected');
    indicator.classList.add('refused');
    indicator.title = reason;
    document.getElementById('connection-count').textContent = reason;
}

// Escape HTML
function escapeHtml(text) {
    // Escape quotes too: results are also interpolated into attribute values
    return String(text ?? '').replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
}

// Cleanup on page unload
window.addEventListener('beforeunload', () => {
    if (wsReconnectTimeout) {
        clearTimeout(wsReconnectTimeout);
    }
    if (ws) {
        ws.close();
    }
});
