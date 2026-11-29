/* ============================================================
   app-tools.js — the app's own build tooling (no dependencies).
   Shared by scripts/dev-server.js, scripts/build.js and the tests.

   Source layout → served/built URL:
     pages/*.html     →  /*.html          (HTML pages)
     public/**        →  /**              (static assets: css, images)
     src/**           →  /src/**          (page scripts, app logic)
     components/**    →  /components/**   (reusable UI)
     services/**      →  /services/**     (API client, runtime config)
     (generated)      →  /env.js          (addresses from .env, never secrets)

   Settings come from .env in the app folder (or --env-file), and
   environment variables override them. Only the keys listed in
   scripts/app.config.js are ever written to the browser.
   ============================================================ */
const fs = require('fs');
const path = require('path');
const appConfig = require('./app.config');

const APP_DIR = path.join(__dirname, '..');
const LAYOUT = [
  { prefix: '/src/', dir: 'src' },
  { prefix: '/components/', dir: 'components' },
  { prefix: '/services/', dir: 'services' },
  { prefix: '/', dir: 'public' },
  { prefix: '/', dir: 'pages' }
];
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2'
};
// anything that looks like a server secret must never reach the browser bundle
const SECRET_PATTERNS = [/postgres(ql)?:\/\/[^\s'"]+:[^\s'"]+@/i, /\bSESSION_SECRET\b/, /\bDATABASE_URL\b/, /\bSMTP_PASS\b/,
  /\bDEV_PG_SUPERUSER_PASSWORD\b/, /\bADMIN_INITIAL_PASSWORD\b/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/];

/* ---------- environment ---------- */
function parseEnvFile(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

function argValue(name) {
  const i = process.argv.indexOf(name);
  return i > -1 ? process.argv[i + 1] : undefined;
}

/** Reads .env (or --env-file) plus environment variables; returns the validated public settings */
function loadEnv({ envFile = argValue('--env-file') } = {}) {
  const file = envFile ? path.resolve(envFile) : path.join(APP_DIR, '.env');
  const fromFile = parseEnvFile(file);
  const pick = k => (process.env[k] !== undefined && process.env[k] !== '' ? process.env[k] : fromFile[k]);
  const env = {};
  for (const [key, fallback] of Object.entries(appConfig.publicEnv)) {
    if (key.endsWith('_ORIGINS')) {
      // comma-separated HTTPS origins (optionally *.domain) of external map services allowed in img-src
      const list = String(pick(key) ?? fallback ?? '').split(',').map(s => s.trim().replace(/\/+$/, '')).filter(Boolean);
      for (const o of list) {
        if (!/^https:\/\/(\*\.)?[A-Za-z0-9.\-]+(:\d+)?$/.test(o)) throw new Error(`${key} entry "${o}" must be an HTTPS origin such as https://maps.example.org or https://*.example.org.`);
      }
      env[key] = list.join(',');
      continue;
    }
    const value = (pick(key) ?? fallback ?? '').trim().replace(/\/+$/, '');
    if (value && !/^https?:\/\/[A-Za-z0-9.\-]+(:\d+)?(\/[A-Za-z0-9._~\-/]*)?$/.test(value)) {
      throw new Error(`${key}="${value}" is not a valid http(s) address (example: https://api.healthconnect.example.com).`);
    }
    env[key] = value;
  }
  if (!env.API_URL) throw new Error('API_URL is required (address of the BACKEND API).');
  const port = Number(pick('PORT')) || appConfig.defaultPort;
  return { env, port, file: fs.existsSync(file) ? file : null };
}

const originOf = url => { try { return new URL(url).origin; } catch { return ''; } };

/* ---------- security headers ---------- */
function cspDirectives(env, { meta = false } = {}) {
  const api = originOf(env.API_URL);
  const d = {
    'default-src': ["'self'"],
    'script-src': ["'self'", 'https://unpkg.com', 'https://cdn.jsdelivr.net'],
    'style-src': ["'self'", "'unsafe-inline'", 'https://unpkg.com', 'https://cdn.jsdelivr.net', 'https://fonts.googleapis.com'],
    'img-src': ["'self'", 'data:', 'blob:', 'https://tile.openstreetmap.org', 'https://*.tile.openstreetmap.org',
      'https://server.arcgisonline.com', 'https://*.tile.opentopomap.org', 'https://unpkg.com', api,
      ...String(env.MAP_TILE_ORIGINS || '').split(',').filter(Boolean)],
    'connect-src': ["'self'", api, 'https://router.project-osrm.org', 'https://routing.openstreetmap.de'],
    'font-src': ["'self'", 'data:', 'https://fonts.gstatic.com'],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"]
  };
  if (!meta) d['frame-ancestors'] = ["'none'"];         // only honoured as an HTTP header
  if (api.startsWith('https://')) d['upgrade-insecure-requests'] = [];
  return Object.entries(d).map(([k, v]) => [k, ...new Set(v.filter(Boolean))].join(' ')).join('; ');
}

function securityHeaders(env) {
  return {
    'Content-Security-Policy': cspDirectives(env),
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Permissions-Policy': appConfig.permissionsPolicy,
    ...(appConfig.extraHeaders || {})
  };
}

/* ---------- transforms ---------- */
function envJs(env) {
  return `/* generated from .env by the ${appConfig.name} build: addresses only, never secrets */\n` +
    `window.__APP_ENV__ = Object.freeze(${JSON.stringify(env, null, 2)});\n`;
}

/** Fills %API_URL%-style tokens and adds the Content-Security-Policy meta tag */
function transformHtml(html, env, file = 'page') {
  let out = html.replace(/%([A-Z][A-Z0-9_]+)%/g, (m, key) => {
    if (!(key in env)) throw new Error(`${file}: unknown placeholder ${m} (allowed: ${Object.keys(env).join(', ')})`);
    return env[key];
  });
  const meta = `<meta http-equiv="Content-Security-Policy" content="${cspDirectives(env, { meta: true })}" />`;
  if (!/<meta charset="UTF-8"\s*\/?>/i.test(out)) throw new Error(`${file}: missing <meta charset="UTF-8" />`);
  out = out.replace(/(<meta charset="UTF-8"\s*\/?>)/i, `$1\n  ${meta}`);
  return out;
}

/* ---------- source resolution ---------- */
function resolveSource(urlPath) {
  let p;
  try { p = decodeURIComponent(urlPath.split('?')[0].split('#')[0]); } catch { return null; }
  if (p.includes('\0') || p.split('/').includes('..')) return null;
  if (p.endsWith('/')) p += 'index.html';
  for (const { prefix, dir } of LAYOUT) {
    if (!p.startsWith(prefix)) continue;
    const base = path.join(APP_DIR, dir);
    const file = path.join(base, p.slice(prefix.length));
    if (!file.startsWith(base + path.sep)) continue;
    if (fs.existsSync(file) && fs.statSync(file).isFile()) return file;
  }
  return null;
}

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const full = path.join(dir, e.name);
    if (e.name.startsWith('.')) return [];
    return e.isDirectory() ? walk(full) : [full];
  });
}

/** Every [url, sourceFile] pair the app serves (except the generated env.js) */
function sourceEntries() {
  const seen = new Map();
  for (const { prefix, dir } of LAYOUT) {
    const base = path.join(APP_DIR, dir);
    for (const file of walk(base)) {
      const url = prefix + path.relative(base, file).split(path.sep).join('/');
      if (seen.has(url)) throw new Error(`${url} exists in two source folders (${seen.get(url)} and ${file})`);
      seen.set(url, file);
    }
  }
  return [...seen.entries()];
}

/** Local references (src/href) in an HTML document that must exist in the built app */
function localRefs(html) {
  return [...html.matchAll(/\s(?:src|href)="([^"]+)"/g)].map(m => m[1])
    .filter(u => u.startsWith('/') && !u.startsWith('//'))
    .map(u => u.split('#')[0].split('?')[0])
    .filter(Boolean)
    .map(u => (u.endsWith('/') ? `${u}index.html` : u));
}

module.exports = {
  APP_DIR, LAYOUT, TYPES, SECRET_PATTERNS, appConfig,
  loadEnv, parseEnvFile, argValue, originOf, cspDirectives, securityHeaders, envJs, transformHtml,
  resolveSource, sourceEntries, localRefs, walk
};
