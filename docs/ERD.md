# Entity-relationship diagram

Database after migrations 001–007 (PostgreSQL 18 with PostGIS 3.7). 32 application tables, the view
`user_display_names`, and PostGIS's own `spatial_ref_sys` table.
The diagrams are split by area so they stay readable. Each diagram shows the keys and the columns that matter for the
relationships; [DATABASE.md](DATABASE.md) lists every column, constraint, and index.

Notation: `||--||` exactly one, `||--o|` zero or one, `||--o{` zero or more, `|o--o{` optional parent.
PK = primary key, FK = foreign key, UK = unique.

## 1. Overview

```mermaid
erDiagram
  USERS ||--o| USER_PROFILES : "has profile"
  USERS ||--o{ USER_ROLES : "has"
  ROLES ||--o{ USER_ROLES : "granted as"
  USERS ||--o{ ADMINISTRATOR_FACILITIES : "may edit"
  USERS ||--o{ USER_FAVORITES : "saves"
  USERS ||--o{ ADMIN_ACCESS_REQUESTS : "requests"
  HEALTHCARE_FACILITIES ||--o{ ADMINISTRATOR_FACILITIES : "assigned to"
  HEALTHCARE_FACILITIES ||--o{ USER_FAVORITES : "saved in"
  HEALTHCARE_FACILITIES ||--|| FACILITY_LOCATIONS : "located at"
  HEALTHCARE_FACILITIES ||--o{ FACILITY_SERVICES : "offers"
  HEALTHCARE_SERVICES ||--o{ FACILITY_SERVICES : "offered by"
  SERVICE_CATEGORIES ||--o{ HEALTHCARE_SERVICES : "groups"
  FACILITY_CATEGORIES ||--o{ HEALTHCARE_FACILITIES : "primary category"
  FACILITY_CATEGORIES ||--o{ FACILITY_CATEGORY_ASSIGNMENTS : "additional"
  HEALTHCARE_FACILITIES ||--o{ FACILITY_CATEGORY_ASSIGNMENTS : "has"
  OWNERSHIP_TYPES |o--o{ HEALTHCARE_FACILITIES : "owns"
  BARANGAYS |o--o{ FACILITY_LOCATIONS : "contains"
  HEALTH_DISTRICTS |o--o{ BARANGAYS : "covers"
  DATA_SOURCES |o--o{ HEALTHCARE_FACILITIES : "documents"
  HEALTHCARE_FACILITIES ||--o{ FACILITY_VERIFICATIONS : "history"
```

## 2. Accounts and access control

```mermaid
erDiagram
  USERS {
    int id PK
    text username UK "optional; administrators"
    text email UK "case-insensitive"
    text password_hash "bcrypt cost 12"
    text account_status "pending_verification, active, suspended, invited"
    timestamptz email_verified_at
    text pending_email "awaiting confirmation"
    bool must_change_password
    smallint failed_login_attempts
    timestamptz locked_until
    timestamptz terms_accepted_at
    timestamptz privacy_accepted_at
    text policy_version
    int created_by FK
    timestamptz archived_at "administrators are archived"
  }
  USER_PROFILES {
    int user_id PK,FK
    text first_name
    text last_name
    int barangay_id FK "optional"
    text position_title "administrators"
    text organization "administrators"
  }
  ROLES {
    smallint id PK
    text code UK "super_admin, healthcare_admin, registered_user"
    text name
  }
  USER_ROLES {
    int user_id PK,FK
    smallint role_id PK,FK
    int assigned_by FK
  }
  ADMINISTRATOR_FACILITIES {
    int user_id PK,FK
    int facility_id PK,FK
    int assigned_by FK
  }
  USER_FAVORITES {
    int user_id PK,FK
    int facility_id PK,FK
    timestamptz created_at
  }
  EMAIL_VERIFICATION_TOKENS {
    bigint id PK
    int user_id FK
    text purpose "verify_email, change_email, invitation"
    text email
    text token_hash UK "SHA-256"
    timestamptz expires_at
    timestamptz used_at
  }
  PASSWORD_RESET_TOKENS {
    bigint id PK
    int user_id FK
    text token_hash UK "SHA-256"
    timestamptz expires_at "1 hour"
    timestamptz used_at
    inet requested_ip
  }
  ADMIN_ACCESS_REQUESTS {
    int id PK
    int user_id FK "one pending per user"
    smallint requested_role_id FK
    text organization
    text position_title
    int facility_id FK
    text reason
    text status "pending, approved, rejected, cancelled"
    int reviewed_by FK
    text review_notes
  }
  ACTIVITY_LOGS {
    bigint id PK
    int user_id FK "set null when a resident deletes the account"
    text action
    text entity_type
    text entity_id
    jsonb details
    inet ip_address
  }
  BARANGAYS {
    int id PK
  }
  HEALTHCARE_FACILITIES {
    int id PK
  }

  USERS ||--o| USER_PROFILES : "has"
  USERS ||--o{ USER_ROLES : "has"
  ROLES ||--o{ USER_ROLES : "granted as"
  USERS ||--o{ ADMINISTRATOR_FACILITIES : "may edit"
  HEALTHCARE_FACILITIES ||--o{ ADMINISTRATOR_FACILITIES : "assigned to"
  USERS ||--o{ USER_FAVORITES : "saves"
  HEALTHCARE_FACILITIES ||--o{ USER_FAVORITES : "saved in"
  USERS ||--o{ EMAIL_VERIFICATION_TOKENS : "receives"
  USERS ||--o{ PASSWORD_RESET_TOKENS : "receives"
  USERS ||--o{ ADMIN_ACCESS_REQUESTS : "submits"
  ROLES ||--o{ ADMIN_ACCESS_REQUESTS : "requested"
  HEALTHCARE_FACILITIES |o--o{ ADMIN_ACCESS_REQUESTS : "concerns"
  USERS |o--o{ ACTIVITY_LOGS : "performs"
  BARANGAYS |o--o{ USER_PROFILES : "lives in"
```

