/* ============================================================
   db.js — PostgreSQL pool + transaction helper.
   Every query in the app uses parameter placeholders ($1, $2…),
   never string concatenation of user input (SQL injection safe).
   One database (DATABASE_URL) holds all application data.
   ============================================================ */
const { Pool, types } = require('pg');
const config = require('../config');

// Return NUMERIC (lat/lng) as JS numbers and DATE as plain 'YYYY-MM-DD' strings.
types.setTypeParser(1700, v => (v === null ? null : Number(v)));
types.setTypeParser(1082, v => v);

const pool = new Pool({ connectionString: config.databaseUrl, ssl: config.databaseSsl ? { rejectUnauthorized: false } : false, max: 10, idleTimeoutMillis: 30000 });
pool.on('error', err => console.error('[db] idle client error:', err.message));

const query = (text, params) => pool.query(text, params);

/** Runs fn(client) inside BEGIN/COMMIT; rolls back on any error. */
async function tx(fn) {
  const client = await pool.connect();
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

const end = () => pool.end();

module.exports = { pool, query, tx, end };
