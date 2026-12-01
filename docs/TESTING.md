# Testing documentation

## 2026-12-01: demo removal, UI refinement, end-to-end test

| Suite | Result |
|---|---|
| `BACKEND` `npm test` (PostgreSQL 18.6 + PostGIS 3.7.0, migrations 001–015) | **63 passed, 0 failed** (the demo test was replaced by a check that the demo endpoints are gone) |
| `PUBLIC_WEBSITE` `npm test` | **11 passed, 0 failed** |
| `ADMIN` `npm test` | **6 passed, 0 failed** |
| `BACKEND` `npm run e2e` against the running API | **20 of 20 checks passed**: register (2), account in database with Regular User role (3), administrator activates it (3b), resident sign-in and profile (4, 4b), search (5), administrator sign-in (7), add facility (8), exact coordinates in the row and the PostGIS point (9, 9b), services and barangay (10), verify and publish (11), public list and service search (12), marker at the coordinates and nearby search (13), update name/services/coordinates (14), moved facility re-verified (14b), public data updated (15), archive (16), gone from list, markers, profile and service search (17), dashboard count = database count (D) |
| Browser, admin screens | Add facility, enter coordinates, add a service, save, submit, verify & publish (server error shown as is when operational status was missing), archive. Marker on the public map at 13.940512, 121.162733; after archiving, no marker and "Facility not found or not published" |
| Persistence | API, public website and admin restarted; all records still present |
| Layouts (`tests/layout-check.js`) | Public: home, map, directory, services, privacy, sign-in, register at 360/390/430/768/1024/1440/1920. Admin: dashboard, facilities, add facility, users, services, logs, settings, coordinates at 360/768/1024/1440/1920. No horizontal overflow or off-screen elements after the fixes |

Not covered: real email delivery (no SMTP configured), Safari and Firefox (tested in the Chromium-based app browser),
the live hosted site (this version is not deployed).

## GIS validation (2026-11-29, fourth round)

| Suite | Result |
|---|---|
| `BACKEND` (`npm test`, PostgreSQL 18.6 + PostGIS 3.7.0, migrations 001–014, demo database prepared) | **63 passed, 0 failed** |
| `PUBLIC_WEBSITE` (`npm test`) | **10 passed, 0 failed** |
| `ADMIN` (`npm test`) | **6 passed, 0 failed** |
| Builds (`npm run build` in both frontends) | Verified: references resolve, no placeholders, no secrets |

New automated GIS tests:

| Area | What is checked |
|---|---|
| Coordinate accuracy and CRS | Stored coordinates are returned unchanged as `[longitude, latitude]` (OGC API, export, import round trip); SRID 4326 on every geometry column |
| Distance calculations | PostGIS `ST_Distance` (geography) agrees with an independent Vincenty implementation on the WGS 84 ellipsoid to within 1 m |
| Radius search | `ST_DWithin`: a facility about 170 m away is inside 200 m and outside 100 m; results ordered by distance; combined service filters (AND) |
| Boundary validation | Published test facility is covered by the city boundary (`ST_Covers`); GeoJSON import rejects a Manila point; labels (`ST_PointOnSurface`) lie inside their polygons; all polygons valid; no empty polygons |
| Spatial indexing | All six GiST indexes exist |
| Areas and simplification | `ST_Transform` to UTM 51N gives a Lipa City area of 150–260 km² (211.3 km² from OSM); `simplify=20` reduces vertices; tolerance limit enforced |
| OGC API - Features | Landing page links, conformance classes, OpenAPI 3.0 media type, four collections with CRS84 extents, items with bbox (`ST_Intersects`), paging links (next/prev), limit capping, datetime intervals, property filters, single feature, 404s, nine kinds of invalid request → 400 with an exception body, open CORS, no account data |
| Map layers | Administrator 403, seven validation rules, duplicate code 409, public listing, archive hides the layer, activity log types add/archive |
| GeoJSON import/export | Per-feature rejection of reversed coordinates, non-Point geometry, outside-boundary points; foreign CRS rejected; drafts with `geojson_import` source and pending verification; export without `crs`, with `bbox` and `id`; exported feature re-imports as an update |
| Unit | OGC `bbox` and `datetime` parsing (antimeridian, open intervals, invalid forms); RFC 7946 import rules (aliases, altitude, null geometry, ranges, CRS84 accepted) |
| Map page | Every required map component, radius presets, basemap attributions, CSP allows each tile host and `MAP_TILE_ORIGINS` |

