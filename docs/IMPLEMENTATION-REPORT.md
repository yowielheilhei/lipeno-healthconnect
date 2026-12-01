# Implementation reports

## Round 5: UI/UX refinement, demo removal, functional testing (2026-12-01)

How to run and test it yourself: [LOCAL-TESTING.md](LOCAL-TESTING.md).

### Removed demonstration features
* **Admin Demo** (passwordless "Admin Demo: Super Administrator / Administrator" sign-in on both sign-in pages, Demo
  Mode badge and banners, **Reset demo data**, the separate demo database switch). Deleted `BACKEND/routes/demo.js`,
  `BACKEND/services/demo.js`, `BACKEND/scripts/demo-setup.js`, the `demo:setup` script, the per-request database
  switch in `models/db.js` (one pool now), demo caches in settings/spatial/geo, demo email capture in the mailer,
  `DEMO_DATABASE_URL` / `DEMO_ENABLED` from the configuration, `.env.example` and `render.yaml`.
* Unused browser-storage "saved facilities" helpers (saving already required an account and the database).
* No mock API responses, placeholder facilities, random coordinates, hard-coded markers, or simulated statistics
  were found in the code: dashboard numbers, lists and the map read the database. The 138 facility records are
  real places (OpenStreetMap research, all drafts) and were kept.

### User management
* Users page lists **every account** with search, **role filter** (residents, Administrator, Super Administrator),
  status filter, **include archived**, a read-only **Details** view (ID, name, username, email, roles, status, email
  verification, created, last sign-in), activate/deactivate, email reset link, roles, delete (residents) or archive
  (administrators). API: `role` and `archived` filters on `GET /api/admin/users`.
* Command line: `npm run admin:list`, `npm run admin:reset-password -- --user …` (temporary password, printed once,
  must be changed), alongside `npm run admin:create`.

### Database
* Audit (read-only queries): primary keys on every table; no orphaned roles or profiles; no duplicate emails or
  facility names; coordinates in range and inside the boundary; PostGIS points in sync with latitude/longitude; no
  published facility without a location. Found: two foreign keys without an index → `015_map_layer_indexes.sql`.
  Expired sessions and tokens are purged by the running server (every 15 minutes / 6 hours).
* 117 facilities have no ownership type because the source did not say; they are left blank rather than guessed.

### Interface
* One shape system: 6 px corners on controls, panels and tables, 8 px on dialogs; no pill-shaped buttons, inputs or
  tags; borders instead of card shadows (shadows only on menus, dialogs and popups); no gradients or hover lifts.
* Home page: plain header, shorter text, two actions, a one-line summary instead of four big-number cards, "Services
  offered" listing only services a published facility offers, compact facility-type list; generic "How it works"
  section removed.
* Dashboard: neutral stat cards, flat quick actions, tables with a light header row; table action cells fixed (a
  `display:flex` on `<td>` broke row borders and column widths); sidebar horizontal scrollbar removed.
* Phones: data tables stack into labelled rows (labels copied from the column headings), full-width filters, 36 px
  table buttons, a working home search box (it collapsed to 24 px), larger "Show password" buttons, and a map header
  that keeps the search box usable (About and theme moved into the menu below 520 px).
* Checked at 360, 390, 430, 768, 1024, 1280, 1440 and 1920 px: no horizontal page overflow and nothing past the
  screen edge on the public pages and the admin pages listed in [TESTING.md](TESTING.md).

### Functional testing
`npm run e2e` (new) runs the 17-step workflow through the API; all checks passed. The same workflow was also done
through the admin screens and the public map in the browser. Data survived a restart of the API and both apps.
Test records were deleted afterwards (database back to 138 drafts and the same three accounts).

### Not done in this round
* Nothing was committed, pushed or deployed. The live site (Render/Netlify/Neon) still runs the previous version;
  deploy after the security review. Its `DEMO_DATABASE_URL` setting and the Neon `lipeno_healthconnect_demo`
  database become unused once this version is deployed; migration 015 must then be run against Neon.
* No real email server: verification and reset emails go to the local outbox.

## Round 4: Web GIS standards and functionality (2026-11-29)

Full technical description and the standards conformance checklist: [GIS.md](GIS.md). Test results: [TESTING.md](TESTING.md).

