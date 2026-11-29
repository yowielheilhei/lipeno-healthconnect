/* ============================================================
   admin/transfer.js — CSV import (validated preview → commit),
   CSV / GeoJSON export, JSON data backup
   ============================================================ */
const express = require('express');
const crypto = require('crypto');
const multer = require('multer');
const { parse } = require('csv-parse/sync');
const { stringify } = require('csv-stringify/sync');
const db = require('../../models/db');
const v = require('../../services/validate');
const repo = require('../../models/facilities');
const geo = require('../../services/geo');
const activity = require('../../services/activity');
const { requireSuper } = require('../../middleware/auth');
const { AVAILABILITY_CODES, OPERATIONAL_CODES, PUBLICATION_CODES } = require('../../models/constants');
const { HttpError } = v;

const router = express.Router();
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/* ---------- CSV formula-injection guard ---------- */
const safeCell = val => {
  if (val === null || val === undefined) return '';
  const s = String(val);
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
};
const unsafeCell = s => (typeof s === 'string' && /^'[=+\-@\t\r]/.test(s) ? s.slice(1) : s);

const COLUMNS = [
  'facility_code', 'name', 'alternate_names', 'category_code', 'additional_categories', 'ownership_code', 'managing_institution',
  'description', 'additional_info', 'street_address', 'barangay_psgc', 'barangay_name', 'health_district_code', 'city', 'province',
  'latitude', 'longitude', 'coordinate_source', 'location_status', 'gps_accuracy_meters', 'operational_status', 'publication_status',
  'is_24_hours', 'operating_hours', 'hours_notes', 'phones', 'emails', 'website', 'facebook', 'services', 'access_restrictions',
  'service_availability_notes', 'primary_source', 'source_reference', 'last_verified_at', 'updated_at'
];
const IMPORT_COLUMNS = COLUMNS.filter(c => !['publication_status', 'updated_at', 'barangay_name', 'location_status', 'last_verified_at'].includes(c));

/* ---------- export ---------- */
async function exportRows(status) {
  const valid = status && PUBLICATION_CODES.includes(status);
  const where = status === 'all' ? 'f.archived_at IS NULL' : valid ? 'f.publication_status = $1' : "f.publication_status = 'published'";
  const { rows } = await db.query(`
    SELECT f.*, c.code AS category_code, c.name AS category_name, o.code AS ownership_code,
           l.address_line, l.city, l.province, l.latitude, l.longitude, l.coordinate_source, l.verification_status AS location_status, l.gps_accuracy_meters,
           b.psgc_code, b.name AS barangay_name, d.code AS district_code, ds.name AS source_name,
           (SELECT string_agg(n.alternate_name, '; ' ORDER BY n.id) FROM facility_alternate_names n WHERE n.facility_id = f.id) AS alt_names,
           (SELECT string_agg(ac.code, '|' ORDER BY ac.code) FROM facility_category_assignments a JOIN facility_categories ac ON ac.id = a.category_id WHERE a.facility_id = f.id) AS extra_categories,
           (SELECT string_agg(DISTINCT fc.value, '; ') FROM facility_contacts fc WHERE fc.facility_id = f.id AND fc.contact_type IN ('landline','mobile','hotline')) AS phones,
           (SELECT string_agg(DISTINCT fc.value, '; ') FROM facility_contacts fc WHERE fc.facility_id = f.id AND fc.contact_type = 'email') AS emails,
           (SELECT fc.value FROM facility_contacts fc WHERE fc.facility_id = f.id AND fc.contact_type = 'website' ORDER BY fc.is_primary DESC LIMIT 1) AS website,
           (SELECT fc.value FROM facility_contacts fc WHERE fc.facility_id = f.id AND fc.contact_type = 'facebook' ORDER BY fc.is_primary DESC LIMIT 1) AS facebook,
           (SELECT string_agg(s.code || ':' || fs.availability_status, '|' ORDER BY s.code) FROM facility_services fs JOIN healthcare_services s ON s.id = fs.service_id
             WHERE fs.facility_id = f.id ${status === 'published' || !status ? "AND fs.verification_status = 'verified'" : ''}) AS services,
           (SELECT string_agg(h.day_of_week::text || ' ' || to_char(h.opens_at,'HH24:MI') || '-' || to_char(h.closes_at,'HH24:MI'), '; ' ORDER BY h.day_of_week, h.opens_at)
              FROM facility_operating_hours h WHERE h.facility_id = f.id AND NOT h.is_closed) AS hours_raw
      FROM healthcare_facilities f
      JOIN facility_categories c ON c.id = f.primary_category_id
      LEFT JOIN ownership_types o ON o.id = f.ownership_type_id
      LEFT JOIN facility_locations l ON l.facility_id = f.id
      LEFT JOIN barangays b ON b.id = l.barangay_id
      LEFT JOIN health_districts d ON d.id = COALESCE(l.district_id, b.district_id)
      LEFT JOIN data_sources ds ON ds.id = f.primary_source_id
     WHERE ${where} ORDER BY f.facility_code`, valid && status !== 'all' ? [status] : []);
  return rows.map(r => ({
    ...r,
    operating_hours: (r.hours_raw || '').split('; ').filter(Boolean).map(x => { const [d, t] = x.split(' '); return `${DAYS[Number(d)]} ${t}`; }).join('; ')
  }));
}

router.get('/export/facilities.csv', async (req, res) => {
  const rows = await exportRows(String(req.query.status || 'published'));
  const csv = stringify(rows.map(r => [
    r.facility_code, r.name, r.alt_names, r.category_code, r.extra_categories, r.ownership_code, r.managing_institution,
    r.description, r.additional_info, r.address_line, r.psgc_code, r.barangay_name, r.district_code, r.city, r.province,
    r.latitude, r.longitude, r.coordinate_source, r.location_status, r.gps_accuracy_meters, r.operational_status, r.publication_status,
    r.is_24_hours ? 'yes' : 'no', r.operating_hours, r.hours_notes, r.phones, r.emails, r.website, r.facebook, r.services,
    r.access_restrictions, r.service_availability_notes, r.source_name, r.source_reference, r.last_verified_at,
    r.updated_at && new Date(r.updated_at).toISOString()
  ].map(safeCell)), { header: true, columns: COLUMNS, bom: true });
  await activity.log(req, { action: 'export.csv', summary: `Exported ${rows.length} facilities (CSV)` });
  res.attachment(`lipeno-healthconnect-facilities-${repo.today()}.csv`).type('text/csv').send(csv);
});

router.get('/export/facilities.geojson', async (req, res) => {
  const rows = (await exportRows(String(req.query.status || 'published'))).filter(r => r.latitude !== null);
  // RFC 7946: WGS 84 [longitude, latitude] with no "crs" member, optional bbox, feature ids; 6 decimals as stored.
  // Only facility attributes are exported: no account, user, or audit data.
  const lngs = rows.map(r => Number(r.longitude)), lats = rows.map(r => Number(r.latitude));
  const fc = {
    type: 'FeatureCollection',
    ...(rows.length ? { bbox: [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)] } : {}),
    metadata: {
      title: 'Lipeño HealthConnect healthcare facilities', generated_at: new Date().toISOString(),
      crs: 'WGS 84 (EPSG:4326 / OGC CRS84), coordinates [longitude, latitude], RFC 7946',
      note: 'Service availability is based on periodic administrative verification, not real-time monitoring.',
      attribution: 'Locations may include data © OpenStreetMap contributors (ODbL 1.0).'
    },
    features: rows.map(r => ({
      type: 'Feature',
      id: r.facility_code,
      geometry: { type: 'Point', coordinates: [Number(r.longitude), Number(r.latitude)] },
      properties: {
        facility_code: r.facility_code, name: r.name, category: r.category_code, category_name: r.category_name,
        additional_categories: r.extra_categories, ownership: r.ownership_code,
        address: [r.address_line, r.barangay_name, r.city, r.province].filter(Boolean).join(', '), barangay_psgc: r.psgc_code,
        health_district: r.district_code, operational_status: r.operational_status, publication_status: r.publication_status,
        location_status: r.location_status, coordinate_source: r.coordinate_source, phones: r.phones, emails: r.emails,
        website: r.website, operating_hours: r.operating_hours, is_24_hours: r.is_24_hours, services: r.services,
        access_restrictions: r.access_restrictions, source: r.source_name, source_reference: r.source_reference, last_verified_at: r.last_verified_at
      }
    }))
  };
  await activity.log(req, { action: 'export.geojson', summary: `Exported ${rows.length} facilities (GeoJSON)` });
  res.attachment(`lipeno-healthconnect-facilities-${repo.today()}.geojson`).type('application/geo+json').send(JSON.stringify(fc, null, 1));
});

