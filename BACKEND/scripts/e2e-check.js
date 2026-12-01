#!/usr/bin/env node
/* ============================================================
   e2e-check.js — end-to-end check of the running system, through
   the same HTTP API the two websites use (no direct database
   writes for the workflow itself).

   Usage (from BACKEND, with the API running):
     npm run e2e -- --admin <username or email>
   It asks for that administrator's password on the terminal (not
   echoed, never stored). Set E2E_API (default http://localhost:3000).

   Steps (the manual testing checklist, automated):
     1-4  register a resident account, confirm it is in the database,
          activate it as the administrator (no SMTP needed), sign in
     5    search facilities and services
     6-11 administrator signs in, adds a facility with exact
          coordinates and services, verifies and publishes it
     12-13 the facility appears in the public list, map markers,
          service search and nearby search
     14-15 update name, services and coordinates; the public data follows
     16-17 archive it; it disappears from every public endpoint
   Everything it creates is named "ZZ E2E …" and is deleted at the end
   (pass --keep to leave it for manual inspection).
   ============================================================ */
const readline = require('readline');
const db = require('../models/db');

const API = (process.env.E2E_API || 'http://localhost:3000').replace(/\/$/, '');
const args = process.argv.slice(2);
const arg = k => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : undefined; };
const keep = args.includes('--keep');
const suffix = Date.now().toString(36);

function client() {
  let cookie = '', csrf = '';
  const call = async (method, url, body) => {
    const headers = { Accept: 'application/json' };
    if (cookie) headers.Cookie = cookie;
    if (method !== 'GET') headers['X-CSRF-Token'] = csrf;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(API + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const data = await res.json().catch(() => ({}));
    if (data.csrfToken) csrf = data.csrfToken;
    return { status: res.status, data };
  };
  return {
    get: u => call('GET', u), post: (u, b) => call('POST', u, b ?? {}), put: (u, b) => call('PUT', u, b ?? {}), del: (u, b) => call('DELETE', u, b ?? {}),
    async login(id, password) { await call('GET', '/api/auth/csrf'); return call('POST', '/api/auth/login', { email: id, password }); }
  };
}

function askHidden(question) {
  if (process.env.E2E_ADMIN_PASSWORD) return Promise.resolve(process.env.E2E_ADMIN_PASSWORD);
  return new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = s => { if (s.includes(question)) process.stdout.write(s); };
    rl.question(question, a => { rl.close(); process.stdout.write('\n'); resolve(a); });
  });
}

