/* ============================================================
   admin/dashboard.js — statistics computed from live records
   ============================================================ */
const express = require('express');
const db = require('../../models/db');
const settings = require('../../services/settings');

const router = express.Router();

router.get('/', async (req, res) => {
  const s = await settings.all();
  const stale = s.stale_after_days;
  const [totals, byStatus, byCategory, byOwnership, byBarangay, recent, needsUpdate, svc, locs, mine, added, activity] = await Promise.all([
    db.query(`
      SELECT
        COUNT(*) FILTER (WHERE f.archived_at IS NULL)::int                                     AS total,
        COUNT(*) FILTER (WHERE f.archived_at IS NULL AND o.code = 'public')::int               AS public,
        COUNT(*) FILTER (WHERE f.archived_at IS NULL AND o.code = 'private')::int              AS private,
        COUNT(*) FILTER (WHERE f.archived_at IS NULL AND f.ownership_type_id IS NULL)::int     AS ownership_unknown,
        COUNT(*) FILTER (WHERE f.publication_status = 'published')::int                        AS published,
        COUNT(*) FILTER (WHERE f.publication_status IN ('verified', 'published'))::int         AS verified,
        COUNT(*) FILTER (WHERE f.publication_status = 'pending_verification')::int             AS pending,
        COUNT(*) FILTER (WHERE f.publication_status = 'draft')::int                            AS drafts,
        COUNT(*) FILTER (WHERE f.archived_at IS NULL AND f.operational_status = 'temporarily_closed')::int AS temporarily_closed,
        COUNT(*) FILTER (WHERE f.archived_at IS NULL AND f.operational_status = 'operational')::int AS active,
        COUNT(*) FILTER (WHERE f.archived_at IS NULL AND f.operational_status IN ('temporarily_closed', 'permanently_closed'))::int AS inactive,
        COUNT(*) FILTER (WHERE f.archived_at IS NULL AND f.operational_status = 'unknown')::int AS operational_unknown,
        COUNT(*) FILTER (WHERE f.archived_at IS NOT NULL)::int                                 AS archived,
        COUNT(*) FILTER (WHERE f.archived_at IS NULL AND f.updated_at > now() - interval '7 days')::int     AS recently_updated,
        COUNT(*) FILTER (WHERE f.archived_at IS NULL AND l.latitude IS NULL)::int              AS unlocated,
        COUNT(*) FILTER (WHERE f.archived_at IS NULL AND (f.publication_status = 'requires_update'
              OR (f.publication_status = 'published' AND f.last_verified_at < current_date - $1::int)))::int AS needs_update,
        COUNT(DISTINCT l.barangay_id) FILTER (WHERE f.archived_at IS NULL AND l.latitude IS NOT NULL)::int AS mapped_barangays,
        (SELECT COUNT(*) FROM barangays WHERE archived_at IS NULL)::int                         AS total_barangays,
        (SELECT COUNT(*) FROM facility_categories WHERE archived_at IS NULL AND is_active)::int AS categories,
        (SELECT COUNT(*) FROM healthcare_services WHERE archived_at IS NULL AND service_status = 'active')::int AS services,
        (SELECT COUNT(*) FROM service_categories WHERE archived_at IS NULL)::int                AS service_categories,
        (SELECT COUNT(DISTINCT u.id) FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
          WHERE r.code = 'registered_user' AND u.archived_at IS NULL)::int                      AS registered_users,
        (SELECT COUNT(DISTINCT u.id) FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
          WHERE r.code IN ('super_admin', 'healthcare_admin') AND u.archived_at IS NULL)::int   AS admin_accounts,
        (SELECT COUNT(*) FROM admin_access_requests WHERE status = 'pending')::int              AS pending_access_requests,
        (SELECT COUNT(*) FROM user_favorites)::int                                              AS saved_facilities
      FROM healthcare_facilities f
      LEFT JOIN ownership_types o ON o.id = f.ownership_type_id
      LEFT JOIN facility_locations l ON l.facility_id = f.id`, [stale]),
    db.query(`SELECT publication_status AS key, COUNT(*)::int AS count FROM healthcare_facilities GROUP BY 1`),
    db.query(`SELECT c.name AS label, COUNT(f.id) FILTER (WHERE f.archived_at IS NULL)::int AS total,
                     COUNT(f.id) FILTER (WHERE f.publication_status = 'published')::int AS published
                FROM facility_categories c LEFT JOIN healthcare_facilities f ON f.primary_category_id = c.id
               WHERE c.archived_at IS NULL GROUP BY c.id HAVING COUNT(f.id) > 0 ORDER BY total DESC, c.sort_order`),
    db.query(`SELECT COALESCE(o.name, 'Not yet verified') AS label, COUNT(*)::int AS count
                FROM healthcare_facilities f LEFT JOIN ownership_types o ON o.id = f.ownership_type_id
               WHERE f.archived_at IS NULL GROUP BY o.id, o.name ORDER BY count DESC`),
    db.query(`SELECT COALESCE(b.name, 'Barangay not set') AS label, COUNT(*)::int AS count
                FROM healthcare_facilities f LEFT JOIN facility_locations l ON l.facility_id = f.id LEFT JOIN barangays b ON b.id = l.barangay_id
               WHERE f.archived_at IS NULL GROUP BY b.name ORDER BY count DESC LIMIT 12`),
    db.query(`SELECT f.id, f.facility_code, f.name, f.publication_status, f.updated_at, u.full_name AS updated_by
                FROM healthcare_facilities f LEFT JOIN user_display_names u ON u.id = f.updated_by
               ORDER BY f.updated_at DESC LIMIT 8`),
    db.query(`SELECT f.id, f.facility_code, f.name, f.publication_status, f.last_verified_at,
                     CASE WHEN f.publication_status = 'requires_update' THEN 'Marked as requiring update'
                          ELSE 'Last verified more than ' || $1::int::text || ' days ago' END AS reason
                FROM healthcare_facilities f
               WHERE f.archived_at IS NULL AND (f.publication_status = 'requires_update'
                     OR (f.publication_status = 'published' AND f.last_verified_at < current_date - $1::int))
               ORDER BY f.last_verified_at NULLS FIRST LIMIT 10`, [stale]),
    db.query(`SELECT fs.availability_status AS key, COUNT(*)::int AS count
                FROM facility_services fs JOIN healthcare_facilities f ON f.id = fs.facility_id
               WHERE f.archived_at IS NULL GROUP BY 1`),
    db.query(`SELECT CASE WHEN l.latitude IS NULL THEN 'missing' ELSE l.verification_status END AS key, COUNT(*)::int AS count
                FROM facility_locations l JOIN healthcare_facilities f ON f.id = l.facility_id
               WHERE f.archived_at IS NULL GROUP BY 1`),
    req.user.isSuper ? Promise.resolve({ rows: [] }) : db.query(
      `SELECT f.id, f.facility_code, f.name, f.publication_status, f.updated_at
         FROM healthcare_facilities f
        WHERE f.archived_at IS NULL AND (f.created_by = $1 OR EXISTS (SELECT 1 FROM administrator_facilities a WHERE a.facility_id = f.id AND a.user_id = $1))
        ORDER BY f.name`, [req.user.id]),
    db.query(`SELECT f.id, f.facility_code, f.name, f.publication_status, f.created_at, u.full_name AS created_by
                FROM healthcare_facilities f LEFT JOIN user_display_names u ON u.id = f.created_by
               WHERE f.archived_at IS NULL ORDER BY f.created_at DESC, f.id DESC LIMIT 6`),
    // recent administrative activity: everything for Super Administrators, own actions for Administrators
    db.query(`SELECT a.id, a.action, a.summary, a.created_at, a.entity_type, a.entity_id, COALESCE(a.actor_name, u.full_name, a.username, 'System') AS actor
                FROM activity_logs a LEFT JOIN user_display_names u ON u.id = a.user_id
               WHERE a.action NOT LIKE 'auth.%' AND ($1::boolean OR a.user_id = $2)
               ORDER BY a.created_at DESC, a.id DESC LIMIT 10`, [req.user.isSuper, req.user.id])
  ]);
  res.json({
    totals: totals.rows[0],
    byStatus: Object.fromEntries(byStatus.rows.map(r => [r.key, r.count])),
    byCategory: byCategory.rows,
    byOwnership: byOwnership.rows,
    byBarangay: byBarangay.rows,
    serviceAvailability: Object.fromEntries(svc.rows.map(r => [r.key, r.count])),
    locationStatus: Object.fromEntries(locs.rows.map(r => [r.key, r.count])),
    recent: recent.rows,
    needsUpdate: needsUpdate.rows,
    myFacilities: mine.rows,
    recentlyAdded: added.rows,
    recentActivity: activity.rows,
    staleAfterDays: stale
  });
});

