// Notes on a cut at a frame or over a range (issue #239), beside the review player.
// The client review page and the editor's cut page both use it, each with its own API:
//
//   createVideoNotes(container, player, { list, create, remove, canDelete, reply, resolve, reopen, canResolve }, { sceneAt });
//
// sceneAt(frame), when given, names the scene a note starts in (#250).
// api.onlyMe (members' cut page, #433) adds an "Only me" box: a note to self
// that no one else on the project and no client ever sees.
//
// Replies and status (#243): each note is a thread. Anyone can reply (when
// the API has reply); owners and editors (canResolve) mark it Done or Won't do,
// or reopen it. The list shows open notes by default; a filter shows done,
// won't do or all. watchNotes() reloads the list when someone else changes it.
//
// C (or the note box) starts a note at the paused frame. I and O set in and
// out points; with either set, the note covers the range between them (or
// between the point and the playhead). Notes are listed in the order they
// come in the cut, marked on the scrub bar, and clicking one goes to it.
//
// Clicking the paused picture opens a callout at that spot with the note
// types and a box for the note; the note then points at that spot, and shows
// there as a pin and bubble whenever the player is paused on its frames.

const NOTE_TYPES = [
    { value: 'general', label: 'General', icon: 'bi-chat-left-text' },
    { value: 'blur', label: 'Blur', icon: 'bi-eye-slash' },
    { value: 'cut', label: 'Cut', icon: 'bi-scissors' },
    { value: 'audio', label: 'Audio', icon: 'bi-volume-up' },
    { value: 'colour', label: 'Colour', icon: 'bi-palette' },
    { value: 'text', label: 'Text', icon: 'bi-fonts' },
];

const NOTE_FILTERS = [
    { value: 'open', label: 'Open' },
    { value: 'done', label: 'Done' },
    { value: 'wont_do', label: "Won't do" },
    { value: 'all', label: 'All' },
];

const STATUS_LABELS = { done: 'Done', wont_do: "Won't do" };

// Markers as Final Cut colours them: an open note is a to-do, a done note a
// completed to-do and a won't do note a plain marker. The Final Cut download
// (/api/cuts/{id}/notes/fcpxml) makes the same kinds.
const MARKER_KINDS = { open: 'todo', done: 'done', wont_do: 'standard' };

function markerKind(note) {
    return MARKER_KINDS[note.status || 'open'] || 'todo';
}

function markerTitle(note) {
    const status = note.status && note.status !== 'open' ? ` (${STATUS_LABELS[note.status]})` : '';
    const replies = (note.replies || []).length;
    const more = replies ? ` · ${replies === 1 ? '1 reply' : `${replies} replies`}` : '';
    return `${noteType(note.note_type).label}${status}: ${note.content}${more}`;
}

function noteStatus(note) {
    return note.status || 'open';
}

function noteShown(note, filter) {
    return filter === 'all' || noteStatus(note) === filter;
}

function noteType(value) {
    return NOTE_TYPES.find((type) => type.value === value) || NOTE_TYPES[0];
}

// The frames a new note covers, from the in and out points and the playhead
function noteAnchor(inFrame, outFrame, frame) {
    if (inFrame === null && outFrame === null) return { start_frame: frame, end_frame: null };
    const a = inFrame ?? frame;
    const b = outFrame ?? frame;
    const start = Math.min(a, b);
    const end = Math.max(a, b);
    return { start_frame: start, end_frame: end === start ? null : end };
}

// Does the note cover this frame?
function noteCovers(note, frame) {
    return frame >= note.start_frame && frame <= (note.end_frame ?? note.start_frame);
}

function sortNotes(notes) {
    return [...notes].sort((a, b) => a.start_frame - b.start_frame || a.id - b.id);
}

// "01:00:01:05" or "01:00:01:05 – 01:00:03:00"
function anchorText(player, anchor) {
    const start = player.timecode(anchor.start_frame);
    return anchor.end_frame === null || anchor.end_frame === undefined
        ? start
        : `${start} – ${player.timecode(anchor.end_frame)}`;
}

