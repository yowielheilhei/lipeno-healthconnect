# API reference

Base URL: `{API_PUBLIC_URL}/api`, for example `http://localhost:3000/api` in development or
`https://api.healthconnect.example.com/api` in production. The API is the shared BACKEND used by both separately
hosted frontends (PUBLIC_WEBSITE and ADMIN); see [Cross-origin access](#cross-origin-access) below. Requests and responses are JSON unless noted. Errors look like
`{ "error": "message", "details": … }` with an HTTP status of 400 (validation), 401 (not signed in), 403 (role or CSRF),
404, 409 (duplicate or conflict), 423 (account locked), or 429 (rate limited).

**CSRF:** every `POST`, `PUT`, `PATCH`, and `DELETE` must send the header `X-CSRF-Token: <token>`. Get the token from
`GET /auth/csrf`, `GET /auth/session`, `GET /auth/me`, or the sign-in response. A new token is issued at sign-in
(the session ID is regenerated).

**Rate limits:** 300 API requests per minute per address. Sign-in: 20 per 15 minutes. Registration: 10 per hour.
Email-sending endpoints (verification, password reset, email change, invitation acceptance): 10 per 15 minutes.

### Cross-origin access

The public website, the admin dashboard, and this API are hosted separately (for example `healthconnect.example.com`,
`admin.healthconnect.example.com`, and `api.healthconnect.example.com`).

* **CORS.** Only origins listed in `CORS_ORIGINS` (default: `PUBLIC_WEBSITE_URL` and `ADMIN_URL`) get
  `Access-Control-Allow-Origin` (the exact origin, never `*`) and `Access-Control-Allow-Credentials: true`. Preflights
  allow `GET, POST, PUT, PATCH, DELETE` and the headers `Accept, Content-Type, X-CSRF-Token`. `Content-Disposition` is
  exposed for exports. A state-changing request whose `Origin` is any other site (or `null`) is refused with 403 before
  it reaches a route.
* **Session cookie.** `lhc.sid` is HttpOnly, belongs to the API host, uses `SameSite=COOKIE_SAMESITE` (default
  `strict`; works when all three apps share one registrable domain), and is Secure in production. Use
  `COOKIE_SAMESITE=none` only when the apps are on unrelated domains (HTTPS required).
* **Browser calls** must use `credentials: 'include'`. Both frontends read the API address from their own `env.js`
  (`API_URL`).
* **Redirects** in responses (`/auth/login`, `/auth/accept-invite`, `/demo/login`) are absolute `ADMIN_URL` addresses
  for administrators, or a path on the public website for residents.
* **Images** are returned as absolute URLs (`{API_PUBLIC_URL}/uploads/<file>`) served with
  `Cross-Origin-Resource-Policy: cross-origin`, so both frontends can display them.
* **No pages.** `GET /` returns a small JSON description; the API serves no HTML.

---

## 1. Public (no account)

Only **published** facilities are returned. A service appears only when its assignment is **verified** and its
availability is Offered, Scheduled, Temporarily unavailable, or Referral only. *Pending verification* and *Not offered*
are never exposed.

| Method | Path | Description |
|---|---|---|
| GET | `/health` | Liveness and database check |
| GET | `/public/meta` | Facility categories (with published counts, counting additional categories), ownership types, service categories with services (keywords and verified-provider counts), barangays, health districts, public availability statuses, operational statuses, sources used by published records, public settings (`registrationEnabled`, `publicNotice`, `siteContactEmail`), `staleAfterDays`, totals |
| GET | `/public/facilities` | Published facilities. Without `page`, returns the full compact list (used by the map): `{ count, facilities }`. With `page`, returns `{ count, total, page, pageSize, pages, facilities }` |
| GET | `/public/facilities/:code` | Full profile of one published facility, e.g. `/public/facilities/LHC-00007` |
| GET | `/public/gis/markers` | Published facilities as a GeoJSON FeatureCollection (same filters as `/public/facilities`) |
| GET | `/public/gis/nearby?lat=&lng=` | Published facilities within a radius (PostGIS ST_DWithin on geography), nearest first, with ST_Distance in metres on the WGS 84 spheroid. `service` accepts several codes (all required). The point is not stored or logged. Optional: `radius_km` (0.1–50, default 5), `limit` (1–100, default 20), `category` (codes), `service` (code). The point is used for the query only and is never stored |
| GET | `/public/gis/boundary` | Lipa City study-area boundary (GeoJSON) with `area_km2`; optional `simplify` (0–50 m) |
| GET | `/public/gis/barangays` | Barangay boundaries that exist (GeoJSON, with a coverage note in `metadata`). Optional `simplify` (0–50 m, ST_SimplifyPreserveTopology in EPSG:32651). Properties include `area_km2` (ST_Transform → UTM 51N), `facility_count`, and `label_point` (ST_PointOnSurface) |
| GET | `/public/gis/districts` | Health district polygons (ST_Union of assigned barangay boundaries); `metadata.available` is false until districts are assigned. Optional `simplify` |
| GET | `/public/gis/layers` | External WMS / WMTS / XYZ overlays enabled by Super Administrators (`layer_type`, `url`, `layer_names`, `attribution`, zoom range, opacity) |

**Filters for `/public/facilities` and `/public/gis/markers`:** `q` (text: name, alternate names, categories, address,
district, ownership, offered services), `category` (codes, comma-separated, matching primary *or* additional categories),
`ownership` (`public,private`), `service` (codes, all must match), `availability` (statuses that count as offering,
default `offered,scheduled`), `barangay` (id), `district` (code), `operational`, `bbox` (`minLng,minLat,maxLng,maxLat`),
`sort` (`name`, `category`, `updated`), `page`, `pageSize` (≤ 100).

```
GET /api/public/facilities?service=ct_scan
GET /api/public/gis/nearby?lat=13.9411&lng=121.1631&radius_km=3&service=xray
```

List entries include `scheduleExceptions` (current and upcoming holiday closures or special hours) so that the
"Open now" indicator can account for them.

---

## 2. Accounts (`/auth`)

| Method | Path | Auth | Body | Description |
|---|---|---|---|---|
| GET | `/auth/csrf` | – | | `{ csrfToken }` |
| GET | `/auth/session` | – | | `{ user \| null, csrfToken, registrationEnabled, publicNotice, demo, demoEnabled }`, used by every page header |
| POST | `/auth/register` | – | `{ first_name, last_name, email, password, confirm_password, barangay_id?, accept_terms }` | Creates a **Regular User** (never an administrator). With email verification on (the default), the account stays *pending verification* until the link is opened. 409 if the email is taken |
| POST | `/auth/verify-email` | – | `{ token }` | Confirms a registration or an email change. Tokens are single-use and stored only as SHA-256 hashes |
| POST | `/auth/resend-verification` | – | `{ email }` | Generic response (does not reveal whether the address exists) |
| POST | `/auth/login` | – | `{ email, password, remember?, next? }` | Email or username. Returns `{ csrfToken, roles, isAdmin, mustChangePassword, redirect }`: administrators go to `ADMIN_URL` (the separate ADMIN app), residents to the safe `next` path or `/profile.html` on the public website. "Remember me" keeps residents signed in for `REMEMBER_ME_DAYS`; administrator sessions always expire after `SESSION_TTL_MINUTES` of inactivity. After 5 wrong passwords the account locks for 15 minutes. Unverified, suspended, and invited accounts get a 403 with an explanation, but only after the correct password |
| POST | `/auth/logout` | session | | Ends the session |
| POST | `/auth/forgot-password` | – | `{ email }` | Generic response. Sends a reset link valid for 1 hour |
| POST | `/auth/reset-password` | – | `{ token, password, confirm_password }` | Sets the password, signs out every session, and marks the email verified |
| GET | `/auth/invitation?token=` | – | | Shows who an administrator invitation is for |
| POST | `/auth/accept-invite` | – | `{ token, password, confirm_password }` | Activates an invited administrator account (link valid for 7 days) |
| GET | `/auth/me` | session | | Current user, roles, assigned facilities, number of saved facilities, pending access request |
| PUT | `/auth/profile` | session | `{ first_name, last_name, barangay_id? }` | |
| POST | `/auth/change-password` | session | `{ current_password, new_password, confirm_password }` | Signs out other sessions and sends a notification email |
| POST | `/auth/change-email` | session | `{ new_email, password }` | Sends a confirmation link to the new address. The old address keeps working until the link is opened |
| DELETE | `/auth/account` | resident | `{ password, confirm: "DELETE" }` | Deletes the account, profile, saved facilities, tokens, and requests, and removes personal data from the user's log entries. Administrators are archived by a Super Administrator instead |
| GET | `/auth/favorites` | session | | Saved facilities that are still published |
| PUT | `/auth/favorites/:code` | session | | Save (at most 500) |
| DELETE | `/auth/favorites/:code` | session | | Remove |
| POST | `/auth/favorites/merge` | session | `{ codes: [...] }` | Moves facilities saved on this device before signing in into the account |
| GET | `/auth/access-requests` | session | | The user's own requests for administrative access |
| POST | `/auth/access-requests` | resident | `{ organization, position_title, reason, facility_name?, facility_code? }` | One pending request per user. A Super Administrator approves or rejects it |
| POST | `/auth/access-requests/:id/cancel` | session | | Cancels a pending request |

**Password policy:** 10–128 characters with letters and digits. It must not contain the username or the part of the
email address before `@`, and must not be an obvious pattern ("password", "123456", "qwerty", one repeated character).
Passwords are hashed with bcrypt (cost 12).

---

## 2a. Admin Demo (`/demo`)

Available when `DEMO_DATABASE_URL` points to a prepared demo database (`npm run demo:setup`). A demo session runs
**every** request against the demo database, so it cannot read or change real records, and emails are never sent.

| Method | Path | Auth | Body | Description |
|---|---|---|---|---|
| GET | `/demo/status` | – | | `{ enabled, ready, active }` |
| POST | `/demo/login` | – (CSRF) | `{ role: "super" \| "admin" }` | Passwordless sign-in as the demo Super Administrator or demo Administrator. The session ID is regenerated, and the session lasts 2 hours. Returns `{ csrfToken, redirect }` |
| POST | `/demo/reset` | demo session, administrator | | Rebuilds the demo data (fictional facilities, demo accounts, reference lists copied from the real database). 403 for non-demo sessions |
| POST | `/auth/logout` | demo session | | Leaves the demo |

`/auth/me` includes `demo: true` for demo sessions.

## 3. Administration (`/admin`, administrators only)

Every route requires a signed-in **Super Administrator** or **Administrator** and a CSRF token on
writes. Routes marked *super* return 403 for Administrators. "Assigned" means the facility is assigned to
the Administrator (`administrator_facilities`) or was created by them.

### Dashboard
| Method | Path | Role | Description |
|---|---|---|---|
| GET | `/admin/dashboard` | any | Totals (facilities, public/private, active/inactive/archived, categories, services, mapped barangays, per publication status, unlocated, location status, registered users, administrator accounts, pending access requests), breakdowns, `recent` (updated), `recentlyAdded`, and `recentActivity` (all activity for Super Administrators, own actions for Administrators), `service_categories`, all from live records |
| GET | `/admin/dashboard/notifications` | any | Items needing attention for the header bell: facilities waiting for verification, access requests (super), facilities needing an update, locations to correct, facilities without coordinates (Administrators: only their facilities) |

### Facilities
| Method | Path | Role | Description |
|---|---|---|---|
| GET | `/admin/facilities` | any | List. Query: `q, status (draft…archived, active, all), category, ownership (id or none), barangay (id or none), location (missing, pending_verification, verified, requires_correction), operational, services_pending=1, stale=1, mine=1/0, sort (name, updated, verified, code, status), page, pageSize`. Administrators get their own records by default (`mine=0` lists all records, read-only) |
| POST | `/admin/facilities` | any | Create (body below). New records start as **Draft** (or Pending verification with `submit_for_verification`, which requires coordinates). 409 with `details.duplicates` unless `ignore_duplicates: true`. Returns the record plus `notices` |
| GET | `/admin/facilities/:id` | any | Full record: `publicationStatus`, `locationMeta`, history, assigned administrators, `canEdit`, nearby `overlaps` |
| PUT | `/admin/facilities/:id` | super or assigned | Update. If a Administrator changes the name, category, ownership, coordinates, or barangay of a reviewed record, it returns to Pending verification. A published record that stops meeting the publication rules becomes Unpublished. Returns `notices` |
| PUT | `/admin/facilities/:id/services` | super or assigned | Replace the service assignments only |
| POST | `/admin/facilities/:id/services/verify` | super or assigned | `{ service_ids? }`: marks the assignments that have an availability status as verified today |
| POST | `/admin/facilities/:id/location/verify` | super | `{ notes?, source_id?, shared_location_confirmed? }`: verifies the current coordinates |
| POST | `/admin/facilities/:id/location/request-correction` | super | `{ notes }` (required): marks the location *Requires correction* |
| POST | `/admin/facilities/:id/workflow` | see table | `{ action, remarks?, source_id?, verified_on?, confirm_location? }` |
| POST | `/admin/facilities/bulk-workflow` | super | `{ ids: [...], action, … }`. Also accepts `verify_location`. Returns per-record results |
| PUT | `/admin/facilities/:id/assignments` | super | `{ user_ids: [...] }` |
| POST | `/admin/facilities/check-duplicates` | any | `{ name, latitude?, longitude?, barangay_id?, exclude_id? }` |
| DELETE | `/admin/facilities/:id` | super | `{ confirm_code: "LHC-…" }`: permanently deletes the facility (any status) and its child records; 400 if the code does not match. Logged as `facility.delete` with the facility name |
| POST | `/admin/facilities/:id/images` | super or assigned | multipart `image` (JPG, PNG, or WebP; file signature checked; at most 10 per facility), `caption`, `credit`, `is_primary` |
| PATCH | `/admin/facilities/:id/images/:imageId` | super or assigned | `{ is_primary?, caption?, credit? }` |
| DELETE | `/admin/facilities/:id/images/:imageId` | super or assigned | |

**Facility body**

```json
{
  "name": "…", "alternate_names": ["…"], "primary_category_id": 4, "additional_category_ids": [1],
  "ownership_type_id": 2, "managing_institution": "…", "description": "…", "additional_info": "…",

  "address_line": "…", "barangay_id": 12, "district_id": null, "city": "Lipa City", "province": "Batangas",
  "latitude": 13.941234, "longitude": 121.162345,
  "coordinate_source": "manual_entry|map_selection|geocoding|gps_capture|pasted|openstreetmap|csv_import|field_validation|official_record",
  "gps_accuracy_meters": 8.5, "location_source_id": 3, "location_notes": "…",
  "location_status": "pending_verification|verified|requires_correction",
  "verify_location_confirmed": false, "shared_location_confirmed": false,

  "is_24_hours": false, "hours_notes": "…",
  "hours": [{ "day": 1, "opens": "08:00", "closes": "17:00", "notes": "…" }],
  "schedule_exceptions": [{ "start_date": "2026-12-25", "end_date": "2026-12-25", "closed": true, "description": "Christmas Day" }],
  "contacts": [{ "type": "landline|mobile|hotline|fax|email|website|facebook|other_social", "value": "…", "label": "…", "is_primary": true, "source_id": null }],
  "services": [{ "service_id": 5, "status": "offered|scheduled|temporarily_unavailable|referral_only|not_offered|pending_verification",
                 "verification_status": "pending_verification|verified|requires_correction",
                 "schedule": "…", "notes": "…", "last_verified_at": "2026-11-27", "source_id": 3 }],
  "service_availability_notes": "…", "access_restrictions": "…",
  "operational_status": "operational|temporarily_closed|permanently_closed|unknown",
  "primary_source_id": 3, "source_reference": "…", "verification_notes": "…",
  "submit_for_verification": false, "ignore_duplicates": false
}
```

* `coordinates: "13.941234, 121.162345"` may replace `latitude` and `longitude` (pasted pairs, `°`/N/E letters, and
  Google Maps `@lat,lng` URLs are understood).
* Coordinates are WGS 84 (EPSG:4326) decimal degrees, stored to 6 decimal places (about 0.1 m). They must lie inside
  the Lipa City boundary. Points up to 200 m outside it are accepted with a warning, and swapped values are detected.
  When `barangay_id` is empty, the barangay is filled in from the barangay polygon that contains the point.
* `location_status`, `verify_location_confirmed`, and `shared_location_confirmed` take effect only for Super
  Administrators. Moving a verified point resets it to *Pending verification* unless `verify_location_confirmed` is true.
* `day`: 0 = Sunday … 6 = Saturday. A closing time earlier than the opening time means past midnight.
* A service cannot be *verified* while its availability is *Pending verification*. Only Super Administrators can set
  *Requires correction*.

**Workflow actions**

| Action | From | To | Who |
|---|---|---|---|
| `submit` | draft, requires_update, unpublished | pending_verification | super or assigned (needs coordinates) |
| `return_to_draft` | pending_verification | draft | super or assigned |
| `verify` | pending_verification, requires_update | verified | super |
| `publish` | verified, unpublished | published | super. Needs a **verified location**, ownership, a verification date, and operational status *Operational* or *Temporarily closed* (also enforced by a database trigger) |
| `verify_publish` | pending_verification, requires_update | published | super (both steps in one transaction) |
| `unpublish` | published | unpublished | super |
| `request_update` | pending_verification, verified, published, unpublished | requires_update | super (remarks required) |
| `archive` | any active state | archived | super, or an Administrator for an assigned facility. Hidden from the public map, markers, search, and filters; services and history are kept |
| `restore` | archived | the status before archiving (published only if it still meets the publication rules, otherwise unpublished; draft without coordinates) | super, or an Administrator for an assigned facility |

### Services (service-centred assignment)
| Method | Path | Role | Description |
|---|---|---|---|
| GET | `/admin/services/:id/facilities` | any | Facilities that have this service, with availability and verification |
| POST | `/admin/services/:id/assign` | any (only assigned facilities for Administrators) | `{ facility_ids: [...], availability_status, verification_status?, service_schedule?, service_notes?, source_id? }` |
| DELETE | `/admin/services/:id/facilities/:facilityId` | super or assigned | Remove the assignment |

### Geographic tools
| Method | Path | Role | Description |
|---|---|---|---|
| POST | `/admin/gis/validate` | any | `{ latitude, longitude }` or `{ coordinates }`, plus `exclude_id?, name?`. Returns `{ valid, reason?, suggestion? (swapped), inside, outsideMeters, warning, barangay, overlaps, duplicates, engine }` |
| GET | `/admin/gis/geocode?q=` | any | Address search through OpenStreetMap Nominatim, limited to the Lipa City area (1 request per second, cached for 24 hours). Results are suggestions, never verified locations |
| GET | `/admin/gis/locations?issue=` | any | Coordinate review queue. `issue`: `missing, pending, requires_correction, outside_boundary, overlap, low_gps_accuracy, verified` |
| PUT | `/admin/gis/city-boundary` | super | multipart `file` (GeoJSON Polygon/MultiPolygon) or `geojson`, plus `source` (required), `name?, license?, retrieved_on?`: replaces the study-area boundary |

### Catalog (reference data)
Icons of facility categories, service categories, and services are **Lucide icon names** (lucide.dev/icons, for
example `hospital`, `flask-conical`), validated as `^[a-z0-9]+(-[a-z0-9]+)*$`. Emoji are rejected.

`:entity` is one of `facility-categories`, `ownership-types`, `service-categories`, `services`, `barangays`,
`districts`, `sources`.

| Method | Path | Role |
|---|---|---|
| GET | `/admin/catalog/:entity[?archived=1]` | any |
| POST | `/admin/catalog/:entity` | super (Administrators may add `sources`) |
| PUT | `/admin/catalog/:entity/:id` | super. Services accept `synonyms` (search keywords) and `service_status` (`active`, `inactive`) |
| DELETE | `/admin/catalog/:entity/:id` | super. Archives the entry, and is refused while the entry is still in use |
| POST | `/admin/catalog/:entity/:id/restore` | super |
| PUT | `/admin/catalog/barangays/:id/boundary` | super: multipart `file` (GeoJSON) plus `source` |

### Users and administrators (super only)
| Method | Path | Description |
|---|---|---|
| GET | `/admin/users?type=administrators\|registered\|all&status=&q=&page=` | Accounts with roles, assigned facilities, and saved-facility counts |
| GET | `/admin/users/access-requests?status=pending\|approved\|rejected\|cancelled\|all` | Requests for administrative access |
| POST | `/admin/users/access-requests/:id/approve` | `{ facility_ids?, notes? }`: grants Administrator and assigns facilities (defaults to the requested facility). The user is notified by email |
| POST | `/admin/users/access-requests/:id/reject` | `{ notes }` (required) |
| POST | `/admin/users` | `{ first_name, last_name, email, username?, position_title?, organization?, roles: [...], facility_ids?, password? }`. Without a password, a temporary one is returned once and must be changed at first sign-in |
| POST | `/admin/users/invite` | Same fields without a password: emails a set-password link (valid for 7 days). Administrator roles only |
| POST | `/admin/users/:id/resend-invite` | |
| PUT | `/admin/users/:id` | Profile, `roles`, `account_status` (`active`, `suspended`), `facility_ids`. The last active Super Administrator cannot be demoted or suspended |
| POST | `/admin/users/:id/reset-password` | Returns a new temporary password |
| POST | `/admin/users/:id/send-reset` | Emails a password-reset link |
| POST | `/admin/users/:id/resend-verification` | Emails a new verification link to an unverified registered user |
| DELETE | `/admin/users/:id` | Administrators are **archived** (audit trail kept). Registered users are **deleted** with their personal data |

### Settings and activity log (super only)
| Method | Path | Description |
|---|---|---|
| GET | `/admin/settings` | Settings (`registration_enabled`, `require_email_verification`, `stale_after_days`, `location_overlap_meters`, `site_contact_email`, `public_notice`, `show_admin_names_publicly`) plus system information (mail transport, spatial engine, applied migrations) |
| PUT | `/admin/settings` | `{ key: value, … }` (validated per key) |
| GET | `/admin/logs?q=&type=&action=&user=&entity_type=&entity_id=&from=&to=&page=` | Activity log (any administrator; Administrators get only their own actions). Each item has `actor` (admin name), `action_type` (add, edit, archive, restore, delete, other), `entity_name` (facility name, kept after deletion), `summary`, `created_at`. `q` searches admin, facility, and summary |

### Import and export
| Method | Path | Role | Description |
|---|---|---|---|
| GET | `/admin/transfer/export/facilities.csv?status=published\|all\|<status>` | any | CSV (protected against spreadsheet formula injection) |
| GET | `/admin/transfer/export/facilities.geojson?status=…` | any | GeoJSON FeatureCollection (records with coordinates) |
| GET | `/admin/transfer/export/services.csv` | any | Facility ↔ service assignments with verification status |
| GET | `/admin/transfer/import/template.csv` | any | Empty template with every import column |
| POST | `/admin/transfer/import/preview` | super | multipart `file` (CSV ≤ 2 MB, ≤ 2,000 rows) → per-row action, errors, warnings, duplicates |
| POST | `/admin/transfer/import/commit` | super | `{ token, include_duplicates, submit_for_verification }`. Imported records are drafts (or pending verification). New or changed coordinates are always *Pending verification*, with source `csv_import` unless the row names another `coordinate_source` |
| GET | `/admin/transfer/backup.json` | super | Logical data export (no password hashes or tokens) |

CSV columns: `facility_code, name, alternate_names, category_code, additional_categories, ownership_code,
managing_institution, description, additional_info, street_address, barangay_psgc, barangay_name, health_district_code,
city, province, latitude, longitude, coordinate_source, location_status, gps_accuracy_meters, operational_status,
publication_status, is_24_hours, operating_hours, hours_notes, phones, emails, website, facebook, services,
access_restrictions, service_availability_notes, primary_source, source_reference, last_verified_at, updated_at`.
Import ignores `publication_status`, `updated_at`, `barangay_name`, `location_status`, and `last_verified_at`.
`services` is written `code:status|code:status`, and `operating_hours` is written `Mon 08:00-17:00; Sat 08:00-12:00`.

---

## 5. OGC API - Features (`/ogc`, public)

Read-only access to published facilities and administrative boundaries in CRS84 (WGS 84 longitude, latitude),
implementing OGC API - Features - Part 1: Core with the GeoJSON encoding (self-declared, not CITE-certified). Details,
parameters, and the conformance checklist: [GIS.md](GIS.md#51-ogc-api---features-apiogc).

| Method | Path | Description |
|---|---|---|
| GET | `/ogc` | Landing page |
| GET | `/ogc/api` | OpenAPI 3.0 definition |
| GET | `/ogc/conformance` | Conformance classes |
| GET | `/ogc/collections` | `facilities`, `barangays`, `city-boundary`, `health-districts` with extents |
| GET | `/ogc/collections/{id}` | One collection |
| GET | `/ogc/collections/{id}/items` | `limit` (1–1000), `offset`, `bbox`, `datetime`, `f`; facilities also `category`, `ownership`, `barangay`, `district`, `service`; barangays `district` |
| GET | `/ogc/collections/{id}/items/{featureId}` | One feature (facility code, PSGC code, district code) |

Errors: `{ "code": "InvalidParameterValue" | "NotFound", "description": "…" }` with 400 or 404.

## 6. GIS administration

| Method | Path | Role | Description |
|---|---|---|---|
| GET | `/admin/gis/layers` | any | External map layers, including archived |
| POST | `/admin/gis/layers` | super | `{ code, title, layer_type: wms\|wmts\|xyz, url (https), layer_names (WMS), styles?, image_format?, transparent?, opacity?, min_zoom?, max_zoom?, attribution, license?, is_enabled?, default_visible?, sort_order? }`. XYZ templates need `{z}{x}{y}`, WMTS `{TileMatrix}{TileRow}{TileCol}`; WMS URLs must not contain GetMap parameters. Logged |
| PUT | `/admin/gis/layers/:id` | super | Same body |
| POST | `/admin/gis/layers/:id/archive` · `/restore` | super | Hide from / return to the public map. Logged |
| POST | `/admin/transfer/import/preview` | super | multipart `file`: CSV, or **GeoJSON** (`.geojson`/`.json`, RFC 7946 Point features in WGS 84; other CRSs, non-points, reversed or out-of-range coordinates rejected per feature; every point checked against the city boundary). Response adds `format` and `rowLabel` |
| GET | `/admin/transfer/export/facilities.geojson` | any | RFC 7946 FeatureCollection with `bbox` and feature `id`s, no account data |