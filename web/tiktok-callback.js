(() => {
  const q = new URLSearchParams(location.search);
  const code = q.get('code');
  const error = q.get('error_description') || q.get('error');
  const status = document.querySelector('#status');
  const codeBox = document.querySelector('#code');
  if (code || error) {
    codeBox.textContent = 'Redirecting…';
    // Fixed destinations only: untrusted OAuth parameters cannot supply a host.
    // Each API verifies its own one-time state in an isolated collection.
    const sandbox = /^sb_[a-f0-9]{64}$/.test(q.get('state') || '');
    const forward = new URL(sandbox
      ? 'https://fasti-tiktok-sandbox-896231089376.us-central1.run.app/api/tiktok/oauth/callback'
      : 'https://smartschedule-api-896231089376.us-central1.run.app/api/tiktok/oauth/callback');
    for (const [key, value] of q.entries()) forward.searchParams.set(key, value);
    window.location.replace(forward.toString());
  } else {
    status.textContent = 'No authorization response was returned. Start again from the creator page.';
    codeBox.textContent = '—';
  }
})();
