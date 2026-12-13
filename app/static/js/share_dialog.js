// The Share dialog on the storyboard page (partials/share_modal.html).
// The owner invites people by username or email, changes their role, removes
// them and manages pending invitation links; everyone else sees who has access
// and can leave. Uses apiRequest and escapeHtml from the page.

const shareState = { storyboard: null, people: [], invites: [] };

const ROLE_OPTIONS = [['editor', 'Editor'], ['viewer', 'Viewer']];

function shareEl(id) {
    return document.getElementById(id);
}

function isShareOwner() {
    return shareState.storyboard?.role === 'owner';
}

function setShareError(message) {
    shareEl('share-error').textContent = message || '';
}

function setShareNotice(html) {
    const notice = shareEl('share-notice');
    notice.innerHTML = html || '';
    notice.classList.toggle('d-none', !html);
}

async function openShareDialog(storyboard) {
    shareState.storyboard = storyboard;
    shareEl('shareModalLabel').textContent = `Share "${storyboard.title}"`;
    shareEl('share-invite-form').classList.toggle('d-none', !isShareOwner());
    shareEl('share-invite-form').onsubmit = submitShareInvite;
    shareEl('share-people').onchange = handleSharePeopleChange;
    shareEl('share-people').onclick = handleSharePeopleClick;
    shareEl('share-invites').onclick = handleShareInvitesClick;
    shareEl('share-leave-btn').onclick = leaveSharedProject;
    setShareError('');
    setShareNotice('');
    bootstrap.Modal.getOrCreateInstance(shareEl('shareModal')).show();
    await refreshShareDialog();
}

async function refreshShareDialog() {
    try {
        shareState.people = await apiRequest(`/api/storyboards/${shareState.storyboard.id}/collaborators`);
        shareState.invites = isShareOwner()
            ? await apiRequest(`/api/storyboards/${shareState.storyboard.id}/invitations`)
            : [];
        // The page shows a Comments tab once the project is shared (issue 374)
        shareState.storyboard.shared = shareState.people.length > 1 || shareState.invites.length > 0;
        if (typeof updateSheetTabs === 'function') updateSheetTabs();
    } catch (error) {
        setShareError(error.message);
    }
    renderSharePeople();
    renderShareInvites();
}

function personLabel(person) {
    const name = person.full_name ? `${escapeHtml(person.full_name)} <span class="text-muted">@${escapeHtml(person.username)}</span>`
        : escapeHtml(person.username);
    const me = person.username === getCurrentUser()?.username ? ' <span class="badge text-bg-light">you</span>' : '';
    return `<span class="text-truncate">${name}${me}</span>`;
}

function roleControl(person) {
    if (person.role === 'owner' || !isShareOwner()) {
        return `<span class="badge text-bg-${person.role === 'owner' ? 'primary' : 'secondary'} text-capitalize">${escapeHtml(person.role)}</span>`;
    }
    const options = ROLE_OPTIONS.map(([value, label]) =>
        `<option value="${value}"${value === person.role ? ' selected' : ''}>${label}</option>`).join('');
    return `<select class="form-select form-select-sm w-auto" data-user-id="${person.user_id}" aria-label="Role for ${escapeHtml(person.username)}">${options}</select>
        <button type="button" class="btn btn-outline-danger" data-remove="${person.user_id}" title="Remove ${escapeHtml(person.username)}" aria-label="Remove ${escapeHtml(person.username)}"><i class="bi bi-x-lg"></i></button>`;
}

function renderSharePeople() {
    shareEl('share-people').innerHTML = shareState.people.map(person => `
        <li class="list-group-item d-flex align-items-center justify-content-between gap-2" data-person="${person.user_id}">
            ${personLabel(person)}
            <span class="d-flex align-items-center gap-1 flex-shrink-0">${roleControl(person)}</span>
        </li>`).join('');
    const me = myShareEntry();
    shareEl('share-leave-btn').classList.toggle('d-none', !me || me.role === 'owner');
}

function myShareEntry() {
    const username = getCurrentUser()?.username;
    return shareState.people.find(person => person.username === username);
}

function formatInviteExpiry(invite) {
    if (invite.expired) return '<span class="text-danger">expired</span>';
    return `expires ${new Date(invite.expires_at).toLocaleDateString()}`;
}

function renderShareInvites() {
    const invites = shareState.invites || [];
    shareEl('share-invites-section').classList.toggle('d-none', !invites.length);
    shareEl('share-invites').innerHTML = invites.map(invite => `
        <li class="list-group-item d-flex align-items-center justify-content-between gap-2" data-invite="${invite.id}">
            <span class="text-truncate">${escapeHtml(invite.email)}
                <span class="small text-muted d-block"><span class="text-capitalize">${escapeHtml(invite.role)}</span> · ${formatInviteExpiry(invite)}</span>
            </span>
            <span class="d-flex gap-1 flex-shrink-0">
                <button type="button" class="btn btn-light" data-copy="${escapeHtml(invite.invite_url)}" title="Copy invite link"><i class="bi bi-link-45deg"></i> Copy link</button>
                <button type="button" class="btn btn-outline-danger" data-revoke="${invite.id}" title="Revoke invitation" aria-label="Revoke invitation for ${escapeHtml(invite.email)}"><i class="bi bi-x-lg"></i></button>
            </span>
        </li>`).join('');
}

