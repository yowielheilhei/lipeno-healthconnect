/* ============================================================
   admin/facilities.js — facility CRUD, workflow, location and
   service verification, images, assignments, duplicate checks
   ============================================================ */
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const db = require('../../models/db');
const config = require('../../config');
const v = require('../../services/validate');
const settings = require('../../services/settings');
const activity = require('../../services/activity');
const repo = require('../../models/facilities');
const { requireSuper, assertCanEditFacility, canEditFacility } = require('../../middleware/auth');
const { PUBLICATION_CODES, VERIFICATION_CODES } = require('../../models/constants');
const { HttpError } = v;

const router = express.Router();

/* ---------- list ---------- */
router.get('/', async (req, res) => {
  const q = req.query;
  const where = [];
  const params = [];
  const add = (sql, val) => { params.push(val); where.push(sql.replace(/\?/g, `$${params.length}`)); };

  const status = v.oneOf(q.status, 'Status', [...PUBLICATION_CODES, 'active', 'all'], { fallback: 'active' });
  if (status === 'active') where.push('f.archived_at IS NULL');
  else if (status !== 'all') add('f.publication_status = ?', status);
  if (q.q) add(`(f.name ILIKE ? OR f.facility_code ILIKE ? OR EXISTS (SELECT 1 FROM facility_alternate_names n WHERE n.facility_id = f.id AND n.alternate_name ILIKE ?))`,
    `%${String(q.q).slice(0, 100).replace(/[%_\\]/g, '\\$&')}%`);
  if (q.category) add('(f.primary_category_id = ? OR EXISTS (SELECT 1 FROM facility_category_assignments a WHERE a.facility_id = f.id AND a.category_id = ?))', v.int(q.category, 'Category'));
  if (q.ownership === 'none') where.push('f.ownership_type_id IS NULL');
  else if (q.ownership) add('f.ownership_type_id = ?', v.int(q.ownership, 'Ownership'));
  if (q.barangay === 'none') where.push('l.barangay_id IS NULL');
  else if (q.barangay) add('l.barangay_id = ?', v.int(q.barangay, 'Barangay'));
  if (q.location === 'missing') where.push('l.latitude IS NULL');
  else if (q.location) { add('l.verification_status = ?', v.oneOf(q.location, 'Location', VERIFICATION_CODES)); where.push('l.latitude IS NOT NULL'); }
  if (q.operational) add('f.operational_status = ?', String(q.operational));
  if (q.services_pending === '1') where.push(`EXISTS (SELECT 1 FROM facility_services fs WHERE fs.facility_id = f.id AND fs.verification_status <> 'verified' AND fs.availability_status <> 'pending_verification')`);
  if (q.stale === '1') add(`(f.publication_status = 'requires_update' OR (f.publication_status = 'published' AND f.last_verified_at < current_date - ?::int))`, await settings.get('stale_after_days'));
  if (q.mine === '1' || (!req.user.isSuper && q.mine !== '0')) {
    add('(f.created_by = ? OR EXISTS (SELECT 1 FROM administrator_facilities a WHERE a.facility_id = f.id AND a.user_id = ?))', req.user.id);
  }

  const sorts = { name: 'f.name', updated: 'f.updated_at DESC', created: 'f.created_at DESC', verified: 'f.last_verified_at NULLS FIRST', code: 'f.facility_code', status: 'f.publication_status, f.name' };
  const order = sorts[q.sort] || 'f.name';
  const pageSize = Math.min(v.int(q.pageSize, 'Page size', { min: 1, max: 500 }) || 50, 500);
  const page = v.int(q.page, 'Page', { min: 1 }) || 1;
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const from = `FROM healthcare_facilities f LEFT JOIN facility_locations l ON l.facility_id = f.id`;

  const [count, rows] = await Promise.all([
    db.query(`SELECT COUNT(*)::int AS n ${from} ${whereSql}`, params),
    db.query(`
      SELECT f.id, f.facility_code, f.name, f.publication_status, f.operational_status, f.last_verified_at, f.updated_at, f.created_by,
             l.latitude, l.longitude, l.verification_status AS location_status, l.boundary_distance_meters,
             c.name AS category_name, c.icon AS category_icon, c.color AS category_color,
             o.name AS ownership_name, b.name AS barangay_name,
             (SELECT COUNT(*) FROM facility_services fs WHERE fs.facility_id = f.id)::int AS services_count,
             (SELECT COUNT(*) FROM facility_services fs WHERE fs.facility_id = f.id AND fs.verification_status <> 'verified')::int AS services_pending,
             EXISTS (SELECT 1 FROM administrator_facilities a WHERE a.facility_id = f.id AND a.user_id = $${params.length + 1}) AS assigned
        ${from}
        JOIN facility_categories c ON c.id = f.primary_category_id
        LEFT JOIN ownership_types o ON o.id = f.ownership_type_id
        LEFT JOIN barangays b ON b.id = l.barangay_id
        ${whereSql}
       ORDER BY ${order}, f.id
       LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, [...params, req.user.id])
  ]);
  res.json({
    total: count.rows[0].n, page, pageSize,
    items: rows.rows.map(r => ({ ...r, location_status: r.latitude === null ? 'missing' : r.location_status, can_edit: req.user.isSuper || r.assigned || r.created_by === req.user.id }))
  });
});

/* ---------- helpers for the editor ---------- */
router.post('/check-duplicates', async (req, res) => {
  const name = v.str(req.body.name, 'Name', { max: 200 }) || '';
  const latitude = v.num(req.body.latitude, 'Latitude', { min: -90, max: 90 });
  const longitude = v.num(req.body.longitude, 'Longitude', { min: -180, max: 180 });
  const excludeId = v.int(req.body.exclude_id, 'Exclude', { min: 1 });
  res.json({ duplicates: await repo.findDuplicates({ name, latitude, longitude, barangay_id: v.int(req.body.barangay_id, 'Barangay') }, excludeId) });
});

/* ---------- create / read / update ---------- */
router.post('/', async (req, res) => {
  const { id, notices } = await repo.saveFacility(req, req.body);
  res.status(201).json({ ...(await repo.getFacility(id, { admin: true })), notices });
});

router.get('/:id', async (req, res) => {
  const id = v.idParam(req.params.id);
  const f = await repo.getFacility(id, { admin: true });
  if (!f) throw new HttpError(404, 'Facility not found.');
  f.canEdit = await canEditFacility(req.user, id);
  f.overlaps = f.location ? await repo.findOverlaps(f.location.lat, f.location.lng, id) : [];
  res.json(f);
});

router.put('/:id', async (req, res) => {
  const id = v.idParam(req.params.id);
  await assertCanEditFacility(req.user, id);
  const { notices } = await repo.saveFacility(req, req.body, id);
  const f = await repo.getFacility(id, { admin: true });
  f.canEdit = true;
  res.json({ ...f, notices });
});

/** Quick update of service assignments/availability only */
router.put('/:id/services', async (req, res) => {
  const id = v.idParam(req.params.id);
  await assertCanEditFacility(req.user, id);
  const services = repo.validateServices(req.body.services, req.user);
  if (!services) throw new HttpError(400, 'services must be a list.');
  await db.tx(async client => {
    await repo.replaceChildren(client, id, { services }, req.user.id);
    await client.query('UPDATE healthcare_facilities SET updated_by = $2, updated_at = now() WHERE id = $1', [id, req.user.id]);
    await activity.log(req, { action: 'facility.services_update', entityType: 'facility', entityId: id, summary: `Updated ${services.length} service assignment(s)` }, client);
  });
  res.json(await repo.getFacility(id, { admin: true }));
});

router.post('/:id/services/verify', async (req, res) => {
  const id = v.idParam(req.params.id);
  await assertCanEditFacility(req.user, id);
  const n = await repo.verifyServices(req, id, req.body.service_ids);
  res.json({ verified: n, facility: await repo.getFacility(id, { admin: true }) });
});

/* ---------- location verification ---------- */
router.post('/:id/location/verify', requireSuper, async (req, res) => {
  const id = v.idParam(req.params.id);
  await repo.verifyLocation(req, id, req.body);
  res.json(await repo.getFacility(id, { admin: true }));
});

router.post('/:id/location/request-correction', requireSuper, async (req, res) => {
  const id = v.idParam(req.params.id);
  await repo.requestLocationCorrection(req, id, req.body);
  res.json(await repo.getFacility(id, { admin: true }));
});

/* ---------- workflow ---------- */
router.post('/:id/workflow', async (req, res) => {
  const id = v.idParam(req.params.id);
  const action = String(req.body.action || '');
  if (action === 'verify_publish') {
    if (!req.user.isSuper) throw new HttpError(403, 'Only a Super Administrator can publish.');
    await db.tx(async client => {
      await repo.transition(req, id, 'verify', req.body, client);
      await repo.transition(req, id, 'publish', req.body, client);
    });
  } else {
    await repo.transition(req, id, action, req.body);
  }
  res.json(await repo.getFacility(id, { admin: true }));
});

router.post('/bulk-workflow', requireSuper, async (req, res) => {
  const ids = Array.isArray(req.body.ids) ? [...new Set(req.body.ids.map(Number).filter(n => Number.isInteger(n) && n > 0))] : [];
  if (!ids.length) throw new HttpError(400, 'Select at least one facility.');
  if (ids.length > 500) throw new HttpError(400, 'At most 500 records per bulk action.');
  const action = String(req.body.action || '');
  const results = [];
  for (const id of ids) {
    try {
      if (action === 'verify_publish') {
        await db.tx(async client => {
          await repo.transition(req, id, 'verify', req.body, client);
          await repo.transition(req, id, 'publish', req.body, client);
        });
      } else if (action === 'verify_location') {
        await repo.verifyLocation(req, id, req.body);
      } else {
        await repo.transition(req, id, action, req.body);
      }
      results.push({ id, ok: true });
    } catch (err) {
      results.push({ id, ok: false, error: err.status ? err.message : (err.constraint ? err.message : 'Unexpected error') });
    }
  }
  res.json({ ok: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok).length, results });
});

/* ---------- permanent deletion (Super Administrator only; archive is the reversible alternative) ---------- */
router.delete('/:id', requireSuper, async (req, res) => {
  const id = v.idParam(req.params.id);
  const { rows } = await db.query('SELECT id, facility_code, name, publication_status FROM healthcare_facilities WHERE id = $1', [id]);
  const f = rows[0];
  if (!f) throw new HttpError(404, 'Facility not found.');
  if (String(req.body && req.body.confirm_code) !== f.facility_code) throw new HttpError(400, `Type the facility ID (${f.facility_code}) to confirm the deletion.`);
  const files = await db.tx(async client => {
    const imgs = (await client.query('SELECT file_name FROM facility_images WHERE facility_id = $1', [id])).rows.map(r => r.file_name);
    // contacts, hours, services, location, images, history, favourites, and assignments are removed with the facility (ON DELETE CASCADE)
    await client.query('DELETE FROM healthcare_facilities WHERE id = $1', [id]);
    await activity.log(req, { action: 'facility.delete', entityType: 'facility', entityId: id, entityName: f.name,
      summary: `Permanently deleted ${f.name} (${f.facility_code}, was ${f.publication_status.replace(/_/g, ' ')})`, details: { code: f.facility_code, name: f.name, status: f.publication_status } }, client);
    return imgs;
  });
  for (const file of files) fs.rmSync(path.join(config.uploadDir, path.basename(file)), { force: true });
  res.json({ ok: true, message: `${f.name} (${f.facility_code}) was deleted permanently.` });
});

/* ---------- assignments (super admin) ---------- */
router.put('/:id/assignments', requireSuper, async (req, res) => {
  const id = v.idParam(req.params.id);
  const userIds = Array.isArray(req.body.user_ids) ? [...new Set(req.body.user_ids.map(Number).filter(Number.isInteger))] : [];
  await db.tx(async client => {
    await client.query('DELETE FROM administrator_facilities WHERE facility_id = $1', [id]);
    for (const uid of userIds) {
      await client.query('INSERT INTO administrator_facilities (user_id, facility_id, assigned_by) VALUES ($1,$2,$3)', [uid, id, req.user.id]);
    }
    await activity.log(req, { action: 'facility.assignments', entityType: 'facility', entityId: id, summary: `Assigned ${userIds.length} administrator(s)`, details: { userIds } }, client);
  });
  res.json({ ok: true });
});

/* ---------- images ---------- */
fs.mkdirSync(config.uploadDir, { recursive: true });
const ALLOWED = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxUploadBytes, files: 1 },
  fileFilter: (req, file, cb) => (ALLOWED[file.mimetype] ? cb(null, true) : cb(new HttpError(400, 'Only JPG, PNG, or WebP images are allowed.')))
});

/** Checks the file signature, not just the declared type */
function sniffImage(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 8 && buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length > 12 && buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}

router.post('/:id/images', upload.single('image'), async (req, res) => {
  const id = v.idParam(req.params.id);
  await assertCanEditFacility(req.user, id);
  if (!req.file) throw new HttpError(400, 'Choose an image to upload.');
  const real = sniffImage(req.file.buffer);
  if (!real || real !== req.file.mimetype) throw new HttpError(400, 'The file content is not a valid JPG, PNG, or WebP image.');
  const { rows: cnt } = await db.query('SELECT COUNT(*)::int AS n FROM facility_images WHERE facility_id = $1', [id]);
  if (cnt[0].n >= 10) throw new HttpError(400, 'A facility can have at most 10 images.');
  const fileName = `${crypto.randomUUID()}.${ALLOWED[real]}`;
  fs.writeFileSync(path.join(config.uploadDir, fileName), req.file.buffer, { flag: 'wx' });
  try {
    await db.tx(async client => {
      const makePrimary = cnt[0].n === 0 || v.bool(req.body.is_primary);
      if (makePrimary) await client.query('UPDATE facility_images SET is_primary = false WHERE facility_id = $1', [id]);
      await client.query(
        `INSERT INTO facility_images (facility_id, file_name, original_name, mime_type, size_bytes, caption, credit, is_primary, uploaded_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [id, fileName, path.basename(req.file.originalname).slice(0, 255), real, req.file.size,
          v.str(req.body.caption, 'Caption', { max: 200 }), v.str(req.body.credit, 'Photo credit', { max: 200 }), makePrimary, req.user.id]);
      await activity.log(req, { action: 'facility.image_upload', entityType: 'facility', entityId: id, summary: `Uploaded image ${fileName}` }, client);
    });
  } catch (err) {
    fs.rmSync(path.join(config.uploadDir, fileName), { force: true });
    throw err;
  }
  res.status(201).json(await repo.getFacility(id, { admin: true }));
});

