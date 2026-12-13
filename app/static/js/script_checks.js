// Script checks (issue #457): review notes and fact checks shown on the lines
// they quote, in their own colour, and the impact score whose Revise verdict
// holds the Publish steps. The Checks tab lists them; each can be accepted
// (the line is selected for a rewrite), marked fixed, dismissed or reopened;
// that list is in script_checks_pane.js, fetched when the tab first opens.

const checksState = { findings: [], counts: {}, impact: null, canEdit: false, showClosed: false, active: null };
const FINDING_TO_DO = ['open', 'accepted'];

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
    if (typeof updateHighlight === 'function') updateHighlight();
    const pane = document.getElementById('checks-pane');
    if (typeof renderFindings !== 'function' && pane && !pane.hidden) {
        try { await loadChecksPane(); } catch (error) { return; }
    }
    if (typeof renderFindings === 'function') renderFindings();
    else if (typeof updateSheetTabs === 'function') updateSheetTabs();
}

// The Checks tab's list and buttons (script_checks_pane.js) are fetched the
// first time the tab opens, so the project page loads less
const CHECKS_SCRIPT_VERSION = new URLSearchParams((document.currentScript?.src || '').split('?')[1] || '').get('v') || '';
let checksPaneScript = null;

function loadChecksPane() {
    if (!checksPaneScript) {
        checksPaneScript = new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = `/static/js/script_checks_pane.js${CHECKS_SCRIPT_VERSION ? `?v=${CHECKS_SCRIPT_VERSION}` : ''}`;
            script.onload = () => { wireChecksPane(); resolve(); };
            script.onerror = () => {
                checksPaneScript = null;
                showFlashMessage("Couldn't open the checks. Check your connection and try again.", 'danger');
                reject(new Error('not loaded'));
            };
            document.body.appendChild(script);
        });
    }
    return checksPaneScript;
}

function wireScriptChecks() {
    if (!document.getElementById('checks-pane')) return;
    if (typeof wireChecksPane === 'function') wireChecksPane();
    loadFindings({ quiet: true });
}

document.addEventListener('DOMContentLoaded', wireScriptChecks);