### Standards
| Fully implemented (self-assessed, tested) | Partially implemented | Recommended future work |
|---|---|---|
| OGC API - Features Part 1 Core + GeoJSON classes (not CITE-certified) · GeoJSON RFC 7946 (exchange, import, export) · WGS 84 / EPSG:4326 storage and Web Mercator display · PostGIS spatial database with GiST indexes · cartographic map components · OSM tile policy and attribution · location privacy | OGC API OpenAPI 3.0 class (generic response schemas) · WMS 1.3.0 and WMTS clients (GetMap / REST tiles only) · WCAG 2.2 AA (target; not audited) | OGC CITE testing · OGC API HTML encoding, Part 2 CRS, Part 3 CQL2 filtering · serving WMS/WMTS · WCAG audit with assistive-technology users · official barangay boundaries and district assignments |

### GIS features added or improved
* **Public map:** map title (page heading), north arrow, live WGS 84 coordinate readout, light and terrain basemaps,
  road overlay, full layer panel (basemaps, facility markers, clusters, ownership, categories, city and barangay
  boundaries, barangay labels, districts, my location, radius, route, external services), expanded legend, marker
  shapes for ownership, radius search (500 m–10 km or custom, drawn circle, PostGIS query), search from a picked point,
  location consent dialog, visible-extent filter, barangay polygon highlight and zoom, straight-line vs road distance
  labels, "Map location" section (verification status, coordinates, source, date), request timeouts, tile-failure notice.
* **ADMIN:** Map layers page (OGC WMS / WMTS / XYZ overlays with validation, preview, archive, restore), GeoJSON import
  in Import & export with the same validated preview, system information unchanged.
* **Backend:** OGC API - Features (`/api/ogc`), district polygons, external layer endpoints, simplified boundaries with
  areas and label points, multi-service radius search, RFC 7946 export (`bbox`, `id`), GeoJSON import validation,
  publication blocked for points outside the boundary, activity logging for layer changes and GeoJSON imports.

### Database schema modifications
`011_map_layers.sql` (table), `012_postgis_geometry.sql` (geometry columns, GiST indexes, district view, trigger update),
`013_geojson_coordinate_source.sql` (coordinate source value), `014_empty_boundaries.sql` (data correction). Rollbacks
for 011–013. Applied to the real and demo databases; facility records unchanged (real database still 138 drafts, none
published). `DATABASE/schema.sql` regenerated.

### Updated folder structure (changes only)
```
BACKEND/routes/ogc.js                     OGC API - Features (new)
BACKEND/routes/admin/gis.js               + map layer endpoints
BACKEND/routes/admin/transfer.js          + GeoJSON import, RFC 7946 export
BACKEND/routes/public.js                  + districts, layers, simplified boundaries
BACKEND/services/spatial.js               + capabilities, ST_Transform simplification, bbox helpers
DATABASE/migrations/011–014, rollback/011–013_down.sql, schema.sql
PUBLIC_WEBSITE/src/map.js                 rewritten map module (controls, layers, WMS/WMTS, radius)
PUBLIC_WEBSITE/src/app.js, filters.js, components/ui.js, services/config.js, services/api.js, pages/map.html, public/css/style.css
ADMIN/src/geo-views.js                    + Map layers page
ADMIN/src/views.js, pages/index.html      GeoJSON import, navigation
docs/GIS.md                               new
```

### Remaining limitations and recommendations
* No facility is published in the real database yet; GIS features were exercised with the Admin Demo data.
* Only 30 of 72 barangays have boundaries and none are assigned to districts, so the district layer stays empty.
* No external WMS/WMTS layer is configured by default (none verified and licensed for Lipa City yet).
* Formal OGC certification and a WCAG audit have not been performed.

---

## Round 3: separate ADMIN and PUBLIC_WEBSITE applications (2026-11-29)

### Previous architecture
One Express application served everything from one origin: `public/*.html` (public website), `public/admin/`
(dashboard), and `/api/*`. The two frontends shared `public/js` and `public/css` through relative paths, called the
API with relative `/api/...` URLs and `same-origin` cookies, and linked to each other with `/admin/` and `/login.html`.
They could not be deployed apart.

