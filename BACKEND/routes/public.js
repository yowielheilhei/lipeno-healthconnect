/* ============================================================
   public.js — read-only API for the public GIS application.
   Only PUBLISHED facilities and verified, publicly shown service
   statuses are exposed. No account is needed, and nothing about
   the visitor (including a location sent for a nearby search) is
   stored or logged.
   ============================================================ */
const express = require('express');
const db = require('../models/db');
const v = require('../services/validate');
const facilities = require('../models/facilities');
const settings = require('../services/settings');
const spatial = require('../services/spatial');
const { AVAILABILITY, PUBLIC_AVAILABILITY, OPERATIONAL } = require('../models/constants');
const { HttpError } = v;

const router = express.Router();
router.use((req, res, next) => { res.set('Cache-Control', 'no-cache'); next(); });

/* ---------- reference data for filters ---------- */
router.get('/meta', async (req, res) => {
  const pubFacility = `f.publication_status = 'published'`;
  const [cats, owners, scats, svcs, brgys, districts, sources, s] = await Promise.all([
    db.query(`SELECT c.id, c.code, c.name, c.description, c.icon, c.color, c.sort_order,
                     (SELECT COUNT(DISTINCT f.id) FROM healthcare_facilities f
                       LEFT JOIN facility_category_assignments a ON a.facility_id = f.id
                      WHERE ${pubFacility} AND (f.primary_category_id = c.id OR a.category_id = c.id))::int AS count
                FROM facility_categories c WHERE c.archived_at IS NULL AND c.is_active ORDER BY c.sort_order, c.name`),
    db.query(`SELECT o.id, o.code, o.name, o.color,
                     COUNT(f.id) FILTER (WHERE ${pubFacility})::int AS count
                FROM ownership_types o LEFT JOIN healthcare_facilities f ON f.ownership_type_id = o.id
               WHERE o.archived_at IS NULL GROUP BY o.id ORDER BY o.sort_order, o.name`),
    db.query(`SELECT id, code, name, icon FROM service_categories WHERE archived_at IS NULL ORDER BY sort_order, name`),
    db.query(`SELECT s.id, s.code, s.name, s.description, s.icon, s.service_category_id,
                     COALESCE((SELECT array_agg(k.keyword ORDER BY k.keyword) FROM service_keywords k WHERE k.service_id = s.id), '{}') AS synonyms,
                     COUNT(DISTINCT f.id) FILTER (WHERE ${pubFacility} AND fs.verification_status = 'verified' AND fs.availability_status = ANY($1))::int AS count
                FROM healthcare_services s
                LEFT JOIN facility_services fs ON fs.service_id = s.id
                LEFT JOIN healthcare_facilities f ON f.id = fs.facility_id
               WHERE s.archived_at IS NULL AND s.service_status = 'active' GROUP BY s.id ORDER BY s.sort_order, s.name`, [PUBLIC_AVAILABILITY]),
    db.query(`SELECT b.id, b.name, b.psgc_code, b.district_id, b.centroid_lat, b.centroid_lng, b.boundary IS NOT NULL AS has_boundary,
                     COUNT(f.id) FILTER (WHERE ${pubFacility})::int AS count
                FROM barangays b
                LEFT JOIN facility_locations l ON l.barangay_id = b.id
                LEFT JOIN healthcare_facilities f ON f.id = l.facility_id
               WHERE b.archived_at IS NULL GROUP BY b.id ORDER BY b.name`),
    db.query(`SELECT id, code, name FROM health_districts WHERE archived_at IS NULL ORDER BY name`),
    db.query(`SELECT DISTINCT ds.name, ds.attribution, ds.license, ds.url
                FROM data_sources ds
                JOIN healthcare_facilities f ON f.publication_status = 'published'
                LEFT JOIN facility_locations l ON l.facility_id = f.id
               WHERE ds.id = f.primary_source_id OR ds.id = l.location_source_id`),
    settings.all()
  ]);
  res.json({
    categories: cats.rows,
    ownershipTypes: owners.rows,
    serviceCategories: scats.rows.map(sc => ({ ...sc, services: svcs.rows.filter(x => x.service_category_id === sc.id) })),
    barangays: brgys.rows,
    districts: districts.rows,
    availability: AVAILABILITY.filter(a => a.public),
    operational: OPERATIONAL.filter(o => o.code !== 'permanently_closed'),
    sources: sources.rows,
    staleAfterDays: s.stale_after_days,
    settings: { registrationEnabled: s.registration_enabled, publicNotice: s.public_notice, siteContactEmail: s.site_contact_email },
    totals: {
      facilities: (await db.query(`SELECT COUNT(*)::int AS n FROM healthcare_facilities WHERE publication_status = 'published'`)).rows[0].n
    }
  });
});

