/* ============================================================
   facilities.js — facility data access, validation, workflow,
   coordinate (location) management
   ============================================================ */
const db = require('./db');
const config = require('../config');
const v = require('../services/validate');
const geo = require('../services/geo');
const spatial = require('../services/spatial');
const settings = require('../services/settings');
const activity = require('../services/activity');
const { HttpError } = v;
const {
  AVAILABILITY_CODES, PUBLIC_AVAILABILITY, VERIFICATION_CODES, OPERATIONAL_CODES, CONTACT_CODES,
  COORDINATE_SOURCE_CODES, PUBLICATION_CODES
} = require('./constants');

const today = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10); // Asia/Manila date
const round6 = n => (n === null || n === undefined ? null : Math.round(Number(n) * 1e6) / 1e6);

/* =========================================================
   READ
   ========================================================= */
const BASE_SELECT = `
  SELECT f.*, c.code AS category_code, c.name AS category_name, c.icon AS category_icon, c.color AS category_color,
         o.code AS ownership_code, o.name AS ownership_name,
         l.id AS location_id, l.address_line, l.barangay_id, l.district_id AS explicit_district_id, l.city, l.province,
         l.latitude, l.longitude, l.coordinate_source, l.location_source_id, l.gps_accuracy_meters, l.boundary_distance_meters,
         l.verification_status AS location_status, l.verification_notes AS location_notes, l.shared_location_confirmed,
         l.collected_at AS location_collected_at, l.verified_at AS location_verified_at,
         b.name AS barangay_name, b.psgc_code AS barangay_psgc,
         COALESCE(ld.id, bd.id) AS district_id, COALESCE(ld.name, bd.name) AS district_name, COALESCE(ld.code, bd.code) AS district_code,
         ps.name AS primary_source_name, ps.url AS primary_source_url, ps.attribution AS primary_source_attribution, ps.source_type AS primary_source_type,
         ls.name AS location_source_name,
         lv.full_name AS last_verified_by_name, cu.full_name AS created_by_name,
         uu.full_name AS updated_by_name, uu.organization AS updated_by_org, lvu.full_name AS location_verified_by_name
    FROM healthcare_facilities f
    JOIN facility_categories c ON c.id = f.primary_category_id
    LEFT JOIN ownership_types o ON o.id = f.ownership_type_id
    LEFT JOIN facility_locations l ON l.facility_id = f.id
    LEFT JOIN barangays b ON b.id = l.barangay_id
    LEFT JOIN health_districts ld ON ld.id = l.district_id
    LEFT JOIN health_districts bd ON bd.id = b.district_id
    LEFT JOIN data_sources ps ON ps.id = f.primary_source_id
    LEFT JOIN data_sources ls ON ls.id = l.location_source_id
    LEFT JOIN user_display_names lv ON lv.id = f.last_verified_by
    LEFT JOIN user_display_names cu ON cu.id = f.created_by
    LEFT JOIN user_display_names uu ON uu.id = f.updated_by
    LEFT JOIN user_display_names lvu ON lvu.id = l.verified_by`;

const groupBy = (rows, key) => rows.reduce((m, r) => { (m[r[key]] = m[r[key]] || []).push(r); return m; }, {});

async function children(ids, { publicOnly }) {
  const empty = { contacts: {}, hours: {}, services: {}, images: {}, categories: {}, names: {}, exceptions: {} };
  if (!ids.length) return empty;
  const [contacts, hours, services, images, categories, names, exceptions] = await Promise.all([
    db.query(`SELECT fc.id, fc.facility_id, fc.contact_type, fc.value, fc.label, fc.is_primary, fc.sort_order, fc.source_id, ds.name AS source_name
                FROM facility_contacts fc LEFT JOIN data_sources ds ON ds.id = fc.source_id
               WHERE fc.facility_id = ANY($1) ORDER BY fc.is_primary DESC, fc.sort_order, fc.id`, [ids]),
    db.query(`SELECT id, facility_id, day_of_week, to_char(opens_at, 'HH24:MI') AS opens_at, to_char(closes_at, 'HH24:MI') AS closes_at, is_closed, notes
                FROM facility_operating_hours WHERE facility_id = ANY($1) ORDER BY day_of_week, opens_at NULLS FIRST`, [ids]),
    db.query(`SELECT fs.id AS facility_service_id, fs.facility_id, fs.service_id, s.code, s.name, s.icon, sc.code AS category_code, sc.name AS category_name,
                     fs.availability_status, fs.verification_status, fs.service_schedule, fs.service_notes, fs.source_id, ds.name AS source_name,
                     fs.last_verified_at, fs.updated_at, vu.full_name AS verified_by_name
                FROM facility_services fs
                JOIN healthcare_services s ON s.id = fs.service_id
                JOIN service_categories sc ON sc.id = s.service_category_id
                LEFT JOIN data_sources ds ON ds.id = fs.source_id
                LEFT JOIN user_display_names vu ON vu.id = fs.verified_by
               WHERE fs.facility_id = ANY($1)
                 ${publicOnly ? `AND fs.verification_status = 'verified' AND fs.availability_status = ANY($2)
                                 AND s.service_status = 'active' AND s.archived_at IS NULL` : ''}
               ORDER BY sc.sort_order, s.sort_order, s.name`, publicOnly ? [ids, PUBLIC_AVAILABILITY] : [ids]),
    db.query(`SELECT id, facility_id, file_name, caption, credit, is_primary FROM facility_images
               WHERE facility_id = ANY($1) ORDER BY is_primary DESC, id`, [ids]),
    db.query(`SELECT a.facility_id, c.id, c.code, c.name, c.icon, c.color FROM facility_category_assignments a
                JOIN facility_categories c ON c.id = a.category_id
               WHERE a.facility_id = ANY($1) ${publicOnly ? 'AND c.archived_at IS NULL AND c.is_active' : ''}
               ORDER BY c.sort_order, c.name`, [ids]),
    db.query(`SELECT facility_id, alternate_name FROM facility_alternate_names WHERE facility_id = ANY($1) ORDER BY id`, [ids]),
    db.query(`SELECT id, facility_id, start_date, end_date, is_closed, to_char(opens_at, 'HH24:MI') AS opens_at,
                     to_char(closes_at, 'HH24:MI') AS closes_at, description
                FROM facility_schedule_exceptions
               WHERE facility_id = ANY($1) ${publicOnly ? 'AND end_date >= (now() AT TIME ZONE \'Asia/Manila\')::date' : ''}
               ORDER BY start_date`, [ids])
  ]);
  return {
    contacts: groupBy(contacts.rows, 'facility_id'), hours: groupBy(hours.rows, 'facility_id'),
    services: groupBy(services.rows, 'facility_id'), images: groupBy(images.rows, 'facility_id'),
    categories: groupBy(categories.rows, 'facility_id'), names: groupBy(names.rows, 'facility_id'),
    exceptions: groupBy(exceptions.rows, 'facility_id')
  };
}

