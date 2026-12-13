// The Breakdown list (issue 359): the things the script names, found in the
// browser, each to add to the script, dismiss, rename or move to another group.
// breakdown.js decides what is shown; this file draws it and acts on it.
// The page loads this file and the others it needs when Breakdown is first
// chosen (loadBreakdownScripts in storyboard_detail.js), not before.

const BREAKDOWN_SEEN_KEY = (id) => `filmcolab.breakdownSeen.${id}`;

let breakdownScan = null;           // { markdown, candidates, names, things }: the last scan
let breakdownShown = null;          // what buildBreakdown made of it
let breakdownShowDismissed = false;
const breakdownNewKeys = new Set(); // found since the list was last opened on this device

function breakdownChoicesNow() {
    const saved = (storyboard && storyboard.breakdown_choices) || {};
    return { dismissed: [...(saved.dismissed || [])], names: { ...(saved.names || {}) }, groups: { ...(saved.groups || {}) } };
}

function breakdownPeople() {
    return (typeof characters !== 'undefined' ? characters : []).flatMap(c => [c.name, ...(c.aliases || [])]).filter(Boolean);
}

function breakdownVersion() {
    return document.querySelector('#list-type-select option[value="breakdown"]')?.dataset.version || '';
}

function breakdownCanChange() {
    return !isViewOnlyProject(storyboard);
}

// Scans the script and draws the list. A quiet load keeps the list on screen while it works.
async function loadBreakdown({ quiet = false, again = false } = {}) {
    const editor = document.getElementById('markdown-editor');
    const content = document.getElementById('lists-content');
    const loading = document.getElementById('lists-loading');
    if (!editor || !content) return;
    const markdown = editor.value;
    if (breakdownScan && breakdownScan.markdown === markdown && !again) {
        renderBreakdown();
        return;
    }
    if (!quiet) {
        loading.hidden = false;
        content.innerHTML = '';
    }
    try {
        const people = breakdownPeople();
        const [things, candidates] = await Promise.all([
            loadThings(),
            scanScriptInBackground(markdown, { characters: people, version: breakdownVersion() }),
        ]);
        if (candidates === null) return; // a newer scan is on its way
        breakdownScan = { markdown, candidates, things, names: findNames(breakdownLines(markdown), { characters: people, known: BREAKDOWN_KNOWN_NAMES }) };
        loading.hidden = true;
        if (currentListType !== 'breakdown') return;
        renderBreakdown({ fresh: true });
    } catch (error) {
        console.error('Failed to scan the script:', error);
        loading.hidden = true;
        if (currentListType !== 'breakdown') return;
        content.innerHTML = `
            <div class="alert alert-danger m-2">
                <i class="bi bi-exclamation-triangle" aria-hidden="true"></i> Couldn't scan the script. Check your connection and try again.
            </div>`;
    }
}

function buildBreakdownNow() {
    const style = writingStyle();
    setBreakdownCategories(storyboard && storyboard.breakdown_choices);
    const screenShots = scriptShots(breakdownScan.markdown)
        .filter(shot => shotKind(shot.direction) === 'screen_recording').map(shot => shot.label);
    return buildBreakdown({ ...breakdownScan, style, screenShots, choices: breakdownChoicesNow() });
}

// Things found for the first time since this list was last opened here are marked "New"
function noteNewBreakdownItems(breakdown) {
    const keys = breakdown.groups.flatMap(group => group.items.map(item => item.key));
    let seen = null;
    try {
        seen = JSON.parse(localStorage.getItem(BREAKDOWN_SEEN_KEY(storyboardId)) || 'null');
    } catch {
        seen = null;
    }
    if (Array.isArray(seen)) keys.filter(key => !seen.includes(key)).forEach(key => breakdownNewKeys.add(key));
    try {
        localStorage.setItem(BREAKDOWN_SEEN_KEY(storyboardId), JSON.stringify([...new Set([...(seen || []), ...keys])].slice(-1000)));
    } catch {
        // No room or no storage: nothing is marked new
    }
}

function breakdownItemByKey(key) {
    if (!breakdownShown) return null;
    return [...breakdownShown.groups.flatMap(group => group.items), ...breakdownShown.dismissed].find(item => item.key === key) || null;
}