/** Items that need attention, for the header's notification menu (Administrators: only their facilities) */
router.get('/notifications', async (req, res) => {
  const mine = req.user.isSuper ? '' : `AND (f.created_by = $1 OR EXISTS (SELECT 1 FROM administrator_facilities a WHERE a.facility_id = f.id AND a.user_id = $1))`;
  const params = req.user.isSuper ? [] : [req.user.id];
  const stale = await settings.get('stale_after_days');
  const { rows: [c] } = await db.query(`
    SELECT COUNT(*) FILTER (WHERE f.publication_status = 'pending_verification')::int AS pending,
           COUNT(*) FILTER (WHERE f.publication_status = 'requires_update' OR (f.publication_status = 'published' AND f.last_verified_at < current_date - ${Number(stale)}))::int AS needs_update,
           COUNT(*) FILTER (WHERE l.verification_status = 'requires_correction' AND l.latitude IS NOT NULL)::int AS corrections,
           COUNT(*) FILTER (WHERE l.latitude IS NULL)::int AS unlocated
      FROM healthcare_facilities f LEFT JOIN facility_locations l ON l.facility_id = f.id
     WHERE f.archived_at IS NULL ${mine}`, params);
  const requests = req.user.isSuper ? (await db.query(`SELECT COUNT(*)::int AS n FROM admin_access_requests WHERE status = 'pending'`)).rows[0].n : 0;
  const items = [
    { key: 'pending', count: c.pending, label: 'facilities waiting for verification', href: '#/verification', icon: 'badge-check' },
    { key: 'requests', count: requests, label: 'administrative access requests', href: '#/access-requests', icon: 'mail-plus' },
    { key: 'needs_update', count: c.needs_update, label: 'facilities needing an information update', href: '#/facilities?stale=1', icon: 'refresh-cw' },
    { key: 'corrections', count: c.corrections, label: 'locations marked for correction', href: '#/coordinates?issue=requires_correction', icon: 'map-pin' },
    { key: 'unlocated', count: c.unlocated, label: 'facilities without coordinates', href: '#/coordinates?issue=missing', icon: 'map-pin-off' }
  ].filter(i => i.count > 0);
  res.set('Cache-Control', 'no-store');
  res.json({ total: items.reduce((s, i) => s + (i.key === 'unlocated' ? 0 : i.count), 0), items });
});

module.exports = router;
