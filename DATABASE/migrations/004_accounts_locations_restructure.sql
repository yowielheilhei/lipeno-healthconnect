-- destructive
-- =====================================================================
-- 004_accounts_locations_restructure.sql
--
-- Database repair and reconstruction (see docs/DB-AUDIT.md):
--   A. accounts: registered-user role, account status, email verification,
--      user_profiles (1:1), tokens, favorites, administrator access requests,
--      user_facility_assignments → administrator_facilities
--   B. facilities: workflow_status → publication_status (+ 'unpublished'),
--      category_id → primary_category_id, additional categories,
--      alternate names normalized, additional info
--   C. facility_locations (1:1): coordinates with provenance (source, GPS
--      accuracy, collected/verified dates, verifier, verification status)
--   D. services: keywords normalized, service_status, facility_services
--      surrogate key + verification status
--   E. schedule exceptions, city boundaries, barangay boundaries, settings
--   F. integrity: deferred cross-table publication rules, duplicate checks,
--      indexes for every foreign key
--
-- The migration runner takes a pg_dump backup before applying a migration
-- marked "destructive". Rollback: restore that backup (preferred) or run
-- db/rollback/004_down.sql.
-- =====================================================================

-- =====================================================================
-- A. ACCOUNTS
-- =====================================================================
INSERT INTO roles (code, name, description) VALUES
  ('registered_user', 'Registered User', 'Resident account: manages a personal profile and saved healthcare facilities.')
ON CONFLICT (code) DO NOTHING;

ALTER TABLE users ALTER COLUMN username DROP NOT NULL;          -- residents sign in with their email address
ALTER TABLE users ADD COLUMN account_status text NOT NULL DEFAULT 'active';
ALTER TABLE users ADD CONSTRAINT users_account_status_check
  CHECK (account_status IN ('pending_verification', 'active', 'suspended', 'invited'));
