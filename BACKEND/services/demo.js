/* ============================================================
   demo.js — builds (and resets) the Admin Demo database.

   Works only on the demo database (DEMO_DATABASE_URL):
     1. empties every data table of the demo database
     2. copies the reference lists (roles, categories, services,
        barangays, boundaries, sources, settings) READ-ONLY from
        the real database, so the demo uses the same catalogue
     3. adds demo accounts and FICTIONAL sample facilities, each
        clearly named "Demo …" and described as sample data
   The real database is never written to.
   ============================================================ */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('../models/db');
const config = require('../config');

const DEMO_SOURCE = 'Demo sample data (fictional)';
const DEMO_NOTE = 'Sample record for the Admin Demo. This is not a real healthcare facility; its details are fictional.';

// reference tables copied from the real database, in foreign-key order
const REFERENCE = ['roles', 'health_districts', 'ownership_types', 'facility_categories', 'service_categories',
  'healthcare_services', 'service_keywords', 'barangays', 'city_boundaries', 'data_sources', 'system_settings'];
const KEEP = new Set(['schema_migrations', 'spatial_ref_sys', 'session']);

const USERS = [
  { key: 'super', username: 'demo.super', email: 'demo.super@demo.lipeno.invalid', first: 'Demo', last: 'Super Administrator', role: 'super_admin', position: 'Demo account', org: 'Admin Demo' },
  { key: 'admin', username: 'demo.admin', email: 'demo.admin@demo.lipeno.invalid', first: 'Demo', last: 'Facility Administrator', role: 'healthcare_admin', position: 'Demo account', org: 'Admin Demo' },
  { key: 'resident', email: 'juan.resident@demo.lipeno.invalid', first: 'Juan', last: 'Demo Resident', role: 'registered_user' },
  { key: 'pending', email: 'maria.unverified@demo.lipeno.invalid', first: 'Maria', last: 'Demo Resident', role: 'registered_user', status: 'pending_verification' }
];

const WEEKDAYS = [1, 2, 3, 4, 5];
// [name, category, ownership, publication, operational, barangay, hours, services [code, availability, verified?, schedule], extra categories, 24h]
const FACILITIES = [
  ['Demo City General Hospital', 'hospital', 'public', 'published', 'operational', 'Poblacion Barangay 5', null,
    [['emergency_room', 'offered', true], ['general_consultation', 'offered', true], ['xray', 'offered', true], ['ct_scan', 'offered', true], ['cbc', 'offered', true], ['urinalysis', 'offered', true]], ['laboratory'], true],
  ['Demo Medical Center', 'hospital', 'private', 'published', 'operational', 'Sabang', null,
    [['emergency_room', 'offered', true], ['mri', 'offered', true], ['ultrasound', 'offered', true], ['cardiology', 'offered', true], ['ecg', 'offered', true], ['hemodialysis', 'scheduled', true, 'Mon, Wed, Fri 6 AM–6 PM']], ['dialysis_center'], true],
  ['Demo Rural Health Unit', 'health_center', 'public', 'published', 'operational', 'Poblacion Barangay 1', [WEEKDAYS, '08:00', '17:00'],
    [['vaccination', 'offered', true], ['immunization', 'scheduled', true, 'Wednesdays 8 AM–12 NN'], ['prenatal_care', 'offered', true], ['family_planning', 'offered', true], ['tb_treatment', 'offered', true], ['health_education', 'offered', false]], ['vaccination_center'], false],
  ['Demo Barangay Health Station – Sico', 'barangay_health_station', 'public', 'published', 'operational', 'Sico', [WEEKDAYS, '08:00', '12:00'],
    [['vaccination', 'scheduled', true, 'Every 2nd Tuesday'], ['prenatal_care', 'offered', true], ['health_education', 'offered', true]], [], false],
  ['Demo Diagnostic Laboratory', 'laboratory', 'private', 'published', 'operational', 'Poblacion Barangay 3', [[1, 2, 3, 4, 5, 6], '07:00', '17:00'],
    [['cbc', 'offered', true], ['urinalysis', 'offered', true], ['fecalysis', 'offered', true], ['blood_chemistry', 'offered', true], ['drug_testing', 'offered', true], ['xray', 'offered', false]], ['drug_testing_center'], false],
  ['Demo Dental Clinic', 'dental_clinic', 'private', 'published', 'operational', 'Poblacion Barangay 9', [[1, 2, 3, 4, 5, 6], '09:00', '17:00'],
    [['dental', 'offered', true]], [], false],
  ['Demo Animal Bite Treatment Center', 'animal_bite_center', 'private', 'published', 'operational', 'Tambo', [[0, 1, 2, 3, 4, 5, 6], '08:00', '17:00'],
    [['animal_bite', 'offered', true], ['anti_rabies', 'offered', true]], ['vaccination_center'], false],
  ['Demo Physical Therapy Center', 'rehabilitation_center', 'private', 'published', 'temporarily_closed', 'San Sebastian', [WEEKDAYS, '08:00', '17:00'],
    [['physical_therapy', 'temporarily_unavailable', true], ['rehabilitation', 'temporarily_unavailable', true]], [], false],
  ['Demo Eye Clinic', 'eye_clinic', 'private', 'pending_verification', 'operational', 'Poblacion Barangay 10', [[1, 2, 3, 4, 5, 6], '09:00', '18:00'],
    [['ophthalmology', 'offered', false]], [], false],
  ['Demo Maternity Clinic', 'maternity_clinic', 'private', 'requires_update', 'operational', 'Latag', [[0, 1, 2, 3, 4, 5, 6], '00:00', '23:59'],
    [['birthing', 'offered', false], ['prenatal_care', 'offered', true], ['postnatal_care', 'pending_verification', false]], [], false],
  ['Demo Community Pharmacy', 'pharmacy', 'private', 'draft', 'unknown', null, null, [], [], false],
  ['Demo Mental Health Clinic', 'mental_health_clinic', 'private', 'draft', 'operational', 'Banaybanay', [WEEKDAYS, '09:00', '16:00'],
    [['psychological', 'pending_verification', false], ['mental_health', 'pending_verification', false]], [], false]
];

