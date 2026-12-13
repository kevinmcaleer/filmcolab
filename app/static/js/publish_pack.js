// Publish pack (issue #458): the blog post, description, social posts and
// newsletter in the order to write them, the required mentions checked
// against them, and the blog post downloaded as a Jekyll draft.

const packState = { storyboardId: null, pack: null, canEdit: false };
const PACK_STATUS = { missing: 'Not written', draft: 'Draft', done: 'Done' };
const PACK_PLACES = { description: 'Description', blog_post: 'Blog post', social_posts: 'Social posts', newsletter: 'Newsletter' };
const PACK_CHECKS = { met: 'Met', missing: 'Missing', not_written: 'Not written yet' };

function packText(value) {
    const span = document.createElement('span');
    span.textContent = value == null ? '' : String(value);
    return span.innerHTML;
}

function packItemHtml(item) {
    const open = item.document_id
        ? `<a class="btn btn-light" href="#doc-${item.document_id}">Open</a>`
        : (packState.canEdit ? `<button type="button" class="btn btn-light" data-pack-new="${item.kind}">Write it</button>` : '');
    const jekyll = item.kind === 'blog_post' && item.status !== 'missing'
        ? '<button type="button" class="btn btn-light" id="publish-pack-jekyll"><i class="bi bi-download" aria-hidden="true"></i> Download for Jekyll</button>'
        : '';
    return `
        <li class="publish-pack-item">
            <span class="publish-pack-name">${packText(item.label)}</span>
            <span class="docs-pill${item.status === 'done' ? ' done' : ''}">${PACK_STATUS[item.status] || item.status}</span>
            <span class="publish-pack-actions">${jekyll}${open}</span>
        </li>`;
}

function requirementHtml(requirement) {
    const checks = Object.entries(requirement.checks).map(([place, state]) => `
        <li class="publish-pack-check ${state}">${packText(PACK_PLACES[place] || place)}: ${PACK_CHECKS[state] || state}</li>`).join('');
    const remove = packState.canEdit
        ? `<button type="button" class="btn btn-light" data-pack-remove="${requirement.id}" aria-label="Remove ${packText(requirement.mention)}" title="Remove"><i class="bi bi-x-lg" aria-hidden="true"></i></button>`
        : '';
    return `
        <li class="publish-pack-requirement${requirement.met ? ' met' : ''}">
            <div class="publish-pack-requirement-head">
                <strong>${packText(requirement.mention)}</strong>${remove}
            </div>
            ${requirement.note ? `<p class="docs-hint">${packText(requirement.note)}</p>` : ''}
            <ul class="list-unstyled publish-pack-checks">${checks}</ul>
        </li>`;
}

function renderPublishPack() {
    const pack = packState.pack;
    document.getElementById('publish-pack-items').innerHTML = pack.items.map(packItemHtml).join('');
    document.getElementById('publish-pack-requirements').innerHTML = pack.requirements.map(requirementHtml).join('');
    document.getElementById('publish-pack-add').hidden = !packState.canEdit;
    const hint = document.getElementById('publish-pack-hint');
    hint.textContent = pack.missing
        ? `${pack.missing} required mention${pack.missing === 1 ? ' is' : 's are'} missing. Add ${pack.missing === 1 ? 'it' : 'them'} before you publish.`
        : 'A sponsor\'s or client\'s product name, link or phrase that must appear. Each is checked in the places it names.';
    hint.classList.toggle('publish-pack-missing', Boolean(pack.missing));
    renderPackChapters(pack.chapters);
}

