// The coach panel (epic #636, issues #626 and #627): a review of the script
// by the model on the person's own AI account. It runs only when the button
// is pressed. Its notes are review findings (script_checks.js), so they are
// underlined in the script and listed on the Checks tab too; here each one is
// a card with its fix. script_outline.js fetches this file with the panel.

const coachState = { info: null, busy: false, failed: '', chat: [], chatBusy: false, chatFailed: '', view: 'review', rubricItem: '' };
// Reviews written before the coach was named Stanley are still its own
const COACH_NAMES = ['Stanley', 'Coach'];
const COACH_LEVEL_WORDS = { high: 'Fix first', medium: 'Worth fixing', low: 'Small' };

function coachText(value) {
    const span = document.createElement('span');
    span.textContent = value == null ? '' : String(value);
    return span.innerHTML;
}

// Millionths of a dollar as a price a person would say
function coachCost(microdollars) {
    const dollars = (microdollars || 0) / 1000000;
    return dollars < 0.01 ? 'Less than $0.01' : `About $${dollars.toFixed(2)}`;
}

// The `###` section a place in the script is under, or '' before the first
function coachSectionAt(text, offset) {
    let name = '';
    let at = 0;
    for (const line of String(text || '').split('\n')) {
        if (at > offset) break;
        const heading = /^###\s+(.+?)\s*$/.exec(line);
        if (heading) name = heading[1];
        at += line.length + 1;
    }
    return name;
}

function coachFindings(findings) {
    return (findings || []).filter(f => COACH_NAMES.includes(f.written_by) && f.written_source === 'agent'
        && f.kind === 'review' && ['open', 'accepted'].includes(f.status));
}

function coachImpact(impact) {
    return impact && COACH_NAMES.includes(impact.written_by) && impact.advisory ? impact : null;
}

function coachBarLevel(score) {
    return score < 5 ? 'low' : score < 7 ? 'mid' : 'good';
}

function coachRubricName(key) {
    const item = (coachState.info?.rubric || []).find(each => each.key === key);
    return item ? item.name : 'Note';
}

// The words for a count of the creator's rules
function coachRulesWords(count) {
    return count === 1 ? '1 rule of yours' : `${count} rules of yours`;
}