/* ---------- facility list with server-side filtering + pagination ---------- */
function applyFilters(list, q) {
  const csv = val => String(val || '').split(',').map(x => x.trim()).filter(Boolean);
  const cats = csv(q.category), owners = csv(q.ownership), svc = csv(q.service), avail = csv(q.availability), ops = csv(q.operational);
  const allowed = avail.length ? avail.filter(a => PUBLIC_AVAILABILITY.includes(a)) : ['offered', 'scheduled'];
  const text = String(q.q || '').trim().toLowerCase();
  let bbox = null;
  if (q.bbox) {
    const p = csv(q.bbox).map(Number);
    if (p.length !== 4 || p.some(n => !Number.isFinite(n))) throw new HttpError(400, 'bbox must be minLng,minLat,maxLng,maxLat.');
    bbox = p;
  }
  return list.filter(f => {
    if (cats.length && !cats.includes(f.category.code) && !(f.additionalCategories || []).some(c => cats.includes(c.code))) return false;
    if (owners.length && !(f.ownership && owners.includes(f.ownership.code))) return false;
    if (q.barangay && !(f.address.barangay && String(f.address.barangay.id) === String(q.barangay))) return false;
    if (q.district && !(f.address.district && f.address.district.code === q.district)) return false;
    if (ops.length && !ops.includes(f.operationalStatus)) return false;
    if (bbox && !(f.location && f.location.lng >= bbox[0] && f.location.lat >= bbox[1] && f.location.lng <= bbox[2] && f.location.lat <= bbox[3])) return false;
    for (const code of svc) if (!f.services.some(s => s.code === code && allowed.includes(s.status))) return false;
    if (text) {
      const hay = [f.name, ...(f.alternateNames || []), f.category.name, ...(f.additionalCategories || []).map(c => c.name), f.address.full,
        f.address.district && f.address.district.name, f.ownership && f.ownership.name,
        ...f.services.filter(s => allowed.includes(s.status)).map(s => s.name)].join(' ').toLowerCase();
      if (!text.split(/\s+/).every(t => hay.includes(t))) return false;
    }
    return true;
  });
}

router.get('/facilities', async (req, res) => {
  const all = await facilities.listPublished();
  const filtered = applyFilters(all, req.query);
  const sort = String(req.query.sort || 'name');
  if (sort === 'category') filtered.sort((a, b) => a.category.name.localeCompare(b.category.name) || a.name.localeCompare(b.name));
  else if (sort === 'updated') filtered.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  if (req.query.page === undefined) return res.json({ count: filtered.length, facilities: filtered });
  const page = v.int(req.query.page, 'Page', { min: 1 }) || 1;
  const pageSize = Math.min(v.int(req.query.pageSize, 'Page size', { min: 1, max: 100 }) || 20, 100);
  res.json({ count: filtered.length, total: all.length, page, pageSize, pages: Math.max(1, Math.ceil(filtered.length / pageSize)),
    facilities: filtered.slice((page - 1) * pageSize, page * pageSize) });
});

router.get('/facilities/:code', async (req, res) => {
  const code = String(req.params.code);
  if (!/^LHC-\d{5,}$/.test(code)) throw new HttpError(404, 'Facility not found.');
  const f = await facilities.getFacilityByCode(code);
  if (!f) throw new HttpError(404, 'Facility not found or not published.');
  res.json(f);
});

/* ---------- GIS ---------- */
/** Published facility markers as GeoJSON */
router.get('/gis/markers', async (req, res) => {
  const list = applyFilters(await facilities.listPublished(), req.query);
  res.type('application/geo+json').json({
    type: 'FeatureCollection',
    features: list.filter(f => f.location).map(f => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [f.location.lng, f.location.lat] },
      properties: { code: f.code, name: f.name, category: f.category.code, icon: f.category.icon, color: f.category.color,
        ownership: f.ownership && f.ownership.code, operationalStatus: f.operationalStatus, barangay: f.address.barangay && f.address.barangay.name }
    }))
  });
});