function shapeFacility(f, ch, { admin, showAdminNames }) {
  const contacts = ch.contacts[f.id] || [];
  const first = types => (contacts.find(c => types.includes(c.contact_type)) || {}).value || null;
  const located = f.latitude !== null && f.latitude !== undefined;
  const out = {
    id: f.id,
    code: f.facility_code,
    name: f.name,
    alternateNames: (ch.names[f.id] || []).map(n => n.alternate_name),
    category: { id: f.primary_category_id, code: f.category_code, name: f.category_name, icon: f.category_icon, color: f.category_color },
    additionalCategories: (ch.categories[f.id] || []).map(c => ({ id: c.id, code: c.code, name: c.name, icon: c.icon, color: c.color })),
    ownership: f.ownership_code ? { id: f.ownership_type_id, code: f.ownership_code, name: f.ownership_name } : null,
    managingInstitution: f.managing_institution,
    description: f.description,
    additionalInfo: f.additional_info,
    address: {
      line: f.address_line,
      street: f.address_line,
      barangay: f.barangay_id ? { id: f.barangay_id, name: f.barangay_name, psgc: f.barangay_psgc } : null,
      district: f.district_id ? { id: f.district_id, code: f.district_code, name: f.district_name } : null,
      explicitDistrictId: f.explicit_district_id,
      city: f.city || 'Lipa City',
      province: f.province || 'Batangas',
      full: [f.address_line, f.barangay_name, f.city || 'Lipa City', f.province || 'Batangas'].filter(Boolean).join(', ')
    },
    location: located ? { lat: f.latitude, lng: f.longitude } : null,
    locationStatus: f.location_status || 'pending_verification',
    locationVerifiedAt: f.location_verified_at || null,
    coordinateSource: located ? f.coordinate_source : null,
    contacts: contacts.map(c => ({ id: c.id, type: c.contact_type, value: c.value, label: c.label, isPrimary: c.is_primary, sourceId: c.source_id, source: c.source_name })),
    phone: first(['landline', 'mobile', 'hotline']),
    email: first(['email']),
    website: first(['website']),
    social: first(['facebook', 'other_social']),
    is24Hours: f.is_24_hours,
    hours: (ch.hours[f.id] || []).map(h => ({ id: h.id, day: h.day_of_week, opens: h.opens_at, closes: h.closes_at, closed: h.is_closed, notes: h.notes })),
    hoursNotes: f.hours_notes,
    scheduleExceptions: (ch.exceptions[f.id] || []).map(e => ({ id: e.id, startDate: e.start_date, endDate: e.end_date, closed: e.is_closed, opens: e.opens_at, closes: e.closes_at, description: e.description })),
    services: (ch.services[f.id] || []).map(s => ({
      id: s.service_id, facilityServiceId: s.facility_service_id, code: s.code, name: s.name, icon: s.icon,
      category: s.category_code, categoryName: s.category_name, status: s.availability_status,
      verificationStatus: s.verification_status, schedule: s.service_schedule, notes: s.service_notes,
      sourceId: s.source_id, source: s.source_name, lastVerifiedAt: s.last_verified_at,
      verifiedBy: admin ? s.verified_by_name : undefined
    })),
    serviceAvailabilityNotes: f.service_availability_notes,
    accessRestrictions: f.access_restrictions,
    operationalStatus: f.operational_status,
    images: (ch.images[f.id] || []).map(i => ({ id: i.id, url: `${config.apiPublicUrl}/uploads/${encodeURIComponent(i.file_name)}`, caption: i.caption, credit: i.credit, isPrimary: i.is_primary })),
    source: f.primary_source_name ? { id: f.primary_source_id, name: f.primary_source_name, url: f.primary_source_url, attribution: f.primary_source_attribution, type: f.primary_source_type } : null,
    sourceReference: f.source_reference,
    verificationStatus: f.publication_status === 'published' ? 'verified' : f.publication_status,
    lastVerifiedAt: f.last_verified_at,
    updatedAt: f.updated_at,
    updatedByLabel: showAdminNames ? (f.updated_by_name || 'Authorized administrator') : (f.updated_by_org || 'Authorized administrator'),
    publishedAt: f.published_at
  };
  if (admin) {
    Object.assign(out, {
      publicationStatus: f.publication_status,
      locationMeta: {
        status: f.location_status || 'pending_verification', source: f.coordinate_source, sourceId: f.location_source_id,
        sourceName: f.location_source_name, gpsAccuracyMeters: f.gps_accuracy_meters, boundaryDistanceMeters: f.boundary_distance_meters,
        notes: f.location_notes, sharedConfirmed: f.shared_location_confirmed, collectedAt: f.location_collected_at,
        verifiedAt: f.location_verified_at, verifiedBy: f.location_verified_by_name
      },
      osm: f.osm_id ? { type: f.osm_type, id: Number(f.osm_id) } : null,
      lastVerifiedBy: f.last_verified_by_name,
      verificationNotes: f.verification_notes,
      createdAt: f.created_at,
      createdBy: f.created_by_name,
      updatedBy: f.updated_by_name,
      archivedAt: f.archived_at,
      createdById: f.created_by
    });
  }
  return out;
}

async function getFacility(id, { admin = false } = {}) {
  const { rows } = await db.query(`${BASE_SELECT} WHERE f.id = $1 ${admin ? '' : "AND f.publication_status = 'published'"}`, [id]);
  if (!rows[0]) return null;
  const ch = await children([id], { publicOnly: !admin });
  const out = shapeFacility(rows[0], ch, { admin, showAdminNames: await settings.get('show_admin_names_publicly') });
  if (admin) {
    const [hist, assigned] = await Promise.all([
      db.query(`SELECT fv.id, fv.action, fv.from_status, fv.to_status, fv.remarks, fv.created_at, u.full_name AS performed_by, ds.name AS source
                  FROM facility_verifications fv LEFT JOIN user_display_names u ON u.id = fv.performed_by LEFT JOIN data_sources ds ON ds.id = fv.source_id
                 WHERE fv.facility_id = $1 ORDER BY fv.created_at DESC, fv.id DESC LIMIT 100`, [id]),
      db.query(`SELECT u.id, u.full_name, u.email FROM administrator_facilities a JOIN user_display_names u ON u.id = a.user_id
                 WHERE a.facility_id = $1 ORDER BY u.full_name`, [id])
    ]);
    out.history = hist.rows;
    out.assignedUsers = assigned.rows;
  }
  return out;
}

async function getFacilityByCode(code) {
  const { rows } = await db.query(`SELECT id FROM healthcare_facilities WHERE facility_code = $1 AND publication_status = 'published'`, [code]);
  return rows[0] ? getFacility(rows[0].id) : null;
}

