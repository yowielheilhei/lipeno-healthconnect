-- =====================================================================
-- 014_empty_boundaries.sql
-- Data-quality correction found during GIS validation: two barangays
-- (Bolbok, Lodlod) were stored with an EMPTY MultiPolygon (0 vertices)
-- because their OpenStreetMap relations could not be assembled into closed
-- rings. An empty polygon is not a boundary: it made the barangays count as
-- "mapped", broke label placement, and could never match a point or bbox.
-- They become "no boundary" (NULL), like the other 40 barangays without an
-- OpenStreetMap boundary. No other values change.
-- =====================================================================
UPDATE barangays
   SET boundary = NULL, boundary_source = NULL, updated_at = now()
 WHERE boundary IS NOT NULL
   AND jsonb_typeof(boundary -> 'coordinates') = 'array'
   AND jsonb_array_length(boundary -> 'coordinates') = 0;