router.get('/export/services.csv', async (req, res) => {
  const { rows } = await db.query(`
    SELECT f.facility_code, f.name AS facility_name, s.code AS service_code, s.name AS service_name, fs.availability_status,
           fs.verification_status, fs.service_schedule, fs.service_notes, fs.last_verified_at, ds.name AS source
      FROM facility_services fs JOIN healthcare_facilities f ON f.id = fs.facility_id JOIN healthcare_services s ON s.id = fs.service_id
      LEFT JOIN data_sources ds ON ds.id = fs.source_id
     WHERE f.archived_at IS NULL ORDER BY f.facility_code, s.name`);
  const columns = ['facility_code', 'facility_name', 'service_code', 'service_name', 'availability_status', 'verification_status', 'service_schedule', 'service_notes', 'last_verified_at', 'source'];
  const csv = stringify(rows.map(r => columns.map(c => safeCell(r[c]))), { header: true, columns, bom: true });
  res.attachment(`lipeno-healthconnect-services-${repo.today()}.csv`).type('text/csv').send(csv);
});

router.get('/import/template.csv', (req, res) => {
  res.attachment('facility-import-template.csv').type('text/csv').send(stringify([], { header: true, columns: IMPORT_COLUMNS, bom: true }));
});

/* ---------- import: preview ---------- */
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024, files: 1 } });

