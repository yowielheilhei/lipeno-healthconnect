/* ============================================================
   unit.test.js — tests that need no database
   Run: npm test
   ============================================================ */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://x:y@localhost:5432/none';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'unit-test-secret-unit-test-secret-1234';

const geo = require('../services/geo');
const v = require('../services/validate');
const { parseCoordinatePair } = require('../models/facilities');
const { applyFilters } = require('../routes/public');
const { checkPasswordPolicy } = require('../routes/auth');

geo.useFileLayers(true); // boundary polygons from DATABASE/geo, independent of the database

const paths = require('../paths');
const ROOT = paths.DATABASE_DIR;
const seed = JSON.parse(fs.readFileSync(path.join(ROOT, 'seeds/facilities.seed.json'), 'utf8'));
const brgySeed = JSON.parse(fs.readFileSync(path.join(ROOT, 'seeds/barangays.seed.json'), 'utf8'));
const migration = fs.readFileSync(path.join(ROOT, 'migrations/002_reference_data.sql'), 'utf8');

/* ---------- geography ---------- */
test('coordinates inside Lipa City are accepted', async () => {
  const r = await geo.validateLipaCoordinate(13.9411, 121.1631);
  assert.equal(r.ok, true);
  assert.equal(r.inside, true);
});

test('coordinates outside Lipa City are rejected', async () => {
  assert.equal((await geo.validateLipaCoordinate(14.5995, 120.9842)).ok, false);   // Manila
  assert.equal((await geo.validateLipaCoordinate(13.7565, 121.0583)).ok, false);   // Batangas City
  assert.equal((await geo.validateLipaCoordinate(13.95, 121.30)).ok, false);       // inside envelope, far outside polygon
  assert.equal((await geo.validateLipaCoordinate(NaN, 121.16)).ok, false);
  assert.equal((await geo.validateLipaCoordinate(95, 121.16)).ok, false);          // invalid latitude
});

test('swapped latitude/longitude is detected', async () => {
  const r = await geo.validateLipaCoordinate(121.162345, 13.941234);
  assert.equal(r.ok, false);
  assert.equal(r.swapped, true);
});

test('points just outside the boundary are accepted with a warning', async () => {
  const { city } = await geo.loadLayers();
  // walk east from the city center until just outside the polygon
  let lng = 121.16, lat = 13.94;
  while (geo.pointInGeometry(lng, lat, city.geometry)) lng += 0.0002;
  const r = await geo.validateLipaCoordinate(lat, lng + 0.0003); // ~30 m outside
  assert.equal(r.ok, true);
  assert.equal(r.inside, false);
  assert.ok(r.outsideMeters > 0 && r.outsideMeters <= geo.BOUNDARY_TOLERANCE_M, `outside by ${r.outsideMeters} m`);
  assert.match(r.warning, /outside the Lipa City boundary/);
});

test('barangay lookup uses boundary polygons', async () => {
  const hit = await geo.barangayAt(13.938613, 121.165708); // N.L. Villa Memorial Medical Center (OSM way/942774164)
  assert.ok(hit, 'expected a barangay polygon');
  assert.equal(hit.psgc_code, '0401014049');
});

test('coordinate pairs are parsed from pasted text', () => {
  assert.deepEqual(parseCoordinatePair('13.941234, 121.162345'), { latitude: 13.941234, longitude: 121.162345 });
  assert.deepEqual(parseCoordinatePair('13.941234 121.162345'), { latitude: 13.941234, longitude: 121.162345 });
  assert.deepEqual(parseCoordinatePair('13.941234°N, 121.162345°E'), { latitude: 13.941234, longitude: 121.162345 });
  assert.deepEqual(parseCoordinatePair('https://www.google.com/maps/@13.9412345,121.1623456,18z'), { latitude: 13.9412345, longitude: 121.1623456 });
  assert.equal(parseCoordinatePair('not coordinates'), null);
});

