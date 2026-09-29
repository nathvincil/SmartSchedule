(() => {
  const q = new URLSearchParams(location.search);
  const code = q.get('code');
  const error = q.get('error_description') || q.get('error');
  const status = document.querySelector('#status');
  const codeBox = document.querySelector('#code');
  if (code || error) {
    codeBox.textContent = 'Redirecting…';
    const forward = new URL('https://smartschedule-api-896231089376.us-central1.run.app/api/tiktok/oauth/callback');
    for (const [key, value] of q.entries()) forward.searchParams.set(key, value);
    window.location.replace(forward.toString());
  } else {
    status.textContent = 'No authorization response was returned. Start again from the creator page.';
    codeBox.textContent = '—';
  }
})();
