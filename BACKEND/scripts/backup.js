#!/usr/bin/env node
/* ============================================================
   backup.js — full database backup with pg_dump (custom format)
   into backups/lipeno-healthconnect-YYYYMMDD-HHMM.dump

   Restore:  pg_restore --clean --if-exists -d <DATABASE_URL> <file>
   Schedule it with Windows Task Scheduler (daily) for routine backups.
   ============================================================ */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const config = require('../config');

const dir = path.join(__dirname, '..', 'backups');
fs.mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 13);
const file = path.join(dir, `lipeno-healthconnect-${stamp}.dump`);

const url = new URL(config.databaseUrl);
const env = { ...process.env, PGPASSWORD: decodeURIComponent(url.password) };
const args = ['--format=custom', '--no-owner', '--file', file,
  '--host', url.hostname, '--port', url.port || '5432', '--username', decodeURIComponent(url.username), url.pathname.slice(1)];

const r = spawnSync(config.pgDumpPath, args, { env, stdio: 'inherit' });
if (r.error) {
  console.error(`Could not run pg_dump (${r.error.message}). Set PG_DUMP_PATH in .env.`);
  process.exit(1);
}
if (r.status !== 0) process.exit(r.status);
console.log(`Backup written to ${file} (${(fs.statSync(file).size / 1024).toFixed(0)} KB)`);

// keep the 30 most recent backups
const old = fs.readdirSync(dir).filter(f => f.endsWith('.dump')).sort().reverse().slice(30);
old.forEach(f => fs.rmSync(path.join(dir, f)));
