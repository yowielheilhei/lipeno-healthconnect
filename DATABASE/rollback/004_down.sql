-- =====================================================================
-- 004_down.sql — reverts migration 004 (and 005 if applied).
--
-- PREFERRED ROLLBACK: restore the backup that `npm run db:migrate` took
-- automatically before applying 004 (backups/lipeno-healthconnect-*.dump):
--   pg_restore --clean --if-exists -d "<DATABASE_URL>" backups\<file>.dump
--
-- Use this script only when the backup is unavailable. It restores the 003
-- structure and moves data back where the old schema can hold it. Data that
-- the old schema cannot represent is dropped: resident accounts (no username),
-- favorites, tokens, access requests, schedule exceptions, boundaries stored
-- in the database, settings, additional categories, and per-service
-- verification status.
--
-- Roll back in reverse order of application: 005_down.sql (if PostGIS columns exist; this
-- script also removes them), then 007_down.sql, then this file. 006 needs no rollback.
--
-- Run: psql -d "<DATABASE_URL>" -v ON_ERROR_STOP=1 -f db/rollback/004_down.sql
-- =====================================================================
BEGIN;

-- ---------- F. cross-table rules ----------
DROP TRIGGER IF EXISTS healthcare_facilities_publication_rules ON healthcare_facilities;
DROP TRIGGER IF EXISTS facility_locations_publication_rules ON facility_locations;
DROP TRIGGER IF EXISTS healthcare_facilities_duplicate_check ON healthcare_facilities;
DROP TRIGGER IF EXISTS facility_locations_duplicate_check ON facility_locations;
DROP FUNCTION IF EXISTS check_facility_publication_rules();
DROP FUNCTION IF EXISTS check_facility_duplicate();
DROP FUNCTION IF EXISTS normalize_facility_name(text);

-- ---------- 005 (PostGIS) objects, if present ----------
DROP TRIGGER IF EXISTS city_boundaries_boundary_geom ON city_boundaries;
DROP TRIGGER IF EXISTS barangays_boundary_geom ON barangays;
DROP FUNCTION IF EXISTS sync_boundary_geom();
ALTER TABLE barangays DROP COLUMN IF EXISTS boundary_geom;

-- ---------- E. settings, boundaries, schedule exceptions ----------
DROP TABLE IF EXISTS system_settings;
DROP TABLE IF EXISTS city_boundaries;
DROP TABLE IF EXISTS facility_schedule_exceptions;
ALTER TABLE barangays DROP COLUMN IF EXISTS boundary;
ALTER TABLE barangays DROP COLUMN IF EXISTS boundary_source;

DELETE FROM facility_verifications WHERE action IN ('verify_location', 'request_location_correction', 'verify_services');
UPDATE facility_verifications SET to_status = 'verified' WHERE to_status = 'unpublished';
UPDATE facility_verifications SET from_status = 'verified' WHERE from_status = 'unpublished';
ALTER TABLE facility_verifications DROP CONSTRAINT facility_verifications_action_check;
ALTER TABLE facility_verifications ADD CONSTRAINT facility_verifications_action_check CHECK (action IN (
  'create', 'import', 'edit', 'submit', 'verify', 'publish', 'unpublish', 'request_update', 'return_to_draft', 'archive', 'restore'));

-- ---------- D. services ----------
ALTER TABLE facility_services DROP CONSTRAINT IF EXISTS facility_services_verified_needs_status;
ALTER TABLE facility_services DROP COLUMN verification_status;
ALTER TABLE facility_services RENAME COLUMN service_schedule TO schedule_notes;
ALTER TABLE facility_services RENAME COLUMN service_notes TO notes;
ALTER TABLE facility_services DROP CONSTRAINT facility_services_pkey;
ALTER TABLE facility_services DROP CONSTRAINT facility_services_facility_service_uq;
ALTER TABLE facility_services DROP COLUMN id;
ALTER TABLE facility_services ADD CONSTRAINT facility_services_pkey PRIMARY KEY (facility_id, service_id);

ALTER TABLE healthcare_services ADD COLUMN is_active boolean NOT NULL DEFAULT true;
UPDATE healthcare_services SET is_active = (service_status = 'active');
ALTER TABLE healthcare_services DROP COLUMN service_status;
ALTER TABLE healthcare_services ADD COLUMN synonyms text[] NOT NULL DEFAULT '{}';
UPDATE healthcare_services s
   SET synonyms = COALESCE((SELECT array_agg(k.keyword ORDER BY k.id) FROM service_keywords k WHERE k.service_id = s.id), '{}');
DROP TABLE service_keywords;

-- ---------- C. locations back onto the facility row ----------
ALTER TABLE healthcare_facilities
  ADD COLUMN street_address     text CHECK (char_length(street_address) <= 300),
  ADD COLUMN barangay_id        integer REFERENCES barangays(id) ON DELETE SET NULL,
  ADD COLUMN health_district_id smallint REFERENCES health_districts(id) ON DELETE SET NULL,
  ADD COLUMN latitude           numeric(9,6),
  ADD COLUMN longitude          numeric(9,6),
  ADD COLUMN location_status    text NOT NULL DEFAULT 'unlocated' CHECK (location_status IN ('unlocated', 'mapped', 'verified')),
  ADD COLUMN location_source_id integer REFERENCES data_sources(id) ON DELETE SET NULL;
UPDATE healthcare_facilities f
   SET street_address = l.address_line, barangay_id = l.barangay_id, health_district_id = l.district_id,
       latitude = l.latitude, longitude = l.longitude, location_source_id = l.location_source_id,
       location_status = CASE WHEN l.latitude IS NULL THEN 'unlocated'
                              WHEN l.verification_status = 'verified' THEN 'verified' ELSE 'mapped' END
  FROM facility_locations l WHERE l.facility_id = f.id;
