/* ============================================================
   ogc.js — OGC API - Features - Part 1: Core (OGC 17-069r4),
   GeoJSON encoding (RFC 7946), mounted at /api/ogc.

     GET /api/ogc                                landing page
     GET /api/ogc/api                            OpenAPI 3.0 definition
     GET /api/ogc/conformance                    conformance declaration
     GET /api/ogc/collections                    feature collections
     GET /api/ogc/collections/{id}               one collection (with extent)
     GET /api/ogc/collections/{id}/items         features: limit, offset, bbox, datetime (+ filters)
     GET /api/ogc/collections/{id}/items/{fid}   one feature

   Read-only and public: only PUBLISHED facilities and administrative
   boundaries; no account, user, or audit data is ever included.
   Coordinates are CRS84 (WGS 84 longitude, latitude), 6 decimals,
   exactly as stored. Works with QGIS ("OGC API - Features" / WFS3
   connection) and other OGC API clients.

   The conformance classes listed are implemented, but have not been
   certified with the OGC CITE test suite.
   ============================================================ */
const express = require('express');
const db = require('../models/db');
const spatial = require('../services/spatial');
const { PUBLIC_AVAILABILITY } = require('../models/constants');

const router = express.Router();

const CRS84 = 'http://www.opengis.net/def/crs/OGC/1.3/CRS84';
const TRS = 'http://www.opengis.net/def/uom/ISO-8601/0/Gregorian';
const CONFORMANCE = [
  'http://www.opengis.net/spec/ogcapi-features-1/1.0/conf/core',
  'http://www.opengis.net/spec/ogcapi-features-1/1.0/conf/geojson',
  'http://www.opengis.net/spec/ogcapi-features-1/1.0/conf/oas30'
];
const GEOJSON = 'application/geo+json';
const OAS = 'application/vnd.oai.openapi+json;version=3.0';
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 1000;

class OgcError extends Error {
  constructor(status, code, description) { super(description); this.status = status; this.code = code; }
}
const bad = msg => new OgcError(400, 'InvalidParameterValue', msg);

/* ---------- collections ---------- */
const COLLECTIONS = {
  facilities: {
    title: 'Healthcare facilities',
    description: 'Published healthcare facilities in Lipa City, Batangas, with verified coordinates. Service lists show periodically verified information, not real-time availability.',
    geometry: 'Point',
    filters: ['category', 'ownership', 'barangay', 'district', 'service'],
    temporal: 'f.updated_at'
  },
  barangays: {
    title: 'Barangays of Lipa City',
    description: 'The 72 barangays (PSGC codes). Geometry is the OpenStreetMap boundary where one is available, otherwise null.',
    geometry: 'MultiPolygon',
    filters: ['district'],
    temporal: 'b.updated_at'
  },
  'city-boundary': {
    title: 'Lipa City boundary (study area)',
    description: 'Administrative boundary of Lipa City used to validate facility locations.',
    geometry: 'MultiPolygon',
    filters: [],
    temporal: 'cb.updated_at'
  },
  'health-districts': {
    title: 'Health districts',
    description: 'Union of the verified barangay boundaries assigned to each health district. Empty until barangays are assigned to districts.',
    geometry: 'MultiPolygon',
    filters: [],
    temporal: null
  }
};
const COMMON_ITEM_PARAMS = ['limit', 'offset', 'bbox', 'datetime', 'f'];

/* ---------- helpers ---------- */
const baseUrl = req => `${req.protocol}://${req.get('host')}${req.baseUrl}`;

function checkParams(req, allowed) {
  for (const [k, val] of Object.entries(req.query)) {
    if (!allowed.includes(k)) throw new OgcError(400, 'InvalidParameterValue', `Unknown query parameter "${k}". Allowed: ${allowed.join(', ') || 'none'}.`);
    if (Array.isArray(val) || typeof val !== 'string') throw bad(`Parameter "${k}" must be given once.`);
  }
  if (req.query.f !== undefined && !['json', 'geojson'].includes(req.query.f)) {
    throw new OgcError(400, 'InvalidParameterValue', 'Only f=json (or f=geojson for features) is offered. HTML is not provided by this API.');
  }
}

