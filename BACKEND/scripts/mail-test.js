#!/usr/bin/env node
/* ============================================================
   mail-test.js — sends one test email with the current settings.
   Usage: npm run mail:test -- --to you@example.com
   ============================================================ */
const config = require('../config');
const mailer = require('../services/mailer');

const i = process.argv.indexOf('--to');
const to = i > -1 ? process.argv[i + 1] : null;
if (!to || !/^[^@\s]+@[^@\s]+$/.test(to)) { console.error('Usage: npm run mail:test -- --to you@example.com'); process.exit(1); }

(async () => {
  console.log(`Email delivery: ${config.mail.transport}; from: ${config.mail.from}`);
  const r = await mailer.send({
    to,
    subject: 'Lipeño HealthConnect test email',
    text: 'This is a test email from Lipeño HealthConnect. Email delivery is working.',
    html: '<p>This is a test email from Lipeño HealthConnect. Email delivery is working.</p>'
  });
  if (r.ok) console.log(config.mail.transport === 'outbox' ? 'Saved to the outbox (no email service is configured).' : `Sent to ${to}. Check the inbox (and the spam folder).`);
  else { console.error(`Not sent: ${r.error}`); process.exitCode = 1; }
})();
