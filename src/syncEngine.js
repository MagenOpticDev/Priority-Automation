const { randomUUID } = require('crypto');
const config = require('./config');
const logger = require('./logger');
const db = require('./db');
const { fetchInventory, fetchInventoryBySKUs } = require('./priorityClient');
const { fetchProductsBySKUs, batchUpdateStock } = require('./wooClient');

/**
 * Core sync function.
 * @param {'full'|'delta'|'reactive'} syncType
 * @param {string[]|null} skuFilter  - If provided, only sync these SKUs (reactive mode).
 */
async function runSync(syncType, skuFilter = null) {
  const runId = randomUUID();
  logger.info(`Starting ${syncType} sync`, { runId });

  if (!db.acquireLock(runId)) return;

  try {
    // ── 1. Fetch from Priority ─────────────────────────────────────────────
    let priorityItems;
    if (skuFilter && skuFilter.length) {
      priorityItems = await fetchInventoryBySKUs(skuFilter);
    } else {
      const sinceIso = syncType === 'delta' ? getDeltaCutoff() : null;
      priorityItems = await fetchInventory(sinceIso);
    }

    if (!priorityItems.length) {
      logger.info('No inventory changes found in Priority', { runId, syncType });
      db.setState('last_sync_at', new Date().toISOString());
      return;
    }

    const skus = priorityItems.map((i) => i.sku);
    logger.info(`Processing ${skus.length} SKUs across ${config.sites.length} sites`, { runId });

    // ── 2. Sync each site ──────────────────────────────────────────────────
    for (const site of config.sites) {
      await syncToSite(site, priorityItems, skus, runId, syncType);
    }

    // ── 3. Persist last-sync timestamp ─────────────────────────────────────
    db.setState('last_sync_at', new Date().toISOString());
    logger.info(`Sync complete`, { runId, syncType, skuCount: skus.length });
  } catch (err) {
    logger.error('Sync run failed', { runId, syncType, error: err.message, stack: err.stack });
  } finally {
    db.releaseLock();
  }
}

async function syncToSite(site, priorityItems, skus, runId, syncType) {
  logger.info(`Syncing to ${site.label}`, { runId });

  // ── Lookup WooCommerce product IDs for all SKUs ──────────────────────────
  let wooMap;
  try {
    wooMap = await fetchProductsBySKUs(site.name, skus);
  } catch (err) {
    logger.error(`Failed to fetch products from ${site.label}`, { error: err.message });
    return;
  }

  const unknownSkus = skus.filter((s) => !wooMap[s]);
  if (unknownSkus.length) {
    logger.warn(`SKUs not found on ${site.label} — skipping`, { count: unknownSkus.length, sample: unknownSkus.slice(0, 5) });
  }

  // ── Build update list ────────────────────────────────────────────────────
  const updates = [];
  const logEntries = [];

  for (const item of priorityItems) {
    const wooProduct = wooMap[item.sku];
    if (!wooProduct) continue;

    const newStatus = item.availableQty > 0 ? 'instock' : 'outofstock';

    // Skip if status hasn't changed (avoid unnecessary API calls)
    if (wooProduct.currentStatus === newStatus) continue;

    updates.push({
      sku: item.sku,
      productId: wooProduct.id,
      variationId: wooProduct.variationId,
      newStatus,
    });

    logEntries.push({
      sku: item.sku,
      site: site.name,
      old_qty: wooProduct.currentStatus,
      new_qty: newStatus,
      status: 'pending',
      error: null,
    });
  }

  if (!updates.length) {
    logger.info(`No stock changes needed on ${site.label}`, { runId });
    return;
  }

  logger.info(`Pushing ${updates.length} stock updates to ${site.label}`, { runId });

  // ── Push updates in batch ────────────────────────────────────────────────
  const results = await batchUpdateStock(site.name, updates);

  // ── Map results back to log entries ─────────────────────────────────────
  const finalLogEntries = logEntries.map((entry) => {
    const result = results.find((r) => r.sku === entry.sku);
    return {
      ...entry,
      status: result?.status ?? 'unknown',
      error: result?.error ?? null,
    };
  });

  db.logSync(runId, syncType, finalLogEntries);

  const ok = finalLogEntries.filter((e) => e.status === 'ok').length;
  const errors = finalLogEntries.filter((e) => e.status === 'error').length;
  logger.info(`${site.label} sync done`, { runId, ok, errors });
}

function getDeltaCutoff() {
  const lastSync = db.getState('last_sync_at');
  if (lastSync) return lastSync;
  // Fallback: look back by configured minutes
  const cutoff = new Date(Date.now() - config.sync.deltaLookbackMinutes * 60_000);
  return cutoff.toISOString();
}

module.exports = { runSync };
