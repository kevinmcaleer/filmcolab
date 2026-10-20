// Require authentication
if (!requireAuth()) {
    throw new Error('Not authenticated');
}

const storyboardId = Number(document.body.dataset.storyboardId);
let isPlaying = false;
let isMirrored = false;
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

// Initialize on load
document.addEventListener('DOMContentLoaded', async () => {
    layoutStage();
    loadUserPreferences();
    await loadDialogue();
    setupKeyboardShortcuts();
    setupMouseHiding();
    connectWebSocket();
});

// Load dialogue from storyboard
async function loadDialogue() {
    try {
        const response = await apiRequest(`/api/storyboards/${storyboardId}/cards/hierarchy`);
        const scenes = response.scenes || [];

        if (scenes.length === 0) {
            document.getElementById('teleprompter-content').innerHTML = `
                <div class="dialogue-line">
                    <div class="dialogue-text">No dialogue found in this storyboard.</div>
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
                    title: shot.title || `Shot ${allShots.length + 1}`,
                    sceneTitle: scene.title || 'Untitled Scene',
                    markdown_content: shot.markdown_content || ''
                });
            }
        }

        // Populate shot selector dropdown
        populateShotSelector();

        // Render content for selected shot (or all)
        renderContent(scenes);

    } catch (error) {
        console.error('Failed to load dialogue:', error);
        document.getElementById('teleprompter-content').innerHTML = `
            <div class="dialogue-line">
                <div class="dialogue-text" style="color: #ff6b6b;">Failed to load dialogue. Please try again.</div>
            </div>
        `;
    }
}

// Populate the shot selector dropdown
function populateShotSelector() {
    const selector = document.getElementById('shot-selector');
    selector.innerHTML = '<option value="all">All Shots</option>';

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

    if (selectedShotIndex <= 0) {
        prevBtn.style.opacity = '0.5';
        prevBtn.disabled = true;
    } else {
        prevBtn.style.opacity = '1';
        prevBtn.disabled = false;
    }

    if (selectedShotIndex < 0 || selectedShotIndex >= allShots.length - 1) {
        nextBtn.style.opacity = '0.5';
        nextBtn.disabled = true;
    } else {
        nextBtn.style.opacity = '1';
        nextBtn.disabled = false;
    }
}

// Render content based on selected shot
async function renderContent(scenes = null) {
    // If scenes not provided, fetch them
    if (!scenes) {
        try {
            const response = await apiRequest(`/api/storyboards/${storyboardId}/cards/hierarchy`);
            scenes = response.scenes || [];
        } catch (error) {
            console.error('Failed to reload:', error);
            return;
        }
    }

    let html = '';

    if (selectedShotIndex < 0) {
        // Show all shots
        for (const scene of scenes) {
            if (scene.title) {
                html += `<div class="scene-heading">${escapeHtml(scene.title)}</div>`;
            }

            if (scene.markdown_content) {
                html += extractDialogueHTML(scene.markdown_content);
            }

            for (const shot of (scene.shots || [])) {
                if (shot.markdown_content) {
                    html += extractDialogueHTML(shot.markdown_content);
                }
            }
        }
    } else {
        // Show only selected shot
        const shot = allShots[selectedShotIndex];
        if (shot) {
            html += `<div class="scene-heading">${escapeHtml(shot.sceneTitle)} - ${escapeHtml(shot.title)}</div>`;
            if (shot.markdown_content) {
                html += extractDialogueHTML(shot.markdown_content);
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

// Extract dialogue from markdown content
function extractDialogueHTML(markdown) {
    if (!markdown) return '';

    const lines = markdown.split('\n');
    let html = '';
    let currentCharacter = null;
    let currentParenthetical = null;
    let dialogueLines = [];

    function flushDialogue() {
        if (currentCharacter && dialogueLines.length > 0) {
            html += `<div class="dialogue-line">`;
            html += `<div class="character-name">${escapeHtml(currentCharacter)}</div>`;
            if (currentParenthetical) {
                html += `<div class="parenthetical">(${escapeHtml(currentParenthetical)})</div>`;
            }
            html += `<div class="dialogue-text">${escapeHtml(dialogueLines.join(' '))}</div>`;
            html += `</div>`;
        }
        currentCharacter = null;
        currentParenthetical = null;
        dialogueLines = [];
    }

    for (const line of lines) {
        const trimmed = line.trim();

        // Skip comments and empty lines
        if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('>')) {
            continue;
        }

        // Skip scene headers and shot markers
        if (trimmed.startsWith('###') || trimmed.startsWith('!') || trimmed.startsWith('>>')) {
            flushDialogue();
            continue;
        }

        // Character cue (@CHARACTER)
        if (trimmed.startsWith('@')) {
            flushDialogue();
            currentCharacter = trimmed.substring(1).trim();
            continue;
        }

        // Parenthetical (text in parentheses at start)
        if (trimmed.startsWith('(') && trimmed.endsWith(')')) {
            currentParenthetical = trimmed.slice(1, -1);
            continue;
        }

        // Dialogue line (if we have a character)
        if (currentCharacter) {
            dialogueLines.push(trimmed);
        }
    }

    // Flush remaining dialogue
    flushDialogue();

    return html;
}

// Play/pause toggle
function togglePlay() {
    isPlaying = !isPlaying;
    const btn = document.getElementById('btn-play');

    if (isPlaying) {
        btn.classList.add('playing');
        btn.innerHTML = '<i class="bi bi-pause-fill"></i><span>Pause</span>';
        startScrolling();
        hideControls();
    } else {
        btn.classList.remove('playing');
        btn.innerHTML = '<i class="bi bi-play-fill"></i><span>Play</span>';
        stopScrolling();
    }
    broadcastControl('play', isPlaying);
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

    // Check if we've reached the end
    if (scrollPosition >= maxScrollPosition()) {
        togglePlay(); // Stop at end
        return;
    }

    animationId = requestAnimationFrame(scrollStep);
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

// CSS transform that shrinks the virtual column to fit narrow screens (wider
// screens show it at its natural size, centred) and puts the line at
// `position` under the reading guide. Mirroring flips it in place.
function stageTransform(viewportWidth, viewportHeight, position, mirrored) {
    const scale = Math.min(1, viewportWidth / VIRTUAL_WIDTH);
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

// Update scroll speed
function updateSpeed(value) {
    scrollSpeed = parseInt(value);
    document.getElementById('speed-value').textContent = value;
    saveUserPreferences();
    broadcastControl('speed', scrollSpeed);
}

// Update font size
function updateFontSize(value) {
    fontSize = parseInt(value);
    document.getElementById('font-value').textContent = value + 'px';
    document.documentElement.style.setProperty('--font-size', value);
    saveUserPreferences();
    broadcastControl('fontSize', fontSize);
}

// Save user preferences to localStorage
function saveUserPreferences() {
    const prefs = {
        scrollSpeed: scrollSpeed,
        fontSize: fontSize,
        selectedShotIndex: selectedShotIndex
    };
    try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch (e) {
        console.warn('Could not save preferences:', e);
    }
}

// Load user preferences from localStorage
function loadUserPreferences() {
    try {
        const saved = localStorage.getItem(PREFS_KEY);
        if (saved) {
            const prefs = JSON.parse(saved);

            if (prefs.scrollSpeed !== undefined) {
                scrollSpeed = prefs.scrollSpeed;
                document.getElementById('speed-slider').value = scrollSpeed;
                document.getElementById('speed-value').textContent = scrollSpeed;
            }

            if (prefs.fontSize !== undefined) {
                fontSize = prefs.fontSize;
                document.getElementById('font-slider').value = fontSize;
                document.getElementById('font-value').textContent = fontSize + 'px';
                document.documentElement.style.setProperty('--font-size', fontSize);
            }

            if (prefs.selectedShotIndex !== undefined) {
                selectedShotIndex = prefs.selectedShotIndex;
            }
        }
    } catch (e) {
        console.warn('Could not load preferences:', e);
    }
}

// Toggle mirror mode
function toggleMirror() {
    isMirrored = !isMirrored;
    const content = document.getElementById('teleprompter-content');
    const btn = document.getElementById('btn-mirror');

    if (isMirrored) {
        content.classList.add('mirrored');
        btn.classList.add('active');
    } else {
        content.classList.remove('mirrored');
        btn.classList.remove('active');
    }
    layoutStage();
    broadcastControl('mirror', isMirrored);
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

// Hide controls panel
function hideControls() {
    if (isPlaying) {
        document.getElementById('controls-panel').classList.remove('visible');
        document.body.classList.remove('show-cursor');
    }
}

// Setup mouse hiding behavior
function setupMouseHiding() {
    document.addEventListener('mousemove', () => {
        showControls();
        clearTimeout(mouseTimeout);
        mouseTimeout = setTimeout(hideControls, 3000);
    });

    document.addEventListener('click', () => {
        showControls();
        clearTimeout(mouseTimeout);
        mouseTimeout = setTimeout(hideControls, 3000);
    });
}

// Setup keyboard shortcuts
function setupKeyboardShortcuts() {
    document.addEventListener('keydown', (e) => {
        switch (e.key) {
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
            case 'ArrowUp':
                e.preventDefault();
                updateSpeed(Math.min(200, scrollSpeed + 10));
                document.getElementById('speed-slider').value = scrollSpeed;
                showControls();
                break;
            case 'ArrowDown':
                e.preventDefault();
                updateSpeed(Math.max(10, scrollSpeed - 10));
                document.getElementById('speed-slider').value = scrollSpeed;
                showControls();
                break;
            case '+':
            case '=':
                updateFontSize(Math.min(120, fontSize + 4));
                document.getElementById('font-slider').value = fontSize;
                showControls();
                break;
            case '-':
            case '_':
                updateFontSize(Math.max(24, fontSize - 4));
                document.getElementById('font-slider').value = fontSize;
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
    const token = localStorage.getItem('auth_token');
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
    } else if (data.type === 'teleprompter_control') {
        // Apply remote control change
        isRemoteUpdate = true;
        applyRemoteControl(data.control, data.value);
        isRemoteUpdate = false;
    } else if (data.type === 'pong') {
        // Connection alive
    }
}

// Apply a control change from a remote client
function applyRemoteControl(control, value) {
    switch (control) {
        case 'speed':
            scrollSpeed = parseInt(value);
            document.getElementById('speed-slider').value = scrollSpeed;
            document.getElementById('speed-value').textContent = scrollSpeed;
            break;
        case 'fontSize':
            fontSize = parseInt(value);
            document.getElementById('font-slider').value = fontSize;
            document.getElementById('font-value').textContent = fontSize + 'px';
            document.documentElement.style.setProperty('--font-size', fontSize);
            break;
        case 'shot':
            selectedShotIndex = value === 'all' ? -1 : parseInt(value);
            document.getElementById('shot-selector').value = value;
            updateNavButtons();
            renderContent();
            break;
        case 'play':
            if (value && !isPlaying) {
                togglePlay();
            } else if (!value && isPlaying) {
                togglePlay();
            }
            break;
        case 'restart':
            setScrollPosition(0);
            break;
        case 'mirror':
            if (value !== isMirrored) {
                toggleMirror();
            }
            break;
    }
}

// Broadcast a control change to other clients
function broadcastControl(control, value) {
    if (isRemoteUpdate || !ws || ws.readyState !== WebSocket.OPEN) {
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
