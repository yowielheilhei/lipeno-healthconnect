/* ============================================================
   admin/settings.js — system configuration (Super Administrator)
   ============================================================ */
const express = require('express');
const db = require('../../models/db');
const config = require('../../config');
const settings = require('../../services/settings');
const spatial = require('../../services/spatial');
const activity = require('../../services/activity');
const { requireSuper } = require('../../middleware/auth');
const { transportName } = require('../../services/mailer');

const router = express.Router();
router.use(requireSuper);

router.get('/', async (req, res) => {
  const { rows } = await db.query(
    `SELECT s.key, s.value, s.description, s.updated_at, u.full_name AS updated_by
       FROM system_settings s LEFT JOIN user_display_names u ON u.id = s.updated_by ORDER BY s.key`);
  const migrations = (await db.query('SELECT filename, applied_at FROM schema_migrations ORDER BY filename')).rows;
  res.json({
    settings: rows,
    system: {
      mailTransport: transportName(),
      publicWebsiteUrl: config.publicWebsiteUrl,
      adminUrl: config.adminUrl,
      apiUrl: config.apiPublicUrl,
      spatialEngine: await spatial.getEngine(),
      sessionTtlMinutes: config.sessionTtlMinutes,
      rememberMeDays: config.rememberMeDays,
      maxUploadMb: Math.round(config.maxUploadBytes / 1048576),
      nodeVersion: process.version,
      migrations
    }
  });
});

router.put('/', async (req, res) => {
  const applied = await settings.update(req.body || {}, req.user.id);
  await activity.log(req, { action: 'settings.update', entityType: 'system_settings', summary: `Updated settings: ${Object.keys(applied).join(', ')}`, details: applied });
  res.json({ ok: true, applied });
});

module.exports = router;
