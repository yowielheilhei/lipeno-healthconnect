-- Reverts 013: 'geojson_import' coordinates become 'csv_import' (the closest earlier value)
BEGIN;
UPDATE facility_locations SET coordinate_source = 'csv_import' WHERE coordinate_source = 'geojson_import';
ALTER TABLE facility_locations DROP CONSTRAINT facility_locations_coordinate_source_check;
ALTER TABLE facility_locations ADD CONSTRAINT facility_locations_coordinate_source_check CHECK (coordinate_source = ANY (ARRAY[
  'manual_entry', 'map_selection', 'geocoding', 'gps_capture', 'pasted', 'openstreetmap', 'csv_import', 'field_validation', 'official_record']));
DELETE FROM schema_migrations WHERE filename = '013_geojson_coordinate_source.sql';
COMMIT;
