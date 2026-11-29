# Lipeño HealthConnect

**A Web-Based Geographic Information System for Healthcare Resource Tracking in Lipa City, Batangas**

Lipeño residents can find public and private healthcare facilities, search for a specific service (for example
*CT scan*, *anti-rabies vaccination*, *hemodialysis*) without knowing which facility offers it, see verified facility
information, save facilities to an account, and get directions. Authorized personnel keep the information current
through an administrative dashboard with role-based access, exact coordinate management, and a verification workflow.

> Service availability is **periodically verified information**, not real-time monitoring of beds, equipment, or staff.
> The application is a geographic healthcare information and navigation platform, not a hospital management, EMR,
> appointment, emergency-dispatch, or e-commerce system. It collects no medical information.

---

## Architecture

The system is split into independently deployable applications that share one API and one production database:

| Folder | Application | Runs as | Dev address |
|---|---|---|---|
| [`PUBLIC_WEBSITE/`](PUBLIC_WEBSITE/README.md) | Public website for residents: map, directory, service search, facility profiles, accounts | Static site (own dev server, build, deploy config) | <http://localhost:5173> |
| [`ADMIN/`](ADMIN/README.md) | Administrative dashboard: facilities, GIS coordinates, services, categories, users, roles, logs, settings, Admin Demo | Static single-page app (own dev server, build, deploy config) | <http://localhost:5174> |
| [`BACKEND/`](BACKEND/README.md) | Shared REST API: authentication, roles, CSRF, CORS, all data access | Node.js / Express service | <http://localhost:3000> |
| [`DATABASE/`](DATABASE/README.md) | PostgreSQL + PostGIS schema, migrations, seed data, dev cluster | One production database (+ separate demo database) | port 5433 (dev cluster) |

```
 PUBLIC_WEBSITE (static) ──┐  HTTPS + session cookie (CORS allow-list)  ┌─▶ PostgreSQL production database
                           ├──────────────▶ BACKEND API ─────────────────┤
 ADMIN (static) ───────────┘                                             └─▶ PostgreSQL Admin Demo database
```

* The frontends hold no credentials. Each reads only the API address and the other app's address from its own `.env`,
  which the build writes to `env.js`.
* The API enforces sign-in, roles (Super Administrator, Administrator, Regular User), and CSRF tokens on every
  request, and only the two configured origins may call it with cookies.
* Both frontends use the same API and database, so a change in the dashboard (adding, editing, archiving, restoring,
  or moving a facility) is visible on the public map and search at the next request.
* The Admin Demo stays isolated: demo sessions use the separate demo database.

Deployment guide: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Repository layout

```
lipeno-healthconnect/
├─ PUBLIC_WEBSITE/
│  ├─ pages/            16 HTML pages (index, map, directory, services, facility, sign-in/registration, profile, …)
│  ├─ public/css/       style.css (design tokens, map app), site.css (content pages)
│  ├─ src/              app.js, map.js, filters.js, utils.js, pages/*.js
│  ├─ components/       site.js (header, session), ui.js (cards, popups, details), icons.js (Lucide)
│  ├─ services/         config.js (runtime config, API address), api.js
│  ├─ scripts/          dev-server.js, build.js, app-tools.js, app.config.js
│  ├─ tests/  deploy/   netlify.toml  package.json  .env.example  README.md
├─ ADMIN/
│  ├─ pages/            index.html (dashboard shell)
│  ├─ public/css/       style.css (shared tokens), admin.css
│  ├─ src/              core.js, views.js, people.js, geo-views.js, editor.js, utils.js
│  ├─ components/       ui.js, icons.js
│  ├─ services/         config.js
│  ├─ scripts/          dev-server.js, build.js, app-tools.js, app.config.js
│  ├─ tests/  deploy/   netlify.toml  package.json  .env.example  README.md
├─ BACKEND/
│  ├─ index.js  app.js  config.js  paths.js
│  ├─ routes/           public, auth, demo, admin/*
│  ├─ middleware/       auth (roles, CSRF), cors, errors
│  ├─ models/           db (pools, demo switch), facilities, constants
│  ├─ services/         activity, demo, geo, mailer, settings, spatial, tokens, validate
│  ├─ scripts/  tests/  deploy/  uploads/  storage/  backups/
│  └─ package.json  .env.example  README.md
├─ DATABASE/
│  ├─ schema.sql        structure snapshot
│  ├─ migrations/       001–010
│  ├─ rollback/  seeds/  geo/  research/  setup/
│  └─ scripts/dev-db.ps1  README.md
├─ docs/                API, DATABASE, ERD, DB-AUDIT, DEPLOYMENT, TESTING, DATA-VERIFICATION, IMPLEMENTATION-REPORT
├─ tools/sync-shared.js keeps the files both frontends copy identical
└─ README.md
```

