#!/usr/bin/env node
/* ============================================================
   list-accounts.js — prints the accounts in the database that
   DATABASE_URL points to: id, name, username, email, roles,
   status, created and last sign-in. Never prints password
   hashes, tokens, or sessions.

   Usage (from BACKEND):
     npm run admin:list                 administrators only
     npm run admin:list -- --all        every account
   ============================================================ */
const { pool } = require('../models/db');

(async () => {
  const all = process.argv.includes('--all');
  const { rows } = await pool.query(`
    SELECT u.id, u.username, u.email, u.account_status, u.must_change_password, u.created_at, u.last_login_at, u.archived_at,
           NULLIF(trim(concat_ws(' ', p.first_name, NULLIF(p.last_name, '-'))), '') AS name,
           COALESCE((SELECT string_agg(r.name, ', ' ORDER BY r.id) FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id), '') AS roles,
           EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND r.code IN ('super_admin','healthcare_admin')) AS is_admin
      FROM users u LEFT JOIN user_profiles p ON p.user_id = u.id
     ORDER BY u.id`);
  const list = all ? rows : rows.filter(r => r.is_admin);
  const day = d => (d ? new Date(d).toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : 'never');
  console.log(`${list.length} ${all ? 'account(s)' : 'administrator account(s)'}:\n`);
  for (const r of list) {
    const status = r.archived_at ? `archived (${r.account_status})` : r.account_status;
    console.log(`#${r.id}  ${r.name || '(no name)'}  ${r.username ? `@${r.username}  ` : ''}<${r.email}>`);
    console.log(`     role: ${r.roles || '(none)'} · status: ${status}${r.must_change_password ? ' · must change password at next sign-in' : ''}`);
    console.log(`     created: ${day(r.created_at)} · last sign-in: ${day(r.last_login_at)}\n`);
  }
  await pool.end();
})().catch(async err => {
  console.error(err.message);
  await pool.end().catch(() => {});
  process.exit(1);
});
