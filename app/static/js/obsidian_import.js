// Import from Obsidian (issue #461): pick a folder, see what each note
// becomes, then import. The ideas page imports ideas; the projects page
// imports video folders as projects.

const vaultImport = { what: 'ideas', files: [], plan: null };
const VAULT_PICTURE = /\.(png|jpe?g|gif|webp)$/i;
const VAULT_HIDDEN = /(^|\/)(\.obsidian|\.trash|\.git|__MACOSX)(\/|$)/i;
const VAULT_PICTURE_LIMIT = 15 * 1024 * 1024;

function vaultText(value) {
    const span = document.createElement('span');
    span.textContent = value == null ? '' : String(value);
    return span.innerHTML;
}

function vaultBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(binary);
}

function vaultRead(file, asText) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        if (asText) reader.readAsText(file);
        else reader.readAsArrayBuffer(file);
    });
}

// The picked files as the server takes them: notes as text, pictures as base64, the rest by name
async function readVaultFiles(fileList, what) {
    const files = [];
    for (const file of Array.from(fileList || [])) {
        const path = file.webkitRelativePath || file.name;
        if (VAULT_HIDDEN.test(path)) continue;
        if (/\.md$/i.test(path)) {
            files.push({ path, text: await vaultRead(file, true) });
        } else if (what === 'production' && VAULT_PICTURE.test(path) && file.size <= VAULT_PICTURE_LIMIT) {
            files.push({ path, data: vaultBase64(await vaultRead(file, false)) });
        } else {
            files.push({ path });
        }
    }
    return files;
}

function vaultExisting() {
    const checked = document.querySelector('input[name="vault-import-existing"]:checked');
    return checked ? checked.value : 'update';
}

function vaultPlural(count, word) {
    return `${count} ${word}${count === 1 ? '' : 's'}`;
}

function vaultSummary(plan, done) {
    const counts = plan.counts || {};
    const noun = plan.what === 'ideas' ? 'idea' : 'project';
    const parts = [];
    if (counts.add) parts.push(`${done ? 'Added' : 'Adds'} ${vaultPlural(counts.add, noun)}`);
    if (counts.update) {
        const what = counts.add ? counts.update : vaultPlural(counts.update, noun);
        parts.push(`${done ? 'updated' : 'updates'} ${what}`);
    }
    if (counts.skip) parts.push(`${done ? 'left' : 'leaves'} ${counts.skip} as ${counts.skip === 1 ? 'it is' : 'they are'}`);
    if (plan.warnings) parts.push(vaultPlural(plan.warnings, 'thing') + ' to check');
    const text = parts.join(', ') || 'Nothing to import';
    return text.charAt(0).toUpperCase() + text.slice(1) + '.';
}

const VAULT_ACTIONS = { add: 'New', update: 'Update', skip: 'Leave as it is', failed: 'Not imported' };

function vaultWarnings(item) {
    return (item.warnings || []).map(text => `<span class="vault-import-warning">${vaultText(text)}</span>`).join('');
}

function renderVaultPlan(plan, done) {
    document.getElementById('vault-import-summary').textContent = vaultSummary(plan, done);
    const preview = document.getElementById('vault-import-preview');
    if (plan.what === 'ideas') {
        preview.innerHTML = `<ul class="vault-import-list">${plan.items.map(item => `
            <li><span class="vault-import-file">${vaultText(item.title || item.path)}</span>
                <span class="vault-import-becomes">${vaultText(item.reason || VAULT_ACTIONS[item.action])}</span>
                ${vaultWarnings(item)}</li>`).join('')}</ul>`;
        return;
    }
    preview.innerHTML = plan.projects.map(project => `
        <section class="vault-import-project">
            <h3 class="vault-import-project-title">${vaultText(project.title)}
                <span class="vault-import-becomes">${vaultText(VAULT_ACTIONS[project.action])}</span></h3>
            ${(project.warnings || []).map(text => `<p class="vault-import-warning">${vaultText(text)}</p>`).join('')}
            <ul class="vault-import-list">${project.items.map(item => `
                <li><span class="vault-import-file">${vaultText(item.path.split('/').pop())}</span>
                    <span class="vault-import-becomes">${vaultText(item.becomes)}</span>
                    ${vaultWarnings(item)}</li>`).join('')}</ul>
        </section>`).join('');
}

function vaultRequest(dryRun) {
    return apiRequest('/api/import/obsidian', {
        method: 'POST',
        body: JSON.stringify({ what: vaultImport.what, files: vaultImport.files,
                               on_existing: vaultExisting(), dry_run: dryRun }),
    });
}

async function previewVaultImport() {
    const go = document.getElementById('vault-import-go');
    go.disabled = true;
    vaultImport.plan = null;
    document.getElementById('vault-import-preview').innerHTML = '';
    if (!vaultImport.files.length) {
        document.getElementById('vault-import-summary').textContent = '';
        return;
    }
    document.getElementById('vault-import-summary').textContent = 'Reading the notes…';
    try {
        vaultImport.plan = await vaultRequest(true);
        renderVaultPlan(vaultImport.plan, false);
        const counts = vaultImport.plan.counts || {};
        go.disabled = !(counts.add || counts.update);
    } catch (error) {
        document.getElementById('vault-import-summary').textContent = error.message;
    }
}

async function pickVaultFolder(event) {
    document.getElementById('vault-import-summary').textContent = 'Reading the folder…';
    vaultImport.files = await readVaultFiles(event.target.files, vaultImport.what);
    await previewVaultImport();
}

// Where to go once it is done: back to the ideas, or into the one project imported
function afterVaultImport(plan) {
    if (plan.what === 'ideas') {
        document.dispatchEvent(new CustomEvent('filmcolab:idea-added'));
        return null;
    }
    const made = plan.projects.filter(project => project.storyboard_id && project.action !== 'skip');
    return made.length === 1 ? `/storyboards/${made[0].storyboard_id}/documents` : '/storyboards';
}

function goToVaultImport(url) {
    window.location.href = url;
}

async function runVaultImport() {
    const go = document.getElementById('vault-import-go');
    go.disabled = true;
    document.getElementById('vault-import-summary').textContent = 'Importing…';
    try {
        const plan = await vaultRequest(false);
        renderVaultPlan(plan, true);
        const cancel = document.querySelector('#obsidianImportModal .modal-footer [data-bs-dismiss]');
        if (cancel) cancel.textContent = 'Close';
        const next = afterVaultImport(plan);
        if (next) goToVaultImport(next);
    } catch (error) {
        document.getElementById('vault-import-summary').textContent = error.message;
        go.disabled = false;
    }
}

function wireVaultImport() {
    const modal = document.getElementById('obsidianImportModal');
    if (!modal) return;
    vaultImport.what = modal.dataset.importWhat || 'ideas';
    document.getElementById('vault-import-folder').addEventListener('change', pickVaultFolder);
    document.querySelectorAll('input[name="vault-import-existing"]')
        .forEach(input => input.addEventListener('change', previewVaultImport));
    document.getElementById('vault-import-go').addEventListener('click', runVaultImport);
}

document.addEventListener('DOMContentLoaded', wireVaultImport);
