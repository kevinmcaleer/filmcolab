// Script history (issue #300): earlier versions of the script, the lines each
// differs by from the script now, and putting one back.

let scriptVersionChosen = null; // {id, markdown} of the version on show

// Lines of `before` and `after` as [kind, line] with kind 'same', 'removed'
// (only in before) or 'added' (only in after), by longest common subsequence
function diffScriptLines(before, after) {
    const a = before.split('\n');
    const b = after.split('\n');
    // Past this size the table gets big; show the whole version instead
    if (a.length * b.length > 4000000) return b.map(line => ['added', line]);
    const lcs = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
    for (let i = a.length - 1; i >= 0; i--) {
        for (let j = b.length - 1; j >= 0; j--) {
            lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
        }
    }
    const out = [];
    let i = 0;
    let j = 0;
    while (i < a.length && j < b.length) {
        if (a[i] === b[j]) {
            out.push(['same', a[i]]);
            i++;
            j++;
        } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
            out.push(['removed', a[i++]]);
        } else {
            out.push(['added', b[j++]]);
        }
    }
    while (i < a.length) out.push(['removed', a[i++]]);
    while (j < b.length) out.push(['added', b[j++]]);
    return out;
}

const DIFF_MARKS = { same: '  ', removed: '- ', added: '+ ' };

function renderScriptDiff(element, lines) {
    element.replaceChildren(...lines.map(([kind, line]) => {
        const row = document.createElement('span');
        row.className = `diff-${kind}`;
        row.textContent = `${DIFF_MARKS[kind]}${line}\n`;
        return row;
    }));
}

function versionLabel(version) {
    const when = new Date(version.created_at);
    const time = when.toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    return version.author ? `${time} · ${version.author}` : time;
}

async function openScriptVersions() {
    const modalEl = document.getElementById('scriptVersionsModal');
    const list = document.getElementById('script-versions-list');
    scriptVersionChosen = null;
    document.getElementById('restore-script-version').disabled = true;
    document.getElementById('restore-script-version').hidden = isViewOnlyProject(storyboard);
    document.getElementById('script-version-diff').hidden = true;
    document.getElementById('script-version-caption').textContent = 'Pick a version to see how it differs from the script now.';
    list.replaceChildren();
    bootstrap.Modal.getOrCreateInstance(modalEl).show();

    let versions;
    try {
        await flushScriptSave();
        versions = await apiRequest(`/api/script/storyboards/${storyboardId}/versions`);
    } catch (error) {
        showFlashMessage("Couldn't load the script history. Check your connection and try again.", 'danger');
        return;
    }
    document.getElementById('script-versions-empty').hidden = versions.length > 0;
    for (const version of versions) {
        const item = document.createElement('li');
        item.className = 'list-group-item p-0';
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'script-version-pick';
        button.textContent = versionLabel(version);
        button.addEventListener('click', () => showScriptVersion(version, button));
        item.append(button);
        list.append(item);
    }
}

// Shows a version as the changes that restoring it would make to the script now
async function showScriptVersion(version, button) {
    let full;
    try {
        full = await apiRequest(`/api/script/storyboards/${storyboardId}/versions/${version.id}`);
    } catch (error) {
        showFlashMessage("Couldn't load that version. Check your connection and try again.", 'danger');
        return;
    }
    document.querySelectorAll('#script-versions-list [aria-current]').forEach(el => el.removeAttribute('aria-current'));
    button.setAttribute('aria-current', 'true');
    scriptVersionChosen = full;
    const now = document.getElementById('markdown-editor').value;
    const lines = diffScriptLines(now, full.markdown);
    const changed = lines.filter(([kind]) => kind !== 'same').length;
    document.getElementById('script-version-caption').textContent = changed
        ? `${versionLabel(version)}. Restoring it makes these changes.`
        : `${versionLabel(version)} is the same as the script now.`;
    const diff = document.getElementById('script-version-diff');
    renderScriptDiff(diff, lines);
    diff.hidden = false;
    document.getElementById('restore-script-version').disabled = !changed;
}

// Puts the chosen version back. The script it replaces is kept as a version,
// and Undo in the editor takes the restore back.
async function restoreScriptVersion() {
    if (!scriptVersionChosen) return;
    const editor = document.getElementById('markdown-editor');
    try {
        await flushScriptSave();
        await apiRequest(`/api/script/storyboards/${storyboardId}/versions/${scriptVersionChosen.id}/restore`, { method: 'POST' });
    } catch (error) {
        showFlashMessage("Couldn't restore that version. Check your connection and try again.", 'danger');
        return;
    }
    await closeModalFirst(document.getElementById('scriptVersionsModal'));
    replaceWholeScript(editor, scriptVersionChosen.markdown);
    savedScript = scriptVersionChosen.markdown;
    settleScriptDraft(storyboardId, editor.value);
    await loadCards(true);
    showFlashMessage('Version restored. Undo in the script takes it back.', 'success');
}