---

## Quick start (Windows, development)

Prerequisites: Node.js 20+ and PostgreSQL 13+ (for the development cluster, the PostgreSQL 18 binaries in
`C:\Program Files\PostgreSQL\18`).

**First time:**

```powershell
cd BACKEND; npm install; npm run env:init
```
```powershell
powershell -ExecutionPolicy Bypass -File ..\DATABASE\scripts\dev-db.ps1 init
```
```powershell
npm run db:setup
```

Optional: PostGIS (`dev-db.ps1 postgis`, then `npm run db:migrate`) and the Admin Demo database (`dev-db.ps1 demo`,
then `npm run demo:setup`). See [DATABASE/README.md](DATABASE/README.md). Copy `PUBLIC_WEBSITE/.env.example` and
`ADMIN/.env.example` to `.env` in each folder (the defaults work locally). The frontends need no `npm install`
because they have no dependencies.

**Every time** (four terminals, from the repository root):

```powershell
powershell -ExecutionPolicy Bypass -File DATABASE\scripts\dev-db.ps1 start
```
```powershell
cd BACKEND; npm start
```
```powershell
cd PUBLIC_WEBSITE; npm run dev
```
```powershell
cd ADMIN; npm run dev
```

* Public website: <http://localhost:5173/>
* Admin dashboard: <http://localhost:5174/>. Sign in as `superadmin` with `ADMIN_INITIAL_PASSWORD` from
  `BACKEND/.env` (you must choose a new password at first sign-in), or choose **Admin Demo**.
* API: <http://localhost:3000/api/health>

**Tests** (each app on its own):

```powershell
cd BACKEND; npm test
```
```powershell
cd PUBLIC_WEBSITE; npm test
```
```powershell
cd ADMIN; npm test
```

---

## Features

### Public website (PUBLIC_WEBSITE, no account needed)
| Page | What it does |
|---|---|
| Home `/` | Service search, quick links (near me, map, directory, services), live counts, popular services |
| Map `/map.html` | Leaflet map limited to Lipa City: city and barangay boundaries, standard/satellite base maps (dark theme without API keys), category markers with clustering, legend, search with autocomplete (services, facility types, barangays, names), filters (category, ownership, services, availability, barangay, district, distance, open now / 24 hours / weekends, operational status), nearest-first list, driving or walking routes with turn-by-turn steps (OSRM), deep links (`?q=`, `?service=`, `?category=`, `?barangay=`, `?facility=…&route=1`, `?near=1`) |
| Directory `/directory.html` | Searchable, filterable, paginated list with "nearest to me" (distance calculated in the database; the location is not stored) |
| Services `/services.html` | Every service with its search keywords and the number of facilities with verified information |
| Facility `/facility.html?code=LHC-…` | Full profile: names, categories, ownership, managing institution, description, address, barangay, district, exact coordinates, mini map, contacts, weekly hours, holiday changes, verified services with availability, schedule and verification date, access restrictions, operational status, source, last verified and last updated |
| About, Privacy Policy, Terms of Use | Static information pages |

"Open now" accounts for holiday closures and special schedules. Only **published** facilities and **verified** service
assignments are ever shown.

### GIS (see [docs/GIS.md](docs/GIS.md))
* **Map components:** title, legend, zoom, north arrow, metric scale bar, live WGS 84 coordinate readout, my location,
  fullscreen, reset to the city extent, basemap selector (standard, light, satellite, terrain), layer panel, attribution.
* **Layers:** city and barangay boundaries, barangay labels, health districts (when assigned), facility categories,
  public/private, road overlay, my location, search radius, route, and administrator-added OGC WMS / WMTS / XYZ services.
