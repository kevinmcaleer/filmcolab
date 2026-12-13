// The offline page: "Try again" reloads, and coming back online does it for you
document.getElementById('offline-retry')?.addEventListener('click', () => window.location.reload());
window.addEventListener('online', () => window.location.reload());
