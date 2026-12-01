/* ============================================================
   PUBLIC_WEBSITE tests (no server, no database needed)
   Run: npm test
   ============================================================ */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const tools = require('../scripts/app-tools');
const { build } = require('../scripts/build');

const APP = tools.APP_DIR;
const read = rel => fs.readFileSync(path.join(APP, rel), 'utf8');
const pages = fs.readdirSync(path.join(APP, 'pages')).filter(f => f.endsWith('.html'));
const sourceFiles = ['pages', 'public', 'src', 'components', 'services']
  .flatMap(d => tools.walk(path.join(APP, d))).filter(f => /\.(js|html|css)$/.test(f));

/* ---------- build and deployment ---------- */
test('build produces a self-contained static site with working references', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'lhc-public-'));
  const envFile = path.join(out, 'test.env');
  fs.writeFileSync(envFile, 'API_URL=https://api.healthconnect.example.com\nADMIN_URL=https://admin.healthconnect.example.com\n');
  try {
    const r = build({ outDir: path.join(out, 'dist'), envFile });
    const dist = r.out;
    for (const p of pages) assert.ok(fs.existsSync(path.join(dist, p)), `${p} built`);
    // runtime settings: only the allowed addresses, never secrets
    const envJs = fs.readFileSync(path.join(dist, 'env.js'), 'utf8');
    const ctx = { window: {} };
    vm.runInNewContext(envJs, ctx);
    assert.deepEqual(Object.keys(ctx.window.__APP_ENV__).sort(), ['ADMIN_URL', 'API_URL', 'MAP_TILE_ORIGINS']);
    assert.equal(ctx.window.__APP_ENV__.API_URL, 'https://api.healthconnect.example.com');
    // the CSP allows exactly the configured API origin
    const index = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
    assert.match(index, /<meta http-equiv="Content-Security-Policy" content="[^"]*connect-src 'self' https:\/\/api\.healthconnect\.example\.com/);
    assert.match(fs.readFileSync(path.join(dist, '_headers'), 'utf8'), /frame-ancestors 'none'/);
    // admin links point at the separately hosted ADMIN app
    assert.ok(fs.readFileSync(path.join(dist, 'map.html'), 'utf8').includes('href="https://admin.healthconnect.example.com/"'));
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test('invalid or unsafe addresses are rejected', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'lhc-public-'));
  const envFile = path.join(out, 'bad.env');
  fs.writeFileSync(envFile, 'API_URL=javascript:alert(1)\n');
  try {
    assert.throws(() => build({ outDir: path.join(out, 'dist'), envFile }), /not a valid http\(s\) address/);
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
});

test('every page loads the runtime settings before the API client', () => {
  for (const p of pages) {
    const html = read(`pages/${p}`);
    if (!html.includes('/services/config.js')) continue;
    assert.ok(html.indexOf('/env.js') > -1 && html.indexOf('/env.js') < html.indexOf('/services/config.js'), `${p}: env.js before config.js`);
  }
});

