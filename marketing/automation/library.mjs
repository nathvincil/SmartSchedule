import { readdirSync, readFileSync, existsSync, createReadStream, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';

export async function fileHash(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
export async function scanLibrary(store, root, dataDir = path.join(root, 'marketing/automation/data')) {
  const base = path.join(root, 'marketing/creator');
  const scripts = JSON.parse(readFileSync(path.join(base, 'reel-scripts.json'), 'utf8'));
  const candidates = [];
  for (const [variant, item] of Object.entries(scripts.concepts)) {
    if (!/^[a-z0-9-]+$/.test(variant)) continue;
    const preferred = path.join(base, 'out', `${variant}-reel.mp4`);
    let file = existsSync(preferred) ? preferred : null;
    if (!file && existsSync(path.join(base, 'calendar'))) {
      for (const dir of readdirSync(path.join(base, 'calendar')).sort()) {
        const meta = path.join(base, 'calendar', dir, 'meta.json');
        if (existsSync(meta) && JSON.parse(readFileSync(meta)).concept === variant) {
          const candidate = path.join(base, 'calendar', dir, 'reel.mp4');
          if (existsSync(candidate)) { file = candidate; break; }
        }
      }
    }
    if (file) candidates.push({ variant, concept: item.sourceId || variant, hook: item.hook, file });
  }
  const generatedFile = path.join(dataDir, 'generated/manifest.json');
  if (existsSync(generatedFile)) {
    const generated = JSON.parse(readFileSync(generatedFile, 'utf8'));
    for (const [variant, item] of Object.entries(generated.concepts || {})) {
      if (!/^[a-z0-9-]+$/.test(variant) || !scripts.concepts[item.sourceId]) continue;
      const file = path.join(dataDir, 'generated', `${variant}-reel.mp4`);
      if (existsSync(file)) candidates.push({variant, concept:item.sourceId, hook:item.hook, file});
    }
  }
  const found = []; const errors = [];
  for (const candidate of candidates) {
    try {
      const hash = await fileHash(candidate.file);
      const media = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height', '-of', 'json', candidate.file], { encoding: 'utf8', timeout: 20_000 }));
      const video = media.streams.find(s => s.codec_type === 'video');
      const duration = Number(media.format.duration);
      if (!video || video.width < 360 || video.height <= video.width || !Number.isFinite(duration) || duration < 3 || duration > 180) throw new Error('Requires a vertical video, 3–180 seconds, width ≥360px');
      const thumbnails = path.join(dataDir, 'thumbnails');
      mkdirSync(thumbnails, {recursive:true,mode:0o700});
      const thumbnail = path.join(thumbnails, `${hash.slice(0,24)}.jpg`);
      if (!existsSync(thumbnail)) execFileSync('ffmpeg', ['-hide_banner','-loglevel','error','-y','-ss','1','-i',candidate.file,'-frames:v','1','-vf','scale=270:-2','-q:v','3',thumbnail], {timeout:20000,stdio:'pipe'});
      found.push({ ...candidate, hash, video, duration });
    } catch (error) { errors.push(`${candidate.variant}: ${error.message.split('\n')[0]}`); }
  }
  store.transaction(() => {
    store.run('UPDATE assets SET available=0');
    for (const a of found) {
      // Byte-identical calendar copies share one asset. Changed bytes get a new ID.
      store.run(`INSERT INTO assets(id,concept,variant,hook,file,hash,duration,width,height,available) VALUES (?,?,?,?,?,?,?,?,?,1)
        ON CONFLICT(hash) DO UPDATE SET file=excluded.file,available=1`, a.hash.slice(0, 24), a.concept, a.variant, a.hook, a.file, a.hash, a.duration, a.video.width, a.video.height);
    }
    store.event('library', `Indexed ${found.length} videos; ${errors.length} validation errors.`);
    store.set('libraryErrors', errors);
  });
  return { count: store.get('SELECT count(*) n FROM assets WHERE available=1').n, errors };
}
