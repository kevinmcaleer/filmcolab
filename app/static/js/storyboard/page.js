// The project page: sign-in check and first load

// Check authentication
if (!requireAuth()) {
    throw new Error('Not authenticated');
}

// Get storyboard ID from URL
const storyboardId = parseInt(window.location.pathname.split('/')[2]);
let storyboard = null;
let cards = [];
let scenes = [];  // Hierarchical structure: scenes with shots
let cardRecords = [];  // The scenes as the server last sent them; `scenes` is drawn from the script over these
let sceneSortable = null;
let shotSortables = [];  // Array of Sortable instances for each scene's shots
let websocket = null;
let wsReconnectAttempts = 0;
const MAX_RECONNECT_ATTEMPTS = 5;

// Load data on page load
document.addEventListener('DOMContentLoaded', async () => {
    // The teleprompter, in the tools menu
    const teleprompterLink = document.getElementById('teleprompter-link');
    if (teleprompterLink) teleprompterLink.href = `/storyboards/${storyboardId}/teleprompter`;
    // The brief, research and the rest of the video's notes (issue #454)
    const documentsLink = document.getElementById('documents-link');
    if (documentsLink) documentsLink.href = `/storyboards/${storyboardId}/documents`;
    const slidesLink = document.getElementById('slides-link');
    if (slidesLink) slidesLink.href = `/storyboards/${storyboardId}/slides`;
    // On this page the brand leads back to the list of projects
    document.querySelector('.navbar-brand')?.setAttribute('href', '/storyboards');
    // The new script editor, where it is switched on, takes the textarea's
    // place before anything listens to it (script_editor_cm.js)
    await startNewScriptEditor();
    if (typeof initScriptSpelling === 'function') initScriptSpelling();
    restoreProjectView();
    initStoryboardSheet();
    initTimeRail();
    initInsertDots();
    initScriptOutline();
    initShotTypeMenu();

    await loadStoryboard();
    await loadCharacters(false);
    await loadLocations(); // Load locations (for Locations section)
    await loadCards(true); // Then load cards and update markdown
    await initializeMarkdownEditor();
    // A PDF tab restored on page load opened before the script arrived
    if (sidebarState.open && sidebarState.tab === 'script') renderScript({ quiet: true });
    initializeWebSocket();
    initializeRemoteCarets();
    initShotTypeSync();

    // Comments pinned to the script
    initializeCommentsForm();
    initializeCommentPins();
    loadComments();
    // The workflow map and the stage bar on other pages link here with a place
    if (window.location.hash) openProjectPlace(window.location.hash);
    startWritingIfNew();
});

// A place on this page from the stage bar (issue 331): the script, the
// shots, the published videos and their numbers, or the Final Cut Pro export
function openProjectPlace(hash) {
    if (hash === '#script') {
        showProjectView('script', { focus: true });
    } else if (hash === '#storyboard') {
        showProjectView('storyboard', { focus: true });
    } else if (hash === '#videos' || hash === '#stats') {
        if (typeof openVideosModal === 'function') openVideosModal({ stats: hash === '#stats' });
    } else if (hash === '#export-fcpxml') {
        exportFCPXML();
    } else {
        return;
    }
    // A reload should not run the export again
    history.replaceState(null, '', window.location.pathname + window.location.search);
}

// A project just made (?start=1, issue #320) opens with the cursor at the end
// of its script, ready to type
function startWritingIfNew() {
    const params = new URLSearchParams(window.location.search);
    if (!params.has('start')) return;
    params.delete('start');
    const query = params.toString();
    history.replaceState(null, '', window.location.pathname + (query ? `?${query}` : '') + window.location.hash);
    const editor = document.getElementById('markdown-editor');
    if (!editor || isViewOnlyProject(storyboard)) return;
    editor.focus();
    editor.setSelectionRange(editor.value.length, editor.value.length);
}

// The page's buttons name their handler in data-page-action (and an argument in
// data-page-arg) instead of inline onclick, so markup and script stay apart (#68)
document.addEventListener('click', (event) => {
    const control = event.target.closest('[data-page-action]');
    const action = control && window[control.dataset.pageAction];
    if (typeof action !== 'function') return;
    if (control.matches('a[href="#"]')) event.preventDefault();
    action(...(control.dataset.pageArg === undefined ? [] : [control.dataset.pageArg]));
});

function openScriptView() {
    showProjectView('script', { focus: true });
}

function addSceneFromSheet() {
    raiseSheetIfFolded();
    addSceneFromButton();
}
