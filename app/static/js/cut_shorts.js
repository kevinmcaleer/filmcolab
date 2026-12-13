// Shorts on a cut (issue #442): named ranges with real timecodes, in the
// cut page's side column and as bands above the scrub bar. Owners and
// editors add one at the playhead, set its ends from the playhead or drag
// them on the scrub bar, and rename or remove it. Everyone on the project can
// copy the list or download it as CSV; the ranges also go to Final Cut Pro
// with the notes' markers.

const SHORT_DEFAULT_SECONDS = 30;

function cutShortsApi(cutId) {
    const base = `/api/cuts/${cutId}/shorts`;
    return {
        list: () => apiRequest(base),
        add: (body) => apiRequest(base, { method: 'POST', body: JSON.stringify(body) }),
        update: (id, body) => apiRequest(`${base}/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
        remove: (id) => apiRequest(`${base}/${id}`, { method: 'DELETE' }),
        csvUrl: `${base}.csv`,
    };
}

// The list as text to paste: a block per Short
function shortsText(shorts) {
    return shorts.map((s) => {
        const head = `${s.title}  ${s.in_timecode} - ${s.out_timecode} (${s.seconds}s)`;
        return s.text ? `${head}\n${s.text}` : head;
    }).join('\n\n');
}

// A new Short from the playhead, as long as the default or to the end
function newShortRange(frame, fps, last) {
    const start = Math.max(0, Math.min(frame, last));
    return { start_frame: start, end_frame: Math.min(last, start + Math.round(SHORT_DEFAULT_SECONDS * fps) - 1) };
}

// Moving one end never crosses the other
function movedEnd(short, end, frame) {
    if (end === 'start') return { start_frame: Math.min(frame, short.end_frame) };
    return { end_frame: Math.max(frame, short.start_frame) };
}

function createCutShorts(container, player, api, { canEdit = false, cutTitle = 'Cut' } = {}) {
    let shorts = [];
    let limit = 60;
    const last = () => player.lastFrame();
    const fps = () => Number(player.fps) || 25;

    const band = document.createElement('div');
    band.className = 'player-scrub-shorts';
    const scrub = player.scrubMarks?.parentElement;
    scrub?.append(band);

    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    function button(label, className, action, icon = null) {
        const b = el('button', className);
        b.type = 'button';
        if (icon) b.innerHTML = `<i class="bi bi-${icon}" aria-hidden="true"></i> `;
        b.append(label);
        b.addEventListener('click', action);
        return b;
    }

    function render() {
        container.replaceChildren();
        const tools = el('div', 'cut-shorts-tools');
        if (canEdit) tools.append(button('Add a Short at the playhead', 'btn btn-light', addAtPlayhead, 'plus-lg'));
        if (shorts.length) {
            tools.append(button('Copy', 'btn btn-light', copyList, 'clipboard'));
            tools.append(button('CSV', 'btn btn-light', downloadCsv, 'download'));
        }
        container.append(tools);
        if (!shorts.length) {
            container.append(el('p', 'cut-shorts-empty', canEdit
                ? 'No Shorts yet. Play to a moment worth its own Short and add one; drag its ends on the bar above the player.'
                : 'No Shorts on this cut yet.'));
        }
        const list = el('ol', 'cut-shorts-list');
        for (const short of shorts) list.append(row(short));
        container.append(list);
        renderBand();
    }

    function row(short) {
        const item = el('li', 'cut-short');
        item.dataset.shortId = short.id;
        const head = el('div', 'cut-short-head');
        head.append(button(short.title, 'btn btn-link cut-short-title', () => player.seekToFrame(short.start_frame)));
        head.append(el('span', 'cut-short-times', `${short.in_timecode} to ${short.out_timecode}`));
        item.append(head);
        const length = el('p', 'cut-short-length', `${short.seconds}s`);
        if (short.too_long) {
            length.classList.add('is-long');
            length.textContent = `${short.seconds}s, over the ${limit}s limit for a Short`;
        }
        item.append(length);
        if (short.text) item.append(el('p', 'cut-short-text', short.text));
        if (canEdit) {
            const actions = el('div', 'cut-short-actions');
            actions.append(
                button('Start here', 'btn btn-link', () => setEnd(short, 'start', player.frame)),
                button('End here', 'btn btn-link', () => setEnd(short, 'end', player.frame)),
                button('Rename', 'btn btn-link', () => rename(short)),
                button('Remove', 'btn btn-link', () => remove(short)),
            );
            item.append(actions);
        }
        return item;
    }

    function renderBand() {
        band.replaceChildren();
        const span = last() + 1;
        for (const short of shorts) {
            const range = el('div', `player-short${short.too_long ? ' is-long' : ''}`);
            range.dataset.shortId = short.id;
            range.title = `${short.title}, ${short.seconds}s`;
            range.style.left = `${(short.start_frame / span) * 100}%`;
            range.style.width = `${((short.end_frame - short.start_frame + 1) / span) * 100}%`;
            if (canEdit) {
                for (const end of ['start', 'end']) {
                    const grip = el('span', `player-short-grip is-${end}`);
                    grip.addEventListener('pointerdown', (event) => dragEnd(event, short, end, range));
                    range.append(grip);
                }
            }
            band.append(range);
        }
    }

    function frameAt(clientX) {
        const box = scrub.getBoundingClientRect();
        const fraction = box.width ? Math.min(1, Math.max(0, (clientX - box.left) / box.width)) : 0;
        return Math.round(fraction * last());
    }

    // Drag an end on the scrub bar; the player follows so the frame can be seen
    function dragEnd(event, short, end, range) {
        event.preventDefault();
        event.stopPropagation();
        const grip = event.currentTarget;
        grip.setPointerCapture?.(event.pointerId);
        let moved = { ...short };
        const span = last() + 1;
        const move = (e) => {
            moved = { ...short, ...movedEnd(short, end, frameAt(e.clientX)) };
            range.style.left = `${(moved.start_frame / span) * 100}%`;
            range.style.width = `${((moved.end_frame - moved.start_frame + 1) / span) * 100}%`;
            player.seekToFrame(end === 'start' ? moved.start_frame : moved.end_frame);
        };
        const up = () => {
            grip.removeEventListener('pointermove', move);
            grip.removeEventListener('pointerup', up);
            grip.removeEventListener('pointercancel', up);
            if (moved.start_frame !== short.start_frame || moved.end_frame !== short.end_frame) {
                save(short, { start_frame: moved.start_frame, end_frame: moved.end_frame });
            }
        };
        grip.addEventListener('pointermove', move);
        grip.addEventListener('pointerup', up);
        grip.addEventListener('pointercancel', up);
    }

    async function save(short, body) {
        try {
            const updated = await api.update(short.id, body);
            shorts = shorts.map(s => (s.id === updated.id ? updated : s)).sort((a, b) => a.start_frame - b.start_frame);
            render();
            return updated;
        } catch (error) {
            showFlashMessage(`Couldn't change the Short. ${error.message}`, 'danger');
            render();
            return null;
        }
    }

    function setEnd(short, end, frame) {
        return save(short, movedEnd(short, end, frame));
    }

    async function rename(short) {
        const title = await askText({ title: 'Rename Short', label: 'Name', value: short.title });
        if (title && title.trim() && title.trim() !== short.title) return save(short, { title: title.trim() });
        return null;
    }

    async function remove(short) {
        const sure = await askConfirm({ title: `Remove "${short.title}"?`, body: 'Only the range goes; the cut stays as it is.', confirmLabel: 'Remove' });
        if (!sure) return;
        try {
            const body = await api.remove(short.id);
            shorts = body.shorts;
            render();
        } catch (error) {
            showFlashMessage(`Couldn't remove the Short. ${error.message}`, 'danger');
        }
    }

    async function addAtPlayhead() {
        try {
            const made = await api.add(newShortRange(player.frame, fps(), last()));
            shorts = [...shorts, made].sort((a, b) => a.start_frame - b.start_frame);
            render();
            return made;
        } catch (error) {
            showFlashMessage(`Couldn't add the Short. ${error.message}`, 'danger');
            return null;
        }
    }

    async function copyList() {
        try {
            await navigator.clipboard.writeText(shortsText(shorts));
            showFlashMessage('Shorts copied.', 'success');
        } catch (error) {
            showFlashMessage("Couldn't copy the Shorts.", 'danger');
        }
    }

    async function downloadCsv() {
        try {
            const response = await fetch(api.csvUrl, { headers: { Authorization: `Bearer ${getAuthToken() || ''}` } });
            if (!response.ok) throw new Error('Try again.');
            const url = URL.createObjectURL(await response.blob());
            const link = document.createElement('a');
            link.href = url;
            link.download = `${cutTitle} Shorts.csv`;
            document.body.appendChild(link);
            link.click();
            link.remove();
            URL.revokeObjectURL(url);
        } catch (error) {
            showFlashMessage(`Couldn't download the Shorts. ${error.message}`, 'danger');
        }
    }

    async function load() {
        const body = await api.list();
        shorts = body.shorts;
        limit = body.limit_seconds;
        render();
        return shorts;
    }

    return {
        load, addAtPlayhead, setEnd, rename, remove, copyList,
        get shorts() { return shorts; },
    };
}
