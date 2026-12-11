// Unsaved script text kept on this device (issue #298). Every change in the
// script editor is written here straight away and cleared once the server has
// the same text, so a crash, a closed tab or being logged out loses nothing.

const SCRIPT_DRAFT_PREFIX = 'fc-script-draft:';

function scriptDraftKey(storyboardId) {
    return SCRIPT_DRAFT_PREFIX + storyboardId;
}

function saveScriptDraft(storyboardId, text) {
    try {
        localStorage.setItem(scriptDraftKey(storyboardId), JSON.stringify({ text, savedAt: Date.now() }));
    } catch (error) {
        // Storage full or blocked: the server copy is all there is
        console.warn('Could not keep the script on this device', error);
    }
}

function readScriptDraft(storyboardId) {
    try {
        const draft = JSON.parse(localStorage.getItem(scriptDraftKey(storyboardId)));
        return draft && typeof draft.text === 'string' ? draft : null;
    } catch (error) {
        return null;
    }
}

function clearScriptDraft(storyboardId) {
    localStorage.removeItem(scriptDraftKey(storyboardId));
}

// Clears the draft once the server holds exactly that text
function settleScriptDraft(storyboardId, savedText) {
    const draft = readScriptDraft(storyboardId);
    if (draft && draft.text === savedText) clearScriptDraft(storyboardId);
}

function draftTimeLabel(savedAt) {
    const when = new Date(savedAt);
    const time = when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const sameDay = when.toDateString() === new Date().toDateString();
    return sameDay ? time : `${when.toLocaleDateString([], { day: 'numeric', month: 'short' })} at ${time}`;
}

// Offers a draft that differs from the saved script. Resolves true when the
// draft was restored through `restore(text)`.
async function offerScriptDraft(storyboardId, savedText, restore) {
    const draft = readScriptDraft(storyboardId);
    if (!draft) return false;
    if (draft.text === savedText) {
        clearScriptDraft(storyboardId);
        return false;
    }
    const restoreIt = await askConfirm({
        title: 'Restore your unsaved script?',
        body: `This device has changes from ${draftTimeLabel(draft.savedAt)} that weren't saved. Restore them, or cancel to keep the saved script.`,
        confirmLabel: 'Restore',
        danger: false,
    });
    if (!restoreIt) {
        clearScriptDraft(storyboardId);
        return false;
    }
    restore(draft.text);
    return true;
}
