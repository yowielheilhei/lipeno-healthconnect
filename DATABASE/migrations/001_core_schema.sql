-- =====================================================================
-- 001_core_schema.sql
-- Normalized relational schema for Lipeño HealthConnect.
-- Plain PostgreSQL (13+). PostGIS is optional (see 003_postgis_optional.sql).
-- =====================================================================

-- ---------- helpers ----------
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- =====================================================================
-- ACCESS CONTROL
-- =====================================================================
CREATE TABLE roles (
  id          smallint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code        text NOT NULL UNIQUE CHECK (code ~ '^[a-z_]{3,40}$'),
  name        text NOT NULL,
  description text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id                    integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  username              text NOT NULL CHECK (username ~ '^[A-Za-z0-9._-]{3,40}$'),
  email                 text NOT NULL CHECK (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' AND char_length(email) <= 254),
  full_name             text NOT NULL CHECK (char_length(btrim(full_name)) BETWEEN 2 AND 120),
  position_title        text CHECK (char_length(position_title) <= 120),
  organization          text CHECK (char_length(organization) <= 160),
  password_hash         text NOT NULL,
  must_change_password  boolean NOT NULL DEFAULT false,
  is_active             boolean NOT NULL DEFAULT true,
  failed_login_attempts smallint NOT NULL DEFAULT 0,
  locked_until          timestamptz,
  last_login_at         timestamptz,
  password_changed_at   timestamptz,
  created_by            integer REFERENCES users(id) ON DELETE SET NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  archived_at           timestamptz
);
CREATE UNIQUE INDEX users_username_lower_uq ON users (lower(username));
CREATE UNIQUE INDEX users_email_lower_uq    ON users (lower(email));
CREATE TRIGGER users_updated_at BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE user_roles (
  user_id     integer  NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id     smallint NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
  assigned_by integer  REFERENCES users(id) ON DELETE SET NULL,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, role_id)
);
CREATE INDEX user_roles_role_idx ON user_roles (role_id);

-- =====================================================================
-- GEOGRAPHY
-- =====================================================================
CREATE TABLE health_districts (
  id          smallint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code        text NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9_]{2,40}$'),
  name        text NOT NULL,
  description text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);
CREATE UNIQUE INDEX health_districts_name_lower_uq ON health_districts (lower(name));
CREATE TRIGGER health_districts_updated_at BEFORE UPDATE ON health_districts FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE barangays (
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name            text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 120),
  psgc_code       text UNIQUE CHECK (psgc_code ~ '^[0-9]{9,10}$'),
  district_id     smallint REFERENCES health_districts(id) ON DELETE SET NULL,
  classification  text CHECK (classification IN ('urban', 'rural')),
  centroid_lat    numeric(9,6) CHECK (centroid_lat BETWEEN 13.80 AND 14.10),
  centroid_lng    numeric(9,6) CHECK (centroid_lng BETWEEN 121.00 AND 121.35),
  osm_relation_id bigint UNIQUE,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  archived_at     timestamptz
);
CREATE UNIQUE INDEX barangays_name_lower_uq ON barangays (lower(name));
CREATE INDEX barangays_district_idx ON barangays (district_id);
CREATE TRIGGER barangays_updated_at BEFORE UPDATE ON barangays FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- =====================================================================
-- CLASSIFICATION
-- =====================================================================
CREATE TABLE ownership_types (
  id          smallint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code        text NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9_]{2,40}$'),
  name        text NOT NULL,
  description text,
  color       text NOT NULL DEFAULT '#687076' CHECK (color ~ '^#[0-9a-fA-F]{6}$'),
  sort_order  smallint NOT NULL DEFAULT 100,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);
CREATE UNIQUE INDEX ownership_types_name_lower_uq ON ownership_types (lower(name));
CREATE TRIGGER ownership_types_updated_at BEFORE UPDATE ON ownership_types FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE facility_categories (
  id          smallint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code        text NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9_]{2,40}$'),
  name        text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 80),
  description text,
  icon        text NOT NULL DEFAULT '📍' CHECK (char_length(icon) BETWEEN 1 AND 8),
  color       text NOT NULL DEFAULT '#687076' CHECK (color ~ '^#[0-9a-fA-F]{6}$'),
  sort_order  smallint NOT NULL DEFAULT 100,
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);
CREATE UNIQUE INDEX facility_categories_name_lower_uq ON facility_categories (lower(name));
CREATE TRIGGER facility_categories_updated_at BEFORE UPDATE ON facility_categories FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE service_categories (
  id          smallint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code        text NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9_]{2,40}$'),
  name        text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 80),
  description text,
  icon        text NOT NULL DEFAULT '•' CHECK (char_length(icon) BETWEEN 1 AND 8),
  sort_order  smallint NOT NULL DEFAULT 100,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);
