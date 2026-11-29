/* ============================================================
   admin/catalog.js — reference data managed from the dashboard:
   facility categories, ownership types, service categories,
   healthcare services (+ search keywords), barangays (+ boundary
   upload), health districts, information sources.
   New or edited entries appear in the public filters immediately.
   ============================================================ */
const express = require('express');
const multer = require('multer');
const db = require('../../models/db');
const v = require('../../services/validate');
const geo = require('../../services/geo');
const activity = require('../../services/activity');
const { requireSuper } = require('../../middleware/auth');
const { SOURCE_TYPES } = require('../../models/constants');
const { HttpError } = v;

const router = express.Router();

// Lucide icon names (https://lucide.dev/icons), e.g. "hospital", "flask-conical"; emoji are not accepted
const ICON_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const icon = (val, { required = false, fallback = null } = {}) =>
  v.str(val, 'Icon', { required, max: 40, pattern: ICON_RE, patternMsg: 'Icon must be a Lucide icon name such as "hospital" or "flask-conical" (see lucide.dev/icons).' }) || fallback;

const ENTITIES = {
  'facility-categories': {
    table: 'facility_categories', label: 'Facility category', order: 'sort_order, name',
    fields: b => ({
      code: v.code(b.code, 'Code', { required: true }),
      name: v.str(b.name, 'Name', { required: true, min: 2, max: 80 }),
      description: v.str(b.description, 'Description', { max: 500 }),
      icon: icon(b.icon, { required: true }),
      color: v.color(b.color, 'Marker color') || '#687076',
      sort_order: v.int(b.sort_order, 'Sort order', { min: 0, max: 32000 }) ?? 100,
      is_active: b.is_active === undefined ? true : v.bool(b.is_active)
    }),
    usage: `SELECT (SELECT COUNT(*) FROM healthcare_facilities WHERE primary_category_id = $1 AND archived_at IS NULL)
                 + (SELECT COUNT(*) FROM facility_category_assignments WHERE category_id = $1)`
  },
  'ownership-types': {
    table: 'ownership_types', label: 'Ownership type', order: 'sort_order, name',
    fields: b => ({
      code: v.code(b.code, 'Code', { required: true }),
      name: v.str(b.name, 'Name', { required: true, min: 2, max: 80 }),
      description: v.str(b.description, 'Description', { max: 500 }),
      color: v.color(b.color, 'Color') || '#687076',
      sort_order: v.int(b.sort_order, 'Sort order', { min: 0, max: 32000 }) ?? 100
    }),
    usage: `SELECT COUNT(*) FROM healthcare_facilities WHERE ownership_type_id = $1 AND archived_at IS NULL`
  },
  'service-categories': {
    table: 'service_categories', label: 'Service category', order: 'sort_order, name',
    fields: b => ({
      code: v.code(b.code, 'Code', { required: true }),
      name: v.str(b.name, 'Name', { required: true, min: 2, max: 80 }),
      description: v.str(b.description, 'Description', { max: 500 }),
      icon: icon(b.icon, { fallback: 'list' }),
      sort_order: v.int(b.sort_order, 'Sort order', { min: 0, max: 32000 }) ?? 100
    }),
    usage: `SELECT COUNT(*) FROM healthcare_services WHERE service_category_id = $1 AND archived_at IS NULL`
  },
  services: {
    table: 'healthcare_services', label: 'Healthcare service', order: 'service_category_id, sort_order, name',
    extraSelect: `COALESCE((SELECT array_agg(k.keyword ORDER BY k.keyword) FROM service_keywords k WHERE k.service_id = t.id), '{}') AS synonyms,
                  (SELECT COUNT(*) FROM facility_services fs WHERE fs.service_id = t.id AND fs.verification_status = 'verified')::int AS verified_count`,
    fields: b => ({
      code: v.code(b.code, 'Code', { required: true, max: 60 }),
      name: v.str(b.name, 'Name', { required: true, min: 2, max: 120 }),
      service_category_id: v.int(b.service_category_id, 'Service category', { required: true, min: 1 }),
      description: v.str(b.description, 'Description', { max: 1000 }),
      icon: icon(b.icon),
      sort_order: v.int(b.sort_order, 'Sort order', { min: 0, max: 32000 }) ?? 100,
      service_status: v.oneOf(b.service_status, 'Status', ['active', 'inactive'], { fallback: b.is_active === false || b.is_active === 'false' ? 'inactive' : 'active' })
    }),
    extra: b => ({ keywords: v.strList(b.synonyms ?? b.keywords, 'Search keywords', { maxItems: 30, maxLen: 60 }) }),
    afterSave: async (client, id, extra) => {
      await client.query('DELETE FROM service_keywords WHERE service_id = $1', [id]);
      const seen = new Set();
      for (const k of extra.keywords) {
        if (seen.has(k.toLowerCase())) continue;
        seen.add(k.toLowerCase());
        await client.query('INSERT INTO service_keywords (service_id, keyword) VALUES ($1, $2)', [id, k]);
      }
    },
    usage: `SELECT COUNT(*) FROM facility_services WHERE service_id = $1`
  },
  barangays: {
    table: 'barangays', label: 'Barangay', order: 'name',
    columns: `t.id, t.name, t.psgc_code, t.district_id, t.classification, t.centroid_lat, t.centroid_lng, t.osm_relation_id,
              t.boundary_source, t.created_at, t.updated_at, t.archived_at, (t.boundary IS NOT NULL) AS has_boundary`,
    returning: 'id, name, psgc_code, district_id, classification, centroid_lat, centroid_lng',
    fields: b => {
      const out = {
        name: v.str(b.name, 'Name', { required: true, min: 2, max: 120 }),
        psgc_code: v.str(b.psgc_code, 'PSGC code', { pattern: /^\d{9,10}$/, patternMsg: 'PSGC code must have 9 or 10 digits.' }),
        district_id: v.int(b.district_id, 'Health district', { min: 1 }),
        classification: v.oneOf(b.classification, 'Classification', ['urban', 'rural']),
        centroid_lat: v.num(b.centroid_lat, 'Center latitude', { min: 13.8, max: 14.1 }),
        centroid_lng: v.num(b.centroid_lng, 'Center longitude', { min: 121.0, max: 121.35 })
      };
      if ((out.centroid_lat === null) !== (out.centroid_lng === null)) throw new HttpError(400, 'Provide both center coordinates or neither.');
      return out;
    },
    usage: `SELECT (SELECT COUNT(*) FROM facility_locations l JOIN healthcare_facilities f ON f.id = l.facility_id WHERE l.barangay_id = $1 AND f.archived_at IS NULL)
                 + (SELECT COUNT(*) FROM user_profiles WHERE barangay_id = $1)`
  },
  districts: {
    table: 'health_districts', label: 'Health district', order: 'name',
    extraSelect: `(SELECT COUNT(*) FROM barangays b WHERE b.district_id = t.id AND b.archived_at IS NULL)::int AS barangay_count`,
    fields: b => ({
      code: v.code(b.code, 'Code', { required: true }),
      name: v.str(b.name, 'Name', { required: true, min: 2, max: 80 }),
      description: v.str(b.description, 'Description', { max: 500 })
    }),
    usage: `SELECT (SELECT COUNT(*) FROM barangays WHERE district_id = $1 AND archived_at IS NULL)
                 + (SELECT COUNT(*) FROM facility_locations WHERE district_id = $1)`
  },
  sources: {
    table: 'data_sources', label: 'Information source', order: 'name', healthcareMayCreate: true,
    fields: b => ({
      name: v.str(b.name, 'Name', { required: true, min: 2, max: 160 }),
      source_type: v.oneOf(b.source_type, 'Source type', SOURCE_TYPES, { required: true }),
      url: v.url(b.url, 'Link'),
      license: v.str(b.license, 'License', { max: 120 }),
      attribution: v.str(b.attribution, 'Attribution', { max: 200 }),
      notes: v.str(b.notes, 'Notes', { max: 1000 })
    }),
    usage: `SELECT (SELECT COUNT(*) FROM healthcare_facilities WHERE primary_source_id = $1)
                 + (SELECT COUNT(*) FROM facility_locations WHERE location_source_id = $1)
                 + (SELECT COUNT(*) FROM facility_services WHERE source_id = $1)`
  }
};

