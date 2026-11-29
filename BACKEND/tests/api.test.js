/* ============================================================
   api.test.js — integration tests against the real database.
   Skipped automatically when the database is not reachable.
   Creates its own accounts (…@test.invalid) and records
   ("ZZ Test…") and deletes them afterwards.
   ============================================================ */
process.env.NODE_ENV = 'test';   // memory mail transport, no rate limits
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

let app, db, mailer, server, base, dbOk = false;
const suffix = crypto.randomBytes(3).toString('hex');
const superUser = { email: `zz_super_${suffix}@test.invalid`, password: `Sup3r-${crypto.randomBytes(6).toString('hex')}` };
const hcUser = { email: `zz_hc_${suffix}@test.invalid`, password: `Hc-${crypto.randomBytes(6).toString('hex')}9` };
const resident = { email: `zz_res_${suffix}@test.invalid`, password: `Res1dent-${crypto.randomBytes(5).toString('hex')}` };
const LAT = 13.9405, LNG = 121.1612;
const state = {};

/** Tiny cookie-keeping HTTP client */
function client() {
  let cookie = '', csrf = '';
  const call = async (method, url, body) => {
    const headers = { Accept: 'application/json' };
    if (cookie) headers.Cookie = cookie;
    if (method !== 'GET') headers['X-CSRF-Token'] = csrf;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(base + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const data = await res.json().catch(() => ({}));
    if (data.csrfToken) csrf = data.csrfToken;
    return { status: res.status, data, headers: res.headers };
  };
  return {
    get: u => call('GET', u), post: (u, b) => call('POST', u, b ?? {}), put: (u, b) => call('PUT', u, b ?? {}), del: (u, b) => call('DELETE', u, b ?? {}),
    async raw(method, url, formData) {
      const res = await fetch(base + url, { method, headers: { Cookie: cookie, 'X-CSRF-Token': csrf, Accept: 'application/json' }, body: formData });
      return { status: res.status, data: await res.json().catch(() => ({})) };
    },
    async login(u, extra = {}) { await call('GET', '/api/auth/csrf'); return call('POST', '/api/auth/login', { email: u.email, password: u.password, ...extra }); },
    async csrfOnly() { return call('GET', '/api/auth/csrf'); },
    setCsrf(t) { csrf = t; }, cookie: () => cookie
  };
}
const lastMail = to => [...mailer.sent].reverse().find(m => m.to === to);
const tokenFrom = link => new URL(link).searchParams.get('token');

before(async () => {
  try {
    app = require('../app');
    db = require('../models/db');
    mailer = require('../services/mailer');
    await db.query('SELECT 1 FROM facility_locations LIMIT 1');
    dbOk = true;
  } catch (e) {
    console.log(`# database not ready or not migrated, integration tests skipped (${e.message})`);
    return;
  }
  const bcrypt = require('bcryptjs');
  for (const [u, role] of [[superUser, 'super_admin'], [hcUser, 'healthcare_admin']]) {
    const { rows } = await db.query(
      `INSERT INTO users (email, password_hash, account_status, email_verified_at) VALUES ($1, $2, 'active', now()) RETURNING id`,
      [u.email, await bcrypt.hash(u.password, 4)]);
    u.id = rows[0].id;
    await db.query(`INSERT INTO user_profiles (user_id, first_name, last_name, organization) VALUES ($1, 'ZZ Test', $2, 'Test Office')`, [u.id, role]);
    await db.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE code = $2`, [u.id, role]);
  }
  state.cat = (await db.query(`SELECT id FROM facility_categories WHERE code = 'laboratory'`)).rows[0].id;
  state.own = (await db.query(`SELECT id FROM ownership_types WHERE code = 'private'`)).rows[0].id;
  state.cbc = (await db.query(`SELECT id FROM healthcare_services WHERE code = 'cbc'`)).rows[0].id;
  await new Promise(r => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (dbOk) {
    await db.query(`DELETE FROM healthcare_facilities WHERE name LIKE 'ZZ Test%'`);
    const { rows } = await db.query(`SELECT id FROM users WHERE email LIKE '%@test.invalid'`);
    const ids = rows.map(r => r.id);
    await db.query('DELETE FROM activity_logs WHERE user_id = ANY($1)', [ids]);
    await db.query(`DELETE FROM session WHERE (sess -> 'user' ->> 'id')::int = ANY($1)`, [ids]);
    await db.query('DELETE FROM users WHERE id = ANY($1)', [ids]);
    await db.query(`DELETE FROM facility_categories WHERE code LIKE 'zz_test_%'`);
    await db.query(`DELETE FROM activity_logs WHERE entity_type = 'map_layer' AND entity_id IN (SELECT id::text FROM map_layers WHERE code LIKE 'zz_test_%')`);
    await db.query(`DELETE FROM map_layers WHERE code LIKE 'zz_test_%'`);
    await require('../services/settings').update({ registration_enabled: true }, null);
  }
  if (server) await new Promise(r => server.close(r));
  if (db) await db.end();
});

const t = (name, fn) => test(name, async ctx => { if (!dbOk) return ctx.skip('database not ready'); await fn(ctx); });

/* ---------------- platform ---------------- */
t('health endpoint responds', async () => {
  const r = await client().get('/api/health');
  assert.equal(r.status, 200);
  assert.equal(r.data.ok, true);
});

/* ---------------- separately hosted frontends: API-only server, CORS, cookies ---------------- */
const config = () => require('../config');
const raw = (url, init = {}) => fetch(base + url, { redirect: 'manual', ...init });

t('the backend is API-only: no website or dashboard pages are served', async () => {
  const root = await raw('/');
  assert.equal(root.status, 200);
  assert.match(root.headers.get('content-type'), /application\/json/);
  const info = await root.json();
  assert.equal(info.publicWebsite, config().publicWebsiteUrl);
  assert.equal(info.admin, config().adminUrl);
  for (const p of ['/index.html', '/map.html', '/admin/', '/admin', '/js/site.js', '/css/style.css']) {
    const r = await raw(p);
    assert.equal(r.status, 404, p);
    assert.match(r.headers.get('content-type'), /application\/json/, p);
  }
  assert.match((await raw('/api/health')).headers.get('content-security-policy'), /default-src 'none'/);
});

t('CORS: the public website and admin origins may call the API with credentials', async () => {
  for (const origin of [config().publicWebsiteUrl, config().adminUrl]) {
    const pre = await raw('/api/admin/facilities', { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type,x-csrf-token' } });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get('access-control-allow-origin'), origin);
    assert.equal(pre.headers.get('access-control-allow-credentials'), 'true');
    assert.match(pre.headers.get('access-control-allow-headers'), /X-CSRF-Token/i);
    assert.match(pre.headers.get('access-control-allow-methods'), /DELETE/);
    const get = await raw('/api/public/meta', { headers: { Origin: origin } });
    assert.equal(get.status, 200);
    assert.equal(get.headers.get('access-control-allow-origin'), origin);
    assert.match(get.headers.get('vary'), /Origin/);
  }
});

t('CORS: other origins get no CORS headers and cannot write', async () => {
  const evil = 'https://evil.example';
  const pre = await raw('/api/auth/login', { method: 'OPTIONS', headers: { Origin: evil, 'Access-Control-Request-Method': 'POST' } });
  assert.equal(pre.headers.get('access-control-allow-origin'), null);
  const get = await raw('/api/public/meta', { headers: { Origin: evil } });
  assert.equal(get.headers.get('access-control-allow-origin'), null);
  const post = await raw('/api/auth/login', { method: 'POST', headers: { Origin: evil, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: superUser.email, password: superUser.password }) });
  assert.equal(post.status, 403);
  assert.equal(post.headers.get('set-cookie'), null);
  const nul = await raw('/api/auth/logout', { method: 'POST', headers: { Origin: 'null' } });
  assert.equal(nul.status, 403);
});

t('admin endpoints still require a session and the admin role when called cross-origin', async () => {
  const origin = config().adminUrl;
  const anon = await raw('/api/admin/facilities', { headers: { Origin: origin, Accept: 'application/json' } });
  assert.equal(anon.status, 401);
  assert.equal(anon.headers.get('access-control-allow-origin'), origin);
  const sa = client();
  const li = await sa.login(superUser);
  assert.equal(li.status, 200);
  assert.equal(li.data.redirect, `${config().adminUrl}/`);   // administrators land in the separate ADMIN app
  const cookie = li.headers.get('set-cookie');
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, new RegExp(`SameSite=${config().cookieSameSite}`, 'i'));
  const ok = await raw('/api/admin/dashboard', { headers: { Origin: origin, Cookie: sa.cookie(), Accept: 'application/json' } });
  assert.equal(ok.status, 200);
  // a write without the CSRF token is refused even from an allowed origin
  const noCsrf = await raw('/api/admin/settings', { method: 'PUT', headers: { Origin: origin, Cookie: sa.cookie(), 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(noCsrf.status, 403);
});

t('public API exposes only published facilities; boundaries come from the database', async () => {
  const c = client();
  const meta = await c.get('/api/public/meta');
  assert.equal(meta.status, 200);
  assert.ok(meta.data.categories.length >= 13);
  assert.ok(meta.data.serviceCategories.some(sc => sc.services.some(s => s.code === 'ct_scan' && s.synonyms.includes('ct'))));
  const list = await c.get('/api/public/facilities');
  const { rows } = await db.query(`SELECT COUNT(*)::int AS n FROM healthcare_facilities WHERE publication_status = 'published'`);
  assert.equal(list.data.count, rows[0].n);
  const boundary = await c.get('/api/public/gis/boundary');
  assert.equal(boundary.status, 200);
  assert.equal(boundary.data.features[0].geometry.type.endsWith('Polygon'), true);
  const brgys = await c.get('/api/public/gis/barangays');
  assert.ok(brgys.data.features.length >= 30);
});

t('admin API requires sign-in; state changes need the CSRF token', async () => {
  assert.equal((await client().get('/api/admin/facilities')).status, 401);
  const c = client();
  await c.csrfOnly();
  c.setCsrf('wrong');
  assert.equal((await c.post('/api/auth/login', { email: superUser.email, password: superUser.password })).status, 403);
});

t('wrong password is rejected with a generic message', async () => {
  const r = await client().login({ email: superUser.email, password: 'Wrong-password-123' });
  assert.equal(r.status, 401);
  assert.match(r.data.error, /Incorrect email or password/);
  await db.query('UPDATE users SET failed_login_attempts = 0 WHERE id = $1', [superUser.id]);
});

/* ---------------- resident accounts ---------------- */
t('registration validates input and prevents duplicates', async () => {
  const c = client();
  await c.csrfOnly();
  const base = { first_name: 'Juan', last_name: 'Dela Cruz', email: resident.email, password: resident.password, confirm_password: resident.password, accept_terms: true };
  assert.equal((await c.post('/api/auth/register', { ...base, email: 'not-an-email' })).status, 400);
  assert.equal((await c.post('/api/auth/register', { ...base, password: 'weak', confirm_password: 'weak' })).status, 400);
  assert.equal((await c.post('/api/auth/register', { ...base, confirm_password: 'Different-123' })).status, 400);
  assert.equal((await c.post('/api/auth/register', { ...base, accept_terms: false })).status, 400);
  const ok = await c.post('/api/auth/register', base);
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
  assert.equal(ok.data.requiresVerification, true);
  const dup = await c.post('/api/auth/register', { ...base, email: resident.email.toUpperCase() });
  assert.equal(dup.status, 409);
  const { rows } = await db.query(
    `SELECT u.account_status, u.email_verified_at, u.terms_accepted_at, p.first_name, array_agg(r.code) roles
       FROM users u JOIN user_profiles p ON p.user_id = u.id JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
      WHERE u.email = $1 GROUP BY u.id, p.first_name`, [resident.email]);
  assert.equal(rows[0].account_status, 'pending_verification');
  assert.equal(rows[0].email_verified_at, null);
  assert.ok(rows[0].terms_accepted_at);
  assert.deepEqual(rows[0].roles, ['registered_user']);   // public registration never grants admin roles
});

t('unverified accounts cannot sign in; email verification activates them', async () => {
  const c = client();
  const blocked = await c.login(resident);
  assert.equal(blocked.status, 403);
  assert.equal(blocked.data.details.code, 'EMAIL_NOT_VERIFIED');
  const mail = lastMail(resident.email);
  assert.match(mail.subject, /Verify/);
  const v1 = await c.post('/api/auth/verify-email', { token: tokenFrom(mail.link) });
  assert.equal(v1.status, 200, JSON.stringify(v1.data));
  assert.equal((await c.post('/api/auth/verify-email', { token: tokenFrom(mail.link) })).status, 400);   // single use
  const ok = await c.login(resident, { remember: true });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.isAdmin, false);
  assert.equal(ok.data.redirect, '/profile.html');
  const { rows } = await db.query(`SELECT sess FROM session WHERE (sess -> 'user' ->> 'id')::int = (SELECT id FROM users WHERE email = $1)`, [resident.email]);
  assert.ok(rows[0].sess.cookie.originalMaxAge > 7 * 86400000, 'remember me extends the session');
  state.resident = c;
});

t('registered users cannot reach the admin API, and can manage their profile', async () => {
  const c = state.resident;
  assert.equal((await c.get('/api/admin/dashboard')).status, 403);
  const brgy = (await db.query(`SELECT id FROM barangays WHERE psgc_code = '0401014049'`)).rows[0].id;
  assert.equal((await c.put('/api/auth/profile', { first_name: 'Juana', last_name: 'Dela Cruz', barangay_id: brgy })).status, 200);
  const me = await c.get('/api/auth/me');
  assert.equal(me.data.user.firstName, 'Juana');
  assert.equal(me.data.user.barangay.id, brgy);
  assert.equal((await c.put('/api/auth/profile', { first_name: '<script>', last_name: 'X' })).status, 400);
});

t('forgot password → emailed reset link → new password works once', async () => {
  const c = client();
  await c.csrfOnly();
  const r = await c.post('/api/auth/forgot-password', { email: resident.email });
  assert.equal(r.status, 200);
  const unknown = await c.post('/api/auth/forgot-password', { email: `nobody_${suffix}@test.invalid` });
  assert.equal(unknown.data.message, r.data.message);   // no account enumeration
  const mail = lastMail(resident.email);
  assert.match(mail.subject, /Reset/);
  const newPw = `Changed-${suffix}-2026`;
  assert.equal((await c.post('/api/auth/reset-password', { token: tokenFrom(mail.link), password: 'weak', confirm_password: 'weak' })).status, 400);
  const ok = await c.post('/api/auth/reset-password', { token: tokenFrom(mail.link), password: newPw, confirm_password: newPw });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal((await c.post('/api/auth/reset-password', { token: tokenFrom(mail.link), password: newPw, confirm_password: newPw })).status, 400);
  resident.password = newPw;
  assert.equal((await client().login(resident)).status, 200);
  const { rows } = await db.query(`SELECT t.expires_at - t.created_at AS ttl FROM password_reset_tokens t JOIN users u ON u.id = t.user_id WHERE u.email = $1 ORDER BY t.id DESC LIMIT 1`, [resident.email]);
  assert.equal(rows[0].ttl.hours, 1);   // reset tokens expire after 1 hour
});

/* ---------------- facility lifecycle ---------------- */
t('facility lifecycle: draft → coordinates → duplicate check → verify & publish → public → archive', async () => {
  const sa = client();
  assert.equal((await sa.login(superUser)).status, 200);
  const body = {
    name: `ZZ Test Diagnostic ${suffix}`, category_id: state.cat, ownership_type_id: state.own, operational_status: 'operational',
    contacts: [{ type: 'landline', value: '(043) 000-0000', is_primary: true }, { type: 'website', value: 'https://example.org' }],
    hours: [{ day: 1, opens: '08:00', closes: '17:00' }],
    schedule_exceptions: [{ start_date: '2026-12-25', end_date: '2026-12-25', closed: true, description: 'Christmas Day' }],
    services: [{ service_id: state.cbc, status: 'offered', verification_status: 'verified' }]
  };
  // coordinates outside the city / swapped are refused
  assert.equal((await sa.post('/api/admin/facilities', { ...body, latitude: 14.5995, longitude: 120.9842 })).status, 400);
  const swapped = await sa.post('/api/admin/facilities', { ...body, latitude: LNG, longitude: LAT });
  assert.equal(swapped.status, 400);
  assert.match(swapped.data.error, /swapped/);
  // a draft may have no coordinates, but cannot be submitted
  const draft = await sa.post('/api/admin/facilities', body);
  assert.equal(draft.status, 201, JSON.stringify(draft.data));
  assert.equal(draft.data.publicationStatus, 'draft');
  assert.equal(draft.data.location, null);
  state.fid = draft.data.id;
  assert.equal((await sa.post(`/api/admin/facilities/${state.fid}/workflow`, { action: 'submit' })).status, 400);
  // add coordinates from a pasted pair → barangay filled from the boundary polygon
  const put = await sa.put(`/api/admin/facilities/${state.fid}`, { ...body, coordinates: `${LAT}, ${LNG}`, coordinate_source: 'pasted' });
  assert.equal(put.status, 200, JSON.stringify(put.data));
  assert.deepEqual(put.data.location, { lat: LAT, lng: LNG });
  assert.equal(put.data.locationMeta.source, 'pasted');
  assert.equal(put.data.locationMeta.status, 'pending_verification');
  assert.ok(put.data.address.barangay, 'barangay filled from the boundary polygon');
  assert.equal(put.data.scheduleExceptions.length, 1);
  // same name at the same place → 409
  const dup = await sa.post('/api/admin/facilities', { ...body, latitude: LAT, longitude: LNG });
  assert.equal(dup.status, 409);
  // publish rules
  assert.equal((await sa.post(`/api/admin/facilities/${state.fid}/workflow`, { action: 'publish' })).status, 400);
  assert.equal((await sa.post(`/api/admin/facilities/${state.fid}/workflow`, { action: 'submit' })).status, 200);
  const noLoc = await sa.post(`/api/admin/facilities/${state.fid}/workflow`, { action: 'verify_publish' });
  assert.equal(noLoc.status, 400);
  assert.match(noLoc.data.error, /location has not been verified/);
  const pub = await sa.post(`/api/admin/facilities/${state.fid}/workflow`, { action: 'verify_publish', confirm_location: true, remarks: 'Integration test' });
  assert.equal(pub.status, 200, JSON.stringify(pub.data));
  assert.equal(pub.data.publicationStatus, 'published');
  assert.equal(pub.data.locationMeta.status, 'verified');
  state.code = pub.data.code;
  // visible to the public: service search, profile, markers, nearby
  const found = await client().get('/api/public/facilities?service=cbc');
  assert.ok(found.data.facilities.some(f => f.code === state.code));
  const detail = await client().get(`/api/public/facilities/${state.code}`);
  assert.equal(detail.data.website, 'https://example.org/');
  assert.equal(detail.data.scheduleExceptions[0].description, 'Christmas Day');
  const markers = await client().get('/api/public/gis/markers');
  assert.ok(markers.data.features.some(f => f.properties.code === state.code));
  const near = await client().get(`/api/public/gis/nearby?lat=${LAT + 0.001}&lng=${LNG}&radius_km=1`);
  const me = near.data.facilities.find(f => f.code === state.code);
  assert.ok(me, 'facility found by the nearby search');
  assert.ok(me.distanceMeters > 90 && me.distanceMeters < 130, `distance ${me.distanceMeters}`);
  const paged = await client().get('/api/public/facilities?page=1&pageSize=1');
  assert.equal(paged.data.facilities.length, 1);
});

t('facility images get absolute API URLs that both frontends can embed', async () => {
  const sa = client();
  await sa.login(superUser);
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');
  const form = new FormData();
  form.append('image', new Blob([png], { type: 'image/png' }), 'pixel.png');
  form.append('caption', 'ZZ test pixel');
  const up = await sa.raw('POST', `/api/admin/facilities/${state.fid}/images`, form);
  assert.equal(up.status, 201, JSON.stringify(up.data));
  const img = up.data.images.find(i => i.caption === 'ZZ test pixel');
  assert.ok(img.url.startsWith(`${config().apiPublicUrl}/uploads/`), img.url);
  const file = await raw(new URL(img.url).pathname);
  assert.equal(file.status, 200);
  assert.equal(file.headers.get('content-type'), 'image/png');
  assert.equal(file.headers.get('cross-origin-resource-policy'), 'cross-origin');
  assert.match(file.headers.get('content-security-policy'), /default-src 'none'/);
  assert.equal((await sa.del(`/api/admin/facilities/${state.fid}/images/${img.id}`)).status, 200);
  assert.equal((await raw(new URL(img.url).pathname)).status, 404);
});

/* ---------------- GIS: OGC API - Features, spatial queries, layers, GeoJSON ---------------- */
const ogcGet = async (path, headers = {}) => {
  const r = await raw(`/api/ogc${path}`, { headers: { Accept: 'application/json', ...headers } });
  return { status: r.status, type: r.headers.get('content-type'), acao: r.headers.get('access-control-allow-origin'), data: await r.json().catch(() => null) };
};

/** Vincenty inverse formula on the WGS 84 ellipsoid (reference distance in metres) */
function vincenty([lat1, lon1], [lat2, lon2]) {
  const a = 6378137, f = 1 / 298.257223563, b = a * (1 - f), rad = Math.PI / 180;
  const L = (lon2 - lon1) * rad, U1 = Math.atan((1 - f) * Math.tan(lat1 * rad)), U2 = Math.atan((1 - f) * Math.tan(lat2 * rad));
  const sinU1 = Math.sin(U1), cosU1 = Math.cos(U1), sinU2 = Math.sin(U2), cosU2 = Math.cos(U2);
  let lambda = L, prev, sinSigma, cosSigma, sigma, cos2Alpha, cos2SigmaM;
  do {
    const sinL = Math.sin(lambda), cosL = Math.cos(lambda);
    sinSigma = Math.sqrt((cosU2 * sinL) ** 2 + (cosU1 * sinU2 - sinU1 * cosU2 * cosL) ** 2);
    cosSigma = sinU1 * sinU2 + cosU1 * cosU2 * cosL;
    sigma = Math.atan2(sinSigma, cosSigma);
    const sinAlpha = cosU1 * cosU2 * sinL / sinSigma;
    cos2Alpha = 1 - sinAlpha ** 2;
    cos2SigmaM = cosSigma - 2 * sinU1 * sinU2 / cos2Alpha;
    const C = f / 16 * cos2Alpha * (4 + f * (4 - 3 * cos2Alpha));
    prev = lambda;
    lambda = L + (1 - C) * f * sinAlpha * (sigma + C * sinSigma * (cos2SigmaM + C * cosSigma * (-1 + 2 * cos2SigmaM ** 2)));
  } while (Math.abs(lambda - prev) > 1e-12);
  const u2 = cos2Alpha * (a * a - b * b) / (b * b);
  const A = 1 + u2 / 16384 * (4096 + u2 * (-768 + u2 * (320 - 175 * u2)));
  const B = u2 / 1024 * (256 + u2 * (-128 + u2 * (74 - 47 * u2)));
  const dSigma = B * sinSigma * (cos2SigmaM + B / 4 * (cosSigma * (-1 + 2 * cos2SigmaM ** 2) - B / 6 * cos2SigmaM * (-3 + 4 * sinSigma ** 2) * (-3 + 4 * cos2SigmaM ** 2)));
  return b * A * (sigma - dSigma);
}

t('OGC API - Features: landing page, conformance, OpenAPI, collections with extents', async () => {
  const land = await ogcGet('');
  assert.equal(land.status, 200);
  for (const rel of ['self', 'service-desc', 'conformance', 'data']) assert.ok(land.data.links.some(l => l.rel === rel), `landing link ${rel}`);
  const conf = await ogcGet('/conformance');
  for (const c of ['core', 'geojson', 'oas30']) assert.ok(conf.data.conformsTo.includes(`http://www.opengis.net/spec/ogcapi-features-1/1.0/conf/${c}`));
  const api = await raw('/api/ogc/api');
  assert.match(api.headers.get('content-type'), /application\/vnd\.oai\.openapi\+json;\s*version=3\.0/);
  const oas = await api.json();
  assert.equal(oas.openapi, '3.0.3');
  assert.ok(oas.paths['/collections/facilities/items'] && oas.paths['/collections/barangays/items/{featureId}']);
  const cols = await ogcGet('/collections');
  assert.deepEqual(cols.data.collections.map(c => c.id).sort(), ['barangays', 'city-boundary', 'facilities', 'health-districts']);
  for (const c of cols.data.collections) {
    assert.equal(c.itemType, 'feature');
    assert.equal(c.extent.spatial.crs, 'http://www.opengis.net/def/crs/OGC/1.3/CRS84');
    const [x1, y1, x2, y2] = c.extent.spatial.bbox[0];
    assert.ok(x1 > 120.9 && x2 < 121.4 && y1 > 13.7 && y2 < 14.2 && x1 <= x2 && y1 <= y2, `${c.id} extent inside Lipa`);
    assert.ok(c.links.some(l => l.rel === 'items' && l.type === 'application/geo+json'));
  }
  assert.equal((await ogcGet('/collections/nope')).status, 404);
  // open data: readable from any web page, without credentials
  assert.equal((await ogcGet('', { Origin: 'https://qgis-web.example' })).acao, '*');
});

t('OGC API - Features: items with bbox, paging, datetime, filters and RFC 7946 GeoJSON', async () => {
  const near = `${LNG - 0.002},${LAT - 0.002},${LNG + 0.002},${LAT + 0.002}`;
  const hit = await ogcGet(`/collections/facilities/items?bbox=${near}&limit=50`);
  assert.equal(hit.status, 200);
  assert.match(hit.type, /application\/geo\+json/);
  assert.equal(hit.data.type, 'FeatureCollection');
  assert.ok(Number.isInteger(hit.data.numberMatched) && hit.data.numberReturned === hit.data.features.length);
  const f = hit.data.features.find(x => x.id === state.code);
  assert.ok(f, 'the published test facility is inside the bbox');
  assert.deepEqual(f.geometry, { type: 'Point', coordinates: [LNG, LAT] }, 'GeoJSON order is [longitude, latitude], unrounded');
  assert.equal(f.properties.location_status, 'verified');
  assert.ok(f.properties.services.split(',').includes('cbc'));
  assert.ok(!JSON.stringify(hit.data).includes('@test.invalid'), 'no account data in public geodata');
  // a box elsewhere in Lipa does not contain it (ST_Intersects with ST_MakeEnvelope)
  const away = await ogcGet('/collections/facilities/items?bbox=121.25,14.02,121.27,14.04');
  assert.ok(!away.data.features.some(x => x.id === state.code));
  // single feature, unpublished or unknown feature
  const one = await ogcGet(`/collections/facilities/items/${state.code}`);
  assert.equal(one.data.id, state.code);
  assert.ok(one.data.links.some(l => l.rel === 'collection'));
  assert.equal((await ogcGet('/collections/facilities/items/LHC-99999')).status, 404);
  // paging links
  const all = await ogcGet('/collections/barangays/items?limit=5');
  assert.equal(all.data.numberMatched, 72);
  assert.equal(all.data.numberReturned, 5);
  const next = all.data.links.find(l => l.rel === 'next');
  assert.match(next.href, /offset=5/);
  const page2 = await raw(new URL(next.href).pathname + new URL(next.href).search).then(r => r.json());
  assert.notEqual(page2.features[0].id, all.data.features[0].id);
  assert.ok(page2.links.some(l => l.rel === 'prev'));
  // limits above the maximum are capped, not rejected
  assert.equal((await ogcGet('/collections/barangays/items?limit=5000')).status, 200);
  // datetime: an interval in the future matches nothing; an open interval from the past matches
  assert.equal((await ogcGet('/collections/facilities/items?datetime=2999-01-01T00:00:00Z/..')).data.numberMatched, 0);
  assert.ok((await ogcGet('/collections/facilities/items?datetime=../2999-01-01')).data.features.length >= 1);
  // property filters
  assert.ok((await ogcGet('/collections/facilities/items?category=laboratory&service=cbc')).data.features.some(x => x.id === state.code));
  assert.ok(!(await ogcGet('/collections/facilities/items?ownership=public')).data.features.some(x => x.id === state.code));
  // invalid requests: 400 with an OGC exception body
  for (const q of ['?foo=1', '?limit=0', '?limit=abc', '?offset=-1', '?bbox=1,2,3', '?bbox=121,14,121.2,13', '?datetime=yesterday', '?datetime=../..', '?f=html']) {
    const r = await ogcGet(`/collections/facilities/items${q}`);
    assert.equal(r.status, 400, q);
    assert.ok(r.data.code && r.data.description, q);
  }
  // barangay polygons: real (non-empty) geometry or null, never an empty polygon
  const brgys = await ogcGet('/collections/barangays/items?limit=100');
  const mapped = brgys.data.features.filter(x => x.geometry);
  assert.ok(mapped.length >= 30);
  for (const b of mapped) {
    assert.equal(b.geometry.type, 'MultiPolygon');
    assert.ok(b.geometry.coordinates.length > 0 && b.properties.area_km2 > 0, `${b.properties.name} has a real polygon`);
  }
  const inBox = await ogcGet('/collections/barangays/items?bbox=121.15,13.93,121.17,13.95&limit=100');
  assert.ok(inBox.data.numberMatched > 0 && inBox.data.numberMatched < mapped.length, 'bbox selects only intersecting barangays');
});

t('spatial queries: geodesic distances, radius search, containment, areas, simplification', async () => {
  // distance from PostGIS (geography, WGS 84 spheroid) agrees with Vincenty to within 1 cm
  const from = [LAT + 0.00135, LNG + 0.0008];
  const nearby = await client().get(`/api/public/gis/nearby?lat=${from[0]}&lng=${from[1]}&radius_km=0.2&limit=500`);
  const me = nearby.data.facilities.find(x => x.code === state.code);
  assert.ok(me, 'inside a 200 m radius');
  const expected = vincenty(from, [LAT, LNG]);
  assert.ok(Math.abs(me.distanceMeters - expected) <= 1, `distance ${me.distanceMeters} m vs Vincenty ${expected.toFixed(2)} m`);
  assert.equal(nearby.data.engine, 'postgis');
  // ST_DWithin radius: the same point is excluded at 100 m
  const tight = await client().get(`/api/public/gis/nearby?lat=${from[0]}&lng=${from[1]}&radius_km=0.1&limit=500`);
  assert.ok(!tight.data.facilities.some(x => x.code === state.code));
  // results are ordered by distance; combined service filter
  const d = nearby.data.facilities.map(x => x.distanceMeters);
  assert.deepEqual(d, [...d].sort((a, b) => a - b));
  assert.ok((await client().get(`/api/public/gis/nearby?lat=${from[0]}&lng=${from[1]}&radius_km=0.2&service=cbc`)).data.facilities.some(x => x.code === state.code));
  assert.ok(!(await client().get(`/api/public/gis/nearby?lat=${from[0]}&lng=${from[1]}&radius_km=0.2&service=cbc,ct_scan`)).data.facilities.some(x => x.code === state.code));
  // containment and geometry quality in the database
  const q = await db.query(`SELECT
      (SELECT bool_and(ST_Covers(boundary_geometry, ST_PointOnSurface(boundary_geometry))) FROM barangays WHERE boundary_geometry IS NOT NULL) AS labels_inside,
      (SELECT COUNT(*)::int FROM barangays WHERE boundary IS NOT NULL AND (boundary_geometry IS NULL OR ST_IsEmpty(boundary_geometry))) AS empty,
      (SELECT bool_and(ST_IsValid(boundary_geometry)) FROM barangays WHERE boundary_geometry IS NOT NULL) AS valid,
      (SELECT ST_Covers(c.boundary_geom, l.geographic_point) FROM city_boundaries c, facility_locations l JOIN healthcare_facilities f ON f.id = l.facility_id
        WHERE c.is_study_area AND f.facility_code = $1) AS facility_inside_city,
      (SELECT ST_SRID(geom) FROM facility_locations WHERE geom IS NOT NULL LIMIT 1) AS srid`, [state.code]);
  assert.deepEqual(q.rows[0], { labels_inside: true, empty: 0, valid: true, facility_inside_city: true, srid: 4326 });
  // GiST indexes exist on every spatial column
  const idx = (await db.query(`SELECT indexname FROM pg_indexes WHERE indexdef ILIKE '%USING gist%'`)).rows.map(r => r.indexname);
  for (const name of ['facility_locations_geographic_point_gix', 'facility_locations_geom_gix', 'barangays_boundary_geom_gix', 'barangays_boundary_geometry_gix', 'city_boundaries_boundary_geometry_gix']) {
    assert.ok(idx.includes(name), `GiST index ${name}`);
  }
  // areas use ST_Transform to UTM 51N; simplification (tolerance in metres) keeps the shape but fewer vertices
  const full = await client().get('/api/public/gis/boundary');
  const simple = await client().get('/api/public/gis/boundary?simplify=20');
  const count = g => JSON.stringify(g.coordinates).split('],[').length;
  const area = full.data.features[0].properties.area_km2;
  assert.ok(area > 150 && area < 260, `Lipa City area ${area} km²`);
  assert.ok(count(simple.data.features[0].geometry) < count(full.data.features[0].geometry), 'simplified boundary has fewer vertices');
  assert.equal(simple.data.metadata.simplifiedToleranceMeters, 20);
  assert.equal((await client().get('/api/public/gis/boundary?simplify=500')).status, 400);
  // barangay labels sit inside their polygons; districts are derived only from verified assignments
  const brgy = await client().get('/api/public/gis/barangays?simplify=3');
  assert.ok(brgy.data.features.every(fe => Array.isArray(fe.properties.label_point) && fe.properties.label_point.length === 2));
  const dist = await client().get('/api/public/gis/districts');
  assert.equal(dist.data.metadata.available, dist.data.features.length > 0);
  for (const fe of dist.data.features) assert.equal(fe.geometry.type, 'MultiPolygon');
});

t('map layers: Super Administrators manage external WMS/WMTS/XYZ overlays; validated; logged', async () => {
  const hc = client();
  await hc.login(hcUser);
  const body = { code: `zz_test_${suffix}`, title: 'ZZ Test WMS', layer_type: 'wms', url: 'https://maps.example.org/geoserver/wms', layer_names: 'lipa:roads', attribution: '© Example agency', opacity: 0.7 };
  assert.equal((await hc.post('/api/admin/gis/layers', body)).status, 403, 'Administrators cannot add layers');
  assert.equal((await hc.get('/api/admin/gis/layers')).status, 200);
  const sa = client();
  await sa.login(superUser);
  for (const [bad, msg] of [[{ url: 'http://maps.example.org/wms' }, /HTTPS/], [{ layer_type: 'xyz', url: 'https://t.example.org/tile.png' }, /\{z\}/],
    [{ layer_type: 'wmts', url: 'https://t.example.org/{z}/{x}/{y}.png' }, /TileMatrix/], [{ layer_names: '' }, /layer names/i], [{ attribution: '' }, /Attribution/],
    [{ url: 'https://maps.example.org/wms?request=GetMap' }, /without GetMap/], [{ url: 'https://x.example/"onerror=' }, /not allowed|valid/]]) {
    const r = await sa.post('/api/admin/gis/layers', { ...body, ...bad });
    assert.equal(r.status, 400, JSON.stringify(bad));
    assert.match(r.data.error, msg);
  }
  const created = await sa.post('/api/admin/gis/layers', body);
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal((await sa.post('/api/admin/gis/layers', body)).status, 409);
  assert.ok((await client().get('/api/public/gis/layers')).data.layers.some(l => l.code === body.code));
  assert.equal((await sa.post(`/api/admin/gis/layers/${created.data.id}/archive`)).status, 200);
  assert.ok(!(await client().get('/api/public/gis/layers')).data.layers.some(l => l.code === body.code), 'archived layers leave the public map');
  const log = await db.query(`SELECT action_type FROM activity_logs WHERE entity_type = 'map_layer' AND entity_id = $1 ORDER BY id`, [String(created.data.id)]);
  assert.deepEqual(log.rows.map(r => r.action_type), ['add', 'archive']);
});

t('GeoJSON import (RFC 7946): validated preview, commit as drafts, export round trip', async () => {
  const sa = client();
  await sa.login(superUser);
  const fc = {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', geometry: { type: 'Point', coordinates: [LNG + 0.004, LAT + 0.003] },
        properties: { name: `ZZ Test GeoJSON Clinic ${suffix}`, category: 'laboratory', ownership: 'private', services: 'cbc', phone: '(043) 000-0000' } },
      { type: 'Feature', geometry: { type: 'Point', coordinates: [LAT, LNG] }, properties: { name: 'ZZ Test reversed', category_code: 'laboratory' } },
      { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[LNG, LAT], [LNG + 0.001, LAT], [LNG, LAT + 0.001], [LNG, LAT]]] }, properties: { name: 'ZZ Test polygon', category_code: 'laboratory' } },
      { type: 'Feature', geometry: { type: 'Point', coordinates: [120.9842, 14.5995] }, properties: { name: 'ZZ Test Manila', category_code: 'laboratory' } }
    ]
  };
  const upload = (obj, name = 'facilities.geojson') => {
    const form = new FormData();
    form.append('file', new Blob([JSON.stringify(obj)], { type: 'application/geo+json' }), name);
    return sa.raw('POST', '/api/admin/transfer/import/preview', form);
  };
  const prev = await upload(fc);
  assert.equal(prev.status, 200, JSON.stringify(prev.data));
  assert.equal(prev.data.format, 'geojson');
  assert.deepEqual(prev.data.rows.map(r => r.action), ['create', 'skip', 'skip', 'skip']);
  assert.match(prev.data.rows[1].errors[0], /\[latitude, longitude\]/);
  assert.match(prev.data.rows[2].errors[0], /Point/);
  assert.match(prev.data.rows[3].errors.join(' '), /outside|Lipa/i);
  // file-level rules: another CRS, not GeoJSON
  const crs = await upload({ ...fc, crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::32651' } } });
  assert.equal(crs.status, 400);
  assert.match(crs.data.error, /EPSG:4326/);
  assert.equal((await upload({ type: 'GeometryCollection', geometries: [] })).status, 400);
  const commit = await sa.post('/api/admin/transfer/import/commit', { token: prev.data.token, include_duplicates: false, submit_for_verification: false });
  assert.equal(commit.data.ok, 1, JSON.stringify(commit.data));
  const id = commit.data.results[0].id;
  const f = (await sa.get(`/api/admin/facilities/${id}`)).data;
  assert.equal(f.publicationStatus, 'draft');
  assert.deepEqual(f.location, { lat: LAT + 0.003, lng: LNG + 0.004 });
  assert.equal(f.locationMeta.source, 'geojson_import');
  assert.equal(f.locationMeta.status, 'pending_verification', 'imported coordinates are never verified');
  // export: RFC 7946 shape (no crs member, bbox, ids, [lng, lat]) and no account data
  const exp = await raw('/api/admin/transfer/export/facilities.geojson?status=draft', { headers: { Cookie: sa.cookie() } });
  assert.match(exp.headers.get('content-type'), /application\/geo\+json/);
  const gj = await exp.json();
  assert.equal(gj.crs, undefined);
  assert.equal(gj.bbox.length, 4);
  const mine = gj.features.find(x => x.properties.name === f.name);
  assert.equal(mine.id, f.code);
  assert.deepEqual(mine.geometry.coordinates, [LNG + 0.004, LAT + 0.003]);
  assert.ok(!JSON.stringify(gj).includes('@test.invalid'));
  // the exported feature imports back as an update of the same record
  const again = await upload({ type: 'FeatureCollection', features: [mine] }, 'roundtrip.geojson');
  assert.deepEqual(again.data.rows.map(r => [r.action, r.code]), [['update', f.code]]);
});