async function lookups() {
  const [cats, owners, brgys, districts, services, sources] = await Promise.all([
    db.query('SELECT id, code FROM facility_categories WHERE archived_at IS NULL'),
    db.query('SELECT id, code FROM ownership_types WHERE archived_at IS NULL'),
    db.query('SELECT id, name, psgc_code FROM barangays WHERE archived_at IS NULL'),
    db.query('SELECT id, code FROM health_districts WHERE archived_at IS NULL'),
    db.query('SELECT id, code FROM healthcare_services WHERE archived_at IS NULL'),
    db.query('SELECT id, name FROM data_sources WHERE archived_at IS NULL')
  ]);
  const map = (rows, k) => new Map(rows.map(r => [String(r[k]).toLowerCase(), r.id]));
  return {
    cat: map(cats.rows, 'code'), owner: map(owners.rows, 'code'), brgyPsgc: map(brgys.rows, 'psgc_code'), brgyName: map(brgys.rows, 'name'),
    district: map(districts.rows, 'code'), service: map(services.rows, 'code'), source: map(sources.rows, 'name')
  };
}

function parseHours(text) {
  if (!text) return [];
  const rows = [];
  for (const part of String(text).split(';').map(s => s.trim()).filter(Boolean)) {
    const m = part.match(/^(Sun|Mon|Tue|Wed|Thu|Fri|Sat)\s+(\d{2}:\d{2})-(\d{2}:\d{2})$/i);
    if (!m) throw new Error(`Operating hours "${part}" must look like "Mon 08:00-17:00".`);
    rows.push({ day: DAYS.findIndex(d => d.toLowerCase() === m[1].toLowerCase()), opens: m[2], closes: m[3] });
  }
  return rows;
}

