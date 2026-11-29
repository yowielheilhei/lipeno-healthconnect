/* ============================================================
   geo-views.js — geographic coordinate management:
   the coordinate review page (map + issue list) and the
   coordinate tools used by the facility editor (paste parsing,
   address search, device GPS).
   ============================================================ */
const GeoTools = {
  /** "13.941234, 121.162345", "13.941234 121.162345", "13.94°N, 121.16°E" or a Google Maps URL with "@lat,lng" */
  parsePair(text) {
    const s = String(text || '').trim();
    const at = s.match(/@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/);
    const m = at || s.replace(/[°NnEe]/g, ' ').match(/(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)/);
    return m ? { latitude: Number(m[1]), longitude: Number(m[2]), raw: [m[1], m[2]] } : null;
  },

  /** One-time device location reading for field verification. Resolves { latitude, longitude, accuracy } */
  gps() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) return reject(new Error('This device or browser cannot provide a GPS location.'));
      navigator.geolocation.getCurrentPosition(
        p => resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy: Math.round(p.coords.accuracy * 10) / 10 }),
        err => reject(new Error(err.code === 1 ? 'Location permission was denied.' : 'Could not read the device location. Try again outdoors or near a window.')),
        { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
    });
  },

  /** Address search dialog (OpenStreetMap Nominatim through the server). Calls onPick({latitude, longitude, label}). */
  searchDialog(initial, onPick) {
    const A = Admin, esc = A.esc;
    const m = A.modal(`<h2>Search an address or place</h2>
      <form id="geoForm" class="toolbar"><input id="geoQ" name="q" class="field" value="${esc(initial || '')}" placeholder="e.g. Mary Mediatrix Medical Center, J.P. Laurel Highway" minlength="3" required style="flex:1" />
        <button class="btn btn-primary">Search</button></form>
      <div id="geoResults"><p class="muted small">Results are suggestions from OpenStreetMap. They are <strong>not verified</strong>: zoom in and adjust the marker to the actual building before saving.</p></div>`, { size: 'lg' });
    m.el.querySelector('#geoForm').onsubmit = async e => {
      e.preventDefault();
      const box = m.el.querySelector('#geoResults');
      box.innerHTML = '<p class="muted">Searching…</p>';
      try {
        const r = await A.get(`/gis/geocode?q=${encodeURIComponent(m.el.querySelector('#geoQ').value)}`);
        box.innerHTML = (r.results.length ? `<ul class="list-plain">${r.results.map((x, i) => `<li><span>${esc(x.label)}<br><small class="muted">${esc(x.type)} · ${x.latitude.toFixed(6)}, ${x.longitude.toFixed(6)}${x.insideLipa ? '' : ' · <span class="row-error">outside Lipa City</span>'}</small></span>
          <button class="btn btn-ghost" data-pick="${i}" ${x.insideLipa ? '' : 'disabled'}>Use</button></li>`).join('')}</ul>` : '<p class="muted">No places found inside Lipa City. Try fewer words, or place the marker on the map.</p>')
          + `<p class="muted small">${esc(r.attribution)}</p>`;
        box.querySelectorAll('[data-pick]').forEach(b => b.onclick = () => { onPick(r.results[Number(b.dataset.pick)]); m.close(); });
      } catch (ex) { box.innerHTML = `<p class="form-error">${esc(ex.message)}</p>`; }
    };
    if (initial && initial.length >= 3) m.el.querySelector('#geoForm').requestSubmit();
  },

  tiles(map) {
    const dark = document.documentElement.dataset.theme === 'dark';
    return L.tileLayer(CONFIG.tiles.standard.url, { attribution: CONFIG.tiles.standard.attr, maxZoom: 19, className: dark ? 'dark-tiles' : '' }).addTo(map);
  },
  async boundary(map) {
    try {
      const gj = await fetch(CONFIG.geo.boundary, { credentials: 'include' }).then(r => (r.ok ? r.json() : null));
      if (gj) return L.geoJSON(gj, { interactive: false, style: { color: '#0f8a7e', weight: 2, dashArray: '6 6', fill: false } }).addTo(map);
    } catch { /* optional layer */ }
    return null;
  }
};

