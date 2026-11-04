import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../store.mjs';
import { createVariant } from '../creative.mjs';
import { loadConfig } from '../server.mjs';

test('unreadable creative manifest is throttled before filesystem reads, without losing it', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'fasti-creative-'));
  const store = new Store(':memory:');
  const config = { ...loadConfig(), autoCreateVariants: true };
  const now = new Date('2026-11-04T17:00:00Z');
  try {
    mkdirSync(path.join(dir, 'generated'));
    const manifest = path.join(dir, 'generated', 'manifest.json');
    writeFileSync(manifest, 'incomplete manifest');
    await assert.rejects(createVariant(store, config, dir, dir, now), SyntaxError);
    assert.equal(store.setting('lastCreativeAttempt'), now.toISOString());
    assert.equal(await createVariant(store, config, dir, dir, new Date(+now + 60_000)), null);
    // The next day's attempt and an explicit owner retry must still report the
    // damaged manifest, rather than replacing the history with an empty catalog.
    await assert.rejects(createVariant(store, config, dir, dir, new Date(+now + 86400_000)), SyntaxError);
    await assert.rejects(createVariant(store, config, dir, dir, now, true), SyntaxError);
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});