/** Converts one CSV row into a facility request body + list of problems */
async function rowToBody(row, L, existing) {
  const errors = [], warnings = [];
  const get = k => { const val = unsafeCell(row[k]); return val === undefined ? undefined : String(val).trim(); };
  const has = k => Object.prototype.hasOwnProperty.call(row, k);
  const body = existing ? { ...existing } : {};
  const set = (k, val) => { body[k] = val === '' ? null : val; };

  if (has('name')) set('name', get('name'));
  if (has('alternate_names')) body.alternate_names = (get('alternate_names') || '').split(';').map(s => s.trim()).filter(Boolean);
  if (has('category_code')) {
    const id = L.cat.get((get('category_code') || '').toLowerCase());
    if (!id) errors.push(`Unknown category_code "${get('category_code')}".`); else body.primary_category_id = id;
  }
  if (has('additional_categories')) {
    const ids = [];
    for (const codeVal of (get('additional_categories') || '').split('|').map(s => s.trim().toLowerCase()).filter(Boolean)) {
      const id = L.cat.get(codeVal);
      if (!id) errors.push(`Unknown additional category "${codeVal}".`); else ids.push(id);
    }
    body.additional_category_ids = ids;
  }
  if (has('ownership_code')) {
    const val = (get('ownership_code') || '').toLowerCase();
    if (!val) body.ownership_type_id = null;
    else if (!L.owner.get(val)) errors.push(`Unknown ownership_code "${val}".`);
    else body.ownership_type_id = L.owner.get(val);
  }
  for (const k of ['managing_institution', 'description', 'additional_info', 'hours_notes', 'access_restrictions', 'service_availability_notes', 'source_reference', 'city', 'province']) {
    if (has(k)) set(k, get(k));
  }
  if (has('street_address')) set('address_line', get('street_address'));
  if (has('barangay_psgc') || has('barangay_name')) {
    const psgcVal = (get('barangay_psgc') || '').toLowerCase();
    const nameVal = (get('barangay_name') || '').toLowerCase();
    const id = (psgcVal && L.brgyPsgc.get(psgcVal)) || (nameVal && L.brgyName.get(nameVal)) || null;
    if ((psgcVal || nameVal) && !id) errors.push(`Unknown barangay "${get('barangay_psgc') || get('barangay_name')}".`);
    body.barangay_id = id;
  }
  if (has('health_district_code')) {
    const val = (get('health_district_code') || '').toLowerCase();
    if (val && !L.district.get(val)) errors.push(`Unknown health_district_code "${val}".`);
    body.district_id = val ? L.district.get(val) : null;
  }
  if (has('latitude') || has('longitude')) {
    const lat = get('latitude'), lng = get('longitude');
    const newLat = lat ? Number(lat) : null, newLng = lng ? Number(lng) : null;
    const changed = !existing || existing.latitude !== newLat || existing.longitude !== newLng;
    body.latitude = newLat; body.longitude = newLng;
    if (newLat !== null && newLng !== null) {
      const chk = await geo.validateLipaCoordinate(newLat, newLng);
      if (!chk.ok) errors.push(chk.reason);
      else if (chk.warning) warnings.push(chk.warning);
      if (changed) {
        body.coordinate_source = (get('coordinate_source') || 'csv_import').toLowerCase();
        body.location_status = 'pending_verification';   // imported coordinates are never treated as verified
      }
      if (chk.ok && !body.barangay_id) {
        const hit = await geo.barangayAt(newLat, newLng);
        if (hit) { body.barangay_id = hit.id || L.brgyPsgc.get(String(hit.psgc_code).toLowerCase()) || null; if (body.barangay_id) warnings.push(`Barangay set to ${hit.name} from the coordinates.`); }
      }
    }
  }
  if (has('gps_accuracy_meters') && get('gps_accuracy_meters')) body.gps_accuracy_meters = Number(get('gps_accuracy_meters'));
  if (has('operational_status')) {
    const val = get('operational_status');
    if (val && !OPERATIONAL_CODES.includes(val)) errors.push(`Unknown operational_status "${val}".`); else set('operational_status', val || 'unknown');
  }
  if (has('is_24_hours')) body.is_24_hours = /^(yes|true|1|y)$/i.test(get('is_24_hours') || '');
  if (has('operating_hours') && get('operating_hours')) {
    try { body.hours = parseHours(get('operating_hours')); } catch (e) { errors.push(e.message); }
  }
  if (has('phones') || has('emails') || has('website') || has('facebook')) {
    const contacts = [];
    for (const p of (get('phones') || '').split(';').map(s => s.trim()).filter(Boolean)) contacts.push({ type: /^(\+?63|0)9\d{2}/.test(p.replace(/[\s-]/g, '')) ? 'mobile' : 'landline', value: p });
    for (const e of (get('emails') || '').split(';').map(s => s.trim()).filter(Boolean)) contacts.push({ type: 'email', value: e });
    if (get('website')) contacts.push({ type: 'website', value: get('website') });
    if (get('facebook')) contacts.push({ type: 'facebook', value: get('facebook') });
    if (contacts[0]) contacts[0].is_primary = true;
    body.contacts = contacts;
  }
  if (has('services') && get('services')) {
    const list = [];
    for (const part of get('services').split('|').map(s => s.trim()).filter(Boolean)) {
      const [codeVal, statusVal = 'pending_verification'] = part.split(':').map(s => s.trim());
      const id = L.service.get(codeVal.toLowerCase());
      if (!id) { errors.push(`Unknown service code "${codeVal}".`); continue; }
      if (!AVAILABILITY_CODES.includes(statusVal)) { errors.push(`Unknown availability "${statusVal}" for ${codeVal}.`); continue; }
      list.push({ service_id: id, status: statusVal, verification_status: 'pending_verification' });
    }
    body.services = list;
  }
  if (has('primary_source')) {
    const val = (get('primary_source') || '').toLowerCase();
    if (val && !L.source.get(val)) errors.push(`Unknown primary_source "${get('primary_source')}". Add it under Sources first.`);
    body.primary_source_id = val ? L.source.get(val) : null;
  }
  if (!body.name) errors.push('name is required.');
  if (!body.primary_category_id) errors.push('category_code is required.');
  return { body, errors, warnings };
}

