const express = require('express');
const db = require('./db');
const { runSync } = require('./syncEngine');
const logger = require('./logger');
const { dashboardRateLimit, dashboardAuth } = require('./security');

const router = express.Router();

router.use(dashboardRateLimit);
router.use(dashboardAuth);

// Simple HTML dashboard — no frontend framework needed
router.get('/', (req, res) => {
  const logs = db.getRecentLogs(200);
  const lastSync = db.getState('last_sync_at') ?? 'Never';

  const rows = logs.map((l) => `
    <tr class="${l.status === 'error' ? 'error' : ''}">
      <td>${l.created_at}</td>
      <td>${l.sync_type}</td>
      <td>${l.site}</td>
      <td>${l.sku}</td>
      <td>${l.old_qty ?? '?'} → ${l.new_qty}</td>
      <td>${l.status}</td>
      <td>${l.error ?? ''}</td>
    </tr>`).join('');

  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Priority → WooCommerce Sync Dashboard</title>
  <style>
    body { font-family: sans-serif; margin: 2rem; background: #f5f5f5; }
    h1 { color: #333; }
    .meta { background: #fff; padding: 1rem; border-radius: 8px; margin-bottom: 1rem; box-shadow: 0 1px 3px rgba(0,0,0,.1); }
    table { width: 100%; border-collapse: collapse; background: #fff; border-radius: 8px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,.1); }
    th { background: #2c3e50; color: #fff; padding: .6rem 1rem; text-align: left; font-size: .85rem; }
    td { padding: .5rem 1rem; border-bottom: 1px solid #eee; font-size: .85rem; }
    tr.error td { background: #fff0f0; color: #c0392b; }
    .btn { display: inline-block; margin: .5rem .25rem; padding: .5rem 1.2rem; background: #2980b9; color: #fff; border: none; border-radius: 4px; cursor: pointer; text-decoration: none; font-size: .9rem; }
    .btn.green { background: #27ae60; }
  </style>
</head>
<body>
  <h1>Priority ERP → WooCommerce Sync</h1>
  <div class="meta">
    <strong>Last sync:</strong> ${lastSync}<br>
    <a class="btn green" href="/dashboard/trigger/delta">Run Delta Sync Now</a>
    <a class="btn" href="/dashboard/trigger/full">Run Full Sync Now</a>
    <a class="btn" href="/dashboard">Refresh</a>
  </div>
  <table>
    <thead><tr>
      <th>Time</th><th>Type</th><th>Site</th><th>SKU</th><th>Status Change</th><th>Result</th><th>Error</th>
    </tr></thead>
    <tbody>${rows || '<tr><td colspan="7" style="text-align:center;padding:2rem">No sync records yet</td></tr>'}</tbody>
  </table>
</body>
</html>`);
});

router.get('/trigger/:type', async (req, res) => {
  const type = req.params.type;
  if (!['full', 'delta'].includes(type)) return res.redirect('/dashboard');
  logger.info(`Manual ${type} sync triggered from dashboard`);
  setImmediate(() => runSync(type));
  res.redirect('/dashboard');
});

module.exports = router;
