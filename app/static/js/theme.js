// Theme: Light, Dark or System (follow the device). base.html loads this file
// in <head>, before the stylesheets paint, so a dark page never flashes light.
// The choice is kept in localStorage and on the profile (users.theme), so it
// follows you to another browser.

const THEME_KEY = 'filmcolab.theme';
const THEME_CHOICES = ['light', 'dark', 'system'];

// The saved choice, or null when none was made (or storage is blocked)
function savedThemeChoice() {
    try {
        const choice = localStorage.getItem(THEME_KEY);
        return THEME_CHOICES.includes(choice) ? choice : null;
    } catch {
        return null;
    }
}

function systemTheme() {
    const dark = typeof window.matchMedia === 'function'
        && window.matchMedia('(prefers-color-scheme: dark)').matches;
    return dark ? 'dark' : 'light';
}

// The theme a choice paints: 'light' or 'dark'
function resolveTheme(choice) {
    return choice === 'light' || choice === 'dark' ? choice : systemTheme();
}

// data-theme drives the tokens; data-bs-theme does the same for Bootstrap's own parts
function applyTheme(choice) {
    const theme = resolveTheme(choice);
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.dataset.bsTheme = theme;
    return theme;
}

// Tick the current choice in the account menu
function markThemeChoice(choice) {
    document.querySelectorAll('[data-theme-choice]').forEach(item => {
        item.setAttribute('aria-checked', String(item.dataset.themeChoice === choice));
    });
}

function storeThemeChoice(choice) {
    try {
        localStorage.setItem(THEME_KEY, choice);
    } catch {
        // Storage blocked: the choice lasts for this page
    }
}

// Saved on the profile too; a failure here leaves the local choice in place
async function saveThemeToProfile(choice) {
    if (typeof isAuthenticated !== 'function' || !isAuthenticated()) return;
    try {
        await apiRequest('/api/auth/me', { method: 'PUT', body: JSON.stringify({ theme: choice }) });
    } catch {
        // Offline or signed out: localStorage still holds it
    }
}

function chooseTheme(choice) {
    if (!THEME_CHOICES.includes(choice)) return;
    storeThemeChoice(choice);
    applyTheme(choice);
    markThemeChoice(choice);
    return saveThemeToProfile(choice);
}

// A browser with no choice yet takes the one saved on the profile
async function adoptProfileTheme() {
    if (savedThemeChoice()) return;
    if (typeof isAuthenticated !== 'function' || !isAuthenticated()) return;
    try {
        const user = await apiRequest('/api/auth/me');
        if (!THEME_CHOICES.includes(user?.theme) || savedThemeChoice()) return;
        storeThemeChoice(user.theme);
        applyTheme(user.theme);
        markThemeChoice(user.theme);
    } catch {
        // Stays on System
    }
}

function initThemePicker() {
    markThemeChoice(savedThemeChoice() || 'system');
    document.querySelectorAll('[data-theme-choice]').forEach(item => {
        item.addEventListener('click', () => chooseTheme(item.dataset.themeChoice));
    });
    // On System, follow the device when it changes
    if (typeof window.matchMedia === 'function') {
        const media = window.matchMedia('(prefers-color-scheme: dark)');
        media.addEventListener?.('change', () => {
            if ((savedThemeChoice() || 'system') === 'system') applyTheme('system');
        });
    }
    return adoptProfileTheme();
}

// Before first paint
applyTheme(savedThemeChoice() || 'system');
document.addEventListener('DOMContentLoaded', initThemePicker);
