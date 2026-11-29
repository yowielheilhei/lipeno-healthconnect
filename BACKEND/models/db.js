/* ============================================================
   db.js — PostgreSQL pools + transaction helper.
   Every query in the app uses parameter placeholders ($1, $2…),
   never string concatenation of user input (SQL injection safe).

   Two databases:
     main  the real data (DATABASE_URL)
     demo  a separate database with sample data (DEMO_DATABASE_URL)
   A request from an "Admin Demo" session runs inside runAs('demo'),
   and query()/tx() then use the demo pool for everything that
   request does (AsyncLocalStorage carries the choice across await).
   Demo sessions therefore cannot read or change the real records.
   ============================================================ */
const { AsyncLocalStorage } = require('async_hooks');
const { Pool, types } = require('pg');
const config = require('../config');

// Return NUMERIC (lat/lng) as JS numbers and DATE as plain 'YYYY-MM-DD' strings.
types.setTypeParser(1700, v => (v === null ? null : Number(v)));
types.setTypeParser(1082, v => v);

function makePool(connectionString, label) {
  const p = new Pool({ connectionString, ssl: config.databaseSsl ? { rejectUnauthorized: false } : false, max: 10, idleTimeoutMillis: 30000 });
  p.on('error', err => console.error(`[db:${label}] idle client error:`, err.message));
  return p;
}

const pool = makePool(config.databaseUrl, 'main');
let demoPool = null;
function getDemoPool() {
  if (!config.demoDatabaseUrl) return null;
  if (!demoPool) demoPool = makePool(config.demoDatabaseUrl, 'demo');
  return demoPool;
}

const als = new AsyncLocalStorage();
const isDemo = () => als.getStore() === 'demo';
const contextKey = () => (isDemo() ? 'demo' : 'main');
function current() {
  if (!isDemo()) return pool;
  const p = getDemoPool();
  if (!p) throw new Error('Demo mode is not configured (DEMO_DATABASE_URL).');
  return p;
}
/** Runs fn with every query going to the 'demo' or 'main' database */
const runAs = (ctx, fn) => als.run(ctx, fn);

const query = (text, params) => current().query(text, params);

/** Runs fn(client) inside BEGIN/COMMIT; rolls back on any error. */
async function tx(fn) {
  const client = await current().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function end() {
  await pool.end();
  if (demoPool) await demoPool.end();
}

module.exports = { pool, query, tx, end, isDemo, contextKey, runAs, getDemoPool };
