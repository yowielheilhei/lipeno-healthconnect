-- 015_map_layer_indexes.sql
-- Indexes for the two map_layers foreign keys to users (found without an index in the 2026-12-01 database audit).
-- Every other single-column foreign key already has one. Non-destructive.

CREATE INDEX IF NOT EXISTS map_layers_created_by_idx ON map_layers (created_by);
CREATE INDEX IF NOT EXISTS map_layers_updated_by_idx ON map_layers (updated_by);
