// AI coach on the Profile page (issues #158, #160, #624, #625): connect an AI
// account of your own, choose the models the coach uses and see this month's
// spend. A key goes to the server once and is never read back: this page only
// ever holds its last four characters.

const aiState = { account: null, adding: null };

// A full review reads the script and writes notes; a quick question is short
const AI_REVIEW_TOKENS = { input: 3000, output: 3000 };
const AI_QUESTION_TOKENS = { input: 1500, output: 300 };
const AI_TASK_NOUNS = { script_review: 'review' };
const AI_KEY_PAGES = {
    anthropic: 'https://console.anthropic.com/settings/keys',
    openai: 'https://platform.openai.com/api-keys',
    gemini: 'https://aistudio.google.com/apikey',
};

function aiText(value) {
    const span = document.createElement('span');
    span.textContent = value == null ? '' : String(value);
    return span.innerHTML;
}

// Millionths of a dollar as money: "$0.04", or "under $0.01" for less than a cent
function aiMoney(microdollars) {
    const dollars = (microdollars || 0) / 1000000;
    if (dollars > 0 && dollars < 0.01) return 'under $0.01';
    return `$${dollars.toFixed(2)}`;
}

function aiModelCost(model, tokens) {
    return model.input * tokens.input + model.output * tokens.output;
}

function aiModelOption(model, tokens, each) {
    const cost = aiMoney(aiModelCost(model, tokens));
    return `${model.label}, ${cost.startsWith('under') ? cost : `about ${cost}`} ${each}`;
}

function aiCallsText(calls) {
    const parts = Object.entries(calls || {}).map(([task, count]) => {
        const noun = AI_TASK_NOUNS[task] || 'question';
        return `${count} ${noun}${count === 1 ? '' : 's'}`;
    });
    return parts.join(', ');
}

function aiUsageText(usage, capCents) {
    const calls = aiCallsText(usage.calls);
    return `${aiMoney(usage.spent_microdollars)} of $${(capCents / 100).toFixed(2)}${calls ? ` · ${calls}` : ' · nothing run yet'}`;
}

function aiKeyAbout(key) {
    if (!key) return 'No key';
    const used = key.last_used_at ? `last used ${formatRelativeTime(key.last_used_at)}` : 'never used';
    return `Key ending ${key.last4} · added ${formatDate(key.created_at)} · ${used}`;
}

function aiRowHtml(item, inUse, connectedCount) {
    const key = item.key;
    const name = aiText(item.label);
    let actions;
    if (item.provider === 'openrouter') {
        actions = key
            ? `<button type="button" class="btn btn-light" data-ai-remove="openrouter" aria-label="Disconnect OpenRouter">Disconnect</button>`
            : `<button type="button" class="btn btn-light" data-ai-connect>Connect OpenRouter</button>`;
    } else {
        actions = key
            ? `<button type="button" class="btn btn-light" data-ai-add="${item.provider}" aria-label="Replace the ${name} key">Replace</button>
               <button type="button" class="btn btn-light" data-ai-remove="${item.provider}" aria-label="Remove the ${name} key">Remove</button>`
            : `<button type="button" class="btn btn-light" data-ai-add="${item.provider}" aria-label="Add key for ${name}"><i class="bi bi-plus-lg" aria-hidden="true"></i> Add key</button>`;
    }
    const use = key && !inUse && connectedCount > 1
        ? `<button type="button" class="btn btn-light" data-ai-use="${item.provider}" aria-label="Use this: ${name}">Use this</button>` : '';
    const state = key && inUse ? '<span class="ai-ok"><i class="bi bi-check-circle-fill" aria-hidden="true"></i> In use</span>' : '';
    const about = item.provider === 'openrouter' && !key
        ? 'One account for Claude, GPT and Gemini. You approve FilmColab on its site and set a spending limit there.'
        : aiKeyAbout(key);
    return `
        <div class="ai-row" data-ai-provider="${item.provider}">
            <div class="ai-row-about"><strong>${name}</strong>${state}<small>${aiText(about)}</small></div>
            <div class="ai-row-actions">${use}${actions}</div>
        </div>`;
}

