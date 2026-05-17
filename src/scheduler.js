const cron = require('node-cron');
const config = require('./config');
const logger = require('./logger');
const { runSync } = require('./syncEngine');

function startScheduler() {
  // Delta sync — every 15 minutes by default
  cron.schedule(config.sync.cronDelta, async () => {
    logger.info('Scheduled delta sync triggered');
    await runSync('delta');
  });

  // Full sync — nightly at 3 AM by default
  cron.schedule(config.sync.cronFull, async () => {
    logger.info('Scheduled full sync triggered');
    await runSync('full');
  });

  logger.info('Scheduler started', {
    delta: config.sync.cronDelta,
    full: config.sync.cronFull,
  });
}

module.exports = { startScheduler };