function parseLimit(val) {
  if (val === undefined) return DEFAULT_LIMIT;
  if (!/^\d+$/.test(val) || Number(val) < 1) throw bad('limit must be a positive integer.');
  return Math.min(Number(val), MAX_LIMIT);   // larger values are capped, not rejected (req/core/fc-limit-response-1)
}
function parseOffset(val) {
  if (val === undefined) return 0;
  if (!/^\d+$/.test(val)) throw bad('offset must be a non-negative integer.');
  return Number(val);
}

/** bbox=minLon,minLat,maxLon,maxLat (or 6 numbers with heights) in CRS84; minLon > maxLon crosses the antimeridian */
function parseBbox(val) {
  if (val === undefined) return null;
  const p = val.split(',').map(s => Number(s.trim()));
  if (!(p.length === 4 || p.length === 6) || p.some(n => !Number.isFinite(n))) throw bad('bbox must be 4 (or 6) comma-separated numbers: minLon,minLat,maxLon,maxLat.');
  const b = p.length === 6 ? [p[0], p[1], p[3], p[4]] : p;
  if (b[1] > b[3]) throw bad('bbox: the lower latitude must not be greater than the upper latitude.');
  if (b.some((n, i) => (i % 2 === 0 ? Math.abs(n) > 180 : Math.abs(n) > 90))) throw bad('bbox values must be longitudes in [-180, 180] and latitudes in [-90, 90].');
  return b;
}

/** datetime: an RFC 3339 instant or date, or an interval "start/end" where either end may be ".." (open) */
function parseDatetime(val) {
  if (val === undefined) return null;
  const instant = s => {
    if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2}))?$/i.test(s)) return NaN;
    const d = new Date(/T/i.test(s) ? s : `${s}T00:00:00Z`);
    return d.getTime();
  };
  const parts = val.split('/');
  if (parts.length === 1) {
    const t = instant(parts[0]);
    if (Number.isNaN(t)) throw bad('datetime must be an RFC 3339 date-time (2026-11-29T00:00:00Z), a date, or an interval start/end with ".." for an open end.');
    // a bare date means that whole day
    const end = /T/i.test(parts[0]) ? t : t + 86400000 - 1;
    return { start: new Date(t), end: new Date(end) };
  }
  if (parts.length !== 2) throw bad('datetime interval must have exactly one "/".');
  const [a, b] = parts.map(s => (s === '..' || s === '' ? null : instant(s)));
  if ([a, b].some(x => Number.isNaN(x))) throw bad('datetime interval ends must be RFC 3339 date-times, dates, or "..".');
  if (a === null && b === null) throw bad('datetime interval cannot be open at both ends.');
  if (a !== null && b !== null && a > b) throw bad('datetime interval start is after its end.');
  return { start: a === null ? null : new Date(a), end: b === null ? null : new Date(b) };
}

function link(href, rel, type, title) { return { href, rel, type, ...(title ? { title } : {}) }; }

function withQuery(url, query, overrides) {
  const q = new URLSearchParams();
  for (const [k, val] of Object.entries({ ...query, ...overrides })) if (val !== undefined && val !== null) q.set(k, String(val));
  const s = q.toString();
  return s ? `${url}?${s}` : url;
}

