// The script against what was said in the cut (issue #441). Opened from the
// Transcript tab: every spoken line said as written, said differently,
// dropped or moved, and lines added on the day, each one click from its
// place in the cut. Owners and editors can then place the scene chapters
// where they were said, and make the script say what the video says. Both
// are suggestions: nothing changes until the chosen ones are confirmed, and
// the script's old version stays in its history.

const MATCH_STATUS_LABELS = {
    said: 'Said', changed: 'Said differently', dropped: 'Dropped', moved: 'Moved', added: 'Added on the day',
};

function scriptMatchApi(cutId) {
    return {
        get: () => apiRequest(`/api/cuts/${cutId}/script-match`),
        placeChapters: (scriptHash, sceneIds) => apiRequest(`/api/cuts/${cutId}/script-match/chapters`, {
            method: 'POST', body: JSON.stringify({ script_hash: scriptHash, scene_ids: sceneIds }),
        }),
        updateScript: (scriptHash, changeIds) => apiRequest(`/api/cuts/${cutId}/script-match/script`, {
            method: 'POST', body: JSON.stringify({ script_hash: scriptHash, change_ids: changeIds }),
        }),
    };
}

function matchTime(seconds) {
    return formatTimecode(Math.floor(Number(seconds) || 0));
}

function plural(count, one, many) {
    return `${count} ${count === 1 ? one : many}`;
}

// "5 lines said as written, 1 said differently, …"
function matchSummary(counts) {
    const parts = [counts.said ? `${plural(counts.said, 'line', 'lines')} said as written` : 'No line said as written'];
    if (counts.changed) parts.push(`${counts.changed} said differently`);
    if (counts.moved) parts.push(`${counts.moved} moved`);
    if (counts.dropped) parts.push(`${counts.dropped} dropped`);
    if (counts.added) parts.push(`${plural(counts.added, 'line', 'lines')} added on the day`);
    return `${parts.join(', ')}.`;
}

// Script lines in order with the added ones after the line they follow
function matchRows(report, differencesOnly = true) {
    const added = new Map();
    for (const run of report.added) {
        if (!added.has(run.after_line)) added.set(run.after_line, []);
        added.get(run.after_line).push({ status: 'added', text: run.text, said: '', seconds: run.seconds });
    }
    const rows = [...(added.get(-1) || [])];
    for (const line of report.lines) {
        if (!differencesOnly || line.status !== 'said') rows.push(line);
        rows.push(...(added.get(line.line) || []));
    }
    return rows;
}

// Chapters worth placing: found somewhere other than where they are now
function chaptersToPlace(report) {
    return report.chapters.filter(chapter => chapter.start_frame !== chapter.current_frame);
}

