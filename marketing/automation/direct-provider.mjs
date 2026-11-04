import { openAsBlob } from 'node:fs';
import path from 'node:path';

import { ProviderError } from './provider.mjs';
import { FirebaseMediaHost } from './media-host.mjs';
import { readFetch } from './read-fetch.mjs';

// Never log fetch messages or URLs: both may contain access tokens. Walk nested
// causes/AggregateErrors because Node can wrap the useful OS code more deeply.
function transportCode(error) {
  const known = new Set(['ENOTFOUND', 'EAI_AGAIN', 'EAGAIN', 'EMFILE', 'ENFILE', 'ENOMEM', 'ENOBUFS', 'ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET']);
  const pending = [error]; const seen = new Set();
  for (let count = 0; pending.length && count < 12; count++) {
    const item = pending.shift();
    if (!item || seen.has(item)) continue;
    seen.add(item);
    if (known.has(item.code)) return item.code;
    if (item.name === 'TimeoutError') return 'TIMEOUT';
    pending.push(item.cause, ...(Array.isArray(item.errors) ? item.errors : []));
  }
  return 'NETWORK';
}

/**
 * Free first-party publishing adapter.
 *
 * This adapter intentionally does not implement browser automation. It uses
 * the official TikTok Content Posting API and Instagram Graph API, with
 * credentials supplied locally through .env. Instagram uses Meta's resumable
 * upload endpoint, so the worker can send local video bytes directly.
 */
export class DirectSocialProvider {
  constructor({
    instagramAccessToken,
    instagramUserId,
    tiktokAccessToken,
    tiktokOpenId,
    publicBaseUrl,
    instagramMediaBucket = '',
    publicMediaHost = null,
    instagramApiMode = 'facebook',
    instagramGraphVersion = 'v25.0',
    fetchImpl = readFetch,
    retryDelayMs = 1000,
  }) {
    this.instagramAccessToken = instagramAccessToken;
    this.instagramUserId = instagramUserId;
    this.tiktokAccessToken = tiktokAccessToken;
    this.tiktokOpenId = tiktokOpenId;
    this.publicBaseUrl = String(publicBaseUrl || '').replace(/\/$/, '');
    this.instagramApiMode = instagramApiMode === 'instagram' ? 'instagram' : 'facebook';
    this.instagramGraphVersion = instagramGraphVersion;
    this.fetch = fetchImpl;
    this.retryDelayMs = retryDelayMs;
    this.publicMediaHost = publicMediaHost || (instagramMediaBucket ? new FirebaseMediaHost({ bucket: instagramMediaBucket, fetchImpl }) : null);
  }