/* ---------- per-collection queries ---------- */
async function queryFacilities({ bbox, time, filters, limit, offset, id }) {
  const caps = await spatial.capabilities();
  const params = [];
  const p = val => { params.push(val); return `$${params.length}`; };
  const where = [`f.publication_status = 'published'`, 'f.archived_at IS NULL', 'l.latitude IS NOT NULL'];
  if (id !== undefined) where.push(`f.facility_code = ${p(id)}`);
  if (bbox) {
    if (caps.geometry) {
      const env = (x1, x2) => `ST_MakeEnvelope(${p(x1)}::float8, ${p(bbox[1])}::float8, ${p(x2)}::float8, ${p(bbox[3])}::float8, 4326)`;
      where.push(bbox[0] <= bbox[2] ? `ST_Intersects(l.geom, ${env(bbox[0], bbox[2])})`
        : `(ST_Intersects(l.geom, ${env(bbox[0], 180)}) OR ST_Intersects(l.geom, ${env(-180, bbox[2])}))`);
    } else {
      const lon = bbox[0] <= bbox[2] ? `l.longitude BETWEEN ${p(bbox[0])} AND ${p(bbox[2])}` : `(l.longitude >= ${p(bbox[0])} OR l.longitude <= ${p(bbox[2])})`;
      where.push(`${lon} AND l.latitude BETWEEN ${p(bbox[1])} AND ${p(bbox[3])}`);
    }
  }
  if (time) {
    if (time.start) where.push(`f.updated_at >= ${p(time.start)}`);
    if (time.end) where.push(`f.updated_at <= ${p(time.end)}`);
  }
  const list = val => val.split(',').map(s => s.trim()).filter(Boolean);
  if (filters.category) {
    const ph = p(list(filters.category));
    where.push(`(c.code = ANY(${ph}) OR EXISTS (SELECT 1 FROM facility_category_assignments a JOIN facility_categories ac ON ac.id = a.category_id WHERE a.facility_id = f.id AND ac.code = ANY(${ph})))`);
  }
  if (filters.ownership) where.push(`o.code = ANY(${p(list(filters.ownership))})`);
  if (filters.barangay) where.push(`b.psgc_code = ANY(${p(list(filters.barangay))})`);
  if (filters.district) where.push(`d.code = ANY(${p(list(filters.district))})`);
  let availPh = null;
  const avail = () => availPh || (availPh = p(PUBLIC_AVAILABILITY.filter(a => ['offered', 'scheduled'].includes(a))));
  if (filters.service) {
    for (const code of list(filters.service)) {
      where.push(`EXISTS (SELECT 1 FROM facility_services fs JOIN healthcare_services s ON s.id = fs.service_id
                   WHERE fs.facility_id = f.id AND s.code = ${p(code)} AND fs.verification_status = 'verified' AND fs.availability_status = ANY(${avail()}))`);
    }
  }
  const from = `FROM healthcare_facilities f
      JOIN facility_categories c ON c.id = f.primary_category_id
      JOIN facility_locations l ON l.facility_id = f.id
      LEFT JOIN ownership_types o ON o.id = f.ownership_type_id
      LEFT JOIN barangays b ON b.id = l.barangay_id
      LEFT JOIN health_districts d ON d.id = COALESCE(l.district_id, b.district_id)
     WHERE ${where.join(' AND ')}`;
  const matched = (await db.query(`SELECT COUNT(*)::int AS n ${from}`, params.slice())).rows[0].n;
  const availSel = avail();
  const lim = p(limit), off = p(offset);
  const { rows } = await db.query(
    `SELECT f.facility_code, f.name, c.code AS category, c.name AS category_name, o.code AS ownership, o.name AS ownership_name,
            l.address_line, b.name AS barangay, b.psgc_code AS barangay_psgc, d.code AS district_code, d.name AS district, l.city, l.province,
            f.operational_status, f.is_24_hours, l.verification_status AS location_status, l.coordinate_source, l.verified_at AS location_verified_at,
            f.last_verified_at, f.updated_at, l.latitude, l.longitude,
            ${caps.geometry ? 'ST_AsGeoJSON(l.geom, 6)::json' : 'NULL::json'} AS geometry,
            (SELECT string_agg(ac.code, ',' ORDER BY ac.code) FROM facility_category_assignments a JOIN facility_categories ac ON ac.id = a.category_id WHERE a.facility_id = f.id) AS additional_categories,
            (SELECT string_agg(s.code, ',' ORDER BY s.code) FROM facility_services fs JOIN healthcare_services s ON s.id = fs.service_id
              WHERE fs.facility_id = f.id AND fs.verification_status = 'verified' AND fs.availability_status = ANY(${availSel})) AS services,
            (SELECT fc.value FROM facility_contacts fc WHERE fc.facility_id = f.id AND fc.contact_type IN ('landline','mobile','hotline') ORDER BY fc.is_primary DESC, fc.id LIMIT 1) AS phone,
            (SELECT fc.value FROM facility_contacts fc WHERE fc.facility_id = f.id AND fc.contact_type = 'website' ORDER BY fc.is_primary DESC, fc.id LIMIT 1) AS website
       ${from} ORDER BY f.facility_code LIMIT ${lim} OFFSET ${off}`, params);
  return {
    matched,
    features: rows.map(r => ({
      type: 'Feature',
      id: r.facility_code,
      geometry: r.geometry || { type: 'Point', coordinates: [r.longitude, r.latitude] },
      properties: {
        facility_code: r.facility_code, name: r.name, category: r.category, category_name: r.category_name,
        additional_categories: r.additional_categories, ownership: r.ownership, ownership_name: r.ownership_name,
        address: [r.address_line, r.barangay, r.city || 'Lipa City', r.province || 'Batangas'].filter(Boolean).join(', '),
        barangay: r.barangay, barangay_psgc: r.barangay_psgc, health_district: r.district, health_district_code: r.district_code,
        latitude: r.latitude, longitude: r.longitude, operational_status: r.operational_status, is_24_hours: r.is_24_hours,
        services: r.services, phone: r.phone, website: r.website,
        location_status: r.location_status, coordinate_source: r.coordinate_source,
        location_verified_at: r.location_verified_at && new Date(r.location_verified_at).toISOString(),
        last_verified_at: r.last_verified_at, updated_at: r.updated_at && new Date(r.updated_at).toISOString()
      }
    }))
  };
}