/** All published facilities with what the public map needs for client-side filtering */
async function listPublished() {
  const { rows } = await db.query(`${BASE_SELECT} WHERE f.publication_status = 'published' AND f.archived_at IS NULL ORDER BY f.name`);
  const ch = await children(rows.map(r => r.id), { publicOnly: true });
  const showAdminNames = await settings.get('show_admin_names_publicly');
  return rows.map(r => {
    const f = shapeFacility(r, ch, { admin: false, showAdminNames });
    // current and upcoming schedule exceptions stay: the "Open now" indicator and filter need them
    delete f.description; delete f.contacts; delete f.additionalInfo;
    f.services = f.services.map(s => ({ id: s.id, code: s.code, name: s.name, status: s.status, schedule: s.schedule }));
    f.image = f.images[0] ? f.images[0].url : null;
    delete f.images;
    return f;
  });
}

/* =========================================================
   VALIDATION
   ========================================================= */
async function lookupExists(table, id, label) {
  if (id === null) return null;
  const { rows } = await db.query(`SELECT id FROM ${table} WHERE id = $1 AND archived_at IS NULL`, [id]);
  if (!rows[0]) throw new HttpError(400, `${label} does not exist or is archived.`);
  return id;
}

/** Facility-table fields */
async function validateCore(body) {
  const out = {
    name: v.str(body.name, 'Facility name', { required: true, min: 3, max: 200 }),
    primary_category_id: v.int(body.primary_category_id ?? body.category_id, 'Primary category', { required: true, min: 1 }),
    ownership_type_id: v.int(body.ownership_type_id, 'Ownership', { min: 1 }),
    managing_institution: v.str(body.managing_institution, 'Managing institution', { max: 200 }),
    description: v.str(body.description, 'Description', { max: 4000 }),
    additional_info: v.str(body.additional_info, 'Additional information', { max: 2000 }),
    is_24_hours: v.bool(body.is_24_hours),
    hours_notes: v.str(body.hours_notes, 'Hours notes', { max: 500 }),
    access_restrictions: v.str(body.access_restrictions, 'Access restrictions', { max: 1000 }),
    service_availability_notes: v.str(body.service_availability_notes, 'Service availability notes', { max: 1000 }),
    operational_status: v.oneOf(body.operational_status, 'Operational status', OPERATIONAL_CODES, { fallback: 'unknown' }),
    primary_source_id: v.int(body.primary_source_id, 'Information source', { min: 1 }),
    source_reference: v.str(body.source_reference, 'Source reference', { max: 500 }),
    verification_notes: v.str(body.verification_notes, 'Verification notes', { max: 2000 })
  };
  out.name = out.name.replace(/\s+/g, ' ');
  await lookupExists('facility_categories', out.primary_category_id, 'Primary category');
  await lookupExists('ownership_types', out.ownership_type_id, 'Ownership type');
  await lookupExists('data_sources', out.primary_source_id, 'Information source');
  return out;
}

/** Parses "13.941234, 121.162345" style input (also tolerates °, N/E letters, and Google Maps "@lat,lng" URLs) */
function parseCoordinatePair(text) {
  const s = String(text || '').trim();
  const at = s.match(/@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/);
  const m = at || s.replace(/[°NnEe]/g, ' ').match(/(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)/);
  if (!m) return null;
  return { latitude: Number(m[1]), longitude: Number(m[2]) };
}

/**
 * Location fields (facility_locations). Applies verification rules:
 *  - moving coordinates resets verification (unless a Super Administrator confirms the new point now)
 *  - only Super Administrators can mark a location verified / requiring correction / shared building
 */
async function validateLocation(body, { user, existing }) {
  let lat = body.latitude, lng = body.longitude;
  if (body.coordinates && (v.isBlank(lat) || v.isBlank(lng))) {           // "lat, lng" pasted into one field
    const p = parseCoordinatePair(body.coordinates);
    if (!p) throw new HttpError(400, 'Coordinates must look like "13.941234, 121.162345".');
    lat = p.latitude; lng = p.longitude;
  }
  const out = {
    address_line: v.str(body.address_line ?? body.street_address, 'Address', { max: 300 }),
    barangay_id: v.int(body.barangay_id, 'Barangay', { min: 1 }),
    district_id: v.int(body.district_id ?? body.health_district_id, 'Health district', { min: 1 }),
    city: v.str(body.city, 'City', { max: 80 }) || 'Lipa City',
    province: v.str(body.province, 'Province', { max: 80 }) || 'Batangas',
    latitude: v.isBlank(lat) ? null : Number(lat),
    longitude: v.isBlank(lng) ? null : Number(lng),
    coordinate_source: v.oneOf(body.coordinate_source, 'Coordinate source', COORDINATE_SOURCE_CODES, { fallback: null }),
    location_source_id: v.int(body.location_source_id, 'Location source', { min: 1 }),
    gps_accuracy_meters: v.num(body.gps_accuracy_meters, 'GPS accuracy', { min: 0, max: 100000 }),
    verification_notes: v.str(body.location_notes, 'Location notes', { max: 1000 })
  };
  await lookupExists('barangays', out.barangay_id, 'Barangay');
  await lookupExists('health_districts', out.district_id, 'Health district');
  await lookupExists('data_sources', out.location_source_id, 'Location source');

  const notices = [];
  if ((out.latitude === null) !== (out.longitude === null)) throw new HttpError(400, 'Provide both latitude and longitude, or neither.');
  if (out.latitude !== null) {
    if (!Number.isFinite(out.latitude) || !Number.isFinite(out.longitude)) throw new HttpError(400, 'Latitude and longitude must be valid numbers.');
    const check = await spatial.checkPoint(out.latitude, out.longitude);
    if (!check.ok) throw new HttpError(400, check.reason, { swapped: !!check.swapped });
    out.latitude = round6(out.latitude);
    out.longitude = round6(out.longitude);
    out.boundary_distance_meters = check.outsideMeters || 0;
    if (check.warning) notices.push(check.warning);
    if (out.barangay_id === null && check.barangay) {
      let id = check.barangay.id;
      if (!id && check.barangay.psgc_code) {
        const { rows } = await db.query('SELECT id FROM barangays WHERE psgc_code = $1 AND archived_at IS NULL', [check.barangay.psgc_code]);
        id = rows[0] ? rows[0].id : null;
      }
      if (id) { out.barangay_id = id; notices.push(`Barangay set to ${check.barangay.name} from the map position.`); }
    }
  } else {
    out.boundary_distance_meters = null;
  }

  const prevLat = existing ? round6(existing.latitude) : null, prevLng = existing ? round6(existing.longitude) : null;
  const moved = out.latitude !== prevLat || out.longitude !== prevLng;
  const requested = v.oneOf(body.location_status, 'Location verification status', VERIFICATION_CODES, { fallback: null });
  const confirmNow = v.bool(body.verify_location_confirmed);

  if (out.latitude === null) {
    Object.assign(out, { coordinate_source: null, gps_accuracy_meters: null, collected_at: null, verification_status: 'pending_verification',
      verified_by: null, verified_at: null, shared_location_confirmed: false });
    return { loc: out, moved, notices };
  }
  out.coordinate_source = out.coordinate_source || (moved ? 'manual_entry' : (existing && existing.coordinate_source) || 'manual_entry');
  out.collected_at = moved || !existing || !existing.collected_at ? new Date() : existing.collected_at;
  if (!moved && v.isBlank(body.gps_accuracy_meters) && existing) out.gps_accuracy_meters = existing.gps_accuracy_meters;
  if (out.coordinate_source !== 'gps_capture' && moved) out.gps_accuracy_meters = out.gps_accuracy_meters ?? null;

  const prevStatus = existing ? existing.verification_status : 'pending_verification';
  let status;
  if (user.isSuper) {
    status = requested || prevStatus;
    if (moved && status === 'verified' && !confirmNow) {
      status = 'pending_verification';
      notices.push('The location changed, so it was set back to "Pending verification". Verify it again after checking the new position.');
    }
  } else {
    status = moved ? 'pending_verification' : prevStatus;
    if (requested && requested !== status && requested !== 'pending_verification') {
      notices.push('Only a Super Administrator can verify a location or mark it for correction.');
    }
  }
  out.verification_status = status;
  if (status === 'verified') {
    const keep = !moved && prevStatus === 'verified' && existing && existing.verified_at;
    out.verified_at = keep ? existing.verified_at : new Date();
    out.verified_by = keep ? existing.verified_by : user.id;
  } else {
    out.verified_at = null;
    out.verified_by = null;
  }
  out.shared_location_confirmed = user.isSuper && body.shared_location_confirmed !== undefined
    ? v.bool(body.shared_location_confirmed) && !moved
    : (!moved && existing ? existing.shared_location_confirmed : false);
  if (moved && prevLat !== null) notices.push('Coordinates updated.');
  return { loc: out, moved, notices };
}

