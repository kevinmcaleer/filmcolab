// Global app utilities and authentication helpers

// API base URL
const API_BASE_URL = '';

// Get auth token from localStorage
function getAuthToken() {
    return localStorage.getItem('auth_token');
}

// Set auth token in localStorage
function setAuthToken(token) {
    localStorage.setItem('auth_token', token);
}

// Remove auth token
function removeAuthToken() {
    localStorage.removeItem('auth_token');
    localStorage.removeItem('current_user');
}

// Check if user is authenticated
function isAuthenticated() {
    return !!getAuthToken();
}

// Get current user from localStorage
function getCurrentUser() {
    const userStr = localStorage.getItem('current_user');
    return userStr ? JSON.parse(userStr) : null;
}

// Set current user in localStorage
function setCurrentUser(user) {
    localStorage.setItem('current_user', JSON.stringify(user));
}

// Logout function
async function logout() {
    removeAuthToken();
    window.location.href = '/login';
}

// Show flash message
function showFlashMessage(message, type = 'info') {
    const container = document.getElementById('flash-messages');
    const alert = document.createElement('div');
    alert.className = `alert alert-${type} alert-dismissible fade show`;
    alert.innerHTML = `
        ${message}
        <button type="button" class="btn-close" data-bs-dismiss="alert"></button>
    `;
    container.appendChild(alert);

    // Keep the stack short: drop the oldest once more than four are showing
    while (container.children.length > 4) {
        container.firstElementChild.remove();
    }

    // Auto-dismiss after 5 seconds
    setTimeout(() => {
        alert.classList.remove('show');
        setTimeout(() => alert.remove(), 150);
    }, 5000);
}

// API request wrapper
async function apiRequest(endpoint, options = {}) {
    const token = getAuthToken();
    const headers = {
        'Content-Type': 'application/json',
        ...(token && { 'Authorization': `Bearer ${token}` }),
        ...options.headers
    };

    try {
        const response = await fetch(API_BASE_URL + endpoint, {
            ...options,
            headers
        });

        if (response.status === 401) {
            // Unauthorized - redirect to login
            removeAuthToken();
            window.location.href = '/login';
            return null;
        }

        // Handle empty responses (e.g., 204 No Content, or DELETE with empty body)
        const contentLength = response.headers.get('content-length');
        const contentType = response.headers.get('content-type');

        let data = null;
        if (response.status !== 204 && contentLength !== '0' && contentType?.includes('application/json')) {
            const text = await response.text();
            if (text) {
                data = JSON.parse(text);
            }
        }

        if (!response.ok) {
            throw new Error(data?.detail || 'Request failed');
        }

        return data;
    } catch (error) {
        console.error('API request failed:', error);
        throw error;
    }
}

// Format date
function formatDate(dateString) {
    const date = new Date(dateString);
    return date.toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric'
    });
}

// Format duration (seconds to "45s" or "1m 5s")
function formatDuration(seconds) {
    if (seconds < 60) {
        return `${seconds}s`;
    }
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}m ${secs}s`;
}

// Close codes the server uses to refuse a WebSocket; reconnecting cannot succeed
const WS_REFUSAL_REASONS = {
    4001: 'Not signed in',
    4003: 'Access denied',
    4004: 'Storyboard not found'
};

// Human-readable reason for a refused WebSocket, or null if reconnecting may help
function wsRefusalReason(closeCode) {
    return WS_REFUSAL_REASONS[closeCode] || null;
}

// Check authentication on protected pages
function requireAuth() {
    if (!isAuthenticated()) {
        window.location.href = '/login';
        return false;
    }
    return true;
}

// A ?next= value that is safe to redirect to: a path on this site only, so a
// crafted link can't send someone elsewhere after they log in
function safeNextPath(value) {
    if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) {
        return null;
    }
    return value;
}

// Where to go after logging in: the page's ?next= if safe, else the project chooser
function nextPathAfterLogin(search = window.location.search) {
    return safeNextPath(new URLSearchParams(search).get('next')) || '/storyboards';
}

// Redirect if already authenticated
function redirectIfAuthenticated() {
    if (isAuthenticated()) {
        window.location.href = nextPathAfterLogin();
        return true;
    }
    return false;
}

// Update navbar based on authentication state
function updateNavbar() {
    const isLoggedIn = isAuthenticated();
    const user = getCurrentUser();

    // Elements
    const navUserMenu = document.getElementById('nav-user-menu');
    const navUsername = document.getElementById('nav-username');
    const navLogin = document.getElementById('nav-login');
    const navRegister = document.getElementById('nav-register');
    const navStoryboards = document.getElementById('nav-storyboards');

    if (isLoggedIn) {
        // Show logged-in menu
        if (navUserMenu) navUserMenu.style.display = 'block';
        if (navUsername && user) navUsername.textContent = user.username;
        if (navStoryboards) navStoryboards.style.display = 'block';

        // Hide guest menu
        if (navLogin) navLogin.style.display = 'none';
        if (navRegister) navRegister.style.display = 'none';
    } else {
        // Hide logged-in menu
        if (navUserMenu) navUserMenu.style.display = 'none';
        if (navStoryboards) navStoryboards.style.display = 'none';

        // Show guest menu
        if (navLogin) navLogin.style.display = 'block';
        if (navRegister) navRegister.style.display = 'block';
    }
}

// Run navbar update on page load
document.addEventListener('DOMContentLoaded', updateNavbar);