### Updated architecture
| Folder | Application | Deployment |
|---|---|---|
| `PUBLIC_WEBSITE/` | Public website (16 pages) with its own pages, assets, components, services, dev server, build, env, tests, README, deploy config | Any static host (e.g. `healthconnect.example.com`) |
| `ADMIN/` | Dashboard SPA with its own pages, assets, components, services, dev server, build, env, tests, README, deploy config | Any static host (e.g. `admin.healthconnect.example.com`) |
| `BACKEND/` | Shared REST API, now API-only (no static pages), with CORS, configurable app URLs and cookie policy | Node service (e.g. `api.healthconnect.example.com`) |
| `DATABASE/` | Migrations, `schema.sql`, seeds, boundaries, research data, setup SQL, dev cluster | One PostgreSQL production database (+ separate demo database) |

The stack is unchanged (vanilla JS, Leaflet, Lucide, Nunito; Express 5; PostgreSQL + PostGIS). Each frontend gets a
zero-dependency Node dev server and build. No feature, page, or database record was removed.

### Files relocated
| From | To |
|---|---|
| `server/index.js`, `app.js`, `config.js` | `BACKEND/` |
| `server/db.js`, `server/lib/facilities.js`, `server/lib/constants.js` | `BACKEND/models/` |
| `server/lib/{activity,demo,geo,mailer,settings,spatial,tokens,validate}.js` | `BACKEND/services/` |
| `server/middleware/*`, `server/routes/**` | `BACKEND/middleware/`, `BACKEND/routes/` (require paths rewritten) |
| `scripts/*.js`, `tests/*`, `package*.json`, `node_modules`, `.env`, `.env.example`, `uploads/`, `storage/`, `backups/` | `BACKEND/` |
| `scripts/dev-db.ps1` | `DATABASE/scripts/` |
| `db/migrations`, `db/rollback`, `db/setup` | `DATABASE/migrations`, `rollback`, `setup` |
| `data/seed`, `data/geo`, `data/research`, `data/osm` | `DATABASE/seeds`, `geo`, `research`, `research/osm` |
| `.pgdata`, `.pgsql`, `.postgis` (dev cluster) | `DATABASE/` |
| `public/*.html` | `PUBLIC_WEBSITE/pages/` |
| `public/css/*` | `PUBLIC_WEBSITE/public/css/` (style.css also copied to `ADMIN/public/css/`) |
| `public/js/{icons,ui,site}.js` · `{api,config}.js` · `{utils,app,map,filters}.js` · `pages/*` | `PUBLIC_WEBSITE/components/` · `services/` · `src/` · `src/pages/` |
| `public/admin/index.html` · `css/admin.css` · `js/*` | `ADMIN/pages/` · `public/css/` · `src/` |
| shared `icons.js`, `ui.js`, `config.js`, `utils.js` | copied into `ADMIN/components`, `services`, `src` |

### Files created
`BACKEND/paths.js`, `BACKEND/middleware/cors.js`, `BACKEND/scripts/export-schema.js`, `BACKEND/README.md`,
`BACKEND/deploy/{nginx-api.conf, lipeno-api.service}`; `DATABASE/schema.sql`, `DATABASE/README.md`;
for each of `PUBLIC_WEBSITE/` and `ADMIN/`: `package.json`, `.env.example`, `.env` (dev), `README.md`, `netlify.toml`,
`deploy/nginx.conf`, `scripts/{app.config.js, app-tools.js, dev-server.js, build.js}`, `tests/*.test.js`;
`tools/sync-shared.js`; `docs/DEPLOYMENT.md`; `.claude/launch.json` entries for all servers.

### Files modified
* **Backend:** `app.js` (API-only: no static site, JSON root, API CSP `default-src 'none'`, CORS, configurable
  `SameSite`/domain cookie, uploads with `Cross-Origin-Resource-Policy: cross-origin`); `config.js` (`API_PUBLIC_URL`,
  `PUBLIC_WEBSITE_URL`, `ADMIN_URL`, `CORS_ORIGINS`, `COOKIE_SAMESITE`, `COOKIE_DOMAIN`, `DATABASE_DIR`, validation);
  `routes/auth.js` and `routes/demo.js` (redirects to `ADMIN_URL`); `services/mailer.js` (links to the public website
  and admin app); `models/facilities.js` (absolute image URLs); `routes/admin/settings.js` (reports the three
  addresses); `index.js` (start-up log); scripts and tests (new paths); `.env`/`.env.example` (new keys).