DROP TABLE facility_locations;

-- ---------- B. facilities ----------
ALTER TABLE healthcare_facilities ADD COLUMN alternate_names text[] NOT NULL DEFAULT '{}';
UPDATE healthcare_facilities f
   SET alternate_names = COALESCE((SELECT array_agg(a.alternate_name ORDER BY a.id) FROM facility_alternate_names a WHERE a.facility_id = f.id), '{}');
DROP TABLE facility_alternate_names;
DROP TABLE facility_category_assignments;
DROP FUNCTION IF EXISTS check_additional_category();
ALTER TABLE healthcare_facilities DROP COLUMN additional_info;

UPDATE healthcare_facilities SET publication_status = 'verified' WHERE publication_status = 'unpublished';
ALTER TABLE healthcare_facilities DROP CONSTRAINT healthcare_facilities_publication_status_check;
ALTER TABLE healthcare_facilities RENAME COLUMN publication_status TO workflow_status;
ALTER TABLE healthcare_facilities ADD CONSTRAINT healthcare_facilities_workflow_status_check
  CHECK (workflow_status IN ('draft', 'pending_verification', 'verified', 'published', 'requires_update', 'archived'));
ALTER INDEX healthcare_facilities_publication_idx RENAME TO healthcare_facilities_workflow_idx;
ALTER TABLE healthcare_facilities RENAME COLUMN primary_category_id TO category_id;
ALTER INDEX healthcare_facilities_primary_category_idx RENAME TO healthcare_facilities_category_idx;

ALTER TABLE healthcare_facilities
  ADD CONSTRAINT facility_latlng_pair     CHECK ((latitude IS NULL) = (longitude IS NULL)),
  ADD CONSTRAINT facility_lat_range       CHECK (latitude  IS NULL OR latitude  BETWEEN 13.80 AND 14.10),
  ADD CONSTRAINT facility_lng_range       CHECK (longitude IS NULL OR longitude BETWEEN 121.00 AND 121.35),
  ADD CONSTRAINT facility_location_status CHECK ((latitude IS NULL) = (location_status = 'unlocated')),
  ADD CONSTRAINT facility_publish_rules   CHECK (workflow_status <> 'published' OR (
      location_status = 'verified' AND ownership_type_id IS NOT NULL AND last_verified_at IS NOT NULL
      AND operational_status IN ('operational', 'temporarily_closed')));
CREATE UNIQUE INDEX healthcare_facilities_name_location_uq
  ON healthcare_facilities (lower(regexp_replace(btrim(name), '\s+', ' ', 'g')), round(latitude, 3), round(longitude, 3))
  WHERE archived_at IS NULL AND latitude IS NOT NULL;
CREATE UNIQUE INDEX healthcare_facilities_name_unlocated_uq
  ON healthcare_facilities (lower(regexp_replace(btrim(name), '\s+', ' ', 'g')), COALESCE(barangay_id, 0))
  WHERE archived_at IS NULL AND latitude IS NULL;
CREATE INDEX healthcare_facilities_latlng_idx ON healthcare_facilities (latitude, longitude);
CREATE INDEX healthcare_facilities_barangay_idx ON healthcare_facilities (barangay_id);

-- ---------- A. accounts ----------
DROP TABLE admin_access_requests;
DROP TABLE user_favorites;
DROP TABLE password_reset_tokens;
DROP TABLE email_verification_tokens;
ALTER TABLE administrator_facilities RENAME TO user_facility_assignments;
ALTER TABLE user_facility_assignments RENAME CONSTRAINT administrator_facilities_pkey TO user_facility_assignments_pkey;
ALTER INDEX administrator_facilities_facility_idx RENAME TO user_facility_assignments_facility_idx;
DROP INDEX IF EXISTS administrator_facilities_assigned_by_idx;

DROP VIEW IF EXISTS user_display_names;
ALTER TABLE users
  ADD COLUMN full_name      text,
  ADD COLUMN position_title text CHECK (char_length(position_title) <= 120),
  ADD COLUMN organization   text CHECK (char_length(organization) <= 160),
  ADD COLUMN is_active      boolean NOT NULL DEFAULT true;
UPDATE users u
   SET full_name = CASE WHEN p.last_name = '-' THEN p.first_name ELSE p.first_name || ' ' || p.last_name END,
       position_title = p.position_title, organization = p.organization
  FROM user_profiles p WHERE p.user_id = u.id;
-- resident accounts (no username) and accounts without a profile cannot be represented in the old schema
DELETE FROM users WHERE username IS NULL OR full_name IS NULL;
UPDATE users SET is_active = (account_status = 'active');
ALTER TABLE users ALTER COLUMN full_name SET NOT NULL;
ALTER TABLE users ALTER COLUMN username SET NOT NULL;
ALTER TABLE users ADD CONSTRAINT users_full_name_check CHECK (char_length(btrim(full_name)) BETWEEN 2 AND 120);
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_active_requires_verified_email;
ALTER TABLE users
  DROP COLUMN account_status,
  DROP COLUMN email_verified_at,
  DROP COLUMN pending_email,
  DROP COLUMN terms_accepted_at,
  DROP COLUMN privacy_accepted_at,
  DROP COLUMN policy_version;
DROP TABLE user_profiles;

DELETE FROM user_roles WHERE role_id IN (SELECT id FROM roles WHERE code = 'registered_user');
DELETE FROM roles WHERE code = 'registered_user';

DELETE FROM schema_migrations WHERE filename IN ('004_accounts_locations_restructure.sql', '005_postgis_spatial.sql');
COMMIT;