ALTER TABLE users ADD COLUMN email_verified_at timestamptz;
ALTER TABLE users ADD COLUMN pending_email text
  CHECK (pending_email IS NULL OR (pending_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' AND char_length(pending_email) <= 254));
ALTER TABLE users ADD COLUMN terms_accepted_at timestamptz;
ALTER TABLE users ADD COLUMN privacy_accepted_at timestamptz;
ALTER TABLE users ADD COLUMN policy_version text CHECK (char_length(policy_version) <= 20);

-- existing accounts are administrator accounts created by trusted staff
UPDATE users SET account_status = CASE WHEN is_active THEN 'active' ELSE 'suspended' END,
                 email_verified_at = COALESCE(email_verified_at, created_at);
ALTER TABLE users DROP COLUMN is_active;
ALTER TABLE users ADD CONSTRAINT users_active_requires_verified_email
  CHECK (account_status <> 'active' OR email_verified_at IS NOT NULL);

-- profile information is stored separately from credentials (1:1)
CREATE TABLE user_profiles (
  user_id        integer PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  first_name     text NOT NULL CHECK (char_length(btrim(first_name)) BETWEEN 1 AND 60),
  last_name      text NOT NULL CHECK (char_length(btrim(last_name)) BETWEEN 1 AND 60),
  barangay_id    integer REFERENCES barangays(id) ON DELETE SET NULL,
  position_title text CHECK (char_length(position_title) <= 120),
  organization   text CHECK (char_length(organization) <= 160),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX user_profiles_barangay_idx ON user_profiles (barangay_id);
CREATE TRIGGER user_profiles_updated_at BEFORE UPDATE ON user_profiles FOR EACH ROW EXECUTE FUNCTION set_updated_at();

INSERT INTO user_profiles (user_id, first_name, last_name, position_title, organization, created_at)
SELECT id,
       CASE WHEN btrim(full_name) ~ '\s' THEN btrim(regexp_replace(btrim(full_name), '\s+\S+$', '')) ELSE btrim(full_name) END,
       CASE WHEN btrim(full_name) ~ '\s' THEN substring(btrim(full_name) FROM '\S+$') ELSE '-' END,
       position_title, organization, created_at
  FROM users;

ALTER TABLE users DROP COLUMN full_name;
ALTER TABLE users DROP COLUMN position_title;
ALTER TABLE users DROP COLUMN organization;

-- convenience view for "who did this" columns
CREATE VIEW user_display_names AS
  SELECT u.id, u.email, btrim(COALESCE(p.first_name, '') || ' ' || COALESCE(p.last_name, '')) AS full_name, p.organization
    FROM users u LEFT JOIN user_profiles p ON p.user_id = u.id;

CREATE INDEX users_account_status_idx ON users (account_status);
CREATE INDEX users_created_by_idx ON users (created_by);
CREATE INDEX user_roles_assigned_by_idx ON user_roles (assigned_by);

-- single-use, expiring tokens (only a SHA-256 hash of each token is stored)
CREATE TABLE email_verification_tokens (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose    text NOT NULL CHECK (purpose IN ('verify_email', 'change_email', 'invitation')),
  email      text NOT NULL CHECK (char_length(email) <= 254),
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > created_at)
);
CREATE INDEX email_verification_tokens_user_idx ON email_verification_tokens (user_id, purpose);

CREATE TABLE password_reset_tokens (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id      integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash   text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at   timestamptz NOT NULL,
  used_at      timestamptz,
  requested_ip inet,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > created_at)
);
CREATE INDEX password_reset_tokens_user_idx ON password_reset_tokens (user_id);

-- saved healthcare facilities (many-to-many users ↔ facilities)
CREATE TABLE user_favorites (
  user_id     integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  facility_id integer NOT NULL REFERENCES healthcare_facilities(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, facility_id)
);
CREATE INDEX user_favorites_facility_idx ON user_favorites (facility_id);

-- administrator facility permissions (renamed for clarity)
ALTER TABLE user_facility_assignments RENAME TO administrator_facilities;
ALTER TABLE administrator_facilities RENAME CONSTRAINT user_facility_assignments_pkey TO administrator_facilities_pkey;
ALTER INDEX user_facility_assignments_facility_idx RENAME TO administrator_facilities_facility_idx;
CREATE INDEX administrator_facilities_assigned_by_idx ON administrator_facilities (assigned_by);

-- registered users may ask for administrative access; a Super Administrator approves or rejects
CREATE TABLE admin_access_requests (
  id                integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id           integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  requested_role_id smallint NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
  organization      text NOT NULL CHECK (char_length(btrim(organization)) BETWEEN 2 AND 160),
  position_title    text NOT NULL CHECK (char_length(btrim(position_title)) BETWEEN 2 AND 120),
  facility_id       integer REFERENCES healthcare_facilities(id) ON DELETE SET NULL,
  facility_name     text CHECK (char_length(facility_name) <= 200),
  reason            text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 10 AND 1000),
  status            text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  reviewed_by       integer REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at       timestamptz,
  review_notes      text CHECK (char_length(review_notes) <= 1000),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'pending') = (reviewed_at IS NULL) OR status = 'cancelled')
);
CREATE UNIQUE INDEX admin_access_requests_one_pending ON admin_access_requests (user_id) WHERE status = 'pending';
CREATE INDEX admin_access_requests_status_idx ON admin_access_requests (status, created_at);
CREATE INDEX admin_access_requests_facility_idx ON admin_access_requests (facility_id);
CREATE INDEX admin_access_requests_reviewed_by_idx ON admin_access_requests (reviewed_by);
CREATE INDEX admin_access_requests_role_idx ON admin_access_requests (requested_role_id);
CREATE TRIGGER admin_access_requests_updated_at BEFORE UPDATE ON admin_access_requests FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- =====================================================================
-- B. FACILITIES
-- =====================================================================
ALTER TABLE healthcare_facilities RENAME COLUMN workflow_status TO publication_status;
ALTER TABLE healthcare_facilities DROP CONSTRAINT healthcare_facilities_workflow_status_check;
ALTER TABLE healthcare_facilities ADD CONSTRAINT healthcare_facilities_publication_status_check
  CHECK (publication_status IN ('draft', 'pending_verification', 'verified', 'published', 'unpublished', 'requires_update', 'archived'));
ALTER INDEX healthcare_facilities_workflow_idx RENAME TO healthcare_facilities_publication_idx;

ALTER TABLE healthcare_facilities RENAME COLUMN category_id TO primary_category_id;
ALTER INDEX healthcare_facilities_category_idx RENAME TO healthcare_facilities_primary_category_idx;