router.patch('/:id/images/:imageId', async (req, res) => {
  const id = v.idParam(req.params.id);
  const imageId = v.idParam(req.params.imageId);
  await assertCanEditFacility(req.user, id);
  await db.tx(async client => {
    if (v.bool(req.body.is_primary)) {
      await client.query('UPDATE facility_images SET is_primary = false WHERE facility_id = $1', [id]);
      await client.query('UPDATE facility_images SET is_primary = true WHERE id = $1 AND facility_id = $2', [imageId, id]);
    }
    if (req.body.caption !== undefined || req.body.credit !== undefined) {
      await client.query('UPDATE facility_images SET caption = $3, credit = $4 WHERE id = $1 AND facility_id = $2',
        [imageId, id, v.str(req.body.caption, 'Caption', { max: 200 }), v.str(req.body.credit, 'Photo credit', { max: 200 })]);
    }
  });
  res.json(await repo.getFacility(id, { admin: true }));
});

router.delete('/:id/images/:imageId', async (req, res) => {
  const id = v.idParam(req.params.id);
  const imageId = v.idParam(req.params.imageId);
  await assertCanEditFacility(req.user, id);
  const { rows } = await db.query('DELETE FROM facility_images WHERE id = $1 AND facility_id = $2 RETURNING file_name, is_primary', [imageId, id]);
  if (!rows[0]) throw new HttpError(404, 'Image not found.');
  fs.rmSync(path.join(config.uploadDir, path.basename(rows[0].file_name)), { force: true });
  if (rows[0].is_primary) {
    await db.query('UPDATE facility_images SET is_primary = true WHERE id = (SELECT id FROM facility_images WHERE facility_id = $1 ORDER BY id LIMIT 1)', [id]);
  }
  await activity.log(req, { action: 'facility.image_delete', entityType: 'facility', entityId: id, summary: `Deleted image ${rows[0].file_name}` });
  res.json(await repo.getFacility(id, { admin: true }));
});

module.exports = router;