function validateContacts(list) {
  if (!Array.isArray(list)) return null;
  if (list.length > 20) throw new HttpError(400, 'At most 20 contact entries are allowed.');
  const seen = new Set();
  let primarySeen = false;
  return list.map((c, i) => {
    const type = v.oneOf(c.contact_type ?? c.type, `Contact #${i + 1} type`, CONTACT_CODES, { required: true });
    let value;
    if (['landline', 'mobile', 'hotline', 'fax'].includes(type)) value = v.phone(c.value, `Contact #${i + 1} number`);
    else if (type === 'email') value = v.email(c.value, `Contact #${i + 1} email`);
    else value = v.url(c.value, `Contact #${i + 1} link`);
    if (!value) throw new HttpError(400, `Contact #${i + 1} value is required.`);
    const key = `${type}|${value.toLowerCase()}`;
    if (seen.has(key)) throw new HttpError(400, `Contact "${value}" is listed twice.`);
    seen.add(key);
    let isPrimary = v.bool(c.is_primary ?? c.isPrimary);
    if (isPrimary && primarySeen) isPrimary = false;
    if (isPrimary) primarySeen = true;
    return { type, value, label: v.str(c.label, 'Contact label', { max: 80 }), is_primary: isPrimary, sort_order: i, source_id: v.int(c.source_id ?? c.sourceId, 'Contact source', { min: 1 }) };
  });
}

function validateHours(list) {
  if (!Array.isArray(list)) return null;
  if (list.length > 28) throw new HttpError(400, 'Too many operating-hour rows.');
  const seen = new Set();
  return list.map((h, i) => {
    const day = v.int(h.day_of_week ?? h.day, `Hours row #${i + 1} day`, { required: true, min: 0, max: 6 });
    const closed = v.bool(h.is_closed ?? h.closed);
    const opens = closed ? null : v.time(h.opens_at ?? h.opens, `Hours row #${i + 1} opening time`);
    const closes = closed ? null : v.time(h.closes_at ?? h.closes, `Hours row #${i + 1} closing time`);
    if (!closed && (!opens || !closes)) throw new HttpError(400, `Hours row #${i + 1}: enter opening and closing times or mark the day as closed.`);
    if (!closed && opens === closes) throw new HttpError(400, `Hours row #${i + 1}: opening and closing times are the same. Use "Open 24 hours" instead.`);
    const key = `${day}|${opens || ''}`;
    if (seen.has(key)) throw new HttpError(400, `Hours row #${i + 1} duplicates another row for the same day.`);
    seen.add(key);
    return { day, opens, closes, closed, notes: v.str(h.notes, 'Hours note', { max: 200 }) };
  });
}

function validateScheduleExceptions(list) {
  if (!Array.isArray(list)) return null;
  if (list.length > 50) throw new HttpError(400, 'Too many schedule exceptions.');
  return list.map((e, i) => {
    const start = v.str(e.start_date ?? e.startDate, `Exception #${i + 1} start date`, { required: true, pattern: /^\d{4}-\d{2}-\d{2}$/, patternMsg: 'Dates must be YYYY-MM-DD.' });
    const end = v.str(e.end_date ?? e.endDate, `Exception #${i + 1} end date`, { pattern: /^\d{4}-\d{2}-\d{2}$/, patternMsg: 'Dates must be YYYY-MM-DD.' }) || start;
    if (end < start) throw new HttpError(400, `Exception #${i + 1}: the end date is before the start date.`);
    const closed = e.is_closed === undefined && e.closed === undefined ? true : v.bool(e.is_closed ?? e.closed);
    const opens = closed ? null : v.time(e.opens_at ?? e.opens, `Exception #${i + 1} opening time`);
    const closes = closed ? null : v.time(e.closes_at ?? e.closes, `Exception #${i + 1} closing time`);
    if (!closed && (!opens || !closes || opens === closes)) throw new HttpError(400, `Exception #${i + 1}: enter special opening and closing times, or mark it closed.`);
    return { start, end, closed, opens, closes, description: v.str(e.description, `Exception #${i + 1} description`, { required: true, min: 3, max: 200 }) };
  });
}

function validateServices(list, user) {
  if (!Array.isArray(list)) return null;
  if (list.length > 200) throw new HttpError(400, 'Too many service assignments.');
  const seen = new Set();
  return list.map((s, i) => {
    const serviceId = v.int(s.service_id ?? s.id, `Service #${i + 1}`, { required: true, min: 1 });
    if (seen.has(serviceId)) throw new HttpError(400, 'A service is assigned twice.');
    seen.add(serviceId);
    const status = v.oneOf(s.availability_status ?? s.status, `Service #${i + 1} availability`, AVAILABILITY_CODES, { fallback: 'pending_verification' });
    let verification = v.oneOf(s.verification_status ?? s.verificationStatus, `Service #${i + 1} verification`, VERIFICATION_CODES, { fallback: 'pending_verification' });
    if (status === 'pending_verification' && verification === 'verified') verification = 'pending_verification';
    if (verification === 'requires_correction' && !user.isSuper) verification = 'pending_verification';
    let verifiedAt = v.date(s.last_verified_at ?? s.lastVerifiedAt, `Service #${i + 1} verification date`);
    if (verification === 'verified' && !verifiedAt) verifiedAt = today();
    return {
      service_id: serviceId, status, verification,
      schedule: v.str(s.service_schedule ?? s.schedule_notes ?? s.schedule, 'Service schedule', { max: 300 }),
      notes: v.str(s.service_notes ?? s.notes, 'Service notes', { max: 500 }),
      source_id: v.int(s.source_id ?? s.sourceId, 'Service source', { min: 1 }),
      last_verified_at: verification === 'verified' ? verifiedAt : (verifiedAt || null),
      verified_by: verification === 'verified' ? user.id : null
    };
  });
}