CREATE UNIQUE INDEX service_categories_name_lower_uq ON service_categories (lower(name));
CREATE TRIGGER service_categories_updated_at BEFORE UPDATE ON service_categories FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE healthcare_services (
  id                  integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code                text NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9_]{2,60}$'),
  name                text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 120),
  service_category_id smallint NOT NULL REFERENCES service_categories(id) ON DELETE RESTRICT,
  description         text,
  synonyms            text[] NOT NULL DEFAULT '{}',   -- extra search terms (e.g. "CT", "computed tomography", "bakuna")
  icon                text CHECK (char_length(icon) BETWEEN 1 AND 8),
  sort_order          smallint NOT NULL DEFAULT 100,
  is_active           boolean NOT NULL DEFAULT true,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  archived_at         timestamptz
);
CREATE UNIQUE INDEX healthcare_services_name_lower_uq ON healthcare_services (lower(name));
CREATE INDEX healthcare_services_category_idx ON healthcare_services (service_category_id);
CREATE TRIGGER healthcare_services_updated_at BEFORE UPDATE ON healthcare_services FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- =====================================================================
-- PROVENANCE
-- =====================================================================
CREATE TABLE data_sources (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 160),
  source_type text NOT NULL CHECK (source_type IN (
                 'government', 'health_office', 'doh', 'nhfr', 'philhealth',
                 'official_website', 'official_social_media', 'openstreetmap',
                 'mapping_platform', 'direct_coordination', 'field_validation',
                 'project_beneficiary', 'other')),
  url         text CHECK (url IS NULL OR url ~* '^https?://'),
  license     text,
  attribution text,
  notes       text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);
CREATE UNIQUE INDEX data_sources_name_lower_uq ON data_sources (lower(name));
CREATE TRIGGER data_sources_updated_at BEFORE UPDATE ON data_sources FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- =====================================================================
-- FACILITIES
-- =====================================================================
CREATE SEQUENCE facility_code_seq START 1;

CREATE TABLE healthcare_facilities (
  id                         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  facility_code              text NOT NULL UNIQUE
                               DEFAULT ('LHC-' || lpad(nextval('facility_code_seq')::text, 5, '0')),
  name                       text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 3 AND 200),
  alternate_names            text[] NOT NULL DEFAULT '{}',
  category_id                smallint NOT NULL REFERENCES facility_categories(id) ON DELETE RESTRICT,
  ownership_type_id          smallint REFERENCES ownership_types(id) ON DELETE RESTRICT, -- NULL = not yet verified
  managing_institution       text CHECK (char_length(managing_institution) <= 200),
  description                text CHECK (char_length(description) <= 4000),
  street_address             text CHECK (char_length(street_address) <= 300),
  barangay_id                integer REFERENCES barangays(id) ON DELETE SET NULL,
  -- explicit district (e.g. district health centers); otherwise the barangay's district applies
  health_district_id         smallint REFERENCES health_districts(id) ON DELETE SET NULL,
  latitude                   numeric(9,6),
  longitude                  numeric(9,6),
  location_status            text NOT NULL DEFAULT 'unlocated'
                               CHECK (location_status IN ('unlocated', 'mapped', 'verified')),
  location_source_id         integer REFERENCES data_sources(id) ON DELETE SET NULL,
  is_24_hours                boolean NOT NULL DEFAULT false,
  hours_notes                text CHECK (char_length(hours_notes) <= 500),
  access_restrictions        text CHECK (char_length(access_restrictions) <= 1000),
  service_availability_notes text CHECK (char_length(service_availability_notes) <= 1000),
  operational_status         text NOT NULL DEFAULT 'unknown'
                               CHECK (operational_status IN ('operational', 'temporarily_closed', 'permanently_closed', 'unknown')),
  workflow_status            text NOT NULL DEFAULT 'draft'
                               CHECK (workflow_status IN ('draft', 'pending_verification', 'verified', 'published', 'requires_update', 'archived')),
  primary_source_id          integer REFERENCES data_sources(id) ON DELETE SET NULL,
  source_reference           text CHECK (char_length(source_reference) <= 500),
  osm_type                   text CHECK (osm_type IN ('node', 'way', 'relation')),
  osm_id                     bigint,
  last_verified_at           date,
  last_verified_by           integer REFERENCES users(id) ON DELETE SET NULL,
  verification_notes         text CHECK (char_length(verification_notes) <= 2000),
  published_at               timestamptz,
  created_by                 integer REFERENCES users(id) ON DELETE SET NULL,
  updated_by                 integer REFERENCES users(id) ON DELETE SET NULL,
  created_at                 timestamptz NOT NULL DEFAULT now(),
  updated_at                 timestamptz NOT NULL DEFAULT now(),
  archived_at                timestamptz,

  CONSTRAINT facility_latlng_pair      CHECK ((latitude IS NULL) = (longitude IS NULL)),
  -- broad envelope around Lipa City; the API additionally tests the exact city boundary polygon
  CONSTRAINT facility_lat_range        CHECK (latitude  IS NULL OR latitude  BETWEEN 13.80 AND 14.10),
  CONSTRAINT facility_lng_range        CHECK (longitude IS NULL OR longitude BETWEEN 121.00 AND 121.35),
  CONSTRAINT facility_location_status  CHECK ((latitude IS NULL) = (location_status = 'unlocated')),
  CONSTRAINT facility_archived_state   CHECK ((workflow_status = 'archived') = (archived_at IS NOT NULL)),
  -- nothing reaches the public map without a verified location and a known ownership type
  CONSTRAINT facility_publish_rules    CHECK (workflow_status <> 'published' OR (
                                         location_status = 'verified'
                                         AND ownership_type_id IS NOT NULL
                                         AND last_verified_at IS NOT NULL
                                         AND operational_status IN ('operational', 'temporarily_closed'))),
  CONSTRAINT facility_osm_unique       UNIQUE (osm_type, osm_id)
);
-- duplicate prevention (the API also checks same-name records within 150 m):
--   located records: same normalised name at (almost) the same position (~110 m grid)
--   unlocated records: same normalised name in the same barangay
-- Chain branches (e.g. several pharmacies of one brand) stay possible at different locations.
CREATE UNIQUE INDEX healthcare_facilities_name_location_uq
  ON healthcare_facilities (lower(regexp_replace(btrim(name), '\s+', ' ', 'g')), round(latitude, 3), round(longitude, 3))
  WHERE archived_at IS NULL AND latitude IS NOT NULL;