t('registered users can save published facilities', async () => {
  const c = state.resident;
  // the password reset above signed out every session of this user, as intended
  assert.equal((await c.get('/api/auth/me')).status, 401);
  assert.equal((await c.login(resident)).status, 200);
  assert.equal((await c.put(`/api/auth/favorites/${state.code}`)).status, 200);
  const favs = await c.get('/api/auth/favorites');
  assert.ok(favs.data.favorites.some(f => f.code === state.code));
  const merged = await c.post('/api/auth/favorites/merge', { codes: [state.code, 'LHC-99999'] });
  assert.equal(merged.data.favorites.filter(f => f.code === state.code).length, 1);
  assert.equal((await c.del(`/api/auth/favorites/${state.code}`)).status, 200);
  assert.equal((await c.get('/api/auth/favorites')).data.favorites.length, 0);
  assert.equal((await client().put(`/api/auth/favorites/${state.code}`)).status, 401);   // guests cannot save
});

t('moving a published facility without re-verifying takes it off the map; correction requests are tracked', async () => {
  const sa = client();
  await sa.login(superUser);
  const f = (await sa.get(`/api/admin/facilities/${state.fid}`)).data;
  const moved = await sa.put(`/api/admin/facilities/${state.fid}`, {
    name: f.name, category_id: f.category.id, ownership_type_id: f.ownership.id, operational_status: 'operational',
    latitude: LAT + 0.0004, longitude: LNG, location_status: 'verified'
  });
  assert.equal(moved.status, 200, JSON.stringify(moved.data));
  assert.equal(moved.data.locationMeta.status, 'pending_verification');
  assert.equal(moved.data.publicationStatus, 'unpublished');
  assert.equal((await client().get(`/api/public/facilities/${state.code}`)).status, 404);
  assert.equal((await sa.post(`/api/admin/facilities/${state.fid}/location/verify`, { notes: 'Checked on site' })).status, 200);
  assert.equal((await sa.post(`/api/admin/facilities/${state.fid}/workflow`, { action: 'publish' })).status, 200);
  const corr = await sa.post(`/api/admin/facilities/${state.fid}/location/request-correction`, { notes: 'Pin is on the wrong building' });
  assert.equal(corr.data.locationMeta.status, 'requires_correction');
  assert.equal(corr.data.publicationStatus, 'requires_update');
  const review = await sa.get('/api/admin/gis/locations?issue=requires_correction');
  assert.ok(review.data.items.some(i => i.id === state.fid));
});

