// Authentication handlers

// Login form handler
document.getElementById('login-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    
    const formData = new FormData(e.target);
    const data = {
        username: formData.get('username'),
        password: formData.get('password')
    };
    
    try {
        const response = await fetch('/api/auth/login', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(data)
        });
        
        const result = await response.json();
        
        if (!response.ok) {
            showFlashMessage(result.detail || 'Login failed', 'danger');
            return;
        }
        
        // Store token and user info
        setAuthToken(result.access_token);
        setCurrentUser({ username: data.username });
        
        showFlashMessage('Login successful!', 'success');
        
        // Back to the page that sent them here (e.g. an invitation), or their storyboards
        setTimeout(() => {
            window.location.href = nextPathAfterLogin();
        }, 500);
        
    } catch (error) {
        console.error('Login error:', error);
        showFlashMessage('Login failed. Please try again.', 'danger');
    }
});

// Register form handler
document.getElementById('register-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    
    const formData = new FormData(e.target);
    const password = formData.get('password');
    const confirmPassword = formData.get('confirm_password');
    
    // Validate passwords match
    if (password !== confirmPassword) {
        showFlashMessage('Passwords do not match', 'danger');
        return;
    }
    
    const data = {
        email: formData.get('email'),
        username: formData.get('username'),
        password: password
    };
    
    try {
        const response = await fetch('/api/auth/register', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(data)
        });
        
        const result = await response.json();
        
        if (!response.ok) {
            showFlashMessage(result.detail || 'Registration failed', 'danger');
            return;
        }
        
        showFlashMessage('Registration successful! Please log in.', 'success');
        
        // Redirect to login, keeping where they were headed
        setTimeout(() => {
            window.location.href = withNext('/login');
        }, 1500);
        
    } catch (error) {
        console.error('Registration error:', error);
        showFlashMessage('Registration failed. Please try again.', 'danger');
    }
});

// A login/register URL that carries this page's safe ?next= along
function withNext(path) {
    const next = safeNextPath(new URLSearchParams(window.location.search).get('next'));
    return next ? `${path}?next=${encodeURIComponent(next)}` : path;
}

// Switching between login and register keeps ?next=
function keepNextOnAuthLinks() {
    document.querySelectorAll('a[href="/login"], a[href="/register"]').forEach(link => {
        link.href = withNext(link.getAttribute('href'));
    });
}

// Redirect if already authenticated (for login/register pages)
if (window.location.pathname === '/login' || window.location.pathname === '/register') {
    if (!redirectIfAuthenticated()) keepNextOnAuthLinks();
}
