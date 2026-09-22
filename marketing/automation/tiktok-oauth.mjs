import { existsSync, readFileSync, mkdirSync, writeFileSync, renameSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(here, '.env'), quiet: true });
const dataDir = path.resolve(process.env.MARKETING_DATA_DIR || path.join(here, 'data'));
const redirectUri = process.env.FASTI_TIKTOK_REDIRECT_URI || 'https://getfasti.com/oauth/tiktok/callback';
const clientKey = process.env.FASTI_TIKTOK_CLIENT_KEY;
const clientSecret = process.env.FASTI_TIKTOK_CLIENT_SECRET;
const scopes = ['user.info.basic', 'video.publish'];

if (process.argv[2] === 'url') {
  if (!clientKey) throw new Error('Set FASTI_TIKTOK_CLIENT_KEY first.');
  const state = crypto.randomUUID();
  const u = new URL('https://www.tiktok.com/v2/auth/authorize/');
  u.searchParams.set('client_key', clientKey);
  u.searchParams.set('scope', scopes.join(','));
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('redirect_uri', redirectUri);
  u.searchParams.set('state', state);
  console.log(u.toString());
  console.error(`State (keep private for this run): ${state}`);
  process.exit(0);
}

const code = process.argv[2];
if (!code) throw new Error('Usage: node tiktok-oauth.mjs url | <authorization-code>');
if (!clientKey || !clientSecret) throw new Error('Set FASTI_TIKTOK_CLIENT_KEY and FASTI_TIKTOK_CLIENT_SECRET first.');
const response = await fetch('https://open.tiktokapis.com/v2/oauth/token/', {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ client_key: clientKey, client_secret: clientSecret, code, grant_type: 'authorization_code', redirect_uri: redirectUri }),
});
const payload = await response.json();
if (!response.ok || payload.error) throw new Error(payload.error_description || payload.error || `TikTok token exchange failed (${response.status})`);
const file = path.join(dataDir, 'direct-credentials.json');
const previous = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
const credentials = { ...previous, tiktokAccessToken: payload.access_token, tiktokOpenId: payload.open_id || previous.tiktokOpenId || '' };
mkdirSync(dataDir, { recursive: true, mode: 0o700 });
writeFileSync(`${file}.tmp`, JSON.stringify(credentials), { mode: 0o600 });
renameSync(`${file}.tmp`, file);
console.log(JSON.stringify({ saved: file, openId: credentials.tiktokOpenId, scope: payload.scope, expiresIn: payload.expires_in }, null, 2));
