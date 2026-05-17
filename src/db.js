const Database = require('better-sqlite3');
const path = require('path');
const logger = require('./logger');

const DB_PATH = path.join(__dirname, '..', 'sync.db');
const db = new Database(DB_PATH);

db.exec(`
  CREATE TABLE IF NOT EXISTS sync_state (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sync_log (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id      TEXT    NOT NULL,
    sync_type   TEXT    NOT NULL,
    sku         TEXT    NOT NULL,
    site        TEXT    NOT NULL,
    old_qty     INTEGER,
    new_qty     INTEGER NOT NULL,
    status      TEXT    NOT NULL,
    error       TEXT,
    created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_sync_log_sku  ON sync_log(sku);
  CREATE INDEX IF NOT EXISTS idx_sync_log_run  ON sync_log(run_id);
  CREATE INDEX IF NOT EXISTS idx_sync_log_date ON sync_log(created_at);

  CREATE TABLE IF NOT EXISTS sync_lock (
    id         INTEGER PRIMARY KEY CHECK (id = 1),
    locked_by  TEXT,
    locked_at  TEXT
  );
  INSERT OR IGNORE INTO sync_lock (id) VALUES (1);
`);

// ── State helpers ────────────────────────────────────────────────────────────

function getState(key) {
  const row = db.prepare('SELECT value FROM sync_state WHERE key = ?').get(key);
  return row ? row.value : null;
}

function setState(key, value) {
  db.prepare('INSERT OR REPLACE INTO sync_state (key, value) VALUES (?, ?)').run(key, String(value));
}

// ── Lock helpers ─────────────────────────────────────────────────────────────

function acquireLock(runId) {
  const row = db.prepare('SELECT locked_by, locked_at FROM sync_lock WHERE id = 1').get();
  if (row.locked_by) {
    // Stale lock guard: release if older than 30 minutes
    const lockedAt = new Date(row.locked_at);
    const ageMinutes = (Date.now() - lockedAt.getTime()) / 60_000;
    if (ageMinutes < 30) {
      logger.warn('Sync already running, skipping', { lockedBy: row.locked_by, ageMinutes: ageMinutes.toFixed(1) });
      return false;
    }
    logger.warn('Stale lock detected, releasing', { lockedBy: row.locked_by });
  }
  db.prepare("UPDATE sync_lock SET locked_by = ?, locked_at = datetime('now') WHERE id = 1").run(runId);
  return true;
}

function releaseLock() {
  db.prepare('UPDATE sync_lock SET locked_by = NULL, locked_at = NULL WHERE id = 1').run();
}

// ── Audit log helpers ────────────────────────────────────────────────────────

const insertLog = db.prepare(`
  INSERT INTO sync_log (run_id, sync_type, sku, site, old_qty, new_qty, status, error)
  VALUES (@run_id, @sync_type, @sku, @site, @old_qty, @new_qty, @status, @error)
`);

function logSync(runId, syncType, entries) {
  const insert = db.transaction((rows) => {
    for (const row of rows) insertLog.run({ run_id: runId, sync_type: syncType, ...row });
  });
  insert(entries);
}

function getRecentLogs(limit = 100) {
  return db.prepare('SELECT * FROM sync_log ORDER BY created_at DESC LIMIT ?').all(limit);
}

module.exports = { getState, setState, acquireLock, releaseLock, logSync, getRecentLogs };
