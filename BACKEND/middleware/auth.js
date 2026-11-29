/* ============================================================
   auth.js — sessions, role-based authorization, CSRF protection.
   Every permission is enforced here on the server; the front end
   only hides what a role cannot use.
   ============================================================ */
const crypto = require('crypto');
const db = require('../models/db');
const { HttpError } = require('../services/validate');
const { ROLES, ADMIN_ROLES } = require('../models/constants');

/** Loads the signed-in user (fresh from the database on every request) or null */
async function loadUser(req) {
  const sessUser = req.session && req.session.user;
  if (!sessUser) return null;
  const { rows } = await db.query(
    `SELECT u.id, u.username, u.email, u.account_status, u.must_change_password, u.archived_at, u.email_verified_at, u.pending_email,
            u.created_at, u.last_login_at, p.first_name, p.last_name, p.barangay_id, p.position_title, p.organization,
            b.name AS barangay_name,
            COALESCE(array_agg(r.code) FILTER (WHERE r.code IS NOT NULL), '{}') AS roles
       FROM users u
       LEFT JOIN user_profiles p ON p.user_id = u.id
       LEFT JOIN barangays b ON b.id = p.barangay_id
       LEFT JOIN user_roles ur ON ur.user_id = u.id
       LEFT JOIN roles r ON r.id = ur.role_id
      WHERE u.id = $1
      GROUP BY u.id, p.user_id, b.name`, [sessUser.id]);
  const u = rows[0];
  if (!u || u.archived_at || u.account_status !== 'active') return null;
  const isSuper = u.roles.includes(ROLES.SUPER);
  const isHealthcare = u.roles.includes(ROLES.HEALTHCARE);
  return {
    id: u.id, username: u.username, email: u.email, pendingEmail: u.pending_email,
    firstName: u.first_name, lastName: u.last_name, fullName: [u.first_name, u.last_name === '-' ? '' : u.last_name].filter(Boolean).join(' '),
    barangay: u.barangay_id ? { id: u.barangay_id, name: u.barangay_name } : null,
    positionTitle: u.position_title, organization: u.organization,
    roles: u.roles, isSuper, isHealthcare, isAdmin: isSuper || isHealthcare,
    mustChangePassword: u.must_change_password, emailVerifiedAt: u.email_verified_at,
    createdAt: u.created_at, lastLoginAt: u.last_login_at,
    demo: db.isDemo()   // signed in through "Admin Demo": everything happens in the demo database
  };
}

/** Any signed-in, active account */
async function requireAuth(req, res, next) {
  if (!req.session || !req.session.user) return next(new HttpError(401, 'Please sign in.'));
  const user = await loadUser(req);
  if (!user) {
    req.session.destroy(() => {});
    return next(new HttpError(401, 'Your session has ended or the account is no longer active. Please sign in again.'));
  }
  req.user = user;
  // administrators with a temporary password can only use the account endpoints until they change it
  if (user.mustChangePassword && !req.originalUrl.startsWith('/api/auth/')) {
    return next(new HttpError(403, 'You must change your password before continuing.'));
  }
  next();
}

const requireRole = (...roles) => (req, res, next) => {
  if (!req.user) return next(new HttpError(401, 'Please sign in.'));
  if (!roles.some(r => req.user.roles.includes(r))) return next(new HttpError(403, 'You do not have permission to perform this action.'));
  next();
};
const requireSuper = requireRole(ROLES.SUPER);
const requireAdmin = requireRole(...ADMIN_ROLES);

/** Healthcare administrators may only touch facilities assigned to them (or that they created). */
async function canEditFacility(user, facilityId) {
  if (user.isSuper) return true;
  if (!user.isHealthcare) return false;
  const { rows } = await db.query(
    `SELECT 1 FROM healthcare_facilities f
      WHERE f.id = $1 AND (f.created_by = $2 OR EXISTS (
            SELECT 1 FROM administrator_facilities a WHERE a.facility_id = f.id AND a.user_id = $2))`,
    [facilityId, user.id]);
  return rows.length > 0;
}
async function assertCanEditFacility(user, facilityId) {
  if (!(await canEditFacility(user, facilityId))) throw new HttpError(403, 'This facility is not assigned to your account.');
}

/* ---------- CSRF: synchronizer token bound to the session ---------- */
function issueCsrfToken(req) {
  if (!req.session.csrfToken) req.session.csrfToken = crypto.randomBytes(32).toString('hex');
  return req.session.csrfToken;
}
function verifyCsrf(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const sent = req.get('x-csrf-token') || '';
  const expected = req.session && req.session.csrfToken;
  if (!expected || sent.length !== expected.length ||
      !crypto.timingSafeEqual(Buffer.from(sent), Buffer.from(expected))) {
    return next(new HttpError(403, 'Security token missing or expired. Reload the page and try again.'));
  }
  next();
}

module.exports = { loadUser, requireAuth, requireRole, requireSuper, requireAdmin, canEditFacility, assertCanEditFacility, issueCsrfToken, verifyCsrf };
