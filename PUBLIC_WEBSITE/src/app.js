/* ============================================================
   app.js  —  wires everything together (the "controller")
   ============================================================ */
const App = {
  all: [],            // every published facility (list payload)
  visible: [],        // facilities passing current filters
  details: new Map(), // code -> full facility profile (cached)
  selectedCode: null,
  routeTarget: null,
  pickMode: null,     // 'route' | 'radius' while the next map click chooses a point
  get pickingStart() { return this.pickMode !== null; },
  sort: 'name',
  extentOnly: false,

  /* ---------- Startup ---------- */
  async init() {
    let theme = 'light';
    try { theme = localStorage.getItem('hc_theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'); } catch {}
    try { this.sort = localStorage.getItem('hc_sort') || 'name'; } catch {}

    MapView.init({
      onMarkerClick: code => this.select(code, { fly: false, popup: false, openPanel: false }),
      onMapClick: latlng => this.onMapClick(latlng),
      onPopupAction: (action, code) => this.onAction(action, code),
      onStartMoved: () => this.routeTarget && this.route(),
      popupHtml: f => UI.popupHtml(f, this.refPoint()),
      toast: msg => UI.toast(msg),
      onTileError: name => UI.toast(`${name} map tiles are not loading. Check your connection or choose another basemap.`),
      onExternalError: def => UI.markExternalFailed(def.code)
    });
    MapView.map.on('moveend', Utils.debounce(() => { if (this.extentOnly) this.refreshList(); }, 250));
    this.setTheme(theme, false);
    MapView.loadBoundary();
    UI.buildEmergency();
    this.bindEvents();
    const session = Site.loadSession();   // account + saved facilities (in parallel with the map data)
    await this.load();
    await session;
    this.renderAccountMenu();
    UI.renderSaved(this.all, this.refPoint());
    if (this.selectedCode && this.details.get(this.selectedCode)) UI.openDetail(this.details.get(this.selectedCode), this.refPoint(), this.meta.staleAfterDays);
    this.applyUrlParams();
  },

  /** Deep links: map.html?q=…, ?service=code, ?category=code, ?barangay=id, ?facility=CODE[&route=1], ?near=1 */
  applyUrlParams() {
    if (!this.meta) return;
    const p = new URLSearchParams(location.search);
    const s = Filters.state;
    let changed = false;
    if (p.get('q')) { s.query = p.get('q').slice(0, 100); changed = true; }
    for (const c of (p.get('service') || '').split(',').filter(Boolean)) {
      if (Utils.meta.services.some(x => x.code === c)) { s.services.add(c); changed = true; }
    }
    const cats = (p.get('category') || '').split(',').filter(c => Utils.meta.categories.some(x => x.code === c));
    if (cats.length) { s.categories = new Set(cats); changed = true; }
    if (p.get('barangay') && Utils.meta.barangays.some(b => String(b.id) === p.get('barangay'))) { s.barangay = p.get('barangay'); changed = true; }
    if (changed) { UI.switchTab('results'); this.refresh(true); }
    const code = p.get('facility');
    if (code && this.all.some(f => f.code === code)) {
      this.select(code);
      if (p.get('route') === '1') setTimeout(() => this.openRoute(code), 500);
    } else if (code) {
      UI.toast('That facility is not published on the map.');
    }
    if (p.get('near') === '1') this.locate();
  },

  /** Menu with site navigation and account actions (top-right account button) */
  renderAccountMenu() {
    const esc = Site.esc, u = Site.user;
    const next = encodeURIComponent(location.pathname + location.search);
    this.$('mapAccountMenu').innerHTML = `
      ${u ? `<p class="muted small">Signed in as ${esc(u.email)}</p>` : '<p class="muted small">Browsing as a guest</p>'}
      <a role="menuitem" href="/">${Icon('house', { size: 16 })} Home</a>
      <a role="menuitem" href="/directory.html">${Icon('list', { size: 16 })} Facility directory</a>
      <a role="menuitem" href="/services.html">${Icon('stethoscope', { size: 16 })} Healthcare services</a>
      <a role="menuitem" href="/about.html">${Icon('info', { size: 16 })} About</a>
      <button role="menuitem" type="button" data-theme-toggle>${Icon('sun-moon', { size: 16 })} Light / dark theme</button>
      <hr>
      ${u ? `<a role="menuitem" href="/profile.html">${Icon('user', { size: 16 })} My profile</a>
             <a role="menuitem" href="/saved.html">${Icon('bookmark', { size: 16 })} Saved facilities</a>
             ${u.isAdmin ? `<a role="menuitem" href="${Site.esc(Site.adminHref())}">${Icon('layout-dashboard', { size: 16 })} Admin dashboard</a>` : ''}
             <button role="menuitem" data-logout>${Icon('log-out', { size: 16 })} Sign out</button>`
          : `<a role="menuitem" href="/login.html?next=${next}">${Icon('log-in', { size: 16 })} Sign in</a>
             ${Site.registrationEnabled ? `<a role="menuitem" href="/register.html">${Icon('user-plus', { size: 16 })} Create account</a>` : ''}`}`;
    this.$('mapAccountBtn').innerHTML = u ? Utils.escape((u.firstName || u.email || '?').charAt(0).toUpperCase()) : Icon('user');
    const lo = this.$('mapAccountMenu').querySelector('[data-logout]');
    if (lo) lo.onclick = () => Site.logout();
    this.$('mapAccountMenu').querySelector('[data-theme-toggle]').onclick = () => this.setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  },

  async load() {
    UI.setLoading(true);
    try {
      const [meta, facilities] = await Promise.all([Api.meta(), Api.facilities()]);
      Utils.setMeta(meta);
      this.meta = meta;
      this.all = facilities;
      Filters.init();
      UI.buildFilters();
      UI.buildLayerPanel();
      UI.buildSources(meta.sources || []);
      this.loadExternalLayers();
      UI.syncFilterInputs();
      this.$('sortSelect').value = this.sort;
      UI.setLoading(false);
      this.refresh(true);
      this.openFromHash();
    } catch (e) {
      UI.setLoading(false, e.message);
    }
  },

  $(id) { return document.getElementById(id); },

  /** Point distances are measured from: the radius-search centre, else the user's location */
  refPoint() { return Filters.state && Filters.state.radius ? Filters.state.radius.center : MapView.userLatLng; },

  /* ---------- Recompute visible list + redraw ---------- */
  refresh(fit = false) {
    this.visible = Filters.apply(this.all, this.refPoint());
    MapView.renderMarkers(this.visible);
    UI.updateCounts(Filters.counts(this.all));
    this.refreshList();
    UI.renderSaved(this.all, this.refPoint());
    UI.syncFilterInputs();
    UI.syncLayerPanel();
    if (this.selectedCode) MapView.highlight(this.selectedCode);
    if (fit && this.visible.length) MapView.fitTo(this.visible);
  },

  /** The list (not the markers) can be limited to the visible map extent; panning only re-renders the list */
  refreshList() {
    const list = this.extentOnly ? this.visible.filter(f => MapView.inView(f)) : this.visible;
    UI.renderResults(list, this.refPoint(), this.sort, this.all.length, { extentOnly: this.extentOnly, mapCount: this.visible.length });
    this.$('mapTitleCount').textContent = `${this.visible.length} of ${this.all.length} published facilities shown`;
  },

  /* ---------- External WMS / WMTS / XYZ layers configured by administrators ---------- */
  async loadExternalLayers() {
    try {
      const { layers } = await Api.get(CONFIG.geo.layers);
      layers.forEach(def => MapView.addExternalLayer(def));
      UI.buildExternalLayers(layers);
      layers.filter(l => l.default_visible).forEach(l => MapView.toggleExternal(l.code, true));
    } catch { /* optional layers: the map works without them */ }
  },

  /* ---------- Radius search (PostGIS ST_DWithin + ST_Distance on the server) ---------- */
  radiusKm() {
    const sel = this.$('radiusSelect').value;
    if (sel !== 'custom') return Number(sel);
    const km = Number(this.$('radiusCustom').value);
    return Number.isFinite(km) && km >= 0.1 && km <= 50 ? km : null;
  },

  async radiusSearch(center, label) {
    const km = this.radiusKm();
    if (!km) { UI.radiusStatus('Enter a custom radius between 0.1 and 50 km.'); return; }
    UI.radiusStatus('Searching…', true);
    try {
      const q = new URLSearchParams({ lat: center[0].toFixed(6), lng: center[1].toFixed(6), radius_km: String(km), limit: '500' });
      const r = await Api.get(`${CONFIG.geo.nearby}?${q}`);
      Filters.state.radius = { center, km, label, distances: new Map(r.facilities.map(x => [x.code, x.distanceMeters])) };
      MapView.drawRadius(center, km * 1000);
      this.sort = 'distance';
      this.$('sortSelect').value = 'distance';
      this.refresh();
      const n = this.visible.length;
      UI.radiusStatus(`${n} facilit${n === 1 ? 'y' : 'ies'} within ${Utils.formatKm(km)} of ${label}${n !== r.facilities.length ? ` (${r.facilities.length} before the other filters)` : ''}.`);
      this.$('btnRadiusClear').classList.remove('hidden');
      UI.switchTab('results');
    } catch (e) { UI.radiusStatus(e.message); }
  },

  clearRadius() {
    Filters.state.radius = null;
    MapView.clearRadius();
    UI.radiusStatus('');
    this.$('btnRadiusClear').classList.add('hidden');
    this.refresh();
  },

  /* ---------- Location consent (asked before the browser prompt, once per visit) ---------- */
  locationConsent() {
    let given = false;
    try { given = sessionStorage.getItem('hc_loc_ok') === '1'; } catch {}
    if (given) return Promise.resolve('allow');
    return new Promise(resolve => {
      this._consentResolve = resolve;
      UI.openModal('locationModal');
    });
  },
  answerConsent(answer) {
    if (answer === 'allow') { try { sessionStorage.setItem('hc_loc_ok', '1'); } catch {} }
    const r = this._consentResolve; this._consentResolve = null;
    UI.closeModals();
    if (r) r(answer);
  },

  /* ---------- Select a facility ---------- */
  async select(code, { fly = true, popup = true, openPanel = true } = {}) {
    const f = this.all.find(x => x.code === code);
    if (!f) return;
    this.selectedCode = code;
    MapView.highlight(code);
    // on phones the bottom sheet replaces the popup
    const phone = matchMedia('(max-width: 860px)').matches;
    if (fly) MapView.focus(f, { popup: popup && !(openPanel && phone) });
    history.replaceState(null, '', `#facility=${encodeURIComponent(code)}`);
    this.$('sidebar').classList.remove('open'); // close drawer on mobile
    this.$('btnMenu').setAttribute('aria-expanded', 'false');
    if (openPanel) await this.openDetail(code);
  },

  async openDetail(code) {
    const f = this.all.find(x => x.code === code);
    if (!f) return;
    UI.detailLoading(f);
    try {
      let full = this.details.get(code);
      if (!full) { full = await Api.facility(code); this.details.set(code, full); }
      if (this.selectedCode === code) UI.openDetail(full, this.refPoint(), this.meta.staleAfterDays);
    } catch (e) {
      UI.toast(e.message);
      UI.closeDetail();
    }
  },

  openFromHash() {
    const m = location.hash.match(/facility=([A-Za-z0-9-]+)/);
    if (m && this.all.some(f => f.code === m[1])) this.select(decodeURIComponent(m[1]));
  },

  setTheme(theme, save = true) {
    document.documentElement.dataset.theme = theme;
    MapView.setTheme(theme);
    if (save) { try { localStorage.setItem('hc_theme', theme); } catch {} }
  },

  /* ---------- Location ---------- */
  /** Shows the user's location (after consent) and, unless quiet, lists facilities within the selected radius */
  async locate({ quiet = false } = {}) {
    const answer = await this.locationConsent();
    if (answer === 'pick') { this.startPicking('radius'); return null; }
    if (answer !== 'allow') return null;
    try {
      const pos = await MapView.locate();
      this.sort = 'distance';
      this.$('sortSelect').value = 'distance';
      if (quiet) { this.refresh(); return pos; }
      await this.radiusSearch(pos, 'your location');
      const near = UI.sortList(this.visible, pos, 'distance')[0];
      if (near) UI.toast(`Nearest: ${near.name} (${UI.distanceText(near, pos)})`);
      return pos;
    } catch (e) {
      UI.toast(e.message);
      UI.radiusStatus(`${e.message}`);
      return null;
    }
  },

  /* ---------- Directions ---------- */
  openRoute(code) {
    const f = this.all.find(x => x.code === code);
    if (!f || !f.location) return;
    this.routeTarget = f;
    UI.closeDetail(); // the detail panel would cover the directions panel on smaller screens
    UI.openRoutePanel(f);
    if (!MapView.userLatLng && !MapView.startLatLng()) this.$('routeFrom').value = 'gps';
    this.updateGmapsLink();
    this.route();
  },

  routeMode() { return document.querySelector('input[name="routeMode"]:checked').value; },

  async resolveStart() {
    const choice = this.$('routeFrom').value;
    if (choice === 'gps') {
      MapView.clearStart();
      if (MapView.userLatLng) return MapView.userLatLng;
      UI.routeStatus('Getting your location…');
      const answer = await this.locationConsent();
      if (answer !== 'allow') { this.$('routeFrom').value = 'pick'; this.startPicking('route'); return null; }
      try { return await MapView.locate(); } catch (e) {
        UI.routeStatus(e.message);
        this.$('routeFrom').value = 'pick';
        this.startPicking('route');
        return null;
      }
    }
    if (choice === 'pick') {
      const p = MapView.startLatLng();
      if (!p) { this.startPicking('route'); return null; }
      return p;
    }
    if (choice.startsWith('brgy:')) {
      const b = Utils.meta.barangays.find(x => String(x.id) === choice.slice(5));
      if (b && b.centroid_lat) return MapView.setStart([b.centroid_lat, b.centroid_lng]);
    }
    return null;
  },

  startPicking(mode = 'route') {
    this.pickMode = mode;
    document.body.classList.add('picking');
    const msg = mode === 'radius' ? 'Click or tap the map to choose the centre of the search.' : 'Click or tap the map to set your starting point.';
    if (mode === 'radius') { UI.radiusStatus(msg); UI.toast(msg); if (matchMedia('(max-width: 860px)').matches) this.$('sidebar').classList.remove('open'); }
    else UI.routeStatus(msg);
  },
  stopPicking() { this.pickMode = null; document.body.classList.remove('picking'); },

  onMapClick(latlng) {
    if (!this.pickMode) return;
    const mode = this.pickMode;
    this.stopPicking();
    if (mode === 'radius') { this.radiusSearch(latlng, 'the selected point'); return; }
    MapView.setStart(latlng);
    this.$('routeFrom').value = 'pick';
    this.route();
  },

  async route() {
    const f = this.routeTarget;
    if (!f) return;
    const from = await this.resolveStart();
    this.updateGmapsLink(from);
    if (!from) return;
    const mode = this.routeMode();
    UI.routeStatus('Finding route…');
    try {
      const info = await MapView.route(from, f, mode);
      UI.routeStatus('');
      UI.showRoute(info, mode);
    } catch (e) { UI.routeStatus(e.message); }
  },

  updateGmapsLink(from = null) {
    const f = this.routeTarget;
    if (!f) return;
    const start = from || (this.$('routeFrom').value === 'gps' ? MapView.userLatLng : MapView.startLatLng());
    this.$('routeGmaps').href = Utils.googleMapsUrl(f, start, this.routeMode());
  },

  closeRoute() {
    MapView.clearRoute();
    MapView.clearStart();
    this.stopPicking();
    this.routeTarget = null;
    UI.closeRoutePanel();
  },

  /* ---------- Shared actions (popup, detail panel) ---------- */
  onAction(action, code) {
    if (action === 'details') { this.select(code, { fly: false }); MapView.map.closePopup(); }
    if (action === 'route') { MapView.map.closePopup(); this.openRoute(code); }
    if (action === 'save') {
      Site.toggleSaved(code).then(nowSaved => {
        if (nowSaved === null) return; // guest: sign-in prompt shown
        document.querySelectorAll(`[data-action="save"][data-id="${CSS.escape(code)}"]`).forEach(b => b.innerHTML = Utils.saveLabel(nowSaved));
        UI.renderSaved(this.all, this.refPoint());
      }).catch(err => UI.toast(err.message));
    }
    if (action === 'share') {
      const url = `${location.origin}${location.pathname}#facility=${encodeURIComponent(code)}`;
      (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject())
        .then(() => UI.toast('Link copied'), () => UI.toast(url));
    }
  },

  /* ---------- Event wiring ---------- */
  bindEvents() {
    const $ = id => this.$(id);
    const refresh = () => this.refresh();

    // sidebar tabs
    document.querySelectorAll('.tab').forEach(b => b.onclick = () => UI.switchTab(b.dataset.tab));

    // checkboxes + selects in the filter panel (event delegation)
    $('sidebar').addEventListener('change', e => {
      const el = e.target, s = Filters.state;
      const toggle = (set, key) => (el.checked ? set.add(key) : set.delete(key));
      if (el.dataset.category) toggle(s.categories, el.dataset.category);
      else if (el.dataset.service) toggle(s.services, el.dataset.service);
      else if (el.dataset.availability) toggle(s.availability, el.dataset.availability);
      else if (el.dataset.ownership) toggle(s.ownership, el.dataset.ownership);
      else if (el.dataset.operational) toggle(s.operational, el.dataset.operational);
      else if (el.id === 'openNowToggle') s.openNow = el.checked;
      else if (el.id === 'open24Toggle') s.open24 = el.checked;
      else if (el.id === 'weekendToggle') s.weekends = el.checked;
      else if (el.id === 'barangayFilter') {
        s.barangay = el.value;
        this.refresh(false);
        // zoom to the barangay polygon when a verified boundary exists, otherwise to its facilities
        MapView.highlightBarangay(el.value).then(ok => { if (!ok && this.visible.length) MapView.fitTo(this.visible); });
        return;
      }
      else if (el.id === 'districtFilter') s.district = el.value;
      else if (el.id === 'extentToggle') { this.extentOnly = el.checked; this.refreshList(); UI.syncFilterInputs(); return; }
      else if (el.id === 'radiusSelect') { this.$('radiusCustomWrap').classList.toggle('hidden', el.value !== 'custom'); if (s.radius && el.value !== 'custom') this.radiusSearch(s.radius.center, s.radius.label); return; }
      else if (el.id === 'radiusCustom') { if (s.radius) this.radiusSearch(s.radius.center, s.radius.label); return; }
      else if (el.id === 'sortSelect') { this.sort = el.value; try { localStorage.setItem('hc_sort', this.sort); } catch {} if (this.sort === 'distance' && !this.refPoint()) { this.locate({ quiet: true }); return; } }
      else if (el.id === 'showEmptyCats') { UI.buildCategoryFilters(); return; }
      else return;
      this.refresh(el.id === 'districtFilter');
    });

    $('serviceSearch').addEventListener('input', Utils.debounce(e => UI.filterServiceList(e.target.value), 120));

    // select all / clear buttons
    document.querySelector('[data-select-all="categories"]').onclick = () => { Filters.state.categories = new Set(Utils.meta.categories.map(c => c.code)); refresh(); };
    document.querySelector('[data-clear="categories"]').onclick = () => { Filters.state.categories.clear(); refresh(); };
    document.querySelector('[data-clear="services"]').onclick = () => { Filters.state.services.clear(); refresh(); };
    $('btnResetFilters').onclick = () => { Filters.reset(); MapView.clearRadius(); MapView.highlightBarangay(null); UI.radiusStatus(''); $('btnRadiusClear').classList.add('hidden'); this.refresh(true); };

    // radius / nearby search
    $('btnRadiusLocate').onclick = () => this.locate();
    $('btnRadiusPick').onclick = () => this.startPicking('radius');
    $('btnRadiusClear').onclick = () => this.clearRadius();
    $('btnLocAllow').onclick = () => this.answerConsent('allow');
    $('btnLocPick').onclick = () => this.answerConsent('pick');

    // active filter chips + empty-state reset
    $('tab-results').addEventListener('click', e => {
      const chip = e.target.closest('[data-remove-filter]');
      if (chip) {
        const s = Filters.state, k = chip.dataset.removeFilter;
        if (k === 'service') s.services.delete(chip.dataset.value);
        else if (k === 'query') s.query = '';
        else if (k === 'radius') return this.clearRadius();
        else if (k === 'extent') { this.extentOnly = false; $('extentToggle').checked = false; return this.refreshList(); }
        else if (typeof s[k] === 'boolean') s[k] = false;
        else { s[k] = ''; if (k === 'barangay') MapView.highlightBarangay(null); }
        return this.refresh();
      }
      if (e.target.closest('[data-action="reset-filters"]')) { $('btnResetFilters').click(); }
    });

    // search + autocomplete
    const input = $('searchInput');
    const onSearch = Utils.debounce(() => {
      Filters.state.query = input.value;
      this.refresh();
      const q = input.value.trim();
      UI.showSuggestions(q ? UI.suggestions(q, this.all) : [], item => this.pickSuggestion(item));
      if (q) UI.switchTab('results');
    }, 180);
    input.addEventListener('input', onSearch);
    input.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') { if (UI.moveSuggestion(1)) e.preventDefault(); }
      else if (e.key === 'ArrowUp') { if (UI.moveSuggestion(-1)) e.preventDefault(); }
      else if (e.key === 'Enter') {
        if (!UI.pickActiveSuggestion()) { UI.hideSuggestions(); UI.switchTab('results'); if (this.visible.length) MapView.fitTo(this.visible); }
        e.preventDefault();
      }
    });
    document.addEventListener('click', e => { if (!e.target.closest('.search-wrap')) UI.hideSuggestions(); });

    // cards (results + saved): click or keyboard
    ['resultsList', 'savedList'].forEach(id => {
      $(id).addEventListener('click', e => { const c = e.target.closest('.card'); if (c) this.select(c.dataset.id); });
      $(id).addEventListener('keydown', e => {
        const c = e.target.closest('.card');
        if (c && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); this.select(c.dataset.id); }
      });
    });

    // detail panel buttons
    $('detailPanel').addEventListener('click', e => {
      const b = e.target.closest('[data-action]'); if (b) this.onAction(b.dataset.action, b.dataset.id);
    });
    $('btnCloseDetail').onclick = () => {
      UI.closeDetail(); this.selectedCode = null; MapView.highlight(null);
      history.replaceState(null, '', location.pathname);
    };
    $('btnCollapseDetail').onclick = () => $('detailPanel').classList.toggle('collapsed');

    // map buttons
    $('btnLocate').onclick = () => this.locate();
    $('btnFit').onclick = () => MapView.fitTo(this.visible);
    $('btnHome').onclick = () => MapView.home();
    $('btnFullscreen').onclick = () => MapView.toggleFullscreen();
    document.addEventListener('fullscreenchange', () => MapView.refresh());
    const panelToggle = (btnId, panelId) => {
      $(btnId).onclick = () => {
        const hidden = $(panelId).classList.toggle('hidden');
        $(btnId).setAttribute('aria-expanded', String(!hidden));
      };
    };
    panelToggle('btnLayers', 'layersPanel');
    panelToggle('btnLegend', 'legendPanel');
    $('layerBoundary').onchange = e => MapView.toggleBoundary(e.target.checked);
    const asyncLayer = (id, fn) => {
      $(id).onchange = async e => {
        try {
          await fn(e.target.checked);
          $('barangayLayerNote').textContent = (MapView.barangayMeta && MapView.barangayMeta.note) || '';
        } catch (err) {
          UI.toast(err.message); e.target.checked = false; $('barangayLayerNote').textContent = err.message;
          if (id === 'layerDistricts') e.target.disabled = true;   // no verified data: the layer cannot be shown
        }
      };
    };
    asyncLayer('layerBarangays', on => MapView.toggleBarangays(on));
    asyncLayer('layerLabels', on => MapView.toggleBarangayLabels(on));
    asyncLayer('layerDistricts', on => MapView.toggleDistricts(on));
    $('layerCluster').onchange = e => MapView.setClustering(e.target.checked);
    $('layerMarkers').onchange = e => MapView.setMarkersVisible(e.target.checked);
    $('layerRoads').onchange = e => MapView.toggleRoads(e.target.checked);
    $('layerUser').onchange = e => MapView.setUserVisible(e.target.checked);
    $('layerRadius').onchange = e => MapView.setRadiusVisible(e.target.checked);
    $('layerRoute').onchange = e => MapView.setRouteVisible(e.target.checked);
    // facility layers by category and ownership share their state with the sidebar filters
    $('layersPanel').addEventListener('change', e => {
      const el = e.target, s = Filters.state;
      if (el.dataset.layerCategory) { el.checked ? s.categories.add(el.dataset.layerCategory) : s.categories.delete(el.dataset.layerCategory); this.refresh(); }
      else if (el.dataset.layerOwnership) { el.checked ? s.ownership.add(el.dataset.layerOwnership) : s.ownership.delete(el.dataset.layerOwnership); this.refresh(); }
      else if (el.name === 'basemap') this.setBase(el.value);
      else if (el.dataset.external) MapView.toggleExternal(el.dataset.external, el.checked);
    });
    $('btnMobileList').onclick = () => { $('sidebar').classList.add('open'); UI.switchTab('results'); };

    // route panel
    $('btnCloseRoute').onclick = () => this.closeRoute();
    $('btnRouteGo').onclick = () => this.route();
    $('routeFrom').onchange = () => { if ($('routeFrom').value === 'pick') { MapView.clearStart(); this.startPicking(); } else this.route(); };
    document.querySelectorAll('input[name="routeMode"]').forEach(r => r.onchange = () => { this.updateGmapsLink(); this.route(); });

    // top bar
    $('baseMapSelect').onchange = e => this.setBase(e.target.value);
    $('btnTitleSources').onclick = () => UI.openModal('aboutModal');
    $('ogcLink').href = `${CONFIG.geo.ogc}/collections`;
    $('btnTheme').onclick = () => this.setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
    $('btnEmergency').onclick = () => UI.openModal('emergencyModal');
    $('btnAbout').onclick = () => UI.openModal('aboutModal');
    document.querySelectorAll('.modal').forEach(m => m.addEventListener('click', e => {
      if (e.target === m || e.target.closest('[data-close-modal]')) { if (this._consentResolve) this.answerConsent('cancel'); else UI.closeModals(); }
    }));
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      if (!document.querySelector('.modal:not(.hidden)') && this.pickMode) { this.stopPicking(); UI.routeStatus(''); UI.radiusStatus(''); }
      if (this._consentResolve) this.answerConsent('cancel');
      UI.closeModals(); UI.hideSuggestions();
    });
    $('loadingState').addEventListener('click', e => { if (e.target.closest('[data-action="retry"]')) this.load(); });
    window.addEventListener('hashchange', () => this.openFromHash());

    // account / navigation menu
    $('mapAccountBtn').onclick = e => {
      e.stopPropagation();
      const open = $('mapAccountMenu').classList.toggle('hidden') === false;
      $('mapAccountBtn').setAttribute('aria-expanded', String(open));
    };
    document.addEventListener('click', e => { if (!e.target.closest('.account-menu')) $('mapAccountMenu').classList.add('hidden'); });

    // mobile sidebar drawer
    $('btnMenu').onclick = () => {
      const open = $('sidebar').classList.toggle('open');
      $('btnMenu').setAttribute('aria-expanded', String(open));
      MapView.refresh();
    };
  },

  /** Basemap from the top bar or the layer panel (both stay in sync); roads overlay on by default over imagery */
  setBase(key) {
    MapView.setBase(key);
    this.$('baseMapSelect').value = key;
    document.querySelectorAll('input[name="basemap"]').forEach(r => { r.checked = r.value === key; });
    if (key === 'satellite' && !this.$('layerRoads').checked) { this.$('layerRoads').checked = true; MapView.toggleRoads(true); }
  },

  pickSuggestion(item) {
    const s = Filters.state;
    const input = this.$('searchInput');
    if (item.type === 'facility') { this.select(item.value); return; }
    input.value = ''; s.query = '';
    if (item.type === 'service') { s.services.add(item.value); UI.toast(`Showing facilities that offer ${Utils.serviceMeta(item.value).name}`); }
    if (item.type === 'category') s.categories = new Set([item.value]);
    if (item.type === 'barangay') { s.barangay = item.value; UI.switchTab('results'); this.refresh(false); MapView.highlightBarangay(item.value).then(ok => { if (!ok) MapView.fitTo(this.visible); }); return; }
    UI.switchTab('results');
    this.refresh(true);
  }
};

document.addEventListener('DOMContentLoaded', () => App.init());
