// Profile and Billing pages. Status is said in words, not coloured badges.

const PLANS = ['free', 'premium', 'pro'];
const PLAN_NAMES = { free: 'Free', premium: 'Premium', pro: 'Pro' };
const PLAN_PROJECTS = { free: '1 project', premium: '10 projects', pro: 'Unlimited projects' };
const SUBSCRIPTION_WORDS = {
    past_due: 'A payment is overdue.',
    canceled: 'Your subscription is cancelled.'
};

function planOf(user) {
    const plan = user.account?.account_type;
    return PLANS.includes(plan) ? plan : 'free';
}

// --- Profile ---

async function loadProfile() {
    try {
        const user = await apiRequest('/api/auth/me');
        const plan = planOf(user);

        document.getElementById('profile-loading').hidden = true;
        document.getElementById('profile-content').hidden = false;

        document.getElementById('profile-username').textContent = user.username;
        document.getElementById('profile-email').textContent = user.email;
        document.getElementById('profile-verified').textContent = user.is_verified ? '(verified)' : '(not verified)';
        document.getElementById('profile-created').textContent = formatDate(user.created_at);
        document.getElementById('profile-status').textContent = user.is_active ? 'Active' : 'Turned off';
        document.getElementById('profile-plan').textContent = PLAN_NAMES[plan];
        document.getElementById('profile-storyboard-limit').textContent = PLAN_PROJECTS[plan];
        document.getElementById('edit-fullname').value = user.full_name || '';
        document.getElementById('edit-wpm').value = user.words_per_minute || '';
        const styleField = document.getElementById('edit-writing-style');
        if (styleField) styleField.value = user.writing_style || 'auto';

        setCurrentUser(user);
    } catch (error) {
        console.error('Failed to load profile:', error);
        showFlashMessage("Couldn't load your profile. Check your connection and try again.", 'danger');
    }
}

async function updateProfile(event) {
    event.preventDefault();
    const fullName = document.getElementById('edit-fullname').value.trim();
    const speedField = document.getElementById('edit-wpm');
    const speed = speedField ? Number(speedField.value) : 0;
    if (speedField && speedField.value && !(speed >= 60 && speed <= 300)) {
        setFieldError(speedField, 'Enter a reading speed from 60 to 300 words a minute.');
        return;
    }
    if (speedField) setFieldError(speedField, '');
    const changes = { full_name: fullName || null };
    if (speed) changes.words_per_minute = Math.round(speed);
    const styleField = document.getElementById('edit-writing-style');
    if (styleField) changes.writing_style = styleField.value;

    try {
        const updated = await apiRequest('/api/auth/me', {
            method: 'PUT',
            body: JSON.stringify(changes)
        });
        showFlashMessage('Profile saved.', 'success');
        setCurrentUser(updated);
    } catch (error) {
        console.error('Failed to update profile:', error);
        showFlashMessage("Couldn't save your profile. Check your connection and try again.", 'danger');
    }
}

// --- Billing ---

// One sentence on the plan and, for a paid plan, the state of the subscription
function planSummaryText(plan, account) {
    const parts = [`You're on the ${PLAN_NAMES[plan]} plan.`];
    const status = account?.subscription_status;
    if (SUBSCRIPTION_WORDS[status]) {
        parts.push(SUBSCRIPTION_WORDS[status]);
    } else if (plan !== 'free' && account?.subscription_end_date) {
        parts.push(`It renews on ${formatDate(account.subscription_end_date)}.`);
    }
    return parts.join(' ');
}

// The current plan is outlined and says "Your plan" in place of a button.
// The next plan up is the page's one primary button.
function updatePlanCards(currentPlan) {
    const current = PLANS.indexOf(currentPlan);
    PLANS.forEach((plan, index) => {
        const button = document.getElementById(`btn-${plan}`);
        const isCurrent = index === current;
        document.getElementById(`plan-${plan}`).classList.toggle('is-current', isCurrent);
        document.getElementById(`current-${plan}`).hidden = !isCurrent;
        button.hidden = isCurrent;
        button.textContent = `${index > current ? 'Upgrade' : 'Switch'} to ${PLAN_NAMES[plan]}`;
        button.className = `btn ${index === current + 1 ? 'btn-primary' : 'btn-light'}`;
    });
}

function showPayments(payments) {
    document.getElementById('payment-history-empty').hidden = payments.length > 0;
    document.getElementById('payment-history-table').hidden = payments.length === 0;
    const body = document.getElementById('payment-history-body');
    body.replaceChildren(...payments.map((payment) => {
        const row = document.createElement('tr');
        for (const text of [formatDate(payment.date), payment.description, payment.amount,
            payment.status === 'paid' ? 'Paid' : 'Not paid']) {
            row.insertCell().textContent = text;
        }
        return row;
    }));
}

async function loadBilling() {
    try {
        const user = await apiRequest('/api/auth/me');
        const plan = planOf(user);

        document.getElementById('billing-loading').hidden = true;
        document.getElementById('billing-content').hidden = false;
        document.getElementById('current-plan-summary').textContent = planSummaryText(plan, user.account);
        updatePlanCards(plan);
        // Payments will come from Stripe; there are none to list yet
        showPayments([]);
    } catch (error) {
        console.error('Failed to load billing:', error);
        showFlashMessage("Couldn't load your billing details. Check your connection and try again.", 'danger');
    }
}

// End every session on every device, this one too (#94)
async function logoutEverywhere() {
    const confirmed = await askConfirm({
        title: 'Log out everywhere?',
        body: 'Every device that is logged in to your account, this one included, will need to log in again.',
        confirmLabel: 'Log out everywhere',
    });
    if (!confirmed) return;
    try {
        await apiRequest('/api/auth/logout-everywhere', { method: 'POST' });
    } catch (error) {
        showFlashMessage("Couldn't log out everywhere. Check your connection and try again.", 'danger');
        return;
    }
    removeAuthToken();
    window.location.href = '/login';
}

function changePlan() {
    // Checkout is not connected yet
    showFlashMessage("Changing plan isn't available yet.", 'info');
}

document.addEventListener('DOMContentLoaded', () => {
    if (!requireAuth()) return;
    if (document.getElementById('profile-content')) {
        document.getElementById('profile-form').addEventListener('submit', updateProfile);
        document.getElementById('logout-everywhere')?.addEventListener('click', logoutEverywhere);
        loadProfile();
        initApiTokens();
        if (typeof initAiSettings === 'function') initAiSettings();
    }
    if (document.getElementById('billing-content')) {
        for (const button of document.querySelectorAll('.plan-card [data-plan]')) {
            button.addEventListener('click', changePlan);
        }
        loadBilling();
    }
});
