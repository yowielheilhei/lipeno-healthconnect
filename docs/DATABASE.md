# Database

PostgreSQL 13 or newer (developed on 18.6) with PostGIS (developed on 3.7.0), normalized to third normal form. No field holds a list of services,
categories, names, keywords, or contact numbers: each of those has its own table. Diagrams: [ERD.md](ERD.md).
The changes that repaired the original schema are listed in [DB-AUDIT.md](DB-AUDIT.md).

## Migrations

Migrations live in `DATABASE/migrations/` and are applied in order by `npm run db:migrate` (recorded in `schema_migrations`).

| Migration | Contents |
|---|---|
| `001_core_schema.sql` | Original schema: accounts, reference data, facilities, contacts, hours, images, services, verification history, activity log, `updated_at` triggers |
| `002_reference_data.sql` | Roles, ownership types, 5 health districts, 23 facility categories, 5 service categories, 42 services with search keywords, data sources |
| `003_postgis_optional.sql` | Superseded by 005 (kept as a no-op so the migration history stays intact) |
| `004_accounts_locations_restructure.sql` | **Destructive restructure** (backup taken automatically): resident accounts, profiles, tokens, favorites, access requests, `facility_locations`, additional categories, normalized names and keywords, per-service verification, schedule exceptions, boundaries, settings, cross-table integrity triggers, foreign-key indexes |
| `005_postgis_spatial.sql` | Generated `geography(Point, 4326)` column, boundary geographies kept in sync by triggers, GiST indexes. Applied once PostGIS is enabled (on the development database since 2026-11-28, PostGIS 3.7.0) |
| `006_icon_compatibility.sql` | Replaces three emoji icons that Windows 10 cannot display |
| `007_constraint_names.sql` | Renames constraints that still carried pre-004 table and column names |
| `008_lucide_icons.sql` | Category and service icons become Lucide icon names (the interface uses no emoji); icon checks now require a Lucide-style name |
| `009_role_names.sql` | Role display names: Super Administrator, Administrator, Regular User (codes unchanged) |
| `010_activity_log_columns.sql` | `activity_logs.action_type` (add, edit, archive, restore, delete, other), `actor_name` (admin name, kept if the account is deleted), and `entity_name` (facility name, kept after a permanent deletion), backfilled for existing rows, with an index for filtering by type |
| `011_map_layers.sql` | `map_layers`: external OGC WMS / WMTS / XYZ overlays managed by Super Administrators (HTTPS URL, attribution required, template-token checks) |
| `012_postgis_geometry.sql` | *requires PostGIS.* Planar companions: `facility_locations.geom` (generated Point), `barangays.boundary_geometry`, `city_boundaries.boundary_geometry` (trigger-synced, `ST_MakeValid`), GiST indexes, and the `health_district_boundaries` view (`ST_Union`). Used for bbox (`ST_Intersects`), areas and simplification (`ST_Transform` to EPSG:32651). Rollback `012_down.sql` |
| `013_geojson_coordinate_source.sql` | Coordinate source `geojson_import` |
| `014_empty_boundaries.sql` | Data correction: two barangay boundaries that were empty MultiPolygons (Bolbok, Lodlod) become NULL; usable boundaries 30 of 72 |

## Real data and demo data

The **Admin Demo** uses a second database (`DEMO_DATABASE_URL`, e.g. `lipeno_healthconnect_demo`) with the same
schema. `BACKEND/models/db.js` chooses the database per request: requests of a demo session run inside `runAs('demo')`, so
every `query()` and `tx()` of that request goes to the demo database, and caches (settings, boundary layers, spatial
engine) are kept separately per database. The demo data is rebuilt by `BACKEND/services/demo.js` (`npm run demo:setup`,
or **Reset demo data**). It empties the demo database, copies the reference lists read-only from the real database,
and adds demo accounts and fictional sample facilities. A guard refuses to run when both URLs point to the same
database, and the server refuses to start with identical URLs. `npm run db:migrate` migrates both databases.

Migration file headers:

* `-- destructive`: the runner first writes a `pg_dump` backup to `backups/` (skip with `--skip-backup`).
* `-- requires-extension: <name>`: the migration is skipped, and retried on later runs, until the extension is enabled
  in the database. A superuser must run `CREATE EXTENSION postgis;` once, because PostGIS is not a trusted extension
  and the application role is not a superuser. On the development cluster, `DATABASE\scripts\dev-db.ps1 postgis` does it.