/* ---------- separation from the admin dashboard ---------- */
test('the public website contains no admin dashboard code', () => {
  for (const name of ['core.js', 'views.js', 'people.js', 'geo-views.js', 'editor.js', 'admin.css']) {
    assert.ok(!sourceFiles.some(f => path.basename(f) === name), `${name} belongs to the ADMIN app`);
  }
  for (const f of sourceFiles) {
    const text = fs.readFileSync(f, 'utf8');
    assert.ok(!/["'`]\/admin\//.test(text), `${path.relative(APP, f)} links to /admin/ on this site (use ADMIN_URL)`);
    assert.ok(!/\/api\/admin\//.test(text), `${path.relative(APP, f)} calls an admin API endpoint`);
  }
});

test('all API calls go through the configurable API address with credentials', () => {
  for (const f of sourceFiles.filter(x => x.endsWith('.js'))) {
    const text = fs.readFileSync(f, 'utf8');
    assert.ok(!/fetch\(\s*['"`]\/api/.test(text), `${path.relative(APP, f)} fetches a relative /api URL`);
    assert.ok(!text.includes("credentials: 'same-origin'"), `${path.relative(APP, f)} uses same-origin credentials`);
  }
  assert.match(read('components/site.js'), /fetch\(CONFIG\.apiUrl\(url\), opts\)/);
  assert.match(read('services/config.js'), /window\.__APP_ENV__/);
});

/* ---------- GIS map components ---------- */
test('the map page has the standard GIS map components and an accessible list alternative', () => {
  const html = read('pages/map.html');
  const map = read('src/map.js');
  const ids = ['map', 'mapTitle', 'btnLocate', 'btnHome', 'btnFullscreen', 'btnLayers', 'btnLegend', 'layersPanel', 'legendPanel', 'basemapOptions',
    'layerBoundary', 'layerBarangays', 'layerLabels', 'layerDistricts', 'layerRoads', 'layerUser', 'layerRadius', 'layerRoute', 'layerCluster',
    'radiusSelect', 'btnRadiusLocate', 'btnRadiusPick', 'extentToggle', 'barangayFilter', 'districtFilter', 'resultsList', 'detailPanel', 'locationModal', 'searchInput'];
  for (const id of ids) assert.ok(html.includes(`id="${id}"`), `#${id}`);
  assert.match(html, /<h1>[^<]*Lipa City/, 'map title is the page heading');
  assert.match(html, /href="#resultsList"/, 'skip link to the facility list');
  for (const ctl of ['L.control.zoom', 'L.control.scale', '_addNorthArrow', '_addCoordinateDisplay', 'L.tileLayer.wms', 'markerClusterGroup', 'L.CRS.EPSG3857']) assert.ok(map.includes(ctl), ctl);
  // radius presets requested: 500 m, 1, 3, 5, 10 km and custom
  for (const v of ['0.5', '1', '3', '5', '10', 'custom']) assert.ok(html.includes(`<option value="${v}"`), `radius ${v}`);
  // every basemap has an attribution; the CSP allows each tile host
  const ctx = { window: { __APP_ENV__: { API_URL: 'https://api.example.test' } } };
  const CONFIG = vm.runInNewContext(`${read('services/config.js')}\n;CONFIG`, ctx);
  assert.deepEqual(Object.keys(CONFIG.tiles), ['standard', 'light', 'satellite', 'terrain']);
  const csp = tools.cspDirectives({ API_URL: 'https://api.example.test', MAP_TILE_ORIGINS: 'https://maps.example.org' });
  for (const t of Object.values(CONFIG.tiles)) {
    assert.ok(t.attr && t.attr.length > 10, `${t.name} attribution`);
    const host = new URL(t.url.replace('{s}', 'a')).host;
    assert.ok(csp.includes(host) || csp.includes(`*.${host.split('.').slice(1).join('.')}`), `CSP allows ${host}`);
  }
  assert.match(csp, /img-src[^;]*https:\/\/maps\.example\.org/, 'MAP_TILE_ORIGINS reach img-src');
});

/* ---------- interface ---------- */
test('the interface uses Lucide icons, not emoji', () => {
  const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;
  const offenders = sourceFiles.flatMap(f => fs.readFileSync(f, 'utf8').split('\n')
    .map((l, i) => (EMOJI.test(l) ? `${path.relative(APP, f)}:${i + 1}` : null)).filter(Boolean));
  assert.deepEqual(offenders, []);
});

test('every page uses Nunito as its only web font', () => {
  for (const p of pages) {
    const html = read(`pages/${p}`);
    assert.ok(html.includes('family=Nunito:wght@400;500;600;700;800'), `${p} loads Nunito`);
    assert.ok(!/family=(?!Nunito)/.test(html), `${p} loads no other Google font`);
  }
  for (const css of ['public/css/style.css', 'public/css/site.css']) {
    const text = read(css);
    const families = [...text.matchAll(/font-family:\s*([^;]+);/g)].map(m => m[1].trim());
    assert.ok(families.every(v => v === 'var(--font)' || v === 'inherit'), `${css}: all text uses the font variable (found: ${families.join(' | ')})`);
  }
  assert.match(read('public/css/style.css'), /--font:\s*"Nunito"/);
});

/* ---------- browser helpers (src/utils.js, loaded in an isolated context) ---------- */
const Utils = vm.runInNewContext(`${read('src/utils.js')}\n;Utils`, { CONFIG: { timeZone: 'Asia/Manila' }, URL });

test('open/closed status honours holiday closures and special schedules for today', () => {
  const today = Utils.todayInZone();
  const allDay = [0, 1, 2, 3, 4, 5, 6].map(day => ({ day, opens: '00:00', closes: '23:59', closed: false }));
  const base = { operationalStatus: 'operational', is24Hours: false, hours: allDay };
  assert.equal(Utils.status(base).state, 'open');
  const closed = { ...base, scheduleExceptions: [{ startDate: today, endDate: today, closed: true, description: 'Holiday' }] };
  assert.equal(Utils.status(closed).state, 'closed');
  assert.match(Utils.status(closed).label, /Holiday/);
  assert.equal(Utils.status({ ...closed, is24Hours: true, hours: [] }).state, 'closed');
  const other = { ...base, scheduleExceptions: [{ startDate: '2000-01-01', endDate: '2000-01-02', closed: true, description: 'Old' }] };
  assert.equal(Utils.status(other).state, 'open');
  const special = { ...base, hours: [], scheduleExceptions: [{ startDate: today, endDate: today, closed: false, opens: '00:00', closes: '23:59', description: 'Extended' }] };
  assert.equal(Utils.status(special).state, 'open');
  assert.equal(Utils.isOpenNow(closed), false);
});

test('runtime config builds absolute API URLs from env.js', () => {
  const ctx = { window: { __APP_ENV__: { API_URL: 'https://api.example.test/', ADMIN_URL: 'https://admin.example.test' } } };
  const CONFIG = vm.runInNewContext(`${read('services/config.js')}\n;CONFIG`, ctx);
  assert.equal(CONFIG.apiUrl('/api/auth/session'), 'https://api.example.test/api/auth/session');
  assert.equal(CONFIG.api.meta, 'https://api.example.test/api/public/meta');
  assert.equal(CONFIG.geo.boundary, 'https://api.example.test/api/public/gis/boundary?simplify=3');
  assert.equal(CONFIG.geo.ogc, 'https://api.example.test/api/ogc');
  assert.equal(CONFIG.adminUrl, 'https://admin.example.test');
  assert.equal(CONFIG.publicUrl, '');   // this app's own pages stay relative
});

test('there is no demo sign-in on the public website', () => {
  for (const p of ['pages/login.html', 'src/pages/auth.js', 'components/site.js', 'src/app.js']) {
    assert.ok(!/demo/i.test(fs.readFileSync(path.join(APP, p), 'utf8')), p + ' mentions a demo');
  }
});
