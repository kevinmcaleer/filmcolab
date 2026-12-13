// A project's documents (issue #454): the brief, research, outline and the
// rest of a video's notes, listed by part of the work, with the one open on the
// right. Text saves as you type; History shows earlier versions and what changed.

if (!requireAuth()) {
    throw new Error('Not authenticated');
}

const DOCS_SAVE_DELAY_MS = 800;

const docsState = {
    storyboardId: Number(document.getElementById('docs').dataset.storyboardId),
    documents: [],
    kinds: [],
    groups: {},
    canEdit: false,
    open: null,        // the document on show, with its markdown
    saveTimer: null,
    reading: false,
    versionChosen: null,
};

function docsApi(path = '') {
    return `/api/storyboards/${docsState.storyboardId}/documents${path}`;
}

function docsText(text) {
    return String(text ?? '').replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
}

// "by Kev · 2 hours ago", naming an assistant or agent as one
function docByline(doc) {
    const when = formatRelativeTime(doc.updated_at);
    if (!doc.updated_by) return when;
    const who = {
        assistant: `${doc.updated_by} (your assistant)`,
        agent: `${doc.updated_by} (agent)`,
    }[doc.updated_source] || doc.updated_by;
    return `${who} · ${when}`;
}

// Kinds the project has no document of yet (any number of notes is fine)
function missingKinds(documents, kinds) {
    const have = new Set(documents.map(doc => doc.kind));
    return kinds.filter(kind => kind.key === 'note' || !have.has(kind.key));
}

// The markdown to show in Read: front matter and Obsidian embeds left out, [[links]] as their words
// Imported pictures are written fc-picture:<key>; the server sends a signed link for each
function readableMarkdown(markdown, pictures) {
    const links = pictures || {};
    return String(markdown || '')
        .replace(/fc-picture:([\w/.-]+)/g, (whole, key) => links[key] || whole)
        .replace(/^---\n[\s\S]*?\n---\n/, '')
        .replace(/^!\[\[[^\]]*\]\]\s*$/gm, '')
        .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
        .replace(/\[\[([^\]]+)\]\]/g, '$1');
}

function renderDocsList() {
    const nav = document.getElementById('docs-groups');
    const byGroup = {};
    docsState.documents.forEach(doc => (byGroup[doc.group] = byGroup[doc.group] || []).push(doc));
    const open = docsState.open ? docsState.open.id : null;
    const groups = Object.entries(docsState.groups).filter(([key]) => byGroup[key]);
    nav.innerHTML = groups.map(([key, label]) => `
        <h2 class="docs-group-title">${docsText(label)}</h2>
        <ul class="list-unstyled docs-group">
            ${byGroup[key].map(doc => `
                <li><a class="docs-item${doc.id === open ? ' here' : ''}" href="#doc-${doc.id}"
                       ${doc.id === open ? 'aria-current="page"' : ''}>
                    <span class="docs-item-title">${docsText(doc.title)}</span>
                    ${doc.status === 'done' ? '<i class="bi bi-check2 docs-item-done" aria-label="Done"></i>' : ''}
                </a></li>`).join('')}
        </ul>`).join('') + (docsState.canEdit ? newDocumentMenu() : '');
}

function newDocumentMenu() {
    const options = missingKinds(docsState.documents, docsState.kinds).map(kind =>
        `<li><button class="dropdown-item" type="button" data-new-kind="${kind.key}">${docsText(kind.label)}</button></li>`);
    return `
        <div class="dropdown docs-new">
            <button class="btn btn-light" type="button" data-bs-toggle="dropdown" aria-expanded="false" id="docs-new">
                <i class="bi bi-plus-lg" aria-hidden="true"></i> New document
            </button>
            <ul class="dropdown-menu docs-new-menu">${options.join('')}</ul>
        </div>`;
}