// "What Stanley looks for": the rubric in plain words, then the channel's own
// rules (issue #627). `item` is the rubric key, or 'rules', to show first.
function coachLooksForHtml(info, item) {
    const rubric = (info.rubric || []).map(each => `
        <li class="coach-rubric-item${each.key === item ? ' active' : ''}" id="coach-rubric-${coachText(each.key)}" tabindex="-1">
            <b>${coachText(each.name)}</b>
            <span>${coachText(each.checks)}</span>
        </li>`).join('');
    const rules = info.rules || [];
    const edit = info.own_rules
        ? '<a class="btn btn-light coach-small" href="/profile#channel-profile">Edit your rules</a>'
        : '';
    const ruleList = rules.length
        ? `<ol class="coach-rule-list">${rules.map(rule => `<li>${coachText(rule)}</li>`).join('')}</ol>`
        : `<p class="coach-muted">${info.own_rules
            ? 'You have no rules yet. Add one per line under My rules on your channel profile, such as "Always show the finished build first".'
            : 'The owner of this project has no rules yet.'}</p>`;
    return `
        <div class="coach-chat-head">
            <button type="button" class="btn btn-light coach-small" data-coach-action="show-review">
                <i class="bi bi-arrow-left" aria-hidden="true"></i> Back</button>
        </div>
        <div class="coach-scroll">
            <div class="coach-intro">
                <h4>What Stanley looks for</h4>
                <p>Every review, answer and chat checks the script against these, along with your channel profile and
                   this project's creative direction. Each note names the one it came from.</p>
                <ol class="coach-rubric list-unstyled">${rubric}</ol>
            </div>
            <div class="coach-intro coach-rules${item === 'rules' ? ' active' : ''}" id="coach-rubric-rules" tabindex="-1">
                <h4>${info.own_rules ? 'Your rules' : "The channel's rules"}</h4>
                ${ruleList}
                ${edit}
                ${info.learnings ? `<p class="coach-muted coach-learnings"><i class="bi bi-graph-up" aria-hidden="true"></i>
                    Stanley also reads the channel's learnings from published videos as evidence, and may say what they show.</p>` : ''}
            </div>
        </div>`;
}

function showCoachLooksFor(item) {
    coachState.view = 'rubric';
    coachState.rubricItem = item || '';
    renderCoachPanel();
    const target = item && document.getElementById(`coach-rubric-${item}`);
    if (target) {
        target.scrollIntoView({ block: 'nearest' });
        target.focus({ preventScroll: true });
    }
}

function coachEditorText() {
    const editor = document.getElementById('markdown-editor');
    return editor ? editor.value : '';
}

function coachNoteHtml(finding, text, canEdit) {
    const where = placeFinding(text, finding.quote);
    const section = where ? coachSectionAt(text, where.from) : '';
    const level = finding.severity || 'medium';
    const actions = !canEdit ? '' : `
        <div class="coach-actions">
            ${finding.suggestion && where ? '<button type="button" class="btn btn-light" data-coach-action="use">Use this</button>' : ''}
            ${where ? '<button type="button" class="btn btn-light" data-coach-action="rewrite">Rewrite it myself</button>' : ''}
            <button type="button" class="btn btn-light" data-coach-action="dismiss">Dismiss</button>
        </div>`;
    return `
        <li class="coach-note coach-note-${level}${finding.id === checksState.active ? ' active' : ''}" data-coach-finding="${finding.id}" tabindex="-1">
            <p class="coach-note-head">
                <button type="button" class="coach-chip" data-coach-action="rubric" data-coach-item="${coachText(finding.category || '')}"
                        aria-label="${coachText(coachRubricName(finding.category))}: what Stanley looks for">${coachText(coachRubricName(finding.category))}</button>
                <span>${COACH_LEVEL_WORDS[level] || COACH_LEVEL_WORDS.medium}</span>
                <span class="coach-note-where">${coachText(where ? section : 'No longer in the script')}</span>
            </p>
            ${finding.quote ? `<blockquote class="coach-quote">${coachText(finding.quote)}</blockquote>` : ''}
            <p class="coach-note-text">${coachText(finding.finding)}</p>
            ${finding.rule ? `<button type="button" class="coach-rule" data-coach-action="rubric" data-coach-item="rules">
                <i class="bi bi-bookmark" aria-hidden="true"></i> Your rule: ${coachText(finding.rule)}</button>` : ''}
            ${finding.suggestion ? `<div class="coach-try"><b>Try</b>${coachText(finding.suggestion)}</div>` : ''}
            ${actions}
        </li>`;
}

function coachReviewHtml(info, impact, notes, text) {
    const bars = (impact.dimensions || []).map(row => `
        <span>${coachText(row.name)}</span>
        <progress class="coach-bar coach-bar-${coachBarLevel(row.score)}" max="10" value="${Number(row.score) || 0}"
                  aria-label="${coachText(row.name)}: ${coachText(row.score)} out of 10"></progress>
        <span>${coachText(row.score)}/10</span>`).join('');
    const last = info.last_review;
    const placed = notes.map(note => ({ note, where: placeFinding(text, note.quote) }))
        .sort((a, b) => (a.where ? a.where.from : Infinity) - (b.where ? b.where.from : Infinity));
    const again = info.can_review && info.connected
        ? `<button type="button" class="btn btn-light coach-small" data-coach-action="review"${coachState.busy ? ' disabled' : ''}>Review again</button>` : '';
    return `
        ${last && last.script_changed ? '<p class="coach-stale"><i class="bi bi-arrow-repeat" aria-hidden="true"></i> The script changed since this review.</p>' : ''}
        <div class="coach-verdict">
            <p class="coach-verdict-line">
                <span class="coach-score coach-score-${impact.verdict}">${impact.verdict === 'ship' ? 'Ready' : 'Revise'}${impact.overall != null ? ` · ${impact.overall}` : ''}</span>
                <span class="coach-muted">${notes.length === 1 ? '1 note' : `${notes.length} notes`} left</span>
            </p>
            ${impact.summary ? `<p class="coach-summary">${coachText(impact.summary)}</p>` : ''}
            ${bars ? `<div class="coach-dims">${bars}</div>` : ''}
            <div class="coach-row">
                <p class="coach-muted">${coachText(impact.written_model || 'Your AI')} · ${coachText(formatRelativeTime(impact.created_at))}</p>
                ${again}
            </div>
            <button type="button" class="btn btn-link coach-link" data-coach-action="rubric">What Stanley looks for</button>
            ${coachBusyHtml()}${coachFailedHtml()}
        </div>
        <ul class="coach-scroll coach-notes list-unstyled">
            ${placed.map(({ note }) => coachNoteHtml(note, text, checksState.canEdit)).join('')
              || '<li class="coach-card"><p class="coach-muted">Every note is dealt with. Review again when the script has changed.</p></li>'}
        </ul>`;
}

function coachBusyHtml() {
    return coachState.busy ? `
        <p class="coach-busy" role="status"><span class="spinner-border spinner-border-sm" aria-hidden="true"></span>
            Reading your script. This can take a minute.</p>` : '';
}

function coachFailedHtml() {
    return coachState.failed ? `<p class="coach-failed" role="alert">${coachText(coachState.failed)}</p>` : '';
}

function coachIntroHtml(info) {
    const chips = info.rubric.map(item => `
        <li><button type="button" data-coach-action="rubric" data-coach-item="${coachText(item.key)}">${coachText(item.name)}</button></li>`).join('');
    const count = (info.rules || []).length;
    const rules = count ? `<li><button type="button" data-coach-action="rubric" data-coach-item="rules">${coachRulesWords(count)}</button></li>` : '';
    const start = !info.can_review
        ? '<p class="coach-muted">Only people who can edit this project can ask for a review.</p>'
        : `<button type="button" class="btn btn-primary coach-wide" data-coach-action="review"${coachState.busy ? ' disabled' : ''}>
               <i class="fc-icon-ai" aria-hidden="true"></i> Review my script</button>
           <p class="coach-muted coach-centre">${coachText(coachCost(info.estimate_microdollars))} with ${coachText(info.model_label)}, on your own account</p>`;
    return `
        <div class="coach-scroll">
            <div class="coach-intro">
                <h4>Get a review of this script</h4>
                <p>Stanley reads your script against what holds attention, your channel profile and this
                   project's direction. Notes appear on the lines they are about.</p>
                <p class="coach-muted"><button type="button" class="btn btn-link coach-link" data-coach-action="rubric">What Stanley looks for</button></p>
                <ul class="coach-chips">${chips}${rules}</ul>
                ${start}
                ${coachBusyHtml()}${coachFailedHtml()}
            </div>
            <div class="coach-card"><p class="coach-muted"><i class="bi bi-shield-check" aria-hidden="true"></i>
                Nothing in your script changes unless you accept a suggestion. Stanley only runs when you press the button.</p></div>
        </div>`;
}

function coachConnectHtml(info) {
    if (!info.available) {
        return `
            <div class="coach-scroll"><div class="coach-intro">
                <h4>The AI coach isn't set up on this server</h4>
                <p>Whoever runs this FilmColab can turn it on by adding a master key. The deployment guide says how.</p>
            </div></div>`;
    }
    return `
        <div class="coach-scroll">
            <div class="coach-intro">
                <h4>Connect an AI to use the AI coach</h4>
                <p>Stanley is your AI coach. It reviews your script and gives tips, using an AI account of your own. You connect
                   once and it works on every device you sign in on.</p>
                <a class="btn btn-primary coach-wide" href="/profile#ai-coach">Connect an AI on your profile</a>
                <p class="coach-muted coach-centre">A review costs a few cents. You set a monthly limit.</p>
            </div>
            <div class="coach-card"><p class="coach-muted"><i class="bi bi-lock" aria-hidden="true"></i>
                Your key is stored encrypted on your FilmColab account and is never shown again.</p></div>
        </div>`;
}

// ---- Talking to the coach: a chat at the foot of the panel ----
// The chat is kept in this browser tab only (sessionStorage), and the whole
// of it is sent with each message, so nothing about it is stored on the server
// but what it cost.

const COACH_CHAT_KEPT = 40;

function coachChatKey() {
    return `filmcolab:coach-chat:${checksProjectId()}`;
}

function loadCoachChat() {
    try {
        const saved = JSON.parse(window.sessionStorage.getItem(coachChatKey()) || '[]');
        coachState.chat = Array.isArray(saved) ? saved : [];
    } catch (error) {
        coachState.chat = [];
    }
    coachState.view = coachState.chat.length ? 'chat' : 'review';
}

function saveCoachChat() {
    try {
        window.sessionStorage.setItem(coachChatKey(), JSON.stringify(coachState.chat.slice(-COACH_CHAT_KEPT)));
    } catch (error) {
        // A full or blocked store only means the chat is not kept for a reload
    }
}

// What is sent: who said what, oldest first, as the server reads it
function coachChatMessages(chat) {
    return (chat || []).map(message => ({
        role: message.role,
        text: message.role === 'coach' && message.script
            ? `${message.text}\n(Script text you offered:\n${message.script})` : message.text,
    }));
}

// Where new lines go: after the line the caret is on, set off by a blank line
// on each side, so a line is never split and the script's blocks stay apart
function coachInsertion(value, caret, script) {
    const text = String(value || '');
    const end = text.indexOf('\n', Math.max(0, Math.min(caret, text.length)));
    const at = end === -1 ? text.length : end;
    const before = text.slice(0, at);
    const after = text.slice(at);
    const prefix = before === '' || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
    const suffix = after === '' ? '\n' : after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
    return { at, text: prefix + String(script).replace(/^\n+|\n+$/g, '') + suffix };
}

function coachMessageHtml(message, index, canEdit) {
    if (message.role === 'you') {
        return `
            <li class="coach-msg coach-msg-you">
                ${message.selection ? `<blockquote class="coach-quote">${coachText(message.selection)}</blockquote>` : ''}
                <p class="coach-msg-text">${coachText(message.text)}</p>
            </li>`;
    }
    const script = !message.script ? '' : `
        <div class="coach-script">
            <pre>${coachText(message.script)}</pre>
            <div class="coach-actions">
                ${canEdit ? `<button type="button" class="btn btn-light" data-coach-action="insert" data-coach-message="${index}">${message.added ? 'Add it again' : 'Add to the script'}</button>` : ''}
                <button type="button" class="btn btn-light" data-coach-action="copy" data-coach-message="${index}">Copy</button>
            </div>
        </div>`;
    return `
        <li class="coach-msg coach-msg-coach">
            <p class="coach-msg-by"><i class="fc-icon-ai" aria-hidden="true"></i> Stanley</p>
            ${message.text ? `<p class="coach-msg-text">${coachText(message.text)}</p>` : ''}
            ${script}
        </li>`;
}

function coachChatHtml() {
    const busy = !coachState.chatBusy ? '' : `
        <li class="coach-busy" role="status"><span class="spinner-border spinner-border-sm" aria-hidden="true"></span>
            Stanley is writing…</li>`;
    const failed = coachState.chatFailed ? `<li class="coach-failed" role="alert">${coachText(coachState.chatFailed)}</li>` : '';
    return `
        <div class="coach-chat-head">
            <button type="button" class="btn btn-light coach-small" data-coach-action="show-review">
                <i class="bi bi-arrow-left" aria-hidden="true"></i> Back to the review</button>
        </div>
        <ol class="coach-scroll coach-chat-log list-unstyled">
            ${coachState.chat.map((message, index) => coachMessageHtml(message, index, Boolean(coachState.info?.can_review))).join('')}
            ${busy}${failed}
        </ol>`;
}

function coachBackToChatHtml() {
    const count = coachState.chat.length;
    return `
        <div class="coach-chat-head">
            <button type="button" class="btn btn-light coach-small" data-coach-action="show-chat">
                <i class="bi bi-chat-left-text" aria-hidden="true"></i> Back to your chat (${count === 1 ? '1 message' : `${count} messages`})</button>
        </div>`;
}

// The box shows only to someone who can run the coach on this project
function updateCoachChatForm() {
    const form = document.getElementById('coach-chat-form');
    if (!form) return;
    const info = coachState.info;
    form.hidden = !(info && info.available && info.connected && info.can_review);
    const send = document.getElementById('coach-chat-send');
    if (send) send.disabled = coachState.chatBusy;
    renderCoachChatMenu();
}

// The ⋯ menu above Send: which model Stanley uses, a fresh start and the settings
function coachChatMenuHtml(info, chatLength) {
    const current = info.model;
    const models = (info.models || []).map(model => `
        <li><button type="button" class="dropdown-item" role="menuitemradio" aria-checked="${model.id === current}"
                    data-coach-action="model" data-coach-model="${coachText(model.id)}">
            <i class="bi bi-check2${model.id === current ? '' : ' invisible'}" aria-hidden="true"></i> ${coachText(model.label)}</button></li>`).join('');
    return `
        ${models ? `<li><h6 class="dropdown-header">Model for Stanley</h6></li>${models}<li><hr class="dropdown-divider"></li>` : ''}
        <li><button type="button" class="dropdown-item" data-coach-action="clear-chat"${chatLength && !coachState.chatBusy ? '' : ' disabled'}>
            <i class="bi bi-eraser" aria-hidden="true"></i> Clear chat</button></li>
        <li><a class="dropdown-item" href="/profile#ai-coach"><i class="bi bi-gear" aria-hidden="true"></i> AI coach settings</a></li>`;
}

function renderCoachChatMenu() {
    const menu = document.getElementById('coach-chat-menu');
    if (menu && coachState.info) menu.innerHTML = coachChatMenuHtml(coachState.info, coachState.chat.length);
}

// The model is the account's own choice, so reviews use it too
async function chooseCoachModel(model) {
    if (!coachState.info || !model || model === coachState.info.model) return;
    try {
        await apiRequest('/api/me/ai/settings', { method: 'PUT', body: JSON.stringify({ deep_model: model }) });
        await loadCoachInfo();
    } catch (error) {
        if (typeof showFlashMessage === 'function') {
            showFlashMessage(error.message || "Couldn't change the model. Check your connection and try again.", 'danger');
        }
    }
}

function scrollCoachChatToEnd() {
    const log = document.querySelector('#coach-body .coach-chat-log');
    if (log) log.scrollTop = log.scrollHeight;
}

// The words selected in the script and the section the caret is in
function coachEditorPlace() {
    const editor = document.getElementById('markdown-editor');
    if (!editor) return { section: '', selection: '' };
    const from = editor.selectionStart || 0;
    const to = editor.selectionEnd || from;
    return { section: coachSectionAt(editor.value, from), selection: editor.value.slice(from, to).trim().slice(0, 4000) };
}

async function sendCoachChat(text) {
    const words = String(text || '').trim();
    if (!words || coachState.chatBusy || !coachState.info) return false;
    const place = coachEditorPlace();
    coachState.chat.push({ role: 'you', text: words, selection: place.selection });
    coachState.view = 'chat';
    coachState.chatBusy = true;
    coachState.chatFailed = '';
    saveCoachChat();
    renderCoachPanel();
    try {
        // Stanley reads the saved script, so typing still waiting goes first
        if (typeof flushScriptSave === 'function') await flushScriptSave();
        const answer = await apiRequest(`/api/storyboards/${checksProjectId()}/coach/chat`, {
            method: 'POST',
            body: JSON.stringify({ messages: coachChatMessages(coachState.chat), ...place }),
        });
        coachState.chat.push({ role: 'coach', text: answer.answer, script: answer.script || '' });
        saveCoachChat();
    } catch (error) {
        coachState.chatFailed = error.message || "Couldn't reach Stanley. Check your connection and try again.";
    }
    coachState.chatBusy = false;
    renderCoachPanel();
    return true;
}

function addCoachScript(message) {
    const editor = document.getElementById('markdown-editor');
    if (!editor || !message.script || editor.readOnly) return false;
    const place = coachInsertion(editor.value, editor.selectionEnd || 0, message.script);
    editor.focus({ preventScroll: true });
    // As typed, so the editor's undo, save and pins follow it
    if (typeof insertEditorText !== 'function' || !insertEditorText(editor, place.at, place.at, place.text)) {
        if (typeof insertEditorText !== 'function') editor.setRangeText(place.text, place.at, place.at, 'end');
        editor.dispatchEvent(new Event('input', { bubbles: true }));
    }
    const line = editor.value.slice(0, place.at).split('\n').length;
    if (typeof scrollEditorToLine === 'function') scrollEditorToLine(editor, line);
    message.added = true;
    saveCoachChat();
    renderCoachPanel();
    if (typeof showFlashMessage === 'function') showFlashMessage('Added to the script. Undo takes it out.', 'success');
    return true;
}

async function copyCoachScript(message) {
    try {
        await navigator.clipboard.writeText(message.script);
        if (typeof showFlashMessage === 'function') showFlashMessage('Copied.', 'success');
    } catch (error) {
        if (typeof showFlashMessage === 'function') showFlashMessage("Couldn't copy. Select the text and copy it instead.", 'danger');
    }
}

// Returns true when the click was one of the chat's own buttons
function onCoachChatClick(button) {
    const action = button.dataset.coachAction;
    const message = coachState.chat[Number(button.dataset.coachMessage)];
    if (action === 'show-review' || action === 'show-chat') {
        coachState.view = action === 'show-chat' ? 'chat' : 'review';
        renderCoachPanel();
    } else if (action === 'clear-chat') {
        coachState.chat = [];
        coachState.chatFailed = '';
        coachState.view = 'review';
        saveCoachChat();
        renderCoachPanel();
    } else if (action === 'model') chooseCoachModel(button.dataset.coachModel);
    else if (action === 'insert' && message) addCoachScript(message);
    else if (action === 'copy' && message) copyCoachScript(message);
    else return false;
    return true;
}

function initCoachChatForm() {
    const form = document.getElementById('coach-chat-form');
    const input = document.getElementById('coach-chat-input');
    if (!form || !input || form.dataset.ready) return;
    form.dataset.ready = 'true';
    const send = () => {
        const words = input.value;
        if (!words.trim() || coachState.chatBusy) return;
        input.value = '';
        sendCoachChat(words);
    };
    form.addEventListener('submit', (event) => {
        event.preventDefault();
        send();
    });
    input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
            event.preventDefault();
            send();
        }
    });
}

function renderCoachPanel() {
    const body = document.getElementById('coach-body');
    if (!body) return;
    const info = coachState.info;
    if (!info) {
        body.innerHTML = coachState.failed
            ? `<div class="coach-scroll">${coachFailedHtml()}</div>`
            : '<div class="coach-scroll"><p class="coach-muted" role="status">Loading…</p></div>';
        return;
    }
    updateCoachChatForm();
    if (coachState.view === 'chat' && coachState.chat.length) {
        body.innerHTML = coachChatHtml();
        scrollCoachChatToEnd();
        return;
    }
    if (coachState.view === 'rubric') {
        body.innerHTML = coachLooksForHtml(info, coachState.rubricItem);
        return;
    }
    const back = coachState.chat.length ? coachBackToChatHtml() : '';
    const impact = coachImpact(checksState.impact);
    if (impact) body.innerHTML = back + coachReviewHtml(info, impact, coachFindings(checksState.findings), coachEditorText());
    else if (info.connected || !info.can_review) body.innerHTML = back + coachIntroHtml(info);
    else body.innerHTML = coachConnectHtml(info);
}

// An AI connected in the settings dialog shows here as soon as the dialog closes
if (typeof window !== 'undefined') {
    window.addEventListener('filmcolab:settings-changed', () => {
        if (document.getElementById('coach-body') && typeof checksProjectId === 'function' && checksProjectId()) loadCoachInfo();
    });
}

async function loadCoachInfo() {
    try {
        coachState.info = await apiRequest(`/api/storyboards/${checksProjectId()}/coach`);
        coachState.failed = '';
    } catch (error) {
        coachState.failed = "Couldn't load the AI coach. Check your connection and try again.";
    }
    renderCoachPanel();
}

// What a review sent back is what the Checks tab shows too
function takeCoachChecks(answer) {
    checksState.findings = answer.findings || [];
    checksState.counts = answer.counts || {};
    checksState.impact = answer.impact;
    checksState.canEdit = Boolean(answer.can_edit);
    if (typeof updateHighlight === 'function') updateHighlight();
    if (typeof renderFindings === 'function') renderFindings();
    else if (typeof updateSheetTabs === 'function') updateSheetTabs();
}

async function runCoachReview() {
    if (coachState.busy || !coachState.info) return;
    coachState.busy = true;
    coachState.failed = '';
    coachState.view = 'review';
    renderCoachPanel();
    try {
        // The review reads the saved script, so typing still waiting goes first
        if (typeof flushScriptSave === 'function') await flushScriptSave();
        const answer = await apiRequest(`/api/storyboards/${checksProjectId()}/coach/review`, { method: 'POST' });
        takeCoachChecks(answer);
        coachState.info.last_review = answer.last_review;
    } catch (error) {
        coachState.failed = error.message || "Couldn't finish the review. Check your connection and try again.";
    }
    coachState.busy = false;
    renderCoachPanel();
}

async function coachNoteAction(finding, action) {
    // The buttons do what the Checks tab's do, so the two always agree
    await loadChecksPane();
    if (action === 'use') await findingAction(finding, 'suggestion');
    else if (action === 'rewrite') await findingAction(finding, 'accepted');
    else if (action === 'dismiss') {
        try {
            await saveFinding(finding, 'dismissed');
        } catch (error) {
            showFlashMessage(error.message, 'danger');
        }
    }
    renderCoachPanel();
}

function onCoachClick(event) {
    const button = event.target.closest('[data-coach-action]');
    if (button && button.dataset.coachAction === 'review') {
        runCoachReview();
        return;
    }
    if (button && button.dataset.coachAction === 'rubric') {
        showCoachLooksFor(button.dataset.coachItem);
        return;
    }
    if (button && onCoachChatClick(button)) return;
    const card = event.target.closest('[data-coach-finding]');
    if (!card) return;
    const finding = checksState.findings.find(f => f.id === Number(card.dataset.coachFinding));
    if (!finding) return;
    if (button) {
        coachNoteAction(finding, button.dataset.coachAction);
        return;
    }
    // A click on the card scrolls the script to its line and selects it
    checksState.active = finding.id;
    if (typeof updateHighlight === 'function') updateHighlight();
    if (typeof renderFindings === 'function') renderFindings();
    renderCoachPanel();
    showCoachNoteInScript(finding);
}

// Scrolls the script editor to a note's passage, a third of the way down like
// the outline does, and selects it. A selection alone does not scroll a textarea.
function showCoachNoteInScript(finding) {
    const editor = document.getElementById('markdown-editor');
    const where = editor && placeFinding(editor.value, finding.quote);
    if (!where) return false;
    const line = editor.value.slice(0, where.from).split('\n').length - 1;
    if (typeof scrollEditorToLine === 'function') scrollEditorToLine(editor, line);
    const narrow = typeof isNarrowSheet === 'function' && isNarrowSheet();
    if (!narrow) {
        editor.focus({ preventScroll: true });
        editor.setSelectionRange(where.from, where.to);
    }
    return true;
}

// Shows one note's card, as "See the AI coach's note" in the script's right-click
// menu asks. False when the panel has no card for it.
function showCoachNote(id) {
    checksState.active = id;
    coachState.view = 'review';
    if (typeof updateHighlight === 'function') updateHighlight();
    if (typeof renderFindings === 'function') renderFindings();
    renderCoachPanel();
    const card = document.querySelector(`#coach-body [data-coach-finding="${id}"]`);
    if (!card) return false;
    card.scrollIntoView({ block: 'nearest' });
    card.focus({ preventScroll: true });
    return true;
}

function initCoachPanel() {
    const panel = document.getElementById('coach-panel');
    if (!panel) return null;
    if (!panel.dataset.ready) {
        panel.dataset.ready = 'true';
        panel.addEventListener('click', onCoachClick);
        initCoachChatForm();
        loadCoachChat();
    }
    renderCoachPanel();
    // Fresh each time it opens: a key may have been added on another tab
    return loadCoachInfo();
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { coachLooksForHtml, coachRulesWords, coachCost, coachSectionAt, coachFindings, coachImpact, coachBarLevel, coachInsertion, coachChatMessages, coachChatMenuHtml };
}
