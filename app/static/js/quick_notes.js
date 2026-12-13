// Quick notes (issue #456): two taps from any page of a project, type, done.
// A note goes to the Build log or the Script notes. With no signal it waits
// on the device and is sent when the connection comes back. Each note can go
// into the script as a to-do in a section or a note on a shot, or be ticked off.

const QUICK_NOTE_QUEUE = 'filmcolab.quickNotes';
const QUICK_NOTE_TARGET = 'filmcolab.quickNoteTarget';
const quickNotes = { storyboardId: null, notes: [], places: { sections: [], shots: [] }, canEdit: true, placing: null };

function quickNoteText(value) {
    const span = document.createElement('span');
    span.textContent = value == null ? '' : String(value);
    return span.innerHTML;
}

function quickNoteKey() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function readQueue() {
    try { return JSON.parse(localStorage.getItem(QUICK_NOTE_QUEUE) || '[]'); } catch (e) { return []; }
}

function writeQueue(queue) {
    try { localStorage.setItem(QUICK_NOTE_QUEUE, JSON.stringify(queue)); } catch (e) { /* private mode */ }
}

// A lost connection (fetch fails, or the browser knows it is offline) keeps the note queued;
// an answer from the server, even a refusal, does not.
function isOffline(error) {
    return (typeof navigator !== 'undefined' && navigator.onLine === false) || error instanceof TypeError;
}

// Send every waiting note, of any project, oldest first. Returns how many went.
async function flushQuickNotes() {
    let queue = readQueue();
    let sent = 0;
    for (const item of [...queue]) {
        try {
            await apiRequest(`/api/storyboards/${item.storyboard_id}/quick-notes`, { method: 'POST',
                body: JSON.stringify({ text: item.text, target: item.target, client_key: item.client_key }) });
            sent += 1;
        } catch (error) {
            if (isOffline(error)) break;
        }
        queue = readQueue().filter(waiting => waiting.client_key !== item.client_key);
        writeQueue(queue);
    }
    return sent;
}

function setQuickNoteStatus(message) {
    const status = document.getElementById('quick-note-status');
    if (status) status.textContent = message;
}

async function saveQuickNote(event) {
    if (event) event.preventDefault();
    const box = document.getElementById('quick-note-text');
    const text = box.value.trim();
    if (!text) { box.focus(); return; }
    const target = (document.querySelector('input[name="quick-note-target"]:checked') || {}).value || 'script_notes';
    try { localStorage.setItem(QUICK_NOTE_TARGET, target); } catch (e) { /* private mode */ }
    const item = { storyboard_id: quickNotes.storyboardId, text, target, client_key: quickNoteKey(), at: new Date().toISOString() };
    writeQueue([...readQueue(), item]);
    box.value = '';
    box.focus();
    await flushQuickNotes();
    const waiting = readQueue().some(queued => queued.client_key === item.client_key);
    const where = target === 'build_log' ? 'Build log' : 'Script notes';
    setQuickNoteStatus(waiting ? `No connection. Kept on this device, sent to ${where} when you're back online.` : `Saved to ${where}.`);
    await loadQuickNotes();
}

function placeOptions(placedAs) {
    const list = placedAs === 'shot' ? quickNotes.places.shots : quickNotes.places.sections;
    return list.map((place, index) => `<option value="${index}">${quickNoteText(place.label)}</option>`).join('');
}

function quickNoteHtml(note) {
    const waiting = note.waiting;
    const closed = note.status !== 'open';
    let meta = waiting ? 'Waiting for a connection' : note.target_label;
    if (note.status === 'placed') meta += note.placed_as === 'shot' ? `, a note on ${note.placed_at}` : `, a to-do under ${note.placed_at}`;
    if (note.status === 'done') meta += ', dealt with';
    const placing = quickNotes.placing && quickNotes.placing.id === note.id ? quickNotes.placing.as : null;
    let actions = '';
    if (!waiting && quickNotes.canEdit) {
        if (closed) {
            actions = `<button type="button" class="btn btn-light" data-qn-open="${note.id}">Open again</button>`;
        } else if (placing) {
            const options = placeOptions(placing);
            actions = options ? `
                <div class="quick-note-place">
                    <label class="visually-hidden" for="qn-place-${note.id}">${placing === 'shot' ? 'Shot' : 'Section'}</label>
                    <select class="form-select" id="qn-place-${note.id}">${options}</select>
                    <button type="button" class="btn btn-light" data-qn-put="${note.id}">Put it there</button>
                    <button type="button" class="btn btn-light" data-qn-cancel="${note.id}">Cancel</button>
                </div>` : `<span class="quick-note-meta">The script has no ${placing === 'shot' ? 'shots' : 'sections'} yet.</span>
                    <button type="button" class="btn btn-light" data-qn-cancel="${note.id}">Cancel</button>`;
        } else {
            actions = `
                <button type="button" class="btn btn-light" data-qn-place="todo" data-qn-id="${note.id}">To-do in the script</button>
                <button type="button" class="btn btn-light" data-qn-place="shot" data-qn-id="${note.id}">Note on a shot</button>
                <button type="button" class="btn btn-light" data-qn-done="${note.id}">Done</button>`;
        }
    }
    return `
        <li class="quick-note-item${closed ? ' closed' : ''}${waiting ? ' waiting' : ''}" data-note-id="${note.id || ''}">
            <div class="quick-note-text">${quickNoteText(note.text)}</div>
            <div class="quick-note-meta">${quickNoteText(meta)}</div>
            ${actions ? `<div class="quick-note-actions">${actions}</div>` : ''}
        </li>`;
}

