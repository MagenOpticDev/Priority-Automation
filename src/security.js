const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const helmet = require('helmet');
const config = require('./config');
const logger = require('./logger');

// ── HTTP Security Headers ────────────────────────────────────────────────────
// Adds ~12 headers that block common web attacks (clickjacking, MIME sniffing, etc.)
const securityHeaders = helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'none'"],
      objectSrc: ["'none'"],
    },
  },
});

// ── Rate Limiting ────────────────────────────────────────────────────────────
// Webhook: max 60 requests per minute (generous for WooCommerce, tight for attackers)
const webhookRateLimit = rateLimit({
  windowMs: 60_000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    logger.warn('Webhook rate limit exceeded', { ip: req.ip });
    res.status(429).json({ error: 'Too many requests' });
  },
});

// Dashboard: max 30 requests per minute per IP
const dashboardRateLimit = rateLimit({
  windowMs: 60_000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    logger.warn('Dashboard rate limit exceeded', { ip: req.ip });
    res.status(429).send('Too many requests — slow down.');
  },
});

// ── IP Whitelist for Webhooks ────────────────────────────────────────────────
// Only allow requests from WooCommerce server IPs.
// Set WEBHOOK_ALLOWED_IPS in .env as comma-separated list.
// Leave blank to allow all IPs (less secure but easier to start with).
function ipWhitelist(req, res, next) {
  const allowed = config.server.webhookAllowedIps;
  if (!allowed.length) return next(); // not configured → skip check

  const clientIp = req.ip || req.connection.remoteAddress;
  // Strip IPv6-mapped IPv4 prefix (e.g. ::ffff:1.2.3.4 → 1.2.3.4)
  const normalizedIp = clientIp.replace(/^::ffff:/, '');

  if (allowed.includes(normalizedIp)) return next();

  logger.warn('Webhook blocked: IP not whitelisted', { ip: normalizedIp });
  res.status(403).json({ error: 'Forbidden' });
}

// ── Dashboard Basic Auth ─────────────────────────────────────────────────────
// Protects the dashboard with a username + password prompt in the browser.
function dashboardAuth(req, res, next) {
  const { dashboardUser, dashboardPassword } = config.server;

  // If no credentials configured, skip auth (warn loudly)
  if (!dashboardUser || !dashboardPassword) {
    logger.warn('SECURITY WARNING: Dashboard has no password set. Set DASHBOARD_USER and DASHBOARD_PASSWORD in .env');
    return next();
  }

  const authHeader = req.headers.authorization ?? '';
  if (!authHeader.startsWith('Basic ')) return challenge(res);

  const decoded = Buffer.from(authHeader.slice(6), 'base64').toString('utf8');
  const [user, ...passParts] = decoded.split(':');
  const pass = passParts.join(':'); // support passwords containing ':'

  // Use constant-time comparison to prevent timing attacks
  const userMatch = crypto.timingSafeEqual(Buffer.from(user), Buffer.from(dashboardUser));
  const passMatch = crypto.timingSafeEqual(Buffer.from(pass), Buffer.from(dashboardPassword));

  if (userMatch && passMatch) return next();

  logger.warn('Dashboard login failed', { ip: req.ip, user });
  challenge(res);
}

function challenge(res) {
  res.set('WWW-Authenticate', 'Basic realm="Sync Dashboard", charset="UTF-8"');
  res.status(401).send('Authentication required');
}

// ── Webhook Signature Verification ──────────────────────────────────────────
// Verifies that the incoming webhook was signed by WooCommerce with our shared secret.
// This is the primary authentication mechanism for incoming webhooks.
function verifyWooSignature(req) {
  if (!config.server.webhookSecret) {
    logger.warn('SECURITY WARNING: WEBHOOK_SECRET is not set — skipping signature check');
    return true;
  }
  const signature = req.headers['x-wc-webhook-signature'];
  if (!signature) return false;

  const hmac = crypto.createHmac('sha256', config.server.webhookSecret);
  hmac.update(JSON.stringify(req.body));
  const expected = hmac.digest('base64');

  try {
    return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
  } catch {
    return false; // length mismatch → not equal
  }
}

module.exports = {
  securityHeaders,
  webhookRateLimit,
  dashboardRateLimit,
  ipWhitelist,
  dashboardAuth,
  verifyWooSignature,
};
