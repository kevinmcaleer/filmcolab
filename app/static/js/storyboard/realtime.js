// ============================================
// WebSocket Real-time Collaboration
// ============================================

let wsPingTimer = null;

function initializeWebSocket() {
    const token = getAuthToken(); // Use the app.js helper function
    if (!token) {
        console.warn('No token found, skipping WebSocket connection');
        return;
    }

    const wsPath = `/ws/storyboard/${storyboardId}`;

    try {
        websocket = openSocket(wsPath, token);

        websocket.onopen = () => {
            console.log('WebSocket connected');
            wsReconnectAttempts = 0;
            updateConnectionStatus(true);
            caretSent = null;
            sendPresenceHello();
            sendOwnCaret();
            openLiveScript();
        };

        websocket.onclose = (event) => {
            console.log('WebSocket disconnected:', event.code, event.reason);
            const refusal = wsRefusalReason(event.code);
            updateConnectionStatus(false, refusal);
            // Offline, the circles would be out of date, and typing saves as before
            showPresence([]);
            // Typing goes on and is sent when the line is back (issue #590)
            liveScript.offline();
            if (refusal) {
                leaveLiveScript();
                return;
            }

            // Attempt to reconnect
            if (wsReconnectAttempts < MAX_RECONNECT_ATTEMPTS) {
                wsReconnectAttempts++;
                const delay = Math.min(1000 * Math.pow(2, wsReconnectAttempts), 30000);
                console.log(`Reconnecting in ${delay}ms (attempt ${wsReconnectAttempts})`);
                setTimeout(initializeWebSocket, delay);
            } else {
                leaveLiveScript();
            }
        };

        websocket.onerror = (error) => {
            console.error('WebSocket error:', error);
        };

        websocket.onmessage = (event) => {
            handleWebSocketMessage(JSON.parse(event.data));
        };

        // Send periodic pings to keep connection alive. One timer, however
        // many times the socket reconnects (#64).
        clearInterval(wsPingTimer);
        wsPingTimer = setInterval(() => {
            if (websocket && websocket.readyState === WebSocket.OPEN) {
                websocket.send(JSON.stringify({ type: 'ping' }));
            }
        }, 30000);

    } catch (error) {
        console.error('Failed to initialize WebSocket:', error);
    }
}

function handleWebSocketMessage(message) {
    console.log('WebSocket message:', message.type);

    switch (message.type) {
        case 'user_joined':
            // The circles show who: the list follows once they say hello
            updateActiveUsers(message.active_users);
            break;

        case 'user_left':
            updateActiveUsers(message.active_users);
            if (Array.isArray(message.people)) showPresence(message.people);
            break;

        case 'welcome':
            presenceSessionId = message.session_id;
            break;

        case 'presence':
            showPresence(message.people);
            break;

        case 'caret':
            moveRemoteCaret(message);
            break;

        case 'script_state':
            startLiveScript(message.text, message.version, message.epoch);
            break;

        case 'script_catchup':
            catchUpLiveScript(message);
            break;

        case 'script_saved':
            liveScript.saved(message.version);
            if (liveScript.allSaved) liveScriptStored();
            break;

        case 'edit':
            receiveLiveEdit(message);
            break;

        case 'edit_ack':
            liveScript.ack(message.id, message.version);
            break;

        case 'resync':
            resyncLiveScript(message);
            break;

        case 'edit_refused':
            // Can only view now: typing is kept as a draft, saved the old way
            keepUnsentAsDraft();
            liveScript.stop();
            break;

        case 'card_created':
            handleCardCreated(message.card, message.user_id);
            break;

        case 'card_updated':
            handleCardUpdated(message.card, message.user_id);
            break;

        case 'card_deleted':
            handleCardDeleted(message.card_id, message.user_id);
            break;

        case 'card_reordered':
            handleCardReordered(message.card_id, message.new_position, message.user_id);
            break;

        case 'teleprompter_cue':
            setPlayheadCue(message.cue);
            break;

        case 'comments_changed':
            // Someone commented, replied or resolved, here or in the edit companion
            loadComments();
            break;

        case 'pong':
            // Connection is alive
            break;

        default:
            console.log('Unknown message type:', message.type);
    }
}

