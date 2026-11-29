/* ============================================================
   auth.js — accounts for residents and administrators:
   registration, email verification, sign-in/out, remember me,
   password reset, profile, email change, account deletion,
   saved facilities, invitations, administrative access requests.
   ============================================================ */
const express = require('express');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const db = require('../models/db');
const config = require('../config');
const v = require('../services/validate');
const activity = require('../services/activity');
const settings = require('../services/settings');
const tokens = require('../services/tokens');
const { templates } = require('../services/mailer');
const { requireAuth, loadUser, issueCsrfToken, verifyCsrf } = require('../middleware/auth');
const { ROLES, POLICY_VERSION } = require('../models/constants');
const { HttpError } = v;

const router = express.Router();

const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 15;
const BCRYPT_COST = 12;
let _dummy = null;
const dummyHash = () => (_dummy = _dummy || bcrypt.hashSync('timing-equaliser-not-a-password', BCRYPT_COST));

const limiter = (windowMin, limit, message) => rateLimit({
  windowMs: windowMin * 60 * 1000, limit, standardHeaders: 'draft-7', legacyHeaders: false,
  skip: () => config.isTest, message: { error: message }
});
const loginLimiter = limiter(15, 20, 'Too many sign-in attempts from this network. Try again in 15 minutes.');
const registerLimiter = limiter(60, 10, 'Too many accounts created from this network. Try again later.');
const emailLimiter = limiter(15, 10, 'Too many requests. Please wait a few minutes and try again.');

