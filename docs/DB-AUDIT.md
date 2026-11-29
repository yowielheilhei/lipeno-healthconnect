# Database audit and repair

Audit of the original schema (migrations 001–003) against the project specification, and how each issue was corrected.
The repair is migration `004_accounts_locations_restructure.sql`, with follow-ups in 005 (PostGIS), 006, and 007. Resulting
schema: [DATABASE.md](DATABASE.md) · diagrams: [ERD.md](ERD.md).

## How the repair was carried out

1. **Inventory.** Tables, columns, constraints, indexes, and triggers were compared with the specification's recommended
   tables (§10.3–10.10) and with how the application used them.
2. **Rehearsal on a copy.** Migration 004 and its rollback script were run against a copy of the database before the real
   run. The rollback restored the 003 structure and data.
3. **Backup first.** `npm run db:migrate` wrote `backups/lipeno-healthconnect-20261127-1345.dump` (`pg_dump -Fc`)
   automatically before applying 004, which is marked `-- destructive`.
4. **Data preserved.** Every facility, contact, hours row, service assignment, history row, image record, and
   administrator account was kept. Values were moved into their new tables; old columns were dropped only after the copy.
5. **Verification.** Row counts were compared before and after. The new integrity triggers were exercised by the
   automated tests (publishing without a verified location and inserting a same-name duplicate both fail at COMMIT).
   The full test suite passes (see [TESTING.md](TESTING.md)).

## Issues found and corrections

