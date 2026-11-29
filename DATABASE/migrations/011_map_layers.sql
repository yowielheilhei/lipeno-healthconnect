-- =====================================================================
-- 011_map_layers.sql
-- External map layers that Super Administrators manage in the ADMIN app
-- and that the public GIS map offers in its layer panel:
--   * wms   OGC Web Map Service (GetMap, image tiles requested by Leaflet)
--   * wmts  OGC Web Map Tile Service, RESTful template in the
--           GoogleMapsCompatible (EPSG:3857) tile matrix set
--   * xyz   slippy-map tile template {z}/{x}/{y}
-- Only HTTPS sources with an attribution are accepted. Nothing is added
-- here: layers are entered by administrators once they have confirmed a
-- service's licence and usage policy.
-- =====================================================================
CREATE TABLE map_layers (
  id               smallint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code             text NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9_]{2,40}$'),
  title            text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 80),
  description      text CHECK (char_length(description) <= 500),
  layer_type       text NOT NULL CHECK (layer_type IN ('wms', 'wmts', 'xyz')),
  url              text NOT NULL CHECK (url ~ '^https://[^\s"''<>]+$' AND char_length(url) <= 500),
  layer_names      text CHECK (layer_names ~ '^[A-Za-z0-9_.:,\- ]{1,200}$'),      -- WMS LAYERS parameter
  styles           text CHECK (styles ~ '^[A-Za-z0-9_.:,\- ]{0,200}$'),
  image_format     text NOT NULL DEFAULT 'image/png' CHECK (image_format IN ('image/png', 'image/jpeg', 'image/webp')),
  transparent      boolean NOT NULL DEFAULT true,
  opacity          numeric(3,2) NOT NULL DEFAULT 0.8 CHECK (opacity BETWEEN 0.1 AND 1),
  min_zoom         smallint NOT NULL DEFAULT 11 CHECK (min_zoom BETWEEN 0 AND 22),
  max_zoom         smallint NOT NULL DEFAULT 19 CHECK (max_zoom BETWEEN 0 AND 22),
  attribution      text NOT NULL CHECK (char_length(btrim(attribution)) BETWEEN 3 AND 300),
  license          text CHECK (char_length(license) <= 120),
  is_enabled       boolean NOT NULL DEFAULT true,
  default_visible  boolean NOT NULL DEFAULT false,
  sort_order       smallint NOT NULL DEFAULT 100,
  created_by       integer REFERENCES users (id) ON DELETE SET NULL,
  updated_by       integer REFERENCES users (id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  archived_at      timestamptz,
  CONSTRAINT map_layers_zoom_order CHECK (min_zoom <= max_zoom),
  CONSTRAINT map_layers_wms_needs_layers CHECK (layer_type <> 'wms' OR layer_names IS NOT NULL),
  CONSTRAINT map_layers_template_tokens CHECK (
    layer_type = 'wms'
    OR (layer_type = 'xyz'  AND url LIKE '%{z}%' AND url LIKE '%{x}%' AND url LIKE '%{y}%')
    OR (layer_type = 'wmts' AND url LIKE '%{TileMatrix}%' AND url LIKE '%{TileRow}%' AND url LIKE '%{TileCol}%'))
);
CREATE INDEX map_layers_public_idx ON map_layers (sort_order, title) WHERE archived_at IS NULL AND is_enabled;

COMMENT ON TABLE map_layers IS 'External WMS / WMTS / XYZ overlay layers offered on the public GIS map (managed by Super Administrators).';