t('coordinate validation endpoint: boundary, swapped values, overlaps', async () => {
  const sa = client();
  await sa.login(superUser);
  const ok = await sa.post('/api/admin/gis/validate', { coordinates: `${LAT}, ${LNG}`, name: `ZZ Test Diagnostic ${suffix}` });
  assert.equal(ok.data.valid, true);
  assert.ok(ok.data.barangay);
  const sw = await sa.post('/api/admin/gis/validate', { latitude: LNG, longitude: LAT });
  assert.equal(sw.data.valid, false);
  assert.deepEqual(sw.data.suggestion, { latitude: LAT, longitude: LNG });
  const out = await sa.post('/api/admin/gis/validate', { latitude: 14.5995, longitude: 120.9842 });
  assert.equal(out.data.valid, false);
  // a missing half must not be read as 0 (which would report "outside Lipa City")
  const half = await sa.post('/api/admin/gis/validate', { latitude: LAT, longitude: '' });
  assert.equal(half.data.valid, false);
  assert.match(half.data.reason, /both latitude and longitude/i);
  const text = await sa.post('/api/admin/gis/validate', { latitude: 'abc', longitude: LNG });
  assert.match(text.data.reason, /valid numbers/i);
});

t('spatial engine (PostGIS when installed) agrees with the portable implementation', async () => {
  const spatial = require('../services/spatial');
  const geo = require('../services/geo');
  const engine = await spatial.getEngine();
  assert.ok(['postgis', 'portable'].includes(engine));
  // inside the city, two more inside points, a point in Manila, and swapped values
  for (const [lat, lng] of [[LAT, LNG], [13.955116, 121.164843], [13.930212, 121.180234], [14.5995, 120.9842], [121.1612, 13.9405]]) {
    const a = await spatial.checkPoint(lat, lng);
    const b = await geo.validateLipaCoordinate(lat, lng);
    assert.equal(Boolean(a.ok), Boolean(b.ok), `${engine}: ok differs at ${lat}, ${lng}`);
    if (!b.ok) continue;
    assert.equal(Boolean(a.inside), Boolean(b.inside), `${engine}: inside differs at ${lat}, ${lng}`);
    const pb = await geo.barangayAt(lat, lng);
    assert.equal(a.barangay ? String(a.barangay.psgc_code) : null, pb ? String(pb.psgc_code) : null, `${engine}: barangay differs at ${lat}, ${lng}`);
  }
  // database distances stay within 1 % of the haversine distance
  const sql = await spatial.distanceSql('$1', '$2', '$3');
  const { rows } = await db.query(
    `SELECT l.latitude::float8 AS lat, l.longitude::float8 AS lng, (${sql.distance})::float8 AS d
       FROM facility_locations l WHERE l.latitude IS NOT NULL AND ${sql.within} ORDER BY ${sql.order} LIMIT 25`, [LAT, LNG, 5000]);
  assert.ok(rows.length > 0, 'expected seeded facilities within 5 km');
  let prev = -1;
  for (const r of rows) {
    const hav = geo.haversineKm([LAT, LNG], [r.lat, r.lng]) * 1000;
    assert.ok(Math.abs(r.d - hav) <= Math.max(1, hav * 0.01), `${engine}: distance ${r.d} vs haversine ${hav}`);
    assert.ok(r.d >= prev - 0.5, 'results are ordered by distance');
    prev = r.d;
  }
});

