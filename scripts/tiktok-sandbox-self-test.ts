import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';

process.env.PORT = '0';
process.env.FASTI_TIKTOK_SANDBOX_ONLY = 'true';
process.env.FASTI_TIKTOK_CLIENT_KEY = 'sandbox-test-key';
process.env.FASTI_TIKTOK_CLIENT_SECRET = 'sandbox-test-secret';
process.env.FASTI_TIKTOK_TOKEN_ENCRYPTION_KEY = 'sandbox-test-encryption-key';
const { app } = await import('../server');
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
try {
  const health = await fetch(base + '/api/health');
  assert.equal((await health.json()).environment, 'tiktok-sandbox');
  for (const path of ['/api/ai', '/api/portal/me', '/api/sync', '/api/billing', '/api/internal/jobs']) {
    assert.equal((await fetch(base + path)).status, 404, `${path} must be inaccessible on the review service`);
  }
  const start = await fetch(base + '/api/tiktok-sandbox/oauth/start', { redirect: 'manual' });
  assert.equal(start.status, 302);
  assert.match(start.headers.get('set-cookie')!, /^__session=/);
  assert.match(start.headers.get('set-cookie')!, /Path=\/api\/tiktok-sandbox/);
  assert.match(start.headers.get('set-cookie')!, /SameSite=Lax/);
  const authorize = new URL(start.headers.get('location')!);
  assert.equal(authorize.hostname, 'www.tiktok.com');
  assert.equal(authorize.searchParams.get('client_key'), 'sandbox-test-key');
  assert.match(authorize.searchParams.get('state')!, /^sb_[a-f0-9]{64}$/);
  const callback = await fetch(base + '/api/tiktok/oauth/callback?state=invalid', { redirect: 'manual' });
  assert.equal(new URL(callback.headers.get('location')!).searchParams.get('environment'), 'sandbox');
  const connection = await fetch(base + '/api/tiktok-sandbox/connection');
  assert.equal((await connection.json()).connected, false);
  const publish = await fetch(base + '/api/tiktok/publish', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(publish.status, 401);
  console.log('TikTok sandbox isolation passed: app routes denied, OAuth isolated, unauthenticated posting denied; no TikTok requests.');
} finally {
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
}
