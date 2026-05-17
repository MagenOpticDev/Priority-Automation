require('dotenv').config();

const required = (key) => {
  if (!process.env[key]) throw new Error(`Missing required environment variable: ${key}`);
  return process.env[key];
};

module.exports = {
  priority: {
    baseUrl: required('PRIORITY_BASE_URL'),
    username: required('PRIORITY_USERNAME'),
    password: required('PRIORITY_PASSWORD'),
    warehouse: process.env.PRIORITY_WAREHOUSE || null,
  },
  sites: [
    {
      name: 'maop',
      label: 'shop.maop.co.il',
      url: required('MAOP_URL'),
      consumerKey: required('MAOP_CONSUMER_KEY'),
      consumerSecret: required('MAOP_CONSUMER_SECRET'),
    },
    {
      name: 'evengear',
      label: 'evengear.co.il',
      url: required('EVENGEAR_URL'),
      consumerKey: required('EVENGEAR_CONSUMER_KEY'),
      consumerSecret: required('EVENGEAR_CONSUMER_SECRET'),
    },
  ],
  sync: {
    safetyBuffer: parseInt(process.env.STOCK_SAFETY_BUFFER ?? '1', 10),
    deltaLookbackMinutes: parseInt(process.env.DELTA_LOOKBACK_MINUTES ?? '20', 10),
    cronDelta: process.env.CRON_DELTA || '*/15 * * * *',
    cronFull: process.env.CRON_FULL || '0 3 * * *',
  },
  server: {
    port: parseInt(process.env.PORT ?? '3000', 10),
    webhookSecret: process.env.WEBHOOK_SECRET || '',
    webhookAllowedIps: process.env.WEBHOOK_ALLOWED_IPS
      ? process.env.WEBHOOK_ALLOWED_IPS.split(',').map((ip) => ip.trim()).filter(Boolean)
      : [],
    dashboardUser: process.env.DASHBOARD_USER || '',
    dashboardPassword: process.env.DASHBOARD_PASSWORD || '',
  },
};
