import express from 'express';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { Store } from './store.mjs';
import { scanLibrary } from './library.mjs';
import { plan } from './strategy.mjs';
import { UploadPost } from './provider.mjs';
import { DirectSocialProvider } from './direct-provider.mjs';
import { Engine } from './engine.mjs';
import { createVariant } from './creative.mjs';
import { prepareAssetWithMusic } from './music.mjs';

export const here = path.dirname(fileURLToPath(import.meta.url));
export const root = path.resolve(here, '../..');
dotenv.config({ path: path.join(here, '.env'), quiet: true });
export function loadConfig() {
  const c = JSON.parse(readFileSync(path.join(here, 'config.json'), 'utf8'));
  new Intl.DateTimeFormat('en', { timeZone: c.timezone }).format(new Date());
  if (!Array.isArray(c.platforms) || !c.platforms.length || c.platforms.some(p => !['instagram', 'tiktok'].includes(p))) throw new Error('Invalid platforms');
  if (c.maxPostsPerDay !== 1) throw new Error('This release supports one post per platform per day.');
  if (!c.postingTimes.length || c.postingTimes.some(t => !/^([01]\d|2[0-3]):[0-5]\d$/.test(t))) throw new Error('Invalid posting times');
  for (const key of ['planningDays','maxRepliesPerDay','maxRepliesPerAuthorPerDay','maxIdenticalRepliesPerDay','replyMaxAgeDays','minLearningAgeHours','minLearningViews','minLearningPosts','explorationEvery','conceptGapDays','lateWindowMinutes','analyticsIntervalHours','commentIntervalMinutes','monitorDays']) {
    if (!Number.isFinite(c[key]) || c[key] <= 0 || c[key] > 10000) throw new Error(`Invalid ${key}`);
  }
  if (c.music?.enabled !== false && (!Number.isFinite(c.music?.volume) || c.music.volume <= 0 || c.music.volume > 1)) throw new Error('Invalid music volume');
  if (c.planningDays > 30) throw new Error('Plan at most 30 days.');
  return c;
}
export function createApp({ store, engine, config, dataDir, rootDir = root, port = 4318 }) {
  const app = express(); const csrf = randomBytes(32).toString('hex');
  app.disable('x-powered-by');
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  app.use((req, res, next) => {
    if (!hosts.has(req.headers.host)) return res.status(403).json({ error: 'Local dashboard only.' });
    res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Cross-Origin-Resource-Policy': 'same-origin', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" });
    if (!['GET', 'HEAD'].includes(req.method)) {
      if (req.headers['x-fasti-token'] !== csrf || ![`http://127.0.0.1:${port}`, `http://localhost:${port}`].includes(req.headers.origin)) return res.status(403).json({ error: 'Refresh the dashboard and try again.' });
    }
    next();
  });
  app.use(express.json({ limit: '16kb' }));
  const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
  app.get('/api/state', (req, res) => res.json({ ...engine.snapshot(), token: csrf }));
  app.get('/api/video/:id', (req, res) => {
    const a = store.get('SELECT file FROM assets WHERE id=? AND available=1', req.params.id);
    if (!a || !existsSync(a.file)) return res.sendStatus(404);
    res.sendFile(a.file);
  });
  app.get('/api/poster/:id', (req, res) => {
    const a = store.get('SELECT id FROM assets WHERE id=? AND available=1', req.params.id);
    if (!a) return res.sendStatus(404);
    const file = path.join(dataDir, 'thumbnails', `${a.id}.jpg`);
    if (!existsSync(file)) return res.sendStatus(404);
    res.sendFile(file);
  });
  app.post('/api/scan', wrap(async (req, res) => {
    const result = await scanLibrary(store, rootDir, dataDir); plan(store, config); res.json(result);
  }));
  app.post('/api/plan', (req, res) => res.json({ created: plan(store, config, new Date(), true) }));
  app.post('/api/tick', wrap(async (req, res) => res.json(await engine.tick())));
  app.post('/api/connect', wrap(async (req, res) => {
    const apiKey = String(req.body.apiKey || '').trim(); const user = String(req.body.user || '').trim();
    if (!apiKey || apiKey.length > 4096 || /\s/.test(apiKey) || !/^[a-zA-Z0-9_.-]{1,100}$/.test(user)) return res.status(400).json({ error: 'Enter a valid API key and Upload-Post profile name.' });
    const provider = new UploadPost({ apiKey, user });
    const accounts = await provider.accounts(config.handles);
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    const file = path.join(dataDir, 'credentials.json');
    writeFileSync(`${file}.tmp`, JSON.stringify({ apiKey, user }), { mode: 0o600 }); renameSync(`${file}.tmp`, file);
    store.set('providerMode', 'upload'); store.set('accounts', accounts); store.set('accountsCheckedAt', new Date().toISOString());
    store.set('accountBindings', Object.fromEntries(Object.entries(accounts).filter(([,a]) => a.verified).map(([p,a]) => [p,a.accountId])));
    store.set('connectionError', null); store.set('mode', 'preview');
    store.event('connection', 'Publishing profile saved and account handles checked.');
    res.json({ accounts });
  }));
  app.post('/api/connect-direct', wrap(async (req, res) => {
    const direct = {
      instagramAccessToken: String(req.body.instagramAccessToken || '').trim(),
      instagramUserId: String(req.body.instagramUserId || '').trim(),
      tiktokAccessToken: String(req.body.tiktokAccessToken || '').trim(),
      tiktokOpenId: String(req.body.tiktokOpenId || '').trim(),
      publicBaseUrl: String(req.body.publicBaseUrl || '').trim().replace(/\/$/, ''),
      instagramApiMode: String(req.body.instagramApiMode || 'facebook').trim() === 'instagram' ? 'instagram' : 'facebook',
      instagramGraphVersion: String(req.body.instagramGraphVersion || 'v25.0').trim(),
    };
    const hasInstagram = Boolean(direct.instagramAccessToken && direct.instagramUserId);
    const hasTikTok = Boolean(direct.tiktokAccessToken);
    if ((!hasInstagram && !hasTikTok) || (hasInstagram && direct.instagramApiMode === 'instagram' && !/^https:\/\//.test(direct.publicBaseUrl))) {
      return res.status(400).json({ error: direct.instagramApiMode === 'instagram' ? 'Instagram Login mode needs an Instagram token, account ID, and HTTPS public media URL.' : 'Enter at least one platform token; Instagram also needs its account ID.' });
    }
    const provider = new DirectSocialProvider(direct);
    const accounts = await provider.accounts(config.handles);
    const file = path.join(dataDir, 'direct-credentials.json');
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    writeFileSync(`${file}.tmp`, JSON.stringify(direct), { mode: 0o600 }); renameSync(`${file}.tmp`, file);
    store.set('providerMode', 'direct'); store.set('accounts', accounts); store.set('accountsCheckedAt', new Date().toISOString());
    store.set('accountBindings', Object.fromEntries(Object.entries(accounts).filter(([, a]) => a.verified).map(([p, a]) => [p, a.accountId])));
    store.set('connectionError', null); store.set('mode', 'preview');
    store.event('connection', 'Direct platform credentials saved and account handles checked.');
    res.json({ accounts });
  }));
  app.post('/api/mode', wrap(async (req, res) => {
    const mode = req.body.mode;
    if (!['live', 'paused', 'preview'].includes(mode)) return res.status(400).json({ error: 'Invalid mode.' });
    if (mode === 'live') {
      const provider = engine.providerFactory();
      if (!provider) return res.status(409).json({ error: 'Connect the publishing profile first.' });
      const accounts = await engine.verify(provider, new Date());
      if (!config.platforms.some(p => accounts[p]?.verified)) return res.status(409).json({ error: 'Connect and verify at least one @getfasti platform before starting.', accounts });
      store.set('accountBindings', Object.fromEntries(Object.entries(accounts).map(([p,a]) => [p,a.accountId])));
      store.set('connectionError', null);
      // Preview dates are tentative. Start from fresh future slots, not a dormant backlog.
      plan(store, config, new Date(), true);
    }
    store.set('mode', mode); store.event('mode', `Autopilot mode: ${mode}`); res.json({ mode });
  }));
  app.post('/api/posts/:id', (req, res) => {
    const p = store.get('SELECT * FROM posts WHERE id=?', req.params.id);
    if (!p || p.state !== 'planned') return res.status(409).json({ error: 'Only a planned post can be changed.' });
    if (req.body.action === 'cancel') store.run("UPDATE posts SET state='cancelled',edited=1 WHERE id=?", p.id);
    else if (typeof req.body.caption === 'string' && req.body.caption.trim() && req.body.caption.length <= 2200) store.run('UPDATE posts SET caption=?,edited=1 WHERE id=?', req.body.caption.trim(), p.id);
    else return res.status(400).json({ error: 'Caption must contain 1–2,200 characters.' });
    store.event('post-edit', `Updated ${p.id}`); res.json({ ok: true });
  });
  app.post('/api/assets/:id/retire', (req, res) => {
    const a = store.get('SELECT * FROM assets WHERE id=?', req.params.id);
    if (!a) return res.sendStatus(404);
    // Persist one cancelled record per platform so a future library scan cannot reuse it.
    for (const platform of config.platforms) store.run(`INSERT OR IGNORE INTO posts(id,asset_id,platform,caption,scheduled_at,local_day,slot,state,reason,edited) VALUES (?,?,?,?,?,?,?,'cancelled','Marked already used by owner',1)`, `retired-${a.id}-${platform}`, a.id, platform, '', new Date().toISOString(), 'retired', '',);
    store.run("UPDATE posts SET state='cancelled',edited=1 WHERE asset_id=? AND state='planned'", a.id);
    store.event('asset', `Retired ${a.variant} from future publishing.`); res.json({ ok: true });
  });
  app.post('/api/comments/:id', (req, res) => {
    const comment = store.get('SELECT * FROM comments WHERE id=?', req.params.id);
    if (!comment || !['review','ready'].includes(comment.state)) return res.status(409).json({ error: 'Comment cannot be edited.' });
    if (req.body.action === 'dismiss') store.run("UPDATE comments SET state='dismissed' WHERE id=?", comment.id);
    else {
      if (comment.sent_at) return res.status(409).json({ error: 'This reply may already have been sent. Resolve it in the social app to prevent duplicates.' });
      const reply = req.body.reply;
      if (typeof reply !== 'string' || !reply.trim() || reply.length > 500) return res.status(400).json({ error: 'Enter a reply of 1–500 characters.' });
      store.run("UPDATE comments SET reply=?,state='ready',reason='Owner-written reply',error=NULL WHERE id=?", reply.trim(), comment.id);
    }
    res.json({ ok: true });
  });
  app.get('/api/export', (req, res) => {
    const posts = engine.snapshot().posts.filter(p => p.state === 'planned').map(p => ({ ...p, video: store.get('SELECT file FROM assets WHERE id=?', p.asset_id).file }));
    res.attachment('fasti-posting-plan.json').json({ timezone: config.timezone, posts });
  });
  app.use(express.static(path.join(here, 'public')));
  app.use((error, req, res, next) => res.status(400).json({ error: error instanceof SyntaxError ? 'Invalid JSON.' : error.message }));
  return app;
}
export async function main(args = process.argv.slice(2)) {
  const dataDir = path.resolve(process.env.MARKETING_DATA_DIR || path.join(here, 'data'));
  const config = loadConfig(); const store = new Store(path.join(dataDir, 'marketing.sqlite'));
  const providerFactory = () => {
    const directFile = path.join(dataDir, 'direct-credentials.json');
    const useDirect = store.setting('providerMode', process.env.FASTI_DIRECT_SOCIAL === '1' ? 'direct' : 'upload') === 'direct';
    if (useDirect) {
      const direct = existsSync(directFile) ? JSON.parse(readFileSync(directFile, 'utf8')) : {
        instagramAccessToken: process.env.FASTI_INSTAGRAM_ACCESS_TOKEN,
        instagramUserId: process.env.FASTI_INSTAGRAM_USER_ID,
        tiktokAccessToken: process.env.FASTI_TIKTOK_ACCESS_TOKEN,
        tiktokOpenId: process.env.FASTI_TIKTOK_OPEN_ID,
        publicBaseUrl: process.env.FASTI_PUBLIC_MEDIA_BASE_URL,
        instagramApiMode: process.env.FASTI_INSTAGRAM_API_MODE || 'facebook',
        instagramGraphVersion: process.env.FASTI_INSTAGRAM_GRAPH_VERSION || 'v25.0',
      };
      if (!direct.instagramAccessToken && !direct.tiktokAccessToken) return null;
      return new DirectSocialProvider(direct);
    }
    const file = path.join(dataDir, 'credentials.json');
    const credentials = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { apiKey: process.env.UPLOAD_POST_API_KEY, user: process.env.UPLOAD_POST_USER };
    return credentials.apiKey && credentials.user ? new UploadPost(credentials) : null;
  };
  const engine = new Engine(
    store,
    config,
    providerFactory,
    now => createVariant(store, config, root, dataDir, now),
    (asset, post) => prepareAssetWithMusic(asset, post, dataDir, { ...config.music, publicMediaDir: path.join(root, 'web', 'social-media') }),
  );
  if (args[0] === 'create-variant') { console.log(JSON.stringify(await createVariant(store,config,root,dataDir,new Date(),true))); plan(store,config); store.close(); return; }
  if (args[0] === 'scan') { console.log(JSON.stringify(await scanLibrary(store, root, dataDir), null, 2)); store.close(); return; }
  if (args[0] === 'plan') { console.log(JSON.stringify({ created: plan(store, config, new Date(), args.includes('--refresh')) })); store.close(); return; }
  if (args[0] === 'tick') { console.log(JSON.stringify(await engine.tick())); store.close(); return; }
  if (args[0] === 'status') { const state = engine.snapshot(); console.log(JSON.stringify({ mode: state.mode, assets: state.assets.length, planned: state.posts.filter(p => p.state === 'planned').length, accounts: state.accounts, workerError: state.workerError }, null, 2)); store.close(); return; }
  const port = Number(process.env.MARKETING_PORT || 4318);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid port.');
  if (!store.get('SELECT id FROM assets LIMIT 1')) await scanLibrary(store, root, dataDir);
  plan(store, config);
  const app = createApp({ store, engine, config, dataDir, port });
  const server = app.listen(port, '127.0.0.1', () => console.log(`Fasti Growth: http://127.0.0.1:${port} — ${store.setting('mode', 'preview')} mode`));
  server.on('error', error => { console.error(error.message); process.exit(1); });
  let running = false;
  const tick = async () => { if (running) return; running = true; try { await engine.tick(); } finally { running = false; } };
  const timer = setInterval(tick, 60_000); void tick();
  const stop = () => { clearInterval(timer); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 5000).unref(); };
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error.message); process.exitCode = 1; });
