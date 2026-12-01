/* ============================================================
   admin/users.js — user and administrator management
   (Super Administrator only): registered users, administrator
   accounts, invitations, role assignment, access requests.
   ============================================================ */
const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('../../models/db');
const v = require('../../services/validate');
const activity = require('../../services/activity');
const tokens = require('../../services/tokens');
const { templates } = require('../../services/mailer');
const { requireSuper } = require('../../middleware/auth');
const { checkPasswordPolicy, BCRYPT_COST } = require('../auth');
const { ROLES, ADMIN_ROLES } = require('../../models/constants');
const { HttpError } = v;

const router = express.Router();
router.use(requireSuper);

/** Readable temporary password: 4 groups of letters/digits, e.g. "k7Qm-2xPa-9TzR-c4Nw" */
function tempPassword() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(16);
  let s = '';
  for (let i = 0; i < 16; i++) s += alphabet[bytes[i] % alphabet.length] + ((i % 4 === 3 && i < 15) ? '-' : '');
  return /\d/.test(s) ? s : s.slice(0, -1) + '7';
}
const unusableHash = () => bcrypt.hashSync(crypto.randomBytes(32).toString('hex'), 4); // placeholder until an invitation is accepted

async function roleRows(codes) {
  const list = [...new Set((Array.isArray(codes) ? codes : [codes]).filter(Boolean))];
  if (!list.length) throw new HttpError(400, 'Select at least one role.');
  const { rows } = await db.query('SELECT id, code, name FROM roles WHERE code = ANY($1)', [list]);
  if (rows.length !== list.length) throw new HttpError(400, 'Unknown role.');
  return rows;
}

async function activeSuperCount(excludeId) {
  const { rows } = await db.query(
    `SELECT COUNT(DISTINCT u.id)::int AS n FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
      WHERE r.code = $1 AND u.account_status = 'active' AND u.archived_at IS NULL AND u.id <> $2`, [ROLES.SUPER, excludeId]);
  return rows[0].n;
}

