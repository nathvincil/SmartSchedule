let state;
const $ = id => document.getElementById(id);
const titles = { overview: 'A little more momentum.', queue: 'Your next seven days.', library: 'Made for Fasti.', inbox: 'Keep the conversation going.', learning: 'Let the results lead.', setup: 'Bring your accounts together.' };
const pretty = s => String(s).replaceAll('-', ' ').replace(/^./, x => x.toUpperCase());
const el = (tag, text, className) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (className) e.className = className; return e; };
const date = value => new Date(value).toLocaleString('en-CA', { timeZone: state?.config.timezone || 'America/Toronto', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
function showTab(tab) {
  document.querySelectorAll('.page').forEach(e => e.classList.toggle('active', e.id === tab));
  document.querySelectorAll('nav button').forEach(e => e.classList.toggle('active', e.dataset.tab === tab));
  $('page-title').textContent = titles[tab]; location.hash = tab;
}
function notice(message) { $('notice').textContent = message; $('notice').hidden = !message; }
async function api(url, body = {}) {
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Fasti-Token': state.token }, body: JSON.stringify(body) });
  const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Request failed'); return data;
}
async function action(button, work) {
  button.disabled = true;
  try { await work(); await refresh(); } catch (error) { notice(error.message); }
  finally { button.disabled = false; }
}
function button(label, className, callback) { const b = el('button', label, className); b.onclick = () => action(b, callback); return b; }
function empty(target, title, subtitle) { const e = el('div', undefined, 'empty'); e.append(el('strong', title), el('span', subtitle)); target.append(e); }
function renderOverview() {
  const pending = state.posts.filter(p => p.state === 'planned').sort((a,b) => a.scheduled_at.localeCompare(b.scheduled_at));
  const published = state.posts.filter(p => p.state === 'published');
  $('asset-count').textContent = state.assets.filter(a => a.available && state.config.platforms.some(platform => !state.posts.some(p => p.asset_id === a.id && p.platform === platform && p.state !== 'planned'))).length;
  $('reply-rhythm').textContent = state.config.autoReplyFaq ? 'Answer clear FAQs. Bring personal questions into the inbox.' : 'Automatic replies are off. Review comments in the inbox.';
  $('queue-count').textContent = pending.length;
  $('published-count').textContent = published.length;
  const tracked = published.filter(p => p.views !== null);
  $('views-count').textContent = tracked.length ? tracked.reduce((sum,p) => sum+p.views, 0).toLocaleString() : '—';
  $('views-note').textContent = tracked.length ? `Across ${tracked.length} measured posts` : 'Waiting for live performance';
  $('up-next').replaceChildren();
  for (const p of pending.slice(0,3)) {
    const card = el('div', undefined, 'next-item'); const copy = el('div');
    copy.append(el('strong', pretty(p.concept)), el('small', `${pretty(p.platform)} · ${date(p.scheduled_at)}`));
    card.append(el('div', '▻', 'next-icon'), copy); $('up-next').append(card);
  }
  if (!pending.length) empty($('up-next'), 'Time for a fresh video.', 'Add a new hook variant to the creator library and rescan.');
  $('heartbeat').textContent = state.heartbeat ? `Worker checked in ${date(state.heartbeat)}` : 'Worker not started';
  $('events').replaceChildren();
  for (const event of state.events.slice(0,5)) { const row = el('div', undefined, 'event'); row.append(el('span', event.message), el('time', date(event.at))); $('events').append(row); }
}
function renderQueue() {
  const list = $('queue-list'); list.replaceChildren();
  const posts = [...state.posts].filter(p => p.local_day !== 'retired').sort((a,b) => (a.state === 'planned' ? 0 : 1) - (b.state === 'planned' ? 0 : 1) || a.scheduled_at.localeCompare(b.scheduled_at));
  for (const p of posts) {
    const card = el('article', undefined, 'post-card');
    const video = el('video'); video.src = `/api/video/${p.asset_id}`; video.poster = `/api/poster/${p.asset_id}`; video.controls = true; video.preload = 'none';
    const content = el('div', undefined, 'post-content'); const top = el('div', undefined, 'post-top');
    top.append(el('strong', `${pretty(p.platform)} · ${date(p.scheduled_at)}`), el('span', p.state, 'tag'));
    const caption = el('textarea'); caption.value = p.caption; caption.maxLength = 2200; caption.setAttribute('aria-label', `Caption for ${p.variant} on ${p.platform}`); caption.readOnly = p.state !== 'planned';
    content.append(top, caption, el('p', `${pretty(p.variant)} · ${p.reason}`, 'reason'));
    if (p.error) content.append(el('p', p.error, 'error'));
    if (p.state === 'planned') { const actions = el('div', undefined, 'post-actions'); actions.append(button('Save caption', 'quiet', () => api(`/api/posts/${p.id}`, { caption: caption.value })), button('Skip this video', 'text-button', () => api(`/api/posts/${p.id}`, { action: 'cancel' }))); content.append(actions); }
    if (p.remote_url && /^https:\/\//.test(p.remote_url)) { const a = el('a', 'View published post ↗', 'text-button'); a.href = p.remote_url; a.target = '_blank'; a.rel = 'noreferrer'; content.append(a); }
    card.append(video, content); list.append(card);
  }
  if (!posts.length) empty(list, 'Your queue is clear.', 'Rescan the library to add content.');
}
function renderLibrary() {
  $('library-list').replaceChildren();
  for (const a of state.assets.filter(a => a.available)) {
    const card = el('article', undefined, 'video-card'); const video = el('video'); video.src = `/api/video/${a.id}`; video.poster = `/api/poster/${a.id}`; video.controls = true; video.preload = 'none';
    const body = el('div'); body.append(el('h3', a.hook), el('p', `${pretty(a.variant)} · ${Math.round(a.duration)}s · ${a.width} × ${a.height}`));
    const used = state.posts.filter(p => p.asset_id === a.id && p.state !== 'planned');
    if (used.length === 2) body.append(el('p', 'Already used or skipped on both platforms'));
    else body.append(button('Already posted · remove from queue', 'quiet', () => api(`/api/assets/${a.id}/retire`)));
    card.append(video, body); $('library-list').append(card);
  }
}
function renderInbox() {
  const items = state.inbox.filter(c => ['review','ready'].includes(c.state));
  $('inbox-count').textContent = items.length; $('inbox-list').replaceChildren();
  for (const c of items) {
    const card = el('article', undefined, 'panel inbox-card');
    card.append(el('strong', `@${c.author} · ${pretty(c.platform)}`), el('blockquote', c.text), el('p', c.reason, 'reason'));
    if (c.error) card.append(el('p', c.error, 'error'));
    const input = el('textarea'); input.value = c.reply || ''; input.maxLength = 500; input.setAttribute('aria-label', `Reply to ${c.author}`); card.append(input);
    if (!c.sent_at) card.append(button(c.state === 'ready' ? 'Update queued reply' : 'Queue reply', 'primary', () => api(`/api/comments/${encodeURIComponent(c.id)}`, { reply: input.value })));
    card.append(button('Dismiss', 'quiet', () => api(`/api/comments/${encodeURIComponent(c.id)}`, { action: 'dismiss' })));
    $('inbox-list').append(card);
  }
  if (!items.length) empty($('inbox-list'), 'A little quiet here.', 'Comments will appear after your connected accounts publish through this studio.');
}
function renderLearning() {
  $('bio-links').replaceChildren();
  for (const [platform, url] of Object.entries(state.bioLinks)) $('bio-links').append(el('strong', pretty(platform)), el('code', url));
  $('evidence').replaceChildren();
  if (!state.evidence.length) empty($('evidence'), 'The first chapter is a baseline.', 'No qualifying performance data yet. The scheduler is rotating concepts without claiming a winner.');
  else {
    const table = el('table'); const header = el('tr'); for (const t of ['Platform', 'Experiment', 'Posts', 'Views', 'Signal', 'Decision']) header.append(el('th', t)); table.append(header);
    for (const g of state.evidence) { const row = el('tr'); for (const value of [pretty(g.platform), `${g.type}: ${pretty(g.value)}`, g.posts, g.views.toLocaleString(), `${(g.score*100).toFixed(2)}%`, g.learned ? 'Guides future posts' : 'More evidence needed']) row.append(el('td', String(value))); table.append(row); }
    $('evidence').append(table);
  }
  const winner = state.evidence.filter(e => e.learned && e.type === 'concept').sort((a,b) => b.score-a.score)[0];
  $('creative-brief').replaceChildren(el('p', winner ? `Try a new opening for ${pretty(winner.value).toLowerCase()} on ${pretty(winner.platform)}. Keep the demonstrated feature and change only the first hook so the next result is easier to interpret.` : 'Start with the existing videos. Compare the questions people ask with what each clip shows. Once a concept has enough evidence, make a new hook using the same real app recording.'));
  if (state.creativeStatus) $('creative-brief').append(el('p', state.creativeStatus));
  $('creative-brief').append(el('p', 'Autopilot can render one fresh hook per day from the existing app recordings, using the hook bank and performance evidence. Add new recordings or hooks when that bank runs out. Identical files are not reposted.', 'muted'));
}
function renderSetup() {
  $('accounts').replaceChildren();
  for (const platform of state.config.platforms) {
    const a = state.accounts[platform]; const card = el('article', undefined, 'connection');
    card.append(el('strong', `${pretty(platform)} · @${state.config.handles[platform]}`), el('span', a?.verified ? 'Verified connection' : 'Not connected', 'pill'), el('p', a?.reason || 'Connect this account to start publishing.'));
    if (platform === 'tiktok' && a?.verified && !a.capabilities.includes('comments')) card.append(el('p', 'Reconnect TikTok with comment access to enable replies.', 'error'));
    $('accounts').append(card);
  }
}
async function refresh() {
  const response = await fetch('/api/state'); if (!response.ok) throw new Error('Could not reach the local worker.'); state = await response.json();
  $('mode').textContent = state.mode === 'live' ? 'Autopilot is live' : state.mode === 'paused' ? 'Autopilot paused' : 'Preview mode'; $('mode').classList.toggle('live', state.mode === 'live');
  const warning = state.workerError || state.connectionError || (state.mode === 'preview' ? 'Your plan is ready to explore. Nothing is being posted yet. Connect @getfasti in Connections to start autopilot.' : state.mode === 'paused' ? 'Autopilot is paused. No new posts or replies will be sent.' : '');
  notice(warning); renderOverview(); renderQueue(); renderLibrary(); renderInbox(); renderLearning(); renderSetup();
}
document.querySelectorAll('[data-tab]').forEach(e => e.onclick = () => showTab(e.dataset.tab));
$('pause').onclick = () => action($('pause'), () => api('/api/mode', { mode: 'paused' }));
$('start').onclick = () => action($('start'), () => api('/api/mode', { mode: 'live' }));
$('scan').onclick = () => action($('scan'), () => api('/api/scan'));
$('replan').onclick = () => action($('replan'), () => api('/api/plan'));
$('sync').onclick = () => action($('sync'), () => api('/api/tick'));
$('connection-form').onsubmit = event => { event.preventDefault(); const form = event.target; const data = new FormData(form); const b = form.querySelector('button'); action(b, async () => { await api('/api/connect', Object.fromEntries(data)); form.elements.apiKey.value = ''; }); };
$('direct-connection-form').onsubmit = event => { event.preventDefault(); const form = event.target; const data = new FormData(form); const b = form.querySelector('button'); action(b, async () => { await api('/api/connect-direct', Object.fromEntries(data)); form.querySelectorAll('input[type="password"]').forEach(input => { input.value = ''; }); }); };
showTab(titles[location.hash.slice(1)] ? location.hash.slice(1) : 'overview');
refresh().catch(e => notice(e.message));
// Poll only while overview is visible; never destroy a caption or reply being edited.
setInterval(() => { if (document.visibilityState === 'visible' && location.hash === '#overview' && !['INPUT','TEXTAREA'].includes(document.activeElement.tagName)) refresh().catch(e => notice(e.message)); }, 60_000);
