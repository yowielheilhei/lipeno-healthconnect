# ADMIN: Lipeño HealthConnect administrative dashboard

The dashboard for authorized City Health Office personnel and system administrators. It is a static single-page app
(hash routing, no framework, no runtime dependencies) that talks only to the shared [BACKEND](../BACKEND/README.md)
API. Authentication and role checks happen on the API for every request, so this app holds no secrets and no
privileges of its own.

## Features

| Area | What it does |
|---|---|
| Sign-in | Email or username and password, forced password change at first sign-in, "no access" screen for non-administrators, links to the public website's password reset |
| **Admin Demo** | "Admin Demo: Super Administrator / Administrator" buttons open the full dashboard on the separate demo database. Demo Mode badge and banner, **Reset demo data**, **Exit demo** |
| Dashboard | Totals (facilities, public/private, active/archived, categories, services), charts, quick actions, recently added and updated facilities, recent activity, people (Super Administrator) or my facilities (Administrator) |
| Facilities | Search, filter, sort; **View**, **Edit**, **Archive**, **Restore**, **Delete** (Super Administrator, typed confirmation); Archived Facilities page; verification queue; bulk actions |
| Facility editor | General information, categories, ownership, address, contacts, weekly hours, holiday exceptions, services, images, sources, duplicate detection, preview |
| **GIS coordinates** | Type latitude/longitude, click the map or drag the marker, address search, device GPS, paste coordinates or a map link; validation against the Lipa City boundary, swapped-value fix, barangay detection, overlap warnings; location verification; coordinate review map |
| Services and categories | Service catalogue, service categories, facility categories (Lucide icon preview, marker colour), ownership types, barangays and boundaries, districts, sources |
| Users and roles | Registered users, administrators (invite, create, roles, facility assignments, reset password, archive), access requests |
| Activity logs | Date and time, admin, action type, facility, details; filters |
| Settings | Registration, email verification, stale-record threshold, overlap distance, public notice, contact email, study-area boundary, system information, import/export, backup |

Roles: **Super Administrator** (everything), **Administrator** (adds facilities, edits, archives, and restores only
assigned facilities), **Regular User** (no dashboard access).

## Folder layout

```
ADMIN/
├─ pages/          index.html (the dashboard shell: sign-in, sidebar, header, views)
├─ public/         css/style.css (shared design tokens), css/admin.css (dashboard layout)
├─ src/            core.js (API client, auth, router, shell), views.js (dashboard, facilities, archived, logs,
│                  catalog, import/export), people.js (users, settings, account), geo-views.js (coordinates),
│                  editor.js (facility editor and map), utils.js
├─ components/     ui.js (facility detail preview), icons.js (Lucide helper)
├─ services/       config.js (runtime config, API address)
├─ scripts/        dev-server.js, build.js, app-tools.js, app.config.js (no dependencies)
├─ tests/          admin.test.js
├─ deploy/         nginx.conf (static hosting example)
├─ netlify.toml    build settings for Netlify-style hosts
└─ .env.example    API_URL, PUBLIC_WEBSITE_URL, PORT
```

## Configuration

`.env` (copy [.env.example](.env.example)). Everything here ends up in the browser, so it holds addresses only.

| Variable | Default | Purpose |
|---|---|---|
| `API_URL` | `http://localhost:3000` | The shared BACKEND API |
| `PUBLIC_WEBSITE_URL` | `http://localhost:5173` | The PUBLIC_WEBSITE app (public map links, facility pages, password reset, resident sign-in) |
| `PORT` | `5174` | Dev/preview server port |

The dashboard's address must be set as `ADMIN_URL` and listed in `CORS_ORIGINS` in `BACKEND/.env`.

## Run

Start the BACKEND first (`cd BACKEND; npm start`), then:

```powershell
cd ADMIN
```
```powershell
npm run dev
```

Open <http://localhost:5174/>. Sign in with an administrator account, or choose **Admin Demo**.

## Build, preview, test

```powershell
npm run build
```
```powershell
npm run preview
```
```powershell
npm test
```

`build` writes `dist/` (index.html with its CSP meta tag, assets, `env.js`, and `_headers` including
`X-Robots-Tag: noindex`) and verifies references, placeholders, and secrets. The tests cover the build, every admin
module and screen, API calls through the configured address, no secrets in the source, Lucide icons, and Nunito.

## Deploy

Any static host, on its own domain or subdomain (for example `admin.healthconnect.example.com`). Upload `dist/` or let
the host build it (base directory `ADMIN`, publish directory `dist`). See [deploy/nginx.conf](deploy/nginx.conf) and
[docs/DEPLOYMENT.md](../docs/DEPLOYMENT.md). Restricting the dashboard host to the office network is optional extra
hardening: the API enforces sign-in and roles regardless.

## Shared files

`components/icons.js`, `components/ui.js`, `services/config.js`, `src/utils.js`, `public/css/style.css`, and the
`scripts/` tooling are copies of PUBLIC_WEBSITE's. Update them with `node tools/sync-shared.js` from the repository
root.
