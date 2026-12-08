// Personal API tokens on the profile page (Issue #80)

function formatTokenDate(value) {
    return value ? formatDate(value) : 'Never';
}

function renderApiTokens(tokens) {
    const body = document.getElementById('api-token-list');
    if (!body) return;
    body.innerHTML = '';
    if (!tokens.length) {
        body.innerHTML = '<tr><td colspan="5" class="text-muted">No tokens yet</td></tr>';
        return;
    }
    for (const token of tokens) {
        const row = document.createElement('tr');
        row.dataset.tokenId = token.id;
        if (token.revoked_at) row.classList.add('text-muted');

        const name = document.createElement('td');
        name.textContent = token.name;
        const prefix = document.createElement('td');
        prefix.innerHTML = '<code></code>';
        prefix.firstChild.textContent = `${token.prefix}…`;
        const created = document.createElement('td');
        created.textContent = formatTokenDate(token.created_at);
        const used = document.createElement('td');
        used.textContent = formatTokenDate(token.last_used_at);

        const actions = document.createElement('td');
        actions.className = 'text-end';
        if (token.revoked_at) {
            actions.innerHTML = '<span class="badge bg-secondary">Revoked</span>';
        } else {
            const revoke = document.createElement('button');
            revoke.type = 'button';
            revoke.className = 'btn btn-outline-danger';
            revoke.textContent = 'Revoke';
            revoke.setAttribute('aria-label', `Revoke token ${token.name}`);
            revoke.addEventListener('click', () => revokeApiToken(token));
            actions.appendChild(revoke);
        }

        row.append(name, prefix, created, used, actions);
        body.appendChild(row);
    }
}

async function loadApiTokens() {
    try {
        const response = await apiRequest('/api/auth/tokens');
        renderApiTokens(response?.tokens || []);
    } catch (error) {
        console.error('Failed to load API tokens:', error);
        showFlashMessage("Couldn't load your tokens. Check your connection and try again.", 'danger');
    }
}

async function createApiToken(event) {
    event.preventDefault();
    const input = document.getElementById('api-token-name');
    const name = input.value.trim();
    if (!name) return;

    try {
        const created = await apiRequest('/api/auth/tokens', {
            method: 'POST',
            body: JSON.stringify({ name })
        });
        input.value = '';
        const box = document.getElementById('api-token-new');
        const value = document.getElementById('api-token-value');
        value.value = created.token;
        box.hidden = false;
        value.focus();
        value.select();
        await loadApiTokens();
    } catch (error) {
        console.error('Failed to create API token:', error);
        showFlashMessage(error.message || "Couldn't create the token. Check your connection and try again.", 'danger');
    }
}

async function revokeApiToken(token) {
    const confirmed = await askConfirm({
        title: `Revoke "${token.name}"?`,
        body: 'Anything using it will stop working.',
        confirmLabel: 'Revoke',
    });
    if (!confirmed) return;
    try {
        await apiRequest(`/api/auth/tokens/${token.id}`, { method: 'DELETE' });
        await loadApiTokens();
    } catch (error) {
        console.error('Failed to revoke API token:', error);
        showFlashMessage("Couldn't revoke the token. Check your connection and try again.", 'danger');
    }
}

async function copyApiToken() {
    const value = document.getElementById('api-token-value');
    try {
        await navigator.clipboard.writeText(value.value);
        showFlashMessage('Token copied.', 'success');
    } catch (error) {
        value.select();
        showFlashMessage('Press Ctrl+C (⌘C on a Mac) to copy the token.', 'info');
    }
}

function initApiTokens() {
    const form = document.getElementById('api-token-form');
    if (!form) return;
    form.addEventListener('submit', createApiToken);
    document.getElementById('api-token-copy').addEventListener('click', copyApiToken);
    loadApiTokens();
}
