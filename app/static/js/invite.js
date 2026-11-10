// The invitation page (/invite/{token}): shows what the invitation is for and
// lets a logged-in user accept it. Logged-out visitors go to register or log
// in with ?next= pointing back here.

const ROLE_DESCRIPTIONS = {
    editor: 'You can edit the script and storyboard.',
    viewer: 'You can read, comment, export and use the teleprompter.',
};

const UNAVAILABLE_MESSAGES = {
    accepted: 'This invitation has already been used. If it was yours, the storyboard is in your list.',
    expired: 'This invitation has expired. Ask whoever invited you to send a new one.',
    missing: 'This invitation link is not valid. It may have been revoked or replaced by a newer one.',
};

function inviteEl(id) {
    return document.getElementById(id);
}

function inviteToken() {
    return inviteEl('invite-card').dataset.token;
}

function showInviteState(state) {
    ['invite-loading', 'invite-pending', 'invite-unavailable'].forEach(id =>
        inviteEl(id).classList.toggle('d-none', id !== `invite-${state}`));
}

function showInviteUnavailable(reason) {
    inviteEl('invite-unavailable-message').textContent = UNAVAILABLE_MESSAGES[reason] || UNAVAILABLE_MESSAGES.missing;
    showInviteState('unavailable');
}

function showPendingInvite(invite) {
    const inviter = invite.invited_by_username || 'Someone';
    inviteEl('invite-heading').textContent = `${inviter} invited you to "${invite.storyboard_title}"`;
    inviteEl('invite-role').textContent = `as ${invite.role === 'editor' ? 'an editor' : 'a viewer'}. ${ROLE_DESCRIPTIONS[invite.role] || ''}`;

    const loggedIn = isAuthenticated();
    inviteEl('invite-logged-in').classList.toggle('d-none', !loggedIn);
    inviteEl('invite-logged-out').classList.toggle('d-none', loggedIn);
    const next = encodeURIComponent(window.location.pathname);
    inviteEl('invite-register-link').href = `/register?next=${next}`;
    inviteEl('invite-login-link').href = `/login?next=${next}`;
    inviteEl('invite-accept-btn').onclick = acceptInvite;
    showInviteState('pending');
}

async function loadInvite() {
    try {
        const response = await fetch(`/api/invitations/${encodeURIComponent(inviteToken())}`);
        if (!response.ok) {
            showInviteUnavailable('missing');
            return;
        }
        const invite = await response.json();
        if (invite.status === 'pending') showPendingInvite(invite);
        else showInviteUnavailable(invite.status);
    } catch (error) {
        showInviteUnavailable('missing');
    }
}

async function acceptInvite() {
    inviteEl('invite-error').textContent = '';
    try {
        const result = await apiRequest(`/api/invitations/${encodeURIComponent(inviteToken())}/accept`, { method: 'POST' });
        if (result) openInvitedStoryboard(result.storyboard_id);
    } catch (error) {
        inviteEl('invite-error').textContent = error.message;
    }
}

function openInvitedStoryboard(storyboardId) {
    window.location.href = `/storyboards/${storyboardId}`;
}

loadInvite();