CREATE UNIQUE INDEX healthcare_facilities_name_unlocated_uq
  ON healthcare_facilities (lower(regexp_replace(btrim(name), '\s+', ' ', 'g')), COALESCE(barangay_id, 0))
  WHERE archived_at IS NULL AND latitude IS NULL;
CREATE INDEX healthcare_facilities_category_idx  ON healthcare_facilities (category_id);
CREATE INDEX healthcare_facilities_ownership_idx ON healthcare_facilities (ownership_type_id);
CREATE INDEX healthcare_facilities_barangay_idx  ON healthcare_facilities (barangay_id);
CREATE INDEX healthcare_facilities_workflow_idx  ON healthcare_facilities (workflow_status);
CREATE INDEX healthcare_facilities_latlng_idx    ON healthcare_facilities (latitude, longitude);
CREATE INDEX healthcare_facilities_verified_idx  ON healthcare_facilities (last_verified_at);
CREATE INDEX healthcare_facilities_public_idx    ON healthcare_facilities (category_id) WHERE workflow_status = 'published';
CREATE TRIGGER healthcare_facilities_updated_at BEFORE UPDATE ON healthcare_facilities FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Healthcare administrators may only edit the facilities assigned to them
CREATE TABLE user_facility_assignments (
  user_id     integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  facility_id integer NOT NULL REFERENCES healthcare_facilities(id) ON DELETE CASCADE,
  assigned_by integer REFERENCES users(id) ON DELETE SET NULL,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, facility_id)
);
CREATE INDEX user_facility_assignments_facility_idx ON user_facility_assignments (facility_id);