/* ---------- validation helpers ---------- */
const NAME_RE = /^[\p{L}][\p{L}\p{M} .'’-]*$/u;
const personName = (val, field) => v.str(val, field, { required: true, min: 1, max: 60, pattern: NAME_RE, patternMsg: `${field} may contain letters, spaces, apostrophes, periods, and hyphens only.` });

/** Password policy: 10–128 characters with letters and digits, not containing the username or email name */
function checkPasswordPolicy(pw, { username, email } = {}) {
  if (typeof pw !== 'string' || pw.length < 10) throw new HttpError(400, 'Password must be at least 10 characters long.');
  if (pw.length > 128) throw new HttpError(400, 'Password must be at most 128 characters long.');
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) throw new HttpError(400, 'Password must contain both letters and numbers.');
  const lower = pw.toLowerCase();
  if (username && username.length >= 3 && lower.includes(String(username).toLowerCase())) throw new HttpError(400, 'Password must not contain your username.');
  const local = email ? String(email).split('@')[0].toLowerCase() : '';
  if (local.length >= 4 && lower.includes(local)) throw new HttpError(400, 'Password must not contain your email address.');
  if (/^(.)\1+$/.test(pw) || /password|123456|qwerty/i.test(pw)) throw new HttpError(400, 'Choose a less predictable password.');
}
function confirmMatches(body) {
  const pw = body.password ?? body.new_password;
  const confirm = body.confirm_password ?? body.confirm;
  if (confirm !== undefined && confirm !== pw) throw new HttpError(400, 'The passwords do not match.');
}
const safeNext = n => (typeof n === 'string' && /^\/(?!\/)[\w\-./?=&#%]*$/.test(n) && !n.startsWith('/api/') ? n : null);
const displayName = u => [u.first_name, u.last_name === '-' ? '' : u.last_name].filter(Boolean).join(' ') || 'there';

async function profileOf(userId, client = db) {
  const { rows } = await client.query(
    `SELECT u.id, u.email, u.username, u.account_status, u.pending_email, p.first_name, p.last_name
       FROM users u LEFT JOIN user_profiles p ON p.user_id = u.id WHERE u.id = $1`, [userId]);
  return rows[0];
}
const regenerate = req => new Promise((resolve, reject) => req.session.regenerate(e => (e ? reject(e) : resolve())));
const saveSession = req => new Promise((resolve, reject) => req.session.save(e => (e ? reject(e) : resolve())));

/* =========================================================
   SESSION
   ========================================================= */
router.get('/csrf', (req, res) => res.json({ csrfToken: issueCsrfToken(req) }));

/** Who is signed in (never 401: guests get user = null) */
router.get('/session', async (req, res) => {
  const user = await loadUser(req);
  const s = await settings.all();
  res.set('Cache-Control', 'no-store');
  res.json({
    user: user ? { id: user.id, fullName: user.fullName, firstName: user.firstName, email: user.email, roles: user.roles, isAdmin: user.isAdmin, mustChangePassword: user.mustChangePassword } : null,
    csrfToken: issueCsrfToken(req),
    registrationEnabled: s.registration_enabled,
    publicNotice: s.public_notice || '',
    demo: !!req.session.demo,                 // this browser is in the Admin Demo (sample data)
    demoEnabled: config.demoEnabled
  });
});

/* =========================================================
   REGISTRATION + EMAIL VERIFICATION
   ========================================================= */
router.post('/register', registerLimiter, verifyCsrf, async (req, res) => {
  const s = await settings.all();
  if (!s.registration_enabled) throw new HttpError(403, 'Account registration is currently closed.');
  const b = req.body;
  const first = personName(b.first_name, 'First name');
  const last = personName(b.last_name, 'Last name');
  const email = v.email(b.email, 'Email address', { required: true }).toLowerCase();
  const password = typeof b.password === 'string' ? b.password : '';
  checkPasswordPolicy(password, { email });
  confirmMatches(b);
  const barangayId = v.int(b.barangay_id, 'Barangay', { min: 1 });
  if (!v.bool(b.accept_terms)) throw new HttpError(400, 'You must accept the Terms of Use and the Privacy Policy to create an account.');
  if (barangayId) {
    const { rows } = await db.query('SELECT 1 FROM barangays WHERE id = $1 AND archived_at IS NULL', [barangayId]);
    if (!rows.length) throw new HttpError(400, 'Choose a barangay from the list.');
  }
  const { rows: dup } = await db.query('SELECT 1 FROM users WHERE lower(email) = $1 OR lower(pending_email) = $1', [email]);
  if (dup.length) throw new HttpError(409, 'An account with this email address already exists. Sign in, or use "Forgot password" to recover it.');

  const requireVerify = s.require_email_verification;
  const hash = await bcrypt.hash(password, BCRYPT_COST);
  const created = await db.tx(async c => {
    const { rows } = await c.query(
      `INSERT INTO users (email, password_hash, account_status, email_verified_at, terms_accepted_at, privacy_accepted_at, policy_version)
       VALUES ($1, $2, $3, $4, now(), now(), $5) RETURNING id`,
      [email, hash, requireVerify ? 'pending_verification' : 'active', requireVerify ? null : new Date(), POLICY_VERSION]);
    const id = rows[0].id;
    await c.query('INSERT INTO user_profiles (user_id, first_name, last_name, barangay_id) VALUES ($1,$2,$3,$4)', [id, first, last, barangayId]);
    await c.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE code = $2`, [id, ROLES.REGISTERED]);
    const token = requireVerify ? await tokens.createEmailToken(id, 'verify_email', email, c) : null;
    await activity.log(req, { action: 'account.register', entityType: 'user', entityId: id, summary: 'Registered user account created' }, c);
    return { id, token };
  });
  if (created.token) await templates.verifyEmail(email, first, created.token);
  res.status(201).json({
    ok: true, requiresVerification: requireVerify, email,
    message: requireVerify ? `We sent a verification link to ${email}. Open it to activate your account.` : 'Your account is ready. You can sign in now.'
  });
});

router.post('/verify-email', emailLimiter, verifyCsrf, async (req, res) => {
  const result = await db.tx(async c => {
    const t = await tokens.consumeEmailToken(req.body.token, ['verify_email', 'change_email'], c);
    if (!t) throw new HttpError(400, 'This verification link is invalid, expired, or was already used. Request a new one.');
    const u = await profileOf(t.user_id, c);
    if (!u) throw new HttpError(400, 'This account no longer exists.');
    if (t.purpose === 'verify_email') {
      if (u.email.toLowerCase() !== t.email.toLowerCase()) throw new HttpError(400, 'This link was issued for a different email address.');
      await c.query(`UPDATE users SET email_verified_at = COALESCE(email_verified_at, now()),
                       account_status = CASE WHEN account_status = 'pending_verification' THEN 'active' ELSE account_status END WHERE id = $1`, [u.id]);
      await activity.log(req, { action: 'account.email_verified', entityType: 'user', entityId: u.id, summary: 'Email address verified' }, c);
      return { purpose: t.purpose, user: u, wasPending: u.account_status === 'pending_verification' };
    }
    if ((u.pending_email || '').toLowerCase() !== t.email.toLowerCase()) throw new HttpError(400, 'This email change was cancelled or replaced by a newer request.');
    const { rows: taken } = await c.query('SELECT 1 FROM users WHERE lower(email) = lower($1) AND id <> $2', [t.email, u.id]);
    if (taken.length) throw new HttpError(409, 'Another account already uses this email address.');
    await c.query('UPDATE users SET email = $2, pending_email = NULL, email_verified_at = now() WHERE id = $1', [u.id, t.email]);
    await activity.log(req, { action: 'account.email_changed', entityType: 'user', entityId: u.id, summary: 'Sign-in email changed' }, c);
    return { purpose: t.purpose, user: u };
  });
  if (result.purpose === 'verify_email' && result.wasPending) await templates.welcome(result.user.email, displayName(result.user));
  res.json({ ok: true, purpose: result.purpose, message: result.purpose === 'change_email' ? 'Your new email address is confirmed.' : 'Your email address is verified. You can now sign in.' });
});

router.post('/resend-verification', emailLimiter, verifyCsrf, async (req, res) => {
  const email = v.email(req.body.email, 'Email address', { required: true }).toLowerCase();
  const generic = { ok: true, message: 'If an unverified account uses this address, a new verification link has been sent.' };
  const { rows } = await db.query(
    `SELECT u.id, u.email, u.account_status, p.first_name FROM users u LEFT JOIN user_profiles p ON p.user_id = u.id WHERE lower(u.email) = $1`, [email]);
  const u = rows[0];
  if (!u || u.account_status !== 'pending_verification') return res.json(generic);
  if (await tokens.recentlyIssued('email_verification_tokens', u.id, 120, 'verify_email')) return res.json(generic);
  const token = await tokens.createEmailToken(u.id, 'verify_email', u.email);
  await templates.verifyEmail(u.email, u.first_name || 'there', token);
  res.json(generic);
});

/* =========================================================
   SIGN IN / OUT
   ========================================================= */
router.post('/login', loginLimiter, verifyCsrf, async (req, res) => {
  const ident = v.str(req.body.email ?? req.body.username, 'Email address', { required: true, max: 254 });
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  if (!password) throw new HttpError(400, 'Password is required.');
  const remember = v.bool(req.body.remember);

  const { rows } = await db.query(
    `SELECT u.id, u.username, u.email, u.password_hash, u.account_status, u.archived_at, u.failed_login_attempts, u.locked_until,
            u.must_change_password, COALESCE(array_agg(r.code) FILTER (WHERE r.code IS NOT NULL), '{}') AS roles
       FROM users u LEFT JOIN user_roles ur ON ur.user_id = u.id LEFT JOIN roles r ON r.id = ur.role_id
      WHERE lower(u.email) = lower($1) OR lower(u.username) = lower($1)
      GROUP BY u.id`, [ident]);
  const u = rows[0];
  const generic = new HttpError(401, 'Incorrect email or password.');
  if (!u || u.archived_at) {
    await bcrypt.compare(password, dummyHash());
    await activity.log(req, { action: 'auth.login_failed', summary: u ? 'Archived account' : 'Unknown account' });
    throw generic;
  }
  if (u.locked_until && new Date(u.locked_until) > new Date()) {
    throw new HttpError(423, `Account temporarily locked after repeated failed sign-ins. Try again after ${new Date(u.locked_until).toLocaleTimeString('en-PH', { timeZone: 'Asia/Manila' })}.`);
  }
  if (!(await bcrypt.compare(password, u.password_hash))) {
    const attempts = u.failed_login_attempts + 1;
    const lock = attempts >= MAX_ATTEMPTS;
    await db.query(`UPDATE users SET failed_login_attempts = $2, locked_until = CASE WHEN $3 THEN now() + make_interval(mins => $4) ELSE locked_until END WHERE id = $1`,
      [u.id, lock ? 0 : attempts, lock, LOCK_MINUTES]);
    await activity.log(req, { action: 'auth.login_failed', entityType: 'user', entityId: u.id, summary: lock ? 'Account locked' : `Wrong password (${attempts})` });
    throw generic;
  }
  // the password is correct: now it is safe to explain why an account cannot sign in
  if (u.account_status === 'pending_verification') {
    const e = new HttpError(403, 'Please verify your email address first. Check your inbox for the verification link, or request a new one.');
    e.details = { code: 'EMAIL_NOT_VERIFIED', email: u.email };
    throw e;
  }
  if (u.account_status === 'suspended') throw new HttpError(403, 'This account is suspended. Contact the system administrator.');
  if (u.account_status === 'invited') throw new HttpError(403, 'Open the invitation email to set your password and activate this account.');

  const isAdmin = u.roles.includes(ROLES.SUPER) || u.roles.includes(ROLES.HEALTHCARE);
  await db.query('UPDATE users SET failed_login_attempts = 0, locked_until = NULL, last_login_at = now() WHERE id = $1', [u.id]);
  await regenerate(req); // new session id at sign-in (prevents session fixation)
  req.session.user = { id: u.id };
  // "remember me" keeps residents signed in; administrator sessions always expire after inactivity
  req.session.cookie.maxAge = remember && !isAdmin ? config.rememberMeDays * 86400000 : config.sessionTtlMinutes * 60000;
  const csrfToken = issueCsrfToken(req);
  await saveSession(req);
  await activity.log(req, { action: 'auth.login', entityType: 'user', entityId: u.id, summary: `${u.username || 'Registered user'} signed in${remember && !isAdmin ? ' (remember me)' : ''}` });
  res.json({
    ok: true, csrfToken, mustChangePassword: u.must_change_password, roles: u.roles, isAdmin,
    redirect: isAdmin ? `${config.adminUrl}/` :(safeNext(req.body.next) || '/profile.html')   // admin app, or a page of the public website
  });
});

router.post('/logout', verifyCsrf, async (req, res) => {
  if (req.session.user) await activity.log(req, { action: 'auth.logout', entityType: 'user', entityId: req.session.user.id, summary: 'Signed out' });
  req.session.destroy(() => {
    res.clearCookie('lhc.sid');
    res.json({ ok: true });
  });
});

/* =========================================================
   PASSWORD RESET
   ========================================================= */
router.post('/forgot-password', emailLimiter, verifyCsrf, async (req, res) => {
  const email = v.email(req.body.email, 'Email address', { required: true }).toLowerCase();
  const generic = { ok: true, message: 'If an account uses this email address, we sent a link to reset the password. It is valid for 1 hour.' };
  const { rows } = await db.query(
    `SELECT u.id, u.email, u.account_status, u.archived_at, p.first_name FROM users u LEFT JOIN user_profiles p ON p.user_id = u.id WHERE lower(u.email) = $1`, [email]);
  const u = rows[0];
  if (!u || u.archived_at || !['active', 'pending_verification'].includes(u.account_status)) return res.json(generic);
  if (await tokens.recentlyIssued('password_reset_tokens', u.id, 120)) return res.json(generic);
  const token = await tokens.createResetToken(u.id, (req.ip || '').replace(/^::ffff:/, ''));
  await templates.passwordReset(u.email, u.first_name || 'there', token);
  await activity.log(req, { action: 'auth.password_reset_requested', entityType: 'user', entityId: u.id, summary: 'Password reset requested' });
  res.json(generic);
});

router.post('/reset-password', emailLimiter, verifyCsrf, async (req, res) => {
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  confirmMatches(req.body);
  const user = await db.tx(async c => {
    const t = await tokens.consumeResetToken(req.body.token, c);
    if (!t) throw new HttpError(400, 'This reset link is invalid, expired, or was already used. Request a new one.');
    const u = await profileOf(t.user_id, c);
    checkPasswordPolicy(password, { username: u.username, email: u.email });
    const hash = await bcrypt.hash(password, BCRYPT_COST);
    // completing a reset proves control of the mailbox, so it also verifies the email address
    await c.query(`UPDATE users SET password_hash = $2, must_change_password = false, password_changed_at = now(),
                     failed_login_attempts = 0, locked_until = NULL,
                     email_verified_at = COALESCE(email_verified_at, now()),
                     account_status = CASE WHEN account_status = 'pending_verification' THEN 'active' ELSE account_status END
                   WHERE id = $1`, [u.id, hash]);
    await c.query(`DELETE FROM session WHERE (sess -> 'user' ->> 'id')::int = $1`, [u.id]);
    await activity.log(req, { action: 'auth.password_reset', entityType: 'user', entityId: u.id, summary: 'Password reset with emailed link' }, c);
    return u;
  });
  await templates.passwordChanged(user.email, displayName(user));
  res.json({ ok: true, message: 'Your password was changed. You can now sign in.' });
});

/* =========================================================
   ADMINISTRATOR INVITATIONS
   ========================================================= */
router.get('/invitation', async (req, res) => {
  const t = await tokens.peekEmailToken(String(req.query.token || ''), 'invitation');
  if (!t) throw new HttpError(400, 'This invitation link is invalid, expired, or was already used. Ask a Super Administrator for a new one.');
  const { rows } = await db.query(
    `SELECT u.email, u.account_status, p.first_name, p.last_name, COALESCE(array_agg(r.name) FILTER (WHERE r.name IS NOT NULL), '{}') AS roles
       FROM users u LEFT JOIN user_profiles p ON p.user_id = u.id LEFT JOIN user_roles ur ON ur.user_id = u.id LEFT JOIN roles r ON r.id = ur.role_id
      WHERE u.id = $1 GROUP BY u.id, p.user_id`, [t.user_id]);
  if (!rows[0] || rows[0].account_status !== 'invited') throw new HttpError(400, 'This invitation was already accepted or cancelled.');
  res.json({ email: rows[0].email, firstName: rows[0].first_name, lastName: rows[0].last_name, roles: rows[0].roles });
});

router.post('/accept-invite', emailLimiter, verifyCsrf, async (req, res) => {
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  confirmMatches(req.body);
  await db.tx(async c => {
    const t = await tokens.consumeEmailToken(req.body.token, ['invitation'], c);
    if (!t) throw new HttpError(400, 'This invitation link is invalid, expired, or was already used.');
    const u = await profileOf(t.user_id, c);
    if (!u || u.account_status !== 'invited') throw new HttpError(400, 'This invitation was already accepted or cancelled.');
    checkPasswordPolicy(password, { username: u.username, email: u.email });
    const hash = await bcrypt.hash(password, BCRYPT_COST);
    await c.query(`UPDATE users SET password_hash = $2, account_status = 'active', email_verified_at = now(), must_change_password = false,
                     password_changed_at = now() WHERE id = $1`, [u.id, hash]);
    await activity.log(req, { action: 'account.invitation_accepted', entityType: 'user', entityId: u.id, summary: 'Administrator invitation accepted' }, c);
  });
  res.json({ ok: true, message: 'Your administrator account is active. Sign in to continue.', redirect: `${config.adminUrl}/` });
});

/* =========================================================
   SIGNED-IN ACCOUNT
   ========================================================= */
router.get('/me', requireAuth, async (req, res) => {
  const [assigned, favs, reqs] = await Promise.all([
    db.query(`SELECT f.id, f.facility_code, f.name FROM administrator_facilities a JOIN healthcare_facilities f ON f.id = a.facility_id
               WHERE a.user_id = $1 ORDER BY f.name`, [req.user.id]),
    db.query('SELECT COUNT(*)::int AS n FROM user_favorites WHERE user_id = $1', [req.user.id]),
    db.query(`SELECT COUNT(*)::int AS n FROM admin_access_requests WHERE user_id = $1 AND status = 'pending'`, [req.user.id])
  ]);
  res.set('Cache-Control', 'no-store');
  res.json({ user: { ...req.user, assignedFacilities: assigned.rows, favoritesCount: favs.rows[0].n, pendingAccessRequest: reqs.rows[0].n > 0 }, csrfToken: issueCsrfToken(req) });
});

router.put('/profile', requireAuth, verifyCsrf, async (req, res) => {
  const first = personName(req.body.first_name, 'First name');
  const last = personName(req.body.last_name, 'Last name');
  const barangayId = v.int(req.body.barangay_id, 'Barangay', { min: 1 });
  if (barangayId) {
    const { rows } = await db.query('SELECT 1 FROM barangays WHERE id = $1 AND archived_at IS NULL', [barangayId]);
    if (!rows.length) throw new HttpError(400, 'Choose a barangay from the list.');
  }
  await db.query(
    `INSERT INTO user_profiles (user_id, first_name, last_name, barangay_id) VALUES ($1,$2,$3,$4)
     ON CONFLICT (user_id) DO UPDATE SET first_name = EXCLUDED.first_name, last_name = EXCLUDED.last_name, barangay_id = EXCLUDED.barangay_id`,
    [req.user.id, first, last, barangayId]);
  await activity.log(req, { action: 'account.profile_updated', entityType: 'user', entityId: req.user.id, summary: 'Profile updated' });
  res.json({ ok: true, message: 'Your profile was saved.' });
});

router.post('/change-password', requireAuth, verifyCsrf, async (req, res) => {
  const current = String(req.body.current_password || '');
  const next = String(req.body.new_password || '');
  confirmMatches(req.body);
  checkPasswordPolicy(next, { username: req.user.username, email: req.user.email });
  const { rows } = await db.query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
  if (!(await bcrypt.compare(current, rows[0].password_hash))) throw new HttpError(400, 'Your current password is incorrect.');
  if (await bcrypt.compare(next, rows[0].password_hash)) throw new HttpError(400, 'Choose a password different from the current one.');
  const hash = await bcrypt.hash(next, BCRYPT_COST);
  await db.query('UPDATE users SET password_hash = $2, must_change_password = false, password_changed_at = now() WHERE id = $1', [req.user.id, hash]);
  await db.query(`DELETE FROM session WHERE sid <> $1 AND (sess -> 'user' ->> 'id')::int = $2`, [req.sessionID, req.user.id]);
  await activity.log(req, { action: 'auth.password_changed', entityType: 'user', entityId: req.user.id, summary: 'Password changed' });
  await templates.passwordChanged(req.user.email, req.user.firstName || 'there');
  res.json({ ok: true, message: 'Password changed. Other signed-in devices were signed out.' });
});

router.post('/change-email', requireAuth, verifyCsrf, emailLimiter, async (req, res) => {
  const email = v.email(req.body.new_email, 'New email address', { required: true }).toLowerCase();
  if (email === req.user.email.toLowerCase()) throw new HttpError(400, 'This is already your email address.');
  const { rows } = await db.query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
  if (!(await bcrypt.compare(String(req.body.password || ''), rows[0].password_hash))) throw new HttpError(400, 'Your password is incorrect.');
  const { rows: taken } = await db.query('SELECT 1 FROM users WHERE (lower(email) = $1 OR lower(pending_email) = $1) AND id <> $2', [email, req.user.id]);
  if (taken.length) throw new HttpError(409, 'Another account already uses this email address.');
  await db.query('UPDATE users SET pending_email = $2 WHERE id = $1', [req.user.id, email]);
  const token = await tokens.createEmailToken(req.user.id, 'change_email', email);
  await templates.changeEmail(email, req.user.firstName || 'there', token);
  await templates.emailChangeRequested(req.user.email, req.user.firstName || 'there', email);
  await activity.log(req, { action: 'account.email_change_requested', entityType: 'user', entityId: req.user.id, summary: 'Email change requested' });
  res.json({ ok: true, message: `We sent a confirmation link to ${email}. Your current address stays active until you confirm.` });
});

router.delete('/account', requireAuth, verifyCsrf, async (req, res) => {
  if (req.user.isAdmin) throw new HttpError(403, 'Administrator accounts are archived by a Super Administrator instead of being deleted.');
  if (String(req.body.confirm || '') !== 'DELETE') throw new HttpError(400, 'Type DELETE to confirm.');
  const { rows } = await db.query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
  if (!(await bcrypt.compare(String(req.body.password || ''), rows[0].password_hash))) throw new HttpError(400, 'Your password is incorrect.');
  await db.tx(async c => {
    await c.query(`DELETE FROM session WHERE (sess -> 'user' ->> 'id')::int = $1 AND sid <> $2`, [req.user.id, req.sessionID]);
    // remove personal data from the user's own log entries (data minimization)
    await c.query('UPDATE activity_logs SET user_id = NULL, username = NULL, ip_address = NULL, user_agent = NULL WHERE user_id = $1', [req.user.id]);
    await c.query('DELETE FROM users WHERE id = $1', [req.user.id]);   // profile, favorites, tokens, requests cascade
    await c.query(`INSERT INTO activity_logs (action, entity_type, summary) VALUES ('account.deleted', 'user', 'A registered user deleted their account')`);
  });
  req.session.destroy(() => { res.clearCookie('lhc.sid'); res.json({ ok: true, message: 'Your account and personal data were deleted.' }); });
});

/* =========================================================
   SAVED FACILITIES
   ========================================================= */
async function listFavorites(userId) {
  const { rows } = await db.query(
    `SELECT f.facility_code AS code, f.name, uf.created_at AS saved_at, c.code AS category_code, c.name AS category_name, c.icon, c.color,
            o.name AS ownership_name, b.name AS barangay_name, l.latitude, l.longitude, f.operational_status
       FROM user_favorites uf
       JOIN healthcare_facilities f ON f.id = uf.facility_id AND f.publication_status = 'published'
       JOIN facility_categories c ON c.id = f.primary_category_id
       LEFT JOIN ownership_types o ON o.id = f.ownership_type_id
       LEFT JOIN facility_locations l ON l.facility_id = f.id
       LEFT JOIN barangays b ON b.id = l.barangay_id
      WHERE uf.user_id = $1 ORDER BY uf.created_at DESC`, [userId]);
  return rows.map(r => ({
    code: r.code, name: r.name, savedAt: r.saved_at, operationalStatus: r.operational_status,
    category: { code: r.category_code, name: r.category_name, icon: r.icon, color: r.color },
    ownership: r.ownership_name, barangay: r.barangay_name, location: r.latitude === null ? null : { lat: r.latitude, lng: r.longitude }
  }));
}

router.get('/favorites', requireAuth, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ favorites: await listFavorites(req.user.id) });
});

router.put('/favorites/:code', requireAuth, verifyCsrf, async (req, res) => {
  const code = String(req.params.code);
  const { rows } = await db.query(`SELECT id FROM healthcare_facilities WHERE facility_code = $1 AND publication_status = 'published'`, [code]);
  if (!rows[0]) throw new HttpError(404, 'Facility not found or not published.');
  const { rows: cnt } = await db.query('SELECT COUNT(*)::int AS n FROM user_favorites WHERE user_id = $1', [req.user.id]);
  if (cnt[0].n >= 500) throw new HttpError(400, 'You can save at most 500 facilities.');
  await db.query('INSERT INTO user_favorites (user_id, facility_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [req.user.id, rows[0].id]);
  res.json({ ok: true, saved: true });
});

router.delete('/favorites/:code', requireAuth, verifyCsrf, async (req, res) => {
  await db.query(`DELETE FROM user_favorites WHERE user_id = $1 AND facility_id = (SELECT id FROM healthcare_facilities WHERE facility_code = $2)`,
    [req.user.id, String(req.params.code)]);
  res.json({ ok: true, saved: false });
});

/** Moves facilities saved on this device before signing in into the account */
router.post('/favorites/merge', requireAuth, verifyCsrf, async (req, res) => {
  const codes = Array.isArray(req.body.codes) ? [...new Set(req.body.codes.map(String).filter(c => /^LHC-\d{5,}$/.test(c)))].slice(0, 200) : [];
  if (codes.length) {
    await db.query(
      `INSERT INTO user_favorites (user_id, facility_id)
       SELECT $1, id FROM healthcare_facilities WHERE facility_code = ANY($2) AND publication_status = 'published'
       ON CONFLICT DO NOTHING`, [req.user.id, codes]);
  }
  res.json({ ok: true, favorites: await listFavorites(req.user.id) });
});

/* =========================================================
   ADMINISTRATIVE ACCESS REQUESTS (registered users)
   ========================================================= */
router.get('/access-requests', requireAuth, async (req, res) => {
  const { rows } = await db.query(
    `SELECT r.id, r.organization, r.position_title, r.facility_name, f.name AS facility, r.reason, r.status, r.review_notes,
            r.created_at, r.reviewed_at
       FROM admin_access_requests r LEFT JOIN healthcare_facilities f ON f.id = r.facility_id
      WHERE r.user_id = $1 ORDER BY r.created_at DESC`, [req.user.id]);
  res.json({ items: rows });
});

router.post('/access-requests', requireAuth, verifyCsrf, async (req, res) => {
  if (req.user.isAdmin) throw new HttpError(400, 'Your account already has administrative access.');
  const b = req.body;
  const organization = v.str(b.organization, 'Office or organization', { required: true, min: 2, max: 160 });
  const position = v.str(b.position_title, 'Position', { required: true, min: 2, max: 120 });
  const reason = v.str(b.reason, 'Reason', { required: true, min: 10, max: 1000 });
  let facilityId = null;
  const facilityName = v.str(b.facility_name, 'Facility', { max: 200 });
  if (b.facility_code) {
    const { rows } = await db.query('SELECT id FROM healthcare_facilities WHERE facility_code = $1 AND archived_at IS NULL', [String(b.facility_code)]);
    if (!rows[0]) throw new HttpError(400, 'Facility ID not found.');
    facilityId = rows[0].id;
  }
  try {
    const { rows } = await db.query(
      `INSERT INTO admin_access_requests (user_id, requested_role_id, organization, position_title, facility_id, facility_name, reason)
       SELECT $1, id, $2, $3, $4, $5, $6 FROM roles WHERE code = $7 RETURNING id`,
      [req.user.id, organization, position, facilityId, facilityName, reason, ROLES.HEALTHCARE]);
    await activity.log(req, { action: 'account.access_requested', entityType: 'access_request', entityId: rows[0].id, summary: `Administrative access requested (${organization})` });
  } catch (e) {
    if (e.code === '23505') throw new HttpError(409, 'You already have a pending request. Wait for a Super Administrator to review it.');
    throw e;
  }
  res.status(201).json({ ok: true, message: 'Request sent. A Super Administrator will review it and notify you by email.' });
});

router.post('/access-requests/:id/cancel', requireAuth, verifyCsrf, async (req, res) => {
  const id = v.idParam(req.params.id);
  const { rowCount } = await db.query(`UPDATE admin_access_requests SET status = 'cancelled' WHERE id = $1 AND user_id = $2 AND status = 'pending'`, [id, req.user.id]);
  if (!rowCount) throw new HttpError(404, 'No pending request to cancel.');
  res.json({ ok: true });
});

module.exports = router;
module.exports.checkPasswordPolicy = checkPasswordPolicy;
module.exports.BCRYPT_COST = BCRYPT_COST;