function breakdownRowHtml(item, groups) {
    const name = escapeHtml(item.name);
    const key = escapeHtml(item.key);
    const canChange = breakdownCanChange();
    const menuItem = (action, icon, label, extra = '') =>
        `<li><button type="button" class="dropdown-item" data-breakdown="${action}" data-key="${key}"${extra}><i class="bi ${icon}" aria-hidden="true"></i> ${label}</button></li>`;
    const menu = item.inScript
        ? menuItem('remove', 'bi-dash-circle', 'Take out of the script')
        : menuItem('rename', 'bi-pencil', 'Rename or merge')
            + groups.filter(([id]) => id !== item.group).map(([id, title]) =>
                menuItem('move', 'bi-arrow-right', `Move to ${escapeHtml(title)}`, ` data-group="${escapeHtml(id)}"`)).join('');
    const actions = !canChange ? '' : `
        ${item.inScript ? '' : `
        <button type="button" class="btn btn-light" data-breakdown="add" data-key="${key}">Add<span class="visually-hidden"> ${name}</span></button>
        <button type="button" class="btn btn-light breakdown-icon" data-breakdown="dismiss" data-key="${key}" title="Dismiss ${name}" aria-label="Dismiss ${name}"><i class="bi bi-x-lg" aria-hidden="true"></i></button>`}
        <div class="dropdown">
            <button type="button" class="btn btn-light breakdown-icon" data-bs-toggle="dropdown" aria-expanded="false" title="More for ${name}" aria-label="More for ${name}"><i class="bi bi-three-dots" aria-hidden="true"></i></button>
            <ul class="dropdown-menu dropdown-menu-end">${menu}</ul>
        </div>`;
    return `
        <li class="breakdown-row${item.inScript ? ' is-added' : ''}">
            <div class="breakdown-main">
                <span class="breakdown-name">${name}</span>
                ${breakdownNewKeys.has(item.key) && !item.inScript ? '<span class="creator-list-kind">New</span>' : ''}
                <span class="creator-list-where">${escapeHtml(breakdownWhere(item))}</span>
            </div>
            ${item.inScript ? '<span class="breakdown-added"><i class="bi bi-check-lg" aria-hidden="true"></i> In the script</span>' : ''}
            ${actions}
        </li>`;
}

function renderBreakdown({ fresh = false } = {}) {
    const content = document.getElementById('lists-content');
    if (!content || !breakdownScan) return;
    const style = writingStyle();
    breakdownShown = buildBreakdownNow();
    // Where a thing can be moved: every category the project has switched on
    const groups = breakdownGroups(style).filter(group => !group.hidden).map(group => [group.id, group.title]);
    if (fresh) noteNewBreakdownItems(breakdownShown);
    const canChange = breakdownCanChange();
    const hint = canChange
        ? 'Things your script names. Add the ones you need to bring; each goes into the script as a line such as <code>// Part:</code> or <code>// Prop:</code> and fills your lists. These are suggestions, so check them.'
        : 'Things the script names. The ones marked are already in the script and on the lists.';
    const groupsHtml = breakdownShown.groups.map(group => {
        const toAdd = group.items.filter(item => !item.inScript).length;
        return `
        <section class="breakdown-group">
            <div class="breakdown-group-head">
                <h4 class="breakdown-group-title">${escapeHtml(group.title)}</h4>
                <span class="creator-list-count">${group.items.length}</span>
                ${canChange && toAdd > 1 ? `<button type="button" class="btn btn-light breakdown-all" data-breakdown="add-all" data-group="${escapeHtml(group.id)}">Add all<span class="visually-hidden"> ${escapeHtml(group.title)}</span></button>` : ''}
            </div>
            <ul class="breakdown-rows">${group.items.map(item => breakdownRowHtml(item, groups)).join('')}</ul>
        </section>`;
    }).join('');
    const empty = breakdownShown.total ? '' : `<p class="creator-list-empty">Nothing found yet. Name the things in your action lines and dialogue, and they show here.</p>`;
    const dismissed = breakdownShown.dismissed;
    const dismissedHtml = !dismissed.length ? '' : `
        <button type="button" class="btn btn-link breakdown-dismissed-toggle" data-breakdown="toggle-dismissed" aria-expanded="${breakdownShowDismissed}">
            ${breakdownShowDismissed ? 'Hide' : 'Show'} ${dismissed.length} dismissed</button>`;
    const dismissedList = !dismissed.length || !breakdownShowDismissed ? '' : `
        <ul class="breakdown-rows breakdown-dismissed">${dismissed.map(item => `
            <li class="breakdown-row">
                <div class="breakdown-main"><span class="breakdown-name">${escapeHtml(item.name)}</span>
                    <span class="creator-list-where">${escapeHtml(breakdownWhere(item))}</span></div>
                ${canChange ? `<button type="button" class="btn btn-light" data-breakdown="restore" data-key="${escapeHtml(item.key)}">Bring back<span class="visually-hidden"> ${escapeHtml(item.name)}</span></button>` : ''}
            </li>`).join('')}</ul>`;
    const byHand = !canChange ? '' : `
        <form class="input-group breakdown-by-hand" data-breakdown-form>
            <input type="text" class="form-control" id="breakdown-by-hand-input" maxlength="120" placeholder="Something the scan missed" aria-label="Add one by hand">
            <button type="submit" class="btn btn-light">Add by hand</button>
        </form>`;
    content.innerHTML = `
        <div class="creator-list breakdown">
            <div class="creator-list-head">
                <h3 class="creator-list-title">Breakdown</h3>
                <span class="creator-list-count">${breakdownShown.total} found</span>
                <button type="button" class="btn btn-light creator-list-copy" data-breakdown="scan"><i class="bi bi-arrow-repeat" aria-hidden="true"></i> Scan again</button>
            </div>
            <p class="breakdown-hint">${hint}</p>
            ${groupsHtml}${empty}
            <div class="breakdown-foot">${byHand}${dismissedHtml}</div>
            ${dismissedList}
        </div>`;
}