* **Symbology:** Lucide icon + colour per category, marker shape per ownership (round public, square private), clusters,
  highlighted selection.
* **Spatial search:** nearby (with consent) or from a picked point, radius 500 m to 10 km or custom (PostGIS
  `ST_DWithin`), barangay, district, and visible-extent filters combined with service filters, straight-line vs road
  distance, OSRM directions.
* **Standards:** WGS 84 (EPSG:4326) storage, Web Mercator display, RFC 7946 GeoJSON, an OGC API - Features endpoint at
  `/api/ogc` (QGIS/ArcGIS compatible), PostGIS geography + geometry with GiST indexes, GeoJSON import/export in ADMIN.

### Resident accounts (PUBLIC_WEBSITE)
* Registration with name, email, password and confirmation (strength meter), optional barangay, and acceptance of the
  Terms and Privacy Policy. Public registration can never grant administrator rights.
* Email verification, resend link, sign-in with "remember me", forgot/reset password, sign-out.
* Profile: edit name and barangay, change email, change password, saved facilities, request administrative access,
  delete account and personal data.

### Administrative dashboard (ADMIN)
| Area | What it does |
|---|---|
| Roles | **Super Administrator**: everything. **Administrator**: adds facilities and edits, archives, and restores only *assigned* facilities. **Regular User**: resident features only. Enforced by the API for every request |
| **Admin Demo** | "Admin Demo" buttons open the full dashboard (as Super Administrator or Administrator) on a **separate demo database** with fictional sample facilities. Demo Mode banner on every admin and public page, demo emails never sent, **Reset demo data** |
| Dashboard | Totals, public/private split, active/archived, service categories, charts, quick actions, recently added and updated facilities, recent activity, notifications |
| Facility records | Search, filter, sort; **View**, **Edit**, **Archive** / **Restore**, **Delete** (Super Administrator, type the facility ID), each with a confirmation naming the facility. Archiving hides a facility from the public map, markers, search, and filters immediately and keeps its history; restoring returns its previous status. **Archived Facilities** page |
| Facility editor | General information, alternate names, categories, ownership, managing institution, address, contacts, weekly hours with split shifts, holiday exceptions, services with availability and verification, images, access restrictions, operational status, sources, duplicate detection, public preview |
| **Exact coordinates** | Type latitude/longitude, click the map or drag the marker, address search (Nominatim, through the API), device GPS with accuracy, paste a pair or a map link. Validation: ranges, swapped values, Lipa City boundary, barangay detection, overlap and duplicate warnings. Source, accuracy, and date recorded |
| Location verification and workflow | Pending / Verified / Requires correction; Draft → Pending verification → Verified → Published, plus Requires update, Unpublished, Archived. Publishing rules are also enforced by the database |
| Services and catalog | Service catalogue with keywords and status, assign one service to many facilities; service categories, facility categories (Lucide icon, marker colour), ownership, barangays with boundaries, districts, sources |
| People (Super Administrator) | Registered users, administrators (invite, create, roles, facility assignments, reset password, archive), access requests |
| Activity logs | Date and time, admin name, action type (add, edit, archive, restore, delete), facility, details; Administrators see their own actions |
| System | CSV import with preview, CSV/GeoJSON export, JSON backup, settings, study-area boundary upload, my account |
| Layout | Sidebar (icon-only on tablets, drawer on phones), header with page title, facility search, notifications, profile menu. Nunito font, Lucide icons, light and dark themes |

### Security and privacy
bcrypt (cost 12) password hashing, password policy, account lockout after 5 failed sign-ins, rate limiting, session ID
regeneration at sign-in, HttpOnly SameSite cookies (Secure in production), CSRF tokens on every write, a CORS
allow-list with credentials only for the two frontends, a strict Content Security Policy on both frontends (no inline
scripts; the API origin is the only data origin), parameterized SQL, server-side validation, upload signature checks,
single-use hashed tokens, generic responses that do not reveal whether an email is registered, open-redirect
protection, an activity log, and no secrets or password hashes sent to the browser. Residents' location readings are
used once for a query and never stored.

---

## Tech stack

