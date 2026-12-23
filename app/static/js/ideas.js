// Ideas bank (issue #453): ideas that are not projects yet. Views for the best,
// open, drafts and done; filter by topic or series; sort by rating, priority,
// date or rank. An idea opens in a panel beside the list, where every field
// saves as you leave it and "Start a project" turns it into a project.

if (!requireAuth()) {
    throw new Error('Not authenticated');
}

const IDEAS_PREFS_KEY = 'filmcolab.ideas';
const IDEA_VIEWS = ['best', 'open', 'drafts', 'done', 'all'];
const IDEA_STATUS_WORDS = { draft: 'Draft', open: 'Open', in_progress: 'In progress', done: 'Done', dropped: 'Dropped' };
const IDEA_PRIORITY_WORDS = { high: 'High', medium: 'Medium', low: 'Low' };
const IDEA_SEARCH_DELAY_MS = 250;

const ideasState = {
    view: 'best',
    sort: 'rating',
    topic: '',
    series: '',
    query: '',
    ideas: [],
    open: null,
    searchTimer: null,
};

function ideaText(text) {
    return String(text ?? '').replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
}

// "★★★★☆" for a rating of 4; nothing for an unrated idea
function ideaStars(rating) {
    if (!rating) return '';
    return '★'.repeat(rating) + '☆'.repeat(5 - rating);
}

