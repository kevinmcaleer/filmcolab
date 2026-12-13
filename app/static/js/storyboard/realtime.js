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
        };

        websocket.onclose = (event) => {
            console.log('WebSocket disconnected:', event.code, event.reason);
            const refusal = wsRefusalReason(event.code);
            updateConnectionStatus(false, refusal);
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
            showFlashMessage(`Someone joined. ${message.active_users} people are here now.`, 'info');
            updateActiveUsers(message.active_users);
            break;

        case 'user_left':
            updateActiveUsers(message.active_users);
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
    const usersEl = document.getElementById('active-users');
    if (!usersEl) return;
    activeUserCount = count;
    const statusEl = document.getElementById('ws-status');
    if (statusEl?.classList.contains('is-live')) statusEl.hidden = count <= 1;
    usersEl.hidden = count <= 1;
    usersEl.innerHTML = `<i class="bi bi-people" aria-hidden="true"></i> ${count}`;
    usersEl.title = count === 1 ? 'Only you are here' : `${count} people are here`;
}

// Cleanup WebSocket on page unload
window.addEventListener('beforeunload', () => {
    if (websocket) {
        websocket.close();
    }
});