| Layer | Choice |
|---|---|
| Frontends | HTML, CSS, vanilla JavaScript (no framework, no runtime dependencies), Leaflet 1.9.4, Leaflet.markercluster 1.5.3, Lucide icons 0.460.0, Nunito (Google Fonts). Each app has a small Node-based dev server and build (`scripts/`) |
| API | Node.js 20+ (tested on 26), Express 5, helmet, express-session + connect-pg-simple, bcryptjs, nodemailer, multer |
| Database | PostgreSQL 13+ (tested on 18.6) with PostGIS (tested on 3.7.0); portable fallback without PostGIS |
| Maps and routing | OpenStreetMap tiles, Esri imagery, OSRM routing, Nominatim address search (admin only, through the API) |

---

## Configuration

| File | Holds | Seen by browsers? |
|---|---|---|
| `BACKEND/.env` | Database URLs, session secret, SMTP, the three app addresses, `CORS_ORIGINS`, cookie policy | **No** (server only) |
| `PUBLIC_WEBSITE/.env` | `API_URL`, `ADMIN_URL`, `PORT` | Yes (addresses only) |
| `ADMIN/.env` | `API_URL`, `PUBLIC_WEBSITE_URL`, `PORT` | Yes (addresses only) |

Details: [BACKEND/README.md](BACKEND/README.md#environment-variables), [PUBLIC_WEBSITE/README.md](PUBLIC_WEBSITE/README.md#configuration),
[ADMIN/README.md](ADMIN/README.md#configuration).

---

## Data sources and accuracy

The initial data was assembled on 2026-11-27 without inventing anything:

* **Barangays:** the 72 barangays of Lipa City with PSGC codes (PSA PSGC, via the psgc.cloud API mirror).
* **Boundaries:** the Lipa City boundary and 30 barangay boundary polygons from OpenStreetMap (ODbL), stored in PostGIS. Two more OpenStreetMap relations (Bolbok, Lodlod) are incomplete and were removed as empty polygons in migration 014.
* **Facilities:** the 60 facilities in the project brief plus 78 more healthcare places found in OpenStreetMap inside
  the city boundary. 24 brief entries were matched to an OpenStreetMap location; the other 36 have **no coordinates**.
* Contacts and hours come only from OpenStreetMap tags where present. Services were attached only where the category
  implies them or OSM tags state them, and **all are pending verification**.
* **All 138 records are drafts, all coordinates are pending verification, and nothing is published.** See
  [docs/DATA-VERIFICATION.md](docs/DATA-VERIFICATION.md).

To publish a facility: open it in the ADMIN app, confirm the details and exact coordinates against a reliable source,
mark the location verified, **Submit for verification**, then **Verify & publish**.

---

## Documentation

[GIS standards and conformance](docs/GIS.md) · [API](docs/API.md) · [Deployment](docs/DEPLOYMENT.md) · [Database](docs/DATABASE.md) · [ERD](docs/ERD.md) ·
[Database audit](docs/DB-AUDIT.md) · [Testing](docs/TESTING.md) · [Records requiring verification](docs/DATA-VERIFICATION.md) ·
[Implementation reports](docs/IMPLEMENTATION-REPORT.md)

## Limitations

* **No facility is verified yet.** Verification needs coordination with the Lipa City Health Office and the facilities.
* 36 facilities from the brief have no coordinates, and the 78 OSM-only facilities still need confirmation.
* Barangay-to-health-district assignments are empty (no official list was available). Boundaries exist for 30 of 72 barangays.
* PostGIS runs on the development cluster from a private copy of the PostgreSQL binaries (`DATABASE/.pgsql`). On a
  server, install PostGIS the standard way.
* No SMTP server was configured during development: emails were checked through the local outbox.
* Address search and routing depend on free public OpenStreetMap services (Nominatim, OSRM).
* Files used by both frontends are copied into each app (for independent deployment); `tools/sync-shared.js` keeps them identical.
* Out of scope by design: medicine inventory, bed or equipment monitoring, patient or medical records, appointments,
  teleconsultation, emergency dispatch, billing, reviews, and price monitoring.

---

*Map data © OpenStreetMap contributors (ODbL 1.0). Barangay codes: Philippine Standard Geographic Code, Philippine
Statistics Authority.*