### A. Accounts and security
| # | Issue in the original schema | Risk | Correction |
|---|---|---|---|
| A1 | Only administrator accounts existed: no resident role, and `username` was required | Residents could not register; saved facilities lived only in the browser's local storage, which the specification forbids | Added role `registered_user`; `username` is optional (residents sign in by email); new `user_favorites` table |
| A2 | Account state was a single `is_active` boolean | No way to represent unverified, invited, or suspended accounts | `account_status` ∈ pending_verification, active, suspended, invited, with CHECK `users_active_requires_verified_email` |
| A3 | No email verification or password-reset storage | Unverified sign-ups; resets impossible without exposing passwords | `email_verification_tokens` (verification, email change, invitation) and `password_reset_tokens`: SHA-256 hashes only, expiry, single use |
| A4 | Credentials and personal data in one table (`full_name`, `position_title`, `organization` on `users`) | Mixed concerns; first and last name not separable | `user_profiles` (1 : 1). Names were split on the last space; single-word names got last name `-`, which the UI hides |
| A5 | No record of terms or privacy-policy acceptance | Cannot show consent | `terms_accepted_at`, `privacy_accepted_at`, `policy_version` |
| A6 | No way for staff to request administrator access | Ad-hoc account creation | `admin_access_requests`, with a partial unique index allowing one pending request per user |
| A7 | Table name `user_facility_assignments` did not say what it grants | Confusing permissions model | Renamed to `administrator_facilities` (the specification's name) |

### B. Facilities
| # | Issue | Risk | Correction |
|---|---|---|---|
| B1 | Workflow column `workflow_status` had no *unpublished* state | Taking a record off the map meant faking another status | Renamed to `publication_status`, adding `unpublished` |
| B2 | One category per facility (`category_id`) | A hospital that is also a dialysis centre could not be found under both | `primary_category_id` plus the many-to-many `facility_category_assignments`. A trigger rejects the primary category as an additional one |
| B3 | `alternate_names text[]` (array in one field) | Violates 1NF: no per-name uniqueness, harder to search and index | `facility_alternate_names`, one row per name, unique per facility (case-insensitive) |
| B4 | No field for other facility information | Notes were pushed into the description | `additional_info` |
| B5 | **Unreviewed candidate records were stored as `pending_verification`** | Contradicted the requirement "store unverified candidate records as drafts" | 138 records that no administrator had reviewed were set to `draft`, each with a `return_to_draft` history row. Their original "last updated" dates were kept |

### C. Locations and coordinates
| # | Issue | Risk | Correction |
|---|---|---|---|
| C1 | Address and coordinates were columns of `healthcare_facilities` | Location data could not carry its own provenance or verification | New 1 : 1 table `facility_locations` (unique `facility_id`); data moved, old columns dropped |
| C2 | `location_status` (unlocated / mapped / verified) did not match the required statuses, and recorded no evidence | "Mapped" looked authoritative | `verification_status` ∈ pending_verification, verified, requires_correction, with `verified_by`, `verified_at`, `collected_at`, `verification_notes`. *Verified* requires coordinates and a verification time (CHECK) |
| C3 | No record of **how** coordinates were obtained | Could not tell a GPS reading from a guess | `coordinate_source` (manual entry, map selection, geocoding, GPS, pasted, OpenStreetMap, CSV import, field validation, official record), required when coordinates exist; `gps_accuracy_meters`; `location_source_id` |
| C4 | No city or province fields | Incomplete address | `city` and `province`, defaulting to Lipa City and Batangas |
| C5 | Coordinates allowed on any record, and a publish CHECK that could only see one table | Once location moved to its own table, the CHECK could no longer enforce "published needs a verified location" | Deferred constraint triggers on both tables, checked at COMMIT: coordinates are required beyond draft, and publishing requires a verified location, ownership, a verification date, and a confirmed operational status |
| C6 | Points near the boundary and shared buildings could not be represented | Valid edge cases had to be rejected or hidden | `boundary_distance_meters` (accepted up to 200 m outside, with a warning) and `shared_location_confirmed` |
| C7 | **Duplicate check on a rounded coordinate grid** (about 110 m cells) | Two records 5 m apart in neighbouring cells passed, while different facilities 100 m apart in the same cell were blocked | Deferred trigger `facility_duplicate`: same normalized name within **25 m** (true distance), or same name and barangay when unlocated |
| C8 | Boundaries existed only as static GeoJSON files | No way to update the study area or barangay boundaries without a deployment | `city_boundaries` (one study area, enforced by a partial unique index) and `barangays.boundary` (GeoJSON, type-checked), uploadable from the dashboard. The files stay as a fallback |
| C9 | Optional PostGIS migration 003 added an untested `geom` column kept in sync by a trigger | Could disagree with the numeric columns | Replaced by 005: a **generated** `geography(Point, 4326)` column, which cannot drift, plus boundary geographies and GiST indexes. Applied 2026-11-28 with PostGIS 3.7.0 and verified: all 102 points generated, results identical to the portable engine, index used by the nearby search |

### D. Services and schedules
| # | Issue | Risk | Correction |
|---|---|---|---|
| D1 | `healthcare_services.synonyms text[]` | Array in one field (1NF) | `service_keywords`, one row per keyword, unique per service (case-insensitive) |
| D2 | No way to retire a service without archiving it | Inactive services still appeared in filters | `service_status` (active / inactive) |
| D3 | `facility_services` used a composite primary key only | Hard to reference a single assignment | Surrogate `id` plus the required **unique (facility_id, service_id)** |
| D4 | Ambiguous column names `schedule_notes` and `notes` | Unclear meaning | Renamed to `service_schedule` and `service_notes` (the specification's names) |
| D5 | Availability had no verification state per assignment | A guessed "offered" looked the same as a confirmed one | `verification_status` per assignment, with verifier and date. CHECK: an assignment cannot be *verified* while its availability is *pending verification*. The public API shows only verified assignments |
| D6 | No holiday closures or special schedules | "Open now" was wrong on holidays | `facility_schedule_exceptions` (closed, or special hours, for a date range) |

### E. Integrity, performance, and housekeeping
| # | Issue | Risk | Correction |
|---|---|---|---|
| E1 | Several foreign keys had no index (`created_by`, `updated_by`, `last_verified_by`, `primary_source_id`, `users.created_by`, `user_roles.assigned_by`, …) | Slow joins and slow deletes of referenced rows | Indexes added. Every foreign key now has a supporting index (checked with a catalog query) |
| E2 | Configuration only in environment variables (`STALE_AFTER_DAYS`) | Changing a threshold needed a redeploy | `system_settings` table, editable by Super Administrators (the variable is only the initial value) |
| E3 | Verification history could not record location or service verification | Incomplete audit trail | `facility_verifications.action` gained `verify_location`, `request_location_correction`, and `verify_services` |
| E4 | Three emoji icons (lungs 🫁, X-ray 🩻) need Emoji 13/14 | Rendered as empty boxes on Windows 10 and older phones | Migration 006 replaced them with 😷, 🦴, and 🎗️ |
| E5 | After 004, eleven constraints still had pre-rename names (`user_facility_assignments_*`, `…workflow_status_not_null`, `…category_id_fkey`, `…schedule_notes_check`) | Misleading error messages and catalog | Migration 007 renamed them (rollback `db/rollback/007_down.sql`, rehearsed) |
| E6 | Icons were emoji stored in `icon` columns limited to 8 characters | Inconsistent rendering across devices (empty boxes on older systems), unprofessional look | Migration 008: Lucide icon names with a format check; the interface renders them as SVG |
| E7 | No separation between demonstration and real data | A demo would have had to use, and could change, real records | Separate demo database (`DEMO_DATABASE_URL`), selected per request for demo sessions only; schema kept in sync by `npm run db:migrate` |
| E8 | The migration runner treated an *installed* extension as usable and ran `CREATE EXTENSION postgis` as the application role | PostGIS is not a trusted extension, so this fails for a non-superuser and stops the whole migration run | The runner applies 005 only when PostGIS is already enabled in the database (or the role is a superuser), and otherwise skips it with the exact command a superuser must run. `DATABASE\scripts\dev-db.ps1 postgis` enables it on the development cluster |

## Data changes made by the repair

| Change | Records |
|---|---|
| Facility records moved from *pending verification* to *draft* (unreviewed candidates) | 138, each with a history row |
| Facility location rows created from the old columns | 138 (102 with coordinates, 36 without) |
| Coordinates marked *verified* | 0. None had been verified, so all 102 are *pending verification* (source: OpenStreetMap) |
| Administrator accounts migrated to `user_profiles` | all existing accounts (*active*, or *suspended* if they had been deactivated; email treated as verified because trusted staff created them) |
| Alternate names and service keywords moved from arrays to rows | all, de-duplicated case-insensitively |

No facility information was invented or changed in meaning. Candidate records keep their OpenStreetMap provenance and
their "still to verify" notes ([DATA-VERIFICATION.md](DATA-VERIFICATION.md)).

## Remaining limitations

* PostGIS runs on the development cluster from a private copy of the PostgreSQL binaries (`.pgsql`, built by
  `DATABASE\scripts\dev-db.ps1 postgis`). A production server should install PostGIS the standard way.
* Barangay-to-health-district assignments are still empty: no official list was available.
* Boundary polygons exist for the city and for 30 of the 72 barangays (OpenStreetMap). Two empty polygons (Bolbok, Lodlod) were found during GIS validation and cleared by migration 014.
* `004_down.sql` cannot restore data the old schema had no place for (resident accounts, favorites, tokens, schedule
  exceptions, additional categories, per-service verification). Restoring the automatic backup is the preferred rollback.
