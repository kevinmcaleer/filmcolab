// ============================================
// Script view and Storyboard view (issue 370)
// ============================================
// The Script and Storyboard stages in the top bar switch what the page shows:
// the script with the sheet under it, or the shots at full height with the
// script folded to its status line. Remembered for each project on this device.

const PROJECT_VIEWS = ['script', 'storyboard'];
let projectView = 'script';

function projectViewKey() {
    return `filmcolab.view.${storyboardId}`;
}

function showProjectView(view, { focus = false, remember = true } = {}) {
    if (!PROJECT_VIEWS.includes(view)) return;
    projectView = view;
    const workspace = document.getElementById('workspace');
    if (workspace) workspace.dataset.projectView = view;
    if (typeof setStageBarView === 'function') setStageBarView(view);
    if (typeof sendPresenceHello === 'function') sendPresenceHello();
    if (remember) {
        try {
            localStorage.setItem(projectViewKey(), view);
        } catch (error) {
            // Private windows can refuse storage; the view still changes
        }
    }
    if (view === 'script') {
        // The current-line band is measured from an editor that is on show
        if (typeof updateEditorCueLine === 'function') updateEditorCueLine();
        if (focus) document.getElementById('markdown-editor')?.focus();
    } else if (focus) {
        // The shots, unless a panel has their place in the sheet
        document.querySelector('.cards-pane .shot-card, .cards-pane button:not([hidden])')?.focus?.();
    }
}

function restoreProjectView() {
    let saved = null;
    try {
        saved = localStorage.getItem(projectViewKey());
    } catch (error) {
        // Unreadable: the script view
    }
    showProjectView(PROJECT_VIEWS.includes(saved) ? saved : 'script', { remember: false });
}