Browser checks (API :3000, PUBLIC_WEBSITE :5173, ADMIN :5174, Admin Demo data):

| Check | Result |
|---|---|
| Map title, north arrow, scale bar, coordinate readout, zoom, fullscreen, reset, legend, layer panel | Pass |
| Basemaps: standard, light, satellite (+ road overlay), terrain; attribution changes with the basemap | Pass |
| Radius search from a picked point: dashed circle, 8 results nearest first with database distances ("371 m straight-line") | Pass |
| Barangay boundaries and 30 labels at zoom 15; district layer disabled with "no verified district boundaries yet" | Pass |
| Visible-extent filter: "4 of 8 facilities in the visible map area" | Pass |
| Facility panel "Map location": verified badge, WGS 84 coordinates, source, verification date, distance | Pass |
| Ownership shapes in markers, legend, and layer panel | Pass |
| External OGC WMS (public demo service, demo database only): validation, GetMap tiles in EPSG:3857 load, attribution shown; not visible in the real database; removed afterwards | Pass |
| ADMIN Map layers page as demo Administrator: no Add/Edit/Archive buttons (Super Administrator only) | Pass |
| Phone width (375 px): no horizontal scroll, layer panel fits, title no longer overlaps the scale bar (fixed) | Pass after fix |
| Keyboard: map buttons labelled (0 unlabelled), markers focusable, map pans with arrow keys | Pass |
| No console errors on the map page | Pass |

Errors found and fixed during testing: an unused SQL parameter in the OGC facility query (500 on every items request),
Express 5 rejecting inline route regexes, two empty barangay polygons (migration 014), the phone title overlap, and
layer panels drawn under the scale bar.

## Separated applications (2026-11-29, third round)

Each application has its own test suite and runs on its own:

```powershell
cd BACKEND; npm test
```
```powershell
cd PUBLIC_WEBSITE; npm test
```
```powershell
cd ADMIN; npm test
```

| Suite | Result | Covers |
|---|---|---|
| `BACKEND/tests` (unit + integration, PostgreSQL 18.6 + PostGIS 3.7.0, demo database prepared) | **55 passed, 0 failed** | Everything below, plus: the API serves no pages (`/`, `/index.html`, `/admin/`, `/js/…` → JSON 404); CORS preflight and responses for both frontend origins (exact origin, credentials, `X-CSRF-Token`); no CORS headers and 403 on writes for other origins and `Origin: null`; admin endpoints still need a session, the admin role, and the CSRF token when called cross-origin; session cookie HttpOnly with the configured SameSite; administrators are redirected to `ADMIN_URL`; uploaded images get absolute API URLs and `Cross-Origin-Resource-Policy: cross-origin` |
| `PUBLIC_WEBSITE/tests` | **9 passed, 0 failed** | Build output (every page, references resolve, env.js holds only `API_URL` and `ADMIN_URL`, CSP allows the API origin, admin links use `ADMIN_URL`); unsafe addresses rejected; env.js loads before config.js; no admin code or `/api/admin` calls; all API calls use the configured address with credentials; Lucide only; Nunito only; open-now logic; runtime config |
| `ADMIN/tests` | **6 passed, 0 failed** | Build output (all dashboard scripts, env.js holds only `API_URL` and `PUBLIC_WEBSITE_URL`, account links to the public website, `X-Robots-Tag: noindex`, no public pages); every admin module and screen present; API URL mapping (`/auth`, `/demo`, `/admin`); no secrets in the source; Lucide only; Nunito only |
| `node tools/sync-shared.js --check` | identical | Shared files are the same in both frontends |