async function queryBarangays({ bbox, time, filters, limit, offset, id }) {
  const caps = await spatial.capabilities();
  const params = [];
  const p = val => { params.push(val); return `$${params.length}`; };
  const where = ['b.archived_at IS NULL'];
  if (id !== undefined) where.push(`b.psgc_code = ${p(id)}`);
  if (filters.district) where.push(`d.code = ANY(${p(filters.district.split(','))})`);
  if (time) {
    if (time.start) where.push(`b.updated_at >= ${p(time.start)}`);
    if (time.end) where.push(`b.updated_at <= ${p(time.end)}`);
  }
  let jsBbox = null;
  if (bbox && caps.geometry) {
    const env = (x1, x2) => `ST_MakeEnvelope(${p(x1)}::float8, ${p(bbox[1])}::float8, ${p(x2)}::float8, ${p(bbox[3])}::float8, 4326)`;
    where.push(bbox[0] <= bbox[2] ? `ST_Intersects(b.boundary_geometry, ${env(bbox[0], bbox[2])})`
      : `(ST_Intersects(b.boundary_geometry, ${env(bbox[0], 180)}) OR ST_Intersects(b.boundary_geometry, ${env(-180, bbox[2])}))`);
  } else if (bbox) {
    where.push('b.boundary IS NOT NULL');
    jsBbox = bbox;   // portable engine: filter by the polygon's bounding box in JavaScript
  }
  const sql = `SELECT b.name, b.psgc_code, b.classification, b.boundary_source, b.updated_at, d.name AS district, d.code AS district_code,
            ${caps.geometry ? `ST_AsGeoJSON(b.boundary_geometry, 6)::json AS geometry,
              round((ST_Area(ST_Transform(b.boundary_geometry, ${spatial.PROJECTED_SRID})) / 1e6)::numeric, 3) AS area_km2`
              : 'b.boundary AS geometry, NULL::numeric AS area_km2'},
            (SELECT COUNT(*) FROM facility_locations l JOIN healthcare_facilities f ON f.id = l.facility_id
              WHERE l.barangay_id = b.id AND f.publication_status = 'published')::int AS published_facilities
       FROM barangays b LEFT JOIN health_districts d ON d.id = b.district_id
      WHERE ${where.join(' AND ')} ORDER BY b.name`;
  let rows = (await db.query(sql, params)).rows;
  if (jsBbox) rows = rows.filter(r => spatial.bboxIntersects(spatial.geometryBbox(r.geometry), jsBbox));
  return {
    matched: rows.length,
    features: rows.slice(offset, offset + limit).map(r => ({
      type: 'Feature', id: r.psgc_code, geometry: r.geometry || null,
      properties: {
        name: r.name, psgc_code: r.psgc_code, classification: r.classification, health_district: r.district, health_district_code: r.district_code,
        has_boundary: !!r.geometry, area_km2: r.area_km2, boundary_source: r.boundary_source, published_facilities: r.published_facilities,
        updated_at: r.updated_at && new Date(r.updated_at).toISOString()
      }
    }))
  };
}