function renderAiSettings() {
    const account = aiState.account;
    const off = document.getElementById('ai-off');
    const on = document.getElementById('ai-on');
    if (!account || !on) return;
    off.hidden = account.available;
    on.hidden = !account.available;
    if (!account.available) return;

    const chosen = account.settings;
    const connected = account.providers.filter(item => item.key).length;
    const rows = account.providers.map(item => aiRowHtml(item, item.provider === chosen.provider, connected));
    // OpenRouter first, then the pasted keys under their own heading
    document.getElementById('ai-connections').innerHTML =
        `${rows[0]}<h3 class="ai-sub">Or use a key of your own</h3>${rows.slice(1).join('')}`;

    const form = document.getElementById('ai-settings-form');
    form.hidden = !chosen.provider;
    if (!chosen.provider) return;
    const options = (tokens, each, picked) => chosen.models.map(model =>
        `<option value="${aiText(model.id)}"${model.id === picked ? ' selected' : ''}>${aiText(aiModelOption(model, tokens, each))}</option>`).join('');
    document.getElementById('ai-deep-model').innerHTML = options(AI_REVIEW_TOKENS, 'a review', chosen.deep_model);
    document.getElementById('ai-quick-model').innerHTML = options(AI_QUESTION_TOKENS, 'a question', chosen.quick_model);
    document.getElementById(`ai-tone-${chosen.tone === 'gentle' ? 'gentle' : 'direct'}`).checked = true;
    const cap = document.getElementById('ai-cap');
    if (document.activeElement !== cap) cap.value = (chosen.monthly_cap_cents / 100).toFixed(2);
    const spentCents = account.usage.spent_microdollars / 10000;
    document.getElementById('ai-usage-bar').value = chosen.monthly_cap_cents
        ? Math.min(100, Math.round(100 * spentCents / chosen.monthly_cap_cents)) : 100;
    document.getElementById('ai-usage-text').textContent = aiUsageText(account.usage, chosen.monthly_cap_cents);
}

async function loadAiSettings() {
    try {
        aiState.account = await apiRequest('/api/me/ai');
        renderAiSettings();
    } catch (error) {
        console.error('Failed to load AI settings:', error);
        showFlashMessage("Couldn't load your AI settings. Check your connection and try again.", 'danger');
    }
}

function showAiKeyForm(provider) {
    const form = document.getElementById('ai-key-form');
    const item = aiState.account.providers.find(each => each.provider === provider);
    aiState.adding = provider;
    form.hidden = !provider;
    form.reset();
    if (!provider) return;
    const article = /^[aeiou]/i.test(item.label) ? 'an' : 'a';
    document.getElementById('ai-key-title').textContent = `${item.key ? 'Replace the' : `Add ${article}`} ${item.label} key`;
    document.getElementById('ai-key-label').innerHTML =
        `Key from <a href="${AI_KEY_PAGES[provider]}" target="_blank" rel="noopener">${aiText(item.label)}</a>`;
    document.getElementById('ai-key-value').focus();
}

async function saveAiKey(event) {
    event.preventDefault();
    const provider = aiState.adding;
    const key = document.getElementById('ai-key-value');
    const password = document.getElementById('ai-key-password');
    const save = document.getElementById('ai-key-save');
    if (!provider || !key.value.trim() || !password.value) return;
    save.disabled = true;
    try {
        aiState.account = await apiRequest(`/api/me/ai/keys/${provider}`, {
            method: 'PUT', body: JSON.stringify({ key: key.value, password: password.value }) });
        showAiKeyForm(null);
        renderAiSettings();
        showFlashMessage('Key saved. Stanley can use it on every device you sign in on.', 'success');
    } catch (error) {
        showFlashMessage(error.message || "Couldn't save the key. Check your connection and try again.", 'danger');
    } finally {
        // Neither the key nor the password stays in the page once it has been sent
        key.value = '';
        password.value = '';
        save.disabled = false;
    }
}

async function removeAiKey(provider) {
    const item = aiState.account.providers.find(each => each.provider === provider);
    const openrouter = provider === 'openrouter';
    const confirmed = await askConfirm({
        title: openrouter ? 'Disconnect OpenRouter?' : `Remove the ${item.label} key?`,
        body: openrouter
            ? 'FilmColab forgets the key at once. To cancel it for good, also remove it under Keys on OpenRouter.'
            : 'FilmColab forgets the key at once. Stanley stops using it on every device.',
        confirmLabel: openrouter ? 'Disconnect' : 'Remove',
    });
    if (!confirmed) return;
    try {
        aiState.account = await apiRequest(`/api/me/ai/keys/${provider}`, { method: 'DELETE' });
        renderAiSettings();
    } catch (error) {
        showFlashMessage(error.message || "Couldn't remove the key. Check your connection and try again.", 'danger');
    }
}