// Who to add: an email address (an @ after the first character) or a
// username, which may be written as @name
function inviteTarget(who) {
    const value = who.trim();
    return value.indexOf('@') > 0 ? { email: value } : { username: value.replace(/^@/, '') };
}

async function submitShareInvite(event) {
    event.preventDefault();
    const form = shareEl('share-invite-form');
    const who = form.elements.who.value;
    const role = form.elements.role.value;
    if (!who.trim()) return;
    setShareError('');
    setShareNotice('');
    const target = inviteTarget(who);
    const base = `/api/storyboards/${shareState.storyboard.id}`;
    try {
        try {
            await apiRequest(`${base}/collaborators`, { method: 'POST', body: JSON.stringify({ ...target, role }) });
        } catch (error) {
            // An email with no account yet gets an invitation link instead
            if (!(target.email && error.message === 'User not found')) throw error;
            const invite = await apiRequest(`${base}/invitations`, {
                method: 'POST', body: JSON.stringify({ email: target.email, role })
            });
            setShareNotice(invite.email_sent
                ? `Invitation emailed to ${escapeHtml(invite.email)}. They'll join once they create an account.`
                : `${escapeHtml(invite.email)} doesn't have an account yet, and email isn't set up here, so copy their invite link below and send it to them.`);
        }
        form.elements.who.value = '';
        await refreshShareDialog();
    } catch (error) {
        setShareError(error.message);
    }
}

async function handleSharePeopleChange(event) {
    const select = event.target.closest('select[data-user-id]');
    if (!select) return;
    setShareError('');
    try {
        await apiRequest(`/api/storyboards/${shareState.storyboard.id}/collaborators/${select.dataset.userId}`, {
            method: 'PATCH', body: JSON.stringify({ role: select.value })
        });
    } catch (error) {
        setShareError(error.message);
    }
    await refreshShareDialog();
}

// Ask in the app's dialog, with the Share dialog put away while it shows
// (one Bootstrap modal at a time); it comes back unless `keepHidden` says so.
async function askOverShareDialog(options, keepHidden = () => false) {
    const share = bootstrap.Modal.getOrCreateInstance(shareEl('shareModal'));
    share.hide();
    const ok = await askConfirm(options);
    if (!keepHidden(ok)) share.show();
    return ok;
}

async function handleSharePeopleClick(event) {
    const button = event.target.closest('[data-remove]');
    if (!button) return;
    const person = shareState.people.find(p => String(p.user_id) === button.dataset.remove);
    if (!person) return;
    const ok = await askOverShareDialog({
        title: `Remove ${person.username} from this project?`,
        body: 'They lose access at once. You can add them again later.',
        confirmLabel: 'Remove',
    });
    if (!ok) return;
    setShareError('');
    try {
        await apiRequest(`/api/storyboards/${shareState.storyboard.id}/collaborators/${person.user_id}`, { method: 'DELETE' });
    } catch (error) {
        setShareError(error.message);
    }
    await refreshShareDialog();
}

async function handleShareInvitesClick(event) {
    const copy = event.target.closest('[data-copy]');
    if (copy) {
        await copyInviteLink(copy.dataset.copy);
        return;
    }
    const revoke = event.target.closest('[data-revoke]');
    if (!revoke) return;
    setShareError('');
    try {
        await apiRequest(`/api/storyboards/${shareState.storyboard.id}/invitations/${revoke.dataset.revoke}`, { method: 'DELETE' });
    } catch (error) {
        setShareError(error.message);
    }
    await refreshShareDialog();
}

async function copyInviteLink(url) {
    try {
        await navigator.clipboard.writeText(url);
        setShareNotice('Invite link copied.');
    } catch (error) {
        // No clipboard access (e.g. plain http): show the link to copy by hand
        setShareNotice(`Copy this link: <code class="user-select-all">${escapeHtml(url)}</code>`);
    }
}

async function leaveSharedProject() {
    const me = myShareEntry();
    if (!me) return;
    const ok = await askOverShareDialog({
        title: `Leave "${shareState.storyboard.title}"?`,
        body: "You'll need a new invitation to get back in.",
        confirmLabel: 'Leave',
    }, confirmed => confirmed);
    if (!ok) return;
    try {
        await apiRequest(`/api/storyboards/${shareState.storyboard.id}/collaborators/${me.user_id}`, { method: 'DELETE' });
        window.location.href = '/storyboards';
    } catch (error) {
        bootstrap.Modal.getOrCreateInstance(shareEl('shareModal')).show();
        setShareError(error.message);
    }
}
