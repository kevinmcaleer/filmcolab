// The stage bar (issues 331, 370): the stages of one video in the top bar, each
// a link to its page, the place you are marked like a pressed segment, and one
// button that names the next step. On the project page Script and Storyboard
// switch the view (showProjectView in storyboard_detail.js).
// It reads the workflow map's steps, so steps FilmColab ticks itself (the
// read-through, filming, the Final Cut Pro export, a linked video) move it on.

// The stages in the bar. Develop is agent work before the script, so it stays on the map.
// Slides (issue 445) and Build (issue #460) show only in projects that have them.
const STAGE_BAR_STAGES = [
    ['script', 'Script'], ['storyboard', 'Storyboard'], ['slides', 'Slides'], ['build', 'Build'], ['rehearse', 'Rehearse'],
    ['shoot', 'Shoot'], ['edit', 'Edit'], ['publish', 'Publish'], ['learn', 'Learn'],
];

// Where each stage's work happens, under /storyboards/{id}
const STAGE_BAR_PAGES = {
    script: '#script', storyboard: '#storyboard', build: '/build', slides: '/slides', rehearse: '/teleprompter', shoot: '/shoot',
    edit: '/edit', publish: '#videos', learn: '#stats',
};

// Pages a step can name (workflow_steps.STEP_PAGES)
const STEP_BAR_PAGES = {
    project: '#script', build: '/build', slides: '/slides', teleprompter: '/teleprompter', shoot: '/shoot', companion: '/companion', edit: '/edit',
    videos: '#videos',
};

// Pages with a primary button of their own: the next step is a light button there
const PAGES_WITH_OWN_PRIMARY = ['edit'];

let stageBarSteps = null;

function stageBarBase(bar) {
    return `/storyboards/${bar.dataset.storyboardId}`;
}

// A path under the project: "#stats" stays a hash on the project page itself
function stageBarHref(bar, path) {
    return `${stageBarBase(bar)}${path}`;
}

function stageBarFinished(step) {
    return step.status === 'done' || step.status === 'skipped';
}

// The next step a person does: agents run their own steps
function nextStageBarStep(steps) {
    return steps.find(step => step.kind !== 'agent' && !stageBarFinished(step)) || null;
}

// The button's words for the next step
function nextStepLabel(step, list) {
    const left = Math.max(0, (list.shots_total || 0) - (list.shots_filmed || 0));
    switch (step.key) {
        case 'finish_script': return 'Next: Finish the script';
        case 'check_shots': return 'Next: Check the shots';
        case 'make_slides': return 'Next: Make the slides';
        case 'read_through': return 'Next: Read it through';
        case 'film': return left ? `Next: Film ${countOf(left, 'shot')}` : 'Next: Film the shots';
        case 'export_fcpxml': return 'Next: Send to Final Cut Pro';
        case 'edit': return 'Next: Edit and upload a cut';
        case 'share_cut': return 'Next: Send the cut for review';
        case 'review_notes': return 'Next: Work through the notes';
        case 'upload': return 'Next: Link the published video';
        case 'review_results': return 'Next: See how it did';
        default: return `Next: ${step.name}`;
    }
}

// Where the button goes; the Final Cut Pro export is on the Edit page
function nextStepHref(bar, step) {
    if (step.key === 'export_fcpxml') return stageBarHref(bar, '/edit');
    if (step.page && STEP_BAR_PAGES[step.page]) return stageBarHref(bar, STEP_BAR_PAGES[step.page]);
    return stageBarHref(bar, STAGE_BAR_PAGES[step.stage] || '/workflow');
}

// "1 of 6" beside Shoot while shots are still to film; "3 left" beside Edit
// (issue 436); review notes and fact checks to deal with beside Script, and
// Held beside Publish (issue #457)
function stageCount(stage, list) {
    if (stage === 'edit' && list.edit_left) return `${list.edit_left} left`;
    if (stage === 'script' && list.findings_open) return `${list.findings_open} to check`;
    if (stage === 'script' && list.notes_open) return `${list.notes_open} ${list.notes_open === 1 ? 'note' : 'notes'}`;
    if (stage === 'build' && list.build_needed_left) return `${list.build_needed_left} needed`;
    if (stage === 'publish' && list.publish_held) return 'Held';
    if (stage === 'publish' && list.requirements_missing) return `${list.requirements_missing} missing`;
    if (list.late_stage === stage) return 'Late';
    if (stage !== 'shoot' || !list.shots_total) return '';
    return `${list.shots_filmed} of ${list.shots_total}`;
}