async function queryCityBoundary({ bbox, time, limit, offset, id }) {
  const caps = await spatial.capabilities();
  const params = [];
  const p = val => { params.push(val); return `$${params.length}`; };
  const where = ['cb.is_study_area'];
  if (id !== undefined) where.push(`COALESCE(cb.psgc_code, 'lipa-city') = ${p(id)}`);
  if (time) {
    if (time.start) where.push(`cb.updated_at >= ${p(time.start)}`);
    if (time.end) where.push(`cb.updated_at <= ${p(time.end)}`);
  }
  let rows = (await db.query(
    `SELECT cb.name, cb.province, cb.psgc_code, cb.source, cb.source_url, cb.license, cb.retrieved_on, cb.updated_at,
            cb.min_lng, cb.min_lat, cb.max_lng, cb.max_lat,
            ${caps.geometry ? `ST_AsGeoJSON(cb.boundary_geometry, 6)::json AS geometry,
              round((ST_Area(ST_Transform(cb.boundary_geometry, ${spatial.PROJECTED_SRID})) / 1e6)::numeric, 2) AS area_km2`
              : 'cb.boundary AS geometry, NULL::numeric AS area_km2'}
       FROM city_boundaries cb WHERE ${where.join(' AND ')}`, params)).rows;
  if (bbox) rows = rows.filter(r => spatial.bboxIntersects(spatial.geometryBbox(r.geometry), bbox));
  return {
    matched: rows.length,
    features: rows.slice(offset, offset + limit).map(r => ({
      type: 'Feature', id: r.psgc_code || 'lipa-city', geometry: r.geometry,
      properties: { name: r.name, province: r.province, psgc_code: r.psgc_code, area_km2: r.area_km2, source: r.source, source_url: r.source_url,
        license: r.license, retrieved_on: r.retrieved_on, updated_at: r.updated_at && new Date(r.updated_at).toISOString() }
    }))
  };
}

async function queryDistricts({ bbox, limit, offset, id }) {
  const caps = await spatial.capabilities();
  if (!caps.geometry) return { matched: 0, features: [] };
  const params = [];
  const p = val => { params.push(val); return `$${params.length}`; };
  const where = ['TRUE'];
  if (id !== undefined) where.push(`code = ${p(id)}`);
  if (bbox && bbox[0] <= bbox[2]) where.push(`ST_Intersects(geom, ST_MakeEnvelope(${p(bbox[0])}::float8, ${p(bbox[1])}::float8, ${p(bbox[2])}::float8, ${p(bbox[3])}::float8, 4326))`);
  const { rows } = await db.query(
    `SELECT code, name, barangay_count, ST_AsGeoJSON(geom, 6)::json AS geometry,
            round((ST_Area(ST_Transform(geom, ${spatial.PROJECTED_SRID})) / 1e6)::numeric, 2) AS area_km2
       FROM health_district_boundaries WHERE ${where.join(' AND ')} ORDER BY name`, params);
  return {
    matched: rows.length,
    features: rows.slice(offset, offset + limit).map(r => ({ type: 'Feature', id: r.code, geometry: r.geometry, properties: { code: r.code, name: r.name, barangay_count: r.barangay_count, area_km2: r.area_km2 } }))
  };
}

const QUERIES = { facilities: queryFacilities, barangays: queryBarangays, 'city-boundary': queryCityBoundary, 'health-districts': queryDistricts };

