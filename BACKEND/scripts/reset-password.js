#!/usr/bin/env node
/* ============================================================
   reset-password.js — issues a new temporary password for an
   existing account from the command line (recovery when nobody
   can sign in to the dashboard to use Users > Reset password).

   Usage (from BACKEND):
     npm run admin:reset-password -- --user superadmin
     npm run admin:reset-password -- --user someone@example.com
   The temporary password is printed once. The account must choose
   a new password at its next sign-in. Failed-attempt counters and
   lockouts are cleared, existing sessions are signed out, and an
   activity-log entry is written. Passwords stay bcrypt-hashed.
   ============================================================ */
const bcrypt = require('bcryptjs');
const { pool, tx } = require('../models/db');
const { tempPassword } = require('../routes/admin/users');
const { BCRYPT_COST } = require('../routes/auth');

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, arr) => {
  if (a.startsWith('--')) acc.push([a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : 'true']);
  return acc;
}, []));

(async () => {
  const who = String(args.user || args.email || args.username || '').trim().toLowerCase();
  if (!who) throw new Error('Required: --user <username or email>');
  const password = tempPassword();
  const hash = await bcrypt.hash(password, BCRYPT_COST);
  const user = await tx(async c => {
    const { rows } = await c.query(
      `SELECT id, email, username, account_status, archived_at FROM users WHERE lower(email) = $1 OR lower(username) = $1`, [who]);
    if (!rows[0]) throw new Error(`No account with username or email "${who}".`);
    const u = rows[0];
    if (u.archived_at) throw new Error(`Account "${who}" is archived. Restore it in the dashboard before resetting its password.`);
    // a suspended account stays suspended: a Super Administrator reactivates it in Users
    await c.query(
      `UPDATE users SET password_hash = $2, must_change_password = true, failed_login_attempts = 0, locked_until = NULL,
              password_changed_at = now(), updated_at = now() WHERE id = $1`, [u.id, hash]);
    await c.query(`DELETE FROM session WHERE (sess -> 'user' ->> 'id')::int = $1`, [u.id]);
    await c.query(`INSERT INTO activity_logs (action, entity_type, entity_id, summary) VALUES ('user.reset_password_cli', 'user', $1, $2)`,
      [String(u.id), `Temporary password issued for ${u.email} from the command line`]);
    return u;
  });
  console.log(`Temporary password for ${user.username || user.email} (shown once): ${password}`);
  console.log('Sign in with it; you will be asked to choose a new password.');
  if (user.account_status !== 'active') console.log(`Note: this account is "${user.account_status}" and cannot sign in until it is set to active.`);
  await pool.end();
})().catch(async err => {
  console.error(err.message);
  await pool.end().catch(() => {});
  process.exit(1);
});