// Place a bubble beside a point (pixels in a box): right and below unless that
// runs off the box, then left or above
function calloutPlacement(pointX, pointY, boxWidth, boxHeight, bubbleWidth, bubbleHeight, gap = 12) {
    const right = pointX + gap + bubbleWidth <= boxWidth || pointX < boxWidth / 2;
    const below = pointY + gap + bubbleHeight <= boxHeight || pointY < boxHeight / 2;
    return {
        left: Math.max(0, Math.min(boxWidth - bubbleWidth, right ? pointX + gap : pointX - gap - bubbleWidth)),
        top: Math.max(0, Math.min(boxHeight - bubbleHeight, below ? pointY + gap : pointY - gap - bubbleHeight)),
        side: `${below ? 'below' : 'above'}-${right ? 'right' : 'left'}`,
    };
}

function noteTypeChoices(name) {
    return NOTE_TYPES.map((type) => `
        <label class="note-type-choice note-type-${type.value}">
            <input type="radio" name="${name}" value="${type.value}" class="visually-hidden" ${type.value === 'general' ? 'checked' : ''}>
            <i class="bi ${type.icon}" aria-hidden="true"></i> ${type.label}
        </label>`).join('');
}

function isTyping(target) {
    return Boolean(target && target.closest && target.closest('input, textarea, select, [contenteditable="true"]'));
}

function onlyMeChoice() {
    return `
            <div class="form-check note-only-me">
                <input class="form-check-input" type="checkbox" id="note-only-me" name="only_me">
                <label class="form-check-label" for="note-only-me">Only me</label>
            </div>`;
}

function buildNotesDom(container, { onlyMe = false } = {}) {
    container.classList.add('video-notes');
    container.innerHTML = `
        <form class="note-composer" novalidate>
            <div class="note-anchor">
                <span class="note-anchor-label">At</span>
                <span class="note-anchor-time"></span>
                <button type="button" class="btn btn-link note-clear-range" hidden>Clear range</button>
            </div>
            <div class="note-types" role="radiogroup" aria-label="Note type">${noteTypeChoices('note_type')}</div>
            <label class="visually-hidden" for="note-content">Note</label>
            <textarea class="form-control note-content" id="note-content" name="content" rows="2" maxlength="5000"
                placeholder="Add a note at this frame (C)"></textarea>
            ${onlyMe ? onlyMeChoice() : ''}
            <div class="note-composer-actions">
                <button type="button" class="btn btn-light" data-point="in" title="Set an in point at this frame (I)">Set in</button>
                <button type="button" class="btn btn-light" data-point="out" title="Set an out point at this frame (O)">Set out</button>
                <button type="submit" class="btn btn-primary">Add note</button>
            </div>
        </form>
        <div class="note-list-head">
            <h2 class="note-list-title">Notes <span class="note-count"></span></h2>
            <label class="visually-hidden" for="note-filter">Show</label>
            <select class="form-select note-filter" id="note-filter">
                ${NOTE_FILTERS.map((f) => `<option value="${f.value}">${f.label}</option>`).join('')}
            </select>
        </div>
        <p class="note-empty">No notes yet. Pause on a frame and press C to add one.</p>
        <ol class="note-list" aria-label="Notes"></ol>`;
    return {
        form: container.querySelector('.note-composer'),
        anchorTime: container.querySelector('.note-anchor-time'),
        anchorLabel: container.querySelector('.note-anchor-label'),
        clearRange: container.querySelector('.note-clear-range'),
        content: container.querySelector('.note-content'),
        list: container.querySelector('.note-list'),
        count: container.querySelector('.note-count'),
        filter: container.querySelector('.note-filter'),
        empty: container.querySelector('.note-empty'),
        onlyMe: container.querySelector('#note-only-me'),
    };
}