/** Published facilities nearest to a point (distance computed in the database; the point is not stored) */
router.get('/gis/nearby', async (req, res) => {
  const lat = v.num(req.query.lat, 'lat', { required: true, min: -90, max: 90 });
  const lng = v.num(req.query.lng, 'lng', { required: true, min: -180, max: 180 });
  const radiusM = Math.round((v.num(req.query.radius_km, 'radius_km', { min: 0.1, max: 50 }) || 5) * 1000);
  const limit = v.int(req.query.limit, 'limit', { min: 1, max: 500 }) || 20;
  const sql = await spatial.distanceSql('$1', '$2', '$3');
  const params = [lat, lng, radiusM];
  const where = [`f.publication_status = 'published'`, 'l.latitude IS NOT NULL', sql.within];
  if (req.query.category) {
    params.push(String(req.query.category).split(','));
    where.push(`(c.code = ANY($${params.length}) OR EXISTS (SELECT 1 FROM facility_category_assignments a JOIN facility_categories ac ON ac.id = a.category_id WHERE a.facility_id = f.id AND ac.code = ANY($${params.length})))`);
  }
  if (req.query.service) {
    // every listed service must be offered (AND), like the map's service filter
    const codes = String(req.query.service).split(',').map(s => s.trim()).filter(Boolean).slice(0, 20);
    params.push(PUBLIC_AVAILABILITY.filter(a => ['offered', 'scheduled'].includes(a)));
    const availParam = params.length;
    for (const code of codes) {
      params.push(code);
      where.push(`EXISTS (SELECT 1 FROM facility_services fs JOIN healthcare_services s ON s.id = fs.service_id
                   WHERE fs.facility_id = f.id AND s.code = $${params.length} AND fs.verification_status = 'verified' AND fs.availability_status = ANY($${availParam}))`);
    }
  }
  params.push(limit);
  const { rows } = await db.query(
    `SELECT f.facility_code AS code, f.name, c.code AS category_code, c.name AS category_name, c.icon, c.color,
            o.name AS ownership, b.name AS barangay, l.latitude, l.longitude, f.operational_status,
            round((${sql.distance})::numeric) AS distance_m
       FROM healthcare_facilities f
       JOIN facility_locations l ON l.facility_id = f.id
       JOIN facility_categories c ON c.id = f.primary_category_id
       LEFT JOIN ownership_types o ON o.id = f.ownership_type_id
       LEFT JOIN barangays b ON b.id = l.barangay_id
      WHERE ${where.join(' AND ')}
      ORDER BY ${sql.order}
      LIMIT $${params.length}`, params);
  res.set('Cache-Control', 'no-store');
  res.json({
    engine: await spatial.getEngine(), radiusMeters: radiusM,
    facilities: rows.map(r => ({ code: r.code, name: r.name, category: { code: r.category_code, name: r.category_name, icon: r.icon, color: r.color },
      ownership: r.ownership, barangay: r.barangay, operationalStatus: r.operational_status, location: { lat: r.latitude, lng: r.longitude }, distanceMeters: Number(r.distance_m) }))
  });
});

/** Simplification tolerance for map rendering, in metres (0 = full detail, at most 50 m) */
const toleranceOf = req => v.num(req.query.simplify, 'simplify', { min: 0, max: 50 }) || 0;
// boundaries change rarely; a short private cache plus ETag revalidation keeps admin uploads visible within minutes
const boundaryCache = res => res.set('Cache-Control', 'private, max-age=300');

router.get('/gis/boundary', async (req, res) => {
  const tol = toleranceOf(req);
  const caps = await spatial.capabilities();
  const { rows } = await db.query(
    `SELECT name, province, psgc_code, source, license, retrieved_on,
            ${caps.geometry ? `${spatial.geoJsonSql('boundary_geometry', '$1')} AS geometry,
            ST_NPoints(boundary_geometry) AS vertices,
            round((ST_Area(ST_Transform(boundary_geometry, ${spatial.PROJECTED_SRID})) / 1e6)::numeric, 2) AS area_km2`
              : 'boundary AS geometry, NULL::int AS vertices, NULL::numeric AS area_km2, $1::float8 AS _t'}
       FROM city_boundaries WHERE is_study_area LIMIT 1`, [tol]);
  if (!rows[0]) throw new HttpError(404, 'The study-area boundary has not been loaded. Run npm run db:seed.');
  const r = rows[0];
  boundaryCache(res);
  res.type('application/geo+json').json({
    type: 'FeatureCollection',
    metadata: { crs: 'EPSG:4326 (WGS 84), coordinates [longitude, latitude]', simplifiedToleranceMeters: caps.geometry ? tol : 0, originalVertices: r.vertices },
    features: [{ type: 'Feature', id: r.psgc_code || 'lipa-city',
      properties: { name: r.name, province: r.province, psgc_code: r.psgc_code, source: r.source, license: r.license, retrieved_on: r.retrieved_on, area_km2: r.area_km2 },
      geometry: r.geometry }]
  });
});