* **Frontends:** `services/config.js` (`API_BASE` from `env.js`, `apiUrl()`, `adminUrl`, `publicUrl`); `site.js`,
  `api.js`, `core.js`, `geo-views.js` (configured API address, `credentials: 'include'`); admin links in `site.js`,
  `app.js`, `auth.js`, `profile.js`, `map.html` (→ `ADMIN_URL`); public links in the admin `index.html`, `views.js`,
  `editor.js`, `people.js`, and the shared `ui.js` (→ `PUBLIC_WEBSITE_URL`); every HTML page's script and stylesheet
  paths, plus `/env.js` before `config.js`.
* **DATABASE:** `dev-db.ps1` (reads `BACKEND/.env`, `-EnvFile` option, cluster in `DATABASE/`).
* **Docs:** README (rewritten for the new architecture), API (cross-origin section), DATABASE, DB-AUDIT, TESTING.

### Security
* Database URLs, session secret, SMTP and admin passwords exist only in `BACKEND/.env`. The frontends' `env.js`
  contains only addresses (an allow-list per app), and each build fails if anything resembling a credential is bundled.
* Authentication, roles, assigned-facility rules, and CSRF are enforced by the API as before; the new tests confirm
  they apply to cross-origin calls.
* CORS allows credentials only for the configured exact origins; writes from any other origin (or `Origin: null`) are
  refused. Cookies stay HttpOnly, SameSite, and Secure in production.
* Both frontends ship a strict CSP (meta tag and `_headers`) whose only data origin is the API.
* The Admin Demo still runs on its own database: the real database was unchanged after testing (138 facilities,
  0 published, no demo or test rows).

### Testing results
BACKEND **55/55**, PUBLIC_WEBSITE **9/9**, ADMIN **6/6**, both builds verified, shared files identical, migrations up
to date on both databases. Browser checks of both apps from source and from `dist/`: see [TESTING.md](TESTING.md).

### Remaining issues and recommendations
* Shared frontend files are copies (by design, for independent deployment). Run `node tools/sync-shared.js` after
  changing one; `--check` can run in CI.
* The deployment configs (nginx, systemd, Netlify) follow standard practice but were not exercised on a real server
  here; the local test used three origins on `localhost`.
* For unrelated domains, `COOKIE_SAMESITE=none` works only over HTTPS and can be blocked by browsers that block
  third-party cookies. Hosting the three apps under one domain (recommended layout) avoids this.
* Route modules keep their handlers inline (no separate `controllers/` folder) to avoid rewriting working code.
* Earlier rounds below mention the old paths (`server/`, `public/`, `scripts/`, `db/`, `data/`); the table above maps them.

---

## Round 2: minimalist redesign and facility lifecycle (2026-11-29)

Built on the existing system, keeping its colour palette, features, and data. The reference image was used only as
layout inspiration: sidebar, card-based overview, and a clean header.

### UI/UX improvements
* **Nunito** everywhere (weights 400–800): 800 headings, 700 section titles, 600 buttons and menus, 500 labels, 400 body.
* A shared minimal component layer: rounder cards (14–18 px), soft shadows, quiet hover states, consistent 40–42 px
  buttons and fields with a teal focus ring, lighter tables, softer modals and toasts. It reuses the existing colour tokens.
* Consistent empty states, loading states, confirmation dialogs, and tooltips (titles and labels on icon buttons).

### Pages and modules redesigned
* **Admin shell.** A teal-tinted sidebar holds Dashboard, Facilities, Map Management, Services, Users, Activity Logs,
  Archived Facilities, Settings, a "More" group for every remaining tool, and Logout. The header holds the page title,
  facility search, notifications, and a profile menu. On tablets the sidebar is icon-only, and on phones it is a drawer
  with a scrim.
* **Dashboard.** Stat cards (facilities, public vs private with a split bar, service categories, active/archived),
  quick actions, recently added and recently updated facilities, recent activity, charts, and People (Super
  Administrator) or My facilities (Administrator).
* **Facilities.** An actions column (View, Edit, Archive/Restore, Delete), a quick-view modal, and a "Recently added" sort.
* **Archived Facilities** page, and a redesigned **Activity logs** page.

### Admin features added or fixed
* Notifications: items needing attention, with links.
* Header search opens the filtered facility list.
* Activity logs are available to Administrators (their own actions only).
* Fixed: the Archived page listed active records on first load.

