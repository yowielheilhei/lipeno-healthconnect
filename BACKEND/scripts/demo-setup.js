#!/usr/bin/env node
/* ============================================================
   demo-setup.js — prepares the Admin Demo database:
     1. applies all migrations to DEMO_DATABASE_URL
     2. fills it with the demo accounts and fictional sample
        facilities (BACKEND/services/demo.js); reference lists are
        copied read-only from the real database
   Safe to re-run at any time: it also resets the demo data.
   The demo database must already exist (a superuser creates it;
   on the development cluster: DATABASE\scripts\dev-db.ps1 demo).
   ============================================================ */
const path = require('path');
const { spawnSync } = require('child_process');
const config = require('../config');

(async () => {
  if (!config.demoDatabaseUrl) throw new Error('DEMO_DATABASE_URL is not set in .env (see .env.example).');
  console.log('1/2 Applying migrations to the demo database …');
  const r = spawnSync(process.execPath, [path.join(__dirname, 'migrate.js'), '--skip-backup'], {
    stdio: 'inherit',
    // run the migration runner against the demo database only
    env: { ...process.env, DATABASE_URL: config.demoDatabaseUrl, DEMO_DATABASE_URL: '' }
  });
  if (r.status !== 0) throw new Error('Migrating the demo database failed.');
  console.log('2/2 Loading demo accounts and sample facilities …');
  const { buildDemoData } = require('../services/demo');
  const s = await buildDemoData();
  console.log(`Demo ready: ${s.facilities} fictional sample facilities, ${s.users} demo accounts. Use "Admin Demo" on the sign-in page.`);
  await require('../models/db').end();
})().catch(async err => {
  console.error(`Demo setup failed: ${err.message}`);
  await require('../models/db').end().catch(() => {});
  process.exit(1);
});