function entity(req) {
  const e = ENTITIES[req.params.entity];
  if (!e) throw new HttpError(404, 'Unknown catalog.');
  return e;
}

router.get('/:entity', async (req, res) => {
  const e = entity(req);
  const archived = req.query.archived === '1';
  const { rows } = await db.query(
    `SELECT ${e.columns || 't.*'}${e.extraSelect ? ', ' + e.extraSelect : ''}, (${e.usage.replace(/\$1/g, 't.id')})::int AS usage_count
       FROM ${e.table} t ${archived ? '' : 'WHERE t.archived_at IS NULL'} ORDER BY ${e.order}`);
  res.json({ items: rows });
});

router.post('/:entity', async (req, res) => {
  const e = entity(req);
  if (!req.user.isSuper && !e.healthcareMayCreate) throw new HttpError(403, 'Only a Super Administrator can manage this list.');
  const data = e.fields(req.body);
  const extra = e.extra ? e.extra(req.body) : null;
  const cols = Object.keys(data);
  const row = await db.tx(async c => {
    const { rows } = await c.query(
      `INSERT INTO ${e.table} (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING ${e.returning || '*'}`,
      cols.map(k => data[k]));
    if (e.afterSave) await e.afterSave(c, rows[0].id, extra);
    await activity.log(req, { action: 'catalog.create', entityType: e.table, entityId: rows[0].id, summary: `${e.label} created: ${data.name}` }, c);
    return rows[0];
  });
  res.status(201).json(row);
});

