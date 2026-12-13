// Quick idea (issue #453): the light bulb in the top bar, on every page and on
// a phone. Type one line, press Enter, and it is a draft in the ideas bank.

function showIdeaNav() {
    const signedIn = typeof isAuthenticated === 'function' && isAuthenticated();
    ['nav-ideas', 'nav-quick-idea'].forEach(id => {
        const item = document.getElementById(id);
        if (item) item.hidden = !signedIn;
    });
}

async function saveQuickIdea(event) {
    event.preventDefault();
    const input = document.getElementById('quick-idea-title');
    const status = document.getElementById('quick-idea-status');
    const title = input.value.trim();
    if (!title) return;
    input.disabled = true;
    try {
        await apiRequest('/api/ideas', { method: 'POST', body: JSON.stringify({ title }) });
        input.value = '';
        status.textContent = `Saved "${title}" as a draft.`;
        document.dispatchEvent(new CustomEvent('filmcolab:idea-added'));
    } catch (error) {
        status.textContent = "Couldn't save the idea. Check your connection and try again.";
    } finally {
        input.disabled = false;
        input.focus();
    }
}

document.addEventListener('DOMContentLoaded', () => {
    showIdeaNav();
    const form = document.getElementById('quick-idea-form');
    if (!form) return;
    form.addEventListener('submit', saveQuickIdea);
    document.getElementById('quick-idea-button').addEventListener('shown.bs.dropdown', () => {
        document.getElementById('quick-idea-title').focus();
    });
});