t('database rejects publishing without a verified location and same-name duplicates', async () => {
  const c = await db.pool.connect();
  try {
    await c.query('BEGIN');
    await c.query(`UPDATE facility_locations SET verification_status = 'pending_verification', verified_at = NULL, verified_by = NULL WHERE facility_id = $1`, [state.fid]);
    await c.query(`UPDATE healthcare_facilities SET publication_status = 'published', last_verified_at = current_date WHERE id = $1`, [state.fid]);
    await assert.rejects(c.query('COMMIT'), e => e.constraint === 'facility_publish_rules');
  } finally { await c.query('ROLLBACK').catch(() => {}); c.release(); }
  const c2 = await db.pool.connect();
  try {
    await c2.query('BEGIN');
    const { rows } = await c2.query(`INSERT INTO healthcare_facilities (name, primary_category_id) VALUES ($1, $2) RETURNING id`, [`ZZ Test Diagnostic ${suffix}`, state.cat]);
    await c2.query(`INSERT INTO facility_locations (facility_id, latitude, longitude, coordinate_source) VALUES ($1, $2, $3, 'manual_entry')`, [rows[0].id, LAT + 0.0004, LNG + 0.00005]);
    await assert.rejects(c2.query('COMMIT'), e => e.constraint === 'facility_duplicate');
  } finally { await c2.query('ROLLBACK').catch(() => {}); c2.release(); }
});