ALTER TABLE healthcare_facilities ADD COLUMN additional_info text CHECK (char_length(additional_info) <= 2000);

-- additional categories (many-to-many); the primary category stays on the facility row
CREATE TABLE facility_category_assignments (
  facility_id integer  NOT NULL REFERENCES healthcare_facilities(id) ON DELETE CASCADE,
  category_id smallint NOT NULL REFERENCES facility_categories(id) ON DELETE RESTRICT,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (facility_id, category_id)
);
CREATE INDEX facility_category_assignments_category_idx ON facility_category_assignments (category_id);

CREATE OR REPLACE FUNCTION check_additional_category() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM healthcare_facilities WHERE id = NEW.facility_id AND primary_category_id = NEW.category_id) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'additional_category_not_primary',
      MESSAGE = 'An additional category cannot be the same as the primary category.';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER facility_category_assignments_check BEFORE INSERT OR UPDATE ON facility_category_assignments
  FOR EACH ROW EXECUTE FUNCTION check_additional_category();

-- alternate names: one row per name (was a text[] column)
CREATE TABLE facility_alternate_names (
  id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  facility_id    integer NOT NULL REFERENCES healthcare_facilities(id) ON DELETE CASCADE,
  alternate_name text NOT NULL CHECK (char_length(btrim(alternate_name)) BETWEEN 2 AND 200),
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX facility_alternate_names_uq ON facility_alternate_names (facility_id, lower(alternate_name));
INSERT INTO facility_alternate_names (facility_id, alternate_name)
SELECT DISTINCT ON (f.id, lower(btrim(n))) f.id, btrim(n)
  FROM healthcare_facilities f, unnest(f.alternate_names) AS n
 WHERE char_length(btrim(n)) >= 2;
ALTER TABLE healthcare_facilities DROP COLUMN alternate_names;

-- =====================================================================
-- C. FACILITY LOCATIONS (1:1)
-- =====================================================================
CREATE TABLE facility_locations (
  id                        integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  facility_id               integer NOT NULL UNIQUE REFERENCES healthcare_facilities(id) ON DELETE CASCADE,
  address_line              text CHECK (char_length(address_line) <= 300),   -- building, street, landmark
  barangay_id               integer REFERENCES barangays(id) ON DELETE SET NULL,
  district_id               smallint REFERENCES health_districts(id) ON DELETE SET NULL, -- explicit district; else the barangay's
  city                      text NOT NULL DEFAULT 'Lipa City' CHECK (char_length(btrim(city)) BETWEEN 2 AND 80),
  province                  text NOT NULL DEFAULT 'Batangas' CHECK (char_length(btrim(province)) BETWEEN 2 AND 80),
  latitude                  numeric(9,6),     -- WGS 84 (EPSG:4326), decimal degrees
  longitude                 numeric(10,6),
  coordinate_source         text CHECK (coordinate_source IN ('manual_entry', 'map_selection', 'geocoding', 'gps_capture',
                                         'pasted', 'openstreetmap', 'csv_import', 'field_validation', 'official_record')),
  location_source_id        integer REFERENCES data_sources(id) ON DELETE SET NULL,
  gps_accuracy_meters       numeric(8,2) CHECK (gps_accuracy_meters IS NULL OR gps_accuracy_meters BETWEEN 0 AND 100000),
  boundary_distance_meters  numeric(8,1) CHECK (boundary_distance_meters IS NULL OR boundary_distance_meters >= 0), -- >0: slightly outside the boundary
  verification_status       text NOT NULL DEFAULT 'pending_verification'
                              CHECK (verification_status IN ('pending_verification', 'verified', 'requires_correction')),
  verification_notes        text CHECK (char_length(verification_notes) <= 1000),
  shared_location_confirmed boolean NOT NULL DEFAULT false,   -- several facilities verified in one building
  verified_by               integer REFERENCES users(id) ON DELETE SET NULL,
  collected_at              timestamptz,
  verified_at               timestamptz,
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT facility_location_pair      CHECK ((latitude IS NULL) = (longitude IS NULL)),
  CONSTRAINT facility_location_lat_range CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90),
  CONSTRAINT facility_location_lng_range CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180),
  -- study-area envelope (the API also tests the exact Lipa City boundary polygon)
  CONSTRAINT facility_location_lipa_envelope CHECK (latitude IS NULL OR (latitude BETWEEN 13.80 AND 14.10 AND longitude BETWEEN 121.00 AND 121.35)),
  CONSTRAINT facility_location_verified_has_coords CHECK (verification_status <> 'verified' OR latitude IS NOT NULL),
  CONSTRAINT facility_location_verified_meta CHECK (verification_status <> 'verified' OR verified_at IS NOT NULL),
  CONSTRAINT facility_location_source_when_located CHECK (latitude IS NULL OR coordinate_source IS NOT NULL)
);
CREATE INDEX facility_locations_barangay_idx ON facility_locations (barangay_id);
CREATE INDEX facility_locations_district_idx ON facility_locations (district_id);
CREATE INDEX facility_locations_latlng_idx ON facility_locations (latitude, longitude);
CREATE INDEX facility_locations_status_idx ON facility_locations (verification_status);
CREATE INDEX facility_locations_source_idx ON facility_locations (location_source_id);
CREATE INDEX facility_locations_verified_by_idx ON facility_locations (verified_by);
CREATE TRIGGER facility_locations_updated_at BEFORE UPDATE ON facility_locations FOR EACH ROW EXECUTE FUNCTION set_updated_at();