/** Existing record in the same shape the editor uses */
async function existingBody(id) {
  const f = await repo.getFacility(id, { admin: true });
  return {
    name: f.name, alternate_names: f.alternateNames, primary_category_id: f.category.id, ownership_type_id: f.ownership ? f.ownership.id : null,
    managing_institution: f.managingInstitution, description: f.description, additional_info: f.additionalInfo,
    address_line: f.address.line, barangay_id: f.address.barangay ? f.address.barangay.id : null, district_id: f.address.explicitDistrictId,
    city: f.address.city, province: f.address.province,
    latitude: f.location ? f.location.lat : null, longitude: f.location ? f.location.lng : null,
    location_status: f.locationMeta.status, coordinate_source: f.locationMeta.source, location_source_id: f.locationMeta.sourceId,
    gps_accuracy_meters: f.locationMeta.gpsAccuracyMeters, is_24_hours: f.is24Hours, hours_notes: f.hoursNotes,
    access_restrictions: f.accessRestrictions, service_availability_notes: f.serviceAvailabilityNotes, operational_status: f.operationalStatus,
    primary_source_id: f.source ? f.source.id : null, source_reference: f.sourceReference, verification_notes: f.verificationNotes
  };
}

/* ---------- GeoJSON (RFC 7946) → import rows ---------- */
// property names written by the GeoJSON export (and common GIS names) mapped to import columns, so files
// exported here, edited in QGIS or ArcGIS, and imported again round-trip without renaming fields
const GEOJSON_ALIASES = {
  category: 'category_code', ownership: 'ownership_code', health_district: 'health_district_code', source: 'primary_source',
  street: 'street_address', address_line: 'street_address', psgc: 'barangay_psgc', barangay: 'barangay_name', phone: 'phones', email: 'emails'
};
const GEOJSON_IGNORED = ['category_name', 'address', 'publication_status', 'location_status', 'last_verified_at', 'updated_at', 'location_verified_at',
  'ownership_name', 'health_district_code_name', 'latitude', 'longitude', 'id', 'fid'];
