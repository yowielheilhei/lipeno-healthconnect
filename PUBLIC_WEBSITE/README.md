# PUBLIC_WEBSITE: Lipeño HealthConnect for residents

The public website: GIS map, facility directory, healthcare service search, filters, facility profiles, navigation,
contacts, operating hours, service availability, and resident accounts. It is a static site with no framework and no
runtime dependencies. All data comes from the shared [BACKEND](../BACKEND/README.md) API, and it contains no
administrative interface.

## Pages

| Page | What it does |
|---|---|
| `/` (index.html) | Service search, quick links (near me, map, directory, services), live counts, popular services |
| `/map.html` | Leaflet map of Lipa City: boundaries, standard/satellite base maps, category markers with clustering, legend, search with suggestions, filters (category, ownership, services, availability, barangay, district, distance, open now / 24 hours / weekends, status), nearest-first list, driving/walking routes (OSRM), deep links (`?q=`, `?service=`, `?category=`, `?barangay=`, `?facility=…&route=1`, `?near=1`) |
| `/directory.html` | Searchable, filterable, paginated list with "nearest to me" |
| `/services.html` | Every service with its keywords and how many facilities offer it |
| `/facility.html?code=LHC-…` | Full facility profile: address, coordinates and mini map, contacts, weekly hours, holiday changes, verified services with availability, operational status, sources, last verified |
| `/login.html`, `/register.html`, `/verify-email.html`, `/forgot-password.html`, `/reset-password.html` | Resident accounts (also used by administrators to reset a password) |
| `/accept-invite.html` | Administrators invited by email set their password here, then continue to the ADMIN app |
| `/profile.html`, `/saved.html` | Profile, saved facilities, administrative access requests, account deletion |
| `/about.html`, `/privacy.html`, `/terms.html` | Information pages |

The **Admin Demo** button on the sign-in page starts a demo session and opens the ADMIN app. While the browser is in
the demo, every page shows a Demo Mode banner and the fictional demo data.

## Folder layout

```
PUBLIC_WEBSITE/
├─ pages/          the HTML pages (served at /)
├─ public/         static assets (css/style.css design tokens and map app, css/site.css content pages)
├─ src/            app logic: app.js (map page), map.js, filters.js, utils.js, pages/*.js (one per page)
├─ components/     reusable UI: site.js (header, footer, session, favourites), ui.js (cards, popups, detail panel),
│                  icons.js (Lucide helper)
├─ services/       config.js (runtime config, API address), api.js (map data client)
├─ scripts/        dev-server.js, build.js, app-tools.js, app.config.js (no dependencies)
├─ tests/          public-website.test.js
├─ deploy/         nginx.conf (static hosting example)
├─ netlify.toml    build settings for Netlify-style hosts
└─ .env.example    API_URL, ADMIN_URL, PORT
```

URLs follow the folders: `pages/map.html` → `/map.html`, `public/css/site.css` → `/css/site.css`, `src/app.js` →
`/src/app.js`, `components/ui.js` → `/components/ui.js`, `services/config.js` → `/services/config.js`. `/env.js` is
generated from `.env`.

## Configuration

`.env` (copy [.env.example](.env.example)). Everything here ends up in the browser, so it holds addresses only.

| Variable | Default | Purpose |
|---|---|---|
| `API_URL` | `http://localhost:3000` | The shared BACKEND API |
| `ADMIN_URL` | `http://localhost:5174` | The ADMIN app ("Administrator sign-in", "Admin dashboard" links, demo banner) |
| `PORT` | `5173` | Dev/preview server port |

Environment variables override `.env`, and `--env-file <file>` picks another file. Only `API_URL` and `ADMIN_URL`
are ever written to `env.js`; other keys are ignored, and the build fails if anything that looks like a server secret
ends up in the output. The site's address must be in the BACKEND's `CORS_ORIGINS` (and `PUBLIC_WEBSITE_URL`).

## Run

Start the BACKEND first (`cd BACKEND; npm start`), then:

```powershell
cd PUBLIC_WEBSITE
```
```powershell
npm run dev
```

Open <http://localhost:5173/>. Pages are served straight from the source folders: edit a file and reload.

## Build and preview

```powershell
npm run build
```
```powershell
npm run preview
```

`build` writes `dist/`: the pages with their placeholders filled and a Content-Security-Policy meta tag (allowing the
configured API origin), the assets, `env.js`, and `_headers` (security headers for Netlify / Cloudflare Pages). It then
checks that every local script, stylesheet, and link resolves and that no placeholder or secret remains. `preview`
serves `dist/` exactly as a static host would.

For production:

```powershell
$env:API_URL='https://api.healthconnect.example.com'; $env:ADMIN_URL='https://admin.healthconnect.example.com'; npm run build
```

## Test

```powershell
npm test
```

Covers the build (references, env.js contents, CSP, admin links), separation from the dashboard (no admin code, no
`/api/admin` calls, no relative API calls), Lucide icons only, Nunito only, and the open-now logic.

## Deploy

Any static host. Upload `dist/` (or let the host run `npm run build` with base directory `PUBLIC_WEBSITE`, publish
directory `dist`). Serve the headers from `dist/_headers` (or the nginx example in [deploy/nginx.conf](deploy/nginx.conf)).
Full guide: [docs/DEPLOYMENT.md](../docs/DEPLOYMENT.md).

## Shared files

`components/icons.js`, `components/ui.js`, `services/config.js`, `src/utils.js`, `public/css/style.css`, and the
`scripts/` tooling are also used by ADMIN, which keeps its own copy so each app deploys on its own. After changing one
of them here, run `node tools/sync-shared.js` from the repository root (`--check` reports differences).
