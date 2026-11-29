#!/usr/bin/env node
/* ============================================================
   migrate.js — applies DATABASE/migrations/*.sql in order, once each.

   Headers recognised on the first lines of a migration file:
     -- requires-extension: NAME   skipped (and retried on the next run)
                                   until the extension is enabled in this
                                   database (or is installed on the server
                                   and this role is a superuser, so the
                                   migration can enable it itself)
     -- destructive                a full pg_dump backup is taken first;
                                   the run stops if the backup fails
                                   (override with --skip-backup)
   ============================================================ */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { pool } = require('../models/db');

const DIR = require('../paths').MIGRATIONS_DIR;   // DATABASE/migrations
const skipBackup = process.argv.includes('--skip-backup');

(async () => {
  const client = await pool.connect();
  try {
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      filename text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
    const { rows } = await client.query('SELECT filename FROM schema_migrations');
    const applied = new Set(rows.map(r => r.filename));
    const pending = fs.readdirSync(DIR).filter(f => /^\d+_.+\.sql$/.test(f) && !applied.has(f)).sort()
      .map(file => ({ file, sql: fs.readFileSync(path.join(DIR, file), 'utf8') }));

    // a database that already has tables gets backed up before destructive changes
    const destructive = pending.filter(m => /^--\s*destructive/m.test(m.sql.split('\n').slice(0, 3).join('\n')));
    if (destructive.length && applied.size && !skipBackup) {
      console.log(`Destructive migration(s) pending (${destructive.map(m => m.file).join(', ')}): taking a backup first…`);
      const r = spawnSync(process.execPath, [path.join(__dirname, 'backup.js')], { stdio: 'inherit' });
      if (r.status !== 0) throw new Error('Backup failed, so no migration was applied. Fix the backup (PG_DUMP_PATH in .env) or re-run with --skip-backup.');
    }

    let count = 0;
    for (const { file, sql } of pending) {
      const req = sql.match(/^--\s*requires-extension:\s*(\w+)/m);
      if (req) {
        const { rows: [ext] } = await client.query(
          `SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = $1) AS enabled,
                  EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = $1) AS available,
                  (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS superuser`, [req[1]]);
        // CREATE EXTENSION needs a superuser for untrusted extensions such as PostGIS; the app role usually is not one
        if (!ext.enabled && !(ext.available && ext.superuser)) {
          console.log(`- skipped ${file} (${ext.available
            ? `extension "${req[1]}" is installed on the server but not enabled in this database; a superuser must run: CREATE EXTENSION ${req[1]};`
            : `extension "${req[1]}" is not installed on the server`})`);
          continue;
        }
      }
      process.stdout.write(`- applying ${file} … `);
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file]);
        await client.query('COMMIT');
        console.log('done');
        count++;
      } catch (err) {
        await client.query('ROLLBACK');
        console.log('FAILED');
        throw err;
      }
    }
    console.log(count ? `Applied ${count} migration(s).` : 'Database schema is up to date.');
  } finally {
    client.release();
    await pool.end();
  }
  // keep the separate Admin Demo database on the same schema
  const config = require('../config');
  if (config.demoDatabaseUrl) {
    console.log('Admin Demo database:');
    const r = spawnSync(process.execPath, [__filename, '--skip-backup'], { stdio: 'inherit', env: { ...process.env, DATABASE_URL: config.demoDatabaseUrl, DEMO_DATABASE_URL: '' } });
    if (r.status !== 0) console.error('Migrating the demo database failed (the real database was migrated). Run "npm run demo:setup" to rebuild it.');
  }
})().catch(err => {
  console.error(`Migration error: ${err.message}${err.position ? ` (SQL position ${err.position})` : ''}`);
  process.exit(1);
});