const list = async (client, sql, params) => (await client.query(sql, params)).rows;

/** Columns that can be copied (no generated or PostGIS columns), present in both databases */
async function copyableColumns(src, dst, table) {
  const sql = `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1
                 AND is_generated = 'NEVER' AND udt_name NOT IN ('geography', 'geometry') ORDER BY ordinal_position`;
  const a = (await src.query(sql, [table])).rows.map(r => r.column_name);
  const b = new Set((await dst.query(sql, [table])).rows.map(r => r.column_name));
  return a.filter(c => b.has(c));
}

async function copyTable(src, dst, table) {
  const cols = await copyableColumns(src, dst, table);
  const rows = (await src.query(`SELECT ${cols.map(c => `"${c}"`).join(', ')} FROM ${table}`)).rows;
  if (!rows.length) return 0;
  const { rows: idn } = await dst.query(`SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 AND identity_generation = 'ALWAYS'`, [table]);
  const override = idn.length ? 'OVERRIDING SYSTEM VALUE' : '';
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    const params = [];
    const values = chunk.map(r => `(${cols.map(c => {
      let v = r[c];
      if (table === 'system_settings' && c === 'updated_by') v = null;
      if (table === 'system_settings' && c === 'value') v = JSON.stringify(r.key === 'public_notice' ? '' : v);
      else if (v !== null && typeof v === 'object' && !(v instanceof Date) && !Array.isArray(v)) v = JSON.stringify(v);
      params.push(v);
      return `$${params.length}`;
    }).join(', ')})`);
    await dst.query(`INSERT INTO ${table} (${cols.map(c => `"${c}"`).join(', ')}) ${override} VALUES ${values.join(', ')}`, params);
  }
  return rows.length;
}