async function handleCardCreated(cardData, userId) {
    // Reload full hierarchical structure from server
    await loadCards();
}

async function handleCardUpdated(cardData, userId) {
    // Reload full hierarchical structure from server
    await loadCards();
}

async function handleCardDeleted(cardId, userId) {
    // Reload full hierarchical structure from server
    await loadCards();
}

function handleCardReordered(cardId, newPosition, userId) {
    // Reload cards to get correct positions
    loadCards();
}

// Live status on the top bar: a small dot and a word, never colour alone.
// "Live" only matters with company, so alone it stays out of the bar (issue
// 371); Offline and a refusal always show.
let activeUserCount = 1;

function updateConnectionStatus(connected, refusal = null) {
    const statusEl = document.getElementById('ws-status');
    if (!statusEl) return;
    const state = connected ? 'live' : (refusal ? 'refused' : 'offline');
    statusEl.hidden = connected && activeUserCount <= 1;
    statusEl.className = `live-status is-${state}`;
    statusEl.textContent = connected ? 'Live' : (refusal || 'Offline');
    statusEl.title = connected ? 'Changes show for everyone as they happen'
        : (refusal ? '' : 'Not connected. Changes from other people will show when it reconnects.');
}

function updateActiveUsers(count) {
    activeUserCount = count;
    const statusEl = document.getElementById('ws-status');
    if (statusEl?.classList.contains('is-live')) statusEl.hidden = count <= 1;
}

// Who's here (issues #585, #586): this device tells the room what it is and
// what it shows, and draws the circles from the list the room sends back
let presenceSessionId = null;
let presencePeople = [];

function presenceHello() {
    return {
        type: 'hello',
        device: deviceLabel(navigator.userAgent, navigator.maxTouchPoints || 0),
        view: typeof projectView === 'string' ? projectView : 'script',
        mode: typeof isViewOnlyProject === 'function' && isViewOnlyProject(storyboard) ? 'viewing' : 'editing',
    };
}

// Sent on connecting and whenever the view changes
function sendPresenceHello() {
    if (websocket && websocket.readyState === WebSocket.OPEN) {
        websocket.send(JSON.stringify(presenceHello()));
    }
}

function showPresence(people) {
    // A caret's last move is kept across list updates, for its flag's fade
    const moved = new Map(presencePeople.map(p => [p.session_id, p.movedAt]));
    presencePeople = (Array.isArray(people) ? people : []).map(p => ({ ...p, movedAt: moved.get(p.session_id) }));
    renderPresence(document.getElementById('presence'), presencePeople, presenceSessionId, { onGoTo: goToPerson });
    refreshRemoteCarets();
}

// ---- Other people's carets in the script (issue #587) ----

let caretText = null;
let caretFadeTimer = null;

function moveRemoteCaret(message) {
    const person = presencePeople.find(p => p.session_id === message.session_id);
    if (!person) return;
    person.caret = message.start === null || message.start === undefined ? null : [message.start, message.end];
    person.movedAt = Date.now();
    refreshRemoteCarets();
    // Redraw once the flag has been still long enough to fade
    clearTimeout(caretFadeTimer);
    caretFadeTimer = setTimeout(refreshRemoteCarets, CARET_FLAG_FADE_MS + 50);
}

function remoteCaretLayer() {
    const wrapper = document.querySelector('.editor-highlight-wrapper');
    if (!wrapper) return null;
    let layer = wrapper.querySelector('.remote-carets');
    if (!layer) {
        layer = document.createElement('div');
        layer.className = 'remote-carets';
        layer.setAttribute('aria-hidden', 'true');
        wrapper.appendChild(layer);
    }
    return layer;
}