INSERT INTO facility_locations (facility_id, address_line, barangay_id, district_id, latitude, longitude, coordinate_source,
                                location_source_id, verification_status, verified_by, collected_at, verified_at, created_at)
SELECT id, street_address, barangay_id, health_district_id, latitude, longitude,
       CASE WHEN latitude IS NULL THEN NULL WHEN osm_id IS NOT NULL THEN 'openstreetmap' ELSE 'manual_entry' END,
       location_source_id,
       CASE WHEN location_status = 'verified' THEN 'verified' ELSE 'pending_verification' END,
       CASE WHEN location_status = 'verified' THEN last_verified_by END,
       CASE WHEN latitude IS NOT NULL THEN created_at END,
       CASE WHEN location_status = 'verified' THEN COALESCE(last_verified_at::timestamptz, updated_at) END,
       created_at
  FROM healthcare_facilities;

-- remove the old location columns from the facility table
ALTER TABLE healthcare_facilities DROP CONSTRAINT IF EXISTS facility_publish_rules;
ALTER TABLE healthcare_facilities DROP CONSTRAINT IF EXISTS facility_location_status;
ALTER TABLE healthcare_facilities DROP CONSTRAINT IF EXISTS facility_latlng_pair;
ALTER TABLE healthcare_facilities DROP CONSTRAINT IF EXISTS facility_lat_range;
ALTER TABLE healthcare_facilities DROP CONSTRAINT IF EXISTS facility_lng_range;
DROP INDEX IF EXISTS healthcare_facilities_name_location_uq;
DROP INDEX IF EXISTS healthcare_facilities_name_unlocated_uq;
DROP INDEX IF EXISTS healthcare_facilities_latlng_idx;
DROP INDEX IF EXISTS healthcare_facilities_barangay_idx;
-- artifacts of the earlier optional PostGIS migration, if it was ever applied
DROP TRIGGER IF EXISTS healthcare_facilities_geom ON healthcare_facilities;
DROP FUNCTION IF EXISTS healthcare_facilities_sync_geom();
ALTER TABLE healthcare_facilities DROP COLUMN IF EXISTS geom;
ALTER TABLE healthcare_facilities
  DROP COLUMN street_address,
  DROP COLUMN barangay_id,
  DROP COLUMN health_district_id,
  DROP COLUMN latitude,
  DROP COLUMN longitude,
  DROP COLUMN location_status,
  DROP COLUMN location_source_id;

-- indexes for the remaining foreign keys
CREATE INDEX healthcare_facilities_created_by_idx ON healthcare_facilities (created_by);
CREATE INDEX healthcare_facilities_updated_by_idx ON healthcare_facilities (updated_by);
CREATE INDEX healthcare_facilities_last_verified_by_idx ON healthcare_facilities (last_verified_by);
CREATE INDEX healthcare_facilities_primary_source_idx ON healthcare_facilities (primary_source_id);

