# GIS implementation: standards, spatial data, and conformance

Lipeño HealthConnect is a Web GIS for healthcare resource tracking in Lipa City, Batangas. This document describes the
geographic data model, coordinate reference systems, PostGIS integration, spatial queries, interoperability interfaces
(OGC API - Features, GeoJSON, WMS/WMTS), map layers and cartography, and what has and has not been verified against
each standard.

References: [OGC API - Features](https://www.ogc.org/standards/ogcapi-features/) ·
[GeoJSON RFC 7946](https://www.rfc-editor.org/rfc/rfc7946) · [OGC WMS](https://www.ogc.org/standards/wms/) ·
[OGC WMTS](https://www.ogc.org/standards/wmts/) · [PostGIS](https://postgis.net/docs/) ·
[WCAG 2.2](https://www.w3.org/TR/WCAG22/) · [OSM tile usage policy](https://operations.osmfoundation.org/policies/tiles/)

---

## 1. Architecture

```
PUBLIC_WEBSITE (Leaflet map, static)  ─┐                         ┌─ PostgreSQL 18 + PostGIS 3.7 (production)
                                       ├─ HTTPS ─ BACKEND API ───┤
ADMIN (Leaflet GIS tools, static)     ─┘   /api/public/gis/*     └─ PostgreSQL + PostGIS (Admin Demo, separate)
                                           /api/ogc/*  (OGC API - Features)
                                           /api/admin/gis/*, /api/admin/transfer/* (authorised)
External: OSM / Esri / OpenTopoMap tiles, administrator-added WMS / WMTS / XYZ overlays, OSRM routing, Nominatim (admin, via API)
```

Both frontends read and write the same PostGIS database through the API, so adding, editing, moving, archiving,
restoring, or deleting a facility in ADMIN changes the public map, list, search, and OGC API at the next request (the
API sends `Cache-Control: no-cache` with ETags for facility data; boundaries are cached for 5 minutes).

## 2. Coordinate reference systems

| Use | CRS | Notes |
|---|---|---|
| Storage | **WGS 84, EPSG:4326**, decimal degrees | `facility_locations.latitude numeric(9,6)`, `longitude numeric(10,6)`: 6 decimals ≈ 0.11 m, kept exactly (no further rounding on output) |
| Geography columns | `geography(Point/MultiPolygon, 4326)` | Distances and containment on the WGS 84 spheroid, in metres |
| Geometry columns | `geometry(Point/MultiPolygon, 4326)` | Bounding-box intersection, unions, simplification input |
| Metric operations | **WGS 84 / UTM zone 51N, EPSG:32651** via `ST_Transform` | Polygon areas (km²) and simplification tolerances in metres |
| Data exchange | **CRS84** (OGC:1.3:CRS84 = WGS 84 longitude/latitude) | GeoJSON (RFC 7946) and OGC API responses: `[longitude, latitude]` |
| Display | **Web Mercator, EPSG:3857** | Leaflet `L.CRS.EPSG3857`, the projection of the tile basemaps and of the WMS/WMTS requests |

Coordinate rules enforced on the server (`BACKEND/services/geo.js`, `spatial.js`, `models/facilities.js`) and in the
database: latitude −90…90, longitude −180…180, both or neither, inside the Lipa City envelope (CHECK constraint),
inside the PostGIS city boundary (`ST_Covers`) with a small tolerance, swapped-value detection with a one-click fix,
and a recorded coordinate source, GPS accuracy, collection date, and verification status. Points just outside the
boundary are saved but **flagged** (`boundary_distance_meters`) and cannot be published until corrected. In the editor,
typed coordinates move the marker and dragging or clicking the map updates the fields (both directions).

## 3. PostGIS schema

| Object | Type | Purpose |
|---|---|---|
| `facility_locations.geographic_point` | `geography(Point,4326)` generated from lon/lat (005) | Distances, ST_DWithin radius search, ST_Covers containment |
| `facility_locations.geom` | `geometry(Point,4326)` generated from lon/lat (012) | ST_Intersects with ST_MakeEnvelope (bbox) |
| `barangays.boundary_geom`, `city_boundaries.boundary_geom` | `geography(MultiPolygon,4326)` (005) | Point-in-polygon validation, barangay detection |
| `barangays.boundary_geometry`, `city_boundaries.boundary_geometry` | `geometry(MultiPolygon,4326)` (012), repaired with `ST_MakeValid` | bbox queries, areas, simplification, labels, unions |
| `health_district_boundaries` | view (012): `ST_Union` of assigned barangay polygons | District layer (empty until districts are assigned) |
| `map_layers` | table (011) | Administrator-managed external WMS / WMTS / XYZ overlays |
| GiST indexes | 6 | `facility_locations_geographic_point_gix`, `facility_locations_geom_gix`, `barangays_boundary_geom_gix`, `barangays_boundary_geometry_gix`, `city_boundaries_boundary_geom_gix`, `city_boundaries_boundary_geometry_gix` |

The GeoJSON `boundary` columns stay the editable source; a trigger keeps both spatial columns in sync. The generated
point columns can never disagree with the numeric latitude/longitude. Migrations 011–014 changed no facility record;
014 cleared two barangay boundaries that were empty polygons (see §9).

## 4. Spatial queries (PostGIS functions in use)

| Function | Where | What |
|---|---|---|
| `ST_MakePoint`, `ST_SetSRID` | generated columns; nearby search; boundary checks | Build WGS 84 points from lon/lat (GeoJSON order) |
| `ST_DWithin` (geography) | `GET /api/public/gis/nearby` | Radius search in metres, GiST-indexed |
| `ST_Distance` (geography) | nearby search, boundary distance | Spheroid distance in metres (agrees with Vincenty to < 1 m in the tests) |
| `ST_Covers` | coordinate validation, barangay detection | Point inside city / barangay polygon |
| `ST_Intersects` + `ST_MakeEnvelope` | OGC API `bbox` on facilities, barangays, districts | Bounding-box filtering (antimeridian-safe) |
| `ST_Transform` (→ EPSG:32651 and back) | areas, simplification | km² areas; `ST_SimplifyPreserveTopology` with a tolerance in metres |
| `ST_AsGeoJSON` (6 decimals) | OGC API, boundary endpoints | RFC 7946 geometry output |
| `ST_PointOnSurface` | barangay labels | Label position guaranteed inside each polygon |
| `ST_Union`, `ST_Multi`, `ST_CollectionExtract`, `ST_MakeValid` | district view, trigger | Valid MultiPolygons, district dissolve |
| `ST_Area`, `ST_NPoints`, `ST_Extent` | areas, vertex counts, collection extents | Metadata |

Without PostGIS the API falls back to an equivalent portable implementation (haversine distance, JavaScript
point-in-polygon and bounding boxes); the start-up log and `/api/public/gis/nearby` report the engine in use.

## 5. Interfaces

### 5.1 OGC API - Features (`/api/ogc`)
Public, read-only, no account. Published facilities and administrative boundaries only; no user or audit data.

| Path | Response |
|---|---|
| `/api/ogc` | Landing page with `self`, `service-desc`, `conformance`, `data` links |
| `/api/ogc/api` | OpenAPI 3.0 definition (`application/vnd.oai.openapi+json;version=3.0`) |
| `/api/ogc/conformance` | `core`, `geojson`, `oas30` conformance class URIs |
| `/api/ogc/collections` | `facilities`, `barangays`, `city-boundary`, `health-districts`, each with a CRS84 spatial extent (and temporal extent where available) |
| `/api/ogc/collections/{id}/items` | GeoJSON FeatureCollection with `numberMatched`, `numberReturned`, `timeStamp`, `self` / `next` / `prev` / `collection` links |
| `/api/ogc/collections/{id}/items/{featureId}` | One GeoJSON Feature (`facility_code`, barangay PSGC code, district code) |

Parameters: `limit` (1–1000, default 10; larger values are capped), `offset`, `bbox` (4 or 6 numbers, CRS84),
`datetime` (RFC 3339 instant, date, or interval with `..`; compared with the record's last update), `f=json|geojson`,
and declared filters (`category`, `ownership`, `barangay` (PSGC), `district`, `service` for facilities). Unknown or
invalid parameters return **400** with `{ code, description }`; unknown collections or features return **404**. Any
web origin may read it (`Access-Control-Allow-Origin: *`, no cookies).

**QGIS:** *Layer › Add Layer › Add WFS / OGC API - Features Layer*, new connection, URL
`https://api.healthconnect.example.com/api/ogc` (locally `http://localhost:3000/api/ogc`), version *OGC API - Features*.
**ArcGIS Pro:** *Insert › Connections › Server › New OGC API Server* with the same URL.

### 5.2 GeoJSON (RFC 7946)
* Used for every geographic payload between the frontends and the API (`/api/public/gis/*`, `/api/ogc/*`), with the
  `application/geo+json` media type.
* Positions are `[longitude, latitude]` in WGS 84; no `crs` member; features carry `id`; collections may carry `bbox`.
* **Export** (ADMIN › Import & export, `GET /api/admin/transfer/export/facilities.geojson`): one Point feature per
  facility with coordinates, flat properties (QGIS/ArcGIS friendly), `bbox`, `id` = facility code, attribution
  metadata, and no account data.
* **Import** (Super Administrators, `POST /api/admin/transfer/import/preview` then `/commit`): FeatureCollection or
  Feature of **Point** features. Rejected: other geometry types, a `crs` other than CRS84/EPSG:4326, out-of-range
  positions, and positions that look like `[latitude, longitude]`. Altitude is ignored with a warning. Features without
  geometry import without coordinates. Every point is checked against the Lipa City boundary; duplicates are flagged.
  Property names match the CSV columns, and the export's names are recognised, so export → edit in QGIS → import
  round-trips. Imported records are drafts with coordinates *pending verification* (source `geojson_import`); nothing
  is published automatically. Every import and export is written to the activity log.

### 5.3 Map services
* **Basemaps (EPSG:3857 tiles):** Standard (OpenStreetMap), Light (the same OSM tiles desaturated in the browser),
  Satellite (Esri World Imagery), Terrain (OpenTopoMap). Each shows its provider's attribution.
* **Road network overlay:** Esri World Transportation reference tiles (transparent), on by default over imagery.
* **External WMS / WMTS / XYZ overlays:** added by Super Administrators in *ADMIN › Map layers* (HTTPS only,
  attribution required, URL template and WMS parameters validated, archive/restore, activity log). The public map
  requests WMS 1.3.0 `GetMap` tiles in EPSG:3857 and WMTS RESTful tiles from a GoogleMapsCompatible matrix set. A
  service's origin must be listed in `MAP_TILE_ORIGINS` (frontend `.env`) to pass the Content-Security-Policy;
  unlisted or failing services show a warning instead of breaking the map. No external layer is configured by default,
  because no verified, licensed service for Lipa City has been identified; tested end to end with a public demo WMS.

Tile usage: tiles are requested only for the visible map area at normal browsing rates, never prefetched or bulk
downloaded, and the browser's standard HTTP cache is used (the app adds no cache-busting), as the OpenStreetMap tile
usage policy requires. Heavy production traffic should use a commercial or self-hosted tile service.

## 6. Map layers

| Group | Layers | Source |
|---|---|---|
| Administrative boundaries | Lipa City boundary · Barangay boundaries (30 of 72) · Barangay labels (zoom ≥ 14) · Health district boundaries (when districts are assigned) | OpenStreetMap relations stored in PostGIS; districts derived by ST_Union |
| Healthcare facilities | Facility markers · clusters · Public / Private · each facility category (hospitals, health centers, barangay health stations, clinics, laboratories, dental, dialysis, birthing/maternity, and the other approved categories) | Published records only |
| Other | Road network overlay · My location · Search radius · Navigation route · Selected facility (highlight) · External services | Esri, browser geolocation (after consent), OSRM |

Category and ownership layer toggles share their state with the sidebar filters, so the map, list, and counts always agree.
No boundary or facility location is generated or estimated: barangays without a verified boundary simply have none.

## 7. Cartography and map components

* **Map components:** title (the page's `h1`), legend, zoom in/out, north arrow (the map is never rotated), dynamic
  metric scale bar, current location, fullscreen, reset to the city extent, zoom to results, basemap selector, layer
  panel, live WGS 84 coordinate readout (pointer, or map centre for keyboard and touch; click to copy), attribution,
  markers, popups, search and filter sidebar, facility information panel.
* **Symbology:** each category has a Lucide icon *and* a colour; ownership is shown by marker **shape** (round = public,
  square = private, dashed = not set), so neither depends on colour alone. Temporarily closed facilities are greyed.
  The selected facility is enlarged, ringed, and raised above other markers. Clusters (round count badges) split as you
  zoom in and disappear at zoom 17; overlapping markers spiderfy.
* **Visual hierarchy (bottom to top):** basemap → road overlay → barangay fills/outlines → city boundary (dashed) →
  search radius → route → facility markers → selected marker → popups and controls. The city boundary and markers use
  white borders or halos for contrast on light, dark, satellite, and terrain basemaps; dark theme darkens OSM tiles.
* **Polygon complexity:** boundaries are simplified for display with a 3 m tolerance in UTM metres
  (`?simplify=3`), invisible at city zoom levels; the full geometry is used for validation and the OGC API.

## 8. Spatial search and analysis (public website)

| Function | Implementation |
|---|---|
| Search by name, category, service (with synonyms), barangay, district, ownership | Client-side over published records, with autocomplete; debounced input |
| Nearby facilities | Explains how the location is used and asks first, then the browser permission prompt; one reading, not stored; nearest first |
| Manual location | *Pick a point* on the map when GPS is unavailable or declined |
| Radius search | 500 m, 1, 3, 5, 10 km, or custom 0.1–50 km; circle drawn on the map; facilities from PostGIS `ST_DWithin`, distances from `ST_Distance`; combined with every other filter |
| Geographic filters | Barangay (zooms to and outlines its polygon), health district, *only facilities in the visible map area*; all combine with service and type filters |
| Distance and routes | Labels say **straight-line**; *Get directions* draws a real OSRM road route with **road** distance and estimated time (no live traffic). If routing fails, no route is drawn and Google Maps is offered |

## 9. Data quality corrections found during this work

* **Empty barangay polygons:** Bolbok and Lodlod were stored with MultiPolygons of 0 vertices (incomplete OpenStreetMap
  relations). They counted as "mapped" and broke label placement. Migration 014 set them to no boundary; the seed
  builder, seeder, and boundary upload now reject empty geometries. Usable barangay boundaries: **30 of 72**.
* **Publication outside the boundary:** a point saved within the boundary tolerance but outside the city could still
  be published. Publishing now requires `boundary_distance_meters = 0`.

## 10. Standards conformance checklist

Legend: **Implemented**: the applicable requirements are implemented and covered by automated tests (self-assessed).
**Partial**: some requirements, or with stated limits. **Future**: recommended, not implemented. No formal OGC
certification (CITE) or third-party WCAG audit has been performed, so no formal compliance is claimed.

| Standard / practice | Status | Evidence and limits |
|---|---|---|
| OGC API - Features - Part 1: Core | **Implemented** (self-declared) | Landing page, conformance, collections, items with `limit`/`offset`/`bbox`/`datetime`, single feature, links, `numberMatched`/`numberReturned`, 400 for unknown/invalid parameters, 404s; 3 integration tests. Not run through the OGC CITE executable test suite |
| OGC API - Features: GeoJSON class | **Implemented** (self-declared) | `application/geo+json`, RFC 7946 features and collections |
| OGC API - Features: OpenAPI 3.0 class | **Partial** | OpenAPI 3.0 document at `/api/ogc/api` with all paths and parameters; response schemas are generic objects, not the full OGC schemas |
| OGC API - Features: HTML class | **Future** | JSON only (`f=html` → 400) |
| OGC API - Features - Part 2 (CRS by reference), Part 3 (filtering/CQL2) | **Future** | Only CRS84; simple property filters instead of CQL2 |
| GeoJSON RFC 7946 | **Implemented** | Output order, no `crs`, `bbox`, `id`; import validation (Point, CRS84, order, ranges); tests for export, import, round trip |
| WGS 84 storage / Web Mercator display | **Implemented** | EPSG:4326 columns and constraints, `L.CRS.EPSG3857`; tests compare stored and served coordinates exactly |
| PostGIS spatial database | **Implemented** | geography + geometry columns, 6 GiST indexes, all listed functions in use; tests for distance accuracy (Vincenty), ST_DWithin radius, ST_Covers, ST_Intersects bbox, ST_Transform areas, simplification, validity |
| OGC WMS 1.3.0 (client) | **Partial** | GetMap overlays via Leaflet in EPSG:3857 with validated configuration; tested with a public demo WMS. No GetCapabilities browsing, GetFeatureInfo, or legend graphics |
| OGC WMTS 1.0 (client) | **Partial** | RESTful template, GoogleMapsCompatible matrix set only; no GetCapabilities parsing or KVP encoding |
| OGC WMS/WMTS (server) | **Future** | The API does not serve rendered maps; data is offered through OGC API - Features |
| Cartographic components and symbology | **Implemented** | §7; map page test checks every component |
| OSM tile usage policy and attribution | **Implemented** | Attribution on every basemap, no prefetching, standard caching, switchable providers |
| WCAG 2.2 Level AA | **Partial** (target) | Keyboard-operable controls and markers, labelled buttons, list alternative to the map, skip link, shape + colour symbols, focus styles, 42 px controls, reduced motion, light/dark contrast. Not audited with assistive-technology users or an automated checker; map tiles themselves are not accessible content |
| Privacy of location | **Implemented** | Consent explanation before the browser prompt, one-time readings, radius point not stored or logged, no personal data in geographic exports |
| Spatial data management (validation, provenance, verification, audit) | **Implemented** | Boundary validation, coordinate source and verification status, verification dates, activity log for every geographic change, separate demo database |

## 11. Data sources

| Data | Source | Licence |
|---|---|---|
| City and barangay boundaries | OpenStreetMap relations (retrieved 2026-11-27) | ODbL 1.0, "© OpenStreetMap contributors" |
| Barangay list and codes | Philippine Standard Geographic Code (PSA) | Public |
| Candidate facility locations | Project brief + OpenStreetMap; all drafts until verified | ODbL for OSM-derived points |
| Basemaps | OpenStreetMap; Esri World Imagery / Transportation; OpenTopoMap | As credited on the map |
| Routing / address search | OSRM on OpenStreetMap; Nominatim (admin only, through the API) | ODbL data; services' usage policies |

## 12. Limitations and recommendations

* Nothing is published in the real database yet; the GIS features are demonstrated with the Admin Demo data.
* 42 barangays have no boundary and no district assignments exist; upload official boundaries (Catalog › Barangays) and
  assign districts to enable the district layer and barangay detection everywhere.
* Run the OGC CITE test suite for OGC API - Features against a deployed instance before claiming certification; add
  the HTML encoding and full OpenAPI schemas.
* Commission a WCAG 2.2 AA audit with screen-reader users; consider a text-only route description page.
* For production traffic, use a self-hosted or commercial tile and routing service, and evaluate official hazard or
  health WMS services (with their licences) as external layers.