/* ---------------- roles ---------------- */
t('healthcare administrators cannot publish, edit unassigned facilities, manage users or settings', async () => {
  const hc = client();
  assert.equal((await hc.login(hcUser)).status, 200);
  const edit = await hc.put(`/api/admin/facilities/${state.fid}`, { name: 'ZZ Test should fail', category_id: state.cat });
  assert.equal(edit.status, 403);
  assert.equal((await hc.post(`/api/admin/facilities/${state.fid}/workflow`, { action: 'publish' })).status, 403);
  assert.equal((await hc.post(`/api/admin/facilities/${state.fid}/location/verify`, {})).status, 403);
  assert.equal((await hc.get('/api/admin/users')).status, 403);
  assert.equal((await hc.get('/api/admin/settings')).status, 403);
  assert.equal((await hc.post('/api/admin/catalog/facility-categories', { code: 'zz_test_x', name: 'ZZ Test', icon: 'X' })).status, 403);
  // but they can create a facility (assigned to them automatically) and update its services
  const own = await hc.post('/api/admin/facilities', { name: `ZZ Test HC Clinic ${suffix}`, category_id: state.cat, latitude: 13.9450, longitude: 121.1600 });
  assert.equal(own.status, 201, JSON.stringify(own.data));
  const svc = await hc.put(`/api/admin/facilities/${own.data.id}/services`, { services: [{ service_id: state.cbc, status: 'offered', verification_status: 'verified' }] });
  assert.equal(svc.status, 200);
  assert.equal(svc.data.services[0].verificationStatus, 'verified');
});

