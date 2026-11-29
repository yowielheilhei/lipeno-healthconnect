#!/usr/bin/env node
/* ============================================================
   create-admin.js — creates an administrator account from the
   command line (e.g. to recover access).

   Usage:
     npm run admin:create -- --email jdc@example.com --first Juan --last "Dela Cruz" \
         [--username jdelacruz] [--role super_admin|healthcare_admin]
   A temporary password is printed once; it must be changed at first sign-in.
   ============================================================ */
const bcrypt = require('bcryptjs');
const { pool, tx } = require('../models/db');
const { tempPassword } = require('../routes/admin/users');

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, arr) => {
  if (a.startsWith('--')) acc.push([a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : 'true']);
  return acc;
}, []));

(async () => {
  const { email, first, last, username = null, role = 'healthcare_admin' } = args;
  if (!email || !first || !last) throw new Error('Required: --email, --first, --last [--username] [--role super_admin|healthcare_admin]');
  const password = tempPassword();
  const hash = await bcrypt.hash(password, 12);
  await tx(async c => {
    const { rows: r } = await c.query('SELECT id FROM roles WHERE code = $1', [role]);
    if (!r[0]) throw new Error(`Unknown role ${role}`);
    const { rows } = await c.query(
      `INSERT INTO users (username, email, password_hash, must_change_password, account_status, email_verified_at)
       VALUES ($1,$2,$3,true,'active',now()) RETURNING id`, [username, email.toLowerCase(), hash]);
    await c.query('INSERT INTO user_profiles (user_id, first_name, last_name) VALUES ($1,$2,$3)', [rows[0].id, first, last]);
    await c.query('INSERT INTO user_roles (user_id, role_id) VALUES ($1,$2)', [rows[0].id, r[0].id]);
    await c.query(`INSERT INTO activity_logs (action, entity_type, entity_id, summary) VALUES ('user.create_cli', 'user', $1, $2)`,
      [String(rows[0].id), `Account ${email} (${role}) created from the command line`]);
  });
  console.log(`Account "${email}" created with role ${role}.`);
  console.log(`Temporary password (shown once): ${password}`);
  await pool.end();
})().catch(async err => {
  console.error(err.message);
  await pool.end().catch(() => {});
  process.exit(1);
});
