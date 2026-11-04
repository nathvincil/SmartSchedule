import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { evidence } from './strategy.mjs';
import { scanLibrary } from './library.mjs';
const run = promisify(execFile);
export function pickCreative(store, config, hooks, used, now) {
  const stats = evidence(store, config, now).filter(e => e.type === 'concept' && e.learned);
  const candidates = Object.entries(hooks).flatMap(([concept, items]) => items.map(hook => ({ concept, hook, variant: `experiment-${concept}-${createHash('sha256').update(hook).digest('hex').slice(0,8)}` }))).filter(c => !used[c.variant] && config.captions[c.concept]);
  const score = concept => Math.max(0, ...stats.filter(s => s.value === concept).map(s => s.score));
  const inventory = concept => store.get("SELECT count(*) n FROM assets WHERE concept=? AND available=1 AND id NOT IN (SELECT asset_id FROM posts WHERE state!='planned')", concept).n;
  return candidates.sort((a,b) => score(b.concept)-score(a.concept) || inventory(a.concept)-inventory(b.concept) || a.variant.localeCompare(b.variant))[0];
}
export async function createVariant(store, config, root, dataDir, now = new Date(), force = false) {
  if (!force && (!config.autoCreateVariants || now - Date.parse(store.setting('lastCreativeAttempt', '1970-01-01')) < 24*3600_000)) return null;
  const stats = evidence(store, config, now).filter(e=>e.type==='concept'&&e.learned);
  const remaining = Math.min(...config.platforms.map(p => store.get('SELECT count(*) n FROM assets WHERE available=1 AND id NOT IN (SELECT asset_id FROM posts WHERE platform=?)', p).n));
  if (!force && remaining >= config.planningDays && !stats.length) return null;
  // File-provider reads can fail before the renderer starts (for example an
  // iCloud-evicted manifest). Persist the attempt before any filesystem reads
  // so those failures respect the same daily limit as renderer failures.
  store.set('lastCreativeAttempt',now.toISOString());
  const out = path.join(dataDir,'generated'); const catalogFile = path.join(out,'manifest.json');
  const catalog = existsSync(catalogFile) ? JSON.parse(readFileSync(catalogFile,'utf8')) : { concepts: {} };
  const hooks = JSON.parse(readFileSync(path.join(root,'marketing/automation/hooks.json'),'utf8'));
  const candidate = pickCreative(store,config,hooks,catalog.concepts,now);
  if (!candidate) { store.set('creativeStatus','Hook bank exhausted. Add a fresh recording or new hooks to keep growing the library.'); return null; }
  mkdirSync(out,{recursive:true,mode:0o700});
  const source = path.join(root,'marketing/creator/assets/app-reels',`${candidate.concept}.mp4`);
  if (!existsSync(source)) throw new Error(`Original app recording missing for ${candidate.concept}.`);
  const manifest = { cta:'Explore Fasti at getfasti.com.', concepts: { [candidate.variant]: { sourceId:candidate.concept,hook:candidate.hook } } };
  const jobFile = path.join(out,'render-job.json'); writeFileSync(jobFile,JSON.stringify(manifest));
  store.set('creativeStatus',`Rendering a new ${candidate.concept} hook.`);
  // Argument arrays, fixed renderer, no shell. Rendering stays on this machine.
  try {
    await run(process.execPath,[path.join(root,'marketing/creator/render-reel.mjs'),'--manifest',jobFile,'--out-dir',out,'--id',candidate.variant],{timeout:300_000,maxBuffer:2*1024*1024,env:process.env});
  } catch (error) {
    // execFile.message starts with a long command; the activity log truncates it
    // before stderr. Retain the complete local diagnostic and surface its cause.
    const diagnostic = [error.stderr, error.stdout, error.message].filter(Boolean).join('\n');
    const logFile = path.join(out, 'last-render-error.log');
    writeFileSync(logFile, diagnostic, { mode: 0o600 });
    const detail = String(error.stderr || error.message).trim().slice(-220);
    throw new Error(`Render ${candidate.variant} failed${error.killed ? ' (five-minute timeout)' : ''}: ${detail}. Full diagnostic: ${logFile}`);
  }
  catalog.concepts[candidate.variant] = { ...manifest.concepts[candidate.variant], generatedAt:now.toISOString() };
  writeFileSync(`${catalogFile}.tmp`,JSON.stringify(catalog,null,2)); renameSync(`${catalogFile}.tmp`,catalogFile);
  await scanLibrary(store,root,dataDir);
  store.set('creativeStatus',`Created ${candidate.variant}.`); store.event('creative',`Rendered a fresh hook for ${candidate.concept} from the original app recording.`,now);
  return candidate;
}