// The final cut's chapters (#439): real times, and whether the description has them yet
function renderPackChapters(chapters) {
    const section = document.getElementById('publish-pack-chapters');
    if (!section) return;
    section.hidden = !chapters;
    if (!chapters) return;
    const text = document.getElementById('publish-pack-chapters-text');
    text.value = chapters.text;
    text.rows = Math.max(3, chapters.text.split('\n').length);
    const hint = document.getElementById('publish-pack-chapters-hint');
    hint.textContent = chapters.in_description
        ? `From the final cut, "${chapters.cut_title}". The YouTube description has them.`
        : `From the final cut, "${chapters.cut_title}". Paste them into the YouTube description.`;
    hint.classList.toggle('publish-pack-missing', !chapters.in_description);
    const problems = document.getElementById('publish-pack-chapter-problems');
    problems.replaceChildren(...chapters.problems.map(problem => {
        const item = document.createElement('li');
        item.textContent = problem;
        return item;
    }));
}

async function copyPackChapters() {
    const chapters = packState.pack && packState.pack.chapters;
    if (!chapters) return;
    try {
        await navigator.clipboard.writeText(chapters.text);
        showFlashMessage('Chapters copied. Paste them into the YouTube description.', 'success');
    } catch (error) {
        showFlashMessage("Couldn't copy. Select the chapters and copy them yourself.", 'danger');
    }
}

async function showPublishPack(storyboardId) {
    packState.storyboardId = storyboardId;
    try {
        const pack = await apiRequest(`/api/storyboards/${storyboardId}/publish-pack`);
        packState.pack = pack;
        packState.canEdit = Boolean(pack.can_edit);
        renderPublishPack();
    } catch (error) {
        showFlashMessage("Couldn't load the publish pack. Check your connection and try again.", 'danger');
    }
}

async function addRequirement(event) {
    event.preventDefault();
    const mention = document.getElementById('publish-pack-mention');
    const note = document.getElementById('publish-pack-note');
    const places = [...document.querySelectorAll('.publish-pack-places input:checked')].map(input => input.value);
    if (!mention.value.trim()) return;
    if (!places.length) {
        showFlashMessage('Choose at least one place it must appear.', 'warning');
        return;
    }
    try {
        packState.pack = await apiRequest(`/api/storyboards/${packState.storyboardId}/publish-requirements`, {
            method: 'POST', body: JSON.stringify({ mention: mention.value.trim(), places, note: note.value.trim() || null }) });
        mention.value = '';
        note.value = '';
        renderPublishPack();
    } catch (error) {
        showFlashMessage(error.message, 'danger');
    }
}

async function removeRequirement(id) {
    try {
        packState.pack = await apiRequest(`/api/storyboards/${packState.storyboardId}/publish-requirements/${id}`,
            { method: 'DELETE' });
        renderPublishPack();
    } catch (error) {
        showFlashMessage(error.message, 'danger');
    }
}

function saveDownload(name, text) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown' }));
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
}

async function downloadJekyll() {
    try {
        const response = await fetch(`/api/storyboards/${packState.storyboardId}/blog-post.md`,
            { headers: { Authorization: `Bearer ${getAuthToken()}` } });
        if (!response.ok) throw new Error("Couldn't make the blog post file. Try again.");
        const disposition = response.headers.get('content-disposition') || '';
        const name = (disposition.match(/filename="([^"]+)"/) || [])[1] || 'blog-post.md';
        saveDownload(name, await response.text());
    } catch (error) {
        showFlashMessage(error.message, 'danger');
    }
}

function wirePublishPack() {
    const pane = document.getElementById('publish-pack');
    if (!pane) return;
    document.getElementById('publish-pack-add').addEventListener('submit', addRequirement);
    pane.addEventListener('click', (event) => {
        const remove = event.target.closest('[data-pack-remove]');
        if (remove) removeRequirement(Number(remove.dataset.packRemove));
        const write = event.target.closest('[data-pack-new]');
        if (write && typeof newDocument === 'function') newDocument(write.dataset.packNew);
        if (event.target.closest('#publish-pack-jekyll')) downloadJekyll();
        if (event.target.closest('#publish-pack-chapters-copy')) copyPackChapters();
    });
}

document.addEventListener('DOMContentLoaded', wirePublishPack);