### Facility archive, delete, and restore
| Action | Who | Effect |
|---|---|---|
| Archive | Administrator (assigned facility) or Super Administrator | Soft delete: the facility leaves the public map, GIS markers, search, and filters at once. Services, hours, contacts, and history are kept |
| Restore | Administrator (assigned facility) or Super Administrator | Returns to the status before archiving. A published facility is back on the map, provided it still meets the publication rules (otherwise it comes back unpublished) |
| Delete | Super Administrator only | Permanent: the facility and all child rows (cascade, so nothing is orphaned). Requires typing the facility ID |

Every dialog names the facility and can be cancelled, and dashboard statistics update immediately.

### Database and backend updates
* `010_activity_log_columns.sql`: `action_type`, `actor_name`, and `entity_name` on `activity_logs`, backfilled, with
  an index. Every log entry stores the admin name, facility name, action, type, and time.
* Workflow: restore computes the previous status, Administrators may archive and restore their facilities, and delete is
  allowed from any status for Super Administrators. New `/admin/dashboard/notifications` endpoint. Logs filter by type.
* Applied to both the real and the demo database. The demo still resets and stays isolated.

### Testing results
`npm test`: **52 passed, 0 failed**. New tests cover the full archive → restore → delete lifecycle with checks on the
public list, GIS markers, service search, dashboard count, orphan rows, log fields, and Administrator log scope, plus
Nunito consistency. Browser checks (light and dark themes, phone width, demo) are listed in [TESTING.md](TESTING.md).

### Remaining issues and recommendations
* Admin search matches names, IDs, and alternate names, but not category names.
* Fonts and icons load from CDNs (Google Fonts, unpkg); host them locally for offline demonstrations.
* The real facilities still need verification by the City Health Office; the demo remains the place to try every action.

---

## Round 1: UI refresh, Admin Demo, admin fixes (2026-11-29)

Scope: the enhancement request for professional icons and typography, a functional Admin Demo, a complete and working
admin dashboard, database improvements, and testing. Everything was built on the existing system: no rebuild, and no
existing feature or record was removed.

## 1. Newly implemented features

| Feature | Details |
|---|---|
| **Lucide icon system** | `public/js/icons.js` renders Lucide 0.460.0 icons as inline SVG (`Icon('hospital')`, or `<i data-icon="…">` in static HTML). Facility categories, services, navigation, buttons, map controls, markers, notices, and empty states all use it |
| **Poppins** | The primary font for the whole site and dashboard, including headings, buttons, forms, tables, and menus (Google Fonts, allowed in the CSP) |
| **Admin Demo** | "Admin Demo" buttons on the admin and public sign-in pages give passwordless access as the demo Super Administrator or demo Administrator. A **separate demo database** holds 12 fictional sample facilities, 4 demo accounts, services, hours, a holiday closure, and an access request. A Demo Mode badge and banner appear in the dashboard, and a banner on public pages. **Reset demo data** restores the samples. Demo emails are never sent. Demo sessions last 2 hours |
| **Demo isolation** | `server/db.js` picks the database per request (AsyncLocalStorage). A demo session's requests can only reach the demo database. Settings, boundary-layer, and spatial-engine caches are kept per database, the server refuses identical database URLs, and the data builder refuses to run against the real database |
| **Permanent deletion** | Archived facilities can be deleted permanently by a Super Administrator after typing the facility ID. Child records are removed with the facility, and the deletion is written to the activity log |
| **Dashboard additions** | Active (operational), inactive (closed), and archived counts; recently added facilities; recent administrative activity (all actions for Super Administrators, own actions for Administrators) |
| **Catalog** | Navigation links for service categories and ownership classifications. The icon field has a live preview and suggestions, and the server validates Lucide names |
| **Setup tooling** | `scripts\dev-db.ps1 demo` creates the demo database (with PostGIS); `npm run demo:setup` migrates and fills it; `npm run db:migrate` now migrates both databases |

## 2. Improved existing features

* All emoji were removed from the public site and the dashboard: 193 replacements in 24 files, plus the category and
  service icon data. A unit test prevents them from returning.
* Role names now match the requested roles: **Super Administrator, Administrator, Regular User** (migration 009 and the UI).
* Account management says **Activate / Deactivate**.
* Busy buttons show a spinner and keep their icon (`Site.setBusy`). Empty states use one consistent component
  (`Admin.empty`).