test('boundary GeoJSON validation', () => {
  const ok = geo.parseBoundary({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[121.1, 13.9], [121.2, 13.9], [121.2, 14.0], [121.1, 13.9]]] } });
  assert.equal(ok.type, 'Polygon');
  assert.throws(() => geo.parseBoundary({ type: 'Point', coordinates: [121.1, 13.9] }), /Polygon/);
  assert.throws(() => geo.parseBoundary({ type: 'Polygon', coordinates: [[[13.9, 121.1], [13.9, 121.2], [14.0, 121.2], [13.9, 121.1]]] }), /outside/);
});

test('haversine distance is plausible', () => {
  const km = geo.haversineKm([13.9411, 121.1631], [13.9570, 121.1623]);
  assert.ok(km > 1.6 && km < 1.9, `got ${km}`);
});

/* ---------- validation ---------- */
test('string validator trims, enforces length and strips control characters', () => {
  assert.equal(v.str('  Lipa \u0007 ', 'Name'), 'Lipa');
  assert.equal(v.str('', 'Name'), null);
  assert.throws(() => v.str('', 'Name', { required: true }), /required/);
  assert.throws(() => v.str('x'.repeat(301), 'Address', { max: 300 }), /at most/);
});

test('url validator only allows http(s)', () => {
  assert.equal(v.url('https://example.org/path', 'Website'), 'https://example.org/path');
  assert.throws(() => v.url('javascript:alert(1)', 'Website'));
  assert.throws(() => v.url('not a url', 'Website'));
});

test('phone, email, date and time validators', () => {
  assert.equal(v.phone('(043) 756-1217', 'Phone'), '(043) 756-1217');
  assert.equal(v.phone('+63 43 784 9999 loc. 1157', 'Phone'), '+63 43 784 9999 loc. 1157');
  assert.throws(() => v.phone('<script>', 'Phone'));
  assert.equal(v.email('info@example.org', 'Email'), 'info@example.org');
  assert.throws(() => v.email('nope', 'Email'));
  assert.equal(v.date('2026-01-15', 'Date'), '2026-01-15');
  assert.throws(() => v.date('2099-01-01', 'Date'), /future/);
  assert.equal(v.time('08:30', 'Time'), '08:30');
  assert.throws(() => v.time('25:00', 'Time'));
});

test('password policy', () => {
  assert.doesNotThrow(() => checkPasswordPolicy('Lipa-Health-2026', { email: 'juan@example.com' }));
  assert.throws(() => checkPasswordPolicy('short1'), /at least 10/);
  assert.throws(() => checkPasswordPolicy('onlyletterslong'), /letters and numbers/);
  assert.throws(() => checkPasswordPolicy('juandelacruz99', { email: 'juandelacruz@example.com' }), /email/);
  assert.throws(() => checkPasswordPolicy('password12345'), /predictable/);
});

/* ---------- public search / filtering ---------- */
const fake = (code, name, cat, own, services, extra = {}) => ({
  code, name, alternateNames: [], category: { code: cat, name: cat }, additionalCategories: [], ownership: { code: own, name: own },
  address: { full: `${name}, Lipa City`, barangay: { id: 1, name: 'Sabang' }, district: { code: 'north', name: 'North District' } },
  location: { lat: 13.94, lng: 121.16 },
  operationalStatus: 'operational', services: services.map(([c, s, n]) => ({ code: c, status: s, name: n })), ...extra
});
const list = [
  fake('LHC-90001', 'Test Hospital A', 'hospital', 'private', [['ct_scan', 'offered', 'CT scan'], ['xray', 'offered', 'X-ray']]),
  fake('LHC-90002', 'Test Hospital B', 'hospital', 'public', [['ct_scan', 'pending_verification', 'CT scan']]),
  fake('LHC-90003', 'Test Clinic C', 'medical_clinic', 'private', [['ct_scan', 'referral_only', 'CT scan']], { additionalCategories: [{ code: 'laboratory', name: 'Laboratory' }] }),
  fake('LHC-90004', 'Test Lab D', 'laboratory', 'private', [['cbc', 'scheduled', 'Complete Blood Count']], { location: { lat: 13.99, lng: 121.20 } })
];

test('service filter returns only facilities that offer the service', () => {
  assert.deepEqual(applyFilters(list, { service: 'ct_scan' }).map(f => f.code), ['LHC-90001']);
});

