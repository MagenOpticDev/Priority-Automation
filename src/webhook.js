const express = require('express');
const crypto = require('crypto');
const config = require('./config');
const logger = require('./logger');
const { runSync } = require('./syncEngine');

const router = express.Router();

function verifyWooSignature(req) {
  if (!config.server.webhookSecret) return true; // skip if not configured
  const signature = req.headers['x-wc-webhook-signature'];
  if (!signature) return false;
  const hmac = crypto.createHmac('sha256', config.server.webhookSecret);
  hmac.update(JSON.stringify(req.body));
  const expected = hmac.digest('base64');
  return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}

// POST /webhook/order-created
// WooCommerce sends this when a new order is placed on either site.
router.post('/order-created', express.json(), async (req, res) => {
  if (!verifyWooSignature(req)) {
    logger.warn('Webhook signature mismatch — rejecting');
    return res.status(401).json({ error: 'Invalid signature' });
  }

  // Acknowledge immediately so WooCommerce doesn't retry
  res.status(200).json({ received: true });

  try {
    const order = req.body;
    const skus = (order.line_items ?? [])
      .map((item) => item.sku)
      .filter(Boolean);

    if (!skus.length) return;

    logger.info('Order webhook received — triggering reactive sync', {
      orderId: order.id,
      skus,
    });

    // Run reactive sync in background (don't await in request handler)
    setImmediate(() => runSync('reactive', skus));
  } catch (err) {
    logger.error('Webhook processing error', { error: err.message });
  }
});

// GET /webhook/health — simple health check endpoint
router.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
  });
});

module.exports = router;