* Form controls and tables inherit the site font. Admin stat tiles show two per row on phones.
* The Demo Mode badge is hidden on narrow screens, where the banner already says it.

## 3. Resolved errors and bugs

| Problem | Fix |
|---|---|
| Icon columns were limited to 8 characters, so they could store only emoji, not real icon names | Migration 008 (Lucide names with a format check) |
| Module-level caches (settings, boundaries, spatial engine) were shared, which would have mixed demo and real data once a second database existed | Caches keyed by database |
| The dashboard had no active/inactive breakdown, no recently added list, and no activity feed | Added (server and UI) |
| There was no way to delete facility records, only to archive them | Confirmed permanent deletion for archived records |
| The Demo Mode badge overlapped the top-bar buttons at narrow widths | Hidden below 860 px |

## 4. Database modifications

| Change | Notes |
|---|---|
| `008_lucide_icons.sql` | Icons mapped from emoji to Lucide names for all 23 categories, 5 service categories, and 42 services. Format check `^[a-z0-9]+(-[a-z0-9]+)*$`. Rollback `db/rollback/008_down.sql` |
| `009_role_names.sql` | Display names and descriptions of `healthcare_admin` (Administrator) and `registered_user` (Regular User) |
| Demo database `lipeno_healthconnect_demo` | Same schema (migrations 001–009, PostGIS), separate data. Created by `dev-db.ps1 demo`, filled by `npm run demo:setup` |
| Real database | Preserved: 138 candidate facilities (all drafts, none published) and existing accounts. No demo rows |

All create, read, update, and delete operations were re-tested (section 6). Relationships, constraints, duplicate
prevention, and publication rules are unchanged and still enforced by the database
([DATABASE.md](DATABASE.md), [DB-AUDIT.md](DB-AUDIT.md)).

## 5. Admin Demo access instructions

1. Start the database and server:
   `powershell -ExecutionPolicy Bypass -File scripts\dev-db.ps1 start`, then `npm start`.
2. Open <http://localhost:3000/admin/> (or <http://localhost:3000/login.html>).
3. Choose **Admin Demo: Super Administrator** (full access) or **Admin Demo: Administrator** (facility-level access;
   two demo facilities are assigned). No password is needed.
4. Explore freely: add, edit, move markers, verify, publish, archive, and delete facilities, manage services, users,
   and settings. Open **Public site** to see published demo facilities on the map.
5. **Reset demo data** in the yellow banner restores the samples. **Exit demo** ends the demo session.

First-time setup of the demo database: `powershell -ExecutionPolicy Bypass -File scripts\dev-db.ps1 demo`, then
`npm run demo:setup` ([README](../README.md#admin-demo)).

## 6. Testing results

* **Automated:** `npm test` gives **51 passed, 0 failed** (PostgreSQL 18.6, PostGIS 3.7.0, demo database prepared). New
  tests cover demo isolation (real facility and account counts unchanged, no demo rows, public API clean, reset, no reset
  from normal sessions, exit), permanent deletion (archived-only, Super Administrator only, typed confirmation, activity
  log), and the absence of emoji.
* **Browser:** home, map, admin sign-in, demo dashboard, facility editor (marker and coordinate synchronization in both
  directions), catalog icon preview, deletion, demo reset, public map in demo mode, and phone width. All passed;
  details in [TESTING.md](TESTING.md).

## 7. Remaining issues and recommendations

* **Real data still needs verification.** The 138 candidate facilities are drafts until they are confirmed with the Lipa
  City Health Office and the facilities.
* **Shared demo.** Everyone using the demo at the same time shares one demo database, and a reset affects all of them.
  For a public deployment, schedule `npm run demo:setup` (for example nightly).
* **External assets.** Lucide (unpkg) and Poppins (Google Fonts) load from CDNs. For offline demonstrations or stricter
  privacy, host both locally and tighten the CSP.
* **SMTP** is still not configured: real emails go to `storage/mail-outbox/`.
* **Poppins weights** 400–700 are loaded. Headings that ask for 800 render at 700.
* Recommended next steps: field validation of coordinates with *Use device GPS*, assigning barangays to health
  districts from the City Health Office list, and an automatic demo reset if the demo is exposed online.