test('availability parameter widens what counts as offering', () => {
  assert.deepEqual(applyFilters(list, { service: 'ct_scan', availability: 'offered,referral_only' }).map(f => f.code), ['LHC-90001', 'LHC-90003']);
});

test('pending verification is never accepted as a public availability', () => {
  assert.deepEqual(applyFilters(list, { service: 'ct_scan', availability: 'pending_verification' }).map(f => f.code), []);
});

test('text search matches service names only for offered services', () => {
  assert.deepEqual(applyFilters(list, { q: 'ct scan' }).map(f => f.code), ['LHC-90001']);
  assert.deepEqual(applyFilters(list, { q: 'complete blood' }).map(f => f.code), ['LHC-90004']);
});

test('category filter matches primary and additional categories', () => {
  assert.deepEqual(applyFilters(list, { category: 'laboratory' }).map(f => f.code), ['LHC-90003', 'LHC-90004']);
});

test('multiple filters combine with AND; bbox filters by location', () => {
  assert.deepEqual(applyFilters(list, { category: 'hospital', ownership: 'public' }).map(f => f.code), ['LHC-90002']);
  assert.deepEqual(applyFilters(list, { service: 'ct_scan,xray' }).map(f => f.code), ['LHC-90001']);
  assert.deepEqual(applyFilters(list, { bbox: '121.18,13.98,121.22,14.00' }).map(f => f.code), ['LHC-90004']);
});

/* ---------- OGC API parameters and GeoJSON import validation ---------- */
const { parseBbox, parseDatetime } = require('../routes/ogc');
const { geojsonToRows } = require('../routes/admin/transfer');

test('OGC bbox: 4 or 6 numbers in CRS84, latitude order and ranges checked, antimeridian allowed', () => {
  assert.deepEqual(parseBbox('121.1,13.9,121.2,14.0'), [121.1, 13.9, 121.2, 14.0]);
  assert.deepEqual(parseBbox('121.1,13.9,0,121.2,14.0,100'), [121.1, 13.9, 121.2, 14.0]);
  assert.deepEqual(parseBbox('170,-10,-170,10'), [170, -10, -170, 10]);   // crosses the antimeridian
  for (const bad of ['1,2,3', 'a,b,c,d', '121,14,122,13', '200,0,201,1', '0,95,1,96']) assert.throws(() => parseBbox(bad), /bbox/);
  assert.equal(parseBbox(undefined), null);
});

test('OGC datetime: instants, dates, and open or closed intervals (RFC 3339)', () => {
  const day = parseDatetime('2026-11-29');
  assert.equal(day.start.toISOString(), '2026-11-29T00:00:00.000Z');
  assert.equal(day.end.toISOString(), '2026-11-29T23:59:59.999Z');
  assert.equal(parseDatetime('2026-11-29T08:00:00+08:00').start.toISOString(), '2026-11-29T00:00:00.000Z');
  assert.equal(parseDatetime('../2026-01-01T00:00:00Z').start, null);
  assert.equal(parseDatetime('2026-01-01/..').end, null);
  for (const bad of ['yesterday', '../..', '2026-02-01/2026-01-01', '2026-01-01/2026-02-01/2026-03-01', '2026-13-45T99:00:00Z']) assert.throws(() => parseDatetime(bad), /datetime/);
});

