-- Rollback for 005_postgis_spatial.sql: removes the PostGIS columns, triggers, and indexes.
-- The application falls back to its portable spatial engine after a restart.
-- The extension itself is left in place, so the next `npm run db:migrate` would apply 005 again;
-- to stay on the portable engine, a superuser can also run: DROP EXTENSION postgis;
-- Run: psql -d "<DATABASE_URL>" -v ON_ERROR_STOP=1 -f db/rollback/005_down.sql
BEGIN;
DROP TRIGGER IF EXISTS city_boundaries_boundary_geom ON city_boundaries;
DROP TRIGGER IF EXISTS barangays_boundary_geom ON barangays;
DROP FUNCTION IF EXISTS sync_boundary_geom();
ALTER TABLE facility_locations DROP COLUMN IF EXISTS geographic_point;   -- drops its GiST index too
ALTER TABLE city_boundaries DROP COLUMN IF EXISTS boundary_geom;
ALTER TABLE barangays DROP COLUMN IF EXISTS boundary_geom;
DELETE FROM schema_migrations WHERE filename = '005_postgis_spatial.sql';
COMMIT;
