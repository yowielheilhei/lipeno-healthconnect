/* ============================================================
   index.js — starts the HTTP server
   ============================================================ */
const app = require('./app');
const config = require('./config');
const db = require('./models/db');
const spatial = require('./services/spatial');
const tokens = require('./services/tokens');
const { demoStatus } = require('./services/demo');

const server = app.listen(config.port, async () => {
  console.log(`Lipeño HealthConnect API listening on port ${config.port} (${config.apiPublicUrl})`);
  console.log(`  Public website:  ${config.publicWebsiteUrl}  (PUBLIC_WEBSITE app)`);
  console.log(`  Admin dashboard: ${config.adminUrl}  (ADMIN app)`);
  console.log(`  CORS origins:    ${config.corsOrigins.join(', ') || '(none)'}`);
  try {
    console.log(`  Spatial engine:  ${await spatial.getEngine()}`);
  } catch { /* database not reachable yet */ }
  console.log(`  Email delivery:  ${config.mail.transport}${config.mail.transport === 'outbox' ? ` (saved to ${config.mail.outboxDir}; set SMTP_HOST to send real email)` : ''}`);
  if (config.isProd && config.mail.transport !== 'smtp') console.warn('  WARNING: SMTP is not configured, so verification and password-reset emails are not delivered.');
  const demo = await demoStatus();
  console.log(`  Admin Demo:      ${!demo.enabled ? 'off (set DEMO_DATABASE_URL to enable)' : demo.ready ? 'on (separate demo database)' : 'enabled, but the demo database is not prepared: run npm run demo:setup'}`);
});

// remove expired or used tokens every 6 hours
const purgeTimer = setInterval(() => tokens.purge().catch(() => {}), 6 * 3600 * 1000);
purgeTimer.unref();

function shutdown() {
  server.close(() => db.end().finally(() => process.exit(0)));
  setTimeout(() => process.exit(1), 8000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