-- candidate records that no administrator has reviewed yet are drafts (spec §10.11);
-- records without coordinates cannot be beyond draft (enforced below)
ALTER TABLE healthcare_facilities DISABLE TRIGGER healthcare_facilities_updated_at;  -- keep the records' real "last updated" dates
WITH candidates AS (
  SELECT f.id, f.publication_status AS old_status
    FROM healthcare_facilities f
   WHERE f.publication_status IN ('pending_verification', 'verified', 'requires_update', 'unpublished')
     AND (
       NOT EXISTS (SELECT 1 FROM facility_verifications v WHERE v.facility_id = f.id AND v.action <> 'import')
       OR EXISTS (SELECT 1 FROM facility_locations l WHERE l.facility_id = f.id AND l.latitude IS NULL)
     )
), moved AS (
  UPDATE healthcare_facilities f SET publication_status = 'draft'
    FROM candidates c WHERE f.id = c.id
  RETURNING f.id, c.old_status
)
INSERT INTO facility_verifications (facility_id, action, from_status, to_status, remarks)
SELECT id, 'return_to_draft', old_status, 'draft',
       'Migration 004: unreviewed candidate records are stored as drafts; coordinates are required beyond draft.'
  FROM moved;
ALTER TABLE healthcare_facilities ENABLE TRIGGER healthcare_facilities_updated_at;

-- =====================================================================
-- D. SERVICES
-- =====================================================================
CREATE TABLE service_keywords (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  service_id integer NOT NULL REFERENCES healthcare_services(id) ON DELETE CASCADE,
  keyword    text NOT NULL CHECK (char_length(btrim(keyword)) BETWEEN 1 AND 60),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX service_keywords_uq ON service_keywords (service_id, lower(keyword));
INSERT INTO service_keywords (service_id, keyword)
SELECT DISTINCT ON (s.id, lower(btrim(k))) s.id, btrim(k)
  FROM healthcare_services s, unnest(s.synonyms) AS k
 WHERE char_length(btrim(k)) >= 1;
ALTER TABLE healthcare_services DROP COLUMN synonyms;

ALTER TABLE healthcare_services ADD COLUMN service_status text NOT NULL DEFAULT 'active'
  CHECK (service_status IN ('active', 'inactive'));
UPDATE healthcare_services SET service_status = CASE WHEN is_active THEN 'active' ELSE 'inactive' END;
ALTER TABLE healthcare_services DROP COLUMN is_active;

-- facility_services: surrogate key, unique pair, per-assignment verification
ALTER TABLE facility_services DROP CONSTRAINT facility_services_pkey;
ALTER TABLE facility_services ADD COLUMN id integer GENERATED ALWAYS AS IDENTITY;
ALTER TABLE facility_services ADD CONSTRAINT facility_services_pkey PRIMARY KEY (id);
ALTER TABLE facility_services ADD CONSTRAINT facility_services_facility_service_uq UNIQUE (facility_id, service_id);
ALTER TABLE facility_services RENAME COLUMN schedule_notes TO service_schedule;
ALTER TABLE facility_services RENAME COLUMN notes TO service_notes;
ALTER TABLE facility_services ADD COLUMN verification_status text NOT NULL DEFAULT 'pending_verification'
  CHECK (verification_status IN ('pending_verification', 'verified', 'requires_correction'));
UPDATE facility_services SET verification_status = 'verified'
 WHERE availability_status <> 'pending_verification' AND last_verified_at IS NOT NULL AND verified_by IS NOT NULL;
ALTER TABLE facility_services ADD CONSTRAINT facility_services_verified_needs_status
  CHECK (verification_status <> 'verified' OR availability_status <> 'pending_verification');
CREATE INDEX facility_services_verified_by_idx ON facility_services (verified_by);
CREATE INDEX facility_services_updated_by_idx ON facility_services (updated_by);
CREATE INDEX facility_services_source_idx ON facility_services (source_id);
CREATE INDEX facility_services_verification_idx ON facility_services (verification_status);

-- =====================================================================
-- E. SCHEDULE EXCEPTIONS, BOUNDARIES, SETTINGS
-- =====================================================================
CREATE TABLE facility_schedule_exceptions (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  facility_id integer NOT NULL REFERENCES healthcare_facilities(id) ON DELETE CASCADE,
  start_date  date NOT NULL,
  end_date    date NOT NULL,
  is_closed   boolean NOT NULL DEFAULT true,
  opens_at    time,
  closes_at   time,
  description text NOT NULL CHECK (char_length(btrim(description)) BETWEEN 3 AND 200),
  created_by  integer REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT schedule_exception_dates CHECK (end_date >= start_date AND end_date - start_date <= 366),
  CONSTRAINT schedule_exception_hours CHECK (
    (is_closed AND opens_at IS NULL AND closes_at IS NULL)
    OR (NOT is_closed AND opens_at IS NOT NULL AND closes_at IS NOT NULL AND opens_at <> closes_at))
);
CREATE INDEX facility_schedule_exceptions_facility_idx ON facility_schedule_exceptions (facility_id, end_date);
CREATE INDEX facility_schedule_exceptions_created_by_idx ON facility_schedule_exceptions (created_by);
CREATE TRIGGER facility_schedule_exceptions_updated_at BEFORE UPDATE ON facility_schedule_exceptions FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- geographic study boundary (GeoJSON geometry; PostGIS geography column added by 005 when available)
CREATE TABLE city_boundaries (
  id            smallint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name          text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 80),
  province      text CHECK (char_length(province) <= 80),
  psgc_code     text UNIQUE CHECK (psgc_code ~ '^[0-9]{9,10}$'),
  boundary      jsonb NOT NULL CHECK (boundary ->> 'type' IN ('Polygon', 'MultiPolygon')),
  min_lat       numeric(9,6) NOT NULL,
  min_lng       numeric(10,6) NOT NULL,
  max_lat       numeric(9,6) NOT NULL,
  max_lng       numeric(10,6) NOT NULL,
  source        text CHECK (char_length(source) <= 200),
  source_url    text CHECK (source_url IS NULL OR source_url ~* '^https?://'),
  license       text CHECK (char_length(license) <= 80),
  retrieved_on  date,
  is_study_area boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (min_lat < max_lat AND min_lng < max_lng)
);
CREATE UNIQUE INDEX city_boundaries_one_study_area ON city_boundaries (is_study_area) WHERE is_study_area;
CREATE TRIGGER city_boundaries_updated_at BEFORE UPDATE ON city_boundaries FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE barangays ADD COLUMN boundary jsonb CHECK (boundary IS NULL OR boundary ->> 'type' IN ('Polygon', 'MultiPolygon'));
ALTER TABLE barangays ADD COLUMN boundary_source text CHECK (char_length(boundary_source) <= 200);