// study-area envelope used to recognise [latitude, longitude] pairs written in the wrong order
const ENV = { latMin: 13.8, latMax: 14.1, lngMin: 121.0, lngMax: 121.35 };

/**
 * Validates a GeoJSON text against RFC 7946 for facility import and converts each Feature to an import row.
 * Returns { rows: [{ index, row, errors, warnings }], unknownProperties }. Throws HttpError for file-level problems.
 */
function geojsonToRows(text) {
  let gj;
  try { gj = JSON.parse(String(text).replace(/^﻿/, '')); } catch (e) { throw new HttpError(400, `The file is not valid JSON: ${e.message}`); }
  if (!gj || typeof gj !== 'object') throw new HttpError(400, 'The file is not a GeoJSON object.');
  if (gj.crs) {
    const name = String((gj.crs.properties && gj.crs.properties.name) || '');
    if (!/CRS84|EPSG:{1,2}4326$/i.test(name)) {
      throw new HttpError(400, `The file declares the coordinate reference system "${name || 'unknown'}". RFC 7946 GeoJSON must use WGS 84 longitude/latitude (EPSG:4326). Reproject it first (QGIS: Export > Save Features As, CRS EPSG:4326).`);
    }
  }
  const features = gj.type === 'FeatureCollection' ? gj.features : gj.type === 'Feature' ? [gj] : null;
  if (!Array.isArray(features)) throw new HttpError(400, 'GeoJSON must be a FeatureCollection (or a single Feature) of facility points.');
  if (!features.length) throw new HttpError(400, 'The GeoJSON file has no features.');
  if (features.length > 2000) throw new HttpError(400, 'At most 2,000 features per import.');
  const unknown = new Set();
  const rows = features.map((ft, index) => {
    const errors = [], warnings = [];
    const row = {};
    if (!ft || ft.type !== 'Feature') return { index, row, errors: ['Not a GeoJSON Feature.'], warnings };
    const props = ft.properties && typeof ft.properties === 'object' ? ft.properties : {};
    const keys = new Set(Object.keys(props).map(k => k.trim().toLowerCase()));
    for (const [k0, val] of Object.entries(props)) {
      const k = String(k0).trim().toLowerCase();
      // an explicit column wins over an alias (the OGC API writes both health_district and health_district_code)
      const alias = GEOJSON_ALIASES[k];
      const col = alias && !keys.has(alias) ? alias : k;
      if (GEOJSON_IGNORED.includes(k) || (alias && keys.has(alias))) continue;
      if (!IMPORT_COLUMNS.includes(col) && col !== 'barangay_name') { unknown.add(k0); continue; }
      if (val === null || val === undefined) continue;
      row[col] = typeof val === 'boolean' ? (val ? 'yes' : 'no') : typeof val === 'object' ? JSON.stringify(val) : String(val);
    }
    // the OGC API lists offered services as "cbc,xray"; the import format is "cbc:offered|xray:scheduled"
    if (row.services && !row.services.includes('|') && row.services.includes(',')) row.services = row.services.split(',').map(s => s.trim()).join('|');
    if (ft.id !== undefined && ft.id !== null && !row.facility_code && /^LHC-\d{5,}$/.test(String(ft.id))) row.facility_code = String(ft.id);
    const g = ft.geometry;
    if (g === null || g === undefined) {
      warnings.push('No geometry: the record is imported without coordinates.');
    } else if (g.type !== 'Point') {
      errors.push(`Geometry type ${g.type || 'unknown'} is not supported: facilities must be Point features.`);
    } else if (!Array.isArray(g.coordinates) || g.coordinates.length < 2 || g.coordinates.length > 3 || !g.coordinates.every(n => typeof n === 'number' && Number.isFinite(n))) {
      errors.push('Point coordinates must be [longitude, latitude] numbers.');
    } else {
      const [lng, lat] = g.coordinates;
      if (g.coordinates.length === 3) warnings.push('The altitude value was ignored.');
      if (lng >= ENV.latMin && lng <= ENV.latMax && lat >= ENV.lngMin && lat <= ENV.lngMax) {
        errors.push(`Coordinates [${lng}, ${lat}] look like [latitude, longitude]. GeoJSON (RFC 7946) requires [longitude, latitude]; swap them and import again.`);
      } else if (Math.abs(lng) > 180 || Math.abs(lat) > 90) {
        errors.push(`Coordinates [${lng}, ${lat}] are out of range (longitude -180..180, latitude -90..90).`);
      } else {
        row.longitude = String(lng);
        row.latitude = String(lat);
        if (!row.coordinate_source) row.coordinate_source = 'geojson_import';
      }
    }
    return { index, row, errors, warnings };
  });
  return { rows, unknownProperties: [...unknown] };
}