/* =========================================================
   COORDINATE REVIEW PAGE
   ========================================================= */
const GeoViews = {
  ISSUES: [
    ['', 'All facilities'], ['missing', 'No coordinates'], ['pending', 'Pending verification'], ['requires_correction', 'Requires correction'],
    ['outside_boundary', 'Outside boundary'], ['overlap', 'Overlapping locations'], ['low_gps_accuracy', 'Low GPS accuracy'], ['verified', 'Verified']
  ],
  COLORS: { verified: '#30a46c', pending_verification: '#e2a336', requires_correction: '#e5484d' },

  async coordinates(query = '') {
    const A = Admin, esc = A.esc;
    const issue = new URLSearchParams(query.replace(/^\?/, '')).get('issue') || '';
    const data = await A.get(`/gis/locations${issue ? `?issue=${issue}` : ''}`);
    const s = data.summary;
    const label = { missing: 'No coordinates', pending: 'Pending', requires_correction: 'Needs correction', outside_boundary: 'Outside boundary', overlap: `Within ${data.overlapMeters} m of another`, low_gps_accuracy: 'GPS accuracy > 30 m' };
    A.$('view').innerHTML = `
      <div class="page-head"><h1>Geographic coordinates</h1></div>
      <p class="help">Every facility needs exact WGS 84 coordinates (EPSG:4326) before it can leave draft status, and a <strong>verified</strong> location before it can be published. A coordinate with six decimal places is not automatically accurate: verify it against a field visit, a GPS reading at the facility, or confirmation from the facility.</p>
      <div class="tiles">
        ${[['verified', 'Verified locations', s.verified], ['pending', 'Pending verification', s.pending], ['requires_correction', 'Require correction', s.requires_correction],
          ['missing', 'No coordinates', s.missing], ['outside_boundary', 'Outside the boundary', s.outside_boundary], ['overlap', 'Overlapping (unconfirmed)', s.overlap],
          ['low_gps_accuracy', 'Low GPS accuracy', s.low_gps_accuracy]].map(([k, l, n]) => `<a class="tile" href="#/coordinates?issue=${k}"><div class="num">${n || 0}</div><div class="lbl">${esc(l)}</div></a>`).join('')}
      </div>
      <nav class="tabs-inline">${GeoViews.ISSUES.map(([k, l]) => `<a href="#/coordinates${k ? `?issue=${k}` : ''}" class="${k === issue ? 'active' : ''}">${esc(l)}</a>`).join('')}</nav>
      <div id="coordMap" class="editor-map" style="height:380px" role="region" aria-label="Map of facility locations"></div>
      <p class="small muted"><span class="legend-dot" style="background:${GeoViews.COLORS.verified}"></span> verified · <span class="legend-dot" style="background:${GeoViews.COLORS.pending_verification}"></span> pending · <span class="legend-dot" style="background:${GeoViews.COLORS.requires_correction}"></span> requires correction · facilities without coordinates are listed below only.</p>
      <div class="table-wrap"><table class="data"><thead><tr><th>Facility</th><th>Coordinates</th><th>Source</th><th>Status</th><th>Issues</th><th></th></tr></thead>
      <tbody>${data.items.map(i => `<tr>
        <td class="name-cell"><a href="#/facilities/${i.id}">${esc(i.name)}</a><small>${esc(i.facility_code)} · ${esc(i.category)} · ${esc(A.STATUS_LABELS[i.publication_status])}${i.barangay ? ' · ' + esc(i.barangay) : ''}</small></td>
        <td class="small">${i.latitude !== null ? `${Number(i.latitude).toFixed(6)}, ${Number(i.longitude).toFixed(6)}` : '—'}</td>
        <td class="small">${esc((A.COORDINATE_SOURCES.find(c => c[0] === i.coordinate_source) || [])[1] || '—')}${i.gps_accuracy_meters ? `<br>±${esc(i.gps_accuracy_meters)} m` : ''}</td>
        <td>${i.latitude === null ? A.locStatus('missing') : A.verifStatus(i.verification_status)}${i.verified_at ? `<br><small class="muted">${A.date(i.verified_at)}${i.verified_by ? ' · ' + esc(i.verified_by) : ''}</small>` : ''}</td>
        <td class="small">${i.issues.filter(x => x !== 'pending').map(x => `<span class="row-warn">${esc(label[x] || x)}</span>`).join('<br>')}
          ${i.overlaps.length ? `<br><small class="muted">${i.overlaps.slice(0, 3).map(o => `${esc(o.name)} (${o.meters} m)`).join(', ')}</small>` : ''}
          ${i.shared_location_confirmed ? '<br><small class="muted">Shared building confirmed</small>' : ''}</td>
        <td class="row-actions"><a class="btn btn-ghost" href="#/facilities/${i.id}">Open</a>
          ${A.user.isSuper && i.latitude !== null && i.verification_status !== 'verified' ? `<button class="btn btn-ghost" data-verify="${i.id}">Verify</button>` : ''}
          ${A.user.isSuper && i.latitude !== null && i.verification_status !== 'requires_correction' ? `<button class="btn btn-ghost" data-correct="${i.id}">Needs correction</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Nothing in this list.</td></tr>'}</tbody></table></div>`;

    // map of all located facilities in the current list
    const map = L.map('coordMap', { maxBounds: CONFIG.maxBounds, minZoom: 11 }).setView(CONFIG.center, 13);
    GeoTools.tiles(map);
    const boundary = await GeoTools.boundary(map);
    const pts = [];
    for (const i of data.items.filter(x => x.latitude !== null)) {
      const ll = [Number(i.latitude), Number(i.longitude)];
      pts.push(ll);
      L.circleMarker(ll, { radius: 7, weight: 2, color: '#fff', fillColor: GeoViews.COLORS[i.verification_status] || '#888', fillOpacity: 0.95 })
        .bindTooltip(`${esc(i.name)} (${esc(i.facility_code)})`).on('click', () => { location.hash = `#/facilities/${i.id}`; }).addTo(map);
    }
    if (pts.length > 1) map.fitBounds(L.latLngBounds(pts), { padding: [30, 30], maxZoom: 17 });
    else if (pts.length === 1) map.setView(pts[0], 17);
    else if (boundary) map.fitBounds(boundary.getBounds());
    setTimeout(() => map.invalidateSize(), 200);

    const reload = () => GeoViews.coordinates(query);
    A.$('view').querySelectorAll('[data-verify]').forEach(b => b.onclick = () => Views.workflowDialog('verify_location', 1, async v => {
      await A.post(`/facilities/${b.dataset.verify}/location/verify`, v); A.toast('Location verified.'); reload();
    }));
    A.$('view').querySelectorAll('[data-correct]').forEach(b => b.onclick = () => Views.workflowDialog('request_correction', 1, async v => {
      await A.post(`/facilities/${b.dataset.correct}/location/request-correction`, v); A.toast('Marked as requiring correction.'); reload();
    }));
  }
};

/* =========================================================
   MAP LAYERS: external OGC WMS / WMTS and XYZ overlays shown
   in the public map's layer panel
   ========================================================= */
const LayerViews = {
  TYPES: [['wms', 'OGC WMS (Web Map Service)'], ['wmts', 'OGC WMTS (Web Map Tile Service, REST template)'], ['xyz', 'XYZ tile template']],

  async list() {
    const A = Admin, esc = A.esc;
    const { items } = await A.get('/gis/layers');
    const allowed = String((window.__APP_ENV__ || {}).MAP_TILE_ORIGINS || '').split(',').filter(Boolean);
    const originOf = u => { try { return new URL(u.replace(/\{[A-Za-z]+\}/g, '0')).origin; } catch { return ''; } };
    const isAllowed = u => allowed.some(o => (o.includes('*.') ? originOf(u).endsWith(o.split('*.')[1]) && originOf(u).startsWith('https://') : o === originOf(u)));
    A.$('view').innerHTML = `
      <div class="page-head"><h1>Map layers</h1>${A.user.isSuper ? `<button class="btn btn-primary" id="addLayer">${Icon('plus')} Add layer</button>` : ''}</div>
      <section class="panel">
        <p class="help">Built-in layers (basemaps, the Lipa City and barangay boundaries, labels, health districts, roads, facility categories) are always available on the public map. Here you can add <strong>external</strong> map services as overlays: OGC WMS, OGC WMTS (RESTful template, GoogleMapsCompatible / EPSG:3857), or XYZ tiles. Only add services whose licence and usage policy allow this use, and enter their exact attribution.</p>
        <p class="help">Each service's address must also be allowed by the public website's security policy: add its origin to <code>MAP_TILE_ORIGINS</code> in <code>PUBLIC_WEBSITE/.env</code> (and in <code>ADMIN/.env</code> for the preview), then rebuild. Allowed here: ${allowed.length ? allowed.map(esc).join(', ') : '<em>none yet</em>'}.</p>
      </section>
      <div class="table-wrap"><table class="data"><thead><tr><th>Layer</th><th>Type</th><th>Service</th><th>Shown</th><th>Status</th><th></th></tr></thead><tbody>
      ${items.map(l => `<tr class="${l.archived_at ? 'dim' : ''}">
        <td class="name-cell"><strong>${esc(l.title)}</strong><small>${esc(l.code)} · ${esc(l.attribution)}</small></td>
        <td>${esc(l.layer_type.toUpperCase())}</td>
        <td class="small">${esc(originOf(l.url))}${l.layer_names ? `<br>LAYERS=${esc(l.layer_names)}` : ''}${isAllowed(l.url) ? '' : `<br><span class="row-warn">${Icon('triangle-alert', { size: 14 })} origin not in MAP_TILE_ORIGINS</span>`}</td>
        <td class="small">${l.is_enabled ? 'Offered' : 'Hidden'}${l.default_visible ? ', on by default' : ''}<br>zoom ${l.min_zoom}–${l.max_zoom} · opacity ${l.opacity}</td>
        <td>${l.archived_at ? '<span class="status archived">Archived</span>' : l.is_enabled ? '<span class="status published">Enabled</span>' : '<span class="status draft">Disabled</span>'}</td>
        <td class="row-actions">
          <button class="btn btn-ghost" data-preview="${l.id}">${Icon('eye', { size: 16 })} Preview</button>
          ${A.user.isSuper ? `${l.archived_at ? `<button class="btn btn-ghost" data-restore="${l.id}">Restore</button>` : `<button class="btn btn-ghost" data-edit="${l.id}">Edit</button><button class="btn btn-ghost" data-archive="${l.id}">Archive</button>`}` : ''}
        </td></tr>`).join('') || `<tr><td colspan="6">${A.empty('layers', 'No external layers yet.', 'The public map uses its built-in basemaps and boundary layers.')}</td></tr>`}
      </tbody></table></div>`;
    const byId = id => items.find(l => String(l.id) === String(id));
    const reload = () => LayerViews.list();
    if (A.$('addLayer')) A.$('addLayer').onclick = () => LayerViews.form(null, reload);
    A.$('view').querySelectorAll('[data-edit]').forEach(b => b.onclick = () => LayerViews.form(byId(b.dataset.edit), reload));
    A.$('view').querySelectorAll('[data-preview]').forEach(b => b.onclick = () => LayerViews.preview(byId(b.dataset.preview)));
    A.$('view').querySelectorAll('[data-archive],[data-restore]').forEach(b => b.onclick = async () => {
      const l = byId(b.dataset.archive || b.dataset.restore), op = b.dataset.archive ? 'archive' : 'restore';
      if (!(await A.confirm(`${op === 'archive' ? 'Archive' : 'Restore'} the map layer "${l.title}"? ${op === 'archive' ? 'It disappears from the public map.' : 'It is offered on the public map again if enabled.'}`, { ok: op === 'archive' ? 'Archive' : 'Restore' }))) return;
      try { await A.post(`/gis/layers/${l.id}/${op}`); A.toast(op === 'archive' ? 'Layer archived.' : 'Layer restored.'); reload(); } catch (ex) { A.toast(ex.message); }
    });
  },

  form(l, done) {
    const A = Admin, esc = A.esc, v = l || { layer_type: 'wms', image_format: 'image/png', transparent: true, opacity: 0.8, min_zoom: 11, max_zoom: 19, is_enabled: true, default_visible: false, sort_order: 100 };
    const m = A.modal(`<h2>${l ? 'Edit' : 'Add'} map layer</h2>
      <form id="layerForm" class="form-grid">
        <div><label class="field-label req" for="ly_title">Title</label><input id="ly_title" name="title" class="field" value="${esc(v.title || '')}" required maxlength="80" /></div>
        <div><label class="field-label req" for="ly_code">Code</label><input id="ly_code" name="code" class="field" value="${esc(v.code || '')}" required pattern="[a-z0-9_]{2,40}" placeholder="e.g. flood_hazard" /></div>
        <div class="span-2"><label class="field-label req" for="ly_type">Service type</label><select id="ly_type" name="layer_type" class="field">${A.pairOptions(LayerViews.TYPES, v.layer_type)}</select></div>
        <div class="span-2"><label class="field-label req" for="ly_url">Service URL (HTTPS)</label><input id="ly_url" name="url" class="field" value="${esc(v.url || '')}" required maxlength="500" />
          <p class="help" id="ly_urlHelp"></p></div>
        <div data-wms><label class="field-label" for="ly_layers">WMS layer names (LAYERS)</label><input id="ly_layers" name="layer_names" class="field" value="${esc(v.layer_names || '')}" /></div>
        <div data-wms><label class="field-label" for="ly_styles">WMS styles (optional)</label><input id="ly_styles" name="styles" class="field" value="${esc(v.styles || '')}" /></div>
        <div><label class="field-label" for="ly_fmt">Image format</label><select id="ly_fmt" name="image_format" class="field">${A.pairOptions([['image/png', 'PNG'], ['image/jpeg', 'JPEG'], ['image/webp', 'WebP']], v.image_format)}</select></div>
        <div><label class="field-label" for="ly_op">Opacity (0.1–1)</label><input id="ly_op" name="opacity" type="number" min="0.1" max="1" step="0.05" class="field" value="${esc(v.opacity)}" /></div>
        <div><label class="field-label" for="ly_min">Minimum zoom</label><input id="ly_min" name="min_zoom" type="number" min="0" max="22" class="field" value="${esc(v.min_zoom)}" /></div>
        <div><label class="field-label" for="ly_max">Maximum zoom</label><input id="ly_max" name="max_zoom" type="number" min="0" max="22" class="field" value="${esc(v.max_zoom)}" /></div>
        <div class="span-2"><label class="field-label req" for="ly_attr">Attribution (shown on the map)</label><input id="ly_attr" name="attribution" class="field" value="${esc(v.attribution || '')}" required maxlength="300" placeholder="e.g. © Agency name" /></div>
        <div><label class="field-label" for="ly_lic">Licence</label><input id="ly_lic" name="license" class="field" value="${esc(v.license || '')}" maxlength="120" /></div>
        <div><label class="field-label" for="ly_order">Order</label><input id="ly_order" name="sort_order" type="number" min="0" max="1000" class="field" value="${esc(v.sort_order)}" /></div>
        <div class="span-2"><label class="field-label" for="ly_desc">Description</label><textarea id="ly_desc" name="description" class="field" maxlength="500">${esc(v.description || '')}</textarea></div>
        <label class="inline"><input type="checkbox" name="transparent" ${v.transparent ? 'checked' : ''} /> Transparent background</label>
        <label class="inline"><input type="checkbox" name="is_enabled" ${v.is_enabled ? 'checked' : ''} /> Offer on the public map</label>
        <label class="inline"><input type="checkbox" name="default_visible" ${v.default_visible ? 'checked' : ''} /> Switched on by default</label>
        <p id="lyErr" class="form-error span-2" role="alert"></p>
        <div class="span-2 modal-actions"><button type="button" class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary">${l ? 'Save changes' : 'Add layer'}</button></div>
      </form>`, { size: 'lg' });
    const f = m.el.querySelector('#layerForm');
    const syncType = () => {
      const t = f.layer_type.value;
      f.querySelectorAll('[data-wms]').forEach(el => el.classList.toggle('hidden', t !== 'wms'));
      m.el.querySelector('#ly_urlHelp').textContent = {
        wms: 'Base URL of the WMS, without GetMap parameters, e.g. https://maps.example.org/geoserver/wms',
        wmts: 'RESTful tile template with {TileMatrix}, {TileRow}, {TileCol} in the GoogleMapsCompatible (EPSG:3857) matrix set',
        xyz: 'Tile template with {z}, {x}, {y}, e.g. https://tiles.example.org/{z}/{x}/{y}.png'
      }[t];
    };
    f.layer_type.onchange = syncType; syncType();
    f.onsubmit = async e => {
      e.preventDefault();
      try {
        const body = A.formValues(f);
        if (l) await A.put(`/gis/layers/${l.id}`, body); else await A.post('/gis/layers', body);
        m.close(); A.toast(l ? 'Layer saved.' : 'Layer added.'); done();
      } catch (ex) { m.el.querySelector('#lyErr').textContent = ex.message; }
    };
  },

  preview(l) {
    const A = Admin, esc = A.esc;
    const m = A.modal(`<h2>Preview: ${esc(l.title)}</h2><div id="layerPreviewMap" class="editor-map" style="height:360px" role="region" aria-label="Layer preview map"></div>
      <p class="help" id="lyPrevNote">${esc(l.attribution)}</p>`, { size: 'lg' });
    const map = L.map('layerPreviewMap', { maxBounds: CONFIG.maxBounds, minZoom: 11 }).setView(CONFIG.center, 13);
    GeoTools.tiles(map);
    GeoTools.boundary(map);
    const common = { attribution: esc(l.attribution), opacity: Number(l.opacity), minZoom: l.min_zoom, maxNativeZoom: l.max_zoom, maxZoom: 19 };
    const layer = l.layer_type === 'wms'
      ? L.tileLayer.wms(l.url, { ...common, layers: l.layer_names, styles: l.styles || '', format: l.image_format, transparent: l.transparent, version: '1.3.0' })
      : L.tileLayer(l.layer_type === 'wmts' ? l.url.replace('{TileMatrix}', '{z}').replace('{TileRow}', '{y}').replace('{TileCol}', '{x}') : l.url, common);
    let errors = 0, loaded = 0;
    layer.on('tileload', () => { loaded++; m.el.querySelector('#lyPrevNote').textContent = `${l.attribution} · ${loaded} tile(s) loaded`; });
    layer.on('tileerror', () => { if (++errors === 3) m.el.querySelector('#lyPrevNote').innerHTML = `<span class="row-warn">${Icon('triangle-alert', { size: 14 })} Tiles are not loading: the service may be down, the layer name may be wrong, or its origin is not in MAP_TILE_ORIGINS.</span>`; });
    layer.addTo(map);
    setTimeout(() => map.invalidateSize(), 200);
  }
};

Admin.on(/^\/coordinates(\?.*)?$/, q => GeoViews.coordinates(q || ''));
Admin.on(/^\/map-layers$/, () => LayerViews.list());