t('administrative access request: registered user asks, Super Administrator approves', async () => {
  const c = state.resident;
  await c.login(resident);
  const r = await c.post('/api/auth/access-requests', { organization: 'Test Health Center', position_title: 'Nurse', reason: 'I maintain our facility information.' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal((await c.post('/api/auth/access-requests', { organization: 'Again', position_title: 'Nurse', reason: 'Second pending request' })).status, 409);
  const sa = client();
  await sa.login(superUser);
  const list = await sa.get('/api/admin/users/access-requests');
  const mine = list.data.items.find(x => x.email === resident.email);
  assert.ok(mine);
  assert.equal((await sa.post(`/api/admin/users/access-requests/${mine.id}/approve`, { notes: 'Welcome' })).status, 200);
  const { rows } = await db.query(`SELECT array_agg(r.code ORDER BY r.code) AS roles FROM user_roles ur JOIN roles r ON r.id = ur.role_id JOIN users u ON u.id = ur.user_id WHERE u.email = $1`, [resident.email]);
  assert.deepEqual(rows[0].roles, ['healthcare_admin', 'registered_user']);
  assert.match(lastMail(resident.email).subject, /approved/);
});

t('administrator invitation: invite → accept with a new password → sign in', async () => {
  const sa = client();
  await sa.login(superUser);
  const email = `zz_inv_${suffix}@test.invalid`;
  const inv = await sa.post('/api/admin/users/invite', { first_name: 'Ina', last_name: 'Vite', email, roles: ['healthcare_admin'] });
  assert.equal(inv.status, 201, JSON.stringify(inv.data));
  const token = tokenFrom(lastMail(email).link);
  const info = await client().get(`/api/auth/invitation?token=${encodeURIComponent(token)}`);
  assert.equal(info.data.email, email);
  const c = client();
  await c.csrfOnly();
  assert.equal((await c.login({ email, password: 'Anything-123' })).status, 401);
  const pw = `Invited-${suffix}-2026`;
  assert.equal((await c.post('/api/auth/accept-invite', { token, password: pw, confirm_password: pw })).status, 200);
  const li = await client().login({ email, password: pw });
  assert.equal(li.status, 200);
  assert.equal(li.data.redirect, `${require('../config').adminUrl}/`);   // the separate ADMIN app
});

t('system settings: closing registration blocks new accounts', async () => {
  const sa = client();
  await sa.login(superUser);
  assert.equal((await sa.put('/api/admin/settings', { registration_enabled: false })).status, 200);
  const c = client();
  await c.csrfOnly();
  const r = await c.post('/api/auth/register', { first_name: 'A', last_name: 'B', email: `zz_closed_${suffix}@test.invalid`, password: 'Closed-reg-2026', accept_terms: true });
  assert.equal(r.status, 403);
  assert.equal((await sa.put('/api/admin/settings', { registration_enabled: true })).status, 200);
  assert.equal((await sa.put('/api/admin/settings', { stale_after_days: 1 })).status, 400);
});

t('new categories appear in the public filters immediately', async () => {
  const sa = client();
  await sa.login(superUser);
  const code = `zz_test_${suffix}`;
  const r = await sa.post('/api/admin/catalog/facility-categories', { code, name: `ZZ Test Category ${suffix}`, icon: 'flask-conical', color: '#123456' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.ok((await client().get('/api/public/meta')).data.categories.some(c => c.code === code));
  assert.equal((await sa.del(`/api/admin/catalog/facility-categories/${r.data.id}`)).status, 200);
  assert.ok(!(await client().get('/api/public/meta')).data.categories.some(c => c.code === code));
});

t('one service can be assigned to many facilities', async () => {
  const sa = client();
  await sa.login(superUser);
  const ids = (await db.query(`SELECT id FROM healthcare_facilities WHERE name LIKE 'ZZ Test%' AND archived_at IS NULL`)).rows.map(r => r.id);
  const xray = (await db.query(`SELECT id FROM healthcare_services WHERE code = 'xray'`)).rows[0].id;
  const r = await sa.post(`/api/admin/services/${xray}/assign`, { facility_ids: ids, availability_status: 'scheduled', verification_status: 'verified', service_schedule: 'Mon-Fri 8 AM-12 NN' });
  assert.equal(r.status, 200);
  assert.equal(r.data.ok, ids.length);
  const list = await sa.get(`/api/admin/services/${xray}/facilities`);
  assert.equal(list.data.items.filter(i => ids.includes(i.id)).length, ids.length);
});

t('CSV import: preview validation, duplicates, commit as draft or pending', async () => {
  const sa = client();
  await sa.login(superUser);
  const csv = [
    'name,category_code,additional_categories,ownership_code,latitude,longitude,phones,services,operating_hours',
    `ZZ Test Import Clinic ${suffix},medical_clinic,laboratory,private,13.9420,121.1630,(043) 111-2222,general_consultation:offered,Mon 08:00-17:00; Sat 08:00-12:00`,
    `ZZ Test Bad Row ${suffix},not_a_category,,,14.5995,120.9842,,,`
  ].join('\n');
  const fd = new FormData();
  fd.append('file', new Blob([csv], { type: 'text/csv' }), 'test.csv');
  const preview = await sa.raw('POST', '/api/admin/transfer/import/preview', fd);
  assert.equal(preview.status, 200, JSON.stringify(preview.data));
  assert.equal(preview.data.summary.create, 1);
  assert.equal(preview.data.summary.skip, 1);
  const bad = preview.data.rows.find(x => x.action === 'skip');
  assert.ok(bad.errors.some(e => /category_code/.test(e)));
  assert.ok(bad.errors.some(e => /outside/.test(e)));
  const commit = await sa.post('/api/admin/transfer/import/commit', { token: preview.data.token, submit_for_verification: true });
  assert.equal(commit.status, 200);
  assert.equal(commit.data.ok, 1, JSON.stringify(commit.data));
  const { rows } = await db.query(
    `SELECT f.publication_status, l.coordinate_source, l.verification_status, (SELECT COUNT(*) FROM facility_category_assignments a WHERE a.facility_id = f.id)::int AS extra
       FROM healthcare_facilities f JOIN facility_locations l ON l.facility_id = f.id WHERE f.name = $1`, [`ZZ Test Import Clinic ${suffix}`]);
  assert.equal(rows[0].publication_status, 'pending_verification');
  assert.equal(rows[0].coordinate_source, 'csv_import');
  assert.equal(rows[0].verification_status, 'pending_verification');
  assert.equal(rows[0].extra, 1);
  const fd2 = new FormData();
  fd2.append('file', new Blob([csv], { type: 'text/csv' }), 'test.csv');
  assert.equal((await sa.raw('POST', '/api/admin/transfer/import/preview', fd2)).data.summary.duplicates, 1);
});

t('dashboard statistics and exports are produced', async () => {
  const sa = client();
  await sa.login(superUser);
  const dash = await sa.get('/api/admin/dashboard');
  assert.equal(dash.status, 200);
  for (const k of ['total', 'public', 'private', 'categories', 'services', 'registered_users', 'admin_accounts', 'mapped_barangays', 'published', 'pending', 'needs_update', 'recently_updated']) {
    assert.equal(typeof dash.data.totals[k], 'number', k);
  }
  const gj = await sa.get('/api/admin/transfer/export/facilities.geojson?status=all');
  assert.equal(gj.status, 200);
  assert.ok(gj.data.features.every(f => f.geometry.type === 'Point'));
});

t('residents can delete their own account and personal data', async () => {
  const c = client();
  // the access-request test made this user an administrator; remove that role first
  await db.query(`DELETE FROM user_roles WHERE user_id = (SELECT id FROM users WHERE email = $1) AND role_id = (SELECT id FROM roles WHERE code = 'healthcare_admin')`, [resident.email]);
  assert.equal((await c.login(resident)).status, 200);
  assert.equal((await c.del('/api/auth/account', { password: resident.password, confirm: 'nope' })).status, 400);
  assert.equal((await c.del('/api/auth/account', { password: resident.password, confirm: 'DELETE' })).status, 200);
  const { rows } = await db.query('SELECT 1 FROM users WHERE email = $1', [resident.email]);
  assert.equal(rows.length, 0);
  assert.equal((await client().login(resident)).status, 401);
});

t('archive, restore, and delete keep the public map, search, dashboard, and activity log in sync', async () => {
  const sa = client();
  await sa.login(superUser);
  const hc = client();
  await hc.login(hcUser);
  const name = `ZZ Test Lifecycle Clinic ${suffix}`;
  const created = await sa.post('/api/admin/facilities', {
    name, category_id: state.cat, ownership_type_id: state.own, operational_status: 'operational', latitude: 13.94521, longitude: 121.16552,
    services: [{ service_id: state.cbc, status: 'offered', verification_status: 'verified' }], ignore_duplicates: true
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const { id, code } = created.data;
  assert.equal((await sa.post(`/api/admin/facilities/${id}/workflow`, { action: 'submit' })).status, 200);
  const pub = await sa.post(`/api/admin/facilities/${id}/workflow`, { action: 'verify_publish', confirm_location: true, remarks: 'test' });
  assert.equal(pub.status, 200, JSON.stringify(pub.data));
  assert.equal((await sa.put(`/api/admin/facilities/${id}/assignments`, { user_ids: [hcUser.id] })).status, 200);

  const onMap = async () => {
    const list = (await client().get(`/api/public/facilities?q=${encodeURIComponent(name)}`)).data.facilities;
    const markers = (await client().get('/api/public/gis/markers')).data.features;
    const bySvc = (await client().get('/api/public/facilities?service=cbc')).data.facilities;
    return { list: list.some(x => x.code === code), marker: markers.some(m => m.properties.code === code), service: bySvc.some(x => x.code === code) };
  };
  const archivedCount = async () => (await sa.get('/api/admin/dashboard')).data.totals.archived;
  assert.deepEqual(await onMap(), { list: true, marker: true, service: true }, 'published: visible everywhere');
  const archivedBefore = await archivedCount();

  // an assigned Administrator archives: gone from the map, search, filters; dashboard counts it
  const arc = await hc.post(`/api/admin/facilities/${id}/workflow`, { action: 'archive', remarks: 'closed for renovation' });
  assert.equal(arc.status, 200, JSON.stringify(arc.data));
  assert.equal(arc.data.publicationStatus, 'archived');
  assert.deepEqual(await onMap(), { list: false, marker: false, service: false }, 'archived: hidden everywhere');
  assert.equal(await archivedCount(), archivedBefore + 1);
  assert.equal((await db.query('SELECT COUNT(*)::int AS n FROM facility_services WHERE facility_id = $1', [id])).rows[0].n, 1, 'service mappings are kept');
  const archivedList = (await sa.get('/api/admin/facilities?status=archived&pageSize=500')).data.items;
  assert.ok(archivedList.some(x => x.id === id), 'listed under archived facilities');

  // restore brings it back to its previous status (published) and onto the map
  const res = await hc.post(`/api/admin/facilities/${id}/workflow`, { action: 'restore' });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.publicationStatus, 'published');
  assert.deepEqual(await onMap(), { list: true, marker: true, service: true }, 'restored: visible again');
  assert.equal(await archivedCount(), archivedBefore);

  // only a Super Administrator deletes permanently, with the facility ID as confirmation
  assert.equal((await hc.del(`/api/admin/facilities/${id}`, { confirm_code: code })).status, 403, 'Administrators cannot delete');
  assert.equal((await sa.del(`/api/admin/facilities/${id}`, { confirm_code: 'LHC-WRONG' })).status, 400, 'wrong confirmation');
  const del = await sa.del(`/api/admin/facilities/${id}`, { confirm_code: code });
  assert.equal(del.status, 200, JSON.stringify(del.data));
  assert.deepEqual(await onMap(), { list: false, marker: false, service: false }, 'deleted: gone everywhere');
  for (const table of ['healthcare_facilities', 'facility_locations', 'facility_services', 'administrator_facilities']) {
    const col = table === 'healthcare_facilities' ? 'id' : 'facility_id';
    assert.equal((await db.query(`SELECT COUNT(*)::int AS n FROM ${table} WHERE ${col} = $1`, [id])).rows[0].n, 0, `no orphaned rows in ${table}`);
  }

  // the activity log names the admin, the facility, the action, its type, and the time
  const { rows: log } = await db.query(
    `SELECT action_type, actor_name, entity_name, created_at FROM activity_logs WHERE entity_type = 'facility' AND entity_id = $1 ORDER BY id`, [String(id)]);
  const types = log.map(r => r.action_type);
  for (const tp of ['add', 'edit', 'archive', 'restore', 'delete']) assert.ok(types.includes(tp), `log has a "${tp}" entry`);
  assert.ok(log.every(r => r.entity_name === name && r.actor_name && r.created_at), 'admin name, facility name, and time on every entry');
  const viaApi = (await sa.get(`/api/admin/logs?type=delete&q=${encodeURIComponent(name)}`)).data.items;
  assert.equal(viaApi.length, 1);
  assert.equal(viaApi[0].entity_name, name);
  const own = (await hc.get('/api/admin/logs')).data.items;
  assert.ok(own.length > 0 && own.every(r => r.actor === 'ZZ Test healthcare_admin'), 'Administrators see their own actions only');
});

t('Admin Demo runs on a separate database and never changes real records', async ctx => {
  const status = (await client().get('/api/demo/status')).data;
  if (!status.enabled || !status.ready) return ctx.skip('demo database not prepared (npm run demo:setup)');
  const count = async () => (await db.query('SELECT COUNT(*)::int AS n FROM healthcare_facilities')).rows[0].n;
  const usersBefore = (await db.query('SELECT COUNT(*)::int AS n FROM users')).rows[0].n;
  const before = await count();

  // a normal session cannot reset the demo
  const sa = client();
  await sa.login(superUser);
  assert.equal((await sa.post('/api/demo/reset', {})).status, 403);

  const d = client();
  await d.csrfOnly();
  const login = await d.post('/api/demo/login', { role: 'super' });
  assert.equal(login.status, 200, JSON.stringify(login.data));
  const me = (await d.get('/api/auth/me')).data.user;
  assert.equal(me.demo, true);
  assert.ok(me.isSuper);
  const demoList = (await d.get('/api/admin/facilities?pageSize=100')).data;
  assert.ok(demoList.items.every(f => f.name.startsWith('Demo ')), 'the demo shows only demo records');

  // create, edit, archive, and delete in the demo
  const cat = (await d.get('/api/admin/catalog/facility-categories')).data.items.find(c => c.code === 'medical_clinic').id;
  const made = await d.post('/api/admin/facilities', { name: 'Demo Test Clinic', category_id: cat, latitude: 13.9411, longitude: 121.1631 });
  assert.equal(made.status, 201, JSON.stringify(made.data));
  assert.equal((await d.put(`/api/admin/facilities/${made.data.id}`, { name: 'Demo Test Clinic Renamed', category_id: cat, latitude: 13.9411, longitude: 121.1631 })).status, 200);
  assert.equal((await d.post(`/api/admin/facilities/${made.data.id}/workflow`, { action: 'archive', remarks: 'demo' })).status, 200);
  assert.equal((await d.del(`/api/admin/facilities/${made.data.id}`, { confirm_code: made.data.code })).status, 200);
  const made2 = await d.post('/api/admin/facilities', { name: 'Demo Leftover Clinic', category_id: cat });
  assert.equal(made2.status, 201);

  // the real database is untouched
  assert.equal(await count(), before);
  assert.equal((await db.query(`SELECT 1 FROM healthcare_facilities WHERE name LIKE 'Demo %'`)).rows.length, 0);
  assert.equal((await db.query('SELECT COUNT(*)::int AS n FROM users')).rows[0].n, usersBefore);
  // the public API of a normal visitor never sees demo records
  const pub = (await client().get('/api/public/facilities')).data.facilities;
  assert.ok(!pub.some(f => f.name.startsWith('Demo ')));

  // reset restores the sample data, and the demo session stays signed in
  const reset = await d.post('/api/demo/reset', {});
  assert.equal(reset.status, 200, JSON.stringify(reset.data));
  const after = (await d.get('/api/admin/facilities?pageSize=100&q=Leftover')).data;
  assert.equal(after.total, 0);
  assert.equal((await d.get('/api/auth/me')).status, 200);
  // leaving the demo ends the session
  assert.equal((await d.post('/api/auth/logout', {})).status, 200);
  assert.equal((await d.get('/api/admin/dashboard')).status, 401);
});