async function validateAdditionalCategories(list, primaryId) {
  if (!Array.isArray(list)) return null;
  const ids = [...new Set(list.map(Number).filter(n => Number.isInteger(n) && n > 0 && n !== primaryId))];
  if (ids.length > 10) throw new HttpError(400, 'At most 10 additional categories.');
  if (ids.length) {
    const { rows } = await db.query('SELECT id FROM facility_categories WHERE id = ANY($1) AND archived_at IS NULL', [ids]);
    if (rows.length !== ids.length) throw new HttpError(400, 'An additional category does not exist or is archived.');
  }
  return ids;
}

/* =========================================================
   DUPLICATES + OVERLAPS
   ========================================================= */
/** Same/similar name within 150 m, or any facility within 15 m (soft warnings; the database blocks exact duplicates) */
async function findDuplicates({ name, latitude, longitude, barangay_id }, excludeId = null) {
  const normName = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (!normName) return [];
  const { rows } = await db.query(
    `SELECT f.id, f.facility_code, f.name, l.latitude, l.longitude, f.publication_status, b.name AS barangay_name, l.barangay_id
       FROM healthcare_facilities f LEFT JOIN facility_locations l ON l.facility_id = f.id LEFT JOIN barangays b ON b.id = l.barangay_id
      WHERE f.archived_at IS NULL AND ($2::int IS NULL OR f.id <> $2)
        AND (normalize_facility_name(f.name) = $1
             OR ($3::numeric IS NOT NULL AND l.latitude IS NOT NULL AND abs(l.latitude - $3) < 0.0015 AND abs(l.longitude - $4) < 0.0015))
      LIMIT 50`, [normName, excludeId, latitude ?? null, longitude ?? null]);
  const out = [];
  for (const r of rows) {
    const rName = r.name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const sameName = rName === normName || rName.includes(normName) || normName.includes(rName);
    let distanceM = null;
    if (latitude !== null && latitude !== undefined && r.latitude !== null) distanceM = Math.round(geo.haversineKm([latitude, longitude], [r.latitude, r.longitude]) * 1000);
    let reason = null;
    if (sameName && distanceM !== null && distanceM <= 150) reason = `Same name, ${distanceM} m away`;
    else if (sameName && distanceM === null && (barangay_id ?? null) === (r.barangay_id ?? null)) reason = 'Same name in the same barangay';
    else if (sameName && distanceM === null) reason = 'Same name';
    else if (distanceM !== null && distanceM <= 15) reason = `Different name at nearly the same position (${distanceM} m)`;
    if (reason) out.push({ id: r.id, code: r.facility_code, name: r.name, barangay: r.barangay_name, status: r.publication_status, distanceM, reason });
  }
  return out;
}

/** Other active facilities within `meters` of a point (shared building or misplaced pin) */
async function findOverlaps(lat, lng, excludeId, meters) {
  if (lat === null || lat === undefined) return [];
  const m = meters || await settings.get('location_overlap_meters');
  const sql = await spatial.distanceSql('$1', '$2', '$3');
  const { rows } = await db.query(
    `SELECT f.id, f.facility_code, f.name, l.shared_location_confirmed, round((${sql.distance})::numeric, 1) AS meters
       FROM facility_locations l JOIN healthcare_facilities f ON f.id = l.facility_id
      WHERE f.archived_at IS NULL AND l.latitude IS NOT NULL AND ($4::int IS NULL OR f.id <> $4) AND ${sql.within}
      ORDER BY 5 LIMIT 20`, [lat, lng, m, excludeId]);
  return rows.map(r => ({ id: r.id, code: r.facility_code, name: r.name, meters: Number(r.meters), sharedConfirmed: r.shared_location_confirmed }));
}

/* =========================================================
   WRITE
   ========================================================= */
