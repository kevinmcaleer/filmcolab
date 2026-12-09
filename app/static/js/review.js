// A client's review page: join with a name and email, then watch the cut (issue #237).

let reviewToken = null;

// Guest requests carry the review cookie, not a login token; a 401 means "join first"
async function reviewRequest(path, options = {}) {
    const response = await fetch(`/api/review/${reviewToken}${path}`, {
        credentials: 'same-origin',
        ...options,
        headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        const error = new Error(typeof data.detail === 'string' ? data.detail : 'Something went wrong. Reload the page and try again.');
        error.status = response.status;
        throw error;
    }
    return data;
}

function showReviewState(state) {
    document.getElementById('review-loading').hidden = true;
    document.getElementById('review-error').hidden = state !== 'error';
    document.getElementById('review-join').hidden = state !== 'join';
    document.getElementById('review-loading-page').hidden = state === 'review';
    document.getElementById('review-main').hidden = state !== 'review';
}

function showReviewError(message) {
    document.getElementById('review-error-message').textContent = message;
    showReviewState('error');
}

function showJoinForm(session) {
    document.getElementById('review-join-title').textContent = `Review ${session.title}`;
    document.getElementById('review-password-field').hidden = !session.needs_password;
    document.getElementById('review-password').required = session.needs_password;
    showReviewState('join');
    document.getElementById('review-name').focus();
}

function showReview(session) {
    document.title = `${session.cut.title} - Review - FilmColab`;
    document.getElementById('review-title').textContent = session.cut.title;
    document.getElementById('review-who').textContent = `Reviewing as ${session.reviewer.name}`;
    showReviewState('review');
    startReviewPlayer(session);
}

let reviewPlayer = null;
let reviewNotes = null;

// Notes as a guest: through the review link, with the review cookie
const guestNotesApi = {
    list: () => reviewRequest('/notes'),
    create: (body) => reviewRequest('/notes', { method: 'POST', body: JSON.stringify(body) }),
    remove: (id) => fetch(`/api/review/${reviewToken}/notes/${id}`, { method: 'DELETE', credentials: 'same-origin' })
        .then((response) => {
            if (!response.ok) throw new Error("You can only delete your own notes.");
        }),
    reply: (id, content) => reviewRequest(`/notes/${id}/replies`, { method: 'POST', body: JSON.stringify({ content }) }),
};
let reviewWatch = null;

function startReviewPlayer(session) {
    reviewPlayer?.destroy();
    reviewNotes?.destroy();
    reviewPlayer = createReviewPlayer(document.getElementById('review-player'), session.cut);
    reviewNotes = createVideoNotes(document.getElementById('review-notes'), reviewPlayer, guestNotesApi);
    reviewNotes.load().catch((error) => showFlashMessage(`Couldn't load the notes. ${error.message}`, 'danger'));
    reviewWatch?.close();
    reviewWatch = watchNotes(notesSocketUrl(`/ws/review/${reviewToken}/notes`), () => reviewNotes.load().catch(() => {}));
    return reviewPlayer;
}

function showSession(session) {
    if (session.reviewer && session.cut) showReview(session);
    else showJoinForm(session);
}

async function submitJoin(event) {
    event.preventDefault();
    const form = event.target;
    const messages = {
        name: 'Enter your name.',
        email: 'Enter your email address.',
        password: 'Enter the passcode.',
    };
    if (!checkRequiredFields(form, messages)) return;
    const body = {
        name: form.elements.name.value.trim(),
        email: form.elements.email.value.trim(),
        password: form.elements.password.value || null,
    };
    try {
        showSession(await reviewRequest('/join', { method: 'POST', body: JSON.stringify(body) }));
    } catch (error) {
        if (error.status === 403) setFieldError(form.elements.password, error.message);
        else if (error.status === 422) setFieldError(form.elements.email, 'Enter an email address like name@example.com.');
        else if (error.status === 404 || error.status === 410) showReviewError(error.message);
        else showFlashMessage(error.message, 'danger');
    }
}

async function initReviewPage() {
    reviewToken = document.body.dataset.reviewToken;
    document.getElementById('review-join-form').addEventListener('submit', submitJoin);
    try {
        showSession(await reviewRequest(''));
    } catch (error) {
        showReviewError(error.message);
    }
}

if (typeof document !== 'undefined' && document.body && document.body.dataset.reviewToken) {
    document.addEventListener('DOMContentLoaded', initReviewPage);
}