**Browser checks** (API on :3000, PUBLIC_WEBSITE on :5173, ADMIN on :5174, first from the source folders, then from the
built `dist/` folders):

| Check | Result |
|---|---|
| Public home, map (boundary, markers, round cluster badges, results), directory, facility profile load their data from the API across origins; no console errors | Pass |
| All 16 public pages: every local script, stylesheet, and link resolves | Pass |
| Admin sign-in screen: links go to the public website (forgot password, resident sign-in, site), Admin Demo buttons appear (demo status read cross-origin) | Pass |
| Admin Demo from the admin sign-in and from the public sign-in page (redirect to the ADMIN app) | Pass |
| Signed-in administrator opening the public sign-in page is sent to the ADMIN app | Pass |
| Dashboard, facilities list, facility editor (map tiles and marker), settings (shows the three addresses), activity logs | Pass |
| Archive in ADMIN → facility leaves the public map and markers (8 → 7); restore → back as published (8); both logged | Pass |
| Export download (CSV template) through the API with `Content-Disposition` | Pass |
| Phone width (375 px) public map | Pass |
| Demo isolation after testing: real database still 138 facilities, 0 published, no demo or test rows; demo database 12 facilities | Pass |

## Automated tests (before the restructure)

These suites now live in `BACKEND/tests`; the browser-code checks moved into the frontends' own suites.

* `tests/unit.test.js` (no database): geography and coordinate validation, input validation, password policy, public
  filtering, the open/closed calculation (loaded from the browser code), and research and seed data integrity.
* `tests/api.test.js` (integration, against the configured database): creates its own `…@test.invalid` accounts and
  `ZZ Test…` records, then deletes them. Skipped automatically when the database is unreachable. Emails go to an
  in-memory transport, so verification, reset, and invitation links are read by the test instead of being sent.

**Last run: 2026-11-29, Node 26.13.1, PostgreSQL 18.6 + PostGIS 3.7.0 (development cluster, PostGIS engine, demo database prepared): 52 passed, 0 failed.**
Earlier runs (47 tests) also passed on the portable engine without PostGIS. Without a demo database the demo test is reported as skipped.

### Integration tests (`api.test.js`)
| # | Test | Area | Result |
|---|---|---|---|
| 1 | Health endpoint responds | Availability | Pass |
| 2 | Public API exposes only published facilities; boundaries come from the database | Access permissions, GIS | Pass |
| 3 | Admin API requires sign-in (401); state changes need the CSRF token (403) | Security | Pass |
| 4 | Wrong password is rejected with a generic message | Security | Pass |
| 5 | Registration validates input (email format, password policy, confirmation, terms) and prevents duplicate emails, case-insensitively | Accounts | Pass |
| 6 | Unverified accounts cannot sign in; the emailed verification link activates them (single use) | Accounts | Pass |
| 7 | Registered users cannot reach the admin API (403) and can manage their profile | RBAC, accounts | Pass |
| 8 | Forgot password → emailed reset link → new password works, and the link works only once | Accounts | Pass |
| 9 | Facility lifecycle: draft without coordinates → coordinates added → duplicate refused (409) → verify & publish → visible in public search and profile → archive → hidden (404) | CRUD, workflow, sync | Pass |
| 10 | Registered users can save and remove published facilities; device favourites merge into the account | Favourites | Pass |
| 11 | Moving a published facility without re-verification takes it off the map; correction requests are recorded | Coordinates, workflow | Pass |
| 12 | Coordinate validation endpoint: boundary, swapped values with a suggested fix, overlaps, missing or non-numeric values | Coordinates | Pass |
| 13 | The spatial engine (PostGIS) gives the same boundary, barangay, and swapped-value answers as the portable implementation; database distances stay within 1 % of haversine and are ordered by distance | GIS, coordinates | Pass |
| 14 | The database itself rejects publishing without a verified location, and same-name duplicates at the same place | Integrity | Pass |
| 15 | Administrators cannot publish, edit unassigned facilities, or manage users, settings, or categories | RBAC | Pass |
| 16 | Access request: a registered user asks, the Super Administrator approves, and the role and facility assignment take effect | RBAC, accounts | Pass |
| 17 | Administrator invitation: invite → accept with a new password → sign in | Accounts | Pass |
| 18 | System settings: closing registration blocks new accounts | Settings | Pass |
| 19 | New categories appear in the public filters immediately | Admin ↔ public sync | Pass |
| 20 | One service can be assigned to many facilities | Services | Pass |
| 21 | CSV import: preview validation (unknown category, coordinates outside the city), duplicates, commit as draft or pending | Import | Pass |
| 22 | Dashboard statistics and CSV/GeoJSON exports | Dashboard, export | Pass |
| 23 | Residents can delete their own account and personal data (wrong confirmation refused) | Privacy | Pass |
| 24 | Facility lifecycle sync: publish, then an assigned Administrator archives (hidden from the public list, GIS markers, and service search; dashboard archived count +1; service mappings kept; listed as archived), restores (back to Published and visible everywhere), cannot delete (403); the Super Administrator deletes with the facility ID (wrong ID refused), no orphaned rows; the activity log has add/edit/archive/restore/delete entries with admin name, facility name, and time; Administrators see only their own log entries | CRUD, GIS sync, RBAC, audit | Pass |
| 25 | Admin Demo: passwordless demo sign-in, demo-only data, create/edit/archive/delete in the demo, real database unchanged (facility and account counts, no "Demo" rows, public API), reset restores samples, non-demo sessions cannot reset, exit ends the session | Demo isolation | Pass |