async function replaceChildren(client, facilityId, { contacts, hours, services, exceptions, categories, names }, userId) {
  if (contacts) {
    await client.query('DELETE FROM facility_contacts WHERE facility_id = $1', [facilityId]);
    for (const c of contacts) {
      await client.query(`INSERT INTO facility_contacts (facility_id, contact_type, value, label, is_primary, sort_order, source_id)
                          VALUES ($1,$2,$3,$4,$5,$6,$7)`, [facilityId, c.type, c.value, c.label, c.is_primary, c.sort_order, c.source_id]);
    }
  }
  if (hours) {
    await client.query('DELETE FROM facility_operating_hours WHERE facility_id = $1', [facilityId]);
    for (const h of hours) {
      await client.query(`INSERT INTO facility_operating_hours (facility_id, day_of_week, opens_at, closes_at, is_closed, notes)
                          VALUES ($1,$2,$3,$4,$5,$6)`, [facilityId, h.day, h.opens, h.closes, h.closed, h.notes]);
    }
  }
  if (exceptions) {
    await client.query('DELETE FROM facility_schedule_exceptions WHERE facility_id = $1', [facilityId]);
    for (const e of exceptions) {
      await client.query(`INSERT INTO facility_schedule_exceptions (facility_id, start_date, end_date, is_closed, opens_at, closes_at, description, created_by)
                          VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [facilityId, e.start, e.end, e.closed, e.opens, e.closes, e.description, userId]);
    }
  }
  if (categories) {
    await client.query('DELETE FROM facility_category_assignments WHERE facility_id = $1', [facilityId]);
    for (const cid of categories) {
      await client.query('INSERT INTO facility_category_assignments (facility_id, category_id) VALUES ($1,$2)', [facilityId, cid]);
    }
  }
  if (names) {
    await client.query('DELETE FROM facility_alternate_names WHERE facility_id = $1', [facilityId]);
    const seen = new Set();
    for (const n of names) {
      if (seen.has(n.toLowerCase())) continue;
      seen.add(n.toLowerCase());
      await client.query('INSERT INTO facility_alternate_names (facility_id, alternate_name) VALUES ($1,$2)', [facilityId, n]);
    }
  }
  if (services) {
    const { rows: before } = await client.query(
      'SELECT service_id, availability_status, verification_status, service_schedule, service_notes, last_verified_at, verified_by FROM facility_services WHERE facility_id = $1', [facilityId]);
    const keep = services.map(s => s.service_id);
    await client.query('DELETE FROM facility_services WHERE facility_id = $1 AND NOT (service_id = ANY($2::int[]))', [facilityId, keep]);
    for (const s of services) {
      const prev = before.find(b => b.service_id === s.service_id);
      const unchanged = prev && prev.availability_status === s.status && prev.verification_status === s.verification
        && (prev.service_schedule || null) === s.schedule && (prev.service_notes || null) === s.notes;
      await client.query(
        `INSERT INTO facility_services (facility_id, service_id, availability_status, verification_status, service_schedule, service_notes,
                                        source_id, last_verified_at, verified_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT (facility_id, service_id) DO UPDATE SET
           availability_status = EXCLUDED.availability_status, verification_status = EXCLUDED.verification_status,
           service_schedule = EXCLUDED.service_schedule, service_notes = EXCLUDED.service_notes, source_id = EXCLUDED.source_id,
           last_verified_at = EXCLUDED.last_verified_at, verified_by = EXCLUDED.verified_by, updated_by = EXCLUDED.updated_by`,
        [facilityId, s.service_id, s.status, s.verification, s.schedule, s.notes, s.source_id,
          unchanged ? prev.last_verified_at : s.last_verified_at,
          unchanged ? prev.verified_by : s.verified_by, userId]);
    }
  }
}

async function upsertLocation(client, facilityId, loc) {
  const cols = ['address_line', 'barangay_id', 'district_id', 'city', 'province', 'latitude', 'longitude', 'coordinate_source',
    'location_source_id', 'gps_accuracy_meters', 'boundary_distance_meters', 'verification_status', 'verification_notes',
    'shared_location_confirmed', 'verified_by', 'collected_at', 'verified_at'];
  await client.query(
    `INSERT INTO facility_locations (facility_id, ${cols.join(', ')}) VALUES ($1, ${cols.map((_, i) => `$${i + 2}`).join(', ')})
     ON CONFLICT (facility_id) DO UPDATE SET ${cols.map(c => `${c} = EXCLUDED.${c}`).join(', ')}`,
    [facilityId, ...cols.map(c => (loc[c] === undefined ? null : loc[c]))]);
}

const SENSITIVE = ['name', 'primary_category_id', 'ownership_type_id'];

/** Creates or updates a facility from an admin request body. Returns { id, notices }. */
async function saveFacility(req, body, existingId = null) {
  const user = req.user;
  let existing = null, existingLoc = null;
  if (existingId) {
    const { rows } = await db.query('SELECT * FROM healthcare_facilities WHERE id = $1', [existingId]);
    existing = rows[0];
    if (!existing) throw new HttpError(404, 'Facility not found.');
    if (existing.publication_status === 'archived') throw new HttpError(400, 'Restore this archived record before editing it.');
    existingLoc = (await db.query('SELECT * FROM facility_locations WHERE facility_id = $1', [existingId])).rows[0] || null;
  }
  const core = await validateCore(body);
  const { loc, moved, notices } = await validateLocation(body, { user, existing: existingLoc });
  const contacts = validateContacts(body.contacts);
  const hours = validateHours(body.hours);
  const exceptions = validateScheduleExceptions(body.schedule_exceptions);
  const services = validateServices(body.services, user);
  const categories = await validateAdditionalCategories(body.additional_category_ids ?? body.additional_categories, core.primary_category_id);
  const names = body.alternate_names !== undefined || body.alternateNames !== undefined
    ? v.strList(body.alternate_names ?? body.alternateNames, 'Alternate names', { maxItems: 10, maxLen: 200 }).filter(n => n.length >= 2)
    : null;
  const submit = !existing && v.bool(body.submit_for_verification);
  if (submit && loc.latitude === null) throw new HttpError(400, 'Add the facility\'s coordinates before submitting it for verification. You can save it as a draft without coordinates.');

  if (!v.bool(body.ignore_duplicates)) {
    const dups = await findDuplicates({ name: core.name, latitude: loc.latitude, longitude: loc.longitude, barangay_id: loc.barangay_id }, existingId);
    if (dups.length) throw new HttpError(409, 'Possible duplicate facility records found. Review them, or save again with "ignore duplicates" checked if this is a different facility.', { duplicates: dups });
  }

  return db.tx(async client => {
    let id = existingId;
    const workflowNotes = [];
    if (!existing) {
      const status = submit ? 'pending_verification' : 'draft';
      const cols = Object.keys(core);
      const { rows } = await client.query(
        `INSERT INTO healthcare_facilities (${cols.join(', ')}, publication_status, created_by, updated_by)
         VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}, $${cols.length + 1}, $${cols.length + 2}, $${cols.length + 2})
         RETURNING id, facility_code`, [...cols.map(c => core[c]), status, user.id]);
      id = rows[0].id;
      await upsertLocation(client, id, loc);
      await client.query(`INSERT INTO facility_verifications (facility_id, action, to_status, remarks, source_id, performed_by)
                          VALUES ($1, 'create', $2, $3, $4, $5)`, [id, status, 'Record created.', core.primary_source_id, user.id]);
      if (!user.isSuper) {
        await client.query('INSERT INTO administrator_facilities (user_id, facility_id, assigned_by) VALUES ($1,$2,$1) ON CONFLICT DO NOTHING', [user.id, id]);
      }
      await activity.log(req, { action: 'facility.create', entityType: 'facility', entityId: id, summary: `Created ${core.name} (${rows[0].facility_code})` }, client);
    } else {
      const changed = SENSITIVE.filter(k => String(existing[k] ?? '') !== String(core[k] ?? ''));
      if (moved) changed.push('coordinates');
      if (existingLoc && String(existingLoc.barangay_id ?? '') !== String(loc.barangay_id ?? '')) changed.push('barangay');
      let next = existing.publication_status;
      // healthcare administrators changing identity/location of a reviewed record send it back for verification
      if (!user.isSuper && changed.length && ['verified', 'published', 'unpublished'].includes(next)) {
        next = 'pending_verification';
        workflowNotes.push(`Changed ${changed.join(', ')}; re-verification required before publishing.`);
      }
      // a published record that no longer meets the publication rules is taken off the public map
      if (next === 'published') {
        const problems = [];
        if (loc.latitude === null) problems.push('no coordinates');
        else if (loc.verification_status !== 'verified') problems.push('location not verified');
        if (!core.ownership_type_id) problems.push('ownership not set');
        if (!['operational', 'temporarily_closed'].includes(core.operational_status)) problems.push('operational status not confirmed or permanently closed');
        if (problems.length) {
          next = 'unpublished';
          workflowNotes.push(`Unpublished automatically (${problems.join(', ')}). Fix and publish again.`);
        }
      }
      if (loc.latitude === null && !['draft', 'archived'].includes(next)) {
        next = 'draft';
        workflowNotes.push('Moved to draft because the coordinates were removed.');
      }
      const cols = Object.keys(core);
      await client.query(
        `UPDATE healthcare_facilities SET ${cols.map((c, i) => `${c} = $${i + 1}`).join(', ')},
                publication_status = $${cols.length + 1}, updated_by = $${cols.length + 2},
                published_at = CASE WHEN $${cols.length + 1} = 'published' THEN published_at ELSE NULL END
          WHERE id = $${cols.length + 3}`,
        [...cols.map(c => core[c]), next, user.id, id]);
      await upsertLocation(client, id, loc);
      await client.query(`INSERT INTO facility_verifications (facility_id, action, from_status, to_status, remarks, performed_by)
                          VALUES ($1, 'edit', $2, $3, $4, $5)`,
        [id, existing.publication_status, next, workflowNotes.join(' ') || (changed.length ? `Changed ${changed.join(', ')}.` : 'Details updated.'), user.id]);
      await activity.log(req, { action: 'facility.update', entityType: 'facility', entityId: id, summary: `Updated ${core.name}`, details: { changed, workflowNotes } }, client);
    }
    await replaceChildren(client, id, { contacts, hours, services, exceptions, categories, names }, user.id);
    return { id, notices: [...workflowNotes, ...notices] };
  });
}

/* =========================================================
   WORKFLOW
   ========================================================= */
const TRANSITIONS = {
  submit:          { from: ['draft', 'requires_update', 'unpublished'], to: 'pending_verification', superOnly: false },
  return_to_draft: { from: ['pending_verification'], to: 'draft', superOnly: false },
  verify:          { from: ['pending_verification', 'requires_update'], to: 'verified', superOnly: true },
  publish:         { from: ['verified', 'unpublished'], to: 'published', superOnly: true },
  unpublish:       { from: ['published'], to: 'unpublished', superOnly: true },
  request_update:  { from: ['pending_verification', 'verified', 'published', 'unpublished'], to: 'requires_update', superOnly: true },
  archive:         { from: ['draft', 'pending_verification', 'verified', 'published', 'unpublished', 'requires_update'], to: 'archived', superOnly: false },
  // restore returns the record to the status it had before it was archived (see restoreTarget)
  restore:         { from: ['archived'], to: 'draft', superOnly: false }
};

/**
 * Status a restored facility returns to: the status before it was archived, so a published facility
 * reappears on the public map. If it no longer meets the publication rules it comes back as
 * "unpublished" (or "draft" without coordinates).
 */
async function restoreTarget(c, f, loc) {
  const { rows } = await c.query(
    `SELECT from_status FROM facility_verifications WHERE facility_id = $1 AND action = 'archive' ORDER BY created_at DESC, id DESC LIMIT 1`, [f.id]);
  const prev = rows[0] && rows[0].from_status && rows[0].from_status !== 'archived' ? rows[0].from_status : 'draft';
  const located = loc && loc.latitude !== null;
  if (!located) return 'draft';
  if (prev === 'published') {
    const publishable = loc.verification_status === 'verified' && f.ownership_type_id && f.last_verified_at
      && ['operational', 'temporarily_closed'].includes(f.operational_status);
    return publishable ? 'published' : 'unpublished';
  }
  return prev;
}

async function assertAssigned(c, user, facility) {
  if (user.isSuper) return;
  const { rows } = await c.query(
    `SELECT 1 WHERE $2::int = $3::int OR EXISTS (SELECT 1 FROM administrator_facilities WHERE user_id = $2::int AND facility_id = $1::int)`,
    [facility.id, user.id, facility.created_by]);
  if (!rows.length) throw new HttpError(403, 'This facility is not assigned to your account.');
}

/**
 * Applies a workflow action. body: { remarks, source_id, verified_on, confirm_location }
 */
async function transition(req, id, action, body = {}, client = null) {
  const t = TRANSITIONS[action];
  if (!t) throw new HttpError(400, 'Unknown workflow action.');
  const user = req.user;
  if (t.superOnly && !user.isSuper) throw new HttpError(403, 'Only a Super Administrator can perform this action.');
  const remarks = v.str(body.remarks, 'Remarks', { max: 2000 });
  const sourceId = v.int(body.source_id, 'Verification source', { min: 1 });
  const verifiedOn = v.date(body.verified_on, 'Verification date') || today();
  if (action === 'request_update' && !remarks) throw new HttpError(400, 'Explain what needs to be updated.');

  const run = async c => {
    const { rows } = await c.query('SELECT * FROM healthcare_facilities WHERE id = $1 FOR UPDATE', [id]);
    const f = rows[0];
    if (!f) throw new HttpError(404, 'Facility not found.');
    if (!t.from.includes(f.publication_status)) {
      throw new HttpError(400, `Cannot ${action.replace(/_/g, ' ')} a record that is "${f.publication_status.replace(/_/g, ' ')}".`);
    }
    // Administrators may archive and restore the facilities assigned to them; Super Administrators any facility
    await assertAssigned(c, user, f);
    const loc = (await c.query('SELECT * FROM facility_locations WHERE facility_id = $1 FOR UPDATE', [id])).rows[0];
    const to = action === 'restore' ? await restoreTarget(c, f, loc) : t.to;
    if (['submit', 'verify', 'publish'].includes(action) && (!loc || loc.latitude === null)) {
      throw new HttpError(400, 'Add the facility\'s coordinates first. Records without coordinates must stay in draft.');
    }

    const sets = ['publication_status = $2', 'updated_by = $3'];
    const params = [id, to, user.id];
    if (action === 'verify') {
      params.push(verifiedOn); sets.push(`last_verified_at = $${params.length}`);
      sets.push('last_verified_by = $3');
      if (remarks) { params.push(remarks); sets.push(`verification_notes = $${params.length}`); }
      if (v.bool(body.confirm_location) && loc.verification_status !== 'verified') {
        await c.query(`UPDATE facility_locations SET verification_status = 'verified', verified_by = $2, verified_at = now(),
                         location_source_id = COALESCE($3, location_source_id) WHERE facility_id = $1`, [id, user.id, sourceId]);
        loc.verification_status = 'verified';
        await c.query(`INSERT INTO facility_verifications (facility_id, action, from_status, to_status, remarks, source_id, performed_by)
                       VALUES ($1, 'verify_location', $2, $2, 'Location verified during record verification.', $3, $4)`, [id, f.publication_status, sourceId, user.id]);
      }
    }
    if (action === 'publish') {
      const problems = [];
      if (loc.verification_status !== 'verified') problems.push('the map location has not been verified');
      // points saved within the boundary tolerance but outside the verified study area stay flagged for review
      if (Number(loc.boundary_distance_meters) > 0) problems.push(`the location is ${Math.round(loc.boundary_distance_meters)} m outside the verified Lipa City boundary (review and correct it first)`);
      if (!f.ownership_type_id) problems.push('ownership (public/private) is not set');
      if (!f.last_verified_at) problems.push('there is no verification date');
      if (f.operational_status === 'permanently_closed') problems.push('the facility is permanently closed');
      if (f.operational_status === 'unknown') problems.push('the operational status (operational / temporarily closed) has not been confirmed');
      if (problems.length) throw new HttpError(400, `Cannot publish: ${problems.join('; ')}.`);
      sets.push('published_at = now()');
    }
    if (['unpublish', 'request_update', 'archive'].includes(action)) sets.push('published_at = NULL');
    if (action === 'archive') sets.push('archived_at = now()');
    if (action === 'restore') sets.push('archived_at = NULL', `published_at = ${to === 'published' ? 'now()' : 'NULL'}`);

    await c.query(`UPDATE healthcare_facilities SET ${sets.join(', ')} WHERE id = $1`, params);
    await c.query(`INSERT INTO facility_verifications (facility_id, action, from_status, to_status, remarks, source_id, performed_by)
                   VALUES ($1,$2,$3,$4,$5,$6,$7)`, [id, action, f.publication_status, to, remarks, sourceId, user.id]);
    const label = { archive: 'Archived', restore: 'Restored' }[action] || action.replace(/_/g, ' ');
    await activity.log(req, { action: `facility.${action}`, entityType: 'facility', entityId: id, entityName: f.name,
      summary: `${label}: ${f.name} (${f.publication_status.replace(/_/g, ' ')} to ${to.replace(/_/g, ' ')})`, details: { remarks } }, c);
    return { id, from: f.publication_status, to };
  };
  return client ? run(client) : db.tx(run);
}

/* ---------- location verification (Super Administrator) ---------- */
async function verifyLocation(req, id, body = {}) {
  if (!req.user.isSuper) throw new HttpError(403, 'Only a Super Administrator can verify a location.');
  const notes = v.str(body.notes ?? body.remarks, 'Notes', { max: 1000 });
  const sourceId = v.int(body.source_id, 'Verification source', { min: 1 });
  const shared = body.shared_location_confirmed === undefined ? null : v.bool(body.shared_location_confirmed);
  return db.tx(async c => {
    const { rows } = await c.query(`SELECT f.id, f.name, f.publication_status, l.latitude FROM healthcare_facilities f
                                      JOIN facility_locations l ON l.facility_id = f.id WHERE f.id = $1 FOR UPDATE`, [id]);
    if (!rows[0]) throw new HttpError(404, 'Facility not found.');
    if (rows[0].latitude === null) throw new HttpError(400, 'This facility has no coordinates to verify.');
    await c.query(`UPDATE facility_locations SET verification_status = 'verified', verified_by = $2, verified_at = now(),
                     verification_notes = COALESCE($3, verification_notes), location_source_id = COALESCE($4, location_source_id),
                     shared_location_confirmed = COALESCE($5, shared_location_confirmed)
                    WHERE facility_id = $1`, [id, req.user.id, notes, sourceId, shared]);
    await c.query(`INSERT INTO facility_verifications (facility_id, action, from_status, to_status, remarks, source_id, performed_by)
                   VALUES ($1, 'verify_location', $2, $2, $3, $4, $5)`, [id, rows[0].publication_status, notes || 'Location verified.', sourceId, req.user.id]);
    await activity.log(req, { action: 'facility.verify_location', entityType: 'facility', entityId: id, summary: `Location verified: ${rows[0].name}` }, c);
  });
}

async function requestLocationCorrection(req, id, body = {}) {
  if (!req.user.isSuper) throw new HttpError(403, 'Only a Super Administrator can mark a location for correction.');
  const notes = v.str(body.notes ?? body.remarks, 'Notes', { required: true, max: 1000 });
  return db.tx(async c => {
    const { rows } = await c.query(`SELECT id, name, publication_status FROM healthcare_facilities WHERE id = $1 FOR UPDATE`, [id]);
    if (!rows[0]) throw new HttpError(404, 'Facility not found.');
    const f = rows[0];
    await c.query(`UPDATE facility_locations SET verification_status = 'requires_correction', verified_by = NULL, verified_at = NULL,
                     verification_notes = $2, shared_location_confirmed = false WHERE facility_id = $1`, [id, notes]);
    let to = f.publication_status;
    if (f.publication_status === 'published') {
      to = 'requires_update';
      await c.query(`UPDATE healthcare_facilities SET publication_status = 'requires_update', published_at = NULL, updated_by = $2 WHERE id = $1`, [id, req.user.id]);
    }
    await c.query(`INSERT INTO facility_verifications (facility_id, action, from_status, to_status, remarks, performed_by)
                   VALUES ($1, 'request_location_correction', $2, $3, $4, $5)`, [id, f.publication_status, to, notes, req.user.id]);
    await activity.log(req, { action: 'facility.request_location_correction', entityType: 'facility', entityId: id, summary: `Location correction requested: ${f.name}` }, c);
    return { to };
  });
}

/* ---------- service verification ---------- */
async function verifyServices(req, id, serviceIds) {
  return db.tx(async c => {
    const { rows } = await c.query('SELECT id, name, publication_status, created_by FROM healthcare_facilities WHERE id = $1', [id]);
    if (!rows[0]) throw new HttpError(404, 'Facility not found.');
    await assertAssigned(c, req.user, rows[0]);
    const ids = Array.isArray(serviceIds) ? serviceIds.map(Number).filter(Number.isInteger) : null;
    const r = await c.query(
      `UPDATE facility_services SET verification_status = 'verified', verified_by = $2, last_verified_at = (now() AT TIME ZONE 'Asia/Manila')::date, updated_by = $2
        WHERE facility_id = $1 AND availability_status <> 'pending_verification' AND verification_status <> 'verified'
          AND ($3::int[] IS NULL OR service_id = ANY($3::int[]))`, [id, req.user.id, ids]);
    await c.query(`INSERT INTO facility_verifications (facility_id, action, from_status, to_status, remarks, performed_by)
                   VALUES ($1, 'verify_services', $2, $2, $3, $4)`, [id, rows[0].publication_status, `${r.rowCount} service record(s) verified.`, req.user.id]);
    await activity.log(req, { action: 'facility.verify_services', entityType: 'facility', entityId: id, summary: `${r.rowCount} service(s) verified: ${rows[0].name}` }, c);
    return r.rowCount;
  });
}

/**
 * "Verify & publish" for Super Administrators, from any status that can reach "published":
 * a draft is submitted first, a verified or unpublished record is only published. All steps run in one
 * transaction, so a record that fails a publication rule keeps its original status.
 */
async function verifyAndPublish(req, id, body = {}, client = null) {
  if (!req.user.isSuper) throw new HttpError(403, 'Only a Super Administrator can publish.');
  const run = async c => {
    const { rows } = await c.query('SELECT publication_status FROM healthcare_facilities WHERE id = $1', [id]);
    if (!rows[0]) throw new HttpError(404, 'Facility not found.');
    const status = rows[0].publication_status;
    const steps = {
      draft: ['submit', 'verify', 'publish'],
      pending_verification: ['verify', 'publish'],
      requires_update: ['verify', 'publish'],
      verified: ['publish'],
      unpublished: ['publish']
    }[status];
    if (!steps) throw new HttpError(400, `Cannot verify and publish a record that is "${status.replace(/_/g, ' ')}".`);
    for (const step of steps) await transition(req, id, step, body, c);
  };
  return client ? run(client) : db.tx(run);
}

module.exports = {
  getFacility, getFacilityByCode, listPublished, saveFacility, findDuplicates, findOverlaps, transition, verifyAndPublish, TRANSITIONS,
  verifyLocation, requestLocationCorrection, verifyServices, parseCoordinatePair,
  validateContacts, validateHours, validateServices, replaceChildren, today, PUBLICATION_CODES
};