async function saveBreakdownChoices(choices) {
    // The tag categories live beside these choices: keep them (issue 362)
    storyboard.breakdown_choices = { ...(storyboard.breakdown_choices || {}), ...choices };
    renderBreakdown();
    try {
        await apiRequest(`/api/storyboards/${storyboardId}`, { method: 'PUT', body: JSON.stringify({ breakdown_choices: choices }) });
    } catch (error) {
        console.error('Failed to save the breakdown:', error);
        showFlashMessage("Couldn't save that. Check your connection and try again.", 'danger');
    }
}

function shotsText(labels) {
    return `${labels.length === 1 ? 'shot' : 'shots'} ${labels.join(', ')}`;
}

// Writes a line for each item into the shots that name it; one with no shot goes in the first shot
async function addBreakdownItems(items) {
    const editor = document.getElementById('markdown-editor');
    if (!editor || !items.length) return;
    if (!scriptShots(editor.value).length) {
        showFlashMessage('Add a shot to the script first, so there is somewhere to put it.', 'warning');
        return;
    }
    let where = [];
    const saved = await rewriteScriptText((text) => {
        let out = text;
        for (const item of items) {
            const shots = item.shots.length ? item.shots : [scriptShots(out)[0].label];
            const made = addCueLines(out, item.name, cueForGroup(item.group), shots);
            out = made.markdown;
            where = made.added;
        }
        return out;
    });
    if (!saved) return;
    const message = items.length === 1
        ? `Added ${items[0].name} to ${shotsText(where)}. Undo takes it out.`
        : `Added ${items.length} things to the script. Undo takes them out.`;
    showFlashMessage(message, 'success');
    loadBreakdown({ quiet: true });
}

async function onBreakdownClick(event) {
    const button = event.target.closest('[data-breakdown]');
    if (!button || currentListType !== 'breakdown') return;
    const action = button.dataset.breakdown;
    if (action === 'scan') return loadBreakdown({ again: true });
    if (action === 'toggle-dismissed') {
        breakdownShowDismissed = !breakdownShowDismissed;
        return renderBreakdown();
    }
    if (!breakdownCanChange()) return;
    if (action === 'add-all') {
        const group = breakdownShown.groups.find(g => g.id === button.dataset.group);
        return addBreakdownItems(group ? group.items.filter(item => !item.inScript) : []);
    }
    const item = breakdownItemByKey(button.dataset.key);
    if (!item) return;
    const choices = breakdownChoicesNow();
    if (action === 'add') return addBreakdownItems([item]);
    if (action === 'dismiss') {
        choices.dismissed = [...new Set([...choices.dismissed, ...item.keys])];
        return saveBreakdownChoices(choices);
    }
    if (action === 'restore') {
        choices.dismissed = choices.dismissed.filter(key => !item.keys.includes(key));
        return saveBreakdownChoices(choices);
    }
    if (action === 'move') {
        item.keys.forEach(key => { choices.groups[key] = button.dataset.group; });
        return saveBreakdownChoices(choices);
    }
    if (action === 'rename') {
        const name = await askText({ title: `Rename ${item.name}`, label: 'Name. Give it the name of another thing on the list to merge the two.', value: item.name });
        const tidy = String(name || '').replace(/\s+/g, ' ').trim();
        if (!tidy || tidy === item.name) return;
        item.keys.forEach(key => { choices.names[key] = tidy; });
        return saveBreakdownChoices(choices);
    }
    if (action === 'remove') {
        const saved = await rewriteScriptText(text => removeCueLines(text, item.name).markdown);
        if (!saved) return;
        showFlashMessage(`Took ${item.name} out of the script. Undo puts it back.`, 'success');
        loadBreakdown({ quiet: true });
    }
}

function onBreakdownSubmit(event) {
    const form = event.target.closest('[data-breakdown-form]');
    if (!form) return;
    event.preventDefault();
    const input = form.querySelector('input');
    const name = input.value.replace(/\s+/g, ' ').trim();
    if (!name || !breakdownCanChange()) return;
    const group = writingStyle() === 'youtube' ? 'parts' : 'props';
    addBreakdownItems([{ name, group, shots: [] }]);
}

function initBreakdownPanel() {
    const content = document.getElementById('lists-content');
    if (!content || content.dataset.breakdown) return;
    content.dataset.breakdown = 'ready';
    content.addEventListener('click', onBreakdownClick);
    content.addEventListener('submit', onBreakdownSubmit);
}