### Unit tests (`unit.test.js`)
| # | Test | Area | Result |
|---|---|---|---|
| 26 | Coordinates inside Lipa City are accepted | Coordinates | Pass |
| 27 | Coordinates outside Lipa City (Manila, Batangas City, inside the envelope but outside the polygon, NaN, latitude 95) are rejected | Coordinates | Pass |
| 28 | Swapped latitude/longitude is detected | Coordinates | Pass |
| 29 | Points just outside the boundary are accepted with a warning | Coordinates | Pass |
| 30 | Barangay lookup uses the boundary polygons | Coordinates | Pass |
| 31 | Coordinate pairs are parsed from pasted text (comma, space, °N/°E, Google Maps URL) | Coordinates | Pass |
| 32 | Boundary GeoJSON validation | GIS | Pass |
| 33 | Haversine distance is plausible | Navigation | Pass |
| 34 | String validator trims, enforces length, and strips control characters | Input validation | Pass |
| 35 | URL validator allows only http(s) | XSS protection | Pass |
| 36 | Phone, email, date, and time validators | Input validation | Pass |
| 37 | Password policy | Security | Pass |
| 38 | Service filter returns only facilities that offer the service | Service filtering | Pass |
| 39 | The availability parameter widens what counts as offering | Service filtering | Pass |
| 40 | "Pending verification" is never accepted as a public availability | Information accuracy | Pass |
| 41 | Text search matches service names only for offered services | Search | Pass |
| 42 | Category filter matches primary and additional categories | Search | Pass |
| 43 | Multiple filters combine with AND; `bbox` filters by location | Search | Pass |
| 44 | Open/closed status honours holiday closures and special schedules for today | Schedules | Pass |
| 45 | No emoji remain in any public or admin HTML, JS, or CSS file; every facility category has a Lucide icon mapping | UI consistency | Pass |
| 46 | Every page loads Nunito (weights 400–800) as its only web font; all CSS text uses the font variable | Typography | Pass |
| 47 | The PSGC list has the 72 barangays of Lipa City with unique codes | Data integrity | Pass |
| 48 | Every seeded coordinate lies inside the Lipa City boundary | Data integrity | Pass |
| 49 | Seeded coordinates come only from OpenStreetMap and are never marked verified | Information accuracy | Pass |
| 50 | Seeded services are all pending verification | Information accuracy | Pass |
| 51 | Seed categories and services exist in the reference data migration | Relationships | Pass |
| 52 | No duplicate OpenStreetMap elements in the seed | Duplicate prevention | Pass |

