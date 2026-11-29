/* ============================================================
   geo.js — dependency-free geographic helpers:
   point-in-polygon, distance, distance to a boundary, OSM ring
   assembly, and the cached boundary layers (from the database,
   falling back to DATABASE/geo/*.geojson).
   ============================================================ */
const fs = require('fs');
const path = require('path');

const { GEO_DIR } = require('../paths');   // DATABASE/geo
const LIPA_BBOX = { minLat: 13.80, maxLat: 14.10, minLng: 121.00, maxLng: 121.35 };
const BOUNDARY_TOLERANCE_M = 200;   // points this close outside the boundary are accepted but flagged

function haversineKm([lat1, lng1], [lat2, lng2]) {
  const R = 6371, rad = x => (x * Math.PI) / 180;
  const dLat = rad(lat2 - lat1), dLng = rad(lng2 - lng1);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Ray casting on one ring of [lng, lat] positions */
function pointInRing(lng, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function pointInPolygon(lng, lat, polygon) {
  if (!polygon.length || !pointInRing(lng, lat, polygon[0])) return false;
  for (let k = 1; k < polygon.length; k++) if (pointInRing(lng, lat, polygon[k])) return false;
  return true;
}
function pointInGeometry(lng, lat, geometry) {
  if (!geometry) return false;
  if (geometry.type === 'Polygon') return pointInPolygon(lng, lat, geometry.coordinates);
  if (geometry.type === 'MultiPolygon') return geometry.coordinates.some(p => pointInPolygon(lng, lat, p));
  return false;
}

/** Shortest distance (metres) from a point to the edges of a polygon geometry (local planar approximation) */
function distanceToGeometryM(lng, lat, geometry) {
  const kx = 111320 * Math.cos((lat * Math.PI) / 180), ky = 110540;
  const polys = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  let best = Infinity;
  for (const poly of polys) for (const ring of poly) {
    for (let i = 1; i < ring.length; i++) {
      const ax = (ring[i - 1][0] - lng) * kx, ay = (ring[i - 1][1] - lat) * ky;
      const bx = (ring[i][0] - lng) * kx, by = (ring[i][1] - lat) * ky;
      const dx = bx - ax, dy = by - ay;
      const len2 = dx * dx + dy * dy;
      const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
      const px = ax + t * dx, py = ay + t * dy;
      best = Math.min(best, Math.hypot(px, py));
    }
  }
  return best;
}

function ringArea(ring) {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  return a / 2;
}
/** Centroid of the largest outer ring, as [lat, lng] */
function centroid(geometry) {
  const polys = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  let best = null, bestArea = 0;
  for (const p of polys) { const a = Math.abs(ringArea(p[0])); if (a > bestArea) { bestArea = a; best = p[0]; } }
  if (!best) return null;
  let cx = 0, cy = 0, a6 = 0;
  for (let i = 0, j = best.length - 1; i < best.length; j = i++) {
    const f = best[j][0] * best[i][1] - best[i][0] * best[j][1];
    cx += (best[j][0] + best[i][0]) * f; cy += (best[j][1] + best[i][1]) * f; a6 += f * 3;
  }
  return a6 ? [cy / a6, cx / a6] : null;
}
/** [minLng, minLat, maxLng, maxLat] */
function bbox(geometry) {
  const polys = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of polys) for (const ring of p) for (const [x, y] of ring) {
    if (x < minX) minX = x; if (y < minY) minY = y; if (x > maxX) maxX = x; if (y > maxY) maxY = y;
  }
  return [minX, minY, maxX, maxY];
}

/** Validates an uploaded GeoJSON boundary (Feature, FeatureCollection with one feature, or geometry) */
function parseBoundary(input) {
  let g = typeof input === 'string' ? JSON.parse(input) : input;
  if (g && g.type === 'FeatureCollection') {
    if (!Array.isArray(g.features) || g.features.length !== 1) throw new Error('The FeatureCollection must contain exactly one feature.');
    g = g.features[0];
  }
  if (g && g.type === 'Feature') g = g.geometry;
  if (!g || !['Polygon', 'MultiPolygon'].includes(g.type) || !Array.isArray(g.coordinates)) throw new Error('The boundary must be a GeoJSON Polygon or MultiPolygon.');
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
  let points = 0;
  for (const p of polys) for (const ring of p) {
    if (!Array.isArray(ring) || ring.length < 4) throw new Error('Each polygon ring needs at least 4 positions.');
    for (const pos of ring) {
      if (!Array.isArray(pos) || !Number.isFinite(pos[0]) || !Number.isFinite(pos[1])) throw new Error('Invalid coordinate in boundary.');
      if (pos[0] < LIPA_BBOX.minLng - 0.2 || pos[0] > LIPA_BBOX.maxLng + 0.2 || pos[1] < LIPA_BBOX.minLat - 0.2 || pos[1] > LIPA_BBOX.maxLat + 0.2) {
        throw new Error('The boundary lies outside the Lipa City area (coordinates must be [longitude, latitude] in WGS 84).');
      }
      points++;
    }
  }
  if (points === 0) throw new Error('The boundary has no coordinates.');
  if (points > 200000) throw new Error('The boundary has too many vertices; simplify it first.');
  return { type: g.type, coordinates: g.coordinates };
}

/**
 * Joins OSM relation member ways (Overpass "out geom") into closed rings.
 * Returns a GeoJSON geometry (Polygon or MultiPolygon) with [lng, lat] positions.
 */
function assembleRelation(members, precision = 5) {
  const round = v => Number(v.toFixed(precision));
  const toCoords = m => m.geometry.map(p => [round(p.lon), round(p.lat)]);
  const build = role => {
    const pool = members.filter(m => m.type === 'way' && m.geometry && (m.role || 'outer') === role).map(toCoords);
    const rings = [];
    const same = (a, b) => a[0] === b[0] && a[1] === b[1];
    while (pool.length) {
      let ring = pool.shift();
      let guard = 0;
      while (!same(ring[0], ring[ring.length - 1]) && guard++ < 10000) {
        const end = ring[ring.length - 1];
        const idx = pool.findIndex(w => same(w[0], end) || same(w[w.length - 1], end));
        if (idx === -1) break;
        const w = pool.splice(idx, 1)[0];
        ring = ring.concat(same(w[0], end) ? w.slice(1) : w.reverse().slice(1));
      }
      if (!same(ring[0], ring[ring.length - 1])) ring.push(ring[0]);
      if (ring.length >= 4) rings.push(ring);
    }
    return rings;
  };
  const outers = build('outer');
  const inners = build('inner');
  const polygons = outers.map(o => [o]);
  for (const inner of inners) {
    const host = polygons.find(p => pointInRing(inner[0][0], inner[0][1], p[0]));
    if (host) host.push(inner);
  }
  if (!polygons.length) return null;   // incomplete relation: no closed outer ring, so no boundary (never an empty polygon)
  if (polygons.length === 1) return { type: 'Polygon', coordinates: polygons[0] };
  return { type: 'MultiPolygon', coordinates: polygons };
}

/* =========================================================
   Boundary layers (cached)
   ========================================================= */
// one cache per database context (main / demo): a demo boundary upload never affects the real site
const caches = new Map();
let forceFiles = false;

function fileLayers() {
  const out = { city: null, barangays: [], source: 'files' };
  try {
    const city = JSON.parse(fs.readFileSync(path.join(GEO_DIR, 'lipa-boundary.geojson'), 'utf8'));
    out.city = { name: 'Lipa City', geometry: city.features ? city.features[0].geometry : city.geometry };
  } catch { /* missing */ }
  try {
    const b = JSON.parse(fs.readFileSync(path.join(GEO_DIR, 'lipa-barangays.geojson'), 'utf8'));
    out.barangays = (b.features || []).map(f => ({ id: null, name: f.properties.name, psgc_code: f.properties.psgc_code, geometry: f.geometry }));
  } catch { /* missing */ }
  return out;
}

async function loadLayers() {
  const db = require('../models/db');
  const key = forceFiles ? 'files' : db.contextKey();
  const hit = caches.get(key);
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.layers;
  let layers = null;
  if (!forceFiles) {
    try {
      const [c, b] = await Promise.all([
        db.query(`SELECT name, boundary FROM city_boundaries WHERE is_study_area LIMIT 1`),
        db.query(`SELECT id, name, psgc_code, boundary FROM barangays WHERE boundary IS NOT NULL AND archived_at IS NULL`)
      ]);
      if (c.rows[0]) {
        layers = {
          city: { name: c.rows[0].name, geometry: c.rows[0].boundary },
          barangays: b.rows.map(r => ({ id: r.id, name: r.name, psgc_code: r.psgc_code, geometry: r.boundary })),
          source: 'database'
        };
      }
    } catch { /* database unavailable or not migrated: fall back to files */ }
  }
  layers = layers || fileLayers();
  layers.barangays.forEach(b => { b.bbox = bbox(b.geometry); });
  if (layers.city) layers.city.bbox = bbox(layers.city.geometry);
  caches.set(key, { layers, at: Date.now() });
  return layers;
}

function invalidate() { caches.delete(require('../models/db').contextKey()); }
function useFileLayers(on = true) { forceFiles = on; caches.clear(); }

/**
 * Checks a coordinate against the study area.
 * Returns { ok, inside, outsideMeters, reason, warning }
 */
async function validateLipaCoordinate(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { ok: false, inside: false, reason: 'Latitude and longitude must be numbers.' };
  // reversed input, e.g. "121.162345, 13.941234"
  if (lat >= LIPA_BBOX.minLng - 1 && lat <= LIPA_BBOX.maxLng + 1 && lng >= LIPA_BBOX.minLat - 1 && lng <= LIPA_BBOX.maxLat + 1) {
    return { ok: false, inside: false, swapped: true, reason: 'Latitude and longitude appear to be swapped (Lipa City is near latitude 13.9, longitude 121.1).' };
  }
  if (lat < -90 || lat > 90) return { ok: false, inside: false, reason: 'Latitude must be between -90 and 90.' };
  if (lng < -180 || lng > 180) return { ok: false, inside: false, reason: 'Longitude must be between -180 and 180.' };
  if (lat < LIPA_BBOX.minLat || lat > LIPA_BBOX.maxLat || lng < LIPA_BBOX.minLng || lng > LIPA_BBOX.maxLng) {
    return { ok: false, inside: false, reason: 'The coordinates are outside the Lipa City area.' };
  }
  const { city } = await loadLayers();
  if (!city) return { ok: true, inside: true, warning: 'City boundary data is not loaded; only the area envelope was checked.' };
  if (pointInGeometry(lng, lat, city.geometry)) return { ok: true, inside: true, outsideMeters: 0 };
  const d = Math.round(distanceToGeometryM(lng, lat, city.geometry));
  if (d <= BOUNDARY_TOLERANCE_M) {
    return { ok: true, inside: false, outsideMeters: d, warning: `The point is ${d} m outside the Lipa City boundary. It can be saved for review, but confirm it is within Lipa City before verifying.` };
  }
  return { ok: false, inside: false, outsideMeters: d, reason: `The coordinates fall ${d >= 1000 ? (d / 1000).toFixed(1) + ' km' : d + ' m'} outside the Lipa City boundary.` };
}

/** Barangay whose mapped boundary contains the point (only barangays with boundary data) */
async function barangayAt(lat, lng) {
  const { barangays } = await loadLayers();
  const hit = barangays.find(b => lng >= b.bbox[0] && lng <= b.bbox[2] && lat >= b.bbox[1] && lat <= b.bbox[3] && pointInGeometry(lng, lat, b.geometry));
  return hit ? { id: hit.id, name: hit.name, psgc_code: hit.psgc_code } : null;
}

module.exports = {
  haversineKm, pointInGeometry, distanceToGeometryM, centroid, bbox, parseBoundary, assembleRelation,
  validateLipaCoordinate, barangayAt, loadLayers, invalidate, useFileLayers, LIPA_BBOX, BOUNDARY_TOLERANCE_M, GEO_DIR
};
