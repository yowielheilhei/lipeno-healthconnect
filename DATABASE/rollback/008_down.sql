-- Rollback for 008_lucide_icons.sql: restores the length-based icon checks.
-- Icon values stay as Lucide names (valid under the old 1-8 character rule only when short),
-- so the old checks are restored as NOT VALID to accept existing rows.
BEGIN;
ALTER TABLE facility_categories DROP CONSTRAINT IF EXISTS facility_categories_icon_check;
ALTER TABLE service_categories  DROP CONSTRAINT IF EXISTS service_categories_icon_check;
ALTER TABLE healthcare_services DROP CONSTRAINT IF EXISTS healthcare_services_icon_check;
ALTER TABLE facility_categories ADD CONSTRAINT facility_categories_icon_check CHECK (char_length(icon) BETWEEN 1 AND 8) NOT VALID;
ALTER TABLE service_categories  ADD CONSTRAINT service_categories_icon_check  CHECK (char_length(icon) BETWEEN 1 AND 8) NOT VALID;
ALTER TABLE healthcare_services ADD CONSTRAINT healthcare_services_icon_check CHECK (char_length(icon) BETWEEN 1 AND 8) NOT VALID;
DELETE FROM schema_migrations WHERE filename = '008_lucide_icons.sql';
COMMIT;