/** Spatial (CRS84) and temporal extent of a collection, computed from the data */
async function extentOf(id) {
  const caps = await spatial.capabilities();
  let row = null;
  if (id === 'facilities') {
    row = (await db.query(
      `SELECT MIN(l.longitude) AS x1, MIN(l.latitude) AS y1, MAX(l.longitude) AS x2, MAX(l.latitude) AS y2,
              MIN(f.updated_at) AS t1, MAX(f.updated_at) AS t2
         FROM healthcare_facilities f JOIN facility_locations l ON l.facility_id = f.id
        WHERE f.publication_status = 'published' AND l.latitude IS NOT NULL`)).rows[0];
  } else if (id === 'barangays' && caps.geometry) {
    row = (await db.query(
      `SELECT ST_XMin(e) AS x1, ST_YMin(e) AS y1, ST_XMax(e) AS x2, ST_YMax(e) AS y2, t1, t2
         FROM (SELECT ST_Extent(boundary_geometry) AS e, MIN(updated_at) AS t1, MAX(updated_at) AS t2 FROM barangays WHERE archived_at IS NULL) s`)).rows[0];
  } else if (id === 'health-districts' && caps.geometry) {
    row = (await db.query(`SELECT ST_XMin(e) AS x1, ST_YMin(e) AS y1, ST_XMax(e) AS x2, ST_YMax(e) AS y2 FROM (SELECT ST_Extent(geom) AS e FROM health_district_boundaries) s`)).rows[0];
  }
  if (!row || row.x1 === null || row.x1 === undefined) {
    row = { ...(row || {}), ...(await db.query(`SELECT min_lng AS x1, min_lat AS y1, max_lng AS x2, max_lat AS y2 FROM city_boundaries WHERE is_study_area LIMIT 1`)).rows[0] };
  }
  const extent = { spatial: { bbox: [[row.x1, row.y1, row.x2, row.y2].map(Number)], crs: CRS84 } };
  if (row.t1) extent.temporal = { interval: [[new Date(row.t1).toISOString(), row.t2 ? new Date(row.t2).toISOString() : null]], trs: TRS };
  return extent;
}

async function collectionInfo(req, id) {
  const c = COLLECTIONS[id];
  const base = baseUrl(req);
  return {
    id, title: c.title, description: c.description, itemType: 'feature', crs: [CRS84],
    extent: await extentOf(id),
    links: [
      link(`${base}/collections/${id}`, 'self', 'application/json', 'This collection'),
      link(`${base}/collections/${id}/items`, 'items', GEOJSON, `${c.title} (GeoJSON)`),
      link('https://www.openstreetmap.org/copyright', 'license', 'text/html', 'Geometry derived from OpenStreetMap: ODbL 1.0')
    ]
  };
}

/* ---------- open data: any site may read (no cookies are involved) ---------- */
router.use((req, res, next) => {
  if (!res.get('Access-Control-Allow-Origin')) res.set('Access-Control-Allow-Origin', '*');
  res.set('Cache-Control', 'no-cache');
  next();
});

/* ---------- routes ---------- */
router.get('/', (req, res) => {
  checkParams(req, ['f']);
  const base = baseUrl(req);
  res.json({
    title: 'Lipeño HealthConnect: OGC API - Features',
    description: 'Healthcare facilities and administrative boundaries of Lipa City, Batangas (WGS 84). Implements OGC API - Features - Part 1: Core with GeoJSON (self-declared, not CITE-certified).',
    links: [
      link(base, 'self', 'application/json', 'This document'),
      link(`${base}/api`, 'service-desc', OAS, 'API definition (OpenAPI 3.0)'),
      link(`${base}/conformance`, 'conformance', 'application/json', 'Conformance classes implemented by this server'),
      link(`${base}/collections`, 'data', 'application/json', 'Feature collections')
    ]
  });
});

router.get('/conformance', (req, res) => {
  checkParams(req, ['f']);
  res.json({ conformsTo: CONFORMANCE });
});

router.get('/api', (req, res) => {
  checkParams(req, ['f']);
  res.type(OAS).send(JSON.stringify(openapi(baseUrl(req))));
});

router.get('/collections', async (req, res) => {
  checkParams(req, ['f']);
  const base = baseUrl(req);
  res.json({
    links: [link(`${base}/collections`, 'self', 'application/json', 'Feature collections')],
    collections: await Promise.all(Object.keys(COLLECTIONS).map(id => collectionInfo(req, id)))
  });
});

function collectionOr404(id) {
  if (!Object.prototype.hasOwnProperty.call(COLLECTIONS, id)) throw new OgcError(404, 'NotFound', `Collection "${id}" does not exist.`);
  return COLLECTIONS[id];
}

router.get('/collections/:cid', async (req, res) => {
  collectionOr404(req.params.cid);
  checkParams(req, ['f']);
  res.json(await collectionInfo(req, req.params.cid));
});

