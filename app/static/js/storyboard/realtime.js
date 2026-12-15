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
            sendPresenceHello();
        };

        websocket.onclose = (event) => {
            console.log('WebSocket disconnected:', event.code, event.reason);
            const refusal = wsRefusalReason(event.code);
            updateConnectionStatus(false, refusal);
            // Offline, the circles would be out of date
            showPresence([]);
            if (refusal) {
                return;
            }

            // Attempt to reconnect
            if (wsReconnectAttempts < MAX_RECONNECT_ATTEMPTS) {
                wsReconnectAttempts++;
                const delay = Math.min(1000 * Math.pow(2, wsReconnectAttempts), 30000);
                console.log(`Reconnecting in ${delay}ms (attempt ${wsReconnectAttempts})`);
                setTimeout(initializeWebSocket, delay);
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
    presencePeople = Array.isArray(people) ? people : [];
    renderPresence(document.getElementById('presence'), presencePeople, presenceSessionId);
}

// Cleanup WebSocket on page unload
window.addEventListener('beforeunload', () => {
    if (websocket) {
        websocket.close();
    }
});