router.post('/import/preview', requireSuper, upload.single('file'), async (req, res) => {
  if (!req.file) throw new HttpError(400, 'Choose a CSV or GeoJSON file.');
  const isGeoJson = /\.(geo)?json$/i.test(req.file.originalname) || /json/.test(req.file.mimetype || '');
  let records, unknownCols, pre = [], firstRow = 2, rowLabel = 'row';
  if (isGeoJson) {
    const parsed = geojsonToRows(req.file.buffer.toString('utf8'));
    records = parsed.rows.map(r => r.row);
    pre = parsed.rows;
    unknownCols = parsed.unknownProperties;
    firstRow = 1; rowLabel = 'feature';
  } else {
    try {
      records = parse(req.file.buffer, { columns: h => h.map(c => String(c).trim().toLowerCase()), bom: true, skip_empty_lines: true, trim: true, relax_column_count: true });
    } catch (e) {
      throw new HttpError(400, `The file could not be read as CSV: ${e.message}`);
    }
    if (!records.length) throw new HttpError(400, 'The CSV file has no data rows.');
    if (records.length > 2000) throw new HttpError(400, 'At most 2,000 rows per import.');
    unknownCols = Object.keys(records[0]).filter(c => !COLUMNS.includes(c));
  }
  const L = await lookups();
  const preview = [];
  const seenKeys = new Set();
  for (let i = 0; i < records.length; i++) {
    const row = records[i];
    const preErrors = pre[i] ? pre[i].errors : [], preWarnings = pre[i] ? pre[i].warnings : [];
    if (preErrors.length) { preview.push({ row: i + firstRow, action: 'skip', name: row.name, errors: preErrors, warnings: preWarnings, duplicates: [] }); continue; }
    const code = (row.facility_code || '').trim();
    let existingId = null, existing = null;
    if (code) {
      const { rows } = await db.query('SELECT id FROM healthcare_facilities WHERE facility_code = $1', [code]);
      if (!rows[0]) { preview.push({ row: i + firstRow, action: 'skip', name: row.name, errors: [`facility_code ${code} does not exist (leave it empty to create a new record).`], warnings: [], duplicates: [] }); continue; }
      existingId = rows[0].id;
      existing = await existingBody(existingId);
    }
    const { body, errors, warnings: rowWarnings } = await rowToBody(row, L, existing);
    const warnings = [...preWarnings, ...rowWarnings];
    let duplicates = [];
    if (!errors.length) {
      duplicates = await repo.findDuplicates({ name: body.name, latitude: body.latitude, longitude: body.longitude, barangay_id: body.barangay_id }, existingId);
      const key = `${String(body.name).toLowerCase()}|${body.latitude ?? ''}|${body.longitude ?? ''}`;
      if (seenKeys.has(key)) errors.push('Duplicate of an earlier row in this file.');
      seenKeys.add(key);
    }
    preview.push({
      row: i + firstRow, action: errors.length ? 'skip' : existingId ? 'update' : 'create', id: existingId, code: code || null,
      name: body.name, errors, warnings, duplicates, body: errors.length ? undefined : body
    });
  }
  const token = crypto.randomBytes(16).toString('hex');
  req.session.importPreview = { token, createdAt: Date.now(), fileName: req.file.originalname, format: isGeoJson ? 'geojson' : 'csv', rows: preview.filter(p => p.action !== 'skip').map(p => ({ row: p.row, id: p.id, body: p.body, duplicate: p.duplicates.length > 0 })) };
  res.json({
    token, fileName: req.file.originalname, format: isGeoJson ? 'geojson' : 'csv', rowLabel, unknownColumns: unknownCols,
    summary: {
      total: preview.length,
      create: preview.filter(p => p.action === 'create').length,
      update: preview.filter(p => p.action === 'update').length,
      skip: preview.filter(p => p.action === 'skip').length,
      duplicates: preview.filter(p => p.duplicates && p.duplicates.length).length
    },
    rows: preview.map(({ body, ...rest }) => rest)
  });
});

