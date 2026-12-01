/* ============================================================
   ADMIN tests (no server, no database needed)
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
const sourceFiles = ['pages', 'public', 'src', 'components', 'services']
  .flatMap(d => tools.walk(path.join(APP, d))).filter(f => /\.(js|html|css)$/.test(f));

/* ---------- build and deployment ---------- */
test('build produces a self-contained dashboard with working references', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'lhc-admin-'));
  const envFile = path.join(out, 'test.env');
  fs.writeFileSync(envFile, 'API_URL=https://api.healthconnect.example.com\nPUBLIC_WEBSITE_URL=https://healthconnect.example.com\n');
  try {
    const dist = build({ outDir: path.join(out, 'dist'), envFile }).out;
    const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
    for (const s of ['/src/core.js', '/src/views.js', '/src/people.js', '/src/geo-views.js', '/src/editor.js', '/components/ui.js', '/services/config.js', '/env.js']) {
      assert.ok(html.includes(`src="${s}"`), `index.html loads ${s}`);
    }
    const ctx = { window: {} };
    vm.runInNewContext(fs.readFileSync(path.join(dist, 'env.js'), 'utf8'), ctx);
    assert.deepEqual(Object.keys(ctx.window.__APP_ENV__).sort(), ['API_URL', 'MAP_TILE_ORIGINS', 'PUBLIC_WEBSITE_URL']);
    // links to account pages go to the public website
    assert.ok(html.includes('href="https://healthconnect.example.com/forgot-password.html"'));
    assert.ok(html.includes('href="https://healthconnect.example.com/profile.html#access"'));
    assert.match(html, /connect-src 'self' https:\/\/api\.healthconnect\.example\.com/);
    const headers = fs.readFileSync(path.join(dist, '_headers'), 'utf8');
    assert.match(headers, /X-Robots-Tag: noindex, nofollow/);
    assert.match(headers, /frame-ancestors 'none'/);
    // only the dashboard page is published: no public website pages
    assert.deepEqual(fs.readdirSync(dist).filter(f => f.endsWith('.html')), ['index.html']);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test('the dashboard keeps every admin module', () => {
  const html = read('pages/index.html');
  assert.ok(!/demo/i.test(html), 'no demo sign-in, banner, or reset controls');
  const routes = ['dashboard', 'facilities', 'archived', 'coordinates', 'verification', 'catalog', 'users', 'administrators', 'access-requests', 'logs', 'settings', 'transfer', 'account'];
  for (const r of routes) assert.ok(html.includes(`href="#/${r}`), `navigation link #/${r} present`);
  for (const id of ['loginView', 'adminNav', 'changePwView', 'noAccessView']) assert.ok(html.includes(`id="${id}"`), `#${id} present`);
});

test('the admin app calls the API through the configured address with credentials', () => {
  for (const f of sourceFiles.filter(x => x.endsWith('.js'))) {
    const text = fs.readFileSync(f, 'utf8');
    assert.ok(!/fetch\(\s*['"`]\/api/.test(text), `${path.relative(APP, f)} fetches a relative /api URL`);
    assert.ok(!text.includes("credentials: 'same-origin'"), `${path.relative(APP, f)} uses same-origin credentials`);
    assert.ok(!/href="\/(map|facility|login|profile|forgot-password)\.html/.test(text), `${path.relative(APP, f)} links to a public page on this origin`);
  }
  const ctx = { window: { __APP_ENV__: { API_URL: 'https://api.example.test', PUBLIC_WEBSITE_URL: 'https://example.test' } } };
  const CONFIG = vm.runInNewContext(`${read('services/config.js')}\n;CONFIG`, ctx);
  const Admin = vm.runInNewContext(`${read('src/core.js')}\n;Admin`, { CONFIG, Utils: {}, window: ctx.window, document: { addEventListener() {} } });
  assert.equal(Admin.apiUrl('/facilities'), 'https://api.example.test/api/admin/facilities');
  assert.equal(Admin.apiUrl('/auth/me'), 'https://api.example.test/api/auth/me');
  assert.equal(Admin.apiUrl('/demo/login'), 'https://api.example.test/api/admin/demo/login', 'no special demo routing');
  assert.equal(Admin.publicHref('/map.html'), 'https://example.test/map.html');
});

test('no secrets or database settings in the admin source', () => {
  for (const f of sourceFiles) {
    const text = fs.readFileSync(f, 'utf8');
    for (const re of tools.SECRET_PATTERNS) assert.ok(!re.test(text), `${path.relative(APP, f)} matches ${re}`);
  }
});

/* ---------- interface ---------- */
test('the dashboard uses Lucide icons, not emoji', () => {
  const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;
  const offenders = sourceFiles.flatMap(f => fs.readFileSync(f, 'utf8').split('\n')
    .map((l, i) => (EMOJI.test(l) ? `${path.relative(APP, f)}:${i + 1}` : null)).filter(Boolean));
  assert.deepEqual(offenders, []);
});

test('the dashboard uses Nunito as its only web font', () => {
  const html = read('pages/index.html');
  assert.ok(html.includes('family=Nunito:wght@400;500;600;700;800'));
  assert.ok(!/family=(?!Nunito)/.test(html));
  for (const css of ['public/css/style.css', 'public/css/admin.css']) {
    const families = [...read(css).matchAll(/font-family:\s*([^;]+);/g)].map(m => m[1].trim());
    // a system monospace stack is allowed for codes (facility IDs, log actions); no other web font
    assert.ok(families.every(v => v === 'var(--font)' || v === 'inherit' || /^ui-monospace\b/.test(v)), `${css}: ${families.join(' | ')}`);
  }
});