function renderDocsOverview() {
    const cards = document.getElementById('docs-cards');
    const hint = document.getElementById('docs-hint');
    const documents = docsState.documents;
    if (!documents.length) {
        hint.textContent = docsState.canEdit
            ? 'Nothing here yet. Start a brief, research or any note with New document, or let your assistant write them over MCP.'
            : 'Nothing here yet.';
    } else {
        const done = documents.filter(doc => doc.status === 'done').length;
        hint.textContent = `${countOf(documents.length, 'document')}, ${done} done.`;
    }
    cards.innerHTML = documents.map(doc => `
        <a class="docs-card" href="#doc-${doc.id}">
            ${doc.title === doc.kind_label ? '' : `<span class="docs-card-kind">${docsText(doc.kind === 'note' ? 'Note' : doc.kind_label)}</span>`}
            <span class="docs-card-title">${docsText(doc.title)}</span>
            <span class="docs-card-summary">${docsText(doc.summary || 'Empty')}</span>
            <span class="docs-card-meta">
                <span class="docs-pill${doc.status === 'done' ? ' done' : ''}">${doc.status === 'done' ? 'Done' : 'Draft'}</span>
                ${docsText(docByline(doc))}
            </span>
        </a>`).join('');
}

// One of the overview, a document or the creative direction is on show
function showDocsPane(pane) {
    document.getElementById('docs-overview').hidden = pane !== 'overview';
    document.getElementById('docs-editor').hidden = pane !== 'editor';
    document.getElementById('direction').hidden = pane !== 'direction';
    const pack = document.getElementById('publish-pack');
    if (pack) pack.hidden = pane !== 'publish';
    for (const [id, name] of [['docs-direction-link', 'direction'], ['docs-publish-link', 'publish']]) {
        const link = document.getElementById(id);
        if (!link) continue;
        link.classList.toggle('here', pane === name);
        if (pane === name) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
    }
}

function showOverview() {
    flushDocumentSave();
    docsState.open = null;
    showDocsPane('overview');
    renderDocsList();
    renderDocsOverview();
}

async function loadDocuments() {
    const [project, list] = await Promise.all([
        apiRequest(`/api/storyboards/${docsState.storyboardId}`),
        apiRequest(docsApi()),
    ]);
    const projectLink = document.getElementById('docs-project');
    projectLink.textContent = project.title;
    document.title = `Documents · ${project.title} - FilmColab`;
    Object.assign(docsState, { documents: list.documents, kinds: list.kinds, groups: list.groups, canEdit: list.can_edit });
    document.getElementById('docs').classList.toggle('view-only', !list.can_edit);
    await showFromHash();
}

