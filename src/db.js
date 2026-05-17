// In-memory store for preview/demo — replace with better-sqlite3 in production
const logger = require('./logger');

const state = new Map();
const logs = [];
let lockHolder = null;
let lockAt = null;
let logId = 1;

function getState(key) {
  return state.get(key) ?? null;
}

function setState(key, value) {
  state.set(key, String(value));
}

function acquireLock(runId) {
  if (lockHolder) {
    const ageMinutes = (Date.now() - lockAt) / 60_000;
    if (ageMinutes < 30) {
      logger.warn('Sync already running, skipping', { lockedBy: lockHolder, ageMinutes: ageMinutes.toFixed(1) });
      return false;
    }
    logger.warn('Stale lock detected, releasing', { lockedBy: lockHolder });
  }
  lockHolder = runId;
  lockAt = Date.now();
  return true;
}

function releaseLock() {
  lockHolder = null;
  lockAt = null;
}

function logSync(runId, syncType, entries) {
  for (const entry of entries) {
    logs.push({
      id: logId++,
      run_id: runId,
      sync_type: syncType,
      sku: entry.sku,
      site: entry.site,
      old_qty: entry.old_qty,
      new_qty: entry.new_qty,
      status: entry.status,
      error: entry.error ?? null,
      created_at: new Date().toISOString(),
    });
  }
}

function getRecentLogs(limit = 100) {
  return logs.slice(-limit).reverse();
}

module.exports = { getState, setState, acquireLock, releaseLock, logSync, getRecentLogs };