const NAME_RE = /^[\p{L}][\p{L}\p{M} .'’-]*$/u;
function profileFields(b) {
  return {
    first_name: v.str(b.first_name, 'First name', { required: true, min: 1, max: 60, pattern: NAME_RE, patternMsg: 'Names may contain letters, spaces, apostrophes, periods, and hyphens.' }),
    // "-" marks a migrated single-word name with no last name
    last_name: b.last_name === '-' ? '-' : v.str(b.last_name, 'Last name', { required: true, min: 1, max: 60, pattern: NAME_RE, patternMsg: 'Names may contain letters, spaces, apostrophes, periods, and hyphens.' }),
    position_title: v.str(b.position_title, 'Position', { max: 120 }),
    organization: v.str(b.organization, 'Office / organization', { max: 160 })
  };
}
const usernameField = b => v.str(b.username, 'Username', { min: 3, max: 40, pattern: /^[A-Za-z0-9._-]+$/, patternMsg: 'Username may contain letters, digits, dot, dash, and underscore.' });

async function setRolesAndFacilities(c, userId, roles, facilityIds, actorId) {
  await c.query('DELETE FROM user_roles WHERE user_id = $1', [userId]);
  for (const r of roles) await c.query('INSERT INTO user_roles (user_id, role_id, assigned_by) VALUES ($1,$2,$3)', [userId, r.id, actorId]);
  if (Array.isArray(facilityIds)) {
    await c.query('DELETE FROM administrator_facilities WHERE user_id = $1', [userId]);
    for (const fid of [...new Set(facilityIds.map(Number).filter(Number.isInteger))]) {
      await c.query('INSERT INTO administrator_facilities (user_id, facility_id, assigned_by) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [userId, fid, actorId]);
    }
  }
}

/* ---------- list ---------- */
router.get('/', async (req, res) => {
  const type = v.oneOf(req.query.type, 'Type', ['administrators', 'registered', 'all'], { fallback: 'all' });
  const where = [], params = [];
  const add = (sql, val) => { params.push(val); where.push(sql.replace(/\?/g, `$${params.length}`)); };
  if (req.query.archived !== '1') where.push('u.archived_at IS NULL');
  if (type === 'administrators') where.push(`EXISTS (SELECT 1 FROM user_roles x JOIN roles y ON y.id = x.role_id WHERE x.user_id = u.id AND y.code IN ('super_admin','healthcare_admin'))`);
  if (type === 'registered') where.push(`NOT EXISTS (SELECT 1 FROM user_roles x JOIN roles y ON y.id = x.role_id WHERE x.user_id = u.id AND y.code IN ('super_admin','healthcare_admin'))`);
  if (req.query.status) add('u.account_status = ?', v.oneOf(req.query.status, 'Status', ['pending_verification', 'active', 'suspended', 'invited']));
  if (req.query.role) add('EXISTS (SELECT 1 FROM user_roles x JOIN roles y ON y.id = x.role_id WHERE x.user_id = u.id AND y.code = ?)',
    v.oneOf(req.query.role, 'Role', [ROLES.SUPER, ROLES.HEALTHCARE, ROLES.REGISTERED]));
  if (req.query.q) add(`(u.email ILIKE ? OR u.username ILIKE ? OR p.first_name ILIKE ? OR p.last_name ILIKE ?)`, `%${String(req.query.q).slice(0, 100).replace(/[%_\\]/g, '\\$&')}%`);
  const page = v.int(req.query.page, 'Page', { min: 1 }) || 1;
  const pageSize = 50;
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [count, rows, roles] = await Promise.all([
    db.query(`SELECT COUNT(*)::int AS n FROM users u LEFT JOIN user_profiles p ON p.user_id = u.id ${whereSql}`, params),
    db.query(`
      SELECT u.id, u.username, u.email, u.pending_email, u.account_status, u.must_change_password, u.email_verified_at, u.last_login_at,
             u.locked_until, u.created_at, u.archived_at, p.first_name, p.last_name, p.position_title, p.organization, b.name AS barangay,
             COALESCE((SELECT array_agg(r.code ORDER BY r.id) FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id), '{}') AS roles,
             COALESCE((SELECT json_agg(json_build_object('id', f.id, 'name', f.name, 'code', f.facility_code) ORDER BY f.name)
                         FROM administrator_facilities a JOIN healthcare_facilities f ON f.id = a.facility_id WHERE a.user_id = u.id), '[]') AS facilities,
             (SELECT COUNT(*) FROM user_favorites uf WHERE uf.user_id = u.id)::int AS saved_count
        FROM users u LEFT JOIN user_profiles p ON p.user_id = u.id LEFT JOIN barangays b ON b.id = p.barangay_id
        ${whereSql}
       ORDER BY u.created_at DESC
       LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, params),
    db.query('SELECT code, name, description FROM roles ORDER BY id')
  ]);
  res.json({ total: count.rows[0].n, page, pageSize, items: rows.rows, roles: roles.rows });
});

/* ---------- administrative access requests ---------- */
router.get('/access-requests', async (req, res) => {
  const status = v.oneOf(req.query.status, 'Status', ['pending', 'approved', 'rejected', 'cancelled', 'all'], { fallback: 'pending' });
  const { rows } = await db.query(
    `SELECT r.id, r.organization, r.position_title, r.facility_name, r.reason, r.status, r.review_notes, r.created_at, r.reviewed_at,
            r.facility_id, f.name AS facility, f.facility_code, u.id AS user_id, u.email, n.full_name, rv.full_name AS reviewed_by, ro.name AS requested_role
       FROM admin_access_requests r
       JOIN users u ON u.id = r.user_id
       JOIN user_display_names n ON n.id = u.id
       JOIN roles ro ON ro.id = r.requested_role_id
       LEFT JOIN healthcare_facilities f ON f.id = r.facility_id
       LEFT JOIN user_display_names rv ON rv.id = r.reviewed_by
      ${status === 'all' ? '' : 'WHERE r.status = $1'}
      ORDER BY r.created_at DESC LIMIT 200`, status === 'all' ? [] : [status]);
  res.json({ items: rows });
});

router.post('/access-requests/:id/:decision', async (req, res) => {
  const id = v.idParam(req.params.id);
  const decision = v.oneOf(req.params.decision, 'Decision', ['approve', 'reject'], { required: true });
  const notes = v.str(req.body.notes, 'Notes', { max: 1000, required: decision === 'reject' });
  const facilityIds = Array.isArray(req.body.facility_ids) ? req.body.facility_ids : null;
  const result = await db.tx(async c => {
    const { rows } = await c.query(
      `SELECT r.*, u.email, p.first_name FROM admin_access_requests r JOIN users u ON u.id = r.user_id LEFT JOIN user_profiles p ON p.user_id = u.id
        WHERE r.id = $1 FOR UPDATE OF r`, [id]);
    const r = rows[0];
    if (!r) throw new HttpError(404, 'Request not found.');
    if (r.status !== 'pending') throw new HttpError(400, `This request was already ${r.status}.`);
    await c.query(`UPDATE admin_access_requests SET status = $2, reviewed_by = $3, reviewed_at = now(), review_notes = $4 WHERE id = $1`,
      [id, decision === 'approve' ? 'approved' : 'rejected', req.user.id, notes]);
    if (decision === 'approve') {
      await c.query('INSERT INTO user_roles (user_id, role_id, assigned_by) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [r.user_id, r.requested_role_id, req.user.id]);
      await c.query(`UPDATE user_profiles SET organization = COALESCE(organization, $2), position_title = COALESCE(position_title, $3) WHERE user_id = $1`,
        [r.user_id, r.organization, r.position_title]);
      const ids = facilityIds || (r.facility_id ? [r.facility_id] : []);
      for (const fid of [...new Set(ids.map(Number).filter(Number.isInteger))]) {
        await c.query('INSERT INTO administrator_facilities (user_id, facility_id, assigned_by) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [r.user_id, fid, req.user.id]);
      }
    }
    await activity.log(req, { action: `user.access_${decision === 'approve' ? 'approved' : 'rejected'}`, entityType: 'user', entityId: r.user_id,
      summary: `Administrative access ${decision === 'approve' ? 'approved' : 'rejected'} (${r.organization})` }, c);
    return r;
  });
  await templates.accessDecision(result.email, result.first_name || 'there', decision === 'approve', notes);
  res.json({ ok: true });
});

/* ---------- create / invite administrators ---------- */
router.post('/', async (req, res) => {
  const p = profileFields(req.body);
  const email = v.email(req.body.email, 'Email', { required: true }).toLowerCase();
  const username = usernameField(req.body);
  const roles = await roleRows(req.body.roles);
  let password = req.body.password ? String(req.body.password) : null;
  const generated = !password;
  if (generated) password = tempPassword(); else checkPasswordPolicy(password, { username, email });
  const hash = await bcrypt.hash(password, BCRYPT_COST);
  const user = await db.tx(async c => {
    const { rows } = await c.query(
      `INSERT INTO users (username, email, password_hash, must_change_password, account_status, email_verified_at, created_by)
       VALUES ($1,$2,$3,true,'active',now(),$4) RETURNING id`, [username, email, hash, req.user.id]);
    const id = rows[0].id;
    await c.query('INSERT INTO user_profiles (user_id, first_name, last_name, position_title, organization) VALUES ($1,$2,$3,$4,$5)',
      [id, p.first_name, p.last_name, p.position_title, p.organization]);
    await setRolesAndFacilities(c, id, roles, req.body.facility_ids, req.user.id);
    await activity.log(req, { action: 'user.create', entityType: 'user', entityId: id, summary: `Created account ${email} (${roles.map(r => r.code).join(', ')})` }, c);
    return { id };
  });
  res.status(201).json({ ...user, temporaryPassword: generated ? password : undefined });
});

router.post('/invite', async (req, res) => {
  const p = profileFields(req.body);
  const email = v.email(req.body.email, 'Email', { required: true }).toLowerCase();
  const roles = await roleRows(req.body.roles);
  if (!roles.some(r => ADMIN_ROLES.includes(r.code))) throw new HttpError(400, 'Invitations are for administrator roles.');
  const { id, token } = await db.tx(async c => {
    const { rows } = await c.query(
      `INSERT INTO users (email, password_hash, account_status, created_by) VALUES ($1,$2,'invited',$3) RETURNING id`,
      [email, unusableHash(), req.user.id]);
    const uid = rows[0].id;
    await c.query('INSERT INTO user_profiles (user_id, first_name, last_name, position_title, organization) VALUES ($1,$2,$3,$4,$5)',
      [uid, p.first_name, p.last_name, p.position_title, p.organization]);
    await setRolesAndFacilities(c, uid, roles, req.body.facility_ids, req.user.id);
    const t = await tokens.createEmailToken(uid, 'invitation', email, c);
    await activity.log(req, { action: 'user.invite', entityType: 'user', entityId: uid, summary: `Invited ${email} (${roles.map(r => r.code).join(', ')})` }, c);
    return { id: uid, token: t };
  });
  await templates.invitation(email, p.first_name, roles.map(r => r.name).join(', '), token, req.user.fullName || 'A Super Administrator');
  res.status(201).json({ id, message: `Invitation sent to ${email}. The link is valid for 7 days.` });
});

router.post('/:id/resend-invite', async (req, res) => {
  const id = v.idParam(req.params.id);
  const { rows } = await db.query(
    `SELECT u.email, u.account_status, p.first_name, COALESCE(string_agg(r.name, ', '), '') AS roles FROM users u
       LEFT JOIN user_profiles p ON p.user_id = u.id LEFT JOIN user_roles ur ON ur.user_id = u.id LEFT JOIN roles r ON r.id = ur.role_id
      WHERE u.id = $1 GROUP BY u.id, p.first_name`, [id]);
  if (!rows[0] || rows[0].account_status !== 'invited') throw new HttpError(400, 'This account is not waiting for an invitation.');
  const token = await tokens.createEmailToken(id, 'invitation', rows[0].email);
  await templates.invitation(rows[0].email, rows[0].first_name || 'there', rows[0].roles, token, req.user.fullName || 'A Super Administrator');
  await activity.log(req, { action: 'user.invite_resent', entityType: 'user', entityId: id, summary: `Invitation re-sent to ${rows[0].email}` });
  res.json({ ok: true, message: 'Invitation sent again.' });
});

/* ---------- update ---------- */
router.put('/:id', async (req, res) => {
  const id = v.idParam(req.params.id);
  const p = profileFields(req.body);
  const roles = await roleRows(req.body.roles);
  const { rows: cur } = await db.query('SELECT id, email, username, account_status, archived_at FROM users WHERE id = $1', [id]);
  if (!cur[0] || cur[0].archived_at) throw new HttpError(404, 'Account not found.');
  let status = req.body.account_status === undefined ? cur[0].account_status : v.oneOf(req.body.account_status, 'Account status', ['active', 'suspended', 'pending_verification', 'invited']);
  if (['pending_verification', 'invited'].includes(status) && status !== cur[0].account_status) throw new HttpError(400, 'An account can only be set to active or suspended.');
  const isAdminNow = roles.some(r => ADMIN_ROLES.includes(r.code));
  const email = isAdminNow && req.body.email ? v.email(req.body.email, 'Email', { required: true }).toLowerCase() : cur[0].email;
  const username = isAdminNow ? (usernameField(req.body) ?? cur[0].username) : cur[0].username;
  const losesSuper = !roles.some(r => r.code === ROLES.SUPER) || status !== 'active';
  if (losesSuper && (await activeSuperCount(id)) === 0) throw new HttpError(400, 'At least one active Super Administrator account must remain.');
  if (id === req.user.id && status !== 'active') throw new HttpError(400, 'You cannot suspend your own account.');
  await db.tx(async c => {
    // activating an unverified account means the Super Administrator vouches for the email address
    await c.query(`UPDATE users SET email = $2, username = $3, account_status = $4,
                     email_verified_at = CASE WHEN $4 = 'active' THEN COALESCE(email_verified_at, now()) ELSE email_verified_at END
                   WHERE id = $1`, [id, email, username, status]);
    await c.query(
      `INSERT INTO user_profiles (user_id, first_name, last_name, position_title, organization) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (user_id) DO UPDATE SET first_name = EXCLUDED.first_name, last_name = EXCLUDED.last_name,
         position_title = EXCLUDED.position_title, organization = EXCLUDED.organization`,
      [id, p.first_name, p.last_name, p.position_title, p.organization]);
    await setRolesAndFacilities(c, id, roles, req.body.facility_ids, req.user.id);
    if (status !== 'active') await c.query(`DELETE FROM session WHERE (sess -> 'user' ->> 'id')::int = $1`, [id]);
    await activity.log(req, { action: 'user.update', entityType: 'user', entityId: id, summary: `Updated account ${email}`, details: { roles: roles.map(r => r.code), status } }, c);
  });
  res.json({ ok: true });
});

router.post('/:id/reset-password', async (req, res) => {
  const id = v.idParam(req.params.id);
  const password = tempPassword();
  const hash = await bcrypt.hash(password, BCRYPT_COST);
  const { rows } = await db.query(
    `UPDATE users SET password_hash = $2, must_change_password = true, failed_login_attempts = 0, locked_until = NULL
      WHERE id = $1 AND archived_at IS NULL AND account_status = 'active' RETURNING email`, [id, hash]);
  if (!rows[0]) throw new HttpError(404, 'Active account not found.');
  await db.query(`DELETE FROM session WHERE (sess -> 'user' ->> 'id')::int = $1`, [id]);
  await activity.log(req, { action: 'user.reset_password', entityType: 'user', entityId: id, summary: `Temporary password issued for ${rows[0].email}` });
  res.json({ temporaryPassword: password });
});

router.post('/:id/send-reset', async (req, res) => {
  const id = v.idParam(req.params.id);
  const { rows } = await db.query(`SELECT u.email, p.first_name FROM users u LEFT JOIN user_profiles p ON p.user_id = u.id
                                    WHERE u.id = $1 AND u.archived_at IS NULL AND u.account_status IN ('active','pending_verification')`, [id]);
  if (!rows[0]) throw new HttpError(404, 'Account not found.');
  const token = await tokens.createResetToken(id, (req.ip || '').replace(/^::ffff:/, ''));
  await templates.passwordReset(rows[0].email, rows[0].first_name || 'there', token);
  await activity.log(req, { action: 'user.send_reset', entityType: 'user', entityId: id, summary: `Password reset link sent to ${rows[0].email}` });
  res.json({ ok: true, message: 'A password reset link was emailed to the user.' });
});

router.post('/:id/resend-verification', async (req, res) => {
  const id = v.idParam(req.params.id);
  const { rows } = await db.query(`SELECT u.email, p.first_name FROM users u LEFT JOIN user_profiles p ON p.user_id = u.id
                                    WHERE u.id = $1 AND u.account_status = 'pending_verification'`, [id]);
  if (!rows[0]) throw new HttpError(400, 'This account is not waiting for email verification.');
  const token = await tokens.createEmailToken(id, 'verify_email', rows[0].email);
  await templates.verifyEmail(rows[0].email, rows[0].first_name || 'there', token);
  res.json({ ok: true, message: 'Verification email sent again.' });
});

/** Administrators are archived (kept for the audit trail); registered users are deleted with their personal data */
router.delete('/:id', async (req, res) => {
  const id = v.idParam(req.params.id);
  if (id === req.user.id) throw new HttpError(400, 'You cannot remove your own account.');
  const { rows } = await db.query(
    `SELECT u.email, u.archived_at, EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND r.code IN ('super_admin','healthcare_admin')) AS is_admin
       FROM users u WHERE u.id = $1`, [id]);
  if (!rows[0] || rows[0].archived_at) throw new HttpError(404, 'Account not found.');
  if (rows[0].is_admin) {
    if ((await activeSuperCount(id)) === 0) throw new HttpError(400, 'At least one active Super Administrator account must remain.');
    await db.query(`UPDATE users SET archived_at = now(), account_status = 'suspended' WHERE id = $1`, [id]);
    await db.query(`DELETE FROM session WHERE (sess -> 'user' ->> 'id')::int = $1`, [id]);
    await activity.log(req, { action: 'user.archive', entityType: 'user', entityId: id, summary: `Archived administrator account ${rows[0].email}` });
    return res.json({ ok: true, archived: true });
  }
  await db.tx(async c => {
    await c.query(`DELETE FROM session WHERE (sess -> 'user' ->> 'id')::int = $1`, [id]);
    await c.query('UPDATE activity_logs SET user_id = NULL, username = NULL, ip_address = NULL, user_agent = NULL WHERE user_id = $1', [id]);
    await c.query('DELETE FROM users WHERE id = $1', [id]);
    await activity.log(req, { action: 'user.delete', entityType: 'user', entityId: id, summary: 'Deleted a registered user account' }, c);
  });
  res.json({ ok: true, deleted: true });
});

module.exports = router;
module.exports.tempPassword = tempPassword;
