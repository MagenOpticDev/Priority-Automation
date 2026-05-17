const axios = require('axios');
const config = require('./config');
const logger = require('./logger');

const client = axios.create({
  baseURL: config.priority.baseUrl,
  auth: {
    username: config.priority.username,
    password: config.priority.password,
  },
  headers: { Accept: 'application/json' },
  timeout: 30_000,
});

async function withRetry(fn, retries = 4) {
  let delay = 2000;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const status = err.response?.status;
      const isRetryable = !status || status === 429 || status >= 500;
      if (!isRetryable || attempt === retries) throw err;
      logger.warn(`Priority API error, retrying in ${delay}ms`, { attempt, status });
      await new Promise((r) => setTimeout(r, delay));
      delay *= 2;
    }
  }
}

/**
 * Fetch inventory from Priority ERP.
 * @param {string|null} sinceIso  - ISO datetime string; if provided, fetches only records updated after this time.
 * @returns {Promise<Array<{sku: string, availableQty: number}>>}
 */
async function fetchInventory(sinceIso = null) {
  const items = [];
  let url = '/WARHSBAL?$select=PARTNAME,TBALANCE,WARHSNAME&$top=1000';

  const filters = [];
  if (config.priority.warehouse) {
    filters.push(`WARHSNAME eq '${config.priority.warehouse}'`);
  }
  if (sinceIso) {
    filters.push(`UDATE gt datetime'${sinceIso}'`);
  }
  if (filters.length) {
    url += `&$filter=${encodeURIComponent(filters.join(' and '))}`;
  }

  // Handle OData pagination via @odata.nextLink
  let nextUrl = url;
  while (nextUrl) {
    const response = await withRetry(() => client.get(nextUrl));
    const data = response.data;

    for (const row of data.value ?? []) {
      if (!row.PARTNAME) continue;
      items.push({
        sku: row.PARTNAME.trim(),
        availableQty: typeof row.TBALANCE === 'number' ? row.TBALANCE : 0,
      });
    }

    // Follow next page if present
    nextUrl = data['@odata.nextLink'] ?? null;
    if (nextUrl) await new Promise((r) => setTimeout(r, 300)); // be gentle
  }

  logger.info(`Fetched ${items.length} items from Priority`, { sinceIso: sinceIso ?? 'full' });
  return items;
}

/**
 * Fetch inventory for specific SKUs only (used after order webhook).
 */
async function fetchInventoryBySKUs(skus) {
  if (!skus.length) return [];

  const chunks = [];
  for (let i = 0; i < skus.length; i += 20) chunks.push(skus.slice(i, i + 20));

  const results = [];
  for (const chunk of chunks) {
    const filter = chunk.map((s) => `PARTNAME eq '${s}'`).join(' or ');
    const url = `/WARHSBAL?$select=PARTNAME,TBALANCE,WARHSNAME&$filter=${encodeURIComponent(filter)}`;
    const response = await withRetry(() => client.get(url));
    for (const row of response.data.value ?? []) {
      results.push({ sku: row.PARTNAME.trim(), availableQty: row.TBALANCE ?? 0 });
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return results;
}

module.exports = { fetchInventory, fetchInventoryBySKUs };
