/* ============================================================
   spatial.js — spatial queries with two interchangeable engines:
     postgis   used automatically when migration 005 has added
               facility_locations.geographic_point (ST_DWithin,
               ST_Distance, ST_Covers, GiST indexes)
     portable  plain SQL (haversine) + JavaScript point-in-polygon,
               used when PostGIS is not installed
   Callers never need to know which engine is active.
   ============================================================ */
const db = require('../models/db');
const geo = require('./geo');

const engines = new Map();   // per database context (main / demo)
const caps = new Map();

/** Projected CRS used for metre-based operations (simplification, areas): WGS 84 / UTM zone 51N covers Lipa City */
const PROJECTED_SRID = 32651;

/**
 * What the database offers: { postgis, geometry }.
 *   postgis   geography columns of migration 005 (distances, containment)
 *   geometry  planar geometry columns of migration 012 (bbox intersection, simplification, areas, district unions)
 */
async function capabilities() {
  const key = db.contextKey();
  if (caps.has(key)) return caps.get(key);
  const out = { postgis: (await getEngine()) === 'postgis', geometry: false };
  if (out.postgis) {
    try {
      const { rows } = await db.query(
        `SELECT COUNT(*)::int AS n FROM information_schema.columns
          WHERE (table_name = 'facility_locations' AND column_name = 'geom')
             OR (table_name = 'barangays' AND column_name = 'boundary_geometry')
             OR (table_name = 'city_boundaries' AND column_name = 'boundary_geometry')`);
      out.geometry = rows[0].n === 3;
    } catch { /* keep false */ }
  }
  caps.set(key, out);
  return out;
}

/**
 * GeoJSON geometry expression for a planar column, optionally simplified with a tolerance in metres
 * (ST_SimplifyPreserveTopology in EPSG:32651, then back to EPSG:4326). Coordinates keep 6 decimals,
 * the precision the database stores (about 0.1 m), so no accuracy is lost beyond the requested tolerance.
 */
function geoJsonSql(column, toleranceParam) {
  if (!toleranceParam) return `ST_AsGeoJSON(${column}, 6)::json`;
  return `CASE WHEN ${toleranceParam}::float8 > 0
            THEN ST_AsGeoJSON(ST_Transform(ST_SimplifyPreserveTopology(ST_Transform(${column}, ${PROJECTED_SRID}), ${toleranceParam}::float8), 4326), 6)::json
            ELSE ST_AsGeoJSON(${column}, 6)::json END`;
}

async function getEngine() {
  const key = db.contextKey();
  if (engines.has(key)) return engines.get(key);
  let engine;
  try {
    const { rows } = await db.query(
      `SELECT 1 FROM information_schema.columns WHERE table_name = 'facility_locations' AND column_name = 'geographic_point'`);
    engine = rows.length ? 'postgis' : 'portable';
  } catch { engine = 'portable'; }
  engines.set(key, engine);
  return engine;
}

/**
 * SQL snippets for "distance in metres from ($latParam, $lngParam)" and
 * "within radius $rParam metres" against facility_locations alias `l`.
 */
async function distanceSql(latParam, lngParam, rParam) {
  if ((await getEngine()) === 'postgis') {
    const pt = `ST_SetSRID(ST_MakePoint(${lngParam}::float8, ${latParam}::float8), 4326)::geography`;
    // ST_DWithin narrows the rows through the GiST index; ordering by the exact (spheroid) distance keeps the
    // list consistent with the distances shown (the <-> operator orders by sphere distance)
    return {
      distance: `ST_Distance(l.geographic_point, ${pt})`,
      within: `ST_DWithin(l.geographic_point, ${pt}, ${rParam}::float8)`,
      order: `ST_Distance(l.geographic_point, ${pt})`
    };
  }
  const d = `(6371000 * 2 * asin(sqrt(power(sin(radians((l.latitude - ${latParam}::numeric)::float8) / 2), 2)
             + cos(radians(${latParam}::float8)) * cos(radians(l.latitude::float8))
             * power(sin(radians((l.longitude - ${lngParam}::numeric)::float8) / 2), 2))))`;
  // bounding-box prefilter uses the (latitude, longitude) index; then exact distance
  const within = `(l.latitude BETWEEN ${latParam}::numeric - (${rParam}::numeric / 110540) AND ${latParam}::numeric + (${rParam}::numeric / 110540)
     AND l.longitude BETWEEN ${lngParam}::numeric - (${rParam}::numeric / (111320 * cos(radians(${latParam}::float8))))::numeric
                          AND ${lngParam}::numeric + (${rParam}::numeric / (111320 * cos(radians(${latParam}::float8))))::numeric
     AND ${d} <= ${rParam}::float8)`;
  return { distance: d, within, order: d };
}