router.get('/gis/barangays', async (req, res) => {
  const tol = toleranceOf(req);
  const caps = await spatial.capabilities();
  const { rows } = await db.query(
    `SELECT b.id, b.name, b.psgc_code, d.name AS district, d.code AS district_code, b.boundary_source,
            ${caps.geometry
              ? `${spatial.geoJsonSql('b.boundary_geometry', '$1')} AS geometry,
                 ST_AsGeoJSON(ST_PointOnSurface(b.boundary_geometry), 6)::json AS label_point,
                 round((ST_Area(ST_Transform(b.boundary_geometry, ${spatial.PROJECTED_SRID})) / 1e6)::numeric, 3) AS area_km2`
              : `b.boundary AS geometry, NULL::json AS label_point, NULL::numeric AS area_km2, $1::float8 AS _t`},
            b.centroid_lat, b.centroid_lng,
            (SELECT COUNT(*) FROM facility_locations l JOIN healthcare_facilities f ON f.id = l.facility_id
              WHERE l.barangay_id = b.id AND f.publication_status = 'published')::int AS facility_count
       FROM barangays b LEFT JOIN health_districts d ON d.id = b.district_id
      WHERE b.boundary IS NOT NULL AND b.archived_at IS NULL ORDER BY b.name`, [tol]);
  const total = (await db.query('SELECT COUNT(*)::int AS n FROM barangays WHERE archived_at IS NULL')).rows[0].n;
  boundaryCache(res);
  res.type('application/geo+json').json({
    type: 'FeatureCollection',
    metadata: {
      note: `Boundaries are available for ${rows.length} of ${total} barangays.`,
      source: [...new Set(rows.map(r => r.boundary_source).filter(Boolean))].join('; '),
      simplifiedToleranceMeters: caps.geometry ? tol : 0
    },
    features: rows.map(r => ({
      type: 'Feature', id: r.psgc_code || String(r.id),
      properties: {
        id: r.id, name: r.name, psgc_code: r.psgc_code, district: r.district, district_code: r.district_code, area_km2: r.area_km2,
        facility_count: r.facility_count,
        // label position inside the polygon (ST_PointOnSurface), falling back to the recorded centroid
        label_point: r.label_point ? r.label_point.coordinates : (r.centroid_lat ? [r.centroid_lng, r.centroid_lat] : null)
      },
      geometry: r.geometry
    }))
  });
});

/** Health district polygons (union of their barangays' verified boundaries); empty until districts are assigned */
router.get('/gis/districts', async (req, res) => {
  const tol = toleranceOf(req);
  const caps = await spatial.capabilities();
  const districts = (await db.query('SELECT COUNT(*)::int AS n FROM health_districts WHERE archived_at IS NULL')).rows[0].n;
  let rows = [];
  if (caps.geometry) {
    rows = (await db.query(
      `SELECT code, name, barangay_count, ${spatial.geoJsonSql('geom', '$1')} AS geometry,
              round((ST_Area(ST_Transform(geom, ${spatial.PROJECTED_SRID})) / 1e6)::numeric, 2) AS area_km2
         FROM health_district_boundaries ORDER BY name`, [tol])).rows;
  }
  boundaryCache(res);
  res.type('application/geo+json').json({
    type: 'FeatureCollection',
    metadata: {
      available: rows.length > 0,
      note: rows.length
        ? `District boundaries are derived from the barangay boundaries assigned to ${rows.length} of ${districts} districts.`
        : !caps.geometry ? 'District boundaries need PostGIS (migration 012).'
          : 'No verified district boundaries yet: barangays have not been assigned to health districts.'
    },
    features: rows.map(r => ({ type: 'Feature', id: r.code, properties: { code: r.code, name: r.name, barangay_count: r.barangay_count, area_km2: r.area_km2 }, geometry: r.geometry }))
  });
});

/** External WMS / WMTS / XYZ overlays enabled by administrators */
router.get('/gis/layers', async (req, res) => {
  const { rows } = await db.query(
    `SELECT code, title, description, layer_type, url, layer_names, styles, image_format, transparent, opacity, min_zoom, max_zoom,
            attribution, license, default_visible
       FROM map_layers WHERE archived_at IS NULL AND is_enabled ORDER BY sort_order, title`);
  res.json({ layers: rows.map(r => ({ ...r, opacity: Number(r.opacity) })) });
});

module.exports = router;
module.exports.applyFilters = applyFilters;