router.get('/collections/:cid/items', async (req, res) => {
  const id = req.params.cid;
  const c = collectionOr404(id);
  checkParams(req, [...COMMON_ITEM_PARAMS, ...c.filters]);
  const limit = parseLimit(req.query.limit);
  const offset = parseOffset(req.query.offset);
  const bbox = parseBbox(req.query.bbox);
  const time = parseDatetime(req.query.datetime);
  const filters = Object.fromEntries(c.filters.filter(k => req.query[k]).map(k => [k, req.query[k]]));
  const { matched, features } = await QUERIES[id]({ bbox, time, filters, limit, offset });
  const base = baseUrl(req);
  const itemsUrl = `${base}/collections/${id}/items`;
  const query = { ...req.query, limit };
  const links = [
    link(withQuery(itemsUrl, query, { offset: offset || undefined }), 'self', GEOJSON, 'This page'),
    link(`${base}/collections/${id}`, 'collection', 'application/json', c.title)
  ];
  if (offset + features.length < matched) links.push(link(withQuery(itemsUrl, query, { offset: offset + limit }), 'next', GEOJSON, 'Next page'));
  if (offset > 0) links.push(link(withQuery(itemsUrl, query, { offset: Math.max(0, offset - limit) || undefined }), 'prev', GEOJSON, 'Previous page'));
  res.type(GEOJSON).send(JSON.stringify({
    type: 'FeatureCollection',
    timeStamp: new Date().toISOString(),
    numberMatched: matched,
    numberReturned: features.length,
    features,
    links
  }));
});

router.get('/collections/:cid/items/:fid', async (req, res) => {
  const id = req.params.cid;
  const c = collectionOr404(id);
  checkParams(req, ['f']);
  const { features } = await QUERIES[id]({ filters: {}, limit: 1, offset: 0, id: req.params.fid });
  if (!features.length) throw new OgcError(404, 'NotFound', `Feature "${req.params.fid}" does not exist in "${id}" (or is not published).`);
  const base = baseUrl(req);
  res.type(GEOJSON).send(JSON.stringify({
    ...features[0],
    links: [
      link(`${base}/collections/${id}/items/${encodeURIComponent(req.params.fid)}`, 'self', GEOJSON, 'This feature'),
      link(`${base}/collections/${id}`, 'collection', 'application/json', c.title)
    ]
  }));
});

router.use((req, res) => { throw new OgcError(404, 'NotFound', 'Not found. Start at the landing page of the OGC API.'); });

/* OGC exception format: { code, description } */
// eslint-disable-next-line no-unused-vars
router.use((err, req, res, next) => {
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ code: err.code || (status >= 500 ? 'ServerError' : 'InvalidParameterValue'), description: status >= 500 ? 'Unexpected server error.' : err.message });
});

