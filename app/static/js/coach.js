// The coach panel (epic #636, issues #626 and #627): a review of the script
// by the model on the person's own AI account. It runs only when the button
// is pressed. Its notes are review findings (script_checks.js), so they are
// underlined in the script and listed on the Checks tab too; here each one is
// a card with its fix. script_outline.js fetches this file with the panel.

const coachState = { info: null, busy: false, failed: '' };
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
                <span class="coach-chip">${coachText(coachRubricName(finding.category))}</span>
                <span>${COACH_LEVEL_WORDS[level] || COACH_LEVEL_WORDS.medium}</span>
                <span class="coach-note-where">${coachText(where ? section : 'No longer in the script')}</span>
            </p>
            ${finding.quote ? `<blockquote class="coach-quote">${coachText(finding.quote)}</blockquote>` : ''}
            <p class="coach-note-text">${coachText(finding.finding)}</p>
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
    const chips = info.rubric.map(item => `<li title="${coachText(item.checks)}">${coachText(item.name)}</li>`).join('');
    const rules = info.rules ? `<li>${info.rules === 1 ? '1 rule of yours' : `${info.rules} rules of yours`}</li>` : '';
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
                <p class="coach-muted">What it looks for</p>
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
    const impact = coachImpact(checksState.impact);
    if (impact) body.innerHTML = coachReviewHtml(info, impact, coachFindings(checksState.findings), coachEditorText());
    else if (info.connected || !info.can_review) body.innerHTML = coachIntroHtml(info);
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
    }
    renderCoachPanel();
    // Fresh each time it opens: a key may have been added on another tab
    return loadCoachInfo();
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { coachCost, coachSectionAt, coachFindings, coachImpact, coachBarLevel };
}
