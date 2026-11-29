/* ============================================================
   tokens.js — single-use, expiring tokens for email verification,
   email change, invitations, and password resets.
   Only the SHA-256 hash of a token is stored; the raw token exists
   only in the emailed link.
   ============================================================ */
const crypto = require('crypto');
const db = require('../models/db');

const TTL_HOURS = { verify_email: 24, change_email: 24, invitation: 24 * 7, password_reset: 1 };

const hash = t => crypto.createHash('sha256').update(String(t)).digest('hex');
const newToken = () => crypto.randomBytes(32).toString('base64url');

/** Creates an email token (verify_email | change_email | invitation); older unused ones of that purpose are revoked */
async function createEmailToken(userId, purpose, email, client = db) {
  const token = newToken();
  await client.query(`UPDATE email_verification_tokens SET used_at = now() WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL`, [userId, purpose]);
  await client.query(
    `INSERT INTO email_verification_tokens (user_id, purpose, email, token_hash, expires_at)
     VALUES ($1, $2, $3, $4, now() + make_interval(hours => $5))`,
    [userId, purpose, email, hash(token), TTL_HOURS[purpose]]);
  return token;
}

/** Looks up a valid email token without consuming it */
async function peekEmailToken(token, purpose, client = db) {
  if (!token || typeof token !== 'string' || token.length > 200) return null;
  const { rows } = await client.query(
    `SELECT * FROM email_verification_tokens WHERE token_hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > now()`,
    [hash(token), purpose]);
  return rows[0] || null;
}

/** Validates and marks an email token as used (inside the caller's transaction) */
async function consumeEmailToken(token, purposes, client) {
  if (!token || typeof token !== 'string' || token.length > 200) return null;
  const { rows } = await client.query(
    `UPDATE email_verification_tokens SET used_at = now()
      WHERE token_hash = $1 AND purpose = ANY($2) AND used_at IS NULL AND expires_at > now()
      RETURNING *`, [hash(token), purposes]);
  return rows[0] || null;
}

async function createResetToken(userId, ip, client = db) {
  const token = newToken();
  await client.query(`UPDATE password_reset_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL`, [userId]);
  await client.query(
    `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at, requested_ip)
     VALUES ($1, $2, now() + make_interval(hours => $3), NULLIF($4, '')::inet)`,
    [userId, hash(token), TTL_HOURS.password_reset, ip || '']);
  return token;
}

async function consumeResetToken(token, client) {
  if (!token || typeof token !== 'string' || token.length > 200) return null;
  const { rows } = await client.query(
    `UPDATE password_reset_tokens SET used_at = now()
      WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() RETURNING *`, [hash(token)]);
  return rows[0] || null;
}

/** True when a token of this kind was issued to the user within the last `seconds` (simple throttle) */
async function recentlyIssued(table, userId, seconds, purpose = null) {
  const sql = table === 'password_reset_tokens'
    ? `SELECT 1 FROM password_reset_tokens WHERE user_id = $1 AND created_at > now() - make_interval(secs => $2) LIMIT 1`
    : `SELECT 1 FROM email_verification_tokens WHERE user_id = $1 AND created_at > now() - make_interval(secs => $2) AND purpose = $3 LIMIT 1`;
  const { rows } = await db.query(sql, table === 'password_reset_tokens' ? [userId, seconds] : [userId, seconds, purpose]);
  return rows.length > 0;
}

/** Removes expired or used tokens older than 7 days */
async function purge() {
  await db.query(`DELETE FROM email_verification_tokens WHERE (used_at IS NOT NULL OR expires_at < now()) AND created_at < now() - interval '7 days'`);
  await db.query(`DELETE FROM password_reset_tokens WHERE (used_at IS NOT NULL OR expires_at < now()) AND created_at < now() - interval '7 days'`);
}

module.exports = { createEmailToken, peekEmailToken, consumeEmailToken, createResetToken, consumeResetToken, recentlyIssued, purge, hash, TTL_HOURS };