// The "Only me" box's choice, for every note added while it is ticked
function onlyMeFields(els) {
    return els.onlyMe ? { only_me: els.onlyMe.checked } : {};
}

function createVideoNotes(container, player, api, { keyTarget = document, sceneAt = null } = {}) {
    const els = buildNotesDom(container, { onlyMe: Boolean(api.onlyMe) });
    let notes = [];
    let filter = 'open';
    const drafts = new Map(); // note id -> reply being written, kept across reloads
    let inFrame = null;
    let outFrame = null;

    function currentAnchor() {
        return noteAnchor(inFrame, outFrame, player.frame);
    }

    function renderAnchor() {
        const anchor = currentAnchor();
        const ranged = inFrame !== null || outFrame !== null;
        els.anchorLabel.textContent = anchor.end_frame === null ? 'At' : 'From';
        els.anchorTime.textContent = anchorText(player, anchor);
        els.clearRange.hidden = !ranged;
        els.content.placeholder = anchor.end_frame === null
            ? 'Add a note at this frame (C)'
            : 'Add a note on this range (C)';
    }

    function shownNotes() {
        return notes.filter((note) => noteShown(note, filter));
    }

    function renderList() {
        const shown = shownNotes();
        const focused = document.activeElement?.closest?.('.note-reply-form')?.dataset.noteId;
        els.count.textContent = notes.length ? `(${notes.length})` : '';
        els.empty.hidden = shown.length > 0;
        els.empty.textContent = !notes.length
            ? 'No notes yet. Pause on a frame and press C to add one.'
            : `No ${NOTE_FILTERS.find((f) => f.value === filter).label.toLowerCase()} notes. Choose All to see every note.`;
        els.list.replaceChildren(...shown.map(noteItem));
        if (focused) els.list.querySelector(`.note-reply-form[data-note-id="${focused}"] textarea`)?.focus();
        renderMarks();
        highlight(player.frame);
        renderPins();
    }

    function noteItem(note) {
        const type = noteType(note.note_type);
        const item = document.createElement('li');
        item.className = `note-item note-type-${type.value}`;
        item.dataset.noteId = note.id;

        const go = document.createElement('button');
        go.type = 'button';
        go.className = 'note-go';
        go.setAttribute('aria-label', `Go to ${anchorText(player, note)}`);
        const head = document.createElement('span');
        head.className = 'note-head';
        head.innerHTML = `<span class="note-type-badge"><i class="bi ${type.icon}" aria-hidden="true"></i> ${type.label}</span>`;
        const time = document.createElement('span');
        time.className = 'note-time';
        time.textContent = anchorText(player, note);
        head.append(time);
        const scene = sceneAt ? sceneAt(note.start_frame) : '';
        if (scene) {
            const sceneName = document.createElement('span');
            sceneName.className = 'note-scene';
            sceneName.textContent = scene;
            head.append(sceneName);
        }
        const author = document.createElement('span');
        author.className = 'note-author';
        author.textContent = note.author_email ? `${note.author_name} (${note.author_email})` : note.author_name;
        const text = document.createElement('span');
        text.className = 'note-text';
        text.textContent = note.content;
        if (note.only_me) {
            const own = document.createElement('span');
            own.className = 'note-only-me-chip';
            own.innerHTML = '<i class="bi bi-lock" aria-hidden="true"></i> Only me';
            head.append(own);
        }
        const status = noteStatus(note);
        if (status !== 'open') {
            item.classList.add('is-resolved');
            const chip = document.createElement('span');
            chip.className = `note-status note-status-${status}`;
            chip.textContent = note.resolved_by ? `${STATUS_LABELS[status]} · ${note.resolved_by}` : STATUS_LABELS[status];
            head.append(chip);
        }
        go.append(head, text, author);
        go.addEventListener('click', () => goToNote(note));
        item.append(go);
        const remove = deleteButton(note, 'Delete note');
        if (remove) item.append(remove);
        item.append(threadSection(note));
        return item;
    }

    function deleteButton(note, label) {
        if (!(note.mine || (api.canDelete && api.canDelete(note)))) return null;
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'btn btn-link note-delete';
        remove.setAttribute('aria-label', label);
        remove.innerHTML = '<i class="bi bi-trash" aria-hidden="true"></i>';
        remove.addEventListener('click', () => deleteNote(note));
        return remove;
    }

    // Replies, a reply box and the status buttons under a note
    function threadSection(note) {
        const section = document.createElement('div');
        section.className = 'note-thread';
        const replies = note.replies || [];
        if (replies.length) {
            const list = document.createElement('ol');
            list.className = 'note-replies';
            list.setAttribute('aria-label', 'Replies');
            for (const reply of replies) {
                const row = document.createElement('li');
                row.className = 'note-reply';
                row.dataset.noteId = reply.id;
                const author = document.createElement('span');
                author.className = 'note-author';
                author.textContent = reply.author_email ? `${reply.author_name} (${reply.author_email})` : reply.author_name;
                const text = document.createElement('span');
                text.className = 'note-text';
                text.textContent = reply.content;
                const body = document.createElement('div');
                body.className = 'note-reply-body';
                body.append(author, text);
                row.append(body);
                const remove = deleteButton(reply, 'Delete reply');
                if (remove) row.append(remove);
                list.append(row);
            }
            section.append(list);
        }

        const actions = document.createElement('div');
        actions.className = 'note-actions';
        const status = noteStatus(note);
        if (api.reply) actions.append(actionButton('Reply', () => openReply(note.id)));
        if (api.canResolve && api.canResolve()) {
            if (status === 'open') {
                actions.append(actionButton('Done', () => setStatus(note, 'done')));
                actions.append(actionButton("Won't do", () => setStatus(note, 'wont_do')));
            } else {
                actions.append(actionButton('Reopen', () => setStatus(note, 'open')));
            }
        }
        if (actions.children.length) section.append(actions);
        if (drafts.has(note.id)) section.append(replyForm(note));
        return section;
    }

    function actionButton(label, onClick) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn-link note-action';
        button.textContent = label;
        button.addEventListener('click', onClick);
        return button;
    }

    function replyForm(note) {
        const form = document.createElement('form');
        form.className = 'note-reply-form';
        form.noValidate = true;
        form.dataset.noteId = note.id;
        const id = `note-reply-${note.id}`;
        form.innerHTML = `
            <label class="visually-hidden" for="${id}">Reply</label>
            <textarea class="form-control" id="${id}" name="content" rows="2" maxlength="5000" placeholder="Write a reply"></textarea>
            <div class="note-reply-actions">
                <button type="button" class="btn btn-link" data-action="cancel">Cancel</button>
                <button type="submit" class="btn btn-primary">Reply</button>
            </div>`;
        const box = form.querySelector('textarea');
        box.value = drafts.get(note.id) || '';
        box.addEventListener('input', () => drafts.set(note.id, box.value));
        box.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) sendReply(note, box);
            if (event.key === 'Escape') closeReply(note.id);
        });
        form.addEventListener('submit', (event) => {
            event.preventDefault();
            sendReply(note, box);
        });
        form.querySelector('[data-action="cancel"]').addEventListener('click', () => closeReply(note.id));
        return form;
    }

    function openReply(noteId) {
        if (!drafts.has(noteId)) drafts.set(noteId, '');
        renderList();
        els.list.querySelector(`.note-reply-form[data-note-id="${noteId}"] textarea`)?.focus();
    }

    function closeReply(noteId) {
        drafts.delete(noteId);
        renderList();
    }

    function replaceThread(thread) {
        notes = sortNotes(notes.map((n) => (n.id === thread.id ? thread : n)));
        renderList();
    }

    async function sendReply(note, box) {
        const content = box.value.trim();
        if (!content) {
            setFieldError(box, 'Write a reply first.');
            box.focus();
            return null;
        }
        try {
            const thread = await api.reply(note.id, content);
            drafts.delete(note.id);
            replaceThread(thread);
            return thread;
        } catch (error) {
            showFlashMessage(`Couldn't send the reply. ${error.message}`, 'danger');
            return null;
        }
    }

    async function setStatus(note, status) {
        try {
            const thread = status === 'open' ? await api.reopen(note.id) : await api.resolve(note.id, status);
            replaceThread(thread);
            return thread;
        } catch (error) {
            showFlashMessage(`Couldn't change the note. ${error.message}`, 'danger');
            return null;
        }
    }

    // Markers on the scrub bar, as Final Cut shows them (see MARKER_KINDS).
    // Every note has one, whatever the list's filter: the colour says its status.
    function renderMarks() {
        const last = Math.max(1, player.lastFrame());
        const marks = notes.map((note) => {
            const kind = markerKind(note);
            const mark = document.createElement('span');
            mark.className = `note-mark marker-${kind} note-type-${note.note_type}`;
            mark.dataset.noteId = note.id;
            mark.style.left = `${(note.start_frame / last) * 100}%`;
            mark.setAttribute('aria-label', markerTitle(note));
            if (note.end_frame === null || note.end_frame === undefined) {
                mark.classList.add('note-mark-frame');
            } else {
                mark.classList.add('note-mark-range');
                mark.style.width = `${((note.end_frame - note.start_frame) / last) * 100}%`;
            }
            // Pointing at a marker shows its note. A click goes to the note,
            // rather than seeking under it; on a touch screen the first tap
            // shows the note and a second tap goes to it.
            let touched = false;
            mark.addEventListener('pointerenter', (event) => {
                if (event.pointerType !== 'touch') showMarkerPop(note, mark);
            });
            mark.addEventListener('pointerleave', (event) => {
                if (event.pointerType !== 'touch') hideMarkerPop();
            });
            mark.addEventListener('pointerdown', (event) => {
                event.stopPropagation();
                touched = event.pointerType === 'touch' || event.pointerType === 'pen';
            });
            mark.addEventListener('click', (event) => {
                event.stopPropagation();
                if (touched && popNoteId !== note.id) {
                    showMarkerPop(note, mark);
                    return;
                }
                hideMarkerPop();
                goToNote(note);
            });
            return mark;
        });
        const points = [inFrame, outFrame].filter((point) => point !== null).map((point) => {
            const mark = document.createElement('span');
            mark.className = 'note-mark note-mark-point';
            mark.style.left = `${(point / last) * 100}%`;
            return mark;
        });
        player.scrubMarks.replaceChildren(...marks, ...points);
    }

    // The note under a marker, in a bubble above the scrub bar
    const markerPop = document.createElement('div');
    markerPop.className = 'marker-pop';
    markerPop.hidden = true;
    markerPop.setAttribute('role', 'tooltip');
    markerPop.innerHTML = `
        <div class="marker-pop-head"><span class="marker-pop-kind" aria-hidden="true"></span><span class="marker-pop-type"></span><span class="marker-pop-time"></span></div>
        <p class="marker-pop-text"></p>
        <div class="marker-pop-foot"></div>`;
    (player.scrubMarks.parentElement || player.scrubMarks).append(markerPop);
    let popNoteId = null;

    function showMarkerPop(note, mark) {
        popNoteId = note.id;
        const kind = markerKind(note);
        markerPop.className = `marker-pop marker-${kind}`;
        const status = note.status && note.status !== 'open' ? ` · ${STATUS_LABELS[note.status]}` : '';
        markerPop.querySelector('.marker-pop-type').textContent = `${noteType(note.note_type).label}${status}`;
        markerPop.querySelector('.marker-pop-time').textContent = anchorText(player, note);
        markerPop.querySelector('.marker-pop-text').textContent = note.content;
        const replies = (note.replies || []).length;
        markerPop.querySelector('.marker-pop-foot').textContent =
            `${note.author_name}${replies ? ` · ${replies === 1 ? '1 reply' : `${replies} replies`}` : ''}`;
        markerPop.style.setProperty('--pop-x', mark.style.left);
        markerPop.hidden = false;
        player.scrubMarks.parentElement?.classList.add('is-showing-marker');
    }

    function hideMarkerPop() {
        popNoteId = null;
        markerPop.hidden = true;
        player.scrubMarks.parentElement?.classList.remove('is-showing-marker');
    }

    // A tap anywhere else puts the bubble away
    document.addEventListener('pointerdown', (event) => {
        if (popNoteId !== null && !event.target.closest?.('.note-mark')) hideMarkerPop();
    });

    function highlight(frame) {
        for (const item of els.list.children) {
            const note = notes.find((n) => String(n.id) === item.dataset.noteId);
            item.classList.toggle('is-current', Boolean(note && noteCovers(note, frame)));
        }
        for (const mark of player.scrubMarks.querySelectorAll('.note-mark[data-note-id]')) {
            const note = notes.find((n) => String(n.id) === mark.dataset.noteId);
            mark.classList.toggle('is-current', Boolean(note && noteCovers(note, frame)));
        }
    }

    function goToNote(note) {
        player.pause();
        player.seekToFrame(note.start_frame);
        if (!noteShown(note, filter)) {
            filter = 'all';
            els.filter.value = filter;
            renderList();
        }
        const item = els.list.querySelector(`.note-item[data-note-id="${note.id}"]`);
        item?.scrollIntoView?.({ block: 'nearest' });
    }

    async function load() {
        notes = sortNotes(await api.list());
        renderList();
        return notes;
    }

    function reposition() {
        if (composer) placeBubble(composer.bubble, composer.pin, composer.point);
        renderPins();
    }

    async function submit(event) {
        event?.preventDefault();
        const content = els.content.value.trim();
        if (!content) {
            setFieldError(els.content, 'Write what you would like changed.');
            els.content.focus();
            return null;
        }
        setFieldError(els.content, '');
        const note = await createNote({ note_type: els.form.elements.note_type.value, content });
        if (note) els.content.value = '';
        return note;
    }

    // Add a note at the current frame (or the in/out range), optionally at a point on the picture
    async function createNote(fields) {
        try {
            const note = await api.create({ ...currentAnchor(), ...onlyMeFields(els), ...fields });
            notes = sortNotes([...notes, note]);
            inFrame = null;
            outFrame = null;
            renderAnchor();
            renderList();
            return note;
        } catch (error) {
            showFlashMessage(`Couldn't add the note. ${error.message}`, 'danger');
            return null;
        }
    }

    // --- Callouts on the picture ---------------------------------------------

    let composer = null; // the open callout for a new note: { element, point }

    function pixelPoint(point) {
        const rect = player.pictureRect();
        return { x: rect.left + point.x * rect.width, y: rect.top + point.y * rect.height };
    }

    function placeBubble(bubble, pin, point) {
        const { x, y } = pixelPoint(point);
        pin.style.left = `${x}px`;
        pin.style.top = `${y}px`;
        const screen = player.screen.getBoundingClientRect();
        const place = calloutPlacement(x, y, screen.width, screen.height, bubble.offsetWidth || 260, bubble.offsetHeight || 160);
        bubble.style.left = `${place.left}px`;
        bubble.style.top = `${place.top}px`;
        bubble.dataset.side = place.side;
    }

    function openComposer(point) {
        closeComposer();
        const pin = document.createElement('span');
        pin.className = 'frame-pin frame-pin-new';
        pin.setAttribute('aria-hidden', 'true');
        const bubble = document.createElement('form');
        bubble.className = 'frame-callout frame-composer';
        bubble.noValidate = true;
        bubble.setAttribute('aria-label', 'New note on the picture');
        bubble.innerHTML = `
            <div class="frame-composer-time">${anchorText(player, currentAnchor())}</div>
            <div class="note-types" role="radiogroup" aria-label="Note type">${noteTypeChoices('frame_note_type')}</div>
            <label class="visually-hidden" for="frame-note-content">Note</label>
            <textarea class="form-control frame-composer-content" id="frame-note-content" name="content" rows="2" maxlength="5000"
                placeholder="What should change here?"></textarea>
            <div class="frame-composer-actions">
                <button type="button" class="btn btn-link" data-action="cancel">Cancel</button>
                <button type="submit" class="btn btn-primary">Add note</button>
            </div>`;
        const content = bubble.querySelector('textarea');
        bubble.addEventListener('submit', async (event) => {
            event.preventDefault();
            const text = content.value.trim();
            if (!text) {
                setFieldError(content, 'Write what you would like changed.');
                content.focus();
                return;
            }
            setFieldError(content, '');
            const note = await createNote({
                note_type: bubble.elements.frame_note_type.value,
                content: text,
                pos_x: Math.round(point.x * 10000) / 10000,
                pos_y: Math.round(point.y * 10000) / 10000,
            });
            if (note) closeComposer();
        });
        bubble.querySelector('[data-action="cancel"]').addEventListener('click', closeComposer);
        content.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                closeComposer();
            } else if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                bubble.requestSubmit ? bubble.requestSubmit() : bubble.dispatchEvent(new Event('submit', { cancelable: true }));
            }
        });
        player.frameLayer.append(pin, bubble);
        composer = { pin, bubble, point };
        placeBubble(bubble, pin, point);
        renderPins();
        content.focus();
    }

    function closeComposer() {
        if (!composer) return;
        composer.pin.remove();
        composer.bubble.remove();
        composer = null;
        renderPins();
    }

    // Pins and bubbles for the notes on the paused frame that point at a spot
    function renderPins() {
        for (const old of player.frameLayer.querySelectorAll('.frame-note')) old.remove();
        if (player.playing) return;
        const showing = shownNotes().filter((note) => note.pos_x !== null && note.pos_x !== undefined && noteCovers(note, player.frame));
        for (const note of showing) {
            const type = noteType(note.note_type);
            const pin = document.createElement('span');
            pin.className = `frame-note frame-pin note-type-${type.value}`;
            pin.innerHTML = `<i class="bi ${type.icon}" aria-hidden="true"></i>`;
            const bubble = document.createElement('div');
            bubble.className = `frame-note frame-callout frame-callout-note note-type-${type.value}`;
            bubble.dataset.noteId = note.id;
            const text = document.createElement('span');
            text.className = 'frame-callout-text';
            text.textContent = note.content;
            const author = document.createElement('span');
            author.className = 'frame-callout-author';
            author.textContent = `${type.label} · ${note.author_name}`;
            bubble.append(text, author);
            // A note being written keeps its own spot; the others stay out of its way
            if (composer) bubble.hidden = true;
            pin.addEventListener('click', () => { bubble.hidden = !bubble.hidden; });
            player.frameLayer.append(pin, bubble);
            placeBubble(bubble, pin, { x: note.pos_x, y: note.pos_y });
        }
    }

    player.setScreenClick((event) => {
        if (player.playing) return false;
        const point = player.pointOnPicture(event);
        if (!point) {
            if (composer) {
                closeComposer();
                return true;
            }
            return false;
        }
        openComposer(point);
        return true;
    });

    async function deleteNote(note) {
        try {
            await api.remove(note.id);
            notes = notes
                .filter((n) => n.id !== note.id)
                .map((n) => (n.replies ? { ...n, replies: n.replies.filter((r) => r.id !== note.id) } : n));
            renderList();
        } catch (error) {
            showFlashMessage(`Couldn't delete the note. ${error.message}`, 'danger');
        }
    }

    function setPoint(which) {
        if (which === 'in') inFrame = player.frame;
        else outFrame = player.frame;
        renderAnchor();
        renderMarks();
    }

    function clearPoints() {
        inFrame = null;
        outFrame = null;
        renderAnchor();
        renderMarks();
    }

    function startNote() {
        if (player.playing) player.pause();
        els.content.focus();
    }

    function onKey(event) {
        if (event.metaKey || event.ctrlKey || event.altKey || !container.isConnected) return;
        if (isTyping(event.target)) {
            if (event.target === els.content && event.key === 'Escape') els.content.blur();
            return;
        }
        const key = event.key.toLowerCase();
        if (key === 'c') {
            event.preventDefault();
            startNote();
        } else if (key === 'i' || key === 'o') {
            event.preventDefault();
            setPoint(key === 'i' ? 'in' : 'out');
        }
    }

    els.form.addEventListener('submit', submit);
    els.filter.addEventListener('change', () => {
        filter = els.filter.value;
        renderList();
    });
    els.content.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) submit(event);
    });
    els.content.addEventListener('focus', () => { if (player.playing) player.pause(); });
    els.clearRange.addEventListener('click', clearPoints);
    for (const button of els.form.querySelectorAll('[data-point]')) {
        button.addEventListener('click', () => setPoint(button.dataset.point));
    }
    keyTarget.addEventListener('keydown', onKey);
    let lastFrame = player.frame;
    player.on('frame', (frame) => {
        renderAnchor();
        highlight(frame);
        if (frame !== lastFrame) {
            lastFrame = frame;
            closeComposer();
        }
        renderPins();
    });
    player.on('resize', reposition);
    player.video.addEventListener('play', () => {
        closeComposer();
        renderPins();
    });
    player.video.addEventListener('pause', renderPins);
    renderAnchor();

    return {
        load,
        refresh: renderList,
        setFilter(value) {
            filter = value;
            els.filter.value = value;
            renderList();
        },
        sendReply,
        setStatus,
        openReply,
        submit,
        setPoint,
        clearPoints,
        startNote,
        openComposer,
        closeComposer,
        get composer() { return composer; },
        get notes() { return notes; },
        get anchor() { return currentAnchor(); },
        destroy() { keyTarget.removeEventListener('keydown', onKey); },
    };
}