// "MicroPython, , #Robots" -> ['MicroPython', 'Robots']
function ideaTopicList(text) {
    return String(text || '').split(',').map(topic => topic.trim().replace(/^#/, '')).filter(Boolean);
}

function ideasQuery() {
    const params = new URLSearchParams({ view: ideasState.view, sort: ideasState.sort });
    if (ideasState.topic) params.set('topic', ideasState.topic);
    if (ideasState.series) params.set('series', ideasState.series);
    if (ideasState.query) params.set('q', ideasState.query);
    return `/api/ideas?${params}`;
}

function saveIdeasPrefs() {
    localStorage.setItem(IDEAS_PREFS_KEY, JSON.stringify({ view: ideasState.view, sort: ideasState.sort }));
}

function restoreIdeasPrefs() {
    try {
        const prefs = JSON.parse(localStorage.getItem(IDEAS_PREFS_KEY)) || {};
        if (IDEA_VIEWS.includes(prefs.view)) ideasState.view = prefs.view;
        if (['rating', 'priority', 'date', 'rank'].includes(prefs.sort)) ideasState.sort = prefs.sort;
    } catch (error) { /* no saved preferences */ }
}

function fillSelect(select, values, anyLabel) {
    const chosen = select.value;
    select.innerHTML = `<option value="">${anyLabel}</option>` +
        values.map(value => `<option value="${ideaText(value)}">${ideaText(value)}</option>`).join('');
    select.value = values.includes(chosen) ? chosen : '';
}

function ideaRowHTML(idea) {
    const facts = [];
    if (idea.rating) facts.push(`<span class="ideas-rating" aria-label="Rated ${idea.rating} of 5">${ideaStars(idea.rating)}</span>`);
    if (idea.priority) facts.push(`<span class="ideas-chip">${IDEA_PRIORITY_WORDS[idea.priority]} priority</span>`);
    if (ideasState.view === 'all' || ideasState.view === 'best' || ideasState.view === 'done') {
        facts.push(`<span class="ideas-chip">${IDEA_STATUS_WORDS[idea.status] || idea.status}</span>`);
    }
    if (idea.series) facts.push(`<span class="ideas-chip">${ideaText(idea.series)}</span>`);
    idea.topics.slice(0, 4).forEach(topic => facts.push(`<span class="ideas-topic">${ideaText(topic)}</span>`));
    if (idea.storyboard_id) {
        facts.push(`<a class="ideas-project" href="/storyboards/${idea.storyboard_id}"><i class="bi bi-film" aria-hidden="true"></i> ${ideaText(idea.project_title || 'Project')}</a>`);
    }
    const star = idea.starred ? 'Unstar' : 'Star';
    return `
        <li class="ideas-row" data-idea-id="${idea.id}">
            <button type="button" class="btn btn-light ideas-star${idea.starred ? ' is-starred' : ''}" data-star="${idea.id}"
                aria-pressed="${idea.starred}" aria-label="${star} ${ideaText(idea.title)}" title="${star}">
                <i class="bi ${idea.starred ? 'bi-star-fill' : 'bi-star'}" aria-hidden="true"></i>
            </button>
            <div class="ideas-row-body">
                <button type="button" class="ideas-open" data-open="${idea.id}">${ideaText(idea.title)}</button>
                ${facts.length ? `<div class="ideas-facts">${facts.join('')}</div>` : ''}
            </div>
        </li>`;
}

function emptyIdeasText() {
    if (ideasState.query || ideasState.topic || ideasState.series) return 'No ideas match. Clear the filters to see more.';
    return {
        best: 'No ideas rated 4 stars or more yet. Rate an idea to see it here.',
        open: 'No open ideas.',
        drafts: 'No drafts. Type an idea above, or use the light bulb in the top bar from any page.',
        done: 'Nothing done yet. An idea is done when its project reaches Learn or is archived.',
        all: 'No ideas yet. Type one above and press Enter.',
    }[ideasState.view];
}

function renderIdeas(body) {
    ideasState.ideas = body.ideas;
    document.querySelectorAll('#ideas-views [data-view]').forEach(button => {
        const on = button.dataset.view === ideasState.view;
        button.classList.toggle('active', on);
        button.setAttribute('aria-pressed', String(on));
    });
    Object.entries(body.counts).forEach(([view, count]) => {
        const badge = document.querySelector(`[data-count="${view}"]`);
        if (badge) badge.textContent = count;
    });
    fillSelect(document.getElementById('ideas-topic'), body.topics, 'Any topic');
    fillSelect(document.getElementById('ideas-series'), body.series, 'Any series');
    document.getElementById('ideas-summary').textContent = `${countOf(body.counts.all, 'idea')}, ${body.counts.best} rated 4 or more.`;
    document.getElementById('ideas-list').innerHTML = body.ideas.map(ideaRowHTML).join('');
    const empty = document.getElementById('ideas-empty');
    empty.hidden = body.ideas.length > 0;
    empty.innerHTML = body.ideas.length ? ''
        : `<i class="bi bi-lightbulb" aria-hidden="true"></i><p>${ideaText(emptyIdeasText())}</p>`;
}

async function loadIdeas() {
    try {
        renderIdeas(await apiRequest(ideasQuery()));
    } catch (error) {
        document.getElementById('ideas-summary').textContent = "Couldn't load your ideas. Check your connection and reload the page.";
    }
}

function setIdeasView(view) {
    ideasState.view = view;
    saveIdeasPrefs();
    loadIdeas();
}

async function addIdea(event) {
    event.preventDefault();
    const input = document.getElementById('ideas-add-title');
    const title = input.value.trim();
    if (!title) return;
    try {
        await apiRequest('/api/ideas', { method: 'POST', body: JSON.stringify({ title }) });
        input.value = '';
        if (!['drafts', 'all'].includes(ideasState.view)) {
            showFlashMessage(`Saved "${title}" in Drafts.`, 'success');
        }
        await loadIdeas();
    } catch (error) {
        showFlashMessage("Couldn't save the idea. Check your connection and try again.", 'danger');
    }
}

async function toggleIdeaStar(id) {
    const idea = ideasState.ideas.find(item => item.id === id);
    if (!idea) return;
    try {
        await apiRequest(`/api/ideas/${id}`, { method: 'PUT', body: JSON.stringify({ starred: !idea.starred }) });
        await loadIdeas();
    } catch (error) {
        showFlashMessage("Couldn't star the idea. Check your connection and try again.", 'danger');
    }
}

// ---- the panel ----

function renderIdeaRating(rating) {
    document.getElementById('idea-rating').innerHTML = [1, 2, 3, 4, 5].map(n => `
        <button type="button" class="btn btn-light ideas-star-pick${rating >= n ? ' is-on' : ''}" data-rate="${n}"
            aria-pressed="${rating === n}" aria-label="${countOf(n, 'star')}" title="${countOf(n, 'star')}">
            <i class="bi ${rating >= n ? 'bi-star-fill' : 'bi-star'}" aria-hidden="true"></i>
        </button>`).join('');
}

function fillIdeaPanel(idea) {
    ideasState.open = idea;
    document.querySelectorAll('[data-idea-field]').forEach(input => {
        const value = idea[input.dataset.ideaField];
        if (input.type === 'checkbox') input.checked = Boolean(value);
        else if (input.dataset.ideaField === 'topics') input.value = (value || []).join(', ');
        else input.value = value ?? '';
    });
    renderIdeaRating(idea.rating || 0);
    const start = document.getElementById('idea-start');
    const project = document.getElementById('idea-project');
    start.hidden = Boolean(idea.storyboard_id);
    project.hidden = !idea.storyboard_id;
    if (idea.storyboard_id) project.href = `/storyboards/${idea.storyboard_id}`;
    document.getElementById('idea-saved').textContent = '';
}

async function openIdea(id) {
    try {
        fillIdeaPanel(await apiRequest(`/api/ideas/${id}`));
        bootstrap.Offcanvas.getOrCreateInstance(document.getElementById('idea-panel')).show();
    } catch (error) {
        showFlashMessage("Couldn't open that idea. It may have been deleted.", 'danger');
        loadIdeas();
    }
}

// The value to send for a field as it is in the panel
function ideaFieldValue(input) {
    const field = input.dataset.ideaField;
    if (input.type === 'checkbox') return input.checked;
    if (field === 'topics') return ideaTopicList(input.value);
    if (field === 'rank') return input.value === '' ? null : Number(input.value);
    if (field === 'body') return input.value;
    if (field === 'title') return input.value.trim() || ideasState.open.title;
    return input.value.trim() || null;
}

async function saveIdea(changes) {
    const idea = ideasState.open;
    if (!idea) return;
    const saved = document.getElementById('idea-saved');
    try {
        const updated = await apiRequest(`/api/ideas/${idea.id}`, { method: 'PUT', body: JSON.stringify(changes) });
        ideasState.open = updated;
        saved.textContent = 'Saved';
        loadIdeas();
        return updated;
    } catch (error) {
        saved.textContent = "Couldn't save. Check your connection and try again.";
        return null;
    }
}

async function rateIdea(n) {
    const rating = ideasState.open && ideasState.open.rating === n ? null : n;
    renderIdeaRating(rating || 0);
    await saveIdea({ rating });
}

// A new project opens on its documents, where the idea's text and creative direction are
function goToStartedProject(storyboardId) {
    window.location.href = `/storyboards/${storyboardId}/documents`;
}

async function startIdeaProject() {
    const idea = ideasState.open;
    if (!idea) return;
    const button = document.getElementById('idea-start');
    button.disabled = true;
    try {
        const result = await apiRequest(`/api/ideas/${idea.id}/start`, { method: 'POST' });
        goToStartedProject(result.storyboard_id);
    } catch (error) {
        showFlashMessage(`Couldn't start the project. ${error.message || 'Check your connection and try again.'}`, 'danger');
    } finally {
        button.disabled = false;
    }
}

async function deleteIdea() {
    const idea = ideasState.open;
    if (!idea) return;
    const ok = await askConfirm({ title: `Delete "${idea.title}"?`, body: idea.storyboard_id ? 'Its project stays.' : '' });
    if (!ok) return;
    try {
        await apiRequest(`/api/ideas/${idea.id}`, { method: 'DELETE' });
        bootstrap.Offcanvas.getOrCreateInstance(document.getElementById('idea-panel')).hide();
        ideasState.open = null;
        loadIdeas();
    } catch (error) {
        showFlashMessage("Couldn't delete the idea. Check your connection and try again.", 'danger');
    }
}

function wireIdeasPage() {
    document.getElementById('ideas-add').addEventListener('submit', addIdea);
    document.getElementById('ideas-views').addEventListener('click', (event) => {
        const button = event.target.closest('[data-view]');
        if (button) setIdeasView(button.dataset.view);
    });
    document.getElementById('ideas-sort').addEventListener('change', (event) => {
        ideasState.sort = event.target.value;
        saveIdeasPrefs();
        loadIdeas();
    });
    document.getElementById('ideas-topic').addEventListener('change', (event) => {
        ideasState.topic = event.target.value;
        loadIdeas();
    });
    document.getElementById('ideas-series').addEventListener('change', (event) => {
        ideasState.series = event.target.value;
        loadIdeas();
    });
    document.getElementById('ideas-search').addEventListener('input', (event) => {
        clearTimeout(ideasState.searchTimer);
        ideasState.searchTimer = setTimeout(() => {
            ideasState.query = event.target.value.trim();
            loadIdeas();
        }, IDEA_SEARCH_DELAY_MS);
    });
    document.getElementById('ideas-list').addEventListener('click', (event) => {
        const star = event.target.closest('[data-star]');
        if (star) return toggleIdeaStar(Number(star.dataset.star));
        const open = event.target.closest('[data-open]');
        if (open) openIdea(Number(open.dataset.open));
    });
    document.getElementById('idea-form').addEventListener('change', (event) => {
        const input = event.target.closest('[data-idea-field]');
        if (input) saveIdea({ [input.dataset.ideaField]: ideaFieldValue(input) });
    });
    document.getElementById('idea-form').addEventListener('submit', (event) => event.preventDefault());
    document.getElementById('idea-rating').addEventListener('click', (event) => {
        const star = event.target.closest('[data-rate]');
        if (star) rateIdea(Number(star.dataset.rate));
    });
    document.getElementById('idea-start').addEventListener('click', startIdeaProject);
    document.getElementById('idea-delete').addEventListener('click', deleteIdea);
    document.addEventListener('filmcolab:idea-added', loadIdeas);
}

document.addEventListener('DOMContentLoaded', () => {
    restoreIdeasPrefs();
    document.getElementById('ideas-sort').value = ideasState.sort;
    wireIdeasPage();
    loadIdeas();
});
