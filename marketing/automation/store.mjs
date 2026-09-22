import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, chmodSync } from 'node:fs';
import path from 'node:path';

export class Store {
  constructor(filename) {
    if (filename !== ':memory:') mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(filename);
    if (filename !== ':memory:') chmodSync(filename, 0o600);
    this.db.exec(`
      PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS assets (
        id TEXT PRIMARY KEY, concept TEXT NOT NULL, variant TEXT NOT NULL, hook TEXT NOT NULL,
        file TEXT NOT NULL, hash TEXT UNIQUE NOT NULL, duration REAL NOT NULL,
        width INTEGER NOT NULL, height INTEGER NOT NULL, available INTEGER NOT NULL DEFAULT 1
      );
      CREATE TABLE IF NOT EXISTS posts (
        id TEXT PRIMARY KEY, asset_id TEXT NOT NULL REFERENCES assets(id), platform TEXT NOT NULL,
        caption TEXT NOT NULL, scheduled_at TEXT NOT NULL, local_day TEXT NOT NULL, slot TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'planned', reason TEXT NOT NULL,
        request_id TEXT, remote_id TEXT, remote_url TEXT, submitted_at TEXT, published_at TEXT,
        checked_at TEXT, metrics_at TEXT, comments_at TEXT, comment_cursor TEXT,
        error TEXT, attempts INTEGER NOT NULL DEFAULT 0, edited INTEGER NOT NULL DEFAULT 0,
        UNIQUE(asset_id, platform)
      );
      CREATE TABLE IF NOT EXISTS metrics (
        post_id TEXT PRIMARY KEY REFERENCES posts(id), fetched_at TEXT NOT NULL,
        views REAL, likes REAL, comments REAL, shares REAL, saves REAL, raw TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS metric_history (
        id INTEGER PRIMARY KEY, post_id TEXT NOT NULL REFERENCES posts(id), fetched_at TEXT NOT NULL, raw TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS comments (
        id TEXT PRIMARY KEY, post_id TEXT NOT NULL REFERENCES posts(id), remote_id TEXT NOT NULL,
        author TEXT NOT NULL, text TEXT NOT NULL, created_at TEXT, received_at TEXT NOT NULL,
        state TEXT NOT NULL, reason TEXT NOT NULL, reply TEXT, sent_at TEXT, reply_id TEXT, error TEXT
      );
      CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, at TEXT NOT NULL, kind TEXT NOT NULL, message TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS locks (name TEXT PRIMARY KEY, owner TEXT NOT NULL, expires INTEGER NOT NULL);
    `);
  }
  all(sql, ...args) { return this.db.prepare(sql).all(...args); }
  get(sql, ...args) { return this.db.prepare(sql).get(...args); }
  run(sql, ...args) { return this.db.prepare(sql).run(...args); }
  setting(key, fallback = null) { const row = this.get('SELECT value FROM settings WHERE key=?', key); return row ? JSON.parse(row.value) : fallback; }
  set(key, value) { this.run('INSERT INTO settings VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, JSON.stringify(value)); }
  event(kind, message, now = new Date()) { this.run('INSERT INTO events(at,kind,message) VALUES (?,?,?)', now.toISOString(), kind, message); }
  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try { const value = fn(); this.db.exec('COMMIT'); return value; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  lock(owner, now = Date.now()) {
    return this.run(`INSERT INTO locks VALUES ('worker',?,?) ON CONFLICT(name) DO UPDATE SET owner=excluded.owner,expires=excluded.expires WHERE locks.expires<?`, owner, now + 300_000, now).changes === 1;
  }
  renew(owner) { this.run("UPDATE locks SET expires=? WHERE name='worker' AND owner=?", Date.now() + 300_000, owner); }
  unlock(owner) { this.run("DELETE FROM locks WHERE name='worker' AND owner=?", owner); }
  close() { this.db.close(); }
}