function renderQuickNotes() {
    const list = document.getElementById('quick-note-list');
    if (!list) return;
    const waiting = readQueue().filter(item => item.storyboard_id === quickNotes.storyboardId)
        .map(item => ({ text: item.text, target_label: item.target === 'build_log' ? 'Build log' : 'Script notes',
            status: 'open', waiting: true }));
    const notes = [...waiting, ...quickNotes.notes];
    list.innerHTML = notes.length ? notes.map(quickNoteHtml).join('') : '<li class="quick-note-meta">Nothing to deal with.</li>';
    const open = notes.filter(note => note.status === 'open').length;
    const count = document.getElementById('quick-note-count');
    if (count) {
        count.hidden = !open;
        count.textContent = open ? String(open) : '';
    }
}

async function loadQuickNotes() {
    try {
        const answer = await apiRequest(`/api/storyboards/${quickNotes.storyboardId}/quick-notes`);
        quickNotes.notes = answer.notes;
        quickNotes.places = answer.places;
        quickNotes.canEdit = answer.can_edit;
    } catch (error) {
        // Offline: show what is waiting on the device
    }
    renderQuickNotes();
}

async function changeQuickNote(id, status) {
    try {
        await apiRequest(`/api/storyboards/${quickNotes.storyboardId}/quick-notes/${id}`, { method: 'PUT',
            body: JSON.stringify({ status }) });
        await loadQuickNotes();
        if (typeof refreshStageBar === 'function') refreshStageBar();
    } catch (error) {
        showFlashMessage(error.message, 'danger');
    }
}

async function putQuickNote(id) {
    const placedAs = quickNotes.placing.as;
    const list = placedAs === 'shot' ? quickNotes.places.shots : quickNotes.places.sections;
    const place = list[Number(document.getElementById(`qn-place-${id}`).value)];
    try {
        const answer = await apiRequest(`/api/storyboards/${quickNotes.storyboardId}/quick-notes/${id}/place`, {
            method: 'POST', body: JSON.stringify({ placed_as: placedAs, line: place.line, text: place.text }) });
        quickNotes.notes = answer.notes;
        quickNotes.places = answer.places;
        quickNotes.placing = null;
        renderQuickNotes();
        setQuickNoteStatus(placedAs === 'shot' ? `Added to the shot ${place.label}.` : `Added as a to-do under ${place.label}.`);
        if (typeof refreshStageBar === 'function') refreshStageBar();
        // The project page reloads the script it shows
        document.dispatchEvent(new CustomEvent('filmcolab:script-changed'));
    } catch (error) {
        showFlashMessage(error.message, 'danger');
    }
}

function wireQuickNotes() {
    const modal = document.getElementById('quickNoteModal');
    if (!modal || modal.dataset.wired) return;
    modal.dataset.wired = 'true';
    quickNotes.storyboardId = Number(modal.dataset.storyboardId);
    try {
        const target = localStorage.getItem(QUICK_NOTE_TARGET);
        const radio = target && document.querySelector(`input[name="quick-note-target"][value="${target}"]`);
        if (radio) radio.checked = true;
    } catch (e) { /* private mode */ }
    document.getElementById('quick-note-form').addEventListener('submit', saveQuickNote);
    document.getElementById('quick-note-text').addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !event.shiftKey) saveQuickNote(event);
    });
    modal.addEventListener('shown.bs.modal', () => {
        setQuickNoteStatus('');
        document.getElementById('quick-note-text').focus();
        loadQuickNotes();
    });
    document.getElementById('quick-note-list').addEventListener('click', (event) => {
        const button = event.target.closest('button');
        if (!button) return;
        if (button.dataset.qnPlace) {
            quickNotes.placing = { id: Number(button.dataset.qnId), as: button.dataset.qnPlace };
            renderQuickNotes();
        } else if (button.dataset.qnCancel) {
            quickNotes.placing = null;
            renderQuickNotes();
        } else if (button.dataset.qnPut) {
            putQuickNote(Number(button.dataset.qnPut));
        } else if (button.dataset.qnDone) {
            changeQuickNote(Number(button.dataset.qnDone), 'done');
        } else if (button.dataset.qnOpen) {
            changeQuickNote(Number(button.dataset.qnOpen), 'open');
        }
    });
    window.addEventListener('online', async () => {
        if (await flushQuickNotes()) loadQuickNotes();
    });
    if (readQueue().length) flushQuickNotes().then(sent => { if (sent) renderQuickNotes(); });
}

// stage_bar.js loads this file when it is needed and wires it then
