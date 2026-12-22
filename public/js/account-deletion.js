const form = document.getElementById('web-delete-form');
const statusEl = document.getElementById('del-status');
const btn = document.getElementById('del-submit-btn');

form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = document.getElementById('del-username').value.trim();
    const pin = document.getElementById('del-pin').value.trim();
    statusEl.textContent = '';
    btn.disabled = true;

    try {
        const loginRes = await fetch('/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, pin }),
        });
        const loginData = await loginRes.json();
        if (!loginRes.ok) {
            statusEl.textContent = loginData.message || 'Invalid username or PIN.';
            statusEl.className = 'doc-status error-msg';
            return;
        }

        const delRes = await fetch('/api/auth/account', {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${loginData.token}` },
        });
        const delData = await delRes.json();
        if (!delRes.ok) {
            statusEl.textContent = delData.message || 'Could not delete account.';
            statusEl.className = 'doc-status error-msg';
            return;
        }

        localStorage.removeItem('bao_token');
        form.reset();
        statusEl.textContent = 'Your Bao account and credentials have been permanently deleted.';
        statusEl.className = 'doc-status success-msg';
    } catch {
        statusEl.textContent = 'Network error. Please try again.';
        statusEl.className = 'doc-status error-msg';
    } finally {
        btn.disabled = false;
    }
});
