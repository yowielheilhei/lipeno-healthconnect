/* ============================================================
   admin/services.js — service-centred assignment: see which
   facilities offer a service and assign one service to many
   facilities at once (many-to-many facility_services).
   ============================================================ */
const express = require('express');
const db = require('../../models/db');
const v = require('../../services/validate');
const activity = require('../../services/activity');
const { canEditFacility } = require('../../middleware/auth');
const { AVAILABILITY_CODES, VERIFICATION_CODES } = require('../../models/constants');
const { HttpError } = v;

const router = express.Router();

router.get('/:id/facilities', async (req, res) => {
  const id = v.idParam(req.params.id);
  const svc = (await db.query('SELECT id, code, name FROM healthcare_services WHERE id = $1', [id])).rows[0];
  if (!svc) throw new HttpError(404, 'Service not found.');
  const { rows } = await db.query(
    `SELECT f.id, f.facility_code, f.name, f.publication_status, fs.availability_status, fs.verification_status, fs.service_schedule,
            fs.service_notes, fs.last_verified_at, u.full_name AS verified_by
       FROM facility_services fs JOIN healthcare_facilities f ON f.id = fs.facility_id
       LEFT JOIN user_display_names u ON u.id = fs.verified_by
      WHERE fs.service_id = $1 AND f.archived_at IS NULL ORDER BY f.name`, [id]);
  res.json({ service: svc, items: rows });
});

/** Assigns (or updates) one service for several facilities */
router.post('/:id/assign', async (req, res) => {
  const id = v.idParam(req.params.id);
  const ids = Array.isArray(req.body.facility_ids) ? [...new Set(req.body.facility_ids.map(Number).filter(n => Number.isInteger(n) && n > 0))] : [];
  if (!ids.length) throw new HttpError(400, 'Select at least one facility.');
  if (ids.length > 300) throw new HttpError(400, 'At most 300 facilities at a time.');
  const status = v.oneOf(req.body.availability_status, 'Availability', AVAILABILITY_CODES, { fallback: 'pending_verification' });
  let verification = v.oneOf(req.body.verification_status, 'Verification', VERIFICATION_CODES, { fallback: 'pending_verification' });
  if (status === 'pending_verification') verification = 'pending_verification';
  if (verification === 'requires_correction' && !req.user.isSuper) verification = 'pending_verification';
  const schedule = v.str(req.body.service_schedule, 'Schedule', { max: 300 });
  const notes = v.str(req.body.service_notes, 'Notes', { max: 500 });
  const sourceId = v.int(req.body.source_id, 'Source', { min: 1 });
  const svc = (await db.query('SELECT name FROM healthcare_services WHERE id = $1 AND archived_at IS NULL', [id])).rows[0];
  if (!svc) throw new HttpError(404, 'Service not found.');

  const results = [];
  await db.tx(async c => {
    for (const fid of ids) {
      if (!(await canEditFacility(req.user, fid))) { results.push({ id: fid, ok: false, error: 'Not assigned to your account.' }); continue; }
      await c.query(
        `INSERT INTO facility_services (facility_id, service_id, availability_status, verification_status, service_schedule, service_notes,
                                        source_id, last_verified_at, verified_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, CASE WHEN $4 = 'verified' THEN (now() AT TIME ZONE 'Asia/Manila')::date END,
                 CASE WHEN $4 = 'verified' THEN $8::int END, $8)
         ON CONFLICT (facility_id, service_id) DO UPDATE SET
           availability_status = EXCLUDED.availability_status, verification_status = EXCLUDED.verification_status,
           service_schedule = COALESCE(EXCLUDED.service_schedule, facility_services.service_schedule),
           service_notes = COALESCE(EXCLUDED.service_notes, facility_services.service_notes),
           source_id = COALESCE(EXCLUDED.source_id, facility_services.source_id),
           last_verified_at = COALESCE(EXCLUDED.last_verified_at, facility_services.last_verified_at),
           verified_by = COALESCE(EXCLUDED.verified_by, facility_services.verified_by), updated_by = EXCLUDED.updated_by`,
        [fid, id, status, verification, schedule, notes, sourceId, req.user.id]);
      results.push({ id: fid, ok: true });
    }
    await activity.log(req, { action: 'service.assign', entityType: 'healthcare_services', entityId: id,
      summary: `${svc.name} assigned to ${results.filter(r => r.ok).length} facility(ies) as ${status}` }, c);
  });
  res.json({ ok: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok).length, results });
});

router.delete('/:id/facilities/:facilityId', async (req, res) => {
  const id = v.idParam(req.params.id);
  const fid = v.idParam(req.params.facilityId);
  if (!(await canEditFacility(req.user, fid))) throw new HttpError(403, 'This facility is not assigned to your account.');
  const { rowCount } = await db.query('DELETE FROM facility_services WHERE service_id = $1 AND facility_id = $2', [id, fid]);
  if (!rowCount) throw new HttpError(404, 'Assignment not found.');
  await activity.log(req, { action: 'service.unassign', entityType: 'facility', entityId: fid, summary: `Service #${id} removed from facility` });
  res.json({ ok: true });
});

module.exports = router;
