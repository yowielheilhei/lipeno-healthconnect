#!/usr/bin/env node
/* ============================================================
   dev-server.js — serves this app on its own port.
     npm run dev       live from the source folders (edit and reload)
     npm run preview   the built dist/ folder, as a static host would
   No dependencies; GET and HEAD only.
   ============================================================ */
const http = require('http');
const fs = require('fs');
const path = require('path');
const tools = require('./app-tools');

const useDist = process.argv.includes('--dist');
const distDir = path.resolve(tools.argValue('--out') || path.join(tools.APP_DIR, 'dist'));
const { env, port, file } = tools.loadEnv();
const headers = tools.securityHeaders(env);

if (useDist && !fs.existsSync(path.join(distDir, 'index.html'))) {
  console.error(`No build found in ${distDir}. Run "npm run build" first.`);
  process.exit(1);
}

function resolveDist(urlPath) {
  let p;
  try { p = decodeURIComponent(urlPath.split('?')[0]); } catch { return null; }
  if (p.includes('\0') || p.split('/').includes('..')) return null;
  if (p.endsWith('/')) p += 'index.html';
  const f = path.join(distDir, p);
  return f.startsWith(distDir + path.sep) && fs.existsSync(f) && fs.statSync(f).isFile() ? f : null;
}

const server = http.createServer((req, res) => {
  const send = (status, type, body) => {
    res.writeHead(status, { ...headers, 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(req.method === 'HEAD' ? undefined : body);
  };
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'text/plain; charset=utf-8', 'Method not allowed');
  const urlPath = new URL(req.url, 'http://localhost').pathname;
  try {
    if (!useDist && urlPath === '/env.js') return send(200, tools.TYPES['.js'], tools.envJs(env));
    const f = useDist ? resolveDist(urlPath) : tools.resolveSource(urlPath);
    if (!f) return send(404, 'text/html; charset=utf-8', '<!DOCTYPE html><meta charset="UTF-8"><title>Not found</title><p>Page not found. <a href="/">Home</a></p>');
    const ext = path.extname(f).toLowerCase();
    let body = fs.readFileSync(f);
    if (!useDist && ext === '.html') body = tools.transformHtml(body.toString('utf8'), env, path.basename(f));
    send(200, tools.TYPES[ext] || 'application/octet-stream', body);
  } catch (err) {
    console.error(err);
    send(500, 'text/plain; charset=utf-8', `Server error: ${err.message}`);
  }
});

server.listen(port, () => {
  console.log(`${tools.appConfig.name} ${useDist ? 'preview (dist)' : 'dev server'}: http://localhost:${port}/`);
  console.log(`  settings: ${file ? path.relative(process.cwd(), file) || file : 'defaults (no .env file)'}`);
  for (const [k, v] of Object.entries(env)) console.log(`  ${k.padEnd(20)} ${v}`);
});