/* ---------- import: commit ---------- */
router.post('/import/commit', requireSuper, async (req, res) => {
  const p = req.session.importPreview;
  if (!p || p.token !== req.body.token) throw new HttpError(400, 'The import preview has expired. Upload the file again.');
  if (Date.now() - p.createdAt > 30 * 60 * 1000) throw new HttpError(400, 'The import preview is older than 30 minutes. Upload the file again.');
  const includeDuplicates = v.bool(req.body.include_duplicates);
  const submit = v.bool(req.body.submit_for_verification);
  const results = [];
  for (const r of p.rows) {
    if (r.duplicate && !includeDuplicates) { results.push({ row: r.row, ok: false, error: 'Skipped: possible duplicate.' }); continue; }
    try {
      const body = { ...r.body, ignore_duplicates: true, submit_for_verification: submit && r.body.latitude !== null && r.body.latitude !== undefined };
      const { id } = await repo.saveFacility(req, body, r.id || null);
      if (!r.id) await db.query(`UPDATE facility_verifications SET action = 'import', remarks = $2 WHERE facility_id = $1 AND action = 'create'`, [id, `Imported from ${p.fileName}, ${p.format === 'geojson' ? 'feature' : 'row'} ${r.row}.`]);
      results.push({ row: r.row, ok: true, id, action: r.id ? 'updated' : 'created' });
    } catch (err) {
      results.push({ row: r.row, ok: false, error: err.status || err.constraint ? err.message : 'Unexpected error' });
    }
  }
  delete req.session.importPreview;
  const ok = results.filter(x => x.ok).length;
  const fmt = p.format === 'geojson' ? 'GeoJSON' : 'CSV';
  await activity.log(req, { action: `import.${p.format || 'csv'}`, summary: `${fmt} import ${p.fileName}: ${ok} saved, ${results.length - ok} skipped/failed` });
  res.json({ ok, failed: results.length - ok, results });
});

/* ---------- JSON data backup (no password hashes or tokens) ---------- */
router.get('/backup.json', requireSuper, async (req, res) => {
  const tables = ['roles', 'health_districts', 'barangays', 'city_boundaries', 'ownership_types', 'facility_categories', 'service_categories',
    'healthcare_services', 'service_keywords', 'data_sources', 'healthcare_facilities', 'facility_locations', 'facility_alternate_names',
    'facility_category_assignments', 'facility_contacts', 'facility_operating_hours', 'facility_schedule_exceptions', 'facility_images',
    'facility_services', 'facility_verifications', 'administrator_facilities', 'user_roles', 'user_profiles', 'user_favorites',
    'admin_access_requests', 'system_settings'];
  const out = { generated_at: new Date().toISOString(), note: 'Logical data export. Password hashes, tokens, and sessions are excluded. For a full restorable backup use `npm run db:backup` (pg_dump).', tables: {} };
  for (const t of tables) out.tables[t] = (await db.query(`SELECT * FROM ${t}`)).rows;
  out.tables.users = (await db.query('SELECT id, username, email, account_status, email_verified_at, created_at, archived_at FROM users')).rows;
  await activity.log(req, { action: 'backup.json', summary: 'Downloaded JSON data backup' });
  res.attachment(`lipeno-healthconnect-backup-${repo.today()}.json`).type('application/json').send(JSON.stringify(out));
});

module.exports = router;
module.exports.geojsonToRows = geojsonToRows;