/** Builds the demo data. Returns a summary. Never touches the real database except to read reference lists. */
async function buildDemoData() {
  const demoPool = db.getDemoPool();
  if (!demoPool) throw new Error('DEMO_DATABASE_URL is not set.');
  const dst = await demoPool.connect();
  const removedFiles = [];
  try {
    // guard: never run against the real database
    const [{ current_database: demoName }] = await list(dst, 'SELECT current_database()');
    const [{ current_database: mainName }] = await list(db.pool, 'SELECT current_database()');
    if (demoName === mainName) throw new Error('The demo database must be different from the real database.');

    await dst.query('BEGIN');
    const tables = (await list(dst, `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`))
      .map(r => r.table_name).filter(t => !KEEP.has(t));
    removedFiles.push(...(await list(dst, 'SELECT file_name FROM facility_images')).map(r => r.file_name));
    await dst.query(`TRUNCATE ${tables.map(t => `"${t}"`).join(', ')} RESTART IDENTITY CASCADE`);
    await dst.query('ALTER SEQUENCE facility_code_seq RESTART WITH 1');

    const copied = {};
    for (const t of REFERENCE) copied[t] = await copyTable(db.pool, dst, t);
    const withId = new Set((await list(dst, `SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'id' AND is_identity = 'YES'`)).map(r => r.table_name));
    for (const t of REFERENCE.filter(x => withId.has(x))) {
      await dst.query(`SELECT setval(pg_get_serial_sequence($1, 'id'), COALESCE((SELECT MAX(id) FROM ${t}), 1), (SELECT MAX(id) IS NOT NULL FROM ${t}))`, [t]);
    }

    const id = async (sql, params) => (await dst.query(sql, params)).rows[0].id;
    const [{ id: sourceId }] = await list(dst, `INSERT INTO data_sources (name, source_type, notes) VALUES ($1, 'other', 'Fictional records created for the Admin Demo.') RETURNING id`, [DEMO_SOURCE]);
    const roleId = Object.fromEntries((await list(dst, 'SELECT id, code FROM roles')).map(r => [r.code, r.id]));
    const cat = Object.fromEntries((await list(dst, 'SELECT id, code FROM facility_categories')).map(r => [r.code, r.id]));
    const own = Object.fromEntries((await list(dst, 'SELECT id, code FROM ownership_types')).map(r => [r.code, r.id]));
    const svc = Object.fromEntries((await list(dst, 'SELECT id, code FROM healthcare_services')).map(r => [r.code, r.id]));
    const brgy = Object.fromEntries((await list(dst, 'SELECT id, name, centroid_lat, centroid_lng FROM barangays')).map(r => [r.name, r]));

    // accounts (no usable password: demo users sign in only through the Admin Demo button)
    const uid = {};
    for (const u of USERS) {
      uid[u.key] = await id(
        `INSERT INTO users (username, email, password_hash, must_change_password, account_status, email_verified_at, terms_accepted_at, privacy_accepted_at, policy_version, last_login_at)
         VALUES ($1, $2, $3, false, $4, $5, now(), now(), 'demo', NULL) RETURNING id`,
        [u.username || null, u.email, bcrypt.hashSync(crypto.randomBytes(32).toString('hex'), 4), u.status || 'active', u.status ? null : new Date()]);
      await dst.query('INSERT INTO user_profiles (user_id, first_name, last_name, position_title, organization) VALUES ($1,$2,$3,$4,$5)', [uid[u.key], u.first, u.last, u.position || null, u.org || null]);
      await dst.query('INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)', [uid[u.key], roleId[u.role]]);
      if (u.role !== 'registered_user') await dst.query('INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [uid[u.key], roleId.registered_user]);
    }

    // facilities
    const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
    const fids = [];
    let n = 0;
    for (const [name, category, ownership, status, operational, brgyName, hours, services, extra, is24] of FACILITIES) {
      n++;
      const published = status === 'published';
      const reviewed = ['published', 'requires_update'].includes(status);
      const b = brgyName ? brgy[brgyName] : null;
      const fid = await id(
        `INSERT INTO healthcare_facilities (name, primary_category_id, ownership_type_id, managing_institution, description, is_24_hours,
            operational_status, publication_status, primary_source_id, source_reference, last_verified_at, last_verified_by, verification_notes,
            published_at, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$15) RETURNING id`,
        [name, cat[category], ownership ? own[ownership] : null, ownership === 'public' ? 'Demo local government unit' : 'Demo private operator',
          DEMO_NOTE, !!is24, operational, status, sourceId, 'Admin Demo sample data', reviewed ? today : null, reviewed ? uid.super : null,
          status === 'requires_update' ? 'Demo: confirm the birthing schedule with the facility.' : null, published ? new Date() : null, uid.super]);
      fids.push(fid);
      // location: a small offset from the barangay centre, so markers do not overlap
      const lat = b && b.centroid_lat ? Math.round((b.centroid_lat + ((n % 3) - 1) * 0.0007) * 1e6) / 1e6 : null;
      const lng = b && b.centroid_lng ? Math.round((b.centroid_lng + ((n % 4) - 1.5) * 0.0006) * 1e6) / 1e6 : null;
      const locVerified = lat !== null && reviewed;
      await dst.query(
        `INSERT INTO facility_locations (facility_id, address_line, barangay_id, latitude, longitude, coordinate_source, location_source_id,
            verification_status, verified_by, verified_at, collected_at, verification_notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [fid, b ? `Demo Street ${n}` : null, b ? b.id : null, lat, lng, lat !== null ? 'manual_entry' : null, sourceId,
          locVerified ? 'verified' : 'pending_verification', locVerified ? uid.super : null, locVerified ? new Date() : null,
          lat !== null ? new Date() : null, lat === null ? 'Demo: coordinates not yet collected.' : null]);
      if (operational !== 'unknown') {
        await dst.query(`INSERT INTO facility_contacts (facility_id, contact_type, value, label, is_primary, sort_order, source_id)
                         VALUES ($1, 'landline', $2, 'Demo number (not real)', true, 0, $3)`, [fid, `(043) 000-${String(100 + n).padStart(4, '0')}`, sourceId]);
        await dst.query(`INSERT INTO facility_contacts (facility_id, contact_type, value, label, is_primary, sort_order, source_id)
                         VALUES ($1, 'email', $2, 'Demo address (not real)', false, 1, $3)`, [fid, `facility${n}@demo.lipeno.invalid`, sourceId]);
      }
      if (hours) for (const d of hours[0]) {
        await dst.query('INSERT INTO facility_operating_hours (facility_id, day_of_week, opens_at, closes_at, is_closed) VALUES ($1,$2,$3,$4,false)', [fid, d, hours[1], hours[2]]);
      }
      for (const [code, availability, verified, schedule] of services) {
        if (!svc[code]) continue;
        const v = verified && availability !== 'pending_verification';
        await dst.query(
          `INSERT INTO facility_services (facility_id, service_id, availability_status, verification_status, service_schedule, source_id, last_verified_at, verified_by, updated_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [fid, svc[code], availability, v ? 'verified' : 'pending_verification', schedule || null, sourceId, v ? today : null, v ? uid.super : null, uid.super]);
      }
      for (const c of extra) if (cat[c]) await dst.query('INSERT INTO facility_category_assignments (facility_id, category_id) VALUES ($1, $2)', [fid, cat[c]]);
      await dst.query(`INSERT INTO facility_verifications (facility_id, action, to_status, remarks, source_id, performed_by) VALUES ($1, 'create', $2, 'Demo record created.', $3, $4)`,
        [fid, status, sourceId, uid.super]);
    }
    // a holiday closure, an alternate name, administrator assignments, and an access request to review
    await dst.query(`INSERT INTO facility_schedule_exceptions (facility_id, start_date, end_date, is_closed, description) VALUES ($1, '2026-12-25', '2026-12-25', true, 'Christmas Day (demo)')`, [fids[2]]);
    await dst.query(`INSERT INTO facility_alternate_names (facility_id, alternate_name) VALUES ($1, 'Demo RHU')`, [fids[2]]);
    for (const f of [fids[2], fids[3]]) await dst.query('INSERT INTO administrator_facilities (user_id, facility_id, assigned_by) VALUES ($1,$2,$3)', [uid.admin, f, uid.super]);
    await dst.query(`INSERT INTO admin_access_requests (user_id, requested_role_id, organization, position_title, facility_id, reason)
                     VALUES ($1, $2, 'Demo Dental Clinic', 'Clinic staff (demo)', $3, 'Demo request: I keep the clinic''s schedule and services up to date.')`,
      [uid.resident, roleId.healthcare_admin, fids[5]]);
    await dst.query(`INSERT INTO user_favorites (user_id, facility_id) VALUES ($1, $2), ($1, $3)`, [uid.resident, fids[0], fids[2]]);
    await dst.query(`INSERT INTO activity_logs (user_id, username, action, entity_type, summary) VALUES ($1, 'demo.super', 'demo.reset', 'system', 'Demo data created: ${FACILITIES.length} sample facilities, ${USERS.length} demo accounts')`, [uid.super]);
    await dst.query('COMMIT');

    // uploaded demo images belonged only to the demo database
    for (const f of removedFiles) fs.rmSync(path.join(config.uploadDir, path.basename(f)), { force: true });
    return { facilities: FACILITIES.length, users: USERS.length, referenceRows: copied, removedImages: removedFiles.length };
  } catch (err) {
    await dst.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    dst.release();
  }
}

/** Is the demo database configured, migrated, and filled? */
async function demoStatus() {
  if (!config.demoEnabled) return { enabled: false, ready: false };
  try {
    const p = db.getDemoPool();
    const { rows } = await p.query(`SELECT (SELECT COUNT(*) FROM users WHERE email = $1)::int AS ok`, [USERS[0].email]);
    return { enabled: true, ready: rows[0].ok > 0 };
  } catch { return { enabled: true, ready: false }; }
}

const demoUserEmail = role => (USERS.find(u => u.key === role) || USERS[0]).email;

module.exports = { buildDemoData, demoStatus, demoUserEmail, DEMO_SOURCE, USERS };