// Redraws the carets. When the script's text changed since the last draw
// (your typing, or text from the server), they move with it first.
function refreshRemoteCarets() {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return;
    const text = editor.value;
    if (caretText !== null && caretText !== text) {
        const change = scriptSplice(caretText, text);
        if (change) {
            for (const person of presencePeople) {
                if (!Array.isArray(person.caret)) continue;
                person.caret = person.caret.map(i => shiftOffset(i, change.at, change.removed.length, change.inserted.length));
            }
        }
    }
    caretText = text;
    drawRemoteCarets(remoteCaretLayer(), document.getElementById('markdown-highlight'), editor,
        presencePeople, presenceSessionId);
    markOutlinePeople();
}

// A dot in the outline on the shot or section each person is in
function markOutlinePeople() {
    const tree = document.querySelector('.script-outline');
    if (!tree) return;
    tree.querySelectorAll('.outline-person-dot').forEach(dot => dot.remove());
    const editor = document.getElementById('markdown-editor');
    if (!editor || typeof cueForEditorLine !== 'function') return;
    for (const person of caretsToDraw(presencePeople, presenceSessionId, editor.value.length)) {
        const line = editor.value.slice(0, person.caret[0]).split('\n').length - 1;
        const cue = cueForEditorLine(editor.value, line);
        if (!cue) continue;
        const row = tree.querySelector(`.outline-row[data-card-id="${cue.card_id}"]`)
            || tree.querySelector(`.outline-row:not([data-card-id])[data-scene-id="${cue.card_id}"]`);
        if (!row) continue;
        const dot = document.createElement('span');
        dot.className = `outline-person-dot is-colour-${(person.colour % 8) + 1}`;
        dot.title = `${personName(person, presencePeople, presenceSessionId)} is here`;
        dot.setAttribute('aria-hidden', 'true');
        row.appendChild(dot);
    }
}

// "Go to" in the Who's here menu: bring their caret into view
function goToPerson(person) {
    const editor = document.getElementById('markdown-editor');
    if (!editor || !Array.isArray(person.caret)) return;
    if (typeof showProjectView === 'function') showProjectView('script');
    const top = measureEditorLineTop(editor, person.caret[0]);
    editor.scrollTop = Math.max(0, top - editor.clientHeight / 3);
    syncHighlightScroll();
}

// Your own caret, sent at most every CARET_SEND_EVERY_MS
let caretSendTimer = null;
let caretSent = null;

function sendOwnCaret() {
    if (caretSendTimer !== null) return;
    caretSendTimer = setTimeout(() => {
        caretSendTimer = null;
        const editor = document.getElementById('markdown-editor');
        if (!editor || !websocket || websocket.readyState !== WebSocket.OPEN || editor.readOnly) return;
        const inEditor = document.activeElement === editor;
        const caret = inEditor ? [editor.selectionStart, editor.selectionEnd] : [null, null];
        const key = caret.join(',');
        if (key === caretSent) return;
        caretSent = key;
        websocket.send(JSON.stringify({ type: 'caret', start: caret[0], end: caret[1] }));
    }, CARET_SEND_EVERY_MS);
}

function initializeRemoteCarets() {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return;
    for (const type of ['select', 'keyup', 'mouseup', 'input', 'focus', 'blur']) {
        editor.addEventListener(type, sendOwnCaret);
    }
    document.addEventListener('selectionchange', () => {
        if (document.activeElement === editor) sendOwnCaret();
    });
    window.addEventListener('resize', refreshRemoteCarets);
}

// Cleanup WebSocket on page unload
window.addEventListener('beforeunload', () => {
    if (websocket) {
        websocket.close();
    }
});

// ============================================
// Live typing (issue #589): each change to the script goes to the room as it
// is made, and everyone else's changes come in as they make them
// ============================================

const liveScript = new LiveScript({
    send: (message) => {
        if (websocket && websocket.readyState === WebSocket.OPEN) websocket.send(JSON.stringify(message));
    },
    apply: (op) => applyLiveEdit(op),
});