CREATE TABLE system_settings (
  key         text PRIMARY KEY CHECK (key ~ '^[a-z_]{3,60}$'),
  value       jsonb NOT NULL,
  description text,
  updated_by  integer REFERENCES users(id) ON DELETE SET NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX system_settings_updated_by_idx ON system_settings (updated_by);
INSERT INTO system_settings (key, value, description) VALUES
  ('registration_enabled',       'true',  'Allow residents to create accounts.'),
  ('require_email_verification', 'true',  'Residents must verify their email address before they can sign in.'),
  ('stale_after_days',           '180',   'A published record is flagged for review when its last verification is older than this many days.'),
  ('location_overlap_meters',    '10',    'Different facilities closer than this are flagged for review unless the shared building is confirmed.'),
  ('site_contact_email',         '""',    'Public contact email shown on the About page (empty to hide).'),
  ('public_notice',              '""',    'Optional announcement shown at the top of public pages (empty to hide).'),
  ('show_admin_names_publicly',  'false', 'Show the name of the administrator who last updated a record on public pages (otherwise the organization is shown).')
ON CONFLICT (key) DO NOTHING;

-- more verification history actions
ALTER TABLE facility_verifications DROP CONSTRAINT facility_verifications_action_check;
ALTER TABLE facility_verifications ADD CONSTRAINT facility_verifications_action_check CHECK (action IN (
  'create', 'import', 'edit', 'submit', 'verify', 'publish', 'unpublish', 'request_update', 'return_to_draft',
  'archive', 'restore', 'verify_location', 'request_location_correction', 'verify_services'));
CREATE INDEX facility_verifications_source_idx ON facility_verifications (source_id);
CREATE INDEX facility_verifications_performed_by_idx ON facility_verifications (performed_by);

CREATE INDEX facility_contacts_source_idx ON facility_contacts (source_id);
CREATE INDEX facility_images_uploaded_by_idx ON facility_images (uploaded_by);

-- =====================================================================
-- F. CROSS-TABLE INTEGRITY RULES (checked at COMMIT)
-- =====================================================================
-- Publication rules: beyond draft a facility needs coordinates; a published facility needs a verified
-- location, an ownership type, a verification date, and a confirmed operational status.
CREATE OR REPLACE FUNCTION check_facility_publication_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  fid        integer;
  f          record;
  loc_lat    numeric;
  loc_status text;
BEGIN
  -- (separate branches: NEW has no facility_id column on healthcare_facilities)
  IF TG_TABLE_NAME = 'healthcare_facilities' THEN fid := NEW.id; ELSE fid := NEW.facility_id; END IF;
  SELECT * INTO f FROM healthcare_facilities WHERE id = fid;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT latitude, verification_status INTO loc_lat, loc_status FROM facility_locations WHERE facility_id = fid;
  IF f.publication_status NOT IN ('draft', 'archived') AND loc_lat IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'facility_coordinates_required',
      MESSAGE = format('Facility %s needs coordinates before it can leave draft status.', f.facility_code);
  END IF;
  IF f.publication_status = 'published' AND (
       loc_status IS DISTINCT FROM 'verified'
       OR f.ownership_type_id IS NULL
       OR f.last_verified_at IS NULL
       OR f.operational_status NOT IN ('operational', 'temporarily_closed')) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'facility_publish_rules',
      MESSAGE = format('Facility %s cannot be published: it needs a verified location, an ownership type, a verification date, and a confirmed operational status.', f.facility_code);
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER healthcare_facilities_publication_rules
  AFTER INSERT OR UPDATE ON healthcare_facilities DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION check_facility_publication_rules();
CREATE CONSTRAINT TRIGGER facility_locations_publication_rules
  AFTER INSERT OR UPDATE ON facility_locations DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION check_facility_publication_rules();

-- Duplicate prevention: two active facilities with the same normalized name may not be within 25 m of
-- each other, and two unlocated ones may not share the same name and barangay.
CREATE OR REPLACE FUNCTION normalize_facility_name(n text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT btrim(regexp_replace(lower(n), '[^a-z0-9]+', ' ', 'g'))
$$;

CREATE OR REPLACE FUNCTION check_facility_duplicate() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  fid integer;
  me  record;
  other_code text;
BEGIN
  IF TG_TABLE_NAME = 'healthcare_facilities' THEN fid := NEW.id; ELSE fid := NEW.facility_id; END IF;
  SELECT f.id, f.archived_at, normalize_facility_name(f.name) AS nname, l.latitude, l.longitude, l.barangay_id
    INTO me FROM healthcare_facilities f LEFT JOIN facility_locations l ON l.facility_id = f.id WHERE f.id = fid;
  IF NOT FOUND OR me.archived_at IS NOT NULL THEN RETURN NULL; END IF;
  SELECT o.facility_code INTO other_code
    FROM healthcare_facilities o LEFT JOIN facility_locations ol ON ol.facility_id = o.id
   WHERE o.id <> me.id AND o.archived_at IS NULL AND normalize_facility_name(o.name) = me.nname
     AND (
       (me.latitude IS NOT NULL AND ol.latitude IS NOT NULL
        AND abs(ol.latitude - me.latitude) < 0.0005 AND abs(ol.longitude - me.longitude) < 0.0005
        AND 6371000 * 2 * asin(sqrt(power(sin(radians((ol.latitude - me.latitude)::float8) / 2), 2)
            + cos(radians(me.latitude::float8)) * cos(radians(ol.latitude::float8))
            * power(sin(radians((ol.longitude - me.longitude)::float8) / 2), 2))) < 25)
       OR (me.latitude IS NULL AND ol.latitude IS NULL AND me.barangay_id IS NOT DISTINCT FROM ol.barangay_id)
     )
   LIMIT 1;
  IF other_code IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = '23505', CONSTRAINT = 'facility_duplicate',
      MESSAGE = format('A facility with the same name already exists at this location (%s).', other_code);
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER healthcare_facilities_duplicate_check
  AFTER INSERT OR UPDATE OF name, archived_at ON healthcare_facilities DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION check_facility_duplicate();
CREATE CONSTRAINT TRIGGER facility_locations_duplicate_check
  AFTER INSERT OR UPDATE OF latitude, longitude, barangay_id ON facility_locations DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION check_facility_duplicate();
