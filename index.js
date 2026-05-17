require('dotenv').config();
const express = require('express');
const logger = require('./src/logger');
const { startScheduler } = require('./src/scheduler');
const webhookRouter = require('./src/webhook');
const dashboardRouter = require('./src/dashboard');
const { securityHeaders } = require('./src/security');

// Validate config on startup — crashes early with a clear message if .env is missing keys
require('./src/config');

const app = express();
const PORT = process.env.PORT || 3000;

// Apply security headers to every response
app.use(securityHeaders);

// Trust reverse proxy (nginx/Cloudflare) for correct IP detection
app.set('trust proxy', 1);

app.use('/webhook', webhookRouter);
app.use('/dashboard', dashboardRouter);

app.get('/', (req, res) => res.redirect('/dashboard'));

app.listen(PORT, () => {
  logger.info(`Sync service running on port ${PORT}`);
  logger.info(`Dashboard: http://localhost:${PORT}/dashboard`);
  startScheduler();
});