// Reload notes when someone else changes them (#243). `url` is the notes
// socket for the page; `onChange` runs (at most once per 200ms) on each
// change. Reconnects with a growing wait if the socket drops.
function watchNotes(url, onChange, { WebSocketClass = typeof WebSocket !== 'undefined' ? WebSocket : null, protocols = [] } = {}) {
    if (!WebSocketClass) return { close() {} };
    let socket = null;
    let closed = false;
    let wait = 1000;
    let pending = null;
    let ping = null;

    function connect() {
        socket = new WebSocketClass(url, protocols);
        socket.onopen = () => {
            wait = 1000;
            ping = setInterval(() => {
                if (socket.readyState === 1) socket.send(JSON.stringify({ type: 'ping' }));
            }, 25000);
        };
        socket.onmessage = (event) => {
            let message = {};
            try { message = JSON.parse(event.data); } catch { return; }
            if (message.type !== 'notes_changed') return;
            clearTimeout(pending);
            pending = setTimeout(onChange, 200);
        };
        socket.onclose = (event) => {
            clearInterval(ping);
            // 4001/4003/4004: not allowed, so don't keep trying
            if (closed || (event && event.code >= 4000 && event.code < 4100)) return;
            setTimeout(connect, wait);
            wait = Math.min(wait * 2, 30000);
        };
    }

    connect();
    return {
        close() {
            closed = true;
            clearTimeout(pending);
            clearInterval(ping);
            socket?.close();
        },
    };
}

function notesSocketUrl(path) {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}${path}`;
}