function createScriptMatch(dialog, player, api, { onChapters = () => {} } = {}) {
    const body = dialog.querySelector('[data-match-body]');
    let report = null;
    let differencesOnly = true;

    const fps = () => Number(player.fps) || 25;

    function seek(seconds) {
        if (seconds === null || seconds === undefined) return;
        player.seekToFrame(Math.round(Number(seconds) * fps()));
    }

    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    function timeButton(seconds) {
        const button = el('button', 'btn btn-link script-match-time', matchTime(seconds));
        button.type = 'button';
        button.addEventListener('click', () => seek(seconds));
        return button;
    }

    function renderLines(section) {
        const list = el('ol', 'script-match-lines');
        for (const row of matchRows(report, differencesOnly)) {
            const item = el('li', `script-match-line is-${row.status}`);
            item.append(el('span', 'script-match-status', MATCH_STATUS_LABELS[row.status]));
            const text = el('div', 'script-match-text');
            text.append(el('p', 'script-match-written', row.text));
            if (row.status === 'changed' && row.said) text.append(el('p', 'script-match-said', row.said));
            item.append(text);
            if (row.seconds !== null && row.seconds !== undefined) item.append(timeButton(row.seconds));
            list.append(item);
        }
        if (!list.children.length) list.append(el('li', 'script-match-empty', 'Every line was said as written.'));
        section.append(list);
    }

    function checkList(items, label, name) {
        const list = el('ul', 'script-match-choices');
        for (const item of items) {
            const row = el('li', 'form-check');
            const box = el('input', 'form-check-input');
            box.type = 'checkbox';
            box.name = name;
            box.value = item.value;
            box.id = `${name}-${item.value}`;
            box.checked = true;
            const text = el('label', 'form-check-label');
            text.htmlFor = box.id;
            text.append(...label(item));
            row.append(box, text);
            list.append(row);
        }
        return list;
    }

    function chosen(name) {
        return [...body.querySelectorAll(`input[name="${name}"]:checked`)].map(box => box.value);
    }

    function renderChapters(section) {
        const chapters = chaptersToPlace(report);
        section.append(el('h3', 'script-match-heading', 'Scene chapters'));
        if (!chapters.length) {
            section.append(el('p', 'script-match-hint', report.chapters.length
                ? 'Every scene already starts where it was said.' : 'No scene was found in what was said.'));
            return;
        }
        section.append(el('p', 'script-match-hint', 'Where each scene was first said. Place the chosen ones on the cut.'));
        section.append(checkList(chapters.map(c => ({ ...c, value: c.scene_id })), (chapter) => {
            const parts = [el('strong', null, chapter.title), ` at ${matchTime(chapter.seconds)}`];
            if (chapter.moved) parts.push(el('span', 'script-match-flag', 'said out of order'));
            return parts;
        }, 'match-chapter'));
        const place = el('button', 'btn btn-light', 'Place chosen chapters');
        place.type = 'button';
        place.addEventListener('click', placeChapters);
        section.append(place);
    }

    function renderChanges(section) {
        section.append(el('h3', 'script-match-heading', 'Update the script to match the video'));
        if (!report.changes.length) {
            section.append(el('p', 'script-match-hint', 'The script already says what the video says.'));
            return;
        }
        section.append(el('p', 'script-match-hint',
            'The chosen changes are made together as one new version. The script as it is now stays in its history.'));
        section.append(checkList(report.changes.map(c => ({ ...c, value: c.id })), (change) => {
            if (change.kind === 'drop') return [el('span', 'script-match-kind', 'Take out'), el('del', null, change.before)];
            if (change.kind === 'add') return [el('span', 'script-match-kind', 'Add'), el('ins', null, change.after)];
            return [el('span', 'script-match-kind', 'Change'), el('del', null, change.before), ' ', el('ins', null, change.after)];
        }, 'match-change'));
        const update = el('button', 'btn btn-primary', 'Update the script');
        update.type = 'button';
        update.addEventListener('click', updateScript);
        section.append(update);
    }

    function render() {
        body.replaceChildren();
        if (!report) return;
        const summary = el('p', 'script-match-summary', matchSummary(report.counts));
        summary.setAttribute('role', 'status');
        body.append(summary);

        const lines = el('section', 'script-match-section');
        const toggle = el('div', 'form-check form-switch');
        const box = el('input', 'form-check-input');
        box.type = 'checkbox';
        box.id = 'script-match-differences';
        box.checked = differencesOnly;
        box.addEventListener('change', () => { differencesOnly = box.checked; render(); });
        const label = el('label', 'form-check-label', 'Differences only');
        label.htmlFor = box.id;
        toggle.append(box, label);
        lines.append(toggle);
        renderLines(lines);
        body.append(lines);

        if (report.can_edit) {
            const chapters = el('section', 'script-match-section');
            renderChapters(chapters);
            const changes = el('section', 'script-match-section');
            renderChanges(changes);
            body.append(chapters, changes);
        }
    }

    async function load() {
        body.replaceChildren(el('p', 'script-match-hint', 'Comparing…'));
        try {
            report = await api.get();
            render();
        } catch (error) {
            body.replaceChildren(el('p', 'script-match-hint', `Couldn't compare with the script. ${error.message}`));
        }
        return report;
    }

    async function placeChapters() {
        const ids = chosen('match-chapter').map(Number);
        if (!ids.length) return;
        try {
            const chapters = await api.placeChapters(report.script_hash, ids);
            showFlashMessage(ids.length === 1 ? 'Chapter placed.' : `${ids.length} chapters placed.`, 'success');
            onChapters(chapters);
            await load();
        } catch (error) {
            showFlashMessage(`Couldn't place the chapters. ${error.message}`, 'danger');
        }
    }

    async function updateScript() {
        const ids = chosen('match-change');
        if (!ids.length) return;
        try {
            await api.updateScript(report.script_hash, ids);
            showFlashMessage(ids.length === 1 ? 'Script updated with 1 change.' : `Script updated with ${ids.length} changes.`, 'success');
            await load();
        } catch (error) {
            showFlashMessage(`Couldn't update the script. ${error.message}`, 'danger');
        }
    }

    function open() {
        if (typeof bootstrap !== 'undefined') bootstrap.Modal.getOrCreateInstance(dialog).show();
        return load();
    }

    return {
        open, load, placeChapters, updateScript,
        get report() { return report; },
    };
}
