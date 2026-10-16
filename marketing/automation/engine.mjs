import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileHash } from './library.mjs';
import { plan, evidence, classifyComment, localParts, DAY } from './strategy.mjs';
import { normalizeMetrics, publishOutcome } from './provider.mjs';

export class Engine {
  constructor(store, config, providerFactory, prepareContent = null, prepareAsset = null) { this.store = store; this.config = config; this.providerFactory = providerFactory; this.prepareContent = prepareContent; this.prepareAsset = prepareAsset; }
  async verify(provider, now) {
    const accounts = await provider.accounts(this.config.handles);
    const bound = this.store.setting('accountBindings', {});
    for (const [platform, account] of Object.entries(accounts)) {
      if (account.verified && bound[platform] && bound[platform] !== account.accountId) {
        account.verified = false; account.reason = 'Account identity changed. Reconnect from setup to bind the new account.';
      }
    }
    this.store.set('accounts', accounts); this.store.set('accountsCheckedAt', now.toISOString());
    return accounts;
  }
  live() { return this.store.setting('mode', 'preview') === 'live'; }
  fail(kind, id, error, now) {
    const message = String(error.message).slice(0, 350);
    this.store.event(kind, `${id}: ${message}`, now);
    if ([401, 403, 409].includes(error.status)) {
      this.store.set('mode', 'paused');
      this.store.set('connectionError', 'Account permission or authentication failed. Check the connection before resuming.');
    }
  }
  applyOutcome(post, data, now) {
    const o = publishOutcome(data, post.platform);
    if (o.state === 'published') {
      this.store.run("UPDATE posts SET state='published',remote_id=?,remote_url=?,published_at=?,checked_at=?,error=NULL WHERE id=?", o.remoteId, o.remoteUrl, now.toISOString(), now.toISOString(), post.id);
      this.store.event('published', `${post.platform}: ${post.id}`, now);
    } else {
      this.store.run('UPDATE posts SET state=?,checked_at=?,error=? WHERE id=?', o.state, now.toISOString(), o.error || null, post.id);
    }
  }
  async tick(now = new Date()) {
    const s = this.store, c = this.config, owner = randomUUID();
    if (!s.lock(owner)) return { busy: true };
    const heartbeat = setInterval(() => s.renew(owner), 30_000); heartbeat.unref();
    try {
      s.set('heartbeat', now.toISOString());
      // A restart during a reply has an ambiguous external result. Never resend blindly.
      s.run("UPDATE comments SET state='review',error='Interrupted during reply. Check the social app before sending again.' WHERE state='sending'");
      const provider = this.providerFactory();
      const live = this.live() && !!provider;
      plan(s, c, now);
      if (!live) return { mode: s.setting('mode', 'preview'), planned: true };
      const accounts = await this.verify(provider, now);
      if (!Object.values(accounts).some(a => a.verified)) throw new Error('No verified Fasti account is connected.');
      // Reconcile first: submitted requests are never treated as published or resubmitted.
      for (const post of s.all("SELECT * FROM posts WHERE state IN ('submitting','submitted') ORDER BY scheduled_at LIMIT 6")) {
        if (!accounts[post.platform]?.verified) continue;
        try {
          this.applyOutcome(post, await provider.status(post.request_id, post), now);
          const updated = s.get('SELECT state FROM posts WHERE id=?', post.id);
          if (updated.state === 'submitted' && now - Date.parse(post.submitted_at) > 2 * 3600_000) s.run("UPDATE posts SET state='review',error='Provider has not confirmed a public post after two hours. Check its history.' WHERE id=?", post.id);
        } catch (error) {
          s.run('UPDATE posts SET checked_at=?,error=? WHERE id=?', now.toISOString(), error.message, post.id);
          if (now - Date.parse(post.submitted_at) > 2 * 3600_000) s.run("UPDATE posts SET state='review' WHERE id=?", post.id);
          this.fail('status-error', post.id, error, now);
        }
      }
      for (const platform of c.platforms) {
        if (!this.live() || !accounts[platform]?.verified) continue;
        const today = localParts(now, c.timezone).day;
        const count = s.get("SELECT count(*) n FROM posts WHERE platform=? AND local_day=? AND submitted_at IS NOT NULL AND state NOT IN ('cancelled','missed')", platform, today).n;
        if (count >= c.maxPostsPerDay) continue;
        const post = s.get("SELECT * FROM posts WHERE platform=? AND local_day=? AND state='planned' AND scheduled_at<=? ORDER BY scheduled_at LIMIT 1", platform, today, now.toISOString());
        if (!post) continue;
        const asset = s.get('SELECT * FROM assets WHERE id=? AND available=1', post.asset_id);
        if (!asset || !existsSync(asset.file) || await fileHash(asset.file) !== asset.hash) {
          s.run("UPDATE posts SET state='review',error='Video missing or changed since planning. Rescan the library.' WHERE id=?", post.id); continue;
        }
        if (!this.live()) break;
        post.request_id = randomUUID();
        const claimed = s.run("UPDATE posts SET state='submitting',request_id=?,submitted_at=?,attempts=attempts+1 WHERE id=? AND state='planned' AND caption=?", post.request_id, now.toISOString(), post.id, post.caption);
        if (claimed.changes !== 1) continue;
        try {
          const uploadAsset = this.prepareAsset ? await this.prepareAsset(asset, post) : asset;
          const result = await provider.publish(post, uploadAsset, requestId => {
            s.run('UPDATE posts SET request_id=? WHERE id=?', String(requestId), post.id);
          });
          if (result.request_id) s.run('UPDATE posts SET request_id=? WHERE id=?', String(result.request_id), post.id);
          this.applyOutcome(post, result, now);
        } catch (error) {
          // The API may have accepted the request before a timeout. Poll its stable ID.
          s.run("UPDATE posts SET state='submitted',error=? WHERE id=?", error.message, post.id);
          this.fail('publish-error', post.id, error, now);
        }
      }
      let learned = false;
      const monitored = s.all("SELECT * FROM posts WHERE state='published' AND published_at>=? ORDER BY coalesce(metrics_at,'') ASC LIMIT 12", new Date(now - c.monitorDays * DAY).toISOString());
      for (const post of monitored) {
        if (!accounts[post.platform]?.verified) continue;
        if (!post.metrics_at || now - Date.parse(post.metrics_at) >= c.analyticsIntervalHours * 3600_000) {
          // Stamp failed reads too, to bound API consumption.
          s.run('UPDATE posts SET metrics_at=? WHERE id=?', now.toISOString(), post.id);
          try {
            const m = normalizeMetrics(await provider.metrics(post), post.platform);
            s.transaction(() => {
              s.run(`INSERT INTO metrics VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(post_id) DO UPDATE SET fetched_at=excluded.fetched_at,views=excluded.views,likes=excluded.likes,comments=excluded.comments,shares=excluded.shares,saves=excluded.saves,raw=excluded.raw`, post.id, now.toISOString(), m.views, m.likes, m.comments, m.shares, m.saves, JSON.stringify(m.raw));
              s.run('INSERT INTO metric_history(post_id,fetched_at,raw) VALUES (?,?,?)', post.id, now.toISOString(), JSON.stringify(m.raw));
            }); learned = true;
          } catch (error) { this.fail('analytics-error', post.id, error, now); }
        }
      }
      const forComments = s.all("SELECT * FROM posts WHERE state='published' AND published_at>=? ORDER BY coalesce(comments_at,'') ASC LIMIT 8", new Date(now - c.monitorDays * DAY).toISOString());
      for (const post of forComments) {
        if (!accounts[post.platform]?.verified) continue;
        if (post.platform === 'tiktok' && !accounts.tiktok.capabilities.includes('comments')) continue;
        if (post.comments_at && now - Date.parse(post.comments_at) < c.commentIntervalMinutes * 60_000) continue;
        s.run('UPDATE posts SET comments_at=? WHERE id=?', now.toISOString(), post.id);
        try {
          const response = await provider.comments(post);
          if (!Array.isArray(response.comments)) throw new Error('Unrecognized comments response.');
          for (const raw of response.comments) this.ingestComment(post, raw, now);
          const pagination = response.pagination;
          s.run('UPDATE posts SET comment_cursor=? WHERE id=?', pagination?.has_next && pagination.next_cursor ? String(pagination.next_cursor) : null, post.id);
        } catch (error) { this.fail('comments-error', post.id, error, now); }
      }
      for (const comment of s.all("SELECT * FROM comments WHERE state='ready' ORDER BY received_at LIMIT 40")) {
        if (!this.live()) break;
        const post = s.get("SELECT * FROM posts WHERE id=? AND state='published'", comment.post_id);
        if (!post || !accounts[post.platform]?.verified) continue;
        if (post.platform === 'tiktok' && !accounts.tiktok.capabilities.includes('comments')) continue;
        if (comment.reason.startsWith('FAQ:') && !c.autoReplyFaq) continue;
        if (comment.reason !== 'Owner-written reply' && (!comment.created_at || now - Date.parse(comment.created_at) > c.replyMaxAgeDays * DAY)) {
          s.run("UPDATE comments SET state='review',reason='Old comment; review before replying.' WHERE id=?", comment.id); continue;
        }
        const since = new Date(now - DAY).toISOString();
        const recent = s.all("SELECT c.*,p.platform FROM comments c JOIN posts p ON p.id=c.post_id WHERE c.sent_at>=?", since).filter(r => r.platform === post.platform);
        if (recent.length >= c.maxRepliesPerDay) continue;
        if (recent.filter(r => r.author === comment.author).length >= c.maxRepliesPerAuthorPerDay || recent.filter(r => r.reply === comment.reply).length >= c.maxIdenticalRepliesPerDay) {
          s.run("UPDATE comments SET state='review',reason='Reply frequency limit; personal response needed.' WHERE id=?", comment.id); continue;
        }
        s.run("UPDATE comments SET state='sending',sent_at=? WHERE id=? AND state='ready'", now.toISOString(), comment.id);
        try {
          const result = await provider.reply(comment, post);
          const id = result.id || result.result?.comment_id;
          if (!id || result.success !== true) throw new Error('Reply result uncertain. Check the social app before sending again.');
          s.run("UPDATE comments SET state='sent',reply_id=?,error=NULL WHERE id=?", String(id), comment.id);
          s.event('reply', `${post.platform}: replied to ${comment.author}`, now);
        } catch (error) {
          s.run("UPDATE comments SET state='review',error=? WHERE id=?", error.message, comment.id);
          this.fail('reply-error', comment.id, error, now);
        }
      }
      if (this.live() && this.prepareContent) {
        try { if (await this.prepareContent(now)) learned = true; }
        catch (error) { s.set('creativeStatus', 'Rendering failed. Check the activity log.'); this.fail('creative-error','renderer',error,now); }
      }
      if (learned) plan(s, c, now, true);
      s.set('lastSuccess', now.toISOString()); s.set('workerError', null);
      return { mode: s.setting('mode', 'preview'), learned };
    } catch (error) { s.set('workerError', error.message); this.fail('worker-error', 'worker', error, now); return { error: error.message }; }
    finally { clearInterval(heartbeat); s.unlock(owner); }
  }
  ingestComment(post, raw, now) {
    const id = raw.id || raw.comment_id;
    const author = String(raw.user?.username || raw.user?.unique_id || raw.username || raw.user?.id || raw.user_id || '').replace(/^@/, '');
    const text = raw.text || raw.comment_text;
    if (!id || !author || typeof text !== 'string') return;
    const own = this.config.handles[post.platform].toLowerCase();
    const account = this.store.setting('accounts', {})[post.platform];
    if (author.toLowerCase() === own || String(raw.user?.id || raw.user_id || '') === account?.accountId) return;
    const date = raw.timestamp || raw.create_time;
    const parsed = typeof date === 'number' ? new Date(date * 1000) : new Date(date);
    const createdAt = date && Number.isFinite(+parsed) ? parsed.toISOString() : null;
    let classification = classifyComment(text);
    if (!createdAt || now - parsed > this.config.replyMaxAgeDays * DAY || parsed > now || (raw.parent_comment_id && String(raw.parent_comment_id) !== '0') || raw.reply_count > 0 || raw.replies?.data?.length) classification = { state: 'review', reason: 'Timestamp or existing conversation needs review.', reply: null };
    this.store.run('INSERT OR IGNORE INTO comments(id,post_id,remote_id,author,text,created_at,received_at,state,reason,reply) VALUES (?,?,?,?,?,?,?,?,?,?)', `${post.platform}:${post.remote_id}:${id}`, post.id, String(id), author, text.slice(0, 4000), createdAt, now.toISOString(), classification.state, classification.reason, classification.reply);
  }
  snapshot(now = new Date()) {
    const s = this.store;
    return {
      creativeStatus: s.setting('creativeStatus'), mode: s.setting('mode', 'preview'), heartbeat: s.setting('heartbeat'), lastSuccess: s.setting('lastSuccess'), workerError: s.setting('workerError'),
      accounts: s.setting('accounts', {}), connectionError: s.setting('connectionError'), config: this.config,
      assets: s.all('SELECT id,concept,variant,hook,duration,width,height,available FROM assets ORDER BY concept,variant'),
      posts: s.all('SELECT p.*,a.concept,a.variant,a.hook,m.views,m.likes,m.comments,m.shares,m.saves FROM posts p JOIN assets a ON a.id=p.asset_id LEFT JOIN metrics m ON m.post_id=p.id ORDER BY scheduled_at DESC'),
      inbox: s.all("SELECT c.*,p.platform FROM comments c JOIN posts p ON p.id=c.post_id WHERE c.state!='sent' ORDER BY c.received_at DESC LIMIT 200"),
      events: s.all('SELECT * FROM events ORDER BY id DESC LIMIT 60'), evidence: evidence(s, this.config, now), libraryErrors: s.setting('libraryErrors', []),
      bioLinks: Object.fromEntries(this.config.platforms.map(platform => [platform, `${this.config.website}/?utm_source=${platform}&utm_medium=organic_social&utm_campaign=always_on&utm_content=bio`]))
    };
  }
}