/* ---------- OpenAPI 3.0 definition ---------- */
function openapi(base) {
  const ref = name => ({ $ref: `#/components/parameters/${name}` });
  const geojsonResponse = description => ({ description, content: { [GEOJSON]: { schema: { type: 'object' } } } });
  const jsonResponse = description => ({ description, content: { 'application/json': { schema: { type: 'object' } } } });
  const errors = { 400: { $ref: '#/components/responses/InvalidParameter' }, 404: { $ref: '#/components/responses/NotFound' }, 500: { $ref: '#/components/responses/ServerError' } };
  const filterParam = (name, description) => ({ name, in: 'query', required: false, style: 'form', explode: false, description, schema: { type: 'string' } });
  const paths = {
    '/': { get: { tags: ['Capabilities'], summary: 'Landing page', operationId: 'getLandingPage', parameters: [ref('f')], responses: { 200: jsonResponse('Links to the API definition, conformance, and collections'), ...errors } } },
    '/api': { get: { tags: ['Capabilities'], summary: 'This API definition', operationId: 'getApiDefinition', responses: { 200: { description: 'OpenAPI 3.0 document', content: { [OAS]: { schema: { type: 'object' } } } } } } },
    '/conformance': { get: { tags: ['Capabilities'], summary: 'Conformance classes implemented', operationId: 'getConformance', parameters: [ref('f')], responses: { 200: jsonResponse('conformsTo list'), ...errors } } },
    '/collections': { get: { tags: ['Capabilities'], summary: 'Feature collections', operationId: 'getCollections', parameters: [ref('f')], responses: { 200: jsonResponse('Collections with extents'), ...errors } } }
  };
  for (const [id, c] of Object.entries(COLLECTIONS)) {
    const filters = c.filters.map(k => filterParam(k, {
      category: 'Facility category code(s), comma-separated (primary or additional category)',
      ownership: 'Ownership code(s): public, private',
      barangay: 'Barangay PSGC code(s)',
      district: 'Health district code(s)',
      service: 'Service code(s); every listed service must be offered with verified information'
    }[k]));
    paths[`/collections/${id}`] = { get: { tags: ['Data'], summary: `${c.title}: metadata`, operationId: `describe_${id}`, parameters: [ref('f')], responses: { 200: jsonResponse('Collection metadata'), ...errors } } };
    paths[`/collections/${id}/items`] = { get: { tags: ['Data'], summary: `${c.title}: features`, operationId: `getFeatures_${id}`,
      parameters: [ref('limit'), ref('offset'), ref('bbox'), ref('datetime'), ref('fGeo'), ...filters], responses: { 200: geojsonResponse('GeoJSON FeatureCollection'), ...errors } } };
    paths[`/collections/${id}/items/{featureId}`] = { get: { tags: ['Data'], summary: `${c.title}: one feature`, operationId: `getFeature_${id}`,
      parameters: [{ name: 'featureId', in: 'path', required: true, schema: { type: 'string' } }, ref('fGeo')], responses: { 200: geojsonResponse('GeoJSON Feature'), ...errors } } };
  }
  return {
    openapi: '3.0.3',
    info: { title: 'Lipeño HealthConnect OGC API - Features', version: '1.0.0', description: 'Public, read-only access to published healthcare facilities and administrative boundaries of Lipa City (CRS84 / WGS 84). Service lists are periodically verified information, not real-time availability.', license: { name: 'Facility records: Lipeño HealthConnect; geometry partly © OpenStreetMap contributors (ODbL 1.0)', url: 'https://www.openstreetmap.org/copyright' } },
    servers: [{ url: base }],
    tags: [{ name: 'Capabilities' }, { name: 'Data' }],
    paths,
    components: {
      parameters: {
        f: { name: 'f', in: 'query', required: false, schema: { type: 'string', enum: ['json'] } },
        fGeo: { name: 'f', in: 'query', required: false, schema: { type: 'string', enum: ['json', 'geojson'] } },
        limit: { name: 'limit', in: 'query', required: false, style: 'form', explode: false, schema: { type: 'integer', minimum: 1, maximum: MAX_LIMIT, default: DEFAULT_LIMIT }, description: `Page size (values above ${MAX_LIMIT} are capped)` },
        offset: { name: 'offset', in: 'query', required: false, schema: { type: 'integer', minimum: 0, default: 0 }, description: 'Number of features to skip (used by the next/prev links)' },
        bbox: { name: 'bbox', in: 'query', required: false, style: 'form', explode: false, schema: { type: 'array', minItems: 4, maxItems: 6, items: { type: 'number' } }, description: 'minLon,minLat,maxLon,maxLat in CRS84 (WGS 84)' },
        datetime: { name: 'datetime', in: 'query', required: false, schema: { type: 'string' }, description: 'RFC 3339 instant or interval (start/end, ".." for open). Compared with the record\'s last update time' }
      },
      responses: {
        InvalidParameter: { description: 'Invalid or unknown query parameter', content: { 'application/json': { schema: { $ref: '#/components/schemas/exception' } } } },
        NotFound: { description: 'Collection or feature not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/exception' } } } },
        ServerError: { description: 'Server error', content: { 'application/json': { schema: { $ref: '#/components/schemas/exception' } } } }
      },
      schemas: { exception: { type: 'object', required: ['code'], properties: { code: { type: 'string' }, description: { type: 'string' } } } }
    }
  };
}

module.exports = router;
module.exports.parseBbox = parseBbox;
module.exports.parseDatetime = parseDatetime;
