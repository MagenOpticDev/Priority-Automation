const axios = require('axios');
const config = require('./config');
const logger = require('./logger');

function createSiteClient(site) {
  const client = axios.create({
    baseURL: `${site.url}/wp-json/wc/v3`,
    auth: { username: site.consumerKey, password: site.consumerSecret },
    headers: { 'Content-Type': 'application/json' },
    timeout: 30_000,
  });
  return client;
}

const siteClients = Object.fromEntries(
  config.sites.map((site) => [site.name, createSiteClient(site)])
);

async function withRetry(fn, siteName, retries = 4) {
  let delay = 2000;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const status = err.response?.status;
      const isRetryable = !status || status === 429 || status >= 500;
      if (!isRetryable || attempt === retries) throw err;
      logger.warn(`WooCommerce API error on ${siteName}, retrying in ${delay}ms`, { attempt, status });
      await new Promise((r) => setTimeout(r, delay));
      delay *= 2;
    }
  }
}

/**
 * Fetch WooCommerce product ID and current stock for a list of SKUs.
 * Returns a map: { [sku]: { id, variationId, currentQty, type } }
 */
async function fetchProductsBySKUs(siteName, skus) {
  const client = siteClients[siteName];
  const map = {};

  // Fetch in chunks of 50 (WooCommerce per_page max is 100, using 50 to be safe)
  const chunks = [];
  for (let i = 0; i < skus.length; i += 50) chunks.push(skus.slice(i, i + 50));

  for (const chunk of chunks) {
    for (const sku of chunk) {
      try {
        const res = await withRetry(
          () => client.get('/products', { params: { sku, per_page: 5 } }),
          siteName
        );
        const products = res.data;
        if (!products.length) continue;

        const product = products[0];

        if (product.type === 'variable') {
          // For variable products, find the variation matching the SKU
          const varRes = await withRetry(
            () => client.get(`/products/${product.id}/variations`, { params: { sku, per_page: 5 } }),
            siteName
          );
          const variation = varRes.data[0];
          if (variation) {
            map[sku] = {
              id: product.id,
              variationId: variation.id,
              currentQty: variation.stock_quantity,
              type: 'variation',
            };
          }
        } else {
          map[sku] = {
            id: product.id,
            variationId: null,
            currentQty: product.stock_quantity,
            type: 'simple',
          };
        }
      } catch (err) {
        logger.error(`Failed to fetch product for SKU ${sku} on ${siteName}`, { error: err.message });
      }
      await new Promise((r) => setTimeout(r, 150));
    }
  }

  return map;
}

/**
 * Push stock updates to a WooCommerce site using the batch endpoint.
 * updates: Array<{ sku, productId, variationId, newQty }>
 * Returns: Array<{ sku, status, error }>
 */
async function batchUpdateStock(siteName, updates) {
  const client = siteClients[siteName];
  const results = [];

  const simpleUpdates = updates.filter((u) => !u.variationId);
  const variationUpdates = updates.filter((u) => u.variationId);

  // ── Simple products ──────────────────────────────────────────────────────
  const BATCH_SIZE = 100;
  for (let i = 0; i < simpleUpdates.length; i += BATCH_SIZE) {
    const chunk = simpleUpdates.slice(i, i + BATCH_SIZE);
    const payload = {
      update: chunk.map((u) => ({
        id: u.productId,
        stock_quantity: u.newQty,
        manage_stock: true,
        backorders: 'no',
        stock_status: u.newQty > 0 ? 'instock' : 'outofstock',
      })),
    };

    try {
      const res = await withRetry(() => client.post('/products/batch', payload), siteName);
      for (const updated of res.data.update ?? []) {
        const match = chunk.find((u) => u.productId === updated.id);
        results.push({ sku: match?.sku, status: 'ok', error: null });
      }
    } catch (err) {
      logger.error(`Batch update failed on ${siteName}`, { error: err.message });
      for (const u of chunk) results.push({ sku: u.sku, status: 'error', error: err.message });
    }
  }

  // ── Variable product variations ──────────────────────────────────────────
  // Variation batch: group by parent product ID
  const byParent = {};
  for (const u of variationUpdates) {
    if (!byParent[u.productId]) byParent[u.productId] = [];
    byParent[u.productId].push(u);
  }

  for (const [productId, vars] of Object.entries(byParent)) {
    for (let i = 0; i < vars.length; i += BATCH_SIZE) {
      const chunk = vars.slice(i, i + BATCH_SIZE);
      const payload = {
        update: chunk.map((u) => ({
          id: u.variationId,
          stock_quantity: u.newQty,
          manage_stock: true,
          backorders: 'no',
          stock_status: u.newQty > 0 ? 'instock' : 'outofstock',
        })),
      };

      try {
        const res = await withRetry(
          () => client.post(`/products/${productId}/variations/batch`, payload),
          siteName
        );
        for (const updated of res.data.update ?? []) {
          const match = chunk.find((u) => u.variationId === updated.id);
          results.push({ sku: match?.sku, status: 'ok', error: null });
        }
      } catch (err) {
        logger.error(`Variation batch update failed on ${siteName}`, { productId, error: err.message });
        for (const u of chunk) results.push({ sku: u.sku, status: 'error', error: err.message });
      }
    }
  }

  return results;
}

module.exports = { fetchProductsBySKUs, batchUpdateStock };
