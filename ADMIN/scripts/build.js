#!/usr/bin/env node
/* ============================================================
   build.js — produces dist/, a static folder ready for any static
   host (Netlify, Cloudflare Pages, Vercel, nginx, Apache, S3 …).

     npm run build                          uses .env
     npm run build -- --env-file .env.production
     API_URL=https://api.example.com npm run build

   Steps: copy pages/public/src/components/services into the URL
   layout, fill %KEY% placeholders and add the CSP meta tag to every
   page, write env.js and _headers, then verify that every local
   script, stylesheet and link resolves, no placeholder is left,
   and nothing that looks like a server secret was bundled.
   ============================================================ */
const fs = require('fs');
const path = require('path');
const tools = require('./app-tools');

function build({ outDir = tools.argValue('--out') || path.join(tools.APP_DIR, 'dist'), envFile } = {}) {
  const out = path.resolve(outDir);
  const { env, file } = tools.loadEnv({ envFile: envFile || tools.argValue('--env-file') });
  // never wipe the app itself, a parent folder, or a source folder
  if ((tools.APP_DIR + path.sep).startsWith(out + path.sep) || tools.LAYOUT.some(l => out === path.join(tools.APP_DIR, l.dir))) {
    throw new Error(`Refusing to build into ${out}`);
  }
  fs.rmSync(out, { recursive: true, force: true });

  const written = [];
  for (const [url, src] of tools.sourceEntries()) {
    const dest = path.join(out, ...url.split('/').filter(Boolean));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (src.endsWith('.html')) fs.writeFileSync(dest, tools.transformHtml(fs.readFileSync(src, 'utf8'), env, path.basename(src)));
    else fs.copyFileSync(src, dest);
    written.push(url);
  }
  fs.writeFileSync(path.join(out, 'env.js'), tools.envJs(env));
  written.push('/env.js');

  // response headers for hosts that read a _headers file (Netlify, Cloudflare Pages); see deploy/ for nginx
  const h = tools.securityHeaders(env);
  const lines = ['/*', ...Object.entries(h).map(([k, v]) => `  ${k}: ${v}`), '/env.js', '  Cache-Control: no-cache', '/*.html', '  Cache-Control: no-cache'];
  fs.writeFileSync(path.join(out, '_headers'), lines.join('\n') + '\n');

  /* ---------- verification ---------- */
  const problems = [];
  const files = tools.walk(out);
  for (const f of files) {
    const rel = '/' + path.relative(out, f).split(path.sep).join('/');
    if (!/\.(html|js|css|json|txt)$/.test(f) && !rel.endsWith('_headers')) continue;
    const text = fs.readFileSync(f, 'utf8');
    for (const re of tools.SECRET_PATTERNS) if (re.test(text)) problems.push(`${rel}: contains something that looks like a server secret (${re})`);
    if (f.endsWith('.html')) {
      const left = text.match(/%[A-Z][A-Z0-9_]+%/);
      if (left) problems.push(`${rel}: unfilled placeholder ${left[0]}`);
      for (const ref of tools.localRefs(text)) {
        if (!fs.existsSync(path.join(out, ...ref.split('/').filter(Boolean)))) problems.push(`${rel}: broken reference ${ref}`);
      }
    }
  }
  if (problems.length) {
    const err = new Error(`Build verification failed:\n  ${problems.join('\n  ')}`);
    err.problems = problems;
    throw err;
  }
  return { out, env, envFile: file, files: written.length };
}

if (require.main === module) {
  try {
    const r = build();
    console.log(`${tools.appConfig.name}: built ${r.files} files into ${path.relative(process.cwd(), r.out) || r.out}`);
    console.log(`  settings: ${r.envFile ? path.relative(process.cwd(), r.envFile) : 'defaults (no .env file)'}`);
    for (const [k, v] of Object.entries(r.env)) console.log(`  ${k.padEnd(20)} ${v}`);
    console.log('  verified: local references resolve, no placeholders left, no server secrets bundled');
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}

module.exports = { build };