## 3. Facilities, locations, and services

```mermaid
erDiagram
  HEALTHCARE_FACILITIES {
    int id PK
    text facility_code UK "LHC-00001"
    text name
    smallint primary_category_id FK
    smallint ownership_type_id FK "null = not yet verified"
    text managing_institution
    text description
    text additional_info
    bool is_24_hours
    text operational_status "operational, temporarily_closed, permanently_closed, unknown"
    text publication_status "draft, pending_verification, verified, published, unpublished, requires_update, archived"
    int primary_source_id FK
    text osm_type "UK with osm_id"
    bigint osm_id
    date last_verified_at
    int last_verified_by FK
    timestamptz published_at
    int created_by FK
    int updated_by FK
    timestamptz archived_at
  }
  FACILITY_LOCATIONS {
    int id PK
    int facility_id FK,UK "1:1"
    text address_line
    int barangay_id FK
    smallint district_id FK "else the barangay's district"
    text city "default Lipa City"
    text province "default Batangas"
    numeric latitude "WGS 84, 6 decimals"
    numeric longitude "WGS 84, 6 decimals"
    geography geographic_point "generated Point 4326 with GiST index, migration 005"
    text coordinate_source "manual_entry, map_selection, geocoding, gps_capture, pasted, ..."
    int location_source_id FK
    numeric gps_accuracy_meters
    numeric boundary_distance_meters
    text verification_status "pending_verification, verified, requires_correction"
    bool shared_location_confirmed
    int verified_by FK
    timestamptz collected_at
    timestamptz verified_at
  }
  FACILITY_CATEGORY_ASSIGNMENTS {
    int facility_id PK,FK
    smallint category_id PK,FK "never the primary category"
  }
  FACILITY_ALTERNATE_NAMES {
    int id PK
    int facility_id FK
    text alternate_name "UK per facility, case-insensitive"
  }
  FACILITY_CONTACTS {
    int id PK
    int facility_id FK
    text contact_type "landline, mobile, hotline, fax, email, website, facebook, other_social"
    text value
    bool is_primary
    int source_id FK
  }
  FACILITY_OPERATING_HOURS {
    int id PK
    int facility_id FK
    smallint day_of_week "0 = Sunday"
    time opens_at
    time closes_at
    bool is_closed
  }
  FACILITY_SCHEDULE_EXCEPTIONS {
    int id PK
    int facility_id FK
    date start_date
    date end_date
    bool is_closed
    time opens_at
    time closes_at
    text description "e.g. Christmas Day"
  }
  FACILITY_SERVICES {
    int id PK
    int facility_id FK "UK with service_id"
    int service_id FK
    text availability_status "offered, scheduled, temporarily_unavailable, referral_only, not_offered, pending_verification"
    text verification_status "pending_verification, verified, requires_correction"
    text service_schedule
    text service_notes
    int source_id FK
    date last_verified_at
    int verified_by FK
  }
  HEALTHCARE_SERVICES {
    int id PK
    text code UK
    text name UK
    smallint service_category_id FK
    text service_status "active, inactive"
    text icon
  }
  SERVICE_KEYWORDS {
    int id PK
    int service_id FK
    text keyword "UK per service, case-insensitive"
  }
  SERVICE_CATEGORIES {
    smallint id PK
    text code UK
    text name UK
  }
  FACILITY_IMAGES {
    int id PK
    int facility_id FK
    text file_name UK "random UUID name"
    text mime_type "jpeg, png, webp"
    bool is_primary "at most one per facility"
    int uploaded_by FK
  }
  FACILITY_VERIFICATIONS {
    bigint id PK
    int facility_id FK
    text action "create, edit, submit, verify, publish, unpublish, verify_location, verify_services, ..."
    text from_status
    text to_status
    text remarks
    int source_id FK
    int performed_by FK
  }

  HEALTHCARE_FACILITIES ||--|| FACILITY_LOCATIONS : "located at"
  HEALTHCARE_FACILITIES ||--o{ FACILITY_CATEGORY_ASSIGNMENTS : "also categorized as"
  HEALTHCARE_FACILITIES ||--o{ FACILITY_ALTERNATE_NAMES : "also known as"
  HEALTHCARE_FACILITIES ||--o{ FACILITY_CONTACTS : "reached at"
  HEALTHCARE_FACILITIES ||--o{ FACILITY_OPERATING_HOURS : "opens"
  HEALTHCARE_FACILITIES ||--o{ FACILITY_SCHEDULE_EXCEPTIONS : "holiday changes"
  HEALTHCARE_FACILITIES ||--o{ FACILITY_SERVICES : "offers"
  HEALTHCARE_SERVICES ||--o{ FACILITY_SERVICES : "offered by"
  HEALTHCARE_SERVICES ||--o{ SERVICE_KEYWORDS : "searched by"
  SERVICE_CATEGORIES ||--o{ HEALTHCARE_SERVICES : "groups"
  HEALTHCARE_FACILITIES ||--o{ FACILITY_IMAGES : "shown in"
  HEALTHCARE_FACILITIES ||--o{ FACILITY_VERIFICATIONS : "history"
```