## Database migration tests

| Check | Result |
|---|---|
| Migration 004 rehearsed on a copy of the database, then its rollback (`004_down.sql`) | Pass: 003 structure and data restored |
| Automatic backup before the destructive migration 004 | Pass: `backups/lipeno-healthconnect-20261127-1345.dump` |
| Migration 007 applied → rolled back (`007_down.sql`) → re-applied | Pass: names switched both ways |
| PostGIS 3.7.0 bundle (download.osgeo.org) checksum | Pass: MD5 `0d926316e6be204ae1f3ddc0ef5a67ec` matched the published file |
| `dev-db.ps1 postgis` (private `.pgsql` copy, `CREATE EXTENSION postgis` as superuser) | Pass: `postgis_full_version()` reports PostGIS 3.7.0, GEOS 3.15.0, PROJ 9.8.1. PostgreSQL's newer OpenSSL, curl, and zlib DLLs were kept |
| Fresh install: all migrations on an empty temporary database, PostGIS installed but not enabled | Pass: 001–004, 006, 007 applied, and 005 skipped with the exact `CREATE EXTENSION postgis;` instruction. After a superuser enabled PostGIS, the next run applied 005 (33 tables, 23 categories, 42 services). The temporary database was dropped |
| The application role cannot enable an untrusted extension (why the runner change was needed) | Confirmed: `permission denied to create extension "postgis_raster"` for `lipeno_app` (inside a rolled-back transaction) |
| Migration 005 applied (backup `lipeno-healthconnect-20261128-0140.dump` first) | Pass: 102/102 generated points, city and 32 barangay geographies, 3 GiST indexes |
| Generated point follows coordinate updates | Pass |
| PostGIS vs portable engine on all 102 located facilities | Pass: inside-boundary and barangay identical 102/102. Distances differ by at most 0.5% (spheroid vs sphere) |
| Nearby query plan | Pass: index scan on `facility_locations_geographic_point_gix` |
| Migration 005 rolled back (`005_down.sql`) → re-applied | Pass |
| Backup with PostGIS columns (`pg_dump`) | Pass: `lipeno-healthconnect-20261128-0143.dump` |
| Every foreign key has a supporting index (catalog query) | Pass: none missing |

## Manual browser tests (2026-11-28)

Built-in browser, desktop pane (about 800–1024 px) and phone emulation (375 × 812). Temporary test accounts
(`…@example.test`) and the facility "ZZ Test Coordinate Clinic" were created for these tests and **deleted afterwards**.

### Administrator: coordinates and facility editor
| Scenario | Expected | Result |
|---|---|---|
| Sign in with a command-line temporary password | Forced "Set a new password", then the dashboard | Pass |
| Dashboard | Live totals including registered users, administrator accounts, and pending access requests | Pass |
| All 19 admin screens (dashboard, facilities, verification tabs, coordinates and issue filters, five catalogs, users, administrators, access requests, import/export, activity log, settings, account) | Load without errors | Pass |
| Paste "13.941234, 121.162345" | Marker placed, source *Pasted*, "Inside the Lipa City boundary · within Poblacion Barangay 5", barangay filled | Pass |
| Type swapped values (121.162345 / 13.941234) | "Latitude and longitude appear to be swapped" with a one-click swap | Pass |
| Click the map / drag the marker | Coordinates update (6 decimals), source *Selected on the map* | Pass |
| Device GPS (stubbed reading, ±12.3 m) | Coordinates, source *Device GPS*, accuracy field filled, accuracy message | Pass |
| Address search "SM City Lipa" (Nominatim through the server) | Two suggestions inside Lipa, "Use" places the marker and asks to adjust it to the building | Pass |
| Point 4 m from an existing facility | Overlap warning and possible-duplicate list | Pass |
| Manila coordinates / text "abc" / one value missing | "Outside the Lipa City area" / "must be valid numbers" / "Enter both latitude and longitude" | Pass, after a fix (non-numeric text and half-filled pairs left the previous message on screen) |
| Paste only 4 decimal places | Warning "precise to about 11 m … use at least 6 decimal places" | Pass (added during testing) |
| Save a draft with alternate names, an additional category, a contact, Mon–Fri hours, a holiday exception, and a service | Saved; all values read back | Pass. The barangay now follows the marker when it was filled in automatically (fixed during testing) |
| Super Administrator verifies the location (side panel) | Location *Verified*, by and when recorded, history row | Pass |
| Move a verified point and save without confirming | Back to *Pending verification*, with an explanation | Pass |
| Move it and tick "I confirm these exact coordinates were verified" | Stays *Verified* | Pass |
| Verify & publish without ownership or operational status | Refused with the missing items listed | Pass |
| Public preview | Shows only verified public services and the holiday exception | Pass |
| Publish after completing the record | Published; visible on the map, in the directory, and on the facility page | Pass |