**Rollback.** Preferred: restore the automatic backup taken before the destructive migration:
`pg_restore --clean --if-exists -d "<DATABASE_URL>" backups\<file>.dump`. Without a backup, run the rollback scripts in
reverse order of application: `DATABASE/rollback/008_down.sql`, `005_down.sql` (005 was applied after 007, when PostGIS
was enabled), then `007_down.sql`, then `004_down.sql`. 006 and 009 change only display values and need no rollback.

## Tables

### Accounts and access control
| Table | Purpose | Key rules |
|---|---|---|
| `users` | Credentials and account state for residents and administrators | unique `lower(email)` and `lower(username)`; `account_status` ∈ pending_verification, active, suspended, invited; an active account must have `email_verified_at`; bcrypt hash only; lockout counters; soft delete (`archived_at`) for administrators |
| `user_profiles` | Personal information, 1 : 1 with `users`: first and last name, optional barangay, and position/organization (administrators) | name length checks; FK cascade |
| `roles` | `super_admin`, `healthcare_admin`, `registered_user` | unique code |
| `user_roles` | Users ↔ roles (many-to-many) | PK (user_id, role_id) |
| `administrator_facilities` | Facilities a Administrator may edit | PK (user_id, facility_id) |
| `user_favorites` | Saved facilities (users ↔ facilities) | PK (user_id, facility_id) |
| `email_verification_tokens` | Email verification, email change, and administrator invitation links | only the SHA-256 hash is stored (unique); expiry; single use (`used_at`) |
| `password_reset_tokens` | Password reset links (1 hour) | SHA-256 hash, expiry, single use, requesting IP |
| `admin_access_requests` | A resident's request for Administrator access, with the Super Administrator's decision | at most one *pending* request per user (partial unique index); status ∈ pending, approved, rejected, cancelled |
| `activity_logs` | Audit trail: sign-ins, account changes, every administrative action | `user_id` set to NULL (and personal fields cleared) when a resident deletes the account |
| `session` | Server-side sessions (connect-pg-simple) | expiry index |

### Facilities
| Table | Purpose | Key rules |
|---|---|---|
| `healthcare_facilities` | Core record (columns below) | unique `facility_code`; unique (osm_type, osm_id); `archived_at` set exactly when status is `archived` |
| `facility_locations` | Address and exact coordinates with provenance, 1 : 1 with the facility (columns below) | unique `facility_id`; coordinate checks |
| `facility_category_assignments` | Additional categories (facilities ↔ categories) | PK (facility_id, category_id); a trigger rejects the primary category |
| `facility_alternate_names` | Other names used in search | unique (facility_id, lower(name)) |
| `facility_contacts` | Telephone, mobile, hotline, fax, email, website, Facebook, other social pages | unique (facility, type, value); at most one primary per facility (application) |
| `facility_operating_hours` | One row per opening interval (split shifts and past-midnight intervals allowed) | day 0–6; open/closed consistency; unique (facility, day, opening time) |
| `facility_schedule_exceptions` | Holiday closures and special schedules | end ≥ start (≤ 366 days); closed, or both times given |
| `facility_images` | Uploaded images (random UUID file names) | JPEG/PNG/WebP, ≤ 10 MB, at most one primary per facility (partial unique index) |
| `facility_verifications` | Workflow and verification history: action, from → to status, remarks, source, administrator, time | action from a fixed list |

### Services
| Table | Purpose | Key rules |
|---|---|---|
| `service_categories` | Groups of services (e.g. Diagnostic & Imaging) | unique code and name |
| `healthcare_services` | Service directory | unique code and `lower(name)`; `service_status` active/inactive; soft delete |
| `service_keywords` | Search keywords and synonyms ("utz", "bakuna", "x ray") | unique (service, lower(keyword)) |
| `facility_services` | Facilities ↔ services with availability, schedule, notes, source, verification status, verifier, and date | surrogate `id`; **unique (facility_id, service_id)**; a service cannot be *verified* while its availability is *pending verification* |