CREATE TABLE facility_contacts (
  id           integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  facility_id  integer NOT NULL REFERENCES healthcare_facilities(id) ON DELETE CASCADE,
  contact_type text NOT NULL CHECK (contact_type IN ('landline', 'mobile', 'hotline', 'fax', 'email', 'website', 'facebook', 'other_social')),
  value        text NOT NULL CHECK (char_length(btrim(value)) BETWEEN 3 AND 300),
  label        text CHECK (char_length(label) <= 80),
  is_primary   boolean NOT NULL DEFAULT false,
  sort_order   smallint NOT NULL DEFAULT 0,
  source_id    integer REFERENCES data_sources(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (facility_id, contact_type, value)
);
CREATE INDEX facility_contacts_facility_idx ON facility_contacts (facility_id);
CREATE TRIGGER facility_contacts_updated_at BEFORE UPDATE ON facility_contacts FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE facility_operating_hours (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  facility_id integer NOT NULL REFERENCES healthcare_facilities(id) ON DELETE CASCADE,
  day_of_week smallint NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),  -- 0 = Sunday … 6 = Saturday
  opens_at    time,
  closes_at   time,                                                   -- earlier than opens_at = past midnight
  is_closed   boolean NOT NULL DEFAULT false,
  notes       text CHECK (char_length(notes) <= 200),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hours_open_or_closed CHECK (
    (is_closed AND opens_at IS NULL AND closes_at IS NULL)
    OR (NOT is_closed AND opens_at IS NOT NULL AND closes_at IS NOT NULL AND opens_at <> closes_at))
);
CREATE UNIQUE INDEX facility_operating_hours_uq ON facility_operating_hours (facility_id, day_of_week, COALESCE(opens_at, '00:00'));
CREATE TRIGGER facility_operating_hours_updated_at BEFORE UPDATE ON facility_operating_hours FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE facility_images (
  id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  facility_id   integer NOT NULL REFERENCES healthcare_facilities(id) ON DELETE CASCADE,
  file_name     text NOT NULL UNIQUE CHECK (file_name ~ '^[a-z0-9-]+\.(jpg|png|webp)$'),
  original_name text CHECK (char_length(original_name) <= 255),
  mime_type     text NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
  size_bytes    integer NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10485760),
  caption       text CHECK (char_length(caption) <= 200),
  credit        text CHECK (char_length(credit) <= 200),
  is_primary    boolean NOT NULL DEFAULT false,
  uploaded_by   integer REFERENCES users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX facility_images_facility_idx ON facility_images (facility_id);
CREATE UNIQUE INDEX facility_images_one_primary ON facility_images (facility_id) WHERE is_primary;

-- many-to-many: facility <-> service, with administratively verified availability
CREATE TABLE facility_services (
  facility_id         integer NOT NULL REFERENCES healthcare_facilities(id) ON DELETE CASCADE,
  service_id          integer NOT NULL REFERENCES healthcare_services(id) ON DELETE RESTRICT,
  availability_status text NOT NULL DEFAULT 'pending_verification'
                        CHECK (availability_status IN ('offered', 'temporarily_unavailable', 'scheduled', 'referral_only', 'not_offered', 'pending_verification')),
  schedule_notes      text CHECK (char_length(schedule_notes) <= 300),
  notes               text CHECK (char_length(notes) <= 500),
  source_id           integer REFERENCES data_sources(id) ON DELETE SET NULL,
  last_verified_at    date,
  verified_by         integer REFERENCES users(id) ON DELETE SET NULL,
  updated_by          integer REFERENCES users(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (facility_id, service_id)
);
CREATE INDEX facility_services_service_status_idx ON facility_services (service_id, availability_status);
CREATE TRIGGER facility_services_updated_at BEFORE UPDATE ON facility_services FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- verification / workflow history
CREATE TABLE facility_verifications (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  facility_id  integer NOT NULL REFERENCES healthcare_facilities(id) ON DELETE CASCADE,
  action       text NOT NULL CHECK (action IN ('create', 'import', 'edit', 'submit', 'verify', 'publish', 'unpublish',
                                               'request_update', 'return_to_draft', 'archive', 'restore')),
  from_status  text,
  to_status    text,
  remarks      text CHECK (char_length(remarks) <= 2000),
  source_id    integer REFERENCES data_sources(id) ON DELETE SET NULL,
  performed_by integer REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX facility_verifications_facility_idx ON facility_verifications (facility_id, created_at DESC);

-- =====================================================================
-- AUDIT + SESSIONS
-- =====================================================================
CREATE TABLE activity_logs (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     integer REFERENCES users(id) ON DELETE SET NULL,
  username    text,
  action      text NOT NULL,
  entity_type text,
  entity_id   text,
  summary     text,
  details     jsonb,
  ip_address  inet,
  user_agent  text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX activity_logs_created_idx ON activity_logs (created_at DESC);
CREATE INDEX activity_logs_entity_idx  ON activity_logs (entity_type, entity_id);
CREATE INDEX activity_logs_user_idx    ON activity_logs (user_id);

-- express-session store (connect-pg-simple)
CREATE TABLE session (
  sid    varchar NOT NULL PRIMARY KEY,
  sess   json NOT NULL,
  expire timestamp(6) NOT NULL
);
CREATE INDEX session_expire_idx ON session (expire);