let failures = 0;
function step(n, label, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${String(n).padStart(2)}. ${label}${detail ? ` (${detail})` : ''}`);
  if (!ok) failures++;
  return ok;
}

(async () => {
  const adminId = arg('admin');
  if (!adminId) throw new Error('Usage: npm run e2e -- --admin <username or email>');
  const health = await fetch(`${API}/api/health`).then(r => r.json()).catch(() => null);
  if (!health || !health.ok) throw new Error(`The API at ${API} is not answering. Start it with "npm start" in BACKEND.`);
  const adminPw = await askHidden(`Password for ${adminId}: `);

  const ids = async (sql, p) => (await db.query(sql, p)).rows;
  const [cat] = await ids(`SELECT id, code FROM facility_categories WHERE code = 'medical_clinic'`);
  const [own] = await ids(`SELECT id FROM ownership_types WHERE code = 'private'`);
  const svc = await ids(`SELECT id, code, name FROM healthcare_services WHERE code IN ('cbc', 'urinalysis', 'ecg') AND archived_at IS NULL ORDER BY code`);
  if (!cat || !own || svc.length < 3) throw new Error('Reference data missing (category medical_clinic, ownership private, services cbc/urinalysis/ecg).');

  // 1-4 resident account
  const email = `zz_e2e_user_${suffix}@lipeno-healthconnect.local`;
  const userPw = `E2e-${suffix}-Pass9`;
  const resident = client();
  await resident.get('/api/auth/csrf');
  const reg = await resident.post('/api/auth/register', { first_name: 'Zz', last_name: 'Tester', email, password: userPw, confirm_password: userPw, accept_terms: true });
  step(2, 'register a new resident account', reg.status === 201, `${reg.status} ${reg.data.message || reg.data.error || ''}`);
  const [u] = await ids(`SELECT u.id, u.account_status, r.code AS role FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id WHERE lower(u.email) = $1`, [email]);
  step(3, 'the account is saved in the database with the Regular User role', !!u && u.role === 'registered_user', u ? `id ${u.id}, ${u.account_status}` : 'not found');

  const admin = client();
  const al = await admin.login(adminId, adminPw);
  step(7, 'administrator signs in', al.status === 200 && al.data.isAdmin === true, `${al.status} ${al.data.error || (al.data.roles || []).join(',')}`);
  if (al.status !== 200) throw new Error('Cannot continue without an administrator session.');
  if (u && u.account_status === 'pending_verification') {
    const list = await admin.get(`/api/admin/users?q=${encodeURIComponent(email)}`);
    const row = list.data.items && list.data.items[0];
    const act = row ? await admin.put(`/api/admin/users/${row.id}`, { first_name: row.first_name, last_name: row.last_name, email: row.email, roles: row.roles, account_status: 'active' }) : { status: 0 };
    step('3b', 'administrator activates the unverified account (Users > Activate)', act.status === 200, `${act.status}`);
  }
  const rl = await resident.login(email, userPw);
  step(4, 'resident signs in with the new account', rl.status === 200, `${rl.status} ${rl.data.error || ''}`);
  const me = await resident.get('/api/auth/me');
  step('4b', 'session returns the resident profile', me.status === 200 && me.data.user && me.data.user.email === email && !me.data.user.isAdmin);

  // 5 search
  const fsearch = await client().get('/api/public/facilities?q=clinic');
  const meta = await client().get('/api/public/meta');
  step(5, 'facility search and service list respond', fsearch.status === 200 && Array.isArray(fsearch.data.facilities) && meta.status === 200 && meta.data.serviceCategories.length > 0,
    `${fsearch.data.facilities ? fsearch.data.facilities.length : '?'} published match(es), ${meta.data.serviceCategories ? meta.data.serviceCategories.reduce((n, c) => n + c.services.length, 0) : '?'} services`);

  // 8-11 add, coordinates, services, publish
  const name = `ZZ E2E Clinic ${suffix}`;
  const LAT = 13.941123, LNG = 121.163145;
  const body = {
    name, category_id: cat.id, ownership_type_id: own.id, operational_status: 'operational',
    latitude: LAT, longitude: LNG, coordinate_source: 'manual_entry',
    contacts: [{ type: 'landline', value: '(043) 000-0001', is_primary: true }],
    hours: [{ day: 1, opens: '08:00', closes: '17:00' }],
    services: svc.slice(0, 2).map(s => ({ service_id: s.id, status: 'offered', verification_status: 'verified' }))
  };
  const made = await admin.post('/api/admin/facilities', body);
  step(8, 'administrator adds a facility', made.status === 201, `${made.status} ${made.data.error || made.data.code || ''}`);
  if (made.status !== 201) throw new Error('Facility was not created.');
  const fid = made.data.id, code = made.data.code;
  step(9, 'exact latitude and longitude are stored', made.data.location && made.data.location.lat === LAT && made.data.location.lng === LNG, JSON.stringify(made.data.location));
  const [loc] = await ids('SELECT latitude, longitude, ST_Y(geom) AS y, ST_X(geom) AS x FROM facility_locations WHERE facility_id = $1', [fid]);
  step('9b', 'database row and PostGIS point match the entered coordinates', loc && loc.latitude === LAT && loc.longitude === LNG && Math.abs(loc.y - LAT) < 1e-9 && Math.abs(loc.x - LNG) < 1e-9);
  step(10, 'services and facility information are saved', (made.data.services || []).length === 2 && !!made.data.address && !!made.data.address.barangay, `barangay ${made.data.address && made.data.address.barangay && (made.data.address.barangay.name || made.data.address.barangay)}`);
  const sub = await admin.post(`/api/admin/facilities/${fid}/workflow`, { action: 'submit' });
  const pub = await admin.post(`/api/admin/facilities/${fid}/workflow`, { action: 'verify_publish', confirm_location: true, remarks: 'E2E check' });
  step(11, 'facility is verified and published', sub.status === 200 && pub.status === 200 && pub.data.publicationStatus === 'published', `${sub.status}/${pub.status} ${pub.data.error || pub.data.publicationStatus}`);

  // 12-13 public
  const pubList = (await client().get('/api/public/facilities')).data.facilities || [];
  const markers = (await client().get('/api/public/gis/markers')).data.features || [];
  const bySvc = (await client().get(`/api/public/facilities?service=${svc[0].code}`)).data.facilities || [];
  const near = (await client().get(`/api/public/gis/nearby?lat=${LAT + 0.001}&lng=${LNG}&radius_km=1`)).data.facilities || [];
  const mk = markers.find(f => f.properties.code === code);
  step(12, 'facility is in the public list and service search', pubList.some(f => f.code === code) && bySvc.some(f => f.code === code));
  step(13, 'facility has a marker at the entered coordinates and is found by nearby search',
    !!mk && mk.geometry.coordinates[0] === LNG && mk.geometry.coordinates[1] === LAT && near.some(f => f.code === code), mk ? `marker ${mk.geometry.coordinates.join(', ')}` : 'no marker');

  // 14-15 update
  const LAT2 = 13.942010, LNG2 = 121.164020;
  const newName = `${name} Renamed`;
  const upd = await admin.put(`/api/admin/facilities/${fid}`, { ...body, name: newName, latitude: LAT2, longitude: LNG2,
    services: svc.map(s => ({ service_id: s.id, status: 'offered', verification_status: 'verified' })) });
  step(14, 'administrator updates name, services and coordinates', upd.status === 200, `${upd.status} ${upd.data.error || upd.data.publicationStatus}`);
  // moving a published facility needs the new location verified again before it returns to the map
  if (upd.data.publicationStatus !== 'published') {
    const lv = await admin.post(`/api/admin/facilities/${fid}/location/verify`, { notes: 'E2E: new position checked' });
    const rp = await admin.post(`/api/admin/facilities/${fid}/workflow`, { action: 'publish' });
    step('14b', 'moved facility taken off the map, then location re-verified and published again', upd.data.publicationStatus === 'unpublished' && lv.status === 200 && rp.status === 200, `${lv.status}/${rp.status} ${rp.data.error || rp.data.publicationStatus}`);
  }
  const detail = await client().get(`/api/public/facilities/${code}`);
  const mk2 = ((await client().get('/api/public/gis/markers')).data.features || []).find(f => f.properties.code === code);
  const bySvc3 = (await client().get(`/api/public/facilities?service=${svc[2].code}`)).data.facilities || [];
  step(15, 'public data shows the new name, the added service and the moved marker',
    detail.status === 200 && detail.data.name === newName && bySvc3.some(f => f.code === code) && !!mk2 && mk2.geometry.coordinates[1] === LAT2 && mk2.geometry.coordinates[0] === LNG2,
    mk2 ? `marker ${mk2.geometry.coordinates.join(', ')}` : 'no marker');

  // 16-17 archive
  const arch = await admin.post(`/api/admin/facilities/${fid}/workflow`, { action: 'archive', remarks: 'E2E check' });
  step(16, 'administrator archives the facility', arch.status === 200, `${arch.status} ${arch.data.error || ''}`);
  const gone = [
    !((await client().get('/api/public/facilities')).data.facilities || []).some(f => f.code === code),
    !((await client().get('/api/public/gis/markers')).data.features || []).some(f => f.properties.code === code),
    (await client().get(`/api/public/facilities/${code}`)).status === 404,
    !((await client().get(`/api/public/facilities?service=${svc[0].code}`)).data.facilities || []).some(f => f.code === code)
  ];
  step(17, 'archived facility is gone from the list, markers, profile and service search', gone.every(Boolean), gone.map(g => (g ? 'ok' : 'still visible')).join(', '));

  // dashboard numbers come from the database
  const dash = await admin.get('/api/admin/dashboard');
  const [cnt] = await ids(`SELECT COUNT(*)::int AS n FROM healthcare_facilities WHERE archived_at IS NULL`);
  step('D', 'dashboard facility count equals the database count', dash.status === 200 && JSON.stringify(dash.data).includes(`${cnt.n}`), `database ${cnt.n}`);

  await resident.post('/api/auth/logout');
  await admin.post('/api/auth/logout');

  if (!keep) {
    const del = await admin.login(adminId, adminPw).then(() => admin.del(`/api/admin/facilities/${fid}`, { confirm_code: code }));
    const [row] = await ids('SELECT id FROM users WHERE lower(email) = $1', [email]);
    const du = row ? await admin.del(`/api/admin/users/${row.id}`) : { status: 200 };
    await admin.post('/api/auth/logout');
    console.log(`cleanup: test facility ${del.status === 200 ? 'deleted' : `not deleted (${del.status})`}, test account ${du.status === 200 ? 'deleted' : `not deleted (${du.status})`}`);
  } else console.log(`kept: facility ${code} (archived), account ${email}`);
  console.log(failures ? `${failures} step(s) failed` : 'all steps passed');
  await db.end();
  process.exit(failures ? 1 : 0);
})().catch(async e => {
  console.error(`E2E error: ${e.message}`);
  await db.end().catch(() => {});
  process.exit(1);
});