// Which stage this page is: on the project page, the view on show
function stageBarHere(bar) {
    return bar.dataset.page === 'project' ? (bar.dataset.view || 'script') : bar.dataset.page;
}

// Mark the place you are, and name it on the narrow window's chip
function markStageBarHere() {
    const bar = document.getElementById('stage-bar');
    if (!bar) return;
    const here = stageBarHere(bar);
    let label = '';
    bar.querySelectorAll('.stage-bar-stage a').forEach(link => {
        const isHere = link.dataset.stage === here;
        link.classList.toggle('here', isHere);
        if (isHere || (!label && link.getAttribute('aria-current') === 'step')) label = link.dataset.label;
    });
    const hereLink = bar.querySelector('.stage-bar-stage a.here');
    if (hereLink) label = hereLink.dataset.label;
    const chip = document.getElementById('stage-bar-chip-label');
    if (chip) chip.textContent = label || 'Stages';
}

// The project page tells the bar which view is on show
function setStageBarView(view) {
    const bar = document.getElementById('stage-bar');
    if (!bar) return;
    bar.dataset.view = view;
    markStageBarHere();
}

function setStageBarOpen(open) {
    const bar = document.getElementById('stage-bar');
    if (!bar) return;
    bar.classList.toggle('open', open);
    document.getElementById('stage-bar-chip')?.setAttribute('aria-expanded', String(open));
}

// The stages this project shows: Slides only when it has a Slides step
function stageBarStages(steps) {
    const hasSlides = steps.some(step => step.stage === 'slides');
    return STAGE_BAR_STAGES.filter(([key]) => key !== 'slides' || hasSlides);
}

function renderStageBar(bar, list) {
    const steps = list.steps || [];
    const next = nextStageBarStep(steps);
    const current = next ? next.stage : 'learn';
    const stages = stageBarStages(steps).filter(([key]) => key !== 'build' || list.build_stage);
    const currentIndex = stages.findIndex(([key]) => key === current);
    const page = bar.dataset.page;
    const items = stages.map(([key, label], index) => {
        const inStage = steps.filter(step => step.stage === key);
        const done = inStage.length > 0 ? inStage.every(stageBarFinished) : index < currentIndex;
        const count = stageCount(key, list);
        const li = document.createElement('li');
        li.className = 'stage-bar-stage';
        const link = document.createElement('a');
        link.href = stageBarHref(bar, STAGE_BAR_PAGES[key]);
        link.dataset.stage = key;
        link.dataset.label = label;
        if (done) link.classList.add('done');
        if (key === current) link.setAttribute('aria-current', 'step');
        // Its due date from the schedule (issue #459)
        const due = (list.stage_dues || {})[key];
        if (due && !done) link.title = `${label} due ${formatDate(`${due}T00:00:00`)}`;
        if (list.late_stage === key) link.classList.add('late');
        if (done) {
            const tick = document.createElement('i');
            tick.className = 'bi bi-check2';
            tick.setAttribute('aria-hidden', 'true');
            link.append(tick);
        }
        link.append(document.createTextNode(label));
        if (done) {
            const state = document.createElement('span');
            state.className = 'visually-hidden';
            state.textContent = ', done';
            link.append(state);
        }
        if (count && !done) {
            const small = document.createElement('span');
            small.className = 'stage-bar-count';
            small.textContent = count;
            link.append(' ', small);
        }
        li.append(link);
        return li;
    });
    document.getElementById('stage-bar-stages').replaceChildren(...items);

    const map = document.getElementById('stage-bar-map');
    map.textContent = `Workflow map: ${list.done} of ${countOf(list.total, 'step')} done`;

    const button = document.getElementById('stage-bar-next');
    const light = PAGES_WITH_OWN_PRIMARY.includes(page);
    for (const el of [button, document.getElementById('stage-bar-steps')]) {
        el?.classList.toggle('btn-primary', !light);
        el?.classList.toggle('btn-light', light);
    }
    if (next) {
        button.textContent = nextStepLabel(next, list);
        button.href = nextStepHref(bar, next);
        button.hidden = false;
    } else {
        button.hidden = true;
    }
    bar.hidden = false;
    markStageBarHere();
    fitStageBar(bar);
    // Measured again once the fonts are in: before, the words can be wider
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => fitStageBar(bar));
}

