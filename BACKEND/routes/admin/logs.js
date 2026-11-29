/* ============================================================
   admin/logs.js — activity log viewer.
   Super Administrators see every entry; Administrators see their own actions.
   ============================================================ */
const express = require('express');
const db = require('../../models/db');
const v = require('../../services/validate');

const router = express.Router();
const TYPES = ['add', 'edit', 'archive', 'restore', 'delete', 'other'];

router.get('/', async (req, res) => {
  const where = [];
  const params = [];
  const add = (sql, ...vals) => { let s = sql; for (const val of vals) { params.push(val); s = s.replace('?', `$${params.length}`); } where.push(s); };
  if (!req.user.isSuper) add('l.user_id = ?', req.user.id);
  if (req.query.q) {
    const like = `%${String(req.query.q).slice(0, 100).replace(/[%_\\]/g, '\\$&')}%`;
    add('(l.summary ILIKE ? OR l.actor_name ILIKE ? OR l.entity_name ILIKE ? OR l.username ILIKE ?)', like, like, like, like);
  }
  if (req.query.type) add('l.action_type = ?', v.oneOf(req.query.type, 'Action type', TYPES));
  if (req.query.action) add('l.action LIKE ?', `${String(req.query.action).replace(/[%_\\]/g, '\\$&')}%`);
  if (req.query.user && req.user.isSuper) add('l.user_id = ?', v.int(req.query.user, 'User'));
  if (req.query.entity_type) add('l.entity_type = ?', String(req.query.entity_type));
  if (req.query.entity_id) add('l.entity_id = ?', String(req.query.entity_id));
  if (req.query.from) add('l.created_at >= ?::date', v.date(req.query.from, 'From'));
  if (req.query.to) add('l.created_at < (?::date + 1)', v.date(req.query.to, 'To'));
  const page = v.int(req.query.page, 'Page', { min: 1 }) || 1;
  const pageSize = 50;
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [count, rows] = await Promise.all([
    db.query(`SELECT COUNT(*)::int AS n FROM activity_logs l ${whereSql}`, params),
    db.query(`SELECT l.id, l.created_at, l.username, COALESCE(l.actor_name, u.full_name, l.username, 'System') AS actor,
                     l.action, l.action_type, l.entity_type, l.entity_id, l.entity_name, l.summary, l.details, host(l.ip_address) AS ip,
                     EXISTS (SELECT 1 FROM healthcare_facilities f WHERE l.entity_type = 'facility' AND l.entity_id ~ '^[0-9]+$' AND f.id = l.entity_id::int) AS entity_exists
                FROM activity_logs l LEFT JOIN user_display_names u ON u.id = l.user_id
                ${whereSql} ORDER BY l.created_at DESC, l.id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, params)
  ]);
  res.json({ total: count.rows[0].n, page, pageSize, types: TYPES, items: rows.rows });
});

module.exports = router;
