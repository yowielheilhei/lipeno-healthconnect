/* ============================================================
   demo.js — "Admin Demo": passwordless sign-in to a SEPARATE
   demo database with sample data, and a reset button.
     GET  /api/demo/status
     POST /api/demo/login   { role: 'super' | 'admin' }
     POST /api/demo/reset   (demo sessions only)
   A demo session sets req.session.demo; app.js then runs every
   request of that session against the demo database.
   ============================================================ */
const express = require('express');
const db = require('../models/db');
const config = require('../config');
const activity = require('../services/activity');
const { buildDemoData, demoStatus, demoUserEmail } = require('../services/demo');
const { issueCsrfToken, verifyCsrf, requireAuth, requireAdmin } = require('../middleware/auth');
const { HttpError } = require('../services/validate');

const router = express.Router();
const regenerate = req => new Promise((resolve, reject) => req.session.regenerate(e => (e ? reject(e) : resolve())));
const saveSession = req => new Promise((resolve, reject) => req.session.save(e => (e ? reject(e) : resolve())));
const DEMO_SESSION_MS = 2 * 60 * 60 * 1000;

router.get('/status', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ ...(await demoStatus()), active: !!(req.session && req.session.demo) });
});

router.post('/login', verifyCsrf, async (req, res) => {
  const status = await demoStatus();
  if (!status.enabled) throw new HttpError(404, 'The Admin Demo is not enabled on this server.');
  if (!status.ready) throw new HttpError(503, 'The demo database has not been prepared yet. Run "npm run demo:setup" on the server.');
  const role = req.body && req.body.role === 'admin' ? 'admin' : 'super';
  const { rows } = await db.runAs('demo', () => db.query('SELECT id FROM users WHERE email = $1', [demoUserEmail(role)]));
  if (!rows[0]) throw new HttpError(503, 'The demo accounts are missing. Reset the demo data with "npm run demo:setup".');
  await regenerate(req);                                // never reuse a real session for the demo
  req.session.demo = true;
  req.session.user = { id: rows[0].id };
  req.session.cookie.maxAge = DEMO_SESSION_MS;
  const csrfToken = issueCsrfToken(req);
  await saveSession(req);
  await db.runAs('demo', async () => {
    await db.query('UPDATE users SET last_login_at = now() WHERE id = $1', [rows[0].id]);
    await activity.log(req, { action: 'auth.demo_login', entityType: 'user', entityId: rows[0].id, summary: `Admin Demo started (${role === 'admin' ? 'Administrator' : 'Super Administrator'})` });
  });
  res.json({ ok: true, csrfToken, redirect: `${config.adminUrl}/` });
});

/** Restores the sample data for everyone using the demo (demo sessions only) */
router.post('/reset', verifyCsrf, (req, res, next) => {
  if (!req.session || !req.session.demo) return next(new HttpError(403, 'Only available in the Admin Demo.'));
  next();
}, requireAuth, requireAdmin, async (req, res) => {
  const summary = await buildDemoData();
  // the demo accounts are recreated with the same ids, so this session stays signed in
  res.json({ ok: true, message: `Demo data restored: ${summary.facilities} sample facilities, ${summary.users} demo accounts.` });
});

module.exports = router;
module.exports.DEMO_SESSION_MS = DEMO_SESSION_MS;
module.exports.enabled = () => config.demoEnabled;
