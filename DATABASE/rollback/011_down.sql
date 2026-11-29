-- Reverts 011_map_layers.sql (drops administrator-entered external layer definitions)
BEGIN;
DROP TABLE IF EXISTS map_layers;
DELETE FROM schema_migrations WHERE filename = '011_map_layers.sql';
COMMIT;