async function showFromHash() {
    const match = window.location.hash.match(/^#doc-(\d+)$/);
    if (match) {
        await openDocument(Number(match[1]));
    } else if (window.location.hash === '#direction') {
        flushDocumentSave();
        docsState.open = null;
        showDocsPane('direction');
        renderDocsList();
        await showCreativeDirection(docsState.storyboardId);
    } else if (window.location.hash === '#publish' && typeof showPublishPack === 'function') {
        flushDocumentSave();
        docsState.open = null;
        showDocsPane('publish');
        renderDocsList();
        await showPublishPack(docsState.storyboardId);
    } else {
        showOverview();
    }
}

async function openDocument(id) {
    flushDocumentSave();
    let doc;
    try {
        doc = await apiRequest(docsApi(`/${id}`));
    } catch (error) {
        showFlashMessage("Couldn't open that document. It may have been deleted.", 'danger');
        showOverview();
        return;
    }
    docsState.open = doc;
    showDocsPane('editor');
    document.getElementById('doc-kind').textContent = doc.kind === 'note' ? 'Note' : doc.kind_label;
    const title = document.getElementById('doc-title');
    title.value = doc.title;
    title.readOnly = !docsState.canEdit;
    const text = document.getElementById('doc-text');
    text.value = doc.markdown;
    text.readOnly = !docsState.canEdit;
    const done = document.getElementById('doc-done');
    done.checked = doc.status === 'done';
    done.disabled = !docsState.canEdit;
    document.getElementById('doc-byline').textContent = docByline(doc);
    document.getElementById('doc-status').textContent = '';
    setReading(!docsState.canEdit || docsState.reading);
    renderDocsList();
}

function setReading(reading) {
    docsState.reading = reading;
    document.getElementById('doc-show-write').setAttribute('aria-pressed', String(!reading));
    document.getElementById('doc-show-read').setAttribute('aria-pressed', String(reading));
    document.getElementById('doc-show-write').classList.toggle('active', !reading);
    document.getElementById('doc-show-read').classList.toggle('active', reading);
    document.getElementById('doc-text').hidden = reading;
    const read = document.getElementById('doc-read');
    read.hidden = !reading;
    if (reading) {
        const markdown = readableMarkdown(document.getElementById('doc-text').value,
            docsState.open && docsState.open.pictures);
        read.innerHTML = window.DOMPurify && window.marked
            ? DOMPurify.sanitize(marked.parse(markdown))
            : `<pre>${docsText(markdown)}</pre>`;
    }
}

// Replace the document in the list with what the server sent back
function keepDocument(doc) {
    const index = docsState.documents.findIndex(item => item.id === doc.id);
    if (index >= 0) docsState.documents[index] = doc;
    else docsState.documents.push(doc);
    if (docsState.open && docsState.open.id === doc.id) {
        docsState.open = doc;
        document.getElementById('doc-byline').textContent = docByline(doc);
    }
}

function scheduleDocumentSave() {
    clearTimeout(docsState.saveTimer);
    document.getElementById('doc-status').textContent = 'Editing…';
    docsState.saveTimer = setTimeout(saveDocumentText, DOCS_SAVE_DELAY_MS);
}

function flushDocumentSave() {
    if (docsState.saveTimer) {
        clearTimeout(docsState.saveTimer);
        saveDocumentText();
    }
}

async function saveDocumentText() {
    docsState.saveTimer = null;
    const doc = docsState.open;
    if (!doc) return;
    const markdown = document.getElementById('doc-text').value;
    if (markdown === doc.markdown) {
        document.getElementById('doc-status').textContent = 'Saved';
        return;
    }
    await updateOpenDocument({ markdown }, doc.id);
}

async function updateOpenDocument(changes, id = docsState.open && docsState.open.id) {
    const status = document.getElementById('doc-status');
    status.textContent = 'Saving…';
    try {
        const saved = await apiRequest(docsApi(`/${id}`), { method: 'PUT', body: JSON.stringify(changes) });
        keepDocument(saved);
        status.textContent = 'Saved';
        renderDocsList();
    } catch (error) {
        status.textContent = "Couldn't save. Check your connection; your text is still here.";
    }
}

async function newDocument(kind) {
    try {
        const doc = await apiRequest(docsApi(), { method: 'POST', body: JSON.stringify({ kind }) });
        keepDocument(doc);
        window.location.hash = `#doc-${doc.id}`;
        await openDocument(doc.id);
        setReading(false);
        document.getElementById('doc-text').focus();
    } catch (error) {
        showFlashMessage(`Couldn't start the document. ${error.message || ''}`.trim(), 'danger');
    }
}

async function deleteOpenDocument() {
    const doc = docsState.open;
    if (!doc) return;
    const ok = await askConfirm({ title: `Delete "${doc.title}"?`, body: 'Its history goes with it.' });
    if (!ok) return;
    try {
        await apiRequest(docsApi(`/${doc.id}`), { method: 'DELETE' });
        docsState.documents = docsState.documents.filter(item => item.id !== doc.id);
        docsState.open = null;
        window.location.hash = '';
        showOverview();
    } catch (error) {
        showFlashMessage("Couldn't delete the document. Check your connection and try again.", 'danger');
    }
}

async function openDocumentHistory() {
    const doc = docsState.open;
    if (!doc) return;
    flushDocumentSave();
    docsState.versionChosen = null;
    const restore = document.getElementById('doc-restore');
    restore.disabled = true;
    restore.hidden = !docsState.canEdit;
    document.getElementById('doc-version-diff').hidden = true;
    document.getElementById('doc-version-caption').textContent = 'Pick a version to see how it differs from the document now.';
    const versions = await apiRequest(docsApi(`/${doc.id}/versions`));
    document.getElementById('doc-versions-empty').hidden = versions.length > 0;
    const list = document.getElementById('doc-versions-list');
    list.innerHTML = versions.map(version => `
        <li class="list-group-item p-0"><button type="button" class="docs-version-pick" data-version-id="${version.id}">
            ${docsText(versionLabel(version))}</button></li>`).join('');
    bootstrap.Modal.getOrCreateInstance(document.getElementById('docVersionsModal')).show();
}

async function showDocumentVersion(versionId, button) {
    const doc = docsState.open;
    const version = await apiRequest(docsApi(`/${doc.id}/versions/${versionId}`));
    docsState.versionChosen = version;
    document.querySelectorAll('.docs-version-pick').forEach(pick => pick.removeAttribute('aria-current'));
    if (button) button.setAttribute('aria-current', 'true');
    const diff = document.getElementById('doc-version-diff');
    renderScriptDiff(diff, diffScriptLines(document.getElementById('doc-text').value, version.markdown));
    diff.hidden = false;
    document.getElementById('doc-version-caption').textContent = 'Lines with + are in this version and not now; lines with - are only in the document now.';
    document.getElementById('doc-restore').disabled = false;
}

async function restoreDocumentVersion() {
    const doc = docsState.open;
    const version = docsState.versionChosen;
    if (!doc || !version) return;
    try {
        const saved = await apiRequest(docsApi(`/${doc.id}/versions/${version.id}/restore`), { method: 'POST' });
        keepDocument(saved);
        document.getElementById('doc-text').value = saved.markdown;
        docsState.open = saved;
        setReading(docsState.reading);
        bootstrap.Modal.getOrCreateInstance(document.getElementById('docVersionsModal')).hide();
        showFlashMessage('Version restored. The text it replaced is in History.', 'success');
    } catch (error) {
        showFlashMessage("Couldn't restore that version. Check your connection and try again.", 'danger');
    }
}

async function copyOpenDocument() {
    try {
        await navigator.clipboard.writeText(document.getElementById('doc-text').value);
        showFlashMessage('Markdown copied.', 'success');
    } catch (error) {
        showFlashMessage("Couldn't copy. Select the text and copy it instead.", 'warning');
    }
}

function wireDocumentsPage() {
    document.getElementById('doc-text').addEventListener('input', scheduleDocumentSave);
    document.getElementById('doc-title').addEventListener('change', (event) => {
        const title = event.target.value.trim();
        if (title && docsState.open && title !== docsState.open.title) updateOpenDocument({ title });
    });
    document.getElementById('doc-done').addEventListener('change', (event) => {
        updateOpenDocument({ status: event.target.checked ? 'done' : 'draft' });
    });
    document.getElementById('doc-show-write').addEventListener('click', () => setReading(false));
    document.getElementById('doc-show-read').addEventListener('click', () => setReading(true));
    document.getElementById('doc-history').addEventListener('click', openDocumentHistory);
    document.getElementById('doc-copy').addEventListener('click', copyOpenDocument);
    document.getElementById('doc-delete').addEventListener('click', deleteOpenDocument);
    document.getElementById('doc-restore').addEventListener('click', restoreDocumentVersion);
    document.getElementById('docs-overview-link').addEventListener('click', (event) => {
        event.preventDefault();
        history.pushState(null, '', window.location.pathname);
        showOverview();
    });
    document.getElementById('doc-versions-list').addEventListener('click', (event) => {
        const pick = event.target.closest('[data-version-id]');
        if (pick) showDocumentVersion(Number(pick.dataset.versionId), pick);
    });
    document.getElementById('docs-groups').addEventListener('click', (event) => {
        const kind = event.target.closest('[data-new-kind]');
        if (kind) newDocument(kind.dataset.newKind);
    });
    window.addEventListener('hashchange', showFromHash);
    window.addEventListener('beforeunload', flushDocumentSave);
}

document.addEventListener('DOMContentLoaded', () => {
    wireDocumentsPage();
    loadDocuments().catch(() => {
        document.getElementById('docs-project').textContent = 'Project';
        document.getElementById('docs-hint').textContent = "Couldn't load the documents. Check your connection and reload the page.";
    });
});
