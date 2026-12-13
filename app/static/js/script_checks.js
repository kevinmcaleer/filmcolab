// Script checks (issue #457): review notes and fact checks shown on the lines
// they quote, in their own colour, and the impact score whose Revise verdict
// holds the Publish steps. The Checks tab lists them; each can be accepted
// (the line is selected for a rewrite), marked fixed, dismissed or reopened.

const checksState = { findings: [], counts: {}, impact: null, canEdit: false, showClosed: false, active: null };
const FINDING_TO_DO = ['open', 'accepted'];
const FINDING_STATUS_WORDS = { accepted: 'Rewriting', fixed: 'Fixed', dismissed: 'Dismissed', replaced: 'Replaced' };

function checksText(value) {
    const span = document.createElement('span');
    span.textContent = value == null ? '' : String(value);
    return span.innerHTML;
}

function checksProjectId() {
    return typeof storyboardId !== 'undefined' ? storyboardId : parseInt(window.location.pathname.split('/')[2], 10);
}

// Where the quote is in the text: exactly, or with spacing, case and markup between words ignored
function placeFinding(text, quote) {
    const wanted = String(quote || '').trim();
    if (!wanted || !text) return null;
    const at = text.indexOf(wanted);
    if (at >= 0) return { from: at, to: at + wanted.length };
    const words = wanted.match(/\w+|[^\w\s]/g);
    if (!words) return null;
    const escaped = words.map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const match = new RegExp(escaped.join('[\\s*_`>#-]*'), 'i').exec(text);
    return match ? { from: match.index, to: match.index + match[0].length } : null;
}

function findingIsOpen(finding) {
    return FINDING_TO_DO.includes(finding.status);
}

function openFindingCount() {
    return checksState.findings.filter(findingIsOpen).length;
}

function findingCount() {
    return checksState.findings.length;
}

// Severity sets the colour: high, medium, low; a fact check is "fact"
function findingLevel(finding) {
    if (finding.kind === 'fact_check') return 'fact';
    return finding.severity || 'medium';
}

// Marks for the editor's highlight backdrop (see markedLineHtml in comment_pins.js)
function scriptFindingMarks(text) {
    return checksState.findings.filter(findingIsOpen).flatMap(finding => {
        const where = placeFinding(text, finding.quote);
        return where ? [{ ...where, id: finding.id, finding: true, level: findingLevel(finding),
                          active: finding.id === checksState.active }] : [];
    });
}

function editorText() {
    const editor = document.getElementById('markdown-editor');
    return editor ? editor.value : '';
}

function findingLabel(finding) {
    if (finding.kind === 'fact_check') return finding.verdict ? `Fact check: ${finding.verdict}` : 'Fact check';
    return finding.severity ? `Review, ${finding.severity}` : 'Review';
}

function findingHtml(finding) {
    const open = findingIsOpen(finding);
    const actions = !checksState.canEdit ? '' : open ? `
        <div class="checks-actions">
            ${finding.status === 'open' ? `<button type="button" class="btn btn-light" data-finding-action="accepted">Rewrite</button>` : ''}
            ${finding.suggestion ? `<button type="button" class="btn btn-light" data-finding-action="suggestion">Use the suggestion</button>` : ''}
            <button type="button" class="btn btn-light" data-finding-action="fixed">Fixed</button>
            <button type="button" class="btn btn-light" data-finding-action="dismissed">Dismiss</button>
        </div>` : `
        <div class="checks-actions">
            <button type="button" class="btn btn-light" data-finding-action="open">Reopen</button>
        </div>`;
    return `
        <li class="checks-item checks-${findingLevel(finding)}${open ? '' : ' closed'}${finding.id === checksState.active ? ' active' : ''}"
            data-finding-id="${finding.id}">
            <p class="checks-label">${checksText(findingLabel(finding))}
                ${FINDING_STATUS_WORDS[finding.status] ? `<span class="checks-status">${FINDING_STATUS_WORDS[finding.status]}</span>` : ''}</p>
            ${finding.quote ? `<blockquote class="checks-quote">${checksText(finding.quote)}</blockquote>` : ''}
            <p class="checks-finding">${checksText(finding.finding)}</p>
            ${finding.suggestion ? `<p class="checks-suggestion">Suggested: ${checksText(finding.suggestion)}</p>` : ''}
            ${finding.source ? `<p class="checks-source">Source: ${checksText(finding.source)}</p>` : ''}
            ${finding.reason ? `<p class="checks-source">Why: ${checksText(finding.reason)}</p>` : ''}
            <p class="checks-byline">${checksText(finding.written_by || '')}${finding.written_source === 'assistant' ? ' (your assistant)' : ''} · pass ${finding.pass_number}</p>
            ${actions}
        </li>`;
}

function impactHtml(impact) {
    const dimensions = (impact.dimensions || []).map(d => `
        <li><span>${checksText(d.name)}</span><span>${checksText(d.score)}${d.weight != null ? ` <span class="checks-weight">× ${checksText(d.weight)}</span>` : ''}</span></li>`).join('');
    const held = impact.holds_publish;
    return `
        <p class="checks-impact-verdict checks-verdict-${impact.verdict}">
            ${impact.verdict === 'ship' ? 'Ship' : 'Revise'}${impact.overall != null ? ` · ${impact.overall}/100` : ''}</p>
        ${held ? '<p class="checks-impact-held">Publish waits for a better score.</p>' : ''}
        ${impact.verdict === 'revise' && !held ? `<p class="checks-source">Let through by ${checksText(impact.cleared_by)}</p>` : ''}
        ${impact.summary ? `<p class="checks-finding">${checksText(impact.summary)}</p>` : ''}
        ${dimensions ? `<ul class="list-unstyled checks-dimensions">${dimensions}</ul>` : ''}
        ${held && checksState.canEdit ? '<button type="button" class="btn btn-light" id="checks-clear-hold">Let it through</button>' : ''}`;
}