## 4. Reference data, geography, and system tables

```mermaid
erDiagram
  FACILITY_CATEGORIES {
    smallint id PK
    text code UK
    text name UK
    text icon "emoji"
    text color "#RRGGBB marker color"
    bool is_active
    timestamptz archived_at
  }
  OWNERSHIP_TYPES {
    smallint id PK
    text code UK "public, private"
    text name UK
  }
  HEALTH_DISTRICTS {
    smallint id PK
    text code UK
    text name UK
  }
  BARANGAYS {
    int id PK
    text name UK
    text psgc_code UK "PSA PSGC"
    smallint district_id FK
    numeric centroid_lat
    numeric centroid_lng
    bigint osm_relation_id UK
    jsonb boundary "GeoJSON Polygon or MultiPolygon"
    text boundary_source
  }
  CITY_BOUNDARIES {
    smallint id PK
    text name
    text psgc_code UK
    jsonb boundary "GeoJSON study area"
    numeric min_lat
    numeric max_lat
    bool is_study_area "exactly one true"
    text source
    text license
  }
  DATA_SOURCES {
    int id PK
    text name UK
    text source_type "government, doh, nhfr, philhealth, openstreetmap, field_validation, ..."
    text url
    text license
    text attribution
  }
  SYSTEM_SETTINGS {
    text key PK
    jsonb value
    int updated_by FK
  }
  HEALTHCARE_FACILITIES {
    int id PK
  }
  FACILITY_LOCATIONS {
    int id PK
  }
  FACILITY_CATEGORY_ASSIGNMENTS {
    int facility_id PK
  }

  FACILITY_CATEGORIES ||--o{ HEALTHCARE_FACILITIES : "primary category"
  FACILITY_CATEGORIES ||--o{ FACILITY_CATEGORY_ASSIGNMENTS : "additional category"
  OWNERSHIP_TYPES |o--o{ HEALTHCARE_FACILITIES : "ownership"
  HEALTH_DISTRICTS |o--o{ BARANGAYS : "covers"
  HEALTH_DISTRICTS |o--o{ FACILITY_LOCATIONS : "explicit district"
  BARANGAYS |o--o{ FACILITY_LOCATIONS : "contains"
  DATA_SOURCES |o--o{ HEALTHCARE_FACILITIES : "primary source"
  DATA_SOURCES |o--o{ FACILITY_LOCATIONS : "location source"
```

Standalone tables: `session` (sign-in sessions, managed by connect-pg-simple) and `schema_migrations` (applied
migration files). The view `user_display_names` joins `users` and `user_profiles` for "created by", "verified by", and
"updated by" labels.

## Relationship rules

| Relationship | Cardinality | On delete |
|---|---|---|
| users → user_profiles | 1 : 0..1 (always created together) | cascade |
| users ↔ roles (user_roles) | many-to-many | cascade (user), restrict (role) |
| users ↔ facilities (administrator_facilities) | many-to-many | cascade |
| users ↔ facilities (user_favorites) | many-to-many | cascade |
| users → tokens, access requests | 1 : many | cascade |
| facilities → facility_locations | 1 : 1 (unique `facility_id`) | cascade |
| facilities ↔ services (facility_services) | many-to-many with attributes, unique pair | cascade (facility), restrict (service) |
| facilities ↔ categories (facility_category_assignments) | many-to-many; the primary category stays on the facility row | cascade (facility), restrict (category) |
| facilities → contacts, hours, schedule exceptions, images, alternate names, history | 1 : many | cascade |
| reference data (categories, ownership, services, service categories) | parent of facility data | restrict: archived instead of deleted while used |
| users referenced as author or verifier (`created_by`, `verified_by`, …) | optional | set null |