/** Is the point inside the study area? + barangay containing it */
async function checkPoint(lat, lng) {
  const result = await geo.validateLipaCoordinate(lat, lng);
  if ((await getEngine()) === 'postgis' && result.ok !== false && !result.swapped) {
    try {
      const pt = 'ST_SetSRID(ST_MakePoint($2::float8, $1::float8), 4326)::geography';
      const { rows } = await db.query(
        `SELECT ST_Covers(boundary_geom, ${pt}) AS inside, ST_Distance(boundary_geom, ${pt}) AS dist
           FROM city_boundaries WHERE is_study_area AND boundary_geom IS NOT NULL LIMIT 1`, [lat, lng]);
      if (rows[0]) {
        // PostGIS (spheroid distance to the true boundary) is authoritative; keep the message consistent with it
        const d = rows[0].inside ? 0 : Math.round(rows[0].dist);
        result.inside = rows[0].inside;
        result.outsideMeters = d;
        delete result.warning;
        if (!rows[0].inside && d > geo.BOUNDARY_TOLERANCE_M) {
          result.ok = false;
          result.reason = `The coordinates fall ${d >= 1000 ? (d / 1000).toFixed(1) + ' km' : d + ' m'} outside the Lipa City boundary.`;
        } else if (!rows[0].inside) {
          result.warning = `The point is ${d} m outside the Lipa City boundary. It can be saved for review, but confirm it is within Lipa City before verifying.`;
        }
      }
      const b = await db.query(
        `SELECT id, name, psgc_code FROM barangays WHERE boundary_geom IS NOT NULL AND archived_at IS NULL AND ST_Covers(boundary_geom, ${pt}) LIMIT 1`, [lat, lng]);
      result.barangay = b.rows[0] || null;
      return result;
    } catch { /* fall through to the portable engine */ }
  }
  result.barangay = result.ok === false ? null : await geo.barangayAt(lat, lng);
  return result;
}

/** Bounding box [minLng, minLat, maxLng, maxLat] of any GeoJSON geometry (portable engine) */
function geometryBbox(g) {
  if (!g) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const walk = c => {
    if (typeof c[0] === 'number') { minX = Math.min(minX, c[0]); maxX = Math.max(maxX, c[0]); minY = Math.min(minY, c[1]); maxY = Math.max(maxY, c[1]); }
    else c.forEach(walk);
  };
  if (g.type === 'GeometryCollection') g.geometries.forEach(x => walk(x.coordinates)); else walk(g.coordinates);
  return Number.isFinite(minX) ? [minX, minY, maxX, maxY] : null;
}

/** Do two [minX, minY, maxX, maxY] boxes intersect? The query box may cross the antimeridian (minX > maxX). */
function bboxIntersects(a, q) {
  if (!a) return false;
  const lonHit = q[0] <= q[2] ? !(a[2] < q[0] || a[0] > q[2]) : (a[2] >= q[0] || a[0] <= q[2]);
  return lonHit && !(a[3] < q[1] || a[1] > q[3]);
}

module.exports = {
  getEngine, capabilities, distanceSql, checkPoint, geoJsonSql, geometryBbox, bboxIntersects, PROJECTED_SRID,
  reset: () => { engines.clear(); caps.clear(); }
};
