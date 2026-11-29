#!/usr/bin/env node
/* ============================================================
   seed.js — loads research data into the database:
     1. barangays (PSGC list + OSM boundary polygons where mapped)
     2. study-area boundary (Lipa City, from OpenStreetMap)
     3. initial Super Administrator (from .env), if none exists
     4. candidate facility records from seeds/facilities.seed.json
        → stored as DRAFTS with "pending verification" locations/services
   Safe to re-run: existing records are left untouched.
   ============================================================ */
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const config = require('../config');
const geo = require('../services/geo');
const { pool, tx } = require('../models/db');

const ROOT = require('../paths').DATABASE_DIR;
const readJson = p => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));

(async () => {
  const barangays = readJson('seeds/barangays.seed.json');
  const facilities = readJson('seeds/facilities.seed.json');
  const cityGeo = readJson('geo/lipa-boundary.geojson');
  const brgyGeo = readJson('geo/lipa-barangays.geojson');

  await tx(async c => {
    /* ---------- 1. barangays + boundaries ---------- */
    let n = 0, b = 0;
    for (const x of barangays.barangays) {
      const r = await c.query(
        `INSERT INTO barangays (name, psgc_code, osm_relation_id, centroid_lat, centroid_lng)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`, [x.name, x.psgc_code, x.osm_relation_id, x.centroid_lat, x.centroid_lng]);
      n += r.rowCount;
    }
    for (const f of brgyGeo.features) {
      // skip geometries without coordinates (incomplete OpenStreetMap relations): no boundary is better than an empty one
      if (!f.geometry || !Array.isArray(f.geometry.coordinates) || !f.geometry.coordinates.length) continue;
      const r = await c.query(
        `UPDATE barangays SET boundary = $2, boundary_source = $3 WHERE psgc_code = $1 AND boundary IS NULL`,
        [f.properties.psgc_code, JSON.stringify(f.geometry), `© OpenStreetMap contributors (ODbL), relation ${f.properties.osm_relation_id}`]);
      b += r.rowCount;
    }
    console.log(`barangays: ${n} added (${barangays.barangays.length} in seed file); ${b} boundary polygon(s) loaded`);

    /* ---------- 2. study-area boundary ---------- */
    const { rows: hasCity } = await c.query('SELECT 1 FROM city_boundaries WHERE is_study_area');
    if (!hasCity.length) {
      const feat = cityGeo.features[0];
      const [minLng, minLat, maxLng, maxLat] = geo.bbox(feat.geometry);
      await c.query(
        `INSERT INTO city_boundaries (name, province, psgc_code, boundary, min_lat, min_lng, max_lat, max_lng, source, source_url, license, retrieved_on, is_study_area)
         VALUES ('Lipa City', 'Batangas', $1, $2, $3, $4, $5, $6, $7, $8, 'ODbL 1.0', $9, true)`,
        [feat.properties.psgc_code, JSON.stringify(feat.geometry), minLat, minLng, maxLat, maxLng,
          `OpenStreetMap contributors, relation ${feat.properties.osm_relation_id}`, `https://www.openstreetmap.org/relation/${feat.properties.osm_relation_id}`, feat.properties.retrieved_on]);
      console.log('study-area boundary: Lipa City loaded');
    } else {
      console.log('study-area boundary: already present');
    }

    /* ---------- 3. super administrator ---------- */
    const { rows: supers } = await c.query(
      `SELECT 1 FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
        WHERE r.code = 'super_admin' AND u.archived_at IS NULL LIMIT 1`);
    let adminId = null;
    if (!supers.length) {
      const pw = config.admin.initialPassword;
      if (!pw || /CHANGE_ME/.test(pw) || pw.length < 10) throw new Error('Set ADMIN_INITIAL_PASSWORD (10+ characters) in .env before seeding.');
      const hash = await bcrypt.hash(pw, 12);
      const { rows } = await c.query(
        `INSERT INTO users (username, email, password_hash, must_change_password, account_status, email_verified_at)
         VALUES ($1,$2,$3,true,'active',now()) RETURNING id`, [config.admin.username, config.admin.email, hash]);
      adminId = rows[0].id;
      const [first, ...rest] = config.admin.fullName.split(' ');
      await c.query(`INSERT INTO user_profiles (user_id, first_name, last_name, position_title) VALUES ($1,$2,$3,'System Administrator')`,
        [adminId, first, rest.join(' ') || '-']);
      await c.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE code = 'super_admin'`, [adminId]);
      console.log(`super administrator "${config.admin.username}" created (must change password at first sign-in)`);
    } else {
      console.log('super administrator already exists; not changed');
    }

    /* ---------- 4. candidate facilities (drafts) ---------- */
    const lookup = async (sql, key) => new Map((await c.query(sql)).rows.map(r => [r[key], r.id]));
    const cats = await lookup('SELECT id, code FROM facility_categories', 'code');
    const owners = await lookup('SELECT id, code FROM ownership_types', 'code');
    const brgys = await lookup('SELECT id, psgc_code FROM barangays', 'psgc_code');
    const districts = await lookup('SELECT id, code FROM health_districts', 'code');
    const services = await lookup('SELECT id, code FROM healthcare_services', 'code');
    const sources = await lookup('SELECT id, name FROM data_sources', 'name');

    let added = 0, skipped = 0;
    for (const f of facilities.facilities) {
      const exists = await c.query(
        `SELECT 1 FROM healthcare_facilities h LEFT JOIN facility_locations l ON l.facility_id = h.id
          WHERE (h.osm_type = $1 AND h.osm_id = $2)
             OR (lower(h.name) = lower($3) AND l.latitude IS NOT DISTINCT FROM $4::numeric AND l.longitude IS NOT DISTINCT FROM $5::numeric)`,
        [f.osm_type, f.osm_id, f.name, f.latitude, f.longitude]);
      if (exists.rowCount) { skipped++; continue; }
      const categoryId = cats.get(f.category);
      if (!categoryId) throw new Error(`Unknown category ${f.category} for ${f.name}`);
      const { rows } = await c.query(
        `INSERT INTO healthcare_facilities
           (name, primary_category_id, ownership_type_id, managing_institution, description, is_24_hours, hours_notes, access_restrictions,
            operational_status, publication_status, primary_source_id, source_reference, osm_type, osm_id, verification_notes, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'draft',$10,$11,$12,$13,$14,$15,$15) RETURNING id`,
        [f.name, categoryId, f.ownership ? owners.get(f.ownership) : null, f.managing_institution, f.description, !!f.is_24_hours,
          f.hours_notes, f.access_restrictions, f.operational_status || 'unknown', sources.get(f.primary_source) || null,
          f.source_reference, f.osm_type, f.osm_id, f.verification_notes, adminId]);
      const id = rows[0].id;
      const located = f.latitude !== null && f.latitude !== undefined;
      await c.query(
        `INSERT INTO facility_locations (facility_id, address_line, barangay_id, district_id, latitude, longitude, coordinate_source,
                                         location_source_id, verification_status, collected_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending_verification',$9)`,
        [id, f.street_address, f.barangay_psgc ? brgys.get(f.barangay_psgc) || null : null, f.district ? districts.get(f.district) || null : null,
          located ? f.latitude : null, located ? f.longitude : null, located ? 'openstreetmap' : null,
          f.location_source ? sources.get(f.location_source) || null : null, located ? new Date() : null]);
      for (const name of f.alternate_names || []) {
        await c.query('INSERT INTO facility_alternate_names (facility_id, alternate_name) VALUES ($1,$2) ON CONFLICT DO NOTHING', [id, name]);
      }
      for (const [i, ct] of (f.contacts || []).entries()) {
        await c.query(`INSERT INTO facility_contacts (facility_id, contact_type, value, is_primary, sort_order, source_id)
                       VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`, [id, ct.type, ct.value, !!ct.is_primary, i, sources.get(ct.source) || null]);
      }
      for (const h of f.hours || []) {
        await c.query(`INSERT INTO facility_operating_hours (facility_id, day_of_week, opens_at, closes_at) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
          [id, h.day, h.opens, h.closes]);
      }
      for (const s of f.services || []) {
        const sid = services.get(s.code);
        if (!sid) continue;
        await c.query(`INSERT INTO facility_services (facility_id, service_id, availability_status, verification_status, service_notes, source_id)
                       VALUES ($1,$2,'pending_verification','pending_verification',$3,$4) ON CONFLICT DO NOTHING`, [id, sid, s.notes, sources.get(s.source) || null]);
      }
      await c.query(`INSERT INTO facility_verifications (facility_id, action, to_status, remarks, source_id, performed_by)
                     VALUES ($1,'import','draft',$2,$3,$4)`,
        [id, `Imported from research data (${f.primary_source}). Candidate record: verify before publishing.`, sources.get(f.primary_source) || null, adminId]);
      added++;
    }
    console.log(`facilities: ${added} added as drafts, ${skipped} already present`);
  });
  await pool.end();
})().catch(async err => {
  console.error(`Seed error: ${err.message}`);
  await pool.end().catch(() => {});
  process.exit(1);
});
