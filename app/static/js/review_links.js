// Share a cut with a client: make, copy, email and turn off review links (issue #237).

let reviewLinksCut = null;
let reviewLinksEmailEnabled = false;

function formatShortDate(value) {
    return new Date(value).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

// "Works until 9 Jan 2027 · Passcode · Opened by Sam, Alex"
function reviewLinkFacts(link, now = new Date()) {
    const facts = [];
    if (link.revoked_at) facts.push('Turned off');
    else if (link.expires_at && new Date(link.expires_at) <= now) facts.push(`Expired ${formatShortDate(link.expires_at)}`);
    else facts.push(link.expires_at ? `Works until ${formatShortDate(link.expires_at)}` : 'No expiry');
    if (link.has_password) facts.push('Passcode');
    facts.push(link.reviewers.length
        ? `Opened by ${link.reviewers.map((r) => r.name).join(', ')}`
        : 'Not opened yet');
    return facts.join(' · ');
}

function reviewLinkRow(link, index, total) {
    const item = document.createElement('li');
    item.className = 'review-link';
    item.dataset.linkId = link.id;
    const active = !link.revoked_at;

    const title = document.createElement('div');
    title.className = 'review-link-title';
    title.textContent = link.label || `Link ${total - index}`;

    const url = document.createElement('input');
    url.className = 'form-control review-link-url';
    url.readOnly = true;
    url.value = link.url;
    url.setAttribute('aria-label', 'Review link');
    url.disabled = !active;

    const facts = document.createElement('div');
    facts.className = 'review-link-facts';
    facts.textContent = reviewLinkFacts(link);

    const actions = document.createElement('div');
    actions.className = 'review-link-actions';
    if (active) {
        actions.append(
            linkButton('Copy', 'btn-light', () => copyReviewLink(link)),
            ...(reviewLinksEmailEnabled ? [linkButton('Email', 'btn-light', () => emailReviewLink(link))] : []),
            linkButton('Turn off', 'btn-outline-danger', () => revokeReviewLink(link)),
        );
    }
    item.append(title, url, facts, actions);
    return item;
}

function linkButton(label, kind, onClick) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `btn ${kind}`;
    button.textContent = label;
    button.addEventListener('click', onClick);
    return button;
}

async function loadReviewLinks() {
    const data = await apiRequest(`/api/cuts/${reviewLinksCut.id}/review-links`);
    reviewLinksEmailEnabled = data.email_enabled;
    const list = document.getElementById('review-link-list');
    list.replaceChildren(...data.links.map((link, index) => reviewLinkRow(link, index, data.links.length)));
    return data;
}

async function openReviewLinks(cut) {
    reviewLinksCut = cut;
    document.getElementById('review-links-cut').textContent = cut.title;
    document.getElementById('review-link-form').reset();
    await loadReviewLinks();
    bootstrap.Modal.getOrCreateInstance(document.getElementById('reviewLinksModal')).show();
}

// A six-digit passcode, easy to read out or text to a client
function makePasscode() {
    const numbers = new Uint32Array(1);
    crypto.getRandomValues(numbers);
    return String(numbers[0] % 1000000).padStart(6, '0');
}

async function createReviewLink(event) {
    event.preventDefault();
    const form = event.target;
    const days = form.elements.expires_in_days.value;
    const body = {
        label: form.elements.label.value.trim(),
        expires_in_days: days ? Number(days) : null,
        password: form.elements.password.value.trim() || null,
    };
    try {
        const link = await apiRequest(`/api/cuts/${reviewLinksCut.id}/review-links`, { method: 'POST', body: JSON.stringify(body) });
        form.reset();
        await loadReviewLinks();
        await copyReviewLink(link, body.password);
    } catch (error) {
        showFlashMessage(`Couldn't make the link. ${error.message}`, 'danger');
    }
}

async function copyReviewLink(link, passcode = null) {
    try {
        await navigator.clipboard.writeText(link.url);
        showFlashMessage(passcode ? `Link copied. Send the passcode ${passcode} separately.` : 'Link copied.', 'success');
    } catch {
        document.querySelector(`.review-link[data-link-id="${link.id}"] .review-link-url`)?.select();
        if (passcode) showFlashMessage(`Send the passcode ${passcode} separately from the link.`, 'info');
    }
}

async function emailReviewLink(link) {
    const email = await askText({ title: 'Email the link', label: 'Client\'s email', confirmLabel: 'Send' });
    if (!email) return;
    try {
        await apiRequest(`/api/review-links/${link.id}/email`, { method: 'POST', body: JSON.stringify({ email: email.trim() }) });
        showFlashMessage(`Link sent to ${email.trim()}.`, 'success');
    } catch (error) {
        showFlashMessage(error.message, 'danger');
    }
}

async function revokeReviewLink(link) {
    const confirmed = await askConfirm({
        title: 'Turn off this link?',
        body: 'Anyone who opens it will be told it was turned off. Their notes stay.',
        confirmLabel: 'Turn off',
    });
    if (!confirmed) return;
    try {
        await apiRequest(`/api/review-links/${link.id}/revoke`, { method: 'POST' });
        await loadReviewLinks();
    } catch (error) {
        showFlashMessage(`Couldn't turn off the link. ${error.message}`, 'danger');
    }
}

if (typeof document !== 'undefined') {
    document.getElementById('review-link-form')?.addEventListener('submit', createReviewLink);
    document.getElementById('review-link-passcode-generate')?.addEventListener('click', () => {
        document.getElementById('review-link-password').value = makePasscode();
    });
}
