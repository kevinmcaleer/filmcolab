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
            showFlashMessage(result.detail || "Couldn't log you in. Check your username and password.", 'danger');
            return;
        }
        
        // Store token and user info
        setAuthToken(result.access_token);
        setCurrentUser({ username: data.username });
        
        
        // Redirect to storyboards
        setTimeout(() => {
            window.location.href = '/storyboards';
        }, 500);
        
    } catch (error) {
        console.error('Login error:', error);
        showFlashMessage("Couldn't log you in. Check your connection and try again.", 'danger');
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
        showFlashMessage("The two passwords don't match. Type them again.", 'danger');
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
            showFlashMessage(result.detail || "Couldn't create the account. Check the form and try again.", 'danger');
            return;
        }
        
        showFlashMessage('Account created. Log in to start.', 'success');
        
        // Redirect to login
        setTimeout(() => {
            window.location.href = '/login';
        }, 1500);
        
    } catch (error) {
        console.error('Registration error:', error);
        showFlashMessage("Couldn't create the account. Check your connection and try again.", 'danger');
    }
});

// Redirect if already authenticated (for login/register pages)
if (window.location.pathname === '/login' || window.location.pathname === '/register') {
    redirectIfAuthenticated();
}
