/* ============================================================
   admin/gis.js — geographic coordinate management:
   coordinate validation, address search (geocoding), location
   review queue, study-area boundary upload
   ============================================================ */
const express = require('express');
const multer = require('multer');
const db = require('../../models/db');
const config = require('../../config');
const v = require('../../services/validate');
const geo = require('../../services/geo');
const spatial = require('../../services/spatial');
const settings = require('../../services/settings');
const activity = require('../../services/activity');
const repo = require('../../models/facilities');
const { requireSuper } = require('../../middleware/auth');
const { HttpError } = v;

const router = express.Router();

/** Full check of a coordinate pair: format, study-area boundary, barangay, overlaps, duplicates */
router.post('/validate', async (req, res) => {
  let lat = req.body.latitude, lng = req.body.longitude;
  if (req.body.coordinates && (v.isBlank(lat) || v.isBlank(lng))) {
    const p = repo.parseCoordinatePair(req.body.coordinates);
    if (!p) return res.json({ valid: false, reason: 'Coordinates must look like "13.941234, 121.162345".' });
    lat = p.latitude; lng = p.longitude;
  }
  if (v.isBlank(lat) || v.isBlank(lng)) return res.json({ valid: false, reason: 'Enter both latitude and longitude.' });
  lat = Number(lat); lng = Number(lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return res.json({ valid: false, reason: 'Latitude and longitude must be valid numbers.' });
  const check = await spatial.checkPoint(lat, lng);
  if (!check.ok) return res.json({ valid: false, reason: check.reason, swapped: !!check.swapped, suggestion: check.swapped ? { latitude: lng, longitude: lat } : null });
  const excludeId = v.int(req.body.exclude_id, 'Facility', { min: 1 });
  let barangay = check.barangay;
  if (barangay && !barangay.id && barangay.psgc_code) {
    const { rows } = await db.query('SELECT id, name FROM barangays WHERE psgc_code = $1', [barangay.psgc_code]);
    barangay = rows[0] || barangay;
  }
  const [overlaps, duplicates] = await Promise.all([
    repo.findOverlaps(lat, lng, excludeId),
    req.body.name ? repo.findDuplicates({ name: req.body.name, latitude: lat, longitude: lng }, excludeId) : []
  ]);
  res.json({
    valid: true, latitude: Math.round(lat * 1e6) / 1e6, longitude: Math.round(lng * 1e6) / 1e6,
    inside: check.inside, outsideMeters: check.outsideMeters || 0, warning: check.warning || null,
    barangay: barangay ? { id: barangay.id, name: barangay.name } : null, overlaps, duplicates,
    engine: await spatial.getEngine()
  });
});

/* ---------- address search through OpenStreetMap Nominatim (results are suggestions, never verified) ---------- */
const cache = new Map();
let lastCall = 0;
router.get('/geocode', async (req, res) => {
  const q = v.str(req.query.q, 'Search', { required: true, min: 3, max: 200 });
  const key = q.toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 24 * 3600 * 1000) return res.json(hit.data);
  // Nominatim usage policy: at most one request per second
  const wait = Math.max(0, lastCall + 1100 - Date.now());
  if (wait) await new Promise(r => setTimeout(r, wait));
  lastCall = Date.now();
  const b = geo.LIPA_BBOX;
  const params = new URLSearchParams({
    q: /lipa/i.test(q) ? q : `${q}, Lipa City, Batangas`, format: 'jsonv2', addressdetails: '1', limit: '8',
    countrycodes: 'ph', viewbox: `${b.minLng},${b.maxLat},${b.maxLng},${b.minLat}`, bounded: '1', 'accept-language': 'en'
  });
  if (config.geocoder.email) params.set('email', config.geocoder.email);
  let data;
  try {
    const r = await fetch(`${config.geocoder.url}?${params}`, { headers: { 'User-Agent': config.geocoder.userAgent, Accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    data = await r.json();
  } catch (err) {
    throw new HttpError(502, `The address search service is unavailable right now (${err.message}). Enter coordinates or select the point on the map instead.`);
  }
  const results = [];
  for (const x of Array.isArray(data) ? data : []) {
    const lat = Number(x.lat), lng = Number(x.lon);
    const chk = await geo.validateLipaCoordinate(lat, lng);
    results.push({
      label: x.display_name, latitude: Math.round(lat * 1e6) / 1e6, longitude: Math.round(lng * 1e6) / 1e6,
      type: [x.category, x.type].filter(Boolean).join(' / '), insideLipa: chk.ok && chk.inside !== false, osm: x.osm_type && x.osm_id ? `${x.osm_type}/${x.osm_id}` : null
    });
  }
  const out = { results, attribution: 'Search by OpenStreetMap Nominatim. © OpenStreetMap contributors (ODbL). Suggestions are not verified locations.' };
  cache.set(key, { at: Date.now(), data: out });
  if (cache.size > 500) cache.delete(cache.keys().next().value);
  res.json(out);
});

/* ---------- coordinate review queue ---------- */
router.get('/locations', async (req, res) => {
  const overlapM = await settings.get('location_overlap_meters');
  const { rows } = await db.query(
    `SELECT f.id, f.facility_code, f.name, f.publication_status, c.icon, c.color, c.name AS category,
            l.latitude, l.longitude, l.verification_status, l.coordinate_source, l.gps_accuracy_meters, l.boundary_distance_meters,
            l.shared_location_confirmed, l.verification_notes, l.collected_at, l.verified_at, b.name AS barangay, u.full_name AS verified_by
       FROM healthcare_facilities f
       JOIN facility_categories c ON c.id = f.primary_category_id
       LEFT JOIN facility_locations l ON l.facility_id = f.id
       LEFT JOIN barangays b ON b.id = l.barangay_id
       LEFT JOIN user_display_names u ON u.id = l.verified_by
      WHERE f.archived_at IS NULL
      ORDER BY f.name`);
  // overlaps: different facilities closer than the configured distance (grid bucketing keeps this fast)
  const located = rows.filter(r => r.latitude !== null);
  const cell = 0.001, grid = new Map();
  for (const r of located) {
    const k = `${Math.floor(r.latitude / cell)}:${Math.floor(r.longitude / cell)}`;
    (grid.get(k) || grid.set(k, []).get(k)).push(r);
  }
  const overlaps = new Map();
  for (const r of located) {
    const gy = Math.floor(r.latitude / cell), gx = Math.floor(r.longitude / cell);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      for (const o of grid.get(`${gy + dy}:${gx + dx}`) || []) {
        if (o.id === r.id) continue;
        const m = geo.haversineKm([r.latitude, r.longitude], [o.latitude, o.longitude]) * 1000;
        if (m <= overlapM) (overlaps.get(r.id) || overlaps.set(r.id, []).get(r.id)).push({ id: o.id, code: o.facility_code, name: o.name, meters: Math.round(m * 10) / 10 });
      }
    }
  }
  const items = rows.map(r => {
    const issues = [];
    if (r.latitude === null) issues.push('missing');
    else {
      if (r.verification_status === 'requires_correction') issues.push('requires_correction');
      if (r.verification_status === 'pending_verification') issues.push('pending');
      if (Number(r.boundary_distance_meters) > 0) issues.push('outside_boundary');
      if (overlaps.has(r.id) && !r.shared_location_confirmed) issues.push('overlap');
      if (r.coordinate_source === 'gps_capture' && Number(r.gps_accuracy_meters) > 30) issues.push('low_gps_accuracy');
    }
    return { ...r, overlaps: overlaps.get(r.id) || [], issues };
  });
  const filter = String(req.query.issue || '');
  const filtered = filter ? items.filter(i => (filter === 'verified' ? i.verification_status === 'verified' && i.latitude !== null : i.issues.includes(filter))) : items;
  const summary = {};
  for (const i of items) for (const k of i.issues) summary[k] = (summary[k] || 0) + 1;
  summary.verified = items.filter(i => i.latitude !== null && i.verification_status === 'verified').length;
  summary.total = items.length;
  res.json({ overlapMeters: overlapM, summary, items: filtered });
});

/* ---------- study-area boundary (Super Administrator) ---------- */
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } });
router.put('/city-boundary', requireSuper, upload.single('file'), async (req, res) => {
  const raw = req.file ? req.file.buffer.toString('utf8') : req.body.geojson;
  if (!raw) throw new HttpError(400, 'Upload a GeoJSON file.');
  let geometry;
  try { geometry = geo.parseBoundary(raw); } catch (err) { throw new HttpError(400, `Invalid boundary: ${err.message}`); }
  const [minLng, minLat, maxLng, maxLat] = geo.bbox(geometry);
  const source = v.str(req.body.source, 'Source', { required: true, max: 200 });
  await db.tx(async c => {
    await c.query('UPDATE city_boundaries SET is_study_area = false WHERE is_study_area');
    await c.query(
      `INSERT INTO city_boundaries (name, province, psgc_code, boundary, min_lat, min_lng, max_lat, max_lng, source, license, retrieved_on, is_study_area)
       VALUES ($1, 'Batangas', NULL, $2, $3, $4, $5, $6, $7, $8, $9, true)`,
      [v.str(req.body.name, 'Name', { max: 80 }) || 'Lipa City', JSON.stringify(geometry), minLat, minLng, maxLat, maxLng, source,
        v.str(req.body.license, 'License', { max: 80 }), v.date(req.body.retrieved_on, 'Retrieved on')]);
    await activity.log(req, { action: 'gis.city_boundary_set', entityType: 'city_boundaries', summary: `Study-area boundary replaced (${source})` }, c);
  });
  geo.invalidate();
  res.json({ ok: true });
});

