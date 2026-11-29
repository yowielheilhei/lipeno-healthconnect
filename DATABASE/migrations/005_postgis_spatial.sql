-- requires-extension: postgis
-- =====================================================================
-- 005_postgis_spatial.sql
-- Applied automatically by `npm run db:migrate` once the PostGIS extension
-- is available on the server (skipped, and retried on later runs, until then).
--
--   * facility_locations.geographic_point  geography(Point, 4326)
--       generated from (longitude, latitude), so it can never disagree with
--       the numeric columns; GiST index for distance / nearby queries
--   * city_boundaries.boundary_geom, barangays.boundary_geom
--       geography(MultiPolygon, 4326) kept in sync with the GeoJSON column by
--       triggers; GiST indexes for point-in-polygon validation
--
-- The API detects these columns at start-up and switches to PostGIS queries
-- (ST_DWithin, ST_Distance, ST_Covers); otherwise it uses its portable SQL/JS
-- implementation of the same operations.
-- =====================================================================
CREATE EXTENSION IF NOT EXISTS postgis;

ALTER TABLE facility_locations
  ADD COLUMN geographic_point geography(Point, 4326)
  GENERATED ALWAYS AS (
    CASE WHEN latitude IS NULL OR longitude IS NULL THEN NULL
         ELSE ST_SetSRID(ST_MakePoint(longitude::double precision, latitude::double precision), 4326)::geography
    END) STORED;
CREATE INDEX facility_locations_geographic_point_gix ON facility_locations USING gist (geographic_point);

ALTER TABLE city_boundaries ADD COLUMN boundary_geom geography(MultiPolygon, 4326);
ALTER TABLE barangays       ADD COLUMN boundary_geom geography(MultiPolygon, 4326);

CREATE OR REPLACE FUNCTION sync_boundary_geom() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.boundary IS NULL THEN
    NEW.boundary_geom := NULL;
  ELSE
    NEW.boundary_geom := ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON(NEW.boundary::text), 4326))::geography;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER city_boundaries_boundary_geom BEFORE INSERT OR UPDATE OF boundary ON city_boundaries
  FOR EACH ROW EXECUTE FUNCTION sync_boundary_geom();
CREATE TRIGGER barangays_boundary_geom BEFORE INSERT OR UPDATE OF boundary ON barangays
  FOR EACH ROW EXECUTE FUNCTION sync_boundary_geom();

UPDATE city_boundaries SET boundary = boundary;
UPDATE barangays SET boundary = boundary WHERE boundary IS NOT NULL;

CREATE INDEX city_boundaries_boundary_geom_gix ON city_boundaries USING gist (boundary_geom);
CREATE INDEX barangays_boundary_geom_gix ON barangays USING gist (boundary_geom);
