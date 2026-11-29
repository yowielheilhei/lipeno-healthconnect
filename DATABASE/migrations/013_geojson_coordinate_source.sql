-- =====================================================================
-- 013_geojson_coordinate_source.sql
-- Coordinates imported from a GeoJSON file are recorded as 'geojson_import'
-- (distinct from 'csv_import'), so the coordinate source stays accurate.
-- Existing values are unchanged.
-- =====================================================================
ALTER TABLE facility_locations DROP CONSTRAINT facility_locations_coordinate_source_check;
ALTER TABLE facility_locations ADD CONSTRAINT facility_locations_coordinate_source_check CHECK (coordinate_source = ANY (ARRAY[
  'manual_entry', 'map_selection', 'geocoding', 'gps_capture', 'pasted', 'openstreetmap', 'csv_import', 'geojson_import',
  'field_validation', 'official_record']));
