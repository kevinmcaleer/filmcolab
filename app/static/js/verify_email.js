// The page an emailed verification link opens. One of four states shows:
// loading, success, error, or no-token when the link has no code.
const VERIFY_STATES = ['loading', 'success', 'error', 'no-token'];

function showVerifyState(state) {
    for (const name of VERIFY_STATES) {
        document.getElementById(`${name}-state`).hidden = name !== state;
    }
}

async function verifyEmail(token) {
    try {
        const response = await fetch('/api/auth/verify-email?token=' + encodeURIComponent(token));
        showVerifyState(response.ok ? 'success' : 'error');
    } catch (error) {
        console.error('Verification error:', error);
        document.getElementById('error-message').textContent =
            "Couldn't reach FilmColab. Check your connection and open the link again.";
        showVerifyState('error');
    }
}

async function requestNewVerification() {
    const authToken = getAuthToken();
    if (!authToken) {
        window.location.href = '/login';
        return;
    }
    try {
        const response = await fetch('/api/auth/resend-verification', {
            method: 'POST',
            headers: { 'Authorization': 'Bearer ' + authToken }
        });
        if (response.ok) {
            showFlashMessage('Verification email sent. Check your inbox.', 'success');
        } else {
            showFlashMessage("Couldn't send the verification email. Try again in a minute.", 'danger');
        }
    } catch (error) {
        console.error('Error:', error);
        showFlashMessage("Couldn't send the verification email. Check your connection and try again.", 'danger');
    }
}

function initVerifyEmail() {
    const token = document.getElementById('verify-email').dataset.token;
    document.getElementById('resend-verification').addEventListener('click', requestNewVerification);
    if (!token || token === 'None') {
        showVerifyState('no-token');
        return;
    }
    verifyEmail(token);
}

document.addEventListener('DOMContentLoaded', initVerifyEmail);