async function connectOpenRouter() {
    const password = await askPassword({
        title: 'Connect OpenRouter',
        body: 'You will approve FilmColab on OpenRouter and set a spending limit there, then come straight back.',
    });
    if (!password) return;
    try {
        const answer = await apiRequest('/api/me/ai/openrouter/start', { method: 'POST', body: JSON.stringify({ password }) });
        // From the settings dialog the whole window goes, and the way back reopens it
        if (typeof leaveSettingsFor === 'function') leaveSettingsFor(answer.url, { returnHash: '#ai-coach' });
        else window.location.assign(answer.url);
    } catch (error) {
        showFlashMessage(error.message || "Couldn't start the connection. Check your connection and try again.", 'danger');
    }
}

async function saveAiChoices(changes) {
    const status = document.getElementById('ai-settings-status');
    try {
        aiState.account = await apiRequest('/api/me/ai/settings', { method: 'PUT', body: JSON.stringify(changes) });
        renderAiSettings();
        status.textContent = 'Saved to your account.';
    } catch (error) {
        status.textContent = '';
        showFlashMessage(error.message || "Couldn't save that. Check your connection and try again.", 'danger');
        renderAiSettings();
    }
}

function onAiClick(event) {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.aiConnect !== undefined) connectOpenRouter();
    else if (button.dataset.aiAdd) showAiKeyForm(button.dataset.aiAdd);
    else if (button.dataset.aiRemove) removeAiKey(button.dataset.aiRemove);
    else if (button.dataset.aiUse) saveAiChoices({ provider: button.dataset.aiUse });
    else if (button.id === 'ai-key-cancel') showAiKeyForm(null);
}

function onAiChange(event) {
    const target = event.target;
    if (target.id === 'ai-deep-model') saveAiChoices({ deep_model: target.value });
    else if (target.id === 'ai-quick-model') saveAiChoices({ quick_model: target.value });
    else if (target.name === 'ai-tone') saveAiChoices({ tone: target.value });
    else if (target.id === 'ai-cap') {
        const dollars = Number(target.value);
        if (target.value === '' || Number.isNaN(dollars) || dollars < 0 || dollars > 1000) {
            renderAiSettings();
            return;
        }
        saveAiChoices({ monthly_cap_cents: Math.round(dollars * 100) });
    }
}

function initAiSettings() {
    const section = document.getElementById('ai-coach');
    if (!section || section.dataset.ready) return;
    section.dataset.ready = 'true';
    section.addEventListener('click', onAiClick);
    section.addEventListener('change', onAiChange);
    document.getElementById('ai-key-form').addEventListener('submit', saveAiKey);
    document.getElementById('ai-settings-form').addEventListener('submit', event => event.preventDefault());
    loadAiSettings();
}

// ---- The page OpenRouter sends the person back to (issue #624) ----

// The page the settings dialog was open over when OpenRouter was started from
// it (settings_dialog.js keeps it; that page opens the dialog again), else Profile
function openRouterReturnPage() {
    try {
        const saved = JSON.parse(sessionStorage.getItem('filmcolab.settings.return') || 'null');
        const page = saved?.page;
        if (typeof page === 'string' && page.startsWith('/') && !page.startsWith('//')) return page;
    } catch {
        /* no storage */
    }
    return '/profile#ai-coach';
}

async function finishOpenRouter() {
    const page = document.getElementById('openrouter-return');
    if (!page) return;
    const code = new URLSearchParams(window.location.search).get('code');
    // The one-time code does not stay in the address bar or the history
    window.history.replaceState(null, '', window.location.pathname);
    const failed = (message) => {
        document.getElementById('openrouter-working').hidden = true;
        document.getElementById('openrouter-failed').hidden = false;
        document.getElementById('openrouter-failed-text').textContent = message;
    };
    if (!code) {
        failed("OpenRouter didn't send a code back. Start again from your profile.");
        return;
    }
    try {
        await apiRequest('/api/me/ai/openrouter/finish', { method: 'POST', body: JSON.stringify({ code }) });
        // Back to the page the settings dialog was opened over, which opens it again
        window.location.assign(openRouterReturnPage());
    } catch (error) {
        failed(error.message || "Couldn't finish the connection. Start again from your profile.");
    }
}

if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', () => {
        if (document.getElementById('openrouter-return') && requireAuth()) finishOpenRouter();
    });
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { aiMoney, aiModelOption, aiCallsText, aiUsageText };
}