  async json(url, { method = 'GET', headers = {}, body, readOnly = method === 'GET' } = {}) {
    // Only reads may be retried. A failed publish request can already have
    // succeeded remotely, even when no response reached this worker.
    const attempts = readOnly ? 2 : 1;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      let response;
      try {
        response = await this.fetch(url, { method, headers, body, signal: AbortSignal.timeout(120_000), redirect: 'error', allowDnsFallback: readOnly });
      } catch (error) {
        if (attempt < attempts) { await new Promise(resolve => setTimeout(resolve, this.retryDelayMs)); continue; }
        const code = transportCode(error);
        throw new ProviderError(`Direct platform ${method} ${new URL(url).hostname} interrupted (${code}; ${attempts} attempt${attempts === 1 ? '' : 's'}). Check status before retrying.`);
      }
      if (readOnly && attempt < attempts && (response.status === 429 || response.status >= 500)) {
        await response.body?.cancel();
        await new Promise(resolve => setTimeout(resolve, this.retryDelayMs)); continue;
      }
      let result;
      try { result = await response.json(); } catch { throw new ProviderError('Direct platform returned an unreadable response.', response.status); }
      if (!response.ok || result.error?.code && result.error.code !== 'ok') {
        const raw = result.error?.message || result.message || 'Request failed';
        throw new ProviderError(`Direct platform ${response.status}: ${String(raw).slice(0, 300)}`, response.status);
      }
      return result;
    }
  }

  async accounts(handles) {
    const out = {};
    if (this.instagramAccessToken && this.instagramUserId) {
      const url = this.instagramApiMode === 'facebook'
        ? new URL(`https://graph.facebook.com/${this.instagramGraphVersion}/${this.instagramUserId}`)
        : new URL(`https://graph.instagram.com/${this.instagramGraphVersion}/me`);
      url.search = new URLSearchParams({ fields: 'id,username', access_token: this.instagramAccessToken });
      const me = await this.json(url);
      const handle = String(me.username || '').replace(/^@/, '').toLowerCase();
      out.instagram = {
        verified: handle === String(handles.instagram).toLowerCase() && String(me.id) === String(this.instagramUserId),
        handle,
        accountId: me.id ? String(me.id) : null,
        capabilities: [],
        reason: handle === String(handles.instagram).toLowerCase() ? 'Connected through Instagram Graph API.' : `Expected @${handles.instagram}, found @${handle}.`,
      };
    } else {
      out.instagram = { verified: false, handle: '', accountId: null, capabilities: [], reason: 'Set FASTI_INSTAGRAM_ACCESS_TOKEN and FASTI_INSTAGRAM_USER_ID.' };
    }

    if (this.tiktokAccessToken) {
      const info = await this.json('https://open.tiktokapis.com/v2/post/publish/creator_info/query/', {
        readOnly: true,
        method: 'POST', headers: { Authorization: `Bearer ${this.tiktokAccessToken}`, 'Content-Type': 'application/json' }, body: '{}',
      });
      const handle = String(info.data?.creator_username || '').replace(/^@/, '').toLowerCase();
      out.tiktok = {
        verified: handle === String(handles.tiktok).toLowerCase() && (!this.tiktokOpenId || String(info.data?.creator_open_id || this.tiktokOpenId) === String(this.tiktokOpenId)),
        handle,
        accountId: info.data?.creator_open_id || this.tiktokOpenId || null,
        capabilities: [],
        reason: handle === String(handles.tiktok).toLowerCase() ? 'Connected through TikTok Content Posting API.' : `Expected @${handles.tiktok}, found @${handle}.`,
      };
    } else {
      out.tiktok = { verified: false, handle: '', accountId: null, capabilities: [], reason: 'Set FASTI_TIKTOK_ACCESS_TOKEN.' };
    }
    return out;
  }

  async publish(post, asset, persistRequestId = () => {}) {
    if (post.platform === 'tiktok') return this.publishTikTok(post, asset, persistRequestId);
    if (post.platform === 'instagram') return this.publishInstagram(post, asset, persistRequestId);
    throw new ProviderError(`Unsupported direct platform: ${post.platform}`);
  }

  async publishTikTok(post, asset, persistRequestId = () => {}) {
    const size = (await openAsBlob(asset.file, { type: 'video/mp4' })).size;
    const totalChunkCount = Math.ceil(size / 10_000_000);
    const init = await this.json('https://open.tiktokapis.com/v2/post/publish/video/init/', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.tiktokAccessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        post_info: { title: post.caption, privacy_level: 'PUBLIC_TO_EVERYONE', brand_organic_toggle: true, disable_duet: false, disable_comment: false, disable_stitch: false },
        source_info: { source: 'FILE_UPLOAD', video_size: size, chunk_size: 10_000_000, total_chunk_count: totalChunkCount },
      }),
    });
    const publishId = init.data?.publish_id;
    const uploadUrl = init.data?.upload_url;
    if (!publishId || !uploadUrl) throw new ProviderError('TikTok did not return an upload session.');
    const blob = await openAsBlob(asset.file, { type: 'video/mp4' });
    await persistRequestId(String(publishId));
    const upload = await this.fetch(uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(size), 'Content-Range': `bytes 0-${size - 1}/${size}` },
      body: blob,
      signal: AbortSignal.timeout(120_000), redirect: 'error',
    });
    if (!upload.ok) throw new ProviderError(`TikTok upload failed (${upload.status}).`, upload.status);
    return { request_id: String(publishId), status: 'submitted' };
  }

  async publishInstagram(post, asset, persistRequestId = () => {}) {
    const graphHost = this.instagramApiMode === 'facebook' ? 'https://graph.facebook.com' : 'https://graph.instagram.com';
    const url = new URL(`${graphHost}/${this.instagramGraphVersion}/${this.instagramUserId}/media`);
    const params = { media_type: 'REELS', caption: post.caption, share_to_feed: 'true', access_token: this.instagramAccessToken };
    if (this.instagramApiMode === 'facebook') params.upload_type = 'resumable';
    else {
      if (!this.publicMediaHost && !this.publicBaseUrl) throw new ProviderError('Instagram Login mode needs public media storage or FASTI_PUBLIC_MEDIA_BASE_URL.');
      // Instagram Login fetches media from the public hosting layer, so the
      // worker publishes a stable static mirror of each queued asset there.
      params.video_url = this.publicMediaHost ? await this.publicMediaHost.ensure(asset) : `${this.publicBaseUrl}/social-media/${encodeURIComponent(asset.id)}.mp4`;
    }
    url.search = new URLSearchParams(params);
    const result = await this.json(url, { method: 'POST' });
    if (!result.id) throw new ProviderError('Instagram did not return a media container.');
    // Persist the remote ID before the next request can fail or time out.
    await persistRequestId(String(result.id));
    if (this.instagramApiMode === 'facebook') {
      const blob = await openAsBlob(asset.file, { type: 'video/mp4' });
      const uploadUrl = `https://rupload.facebook.com/ig-api-upload/${this.instagramGraphVersion}/${result.id}`;
      let upload;
      try {
        upload = await this.fetch(uploadUrl, {
          method: 'POST',
          headers: { Authorization: `OAuth ${this.instagramAccessToken}`, offset: '0', file_size: String(blob.size), 'Content-Type': 'video/mp4' },
          body: blob,
          signal: AbortSignal.timeout(120_000), redirect: 'error',
        });
      } catch {
        throw new ProviderError('Instagram resumable upload interrupted. Check status before retrying.');
      }
      let uploadResult;
      try { uploadResult = await upload.json(); } catch { throw new ProviderError('Instagram upload returned an unreadable response.', upload.status); }
      if (!upload.ok || uploadResult.success !== true) throw new ProviderError(`Instagram upload failed (${upload.status}).`, upload.status);
    }
    return { request_id: String(result.id), status: 'submitted' };
  }

  async status(requestId, post = null) {
    if (String(requestId).startsWith('v_pub_')) {
      const result = await this.json('https://open.tiktokapis.com/v2/post/publish/status/fetch/', {
        readOnly: true,
        method: 'POST', headers: { Authorization: `Bearer ${this.tiktokAccessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ publish_id: requestId }),
      });
      const status = result.data?.status;
      if (status === 'PUBLISH_COMPLETE') return { status: 'completed', results: [{ platform: 'tiktok', success: true, post_id: requestId }] };
      if (['FAILED', 'PUBLISH_FAILED'].includes(status)) return { status: 'failed', results: [{ platform: 'tiktok', success: false }] };
      return { status: 'processing' };
    }
    if (!/^\d+$/.test(String(requestId))) throw new ProviderError('No remote Instagram container ID was saved. Reconcile account history before retrying.', 422);
    const graphHost = this.instagramApiMode === 'facebook' ? 'https://graph.facebook.com' : 'https://graph.instagram.com';
    const url = new URL(`${graphHost}/${this.instagramGraphVersion}/${requestId}`);
    url.search = new URLSearchParams({ fields: 'status_code,status', access_token: this.instagramAccessToken });
    const state = await this.json(url);
    if (['ERROR', 'EXPIRED'].includes(state.status_code)) return { status: 'failed' };
    if (state.status_code === 'PUBLISHED') {
      if (!post?.caption || !post?.submitted_at) throw new ProviderError('Container is published. Reconcile account history to recover its media ID.', 422);
      const historyUrl = new URL(`${graphHost}/${this.instagramGraphVersion}/${this.instagramUserId}/media`);
      historyUrl.search = new URLSearchParams({ fields: 'id,caption,timestamp,permalink', limit: '100', access_token: this.instagramAccessToken });
      const history = await this.json(historyUrl);
      const submitted = Date.parse(post.submitted_at);
      const matches = (history.data || []).filter(media => media.caption?.trim() === post.caption.trim() && Date.parse(media.timestamp) >= submitted - 60_000 && Date.parse(media.timestamp) <= submitted + 24 * 3600_000);
      if (matches.length !== 1) throw new ProviderError('Container is published, but no unique media match was found. Check account history.', 422);
      return { status: 'completed', results: [{ platform: 'instagram', success: true, post_id: matches[0].id, post_url: matches[0].permalink }] };
    }
    if (state.status_code !== 'FINISHED') return { status: 'processing' };
    const publishUrl = new URL(`${graphHost}/${this.instagramGraphVersion}/${this.instagramUserId}/media_publish`);
    publishUrl.search = new URLSearchParams({ creation_id: requestId, access_token: this.instagramAccessToken });
    const published = await this.json(publishUrl, { method: 'POST' });
    return { status: 'completed', results: [{ platform: 'instagram', success: true, post_id: published.id }] };
  }

  async metrics(post) {
    if (post.platform !== 'instagram') throw new ProviderError('Direct TikTok metrics are not configured yet.');
    if (!/^\d+$/.test(String(post.remote_id))) throw new ProviderError('A confirmed Instagram media ID is required for insights.');
    const graphHost = this.instagramApiMode === 'facebook' ? 'https://graph.facebook.com' : 'https://graph.instagram.com';
    const url = new URL(`${graphHost}/${this.instagramGraphVersion}/${post.remote_id}/insights`);
    url.search = new URLSearchParams({ metric: 'views,likes,comments,shares,saved', access_token: this.instagramAccessToken });
    const result = await this.json(url);
    if (!Array.isArray(result.data) || !result.data.length) throw new ProviderError('Instagram returned no media insights. Existing evidence retained.');
    const post_metrics = {};
    for (const metric of result.data) {
      const value = metric.total_value?.value ?? metric.values?.[0]?.value;
      if (['views', 'likes', 'comments', 'shares', 'saved'].includes(metric.name) && typeof value === 'number' && Number.isFinite(value) && value >= 0) post_metrics[metric.name] = value;
    }
    if (!Object.keys(post_metrics).length) throw new ProviderError('Instagram returned no numeric insights. Existing evidence retained.');
    return { platforms: { instagram: { post_metrics } } };
  }
  async comments() { return { comments: [], pagination: { has_next: false } }; }
  async reply() { throw new ProviderError('Direct comment replies are not configured yet.'); }
}