### Accounts and roles
| Scenario | Expected | Result |
|---|---|---|
| Register (show/hide password, strength meter, barangay, terms) | "Check your email" page | Pass |
| Sign in before verifying | Refused: verify your email first | Pass |
| Open the verification link from the mail outbox | "Email verified"; the token is removed from the address bar | Pass |
| Sign in with "remember me" and `next` | Returned to the facility page; session cookie is HttpOnly (not readable by scripts) | Pass |
| Save a facility, open Saved and Profile | Saved list, map, and profile overview with the saved count | Pass |
| Request administrative access from the profile | Pending request shown | Pass |
| Super Administrator approves (requested facility pre-selected) | Toast, badge cleared, user notified by email | Pass |
| Sign in as the new Administrator | Only the assigned facility listed; People/Settings/Logs hidden; users and settings API return 403; coordinate status locked; no publish actions | Pass |
| Administrator edits hours notes of a published record | Saved and stays published (identity and location edits would send it back for verification) | Pass |
| A stale page with the previous user's session | Write refused ("Security token missing or expired") | Pass (correct CSRF behaviour) |
| Map account menu, sign out | Menu items for the role; signed out | Pass |
| Sign-in link on the sign-in and reset pages | Keeps the original destination; never copies a reset token into the link | Pass, after a fix |