### Reference data, geography, and system
| Table | Purpose | Key rules |
|---|---|---|
| `facility_categories` | Category, emoji icon, marker colour, order, active flag | unique code and `lower(name)`; colour `#RRGGBB` |
| `ownership_types` | Public, Private (extensible) | unique code and name |
| `health_districts` | City Health Office districts | unique code and name |
| `barangays` | The 72 barangays: PSGC code, district, centroid, OSM relation, GeoJSON boundary | unique PSGC and `lower(name)`; centroid inside the Lipa envelope; boundary must be a Polygon or MultiPolygon |
| `city_boundaries` | Geographic study area (Lipa City boundary as GeoJSON, with bounding box, source, and license) | exactly one row with `is_study_area` (partial unique index) |
| `data_sources` | Provenance: type, URL, license, attribution | unique `lower(name)`; type from a fixed list |
| `system_settings` | `registration_enabled`, `require_email_verification`, `stale_after_days`, `location_overlap_meters`, `site_contact_email`, `public_notice`, `show_admin_names_publicly` | key format check; JSON value validated by the API |
| `schema_migrations` | Applied migration files | |
| `spatial_ref_sys` | Coordinate reference systems, created and managed by the PostGIS extension | |

View `user_display_names`: user id, email, display name, and organization, used for the "created by", "updated by",
and "verified by" labels.

### `healthcare_facilities`

| Column | Notes |
|---|---|
| `id`, `facility_code` | Internal key; public ID `LHC-00001`… from a sequence |
| `name` | Official name (3–200 characters). Other names live in `facility_alternate_names` |
| `primary_category_id` | Required. Additional categories live in `facility_category_assignments` |
| `ownership_type_id` | NULL means *not yet verified* (shown publicly as "Pending verification") |
| `managing_institution`, `description`, `additional_info` | Optional text |
| `is_24_hours`, `hours_notes` | Weekly hours live in `facility_operating_hours`, and exceptions in `facility_schedule_exceptions` |
| `access_restrictions`, `service_availability_notes` | Public notes |
| `operational_status` | operational / temporarily_closed / permanently_closed / unknown |
| `publication_status` | draft / pending_verification / verified / published / unpublished / requires_update / archived |
| `primary_source_id`, `source_reference`, `osm_type`, `osm_id` | Provenance |
| `last_verified_at`, `last_verified_by`, `verification_notes`, `published_at` | Verification record |
| `created_by`, `updated_by`, `created_at`, `updated_at`, `archived_at` | Audit columns. `updated_at` is maintained by a trigger. Soft delete through `archived_at` |

### `facility_locations`

| Column | Notes |
|---|---|
| `facility_id` | Unique: one location row per facility |
| `address_line`, `barangay_id`, `district_id`, `city`, `province` | `district_id` is set only when it differs from the barangay's district. `city` and `province` default to Lipa City and Batangas |
| `latitude numeric(9,6)`, `longitude numeric(10,6)` | WGS 84 (EPSG:4326) decimal degrees, about 0.1 m precision. Both or neither. Within the Lipa envelope 13.80–14.10 N, 121.00–121.35 E (the API also tests the exact boundary polygon) |
| `coordinate_source` | manual_entry, map_selection, geocoding, gps_capture, pasted, openstreetmap, csv_import, field_validation, official_record. Required when coordinates exist |
| `location_source_id`, `gps_accuracy_meters`, `boundary_distance_meters` | Provenance. `boundary_distance_meters` > 0 means the point is up to 200 m outside the boundary (accepted with a warning) |
| `verification_status`, `verification_notes`, `verified_by`, `verified_at`, `collected_at` | pending_verification / verified / requires_correction. *Verified* requires coordinates and `verified_at` |
| `shared_location_confirmed` | Several facilities verified as sharing one building (suppresses overlap warnings) |
| `geographic_point` | Migration 005 (PostGIS): `geography(Point, 4326)` **generated** from (longitude, latitude), so it can never disagree with the numeric columns, with a GiST index |

## Integrity rules enforced by the database

* **Primary, foreign, unique, NOT NULL, and CHECK constraints** on every table (formats, lengths, value lists, ranges).
* **Publication rules** (`facility_coordinates_required`, `facility_publish_rules`): deferred constraint triggers on
  `healthcare_facilities` and `facility_locations`, checked at COMMIT, because the rule spans both tables:
  * beyond *draft*, a facility must have coordinates (missing coordinates are allowed only for drafts);
  * *published* requires a **verified location**, an ownership type, a verification date, and operational status
    *operational* or *temporarily closed*.