// Asks the room for the script as everyone has it; someone who can only
// view still gets everyone's typing
function openLiveScript() {
    if (!document.getElementById('markdown-editor')) return;
    liveScript.send(liveScript.openMessage());
}

function startLiveScript(text, version, epoch = null) {
    const editor = document.getElementById('markdown-editor');
    if (!editor || typeof text !== 'string') return;
    const yours = editor.value;
    if (liveScript.active) {
        // Back after the room was closed or the server restarted (issue #590)
        const unsent = liveScript.unsentEdit();
        if (unsent && text === liveScript.confirmed) {
            // Nobody changed it meanwhile: your offline typing goes on top
            liveScript.start(text, version, epoch);
            liveScript.local(yours);
            return;
        }
        if (unsent) saveScriptDraft(storyboardId, yours);
        liveScript.start(text, version, epoch);
        if (yours !== text) showLiveText(editor, text);
        return;
    }
    liveScript.start(text, version, epoch);
    if (yours === text) return;
    if (scriptSavePending() && !isViewOnlyProject(storyboard)) {
        // Typing that never reached the server goes to the room on top
        liveScript.local(yours);
    } else {
        showLiveText(editor, text);
    }
}

// Your text changed (typing, a card action, Undo): send the change
function noteLiveScriptText(text) {
    if (isViewOnlyProject(storyboard)) return;
    liveScript.local(text);
}

function receiveLiveEdit(message) {
    if (message.session_id === presenceSessionId) return;
    const editor = document.getElementById('markdown-editor');
    if (!editor) return;
    // Anything you typed that has not been sent yet goes first
    noteLiveScriptText(editor.value);
    try {
        liveScript.remote(message.ops, message.version, message);
    } catch (error) {
        console.error('A live edit did not fit; asking for the script again:', error);
        liveScript.stop();
        openLiveScript();
    }
}

// Back on the line: the edits made while this device was away come in,
// and typing made offline goes out
function catchUpLiveScript(message) {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return;
    noteLiveScriptText(editor.value);
    try {
        liveScript.catchup(message.edits || [], message.base);
    } catch (error) {
        console.error('Catching up did not fit; asking for the script again:', error);
        keepUnsentAsDraft();
        liveScript.stop();
        openLiveScript();
    }
}

// Not coming back: the script saves from this device again, as it did
// before live typing, with what is on screen
function leaveLiveScript() {
    const unsent = liveScript.unsent;
    liveScript.stop();
    if (unsent && typeof scheduleScriptSave === 'function') scheduleScriptSave();
}

function keepUnsentAsDraft() {
    const editor = document.getElementById('markdown-editor');
    if (editor && liveScript.unsent) saveScriptDraft(storyboardId, editor.value);
}

// The room couldn't place an edit, or forgot this device: start again from
// its text. Typing it never got is kept as a draft to restore.
function resyncLiveScript(message) {
    const editor = document.getElementById('markdown-editor');
    if (message.text === null || message.text === undefined) {
        liveScript.stop();
        openLiveScript();
        return;
    }
    if (editor && liveScript.unsent && editor.value !== message.text) {
        saveScriptDraft(storyboardId, editor.value);
    }
    liveScript.start(message.text, message.version, message.epoch || null);
    if (editor && editor.value !== message.text) showLiveText(editor, message.text);
}

// Someone else's edit, in the editor with your caret and selection kept
function applyLiveEdit(op) {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return;
    const focused = document.activeElement === editor;
    const start = otTransformIndex(editor.selectionStart, op, true);
    const end = otTransformIndex(editor.selectionEnd, op, true);
    showLiveText(editor, otApply(editor.value, op));
    if (focused) editor.setSelectionRange(start, end);
}

function showLiveText(editor, text) {
    replaceChangedText(editor, text);
    savedScript = text;
    updateHighlight();
    scheduleScriptRender();
}
