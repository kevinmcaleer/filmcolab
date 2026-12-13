// A new account's first screen (issue #320): name the next video, then
// straight into its script. Someone who already has a project goes to them.

async function skipWhenThereAreProjects() {
    try {
        const response = await apiRequest('/api/storyboards?page_size=1');
        if ((response.storyboards || []).length) window.location.href = '/storyboards';
    } catch (error) {
        // The form still works; the server says if the plan is full
        console.warn('Could not check for projects', error);
    }
}

async function startFirstVideo(event) {
    event.preventDefault();
    const field = document.getElementById('welcome-title');
    const title = field.value.trim();
    if (!title) {
        setFieldError(field, 'Give the video a working title.');
        field.focus();
        return;
    }
    setFieldError(field, '');
    try {
        const project = await apiRequest('/api/storyboards', {
            method: 'POST',
            body: JSON.stringify({ title, template: chosenTemplate(event.target) }),
        });
        window.location.href = `/storyboards/${project.id}?start=1`;
    } catch (error) {
        console.error('Failed to create the first project:', error);
        showFlashMessage("Couldn't start the project. Check your connection and try again.", 'danger');
    }
}

function initWelcome() {
    if (!requireAuth()) return;
    document.getElementById('welcome-form').addEventListener('submit', startFirstVideo);
    document.getElementById('welcome-title').focus();
    skipWhenThereAreProjects();
    loadTemplateChoices();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initWelcome);
else initWelcome();