test('GeoJSON import follows RFC 7946: [lng, lat] order, Point only, WGS 84 only', () => {
  const pt = (coords, props = {}) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: coords }, properties: { name: 'X', category: 'hospital', ...props } });
  const { rows, unknownProperties } = geojsonToRows(JSON.stringify({
    type: 'FeatureCollection',
    features: [
      pt([121.1631, 13.9411], { ownership: 'public', services: 'cbc,xray', health_district: 'Lipa District', health_district_code: 'd1', mystery: 1 }),
      pt([13.9411, 121.1631]),
      pt([121.1631, 13.9411, 312.5]),
      { type: 'Feature', geometry: { type: 'LineString', coordinates: [[121.1, 13.9], [121.2, 14]] }, properties: { name: 'Road' } },
      { type: 'Feature', geometry: null, properties: { name: 'No location', category: 'hospital' } },
      pt([181, 13])
    ]
  }));
  assert.deepEqual([rows[0].row.longitude, rows[0].row.latitude], ['121.1631', '13.9411']);
  assert.equal(rows[0].row.category_code, 'hospital');
  assert.equal(rows[0].row.ownership_code, 'public');
  assert.equal(rows[0].row.services, 'cbc|xray');
  assert.equal(rows[0].row.health_district_code, 'd1', 'the explicit column wins over the alias');
  assert.equal(rows[0].row.coordinate_source, 'geojson_import');
  assert.deepEqual(unknownProperties, ['mystery']);
  assert.match(rows[1].errors[0], /\[latitude, longitude\]/);
  assert.match(rows[2].warnings[0], /altitude/);
  assert.match(rows[3].errors[0], /LineString/);
  assert.equal(rows[4].errors.length, 0);
  assert.match(rows[4].warnings[0], /without coordinates/);
  assert.match(rows[5].errors[0], /out of range/);
  assert.throws(() => geojsonToRows('{"type":"FeatureCollection","crs":{"type":"name","properties":{"name":"EPSG:3857"}},"features":[]}'), /EPSG:4326/);
  assert.doesNotThrow(() => geojsonToRows(JSON.stringify({ type: 'FeatureCollection', crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:OGC:1.3:CRS84' } }, features: [pt([121.16, 13.94])] })));
  assert.throws(() => geojsonToRows('not json'), /not valid JSON/);
  assert.throws(() => geojsonToRows('{"type":"Point","coordinates":[121,14]}'), /FeatureCollection/);
});

/* ---------- icon data (the frontends' own test suites check their pages) ---------- */
test('every facility category has a Lucide icon mapping', () => {
  const m008 = fs.readFileSync(path.join(ROOT, 'migrations/008_lucide_icons.sql'), 'utf8');
  for (const [, code] of migration.matchAll(/\('([a-z_]+)',\s*'[^']+',\s*'[^']*',\s*'[^']+',\s*'#[0-9a-f]{6}'/gi)) assert.ok(m008.includes(`('${code}',`), `no icon mapping for category ${code}`);
});

/* ---------- research / seed data integrity ---------- */
test('PSGC barangay list has the 72 barangays of Lipa City with unique codes', () => {
  assert.equal(brgySeed.barangays.length, 72);
  assert.equal(new Set(brgySeed.barangays.map(b => b.psgc_code)).size, 72);
  assert.ok(brgySeed.barangays.every(b => /^0401014\d{3}$/.test(b.psgc_code)));
});

test('every seeded coordinate lies inside the Lipa City boundary', async () => {
  const located = seed.facilities.filter(f => f.latitude !== null);
  assert.ok(located.length > 50);
  for (const f of located) assert.equal((await geo.validateLipaCoordinate(f.latitude, f.longitude)).inside, true, f.name);
});

test('seeded coordinates come only from OpenStreetMap and are never marked verified', () => {
  for (const f of seed.facilities) {
    if (f.latitude === null) assert.equal(f.longitude, null);
    else assert.match(f.source_reference, /^https:\/\/www\.openstreetmap\.org\/(node|way|relation)\/\d+$/);
    assert.notEqual(f.location_status, 'verified');
  }
});

test('seeded services are all pending verification', () => {
  for (const f of seed.facilities) for (const s of f.services) assert.equal(s.status, 'pending_verification', `${f.name}: ${s.code}`);
});

test('seed categories and services exist in the reference data migration', () => {
  for (const f of seed.facilities) {
    assert.ok(migration.includes(`('${f.category}',`), `unknown category ${f.category}`);
    for (const s of f.services) assert.ok(migration.includes(`('${s.code}',`), `unknown service ${s.code}`);
  }
});

test('no duplicate OSM elements in the seed', () => {
  const keys = seed.facilities.filter(f => f.osm_id).map(f => `${f.osm_type}/${f.osm_id}`);
  assert.equal(new Set(keys).size, keys.length);
});