router.put('/:entity/:id', requireSuper, async (req, res) => {
  const e = entity(req);
  const id = v.idParam(req.params.id);
  const data = e.fields(req.body);
  const extra = e.extra ? e.extra(req.body) : null;
  const cols = Object.keys(data);
  const row = await db.tx(async c => {
    const { rows } = await c.query(
      `UPDATE ${e.table} SET ${cols.map((k, i) => `${k} = $${i + 1}`).join(', ')} WHERE id = $${cols.length + 1} RETURNING ${e.returning || '*'}`,
      [...cols.map(k => data[k]), id]);
    if (!rows[0]) throw new HttpError(404, `${e.label} not found.`);
    if (e.afterSave) await e.afterSave(c, id, extra);
    await activity.log(req, { action: 'catalog.update', entityType: e.table, entityId: id, summary: `${e.label} updated: ${data.name}` }, c);
    return rows[0];
  });
  if (e.table === 'barangays') geo.invalidate();
  res.json(row);
});

router.delete('/:entity/:id', requireSuper, async (req, res) => {
  const e = entity(req);
  const id = v.idParam(req.params.id);
  const { rows: u } = await db.query(e.usage, [id]);
  const used = Number(Object.values(u[0])[0]);
  if (used > 0) throw new HttpError(409, `This ${e.label.toLowerCase()} is used by ${used} record(s). Reassign them before archiving.`);
  const { rows } = await db.query(`UPDATE ${e.table} SET archived_at = now() WHERE id = $1 AND archived_at IS NULL RETURNING id, name`, [id]);
  if (!rows[0]) throw new HttpError(404, `${e.label} not found.`);
  await activity.log(req, { action: 'catalog.archive', entityType: e.table, entityId: id, summary: `${e.label} archived: ${rows[0].name}` });
  res.json({ ok: true });
});

router.post('/:entity/:id/restore', requireSuper, async (req, res) => {
  const e = entity(req);
  const id = v.idParam(req.params.id);
  const { rows } = await db.query(`UPDATE ${e.table} SET archived_at = NULL WHERE id = $1 RETURNING id, name`, [id]);
  if (!rows[0]) throw new HttpError(404, `${e.label} not found.`);
  await activity.log(req, { action: 'catalog.restore', entityType: e.table, entityId: id, summary: `${e.label} restored: ${rows[0].name}` });
  res.json({ ok: true });
});

/* ---------- barangay boundary upload (GeoJSON) ---------- */
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });

router.put('/barangays/:id/boundary', requireSuper, upload.single('file'), async (req, res) => {
  const id = v.idParam(req.params.id);
  let geometry = null;
  const source = v.str(req.body.source, 'Boundary source', { required: !v.bool(req.body.clear), max: 200 });
  if (!v.bool(req.body.clear)) {
    const raw = req.file ? req.file.buffer.toString('utf8') : req.body.geojson;
    if (!raw) throw new HttpError(400, 'Upload a GeoJSON file or paste GeoJSON.');
    try { geometry = geo.parseBoundary(raw); } catch (err) { throw new HttpError(400, `Invalid boundary: ${err.message}`); }
  }
  const c = geometry ? geo.centroid(geometry) : null;
  const { rows } = await db.query(
    `UPDATE barangays SET boundary = $2, boundary_source = $3,
            centroid_lat = COALESCE($4, centroid_lat), centroid_lng = COALESCE($5, centroid_lng)
      WHERE id = $1 AND archived_at IS NULL RETURNING id, name`,
    [id, geometry ? JSON.stringify(geometry) : null, geometry ? source : null, c ? Number(c[0].toFixed(6)) : null, c ? Number(c[1].toFixed(6)) : null]);
  if (!rows[0]) throw new HttpError(404, 'Barangay not found.');
  geo.invalidate();
  await activity.log(req, { action: geometry ? 'gis.barangay_boundary_set' : 'gis.barangay_boundary_cleared', entityType: 'barangays', entityId: id, summary: `Boundary ${geometry ? 'updated' : 'removed'}: ${rows[0].name}` });
  res.json({ ok: true });
});

module.exports = router;
