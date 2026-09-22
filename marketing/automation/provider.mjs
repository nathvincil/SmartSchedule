import { openAsBlob } from 'node:fs';
import path from 'node:path';

export class ProviderError extends Error {
  constructor(message, status = 0) { super(message); this.status = status; }
}
export class UploadPost {
  constructor({ apiKey, user, fetchImpl = fetch }) { this.apiKey = apiKey; this.user = user; this.fetch = fetchImpl; }
  async request(endpoint, { method = 'GET', body, headers = {}, query = {} } = {}) {
    const url = new URL(endpoint, 'https://api.upload-post.com');
    for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
    let response;
    try { response = await this.fetch(url, { method, body, headers: { Authorization: `Apikey ${this.apiKey}`, ...headers }, signal: AbortSignal.timeout(120_000), redirect: 'error' }); }
    catch { throw new ProviderError('Provider request interrupted. Check status before retrying.'); }
    let result;
    try { result = await response.json(); } catch { throw new ProviderError('Provider returned an unreadable response.', response.status); }
    if (!response.ok || result.success === false) {
      const raw = typeof result.error === 'string' ? result.error : result.message || result.error_code || 'Request failed';
      const safe = String(raw).replaceAll(this.apiKey, '[redacted]').slice(0, 300);
      throw new ProviderError(`Upload-Post ${response.status}: ${safe}`, response.status);
    }
    return result;
  }
  async accounts(handles) {
    const data = await this.request('/api/uploadposts/users');
    const profile = data.profiles?.find(p => p.username === this.user);
    if (!profile) throw new Error(`No Upload-Post profile named ${this.user}. Create or choose it in Manage Users.`);
    return Object.fromEntries(Object.entries(handles).map(([platform, expected]) => {
      const account = profile.social_accounts?.[platform];
      const handle = String(account?.handle || '').replace(/^@/, '').toLowerCase();
      const verified = handle === expected.toLowerCase() && !!account?.username && !account.reauth_required;
      return [platform, {
        verified, handle, accountId: account?.username || null, capabilities: account?.capabilities || [],
        reason: verified ? 'Connected' : account?.reauth_required ? 'Reconnect the expired account.' : !handle ? 'Connect the account; its public handle must be visible to the API.' : `Expected @${expected}, found @${handle}.`
      }];
    }));
  }
  async publish(post, asset) {
    const body = new FormData();
    const fields = { user: this.user, 'platform[]': post.platform, title: post.caption, async_upload: 'true', request_id: post.request_id, external_id: post.id };
    if (post.platform === 'tiktok') Object.assign(fields, { brand_organic_toggle: 'true', disable_inbox_fallback: 'true', post_mode: 'DIRECT_POST' });
    else Object.assign(fields, { media_type: 'REELS', share_to_feed: 'true' });
    for (const [key, value] of Object.entries(fields)) body.set(key, value);
    body.set('video', await openAsBlob(asset.file, { type: 'video/mp4' }), path.basename(asset.file));
    return this.request('/api/upload', { method: 'POST', body, headers: { 'Idempotency-Key': post.request_id } });
  }
  status(requestId) { return this.request('/api/uploadposts/status', { query: { request_id: requestId } }); }
  metrics(post) { return this.request('/api/uploadposts/post-analytics', { query: { user: this.user, platform: post.platform, platform_post_id: post.remote_id } }); }
  comments(post) { return this.request('/api/uploadposts/comments', { query: { user: this.user, platform: post.platform, post_id: post.remote_id, limit: 50, after: post.comment_cursor } }); }
  reply(comment, post) {
    const body = { user: this.user, platform: post.platform, comment_id: comment.remote_id, message: comment.reply };
    if (post.platform === 'tiktok') body.post_id = post.remote_id;
    return this.request('/api/uploadposts/comments/create', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  }
}
export function publishOutcome(data, platform) {
  const results = data.results;
  const result = Array.isArray(results) ? results.find(r => r.platform === platform) : results?.[platform];
  // Some synchronous upload responses use a keyed results object; status uses an array.
  const r = result || (data.platform === platform ? data : null);
  if (r?.fallback_to_inbox || String(r?.post_id || '').startsWith('v_inbox')) return { state: 'review', error: 'Delivered to TikTok drafts; finish publishing in TikTok.' };
  if (r?.skipped || ['failed', 'skipped'].includes(r?.status)) return { state: 'failed', error: 'Platform did not publish. Check the provider history.' };
  if (r?.success === false || data.status === 'failed') return { state: 'review', error: 'Provider reports failure. Check its history before retrying.' };
  const remoteId = r?.post_id || r?.platform_post_id || r?.id;
  if (r?.success === true && remoteId && (r.status === 'completed' || data.status === 'completed' || !data.status)) {
    const url = r.post_url || r.url;
    return { state: 'published', remoteId: String(remoteId), remoteUrl: typeof url === 'string' && /^https:\/\//.test(url) ? url : null };
  }
  return { state: 'submitted' };
}
export function normalizeMetrics(data, platform) {
  const result = data.platforms?.[platform];
  if (!result || result.success === false || result.post_metrics_error || !result.post_metrics) throw new Error('Post metrics unavailable; existing evidence retained.');
  const raw = result.post_metrics;
  const number = (...keys) => {
    for (const key of keys) if (raw[key] !== undefined && raw[key] !== null && Number.isFinite(Number(raw[key])) && Number(raw[key]) >= 0) return Number(raw[key]);
    return null;
  };
  return { views: number('views', 'video_views', 'view_count'), likes: number('likes', 'like_count'), comments: number('comments', 'comment_count'), shares: number('shares', 'share_count'), saves: number('saves', 'saved', 'favorites'), raw };
}
