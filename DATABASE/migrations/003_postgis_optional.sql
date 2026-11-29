-- =====================================================================
-- 003_postgis_optional.sql — superseded.
-- Earlier versions added a PostGIS column to healthcare_facilities. Facility
-- coordinates now live in facility_locations (migration 004) and the PostGIS
-- objects are created by 005_postgis_spatial.sql when PostGIS is installed.
-- Kept as a no-op so the migration history stays consistent.
-- =====================================================================
SELECT 1;