function renderFindings() {
    const text = editorText();
    const shown = checksState.findings.filter(f => checksState.showClosed || findingIsOpen(f));
    const placed = shown.filter(f => !findingIsOpen(f) || placeFinding(text, f.quote) || !f.quote);
    const unplaced = shown.filter(f => !placed.includes(f));
    // Placed ones in script order
    placed.sort((a, b) => ((placeFinding(text, a.quote) || { from: Infinity }).from)
        - ((placeFinding(text, b.quote) || { from: Infinity }).from));
    document.getElementById('checks-list').innerHTML = placed.map(findingHtml).join('');
    document.getElementById('checks-unplaced').innerHTML = unplaced.map(findingHtml).join('');
    document.getElementById('checks-unplaced-section').hidden = unplaced.length === 0;
    const open = openFindingCount();
    document.getElementById('checks-summary').textContent = open
        ? `${open} to deal with${unplaced.length ? `, ${unplaced.length} no longer in the script` : ''}.`
        : (checksState.findings.length ? 'Nothing left to deal with.' : 'No review notes or fact checks yet.');
    const impact = document.getElementById('checks-impact');
    impact.hidden = !checksState.impact;
    impact.innerHTML = checksState.impact ? impactHtml(checksState.impact) : '';
    if (typeof updateSheetTabs === 'function') updateSheetTabs();
}

async function loadFindings({ quiet = false } = {}) {
    try {
        const answer = await apiRequest(`/api/storyboards/${checksProjectId()}/checks`);
        checksState.findings = answer.findings || [];
        checksState.counts = answer.counts || {};
        checksState.impact = answer.impact;
        checksState.canEdit = Boolean(answer.can_edit);
    } catch (error) {
        if (!quiet) showFlashMessage("Couldn't load the checks. Check your connection and try again.", 'danger');
        return;
    }
    renderFindings();
    if (typeof updateHighlight === 'function') updateHighlight();
}

// Select the finding's passage in the editor, ready to type over it
function selectFinding(finding) {
    const editor = document.getElementById('markdown-editor');
    const where = editor && placeFinding(editor.value, finding.quote);
    if (!where) return false;
    editor.focus();
    editor.setSelectionRange(where.from, where.to);
    return true;
}

async function saveFinding(finding, status, reason) {
    const saved = await apiRequest(`/api/storyboards/${checksProjectId()}/findings/${finding.id}`, {
        method: 'PUT', body: JSON.stringify(reason ? { status, reason } : { status }) });
    const index = checksState.findings.findIndex(f => f.id === finding.id);
    if (index >= 0 && saved) checksState.findings[index] = saved;
    renderFindings();
    if (typeof updateHighlight === 'function') updateHighlight();
}

async function findingAction(finding, action) {
    try {
        if (action === 'accepted') {
            selectFinding(finding);
            await saveFinding(finding, 'accepted');
        } else if (action === 'suggestion') {
            const editor = document.getElementById('markdown-editor');
            const where = editor && placeFinding(editor.value, finding.quote);
            if (!where) return;
            editor.focus();
            // As typed, so the editor's undo, save and pins follow it
            const typed = typeof insertEditorText === 'function'
                && insertEditorText(editor, where.from, where.to, finding.suggestion);
            if (!typed) {
                if (typeof insertEditorText !== 'function') editor.setRangeText(finding.suggestion, where.from, where.to, 'end');
                editor.dispatchEvent(new Event('input', { bubbles: true }));
            }
            await saveFinding(finding, 'fixed');
        } else if (action === 'dismissed') {
            const reason = await askText({ title: 'Dismiss this check', label: 'Why (optional)', confirmLabel: 'Dismiss' });
            if (reason === null || reason === undefined) return;
            await saveFinding(finding, 'dismissed', reason);
        } else {
            await saveFinding(finding, action);
        }
    } catch (error) {
        showFlashMessage(error.message, 'danger');
    }
}

async function clearPublishHold() {
    try {
        checksState.impact = await apiRequest(`/api/storyboards/${checksProjectId()}/impact/clear`, { method: 'POST' });
        renderFindings();
        if (typeof refreshStageBar === 'function') refreshStageBar();
    } catch (error) {
        showFlashMessage(error.message, 'danger');
    }
}

function wireScriptChecks() {
    const pane = document.getElementById('checks-pane');
    if (!pane) return;
    pane.addEventListener('click', (event) => {
        if (event.target.closest('#checks-clear-hold')) {
            clearPublishHold();
            return;
        }
        const item = event.target.closest('[data-finding-id]');
        if (!item) return;
        const finding = checksState.findings.find(f => f.id === Number(item.dataset.findingId));
        if (!finding) return;
        const button = event.target.closest('[data-finding-action]');
        if (button) {
            findingAction(finding, button.dataset.findingAction);
            return;
        }
        checksState.active = finding.id;
        selectFinding(finding);
        renderFindings();
        if (typeof updateHighlight === 'function') updateHighlight();
    });
    document.getElementById('checks-show-closed').addEventListener('change', (event) => {
        checksState.showClosed = event.target.checked;
        renderFindings();
    });
    loadFindings({ quiet: true });
}

document.addEventListener('DOMContentLoaded', wireScriptChecks);