### Public pages
| Scenario | Expected | Result |
|---|---|---|
| Home, map, directory, services, facility page | Load, with counts that include additional categories | Pass |
| Holiday exception covering today | "Closed today · ZZ test holiday" on the facility page, map popup, and detail panel | Pass, after a fix (the indicator ignored schedule exceptions) |
| Map deep link `map.html?facility=LHC-…` | Facility opened and focused | Pass |
| Windows 10 emoji | X-ray and TB-DOTS icons rendered as empty boxes | **Fixed** by migration 006 |
| Phone width (375 px): home, directory, facility, services, profile, map, admin editor | No horizontal scrolling | Pass, after fixing the editor (the fieldset's minimum width and the date/time rows overflowed by 11 px) |

## Manual browser tests (2026-11-29): icons, font, Admin Demo, admin modules

| Scenario | Expected | Result |
|---|---|---|
| Home and map pages | Poppins loaded (`document.fonts.check`), Lucide SVG icons in buttons, filters, and floating map controls, no console errors | Pass (45 icons on the home page, 0 placeholders left) |
| Admin sign-in page | "Admin Demo: Super Administrator" and "Admin Demo: Administrator" shown only when the demo database is ready | Pass |
| Start the demo | Dashboard with Demo Mode badge and banner (Reset demo data, Exit demo), 12 sample facilities | Pass |
| Dashboard | Active/inactive/archived tiles, recently added facilities, recent administrative activity | Pass |
| Facility editor (demo) | Map click updates latitude/longitude (6 decimals, source "Selected on the map"); typing coordinates moves the marker; boundary and barangay message; no emoji in the page | Pass |
| Facility categories | Lucide icons in the table; icon field with live preview and suggestions | Pass |
| Delete a facility (demo) | Archive, then "Delete permanently": a wrong confirmation is refused with an explanation, the correct facility ID deletes it, and the list of archived records opens | Pass |
| Reset demo data | Confirmation, then "Demo data restored: 12 sample facilities, 4 demo accounts" | Pass |
| Public map in the demo session | Demo Mode banner, 8 published demo facilities with Lucide category markers | Pass |
| Real database after all demo actions | 138 facilities, 0 published, no "Demo" rows, accounts unchanged | Pass |
| Phone width (375 px) | Admin dashboard with demo banner, no horizontal scrolling | Pass. The stat tiles were then set to two per row on phones |

## Manual browser tests (2026-11-29, second round): minimalist redesign

| Scenario | Expected | Result |
|---|---|---|
| Typography | Nunito loaded (`document.fonts.check('800 16px Nunito')`) and computed on the body; headings 800, section titles 700, buttons and menus 600 | Pass |
| Admin shell, light and dark themes | Teal sidebar with the requested items and a More group, header with page title, search, notifications, and profile menu; stat cards, quick actions, and recent tables | Pass |
| Notifications | Dot shown when items need attention; dropdown lists them with links; profile menu closes the other menu; outside click closes both | Pass |
| Header search "Hospital" | Opens the facility list filtered by the search | Pass |
| Facility row actions | View, Edit, Archive, Delete (Restore on archived rows), each labelled with the facility name | Pass |
| Archive from the list (demo) | Dialog titled with the facility name; after confirming, public facilities and GIS markers drop from 8 to 7 | Pass |
| Archived Facilities page | Lists only archived records | Pass, after a fix (the page first showed active records because its fixed filter was not sent with the first request) |
| Restore | Confirmation naming the facility; restored as Published; public facilities and markers back to 8 | Pass |
| Delete dialog | Named dialog with typed ID; Cancel closes it without changes | Pass |
| Quick view | Modal with category, ownership, address, coordinates, services, and "Show on public map" | Pass |
| Activity logs | Columns Date & time, Admin, Action type, Facility / record, Details; filter by type | Pass |
| Phone (375 px) | Drawer sidebar with scrim, header search on its own row, two-column stat cards, no horizontal scrolling | Pass, after fixes (brand text hidden in the drawer; date column hidden in compact tables) |
| Public facility page | Nunito and refined buttons, Demo Mode banner in the demo session | Pass |

## Security fixes found during testing

* **Open redirect:** the sign-in page's client-side `next` check accepted `/\example.com`, which browsers treat as
  `//example.com`. It now uses the same strict pattern as the server.
* **Token in a link:** on the reset-password page, the header's sign-in link copied the page address, including the
  one-time token, into its `next` parameter. Sign-in and registration pages no longer do this.

## Not tested / limitations of this test run

* **Real device GPS**: the browser pane has no location, so the GPS reading was stubbed. The code path is the standard
  `navigator.geolocation` API with accuracy reporting.
* **Real email delivery**: no SMTP server is configured. Messages were written to `storage/mail-outbox/` and their links
  opened from there.
* **Image upload in the browser** (no file picker in the test browser). Server-side type and signature checks are
  covered by code review.
* **Performance** with thousands of facilities: the data set is 138 records. Clustering and server-side pagination are in place.
* **Cross-browser** testing on Safari and Firefox, and on real phones.

## Suggested acceptance testing (ISO/IEC 25010)

Use these after verifying real records with the City Health Office:

1. **Functional suitability**: for 10 services, compare the facilities the system returns with the CHO's verified list.
2. **Coordinate accuracy**: for a sample of published facilities, compare the stored point with an on-site GPS reading
   (target ≤ 20 m; record the device accuracy in the editor).
3. **Usability**: task-based tests with residents ("find the nearest facility offering anti-rabies vaccination and get
   walking directions"), measuring success rate and time, plus a SUS questionnaire.
4. **Performance efficiency**: page load under 3 s on mobile data; filter response under 200 ms.
5. **Security**: confirm role restrictions with a Administrator account, account lockout after 5 failed
   sign-ins, email verification, and that no medical or patient data is collected.