* **Duplicate prevention** (`facility_duplicate`): deferred constraint trigger. Two active facilities with the same
  normalized name may not be within 25 m of each other, and two unlocated ones may not share a name and barangay. The
  API also warns, without blocking, about the same name within 150 m and any facility within 15 m.
* **Additional categories** (`additional_category_not_primary`): the primary category cannot also be an additional one.
* Partial unique indexes: one pending access request per user, one primary image per facility, one study area.
* **Foreign-key actions:** `RESTRICT` for reference data (a category or service in use is archived, not deleted),
  `CASCADE` for a facility's or user's own rows, and `SET NULL` for "performed by" references.
* **Automatic timestamps:** `updated_at` triggers on every mutable table.
* All multi-step writes (facility save, workflow transitions, imports, approvals) run in transactions.

## Indexes

119 indexes (with PostGIS enabled), including:

* B-tree indexes on every foreign key.
* `publication_status`, `(latitude, longitude)`, `verification_status`, `last_verified_at`, and a partial index for
  published facilities.
* `(service_id, availability_status)` for service search.
* Case-insensitive unique indexes on names and emails.
* Activity-log time, entity, and user.
* GiST spatial indexes from migration 005: `facility_locations.geographic_point`, `city_boundaries.boundary_geom`,
  and `barangays.boundary_geom`. The nearby search uses the point index (verified with `EXPLAIN`).

## Spatial queries: two engines

`BACKEND/services/spatial.js` detects the schema at start-up:

* **postgis** (the development setup since 2026-11-28): when migration 005 has run, it uses `ST_DWithin` (GiST index)
  to find candidates, `ST_Distance` on the WGS 84 spheroid for distances and ordering, and `ST_Covers` for the city and
  barangay boundaries.
* **portable**: haversine distance in SQL with a bounding-box prefilter, and point-in-polygon tests in JavaScript
  against the boundary GeoJSON stored in `city_boundaries` and `barangays`.

The engines agree. For all 102 located facilities, the inside-boundary result and the barangay are identical. Spheroid
and sphere distances differ by at most 0.5% (36 m at 7.2 km), and PostGIS is the more accurate of the two. An
integration test checks this parity. Enabling PostGIS and running `npm run db:migrate` switches engines automatically;
the start-up log and the Settings page show which engine is active.

## Specification-to-schema mapping

The recommended tables in the project specification all exist under the same names. Column names that differ:

| Specification | Implementation | Note |
|---|---|---|
| `users.user_id` | `users.id` | Every table uses `id` for its own key, and `<table>_id` for references |
| `healthcare_facilities.facility_id`, `facility_name` | `id`, `name` | Public identifier: `facility_code` (LHC-00001) |
| `facility_locations.location_id` | `id` | |
| `facility_locations.complete_address` | `address_line` + barangay + `city` + `province` | Stored in parts (no duplicated data); the API composes `address.full` |
| `facility_locations.geographic_point` | `geographic_point` (migration 005) | `geography(Point, 4326)` generated from longitude, latitude, with a GiST index (as specified) |
| `healthcare_services.service_id`, `service_name` | `id`, `name` | |
| `facility_services.facility_service_id` | `id` | Plus unique (facility_id, service_id) |
| profile fields on `users` | `user_profiles` (1 : 1) | Credentials and personal data are kept apart |

## Backups

* `npm run db:backup`: full `pg_dump -Fc` file in `backups/` (the 30 newest are kept). Restore with
  `pg_restore --clean --if-exists -d "<DATABASE_URL>" <file>`.
* `npm run db:migrate` makes the same kind of backup automatically before any migration marked `-- destructive`.
* Admin → Import & export → **JSON data backup**: a portable data export without password hashes, tokens, or sessions.
* Restoring a backup that contains PostGIS columns needs PostGIS on the target server. A superuser should run
  `CREATE EXTENSION postgis;` in the empty target database first.
* Schedule `npm run db:backup` daily (for example with Windows Task Scheduler) and keep copies off the server.
