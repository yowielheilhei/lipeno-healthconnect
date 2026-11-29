-- requires-extension: postgis
-- =====================================================================
-- 012_postgis_geometry.sql
-- Planar geometry companions to the geography columns of 005, for the
-- OGC API - Features bounding-box queries (ST_Intersects with
-- ST_MakeEnvelope in EPSG:4326), polygon simplification and areas in a
-- projected CRS (ST_Transform to EPSG:32651, WGS 84 / UTM zone 51N, which
-- covers Lipa City), and union of barangay polygons into health districts.
--
--   facility_locations.geom            geometry(Point, 4326), generated from
--                                      (longitude, latitude): one source of truth
--   barangays.boundary_geometry        geometry(MultiPolygon, 4326)
--   city_boundaries.boundary_geometry  geometry(MultiPolygon, 4326)
--     both kept in sync with the GeoJSON column by the existing trigger
--   health_district_boundaries (view)  ST_Union of the barangay polygons
--                                      assigned to each district
--
-- Distances stay on the geography columns (metres on the WGS 84 spheroid).
-- No existing values are changed.
-- =====================================================================
ALTER TABLE facility_locations
  ADD COLUMN geom geometry(Point, 4326)
  GENERATED ALWAYS AS (
    CASE WHEN latitude IS NULL OR longitude IS NULL THEN NULL
         ELSE ST_SetSRID(ST_MakePoint(longitude::double precision, latitude::double precision), 4326)
    END) STORED;
CREATE INDEX facility_locations_geom_gix ON facility_locations USING gist (geom);

ALTER TABLE city_boundaries ADD COLUMN boundary_geometry geometry(MultiPolygon, 4326);
ALTER TABLE barangays       ADD COLUMN boundary_geometry geometry(MultiPolygon, 4326);

-- same trigger function as 005, now filling both columns. ST_MakeValid repairs self-intersections
-- that would make ST_Intersects / ST_Union fail; valid input passes through unchanged.
CREATE OR REPLACE FUNCTION sync_boundary_geom() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE g geometry;
BEGIN
  IF NEW.boundary IS NULL THEN
    NEW.boundary_geom := NULL;
    NEW.boundary_geometry := NULL;
  ELSE
    g := ST_SetSRID(ST_GeomFromGeoJSON(NEW.boundary::text), 4326);
    NEW.boundary_geom := ST_Multi(g)::geography;
    NEW.boundary_geometry := ST_Multi(ST_CollectionExtract(ST_MakeValid(g), 3));
  END IF;
  RETURN NEW;
END $$;

UPDATE city_boundaries SET boundary = boundary;
UPDATE barangays SET boundary = boundary WHERE boundary IS NOT NULL;

CREATE INDEX city_boundaries_boundary_geometry_gix ON city_boundaries USING gist (boundary_geometry);
CREATE INDEX barangays_boundary_geometry_gix ON barangays USING gist (boundary_geometry);

CREATE VIEW health_district_boundaries AS
  SELECT d.id, d.code, d.name,
         COUNT(b.id)::int AS barangay_count,
         ST_Multi(ST_CollectionExtract(ST_Union(b.boundary_geometry), 3)) AS geom
    FROM health_districts d
    JOIN barangays b ON b.district_id = d.id AND b.archived_at IS NULL AND b.boundary_geometry IS NOT NULL
   WHERE d.archived_at IS NULL
   GROUP BY d.id, d.code, d.name;

COMMENT ON VIEW health_district_boundaries IS 'Health district polygons derived from verified barangay boundaries assigned to each district (empty until assignments exist).';
