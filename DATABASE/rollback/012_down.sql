-- Reverts 012_postgis_geometry.sql (no data loss: the dropped columns are derived)
BEGIN;
DROP VIEW IF EXISTS health_district_boundaries;
DROP INDEX IF EXISTS facility_locations_geom_gix, city_boundaries_boundary_geometry_gix, barangays_boundary_geometry_gix;
ALTER TABLE facility_locations DROP COLUMN IF EXISTS geom;
ALTER TABLE city_boundaries DROP COLUMN IF EXISTS boundary_geometry;
ALTER TABLE barangays DROP COLUMN IF EXISTS boundary_geometry;
CREATE OR REPLACE FUNCTION sync_boundary_geom() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.boundary IS NULL THEN
    NEW.boundary_geom := NULL;
  ELSE
    NEW.boundary_geom := ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON(NEW.boundary::text), 4326))::geography;
  END IF;
  RETURN NEW;
END $$;
DELETE FROM schema_migrations WHERE filename = '012_postgis_geometry.sql';
COMMIT;