// When the stages don't fit beside the site's links (a Build stage on a wide
// window), the bar folds them into the chip as on narrower windows (issue #460)
function fitStageBar(bar) {
    const row = bar.parentElement;
    if (!row || window.innerWidth <= 1200) {
        bar.classList.remove('compact');
        return;
    }
    bar.classList.remove('compact');
    if (bar.scrollWidth > bar.clientWidth + 1 || row.scrollWidth > row.clientWidth + 1) bar.classList.add('compact');
}

window.addEventListener('resize', () => {
    const bar = document.getElementById('stage-bar');
    if (bar && !bar.hidden) fitStageBar(bar);
});

// Read the steps again: after an export, on return from the teleprompter, when a shot is filmed
async function refreshStageBar() {
    const bar = document.getElementById('stage-bar');
    if (!bar || !bar.dataset.storyboardId || !getAuthToken()) return;
    try {
        stageBarSteps = await apiRequest(`/api/storyboards/${bar.dataset.storyboardId}/steps`);
        renderStageBar(bar, stageBarSteps);
    } catch (error) {
        // A project the person can't open has no bar
        bar.hidden = true;
    }
}

// On the project page itself, links to its own views and dialogs work without a reload
function followStageBarLink(event) {
    const link = event.target.closest('a[href]');
    const bar = document.getElementById('stage-bar');
    if (event.target.closest('#stage-bar-chip')) {
        setStageBarOpen(!bar.classList.contains('open'));
        return;
    }
    if (link) setStageBarOpen(false);
    if (!link || !bar || bar.dataset.page !== 'project') return;
    const url = new URL(link.href, window.location.href);
    // The edit companion opens in its narrow window beside Final Cut
    if (url.pathname === `${stageBarBase(bar)}/companion` && typeof openCompanion === 'function') {
        openCompanion(event);
        return;
    }
    if (url.pathname !== stageBarBase(bar) || !url.hash) return;
    if (typeof openProjectPlace !== 'function') return;
    event.preventDefault();
    openProjectPlace(url.hash);
}

// Quick notes (issue #456) fetch their code when the pencil is first pressed,
// or straight away when notes typed offline are still waiting to be sent
const STAGE_BAR_VERSION = new URLSearchParams((document.currentScript?.src || '').split('?')[1] || '').get('v') || '';
let quickNoteScript = null;

function loadQuickNoteScript() {
    if (typeof wireQuickNotes === 'function') return Promise.resolve();
    if (!quickNoteScript) {
        quickNoteScript = new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = `/static/js/quick_notes.js${STAGE_BAR_VERSION ? `?v=${STAGE_BAR_VERSION}` : ''}`;
            script.onload = () => { wireQuickNotes(); resolve(); };
            script.onerror = () => { quickNoteScript = null; reject(new Error('not loaded')); };
            document.body.appendChild(script);
        });
    }
    return quickNoteScript;
}

async function openQuickNote() {
    try {
        await loadQuickNoteScript();
        bootstrap.Modal.getOrCreateInstance(document.getElementById('quickNoteModal')).show();
    } catch (error) {
        showFlashMessage('Couldn\'t open quick notes. Check your connection and try again.', 'danger');
    }
}

function initQuickNoteButton() {
    const button = document.getElementById('quick-note-button');
    if (!button || !document.getElementById('quickNoteModal')) return;
    button.addEventListener('click', openQuickNote);
    let waiting = false;
    try { waiting = JSON.parse(localStorage.getItem('filmcolab.quickNotes') || '[]').length > 0; } catch (e) { /* private mode */ }
    if (waiting) loadQuickNoteScript().catch(() => {});
}

function initStageBar() {
    const bar = document.getElementById('stage-bar');
    if (!bar) return;
    bar.addEventListener('click', followStageBarLink);
    // The chip's list closes on a press elsewhere or Escape
    document.addEventListener('click', (event) => {
        if (!bar.contains(event.target)) setStageBarOpen(false);
    });
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && bar.classList.contains('open')) {
            setStageBarOpen(false);
            document.getElementById('stage-bar-chip')?.focus();
        }
    });
    initQuickNoteButton();
    refreshStageBar();
    // Steps tick on other pages (the teleprompter, the shoot list on a phone)
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') refreshStageBar();
    });
}

document.addEventListener('DOMContentLoaded', initStageBar);
