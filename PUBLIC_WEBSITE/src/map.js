/* ============================================================
   map.js  —  everything that touches Leaflet

   Coordinate reference systems
     * data: WGS 84 geographic coordinates (EPSG:4326), decimal degrees,
       GeoJSON order [longitude, latitude] (RFC 7946)
     * display: Web Mercator (EPSG:3857), the projection of the tile
       basemaps; Leaflet converts on the fly (L.CRS.EPSG3857)
   Distances on the map are geodesic (Leaflet's circle radius and the
   database's ST_Distance both use metres on the Earth's surface).
   ============================================================ */
const MapView = {
  map: null,
  baseLayer: null,
  roadsLayer: null,
  markerLayer: null,       // cluster group or plain layer group
  clusterOn: true,
  markers: new Map(),      // facility code -> L.Marker
  userMarker: null,
  userAccuracy: null,
  userLatLng: null,        // [lat, lng] — kept in memory only, never sent to our server
  showUser: true,
  startMarker: null,       // manually chosen route start
  routeLayer: null,
  showRoute: true,
  radiusCircle: null,      // radius search area
  radiusCenter: null,
  boundaryLayer: null,
  barangayLayer: null,
  barangayLabels: null,
  districtLayer: null,
  highlightLayer: null,    // selected barangay outline
  external: new Map(),     // code -> { def, layer, failed }
  baseKey: 'standard',
  theme: 'light',
  handlers: {},

  init(handlers) {
    this.handlers = handlers;
    this.map = L.map('map', {
      center: CONFIG.center,
      zoom: CONFIG.zoom,
      minZoom: CONFIG.minZoom,
      maxZoom: CONFIG.maxZoom,
      maxBounds: CONFIG.maxBounds,
      maxBoundsViscosity: 0.8,
      zoomControl: false,
      keyboard: true,
      crs: L.CRS.EPSG3857        // Web Mercator display of WGS 84 data
    });
    this.map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
    L.control.zoom({ position: 'bottomright', zoomInTitle: 'Zoom in', zoomOutTitle: 'Zoom out' }).addTo(this.map);
    this._addNorthArrow();
    L.control.scale({ imperial: false, metric: true, position: 'bottomleft', maxWidth: 140 }).addTo(this.map);
    this._addCoordinateDisplay();

    this.markerLayer = this._makeMarkerLayer();
    this.map.addLayer(this.markerLayer);
    this.setBase('standard');

    this.map.on('click', e => this.handlers.onMapClick && this.handlers.onMapClick([e.latlng.lat, e.latlng.lng]));
    this.map.on('zoomend', () => this._updateLabelVisibility());
    // buttons inside popups
    this.map.getContainer().addEventListener('click', e => {
      const b = e.target.closest('.leaflet-popup [data-action]');
      if (b && this.handlers.onPopupAction) this.handlers.onPopupAction(b.dataset.action, b.dataset.id);
    });
  },

  /* ---------- Cartographic controls ---------- */
  _addNorthArrow() {
    const North = L.Control.extend({
      options: { position: 'bottomleft' },
      onAdd() {
        const el = L.DomUtil.create('div', 'north-arrow');
        el.setAttribute('role', 'img');
        el.setAttribute('aria-label', 'North arrow: north is at the top of the map');
        el.title = 'North is up (the map is not rotated)';
        el.innerHTML = '<svg viewBox="0 0 32 40" width="26" height="32" aria-hidden="true"><path d="M16 2 26 30 16 24 6 30Z" class="na-fill"/><path d="M16 2 16 24 6 30Z" class="na-shade"/><text x="16" y="39" text-anchor="middle">N</text></svg>';
        return el;
      }
    });
    new North().addTo(this.map);
  },

  _addCoordinateDisplay() {
    const view = this;
    const Coords = L.Control.extend({
      options: { position: 'bottomleft' },
      onAdd() {
        const el = L.DomUtil.create('button', 'coord-display');
        el.type = 'button';
        el.title = 'Pointer position (WGS 84). Click to copy the coordinates.';
        el.setAttribute('aria-label', 'Map coordinates in WGS 84 decimal degrees. Activate to copy.');
        L.DomEvent.disableClickPropagation(el);
        el.addEventListener('click', () => {
          const text = el.dataset.copy;
          (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject())
            .then(() => view.handlers.toast && view.handlers.toast(`Copied ${text}`), () => view.handlers.toast && view.handlers.toast(text));
        });
        view.coordEl = el;
        return el;
      }
    });
    new Coords().addTo(this.map);
    const show = (ll, label) => {
      const lat = ll.lat, lng = ll.lng;
      this.coordEl.dataset.copy = `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
      this.coordEl.innerHTML = `<span class="muted">${label}</span> ${Math.abs(lat).toFixed(6)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lng).toFixed(6)}° ${lng >= 0 ? 'E' : 'W'}`;
    };
    this.map.on('mousemove', e => show(e.latlng, 'Pointer'));
    // keyboard and touch users: the map centre
    const center = () => show(this.map.getCenter(), 'Center');
    this.map.on('moveend mouseout', center);
    center();
  },

  _makeMarkerLayer() {
    return this.clusterOn && L.markerClusterGroup
      ? L.markerClusterGroup({
        showCoverageOnHover: false, maxClusterRadius: 45, disableClusteringAtZoom: 17, spiderfyOnMaxZoom: true, chunkedLoading: true,
        zoomToBoundsOnClick: true,
        iconCreateFunction: c => {
          const n = c.getChildCount();
          return L.divIcon({ html: `<div><span>${n}</span></div>`, className: 'marker-cluster', iconSize: L.point(40, 40) });
        }
      })
      : L.layerGroup();
  },

  setClustering(on) {
    this.clusterOn = on;
    const list = this._lastList || [];
    this.map.removeLayer(this.markerLayer);
    this.markerLayer = this._makeMarkerLayer();
    this.map.addLayer(this.markerLayer);
    this.renderMarkers(list);
  },
  setMarkersVisible(on) {
    if (on) this.map.addLayer(this.markerLayer); else this.map.removeLayer(this.markerLayer);
  },

  /* ---------- Base maps (each with its provider's attribution) ---------- */
  setBase(key) {
    if (!CONFIG.tiles[key]) key = 'standard';
    this.baseKey = key;
    this._applyBase();
    this._styleBoundary();
  },
  setTheme(theme) { this.theme = theme; this._applyBase(); this._styleBoundary(); },
  _applyBase() {
    if (!this.map) return;
    if (this.baseLayer) this.map.removeLayer(this.baseLayer);
    const cfg = CONFIG.tiles[this.baseKey];
    const cls = this.baseKey === 'standard' && this.theme === 'dark' ? 'dark-tiles' : (cfg.className || '');
    this.baseLayer = L.tileLayer(cfg.url, {
      attribution: cfg.attr, maxZoom: CONFIG.maxZoom, maxNativeZoom: cfg.maxNativeZoom || 19,
      subdomains: cfg.subdomains || 'abc', className: cls, crossOrigin: false
    });
    let errors = 0;
    this.baseLayer.on('tileerror', () => { if (++errors === 6 && this.handlers.onTileError) this.handlers.onTileError(cfg.name); });
    this.baseLayer.on('tileload', () => { errors = 0; });
    this.baseLayer.addTo(this.map);
    this.baseLayer.bringToBack();
  },

  toggleRoads(on) {
    if (on && !this.roadsLayer) {
      const cfg = CONFIG.overlays.roads;
      this.roadsLayer = L.tileLayer(cfg.url, { attribution: cfg.attr, maxZoom: CONFIG.maxZoom, maxNativeZoom: cfg.maxNativeZoom || 19, opacity: 0.9, zIndex: 5 });
    }
    if (!this.roadsLayer) return;
    if (on) this.roadsLayer.addTo(this.map); else this.map.removeLayer(this.roadsLayer);
  },

  /* ---------- Boundaries ---------- */
  async loadBoundary() {
    const gj = await Api.geojson(CONFIG.geo.boundary);
    if (!gj) { if (this.handlers.toast) this.handlers.toast('The Lipa City boundary could not be loaded.'); return; }
    this.boundaryLayer = L.geoJSON(gj, { interactive: false });
    this._styleBoundary();
    this.boundaryLayer.addTo(this.map);
  },
  _styleBoundary() {
    if (!this.boundaryLayer) return;
    const dark = this.theme === 'dark' || this.baseKey === 'satellite';
    this.boundaryLayer.setStyle({ color: dark ? '#2bbfae' : '#0f8a7e', weight: 2.5, dashArray: '6 6', fill: false, opacity: 0.9 });
  },
  toggleBoundary(on) {
    if (!this.boundaryLayer) return;
    on ? this.boundaryLayer.addTo(this.map) : this.map.removeLayer(this.boundaryLayer);
  },

  async _loadBarangays() {
    if (this.barangayData) return this.barangayData;
    const gj = await Api.geojson(CONFIG.geo.barangays);
    if (!gj) throw new Error('Barangay boundaries could not be loaded.');
    this.barangayData = gj;
    this.barangayMeta = gj.metadata || {};
    return gj;
  },
  async toggleBarangays(on) {
    if (on && !this.barangayLayer) {
      const gj = await this._loadBarangays();
      this.barangayLayer = L.geoJSON(gj, {
        style: { color: '#3e63dd', weight: 1.2, fillColor: '#3e63dd', fillOpacity: 0.04, opacity: 0.7 },
        onEachFeature: (feat, layer) => {
          const p = feat.properties;
          layer.bindTooltip(`${Utils.escape(p.name)}${p.area_km2 ? ` · ${Utils.escape(p.area_km2)} km²` : ''}${p.facility_count ? ` · ${p.facility_count} facilit${p.facility_count === 1 ? 'y' : 'ies'}` : ''}`, { sticky: true, className: 'brgy-tip' });
        }
      });
    }
    if (!this.barangayLayer) return;
    on ? this.barangayLayer.addTo(this.map) : this.map.removeLayer(this.barangayLayer);
    if (on) this.barangayLayer.bringToBack();
  },
  /** Barangay names at a point inside each polygon (ST_PointOnSurface), shown from zoom 14 */
  async toggleBarangayLabels(on) {
    if (on && !this.barangayLabels) {
      const gj = await this._loadBarangays();
      this.barangayLabels = L.layerGroup(gj.features.filter(f => Array.isArray(f.properties.label_point) && f.properties.label_point.length === 2).map(f => {
        const [lng, lat] = f.properties.label_point;
        return L.marker([lat, lng], { interactive: false, keyboard: false,
          icon: L.divIcon({ className: 'brgy-label', html: `<span>${Utils.escape(f.properties.name)}</span>`, iconSize: null }) });
      }));
    }
    if (!this.barangayLabels) return;
    on ? this.barangayLabels.addTo(this.map) : this.map.removeLayer(this.barangayLabels);
    this._updateLabelVisibility();
  },
  _updateLabelVisibility() {
    this.map.getContainer().classList.toggle('labels-hidden', this.map.getZoom() < 14);
  },

  async toggleDistricts(on) {
    if (on && !this.districtLayer) {
      const gj = await Api.geojson(CONFIG.geo.districts);
      if (!gj) throw new Error('District boundaries could not be loaded.');
      this.districtMeta = gj.metadata || {};
      if (!gj.features.length) throw new Error(this.districtMeta.note || 'No verified district boundaries are available.');
      this.districtLayer = L.geoJSON(gj, {
        style: { color: '#8e4ec6', weight: 2, dashArray: '2 6', fillColor: '#8e4ec6', fillOpacity: 0.05 },
        onEachFeature: (feat, layer) => layer.bindTooltip(Utils.escape(feat.properties.name), { sticky: true })
      });
    }
    if (!this.districtLayer) return;
    on ? this.districtLayer.addTo(this.map) : this.map.removeLayer(this.districtLayer);
  },

  /** Outlines (and zooms to) the selected barangay when it has a verified boundary */
  async highlightBarangay(id) {
    if (this.highlightLayer) { this.map.removeLayer(this.highlightLayer); this.highlightLayer = null; }
    if (!id) return false;
    let gj;
    try { gj = await this._loadBarangays(); } catch { return false; }
    const feat = gj.features.find(f => String(f.properties.id) === String(id));
    if (!feat) return false;
    this.highlightLayer = L.geoJSON(feat, { interactive: false, style: { color: '#e5484d', weight: 3, fill: true, fillOpacity: 0.06, fillColor: '#e5484d' } }).addTo(this.map);
    this.map.fitBounds(this.highlightLayer.getBounds(), { padding: [40, 40], maxZoom: 16 });
    return true;
  },

  /* ---------- External OGC WMS / WMTS / XYZ overlays (managed in ADMIN) ---------- */
  addExternalLayer(def) {
    let layer;
    const common = { attribution: Utils.escape(def.attribution), opacity: def.opacity, minZoom: def.min_zoom, maxZoom: CONFIG.maxZoom, maxNativeZoom: def.max_zoom };
    if (def.layer_type === 'wms') {
      // OGC WMS 1.3.0 GetMap; Leaflet requests EPSG:3857 tiles to match the basemap
      layer = L.tileLayer.wms(def.url, { ...common, layers: def.layer_names, styles: def.styles || '', format: def.image_format, transparent: def.transparent, version: '1.3.0' });
    } else {
      // OGC WMTS RESTful template (GoogleMapsCompatible matrix set) or XYZ template
      const url = def.layer_type === 'wmts' ? def.url.replace('{TileMatrix}', '{z}').replace('{TileRow}', '{y}').replace('{TileCol}', '{x}') : def.url;
      layer = L.tileLayer(url, common);
    }
    const entry = { def, layer, failed: false };
    let errors = 0;
    layer.on('tileerror', () => { if (++errors === 4 && !entry.failed) { entry.failed = true; if (this.handlers.onExternalError) this.handlers.onExternalError(def); } });
    this.external.set(def.code, entry);
    return entry;
  },
  toggleExternal(code, on) {
    const e = this.external.get(code);
    if (!e) return;
    if (on) e.layer.addTo(this.map); else this.map.removeLayer(e.layer);
  },

  /* ---------- Markers (symbol = category icon + colour; shape = ownership) ---------- */
  makeIcon(f, selected = false) {
    const c = f.category;
    const closed = f.operationalStatus === 'temporarily_closed';
    const own = f.ownership ? f.ownership.code : 'unknown';
    return L.divIcon({
      className: 'hc-marker-wrap',
      html: `<div class="hc-marker own-${Utils.escape(own)} ${selected ? 'selected' : ''} ${closed ? 'closed' : ''}" style="--c:${Utils.escape(c.color)}"><span>${Icon(c.icon, { size: 18 })}</span></div>`,
      iconSize: [38, 46],
      iconAnchor: [19, 44],
      popupAnchor: [0, -40]
    });
  },

  renderMarkers(list) {
    this._lastList = list;
    this.markerLayer.clearLayers();
    this.markers.clear();
    const layers = [];
    list.forEach(f => {
      if (!f.location) return;
      const own = f.ownership ? `, ${f.ownership.name}` : '';
      const m = L.marker([f.location.lat, f.location.lng], {
        icon: this.makeIcon(f, f.code === this.selectedCode), title: `${f.name} (${f.category.name}${own})`, alt: `${f.name}, ${f.category.name}${own}`,
        riseOnHover: true, keyboard: true
      });
      m.bindPopup(() => this.handlers.popupHtml(f), { maxWidth: 290, minWidth: 220, autoPanPadding: [40, 40] });
      m.on('click', () => this.handlers.onMarkerClick && this.handlers.onMarkerClick(f.code));
      m.on('keypress', e => { if (e.originalEvent.key === 'Enter') m.fire('click'); });
      layers.push(m);
      this.markers.set(f.code, m);
    });
    if (this.markerLayer.addLayers) this.markerLayer.addLayers(layers); else layers.forEach(m => m.addTo(this.markerLayer));
  },

  highlight(code) {
    this.selectedCode = code;
    this.markers.forEach((m, mcode) => {
      const el = m.getElement();
      if (el && el.firstChild) el.firstChild.classList.toggle('selected', mcode === code);
      if (mcode === code) m.setZIndexOffset(1000); else m.setZIndexOffset(0);
    });
  },

  /** Zooms to a facility, un-clustering it if necessary, and opens its popup */
  focus(f, { popup = true } = {}) {
    const m = this.markers.get(f.code);
    const open = () => { this.highlight(f.code); if (popup && m) m.openPopup(); };
    if (m && this.markerLayer.zoomToShowLayer) {
      this.map.setView(m.getLatLng(), Math.max(this.map.getZoom(), 16), { animate: true });
      this.markerLayer.zoomToShowLayer(m, open);
    } else if (f.location) {
      this.map.flyTo([f.location.lat, f.location.lng], Math.max(this.map.getZoom(), 16), { duration: 0.6 });
      setTimeout(open, 650);
    }
  },

  fitTo(list) {
    const pts = list.filter(f => f.location).map(f => [f.location.lat, f.location.lng]);
    if (!pts.length) return this.home();
    if (pts.length === 1) return this.map.flyTo(pts[0], 16, { duration: 0.6 });
    this.map.fitBounds(L.latLngBounds(pts), { padding: [60, 60], maxZoom: 16 });
  },

  /** Reset to the full study area (Lipa City boundary extent) */
  home() {
    if (this.boundaryLayer) this.map.flyToBounds(this.boundaryLayer.getBounds(), { padding: [20, 20], duration: 0.8 });
    else this.map.flyTo(CONFIG.center, CONFIG.zoom, { duration: 0.8 });
  },

  /** Current map extent as [minLng, minLat, maxLng, maxLat] (GeoJSON / OGC bbox order) */
  bbox() {
    const b = this.map.getBounds();
    return [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
  },
  inView(f) { return !!f.location && this.map.getBounds().contains([f.location.lat, f.location.lng]); },

  /* ---------- User location (one-time reading after consent, no continuous tracking) ---------- */
  locate() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) return reject(new Error('Location is not supported by this browser. Pick a point on the map instead.'));
      navigator.geolocation.getCurrentPosition(
        pos => {
          this.userLatLng = [pos.coords.latitude, pos.coords.longitude];
          this._drawUser(pos.coords.accuracy);
          resolve(this.userLatLng);
        },
        err => reject(new Error(err.code === 1
          ? 'Location permission was denied. You can still pick a point on the map.'
          : 'Could not get your location. You can pick a point on the map instead.')),
        { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 }
      );
    });
  },
  _drawUser(accuracy) {
    if (this.userMarker) this.map.removeLayer(this.userMarker);
    if (this.userAccuracy) this.map.removeLayer(this.userAccuracy);
    this.userAccuracy = accuracy && accuracy < 2000
      ? L.circle(this.userLatLng, { radius: accuracy, color: '#3e63dd', weight: 1, fillOpacity: 0.08, interactive: false }) : null;
    this.userMarker = L.circleMarker(this.userLatLng, { radius: 9, color: '#fff', weight: 3, fillColor: '#3e63dd', fillOpacity: 1 })
      .bindTooltip(`Your location${accuracy ? ` (±${Math.round(accuracy)} m)` : ''}`);
    this.setUserVisible(this.showUser);
  },
  setUserVisible(on) {
    this.showUser = on;
    for (const l of [this.userAccuracy, this.userMarker]) if (l) { if (on) l.addTo(this.map); else this.map.removeLayer(l); }
  },

  /* ---------- Radius search area ---------- */
  drawRadius(center, meters) {
    this.clearRadius();
    this.radiusCenter = center;
    this.radiusCircle = L.layerGroup([
      L.circle(center, { radius: meters, color: '#0f8a7e', weight: 2, dashArray: '8 6', fillColor: '#0f8a7e', fillOpacity: 0.06, interactive: false }),
      L.marker(center, { keyboard: false, interactive: false, icon: L.divIcon({ className: 'radius-center', html: '<span></span>', iconSize: [18, 18], iconAnchor: [9, 9] }) })
    ]).addTo(this.map);
    const bounds = L.latLng(center).toBounds(meters * 2);
    this.map.fitBounds(bounds, { padding: [30, 30] });
  },
  clearRadius() {
    if (this.radiusCircle) { this.map.removeLayer(this.radiusCircle); this.radiusCircle = null; }
    this.radiusCenter = null;
  },
  setRadiusVisible(on) { if (this.radiusCircle) { if (on) this.radiusCircle.addTo(this.map); else this.map.removeLayer(this.radiusCircle); } },

  setStart(latlng) {
    if (this.startMarker) this.map.removeLayer(this.startMarker);
    this.startMarker = L.marker(latlng, {
      draggable: true, title: 'Starting point',
      icon: L.divIcon({ className: 'hc-marker-wrap', html: '<div class="start-pin">A</div>', iconSize: [30, 30], iconAnchor: [15, 15] })
    }).addTo(this.map).bindTooltip('Starting point (drag to adjust)');
    this.startMarker.on('dragend', () => this.handlers.onStartMoved && this.handlers.onStartMoved());
    return latlng;
  },
  startLatLng() { const p = this.startMarker && this.startMarker.getLatLng(); return p ? [p.lat, p.lng] : null; },
  clearStart() { if (this.startMarker) { this.map.removeLayer(this.startMarker); this.startMarker = null; } },

  /* ---------- Routing (OSRM road network; never drawn without a real route) ---------- */
  async route(from, f, mode = 'driving') {
    const endpoints = CONFIG.routing[mode] || CONFIG.routing.driving;
    let data = null, lastErr = null;
    for (const ep of endpoints) {
      try {
        const url = `${ep}/${from[1]},${from[0]};${f.location.lng},${f.location.lat}?overview=full&geometries=geojson&steps=true`;
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 15000);
        const res = await fetch(url, { signal: ctrl.signal }).finally(() => clearTimeout(timer));
        if (!res.ok) throw new Error(`Routing service returned ${res.status}`);
        data = await res.json();
        if (data.code !== 'Ok' || !data.routes || !data.routes.length) throw new Error('No route found between these points.');
        break;
      } catch (e) { lastErr = e; data = null; }
    }
    if (!data) throw new Error(lastErr && /No route/.test(lastErr.message) ? lastErr.message : 'The routing service is unavailable right now, so no route is drawn. Try Google Maps instead.');
    const r = data.routes[0];
    this.clearRoute();
    this.routeLayer = L.geoJSON(r.geometry, {
      style: { color: mode === 'walking' ? '#30a46c' : '#3e63dd', weight: 6, opacity: 0.85, dashArray: mode === 'walking' ? '2 10' : null, lineCap: 'round' }
    });
    if (this.showRoute) this.routeLayer.addTo(this.map);
    this.map.fitBounds(this.routeLayer.getBounds(), { padding: [80, 80] });
    const steps = (r.legs || []).flatMap(l => l.steps || []);
    return { distanceKm: r.distance / 1000, durationSec: r.duration, steps };
  },
  setRouteVisible(on) { this.showRoute = on; if (this.routeLayer) { if (on) this.routeLayer.addTo(this.map); else this.map.removeLayer(this.routeLayer); } },

  clearRoute() {
    if (this.routeLayer) { this.map.removeLayer(this.routeLayer); this.routeLayer = null; }
  },

  /* ---------- Fullscreen ---------- */
  toggleFullscreen() {
    const el = document.getElementById('mapWrap');
    if (document.fullscreenElement) document.exitFullscreen();
    else if (el.requestFullscreen) el.requestFullscreen().catch(() => document.body.classList.toggle('pseudo-fullscreen'));
    else document.body.classList.toggle('pseudo-fullscreen');
    this.refresh();
  },

  /** Call after the map container changes size (sidebar open/close, fullscreen) */
  refresh() { setTimeout(() => this.map && this.map.invalidateSize(), 250); }
};
