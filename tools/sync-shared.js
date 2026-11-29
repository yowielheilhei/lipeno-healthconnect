#!/usr/bin/env node
/* ============================================================
   tools/sync-shared.js — keeps the files that both frontends use
   identical. Each app has its OWN copy (so ADMIN and
   PUBLIC_WEBSITE build and deploy independently); this repository
   tool only copies PUBLIC_WEBSITE's version into ADMIN.

     node tools/sync-shared.js --check   report differences (exit 1 if any)
     node tools/sync-shared.js           copy PUBLIC_WEBSITE → ADMIN
   ============================================================ */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SHARED = [
  'components/icons.js',     // Lucide icon helper
  'components/ui.js',        // facility cards, popups, detail panel (admin uses the detail preview)
  'services/config.js',      // runtime config (map defaults, API address from env.js)
  'src/utils.js',            // formatting, open/closed status, distances
  'public/css/style.css',    // design tokens (Nunito, colours) and shared components
  'scripts/app-tools.js',    // build tooling
  'scripts/dev-server.js',
  'scripts/build.js'
];

const check = process.argv.includes('--check');
let differences = 0;
for (const rel of SHARED) {
  const from = path.join(ROOT, 'PUBLIC_WEBSITE', rel);
  const to = path.join(ROOT, 'ADMIN', rel);
  const a = fs.readFileSync(from);
  const b = fs.existsSync(to) ? fs.readFileSync(to) : null;
  if (b && a.equals(b)) continue;
  differences++;
  if (check) console.log(`differs: ${rel}`);
  else { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, a); console.log(`copied:  ${rel}`); }
}
if (!differences) console.log('Shared files are identical in PUBLIC_WEBSITE and ADMIN.');
if (check && differences) process.exit(1);