/* ---------- external map layers (WMS / WMTS / XYZ) shown on the public map ---------- */
const LAYER_COLUMNS = 'id, code, title, description, layer_type, url, layer_names, styles, image_format, transparent, opacity, min_zoom, max_zoom, attribution, license, is_enabled, default_visible, sort_order, updated_at, archived_at';

function layerBody(b) {
  const type = v.oneOf(b.layer_type, 'Layer type', ['wms', 'wmts', 'xyz'], { required: true });
  const url = v.str(b.url, 'Service URL', { required: true, max: 500 });
  let parsed;
  try { parsed = new URL(url.replace(/\{[A-Za-z]+\}/g, '0')); } catch { throw new HttpError(400, 'Service URL is not a valid address.'); }
  if (parsed.protocol !== 'https:') throw new HttpError(400, 'Only HTTPS map services are accepted.');
  if (/[\s"'<>]/.test(url)) throw new HttpError(400, 'Service URL contains characters that are not allowed.');
  if (type === 'xyz' && !['{z}', '{x}', '{y}'].every(t => url.includes(t))) throw new HttpError(400, 'An XYZ template must contain {z}, {x}, and {y}.');
  if (type === 'wmts' && !['{TileMatrix}', '{TileRow}', '{TileCol}'].every(t => url.includes(t))) {
    throw new HttpError(400, 'A WMTS RESTful template must contain {TileMatrix}, {TileRow}, and {TileCol} (GoogleMapsCompatible tile matrix set).');
  }
  if (type === 'wms' && /[?&](request|service|bbox|width|height)=/i.test(url)) throw new HttpError(400, 'Enter the WMS base URL without GetMap parameters; the map adds them.');
  const out = {
    code: v.code(b.code, 'Code', { required: true }),
    title: v.str(b.title, 'Title', { required: true, min: 2, max: 80 }),
    description: v.str(b.description, 'Description', { max: 500 }),
    layer_type: type,
    url,
    layer_names: type === 'wms' ? v.str(b.layer_names, 'WMS layer names', { required: true, max: 200, pattern: /^[A-Za-z0-9_.:,\- ]+$/, patternMsg: 'WMS layer names may contain letters, numbers, and _ . : , -' }) : null,
    styles: v.str(b.styles, 'WMS styles', { max: 200, pattern: /^[A-Za-z0-9_.:,\- ]*$/ }) || null,
    image_format: v.oneOf(b.image_format, 'Image format', ['image/png', 'image/jpeg', 'image/webp'], { fallback: 'image/png' }),
    transparent: b.transparent === undefined ? true : v.bool(b.transparent),
    opacity: v.num(b.opacity, 'Opacity', { min: 0.1, max: 1 }) ?? 0.8,
    min_zoom: v.int(b.min_zoom, 'Minimum zoom', { min: 0, max: 22 }) ?? 11,
    max_zoom: v.int(b.max_zoom, 'Maximum zoom', { min: 0, max: 22 }) ?? 19,
    attribution: v.str(b.attribution, 'Attribution', { required: true, min: 3, max: 300 }),
    license: v.str(b.license, 'Licence', { max: 120 }),
    is_enabled: b.is_enabled === undefined ? true : v.bool(b.is_enabled),
    default_visible: v.bool(b.default_visible),
    sort_order: v.int(b.sort_order, 'Order', { min: 0, max: 1000 }) ?? 100
  };
  if (out.min_zoom > out.max_zoom) throw new HttpError(400, 'Minimum zoom must not exceed maximum zoom.');
  return out;
}

router.get('/layers', async (req, res) => {
  const { rows } = await db.query(`SELECT ${LAYER_COLUMNS} FROM map_layers ORDER BY archived_at IS NOT NULL, sort_order, title`);
  res.json({ items: rows.map(r => ({ ...r, opacity: Number(r.opacity) })) });
});

router.post('/layers', requireSuper, async (req, res) => {
  const b = layerBody(req.body);
  const cols = Object.keys(b);
  try {
    const { rows } = await db.query(
      `INSERT INTO map_layers (${cols.join(', ')}, created_by, updated_by) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}, $${cols.length + 1}, $${cols.length + 1})
       RETURNING ${LAYER_COLUMNS}`, [...cols.map(c => b[c]), req.user.id]);
    await activity.log(req, { action: 'gis.layer_create', entityType: 'map_layer', entityId: rows[0].id, entityName: b.title, summary: `Added map layer "${b.title}" (${b.layer_type.toUpperCase()})` });
    res.status(201).json(rows[0]);
  } catch (err) {
    if (err.code === '23505') throw new HttpError(409, `A layer with the code "${b.code}" already exists.`);
    throw err;
  }
});

router.put('/layers/:id', requireSuper, async (req, res) => {
  const id = v.idParam(req.params.id);
  const b = layerBody(req.body);
  const cols = Object.keys(b);
  let rows;
  try {
    ({ rows } = await db.query(
      `UPDATE map_layers SET ${cols.map((c, i) => `${c} = $${i + 1}`).join(', ')}, updated_by = $${cols.length + 1}, updated_at = now()
        WHERE id = $${cols.length + 2} RETURNING ${LAYER_COLUMNS}`, [...cols.map(c => b[c]), req.user.id, id]));
  } catch (err) {
    if (err.code === '23505') throw new HttpError(409, `A layer with the code "${b.code}" already exists.`);
    throw err;
  }
  if (!rows[0]) throw new HttpError(404, 'Map layer not found.');
  await activity.log(req, { action: 'gis.layer_update', entityType: 'map_layer', entityId: id, entityName: b.title, summary: `Updated map layer "${b.title}"` });
  res.json(rows[0]);
});

router.post('/layers/:id/:op', requireSuper, async (req, res) => {
  if (!['archive', 'restore'].includes(req.params.op)) throw new HttpError(404, 'Not found.');
  const id = v.idParam(req.params.id);
  const archive = req.params.op === 'archive';
  const { rows } = await db.query(`UPDATE map_layers SET archived_at = ${archive ? 'now()' : 'NULL'}, updated_by = $2, updated_at = now() WHERE id = $1 RETURNING ${LAYER_COLUMNS}`, [id, req.user.id]);
  if (!rows[0]) throw new HttpError(404, 'Map layer not found.');
  await activity.log(req, { action: `gis.layer.${req.params.op}`, entityType: 'map_layer', entityId: id, entityName: rows[0].title, summary: `${archive ? 'Archived' : 'Restored'} map layer "${rows[0].title}"` });
  res.json(rows[0]);
});

module.exports = router;
