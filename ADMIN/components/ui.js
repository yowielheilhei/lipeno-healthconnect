/* ============================================================
   ui.js  —  builds / updates the HTML (sidebar, cards, detail
   panel, popups, route panel, legend, modals)
   All dynamic text goes through Utils.escape (XSS protection).
   ============================================================ */
const UI = {
  $: id => document.getElementById(id),
  esc: s => Utils.escape(s),

  /* ---------- Distances ---------- */
  /** Straight-line distance in km from a reference point: the spatial database's value during a radius
      search (geodesic, WGS 84 spheroid), otherwise the great-circle (haversine) distance in the browser */
  distanceKm(f, ref) {
    const r = typeof Filters !== 'undefined' && Filters.state && Filters.state.radius;
    if (r && ref === r.center && r.distances.has(f.code)) return r.distances.get(f.code) / 1000;
    return Utils.distanceTo(ref, f);
  },
  distanceText(f, ref) {
    const d = this.distanceKm(f, ref);
    return d === null ? '' : `${Utils.formatKm(d)} straight-line`;
  },
  radiusStatus(msg, busy = false) {
    const el = this.$('radiusStatus');
    if (el) el.innerHTML = busy ? `<span class="spinner small" aria-hidden="true"></span> ${this.esc(msg)}` : this.esc(msg || '');
  },
  locationBadge(f) {
    if (!f.location) return '';
    return f.locationStatus === 'verified'
      ? `<span class="pill verified-loc" title="Coordinates verified by an administrator${f.locationVerifiedAt ? ' on ' + this.esc(Utils.formatDate(String(f.locationVerifiedAt).slice(0, 10))) : ''}">${Icon('badge-check', { size: 14 })} Location verified</span>`
      : `<span class="pill" title="Coordinates not yet verified">${Icon('circle-help', { size: 14 })} Location unverified</span>`;
  },

  /* ---------- Sidebar filter lists ---------- */
  buildFilters() {
    const m = Utils.meta;
    const esc = this.esc;

    this.$('serviceFilters').innerHTML = m.serviceCategories.map(sc => `
      <div class="svc-group" data-svc-group>
        <p class="svc-group-title">${Icon(sc.icon, { size: 16 })} ${esc(sc.name)}</p>
        ${sc.services.map(s => `
          <label class="check-row" data-svc-row data-search="${esc(Utils.norm([s.name, ...(s.synonyms || [])].join(' ')))}">
            <input type="checkbox" data-service="${esc(s.code)}" />
            <span class="check-label">${esc(s.name)}</span>
            <span class="count" data-service-count="${esc(s.code)}">0</span>
          </label>`).join('')}
      </div>`).join('');

    this.$('availabilityFilters').innerHTML = m.availability.map(a => `
      <label class="check-row">
        <input type="checkbox" data-availability="${esc(a.code)}" />
        <span class="pill avail-${esc(a.code)}">${esc(a.label)}</span>
      </label>`).join('');

    this.$('ownershipFilters').innerHTML = m.ownershipTypes.map(o => `
      <label class="chip-toggle"><input type="checkbox" data-ownership="${esc(o.code)}" />
        <span>${esc(o.name)} <span class="count">${o.count}</span></span></label>`).join('');

    this.$('operationalFilters').innerHTML = m.operational.filter(o => o.code !== 'unknown').map(o => `
      <label class="check-row"><input type="checkbox" data-operational="${esc(o.code)}" />
        <span class="check-label">${esc(o.label)}</span></label>`).join('');

    this.$('barangayFilter').innerHTML = '<option value="">All barangays</option>' + m.barangays.map(b =>
      `<option value="${b.id}">${esc(b.name)}${b.count ? ` (${b.count})` : ''}</option>`).join('');
    this.$('districtFilter').innerHTML = '<option value="">All districts</option>' + m.districts.map(d =>
      `<option value="${esc(d.code)}">${esc(d.name)}</option>`).join('');
    this.$('routeFromBarangays').innerHTML = m.barangays.filter(b => b.centroid_lat).map(b =>
      `<option value="brgy:${b.id}">${esc(b.name)}</option>`).join('');

    this.buildCategoryFilters();
    this.buildLegend();
  },

  buildCategoryFilters() {
    const showEmpty = this.$('showEmptyCats').checked;
    const esc = this.esc;
    this.$('typeFilters').innerHTML = Utils.meta.categories.filter(c => showEmpty || c.count > 0).map(c => `
      <label class="check-row ${c.count ? '' : 'dim'}">
        <input type="checkbox" data-category="${esc(c.code)}" ${Filters.state.categories.has(c.code) ? 'checked' : ''} />
        <span class="dot" style="background:${esc(c.color)}">${Icon(c.icon, { size: 14 })}</span>
        <span class="check-label">${esc(c.name)}</span>
        <span class="count" data-category-count="${esc(c.code)}">${c.count}</span>
      </label>`).join('') || '<p class="empty-msg">No facility types yet.</p>';
  },

  updateCounts(counts) {
    document.querySelectorAll('[data-service-count]').forEach(el => {
      const n = counts.services[el.dataset.serviceCount] || 0;
      el.textContent = n;
      el.closest('.check-row').classList.toggle('dim', n === 0);
    });
    document.querySelectorAll('[data-category-count]').forEach(el => { el.textContent = counts.categories[el.dataset.categoryCount] || 0; });
    const offered = Object.keys(counts.services).length;
    this.$('servicesCount').textContent = `${offered} available`;
  },

  filterServiceList(q) {
    const n = Utils.norm(q);
    document.querySelectorAll('[data-svc-row]').forEach(r => r.classList.toggle('hidden', !!n && !r.dataset.search.includes(n)));
    document.querySelectorAll('[data-svc-group]').forEach(g => g.classList.toggle('hidden', !g.querySelector('[data-svc-row]:not(.hidden)')));
  },

  syncFilterInputs() {
    const s = Filters.state;
    document.querySelectorAll('[data-category]').forEach(el => el.checked = s.categories.has(el.dataset.category));
    document.querySelectorAll('[data-service]').forEach(el => el.checked = s.services.has(el.dataset.service));
    document.querySelectorAll('[data-availability]').forEach(el => el.checked = s.availability.has(el.dataset.availability));
    document.querySelectorAll('[data-ownership]').forEach(el => el.checked = s.ownership.has(el.dataset.ownership));
    document.querySelectorAll('[data-operational]').forEach(el => el.checked = s.operational.has(el.dataset.operational));
    this.$('barangayFilter').value = s.barangay;
    this.$('districtFilter').value = s.district;
    this.$('openNowToggle').checked = s.openNow;
    this.$('open24Toggle').checked = s.open24;
    this.$('weekendToggle').checked = s.weekends;
    if (this.$('searchInput').value !== s.query) this.$('searchInput').value = s.query;
    const n = Filters.activeCount();
    this.$('filtersBadge').textContent = n;
    this.$('filtersBadge').classList.toggle('hidden', n === 0);
  },

  /* ---------- Result / saved cards ---------- */
  cardHtml(f, userLatLng) {
    const esc = this.esc;
    const c = f.category;
    const st = Utils.status(f);
    const dist = this.distanceText(f, userLatLng);
    const matched = [...Filters.state.services].map(code => f.services.find(s => s.code === code)).filter(Boolean);
    return `
      <article class="card" data-id="${esc(f.code)}" tabindex="0" role="button" aria-label="${esc(f.name)}, ${esc(c.name)}">
        <div class="card-icon own-${esc(f.ownership ? f.ownership.code : 'unknown')}" style="background:${esc(c.color)}" aria-hidden="true">${Icon(c.icon, { size: 20 })}</div>
        <div class="card-body">
          <h4>${esc(f.name)}</h4>
          <p class="muted">${esc(c.name)}${f.ownership ? ' · ' + esc(f.ownership.name) : ''}${dist ? ` · <strong>${esc(dist)}</strong>` : ''}</p>
          <p class="muted small">${esc(f.address.barangay ? f.address.barangay.name : f.address.full)}</p>
          <span class="pill ${st.state}">${esc(st.label)}</span>
          ${matched.map(s => `<span class="pill avail-${esc(s.status)}">${esc(s.name)}: ${esc(Utils.availabilityLabel(s.status))}</span>`).join(' ')}
        </div>
      </article>`;
  },

  sortList(list, userLatLng, sort) {
    const arr = [...list];
    if (sort === 'distance' && userLatLng) arr.sort((a, b) => (this.distanceKm(a, userLatLng) ?? 1e9) - (this.distanceKm(b, userLatLng) ?? 1e9));
    else if (sort === 'category') arr.sort((a, b) => a.category.name.localeCompare(b.category.name) || a.name.localeCompare(b.name));
    else arr.sort((a, b) => a.name.localeCompare(b.name));
    return arr;
  },

  renderResults(list, userLatLng, sort, totalPublished, { extentOnly = false, mapCount = list.length } = {}) {
    this.$('resultsBadge').textContent = list.length;
    this.$('mobileCount').textContent = list.length;
    const sorted = this.sortList(list, userLatLng, sort);
    const qs = Filters.serviceFromQuery(Filters.state.query);
    const r = Filters.state.radius;
    this.$('resultsSummary').textContent = totalPublished === 0
      ? 'No facilities have been published yet.'
      : `${list.length} of ${totalPublished} facilities${qs ? ` offering ${qs.name}` : ''}${r ? ` within ${Utils.formatKm(r.km)} of ${r.label}` : ''}${extentOnly ? ` in the visible map area (${mapCount} match the filters in total)` : ''}${userLatLng && sort === 'distance' ? ', nearest first (straight-line distance)' : ''}.`;
    this.$('resultsList').innerHTML = sorted.length
      ? sorted.map(f => this.cardHtml(f, userLatLng)).join('')
      : `<div class="empty-msg"><p><strong>No facilities match.</strong></p><p>${qs ? `No published facility has verified information that it offers <em>${this.esc(qs.name)}</em> with the selected availability.` : 'Try a different search or remove some filters.'}</p>
           <button class="btn btn-ghost" data-action="reset-filters">Reset all filters</button></div>`;
    this.$('emptyState').classList.toggle('hidden', sorted.length > 0 || totalPublished === undefined);
    this.$('emptyStateText').textContent = totalPublished === 0
      ? 'No facility information has been published yet. Administrators publish records after verification.'
      : 'No published facility matches your search and filters. Try removing some filters.';
    this.renderActiveChips();
  },

  renderActiveChips() {
    const s = Filters.state, esc = this.esc, chips = [];
    const qs = Filters.serviceFromQuery(s.query);
    if (s.query) chips.push({ k: 'query', label: qs ? `Service: ${qs.name}` : `“${s.query}”` });
    s.services.forEach(code => chips.push({ k: 'service', v: code, label: Utils.serviceMeta(code).name }));
    if (s.barangay) { const b = Utils.meta.barangays.find(x => String(x.id) === s.barangay); chips.push({ k: 'barangay', label: b ? b.name : 'Barangay' }); }
    if (s.district) { const d = Utils.meta.districts.find(x => x.code === s.district); chips.push({ k: 'district', label: d ? d.name : 'District' }); }
    if (s.radius) chips.push({ k: 'radius', label: `Within ${Utils.formatKm(s.radius.km)} of ${s.radius.label}` });
    if (typeof App !== 'undefined' && App.extentOnly) chips.push({ k: 'extent', label: 'Visible map area' });
    if (s.openNow) chips.push({ k: 'openNow', label: 'Open now' });
    if (s.open24) chips.push({ k: 'open24', label: '24 hours' });
    if (s.weekends) chips.push({ k: 'weekends', label: 'Weekends' });
    this.$('activeChips').innerHTML = chips.map(c =>
      `<button class="chip removable" data-remove-filter="${esc(c.k)}" data-value="${esc(c.v || '')}" aria-label="Remove filter ${esc(c.label)}">${esc(c.label)} ${Icon('x', { size: 14 })}</button>`).join('');
  },

  /** Saved facilities come from the signed-in account (Site.favorites); guests are invited to sign in */
  renderSaved(all, userLatLng) {
    const signedIn = typeof Site !== 'undefined' && Site.user;
    const list = signedIn ? all.filter(f => Site.isSaved(f.code)) : [];
    this.$('savedBadge').textContent = list.length;
    this.$('savedHint').textContent = signedIn ? 'Facilities saved to your account.' : 'Saving facilities needs a free account.';
    const next = encodeURIComponent(location.pathname + location.search);
    this.$('savedList').innerHTML = !signedIn
      ? `<div class="empty-msg"><p>Sign in to save facilities and find them again on any device.</p>
           <a class="btn btn-primary" href="${CONFIG.publicUrl}/login.html?next=${next}">Sign in</a> <a class="btn btn-ghost" href="${CONFIG.publicUrl}/register.html">Create account</a></div>`
      : list.length ? list.map(f => this.cardHtml(f, userLatLng)).join('')
        : '<p class="empty-msg">Use <strong>Save</strong> on a facility to keep it here.</p>';
  },

  /* ---------- Map popup ---------- */
  popupHtml(f, userLatLng) {
    const esc = this.esc;
    const st = Utils.status(f);
    const dist = this.distanceText(f, userLatLng);
    return `
      <div class="popup">
        <p class="popup-cat" style="color:${esc(f.category.color)}">${Icon(f.category.icon, { size: 14 })} ${esc(f.category.name)}</p>
        <h3>${esc(f.name)}</h3>
        <p class="muted small">${esc(f.ownership ? f.ownership.name : 'Ownership not set')}${dist ? ` · ${esc(dist)}` : ''}</p>
        <p class="small">${esc(f.address.full)}</p>
        <span class="pill ${st.state}">${esc(st.label)}</span> ${this.locationBadge(f)}
        ${f.lastVerifiedAt ? `<p class="muted small">Information verified ${esc(Utils.formatDate(f.lastVerifiedAt))}</p>` : ''}
        ${f.accessRestrictions ? '<p class="small warn-text">' + Icon('triangle-alert', { size: 14 }) + ' Access restrictions apply</p>' : ''}
        <div class="popup-actions">
          <button class="btn btn-primary" data-action="details" data-id="${esc(f.code)}">View details</button>
          <button class="btn btn-ghost" data-action="route" data-id="${esc(f.code)}">${Icon('route', { size: 16 })} Directions</button>
        </div>
      </div>`;
  },

  /* ---------- Detail panel ---------- */
  detailLoading(f) {
    this.$('detailBody').innerHTML = `<div class="detail-head" style="--c:${this.esc(f.category.color)}"><span class="detail-icon">${Icon(f.category.icon, { size: 26 })}</span><div><h2>${this.esc(f.name)}</h2><p>Loading details…</p></div></div>`;
    this.$('detailPanel').classList.remove('hidden', 'collapsed');
  },

  openDetail(f, userLatLng, staleAfterDays) {
    const esc = this.esc;
    const c = f.category;
    const st = Utils.status(f);
    const today = Utils.nowInZone().day;
    const saved = typeof Site !== 'undefined' && Site.isSaved(f.code);
    const dist = this.distanceText(f, userLatLng);
    const age = Utils.daysSince(f.lastVerifiedAt);
    const website = Utils.safeUrl(f.website);
    const social = Utils.safeUrl(f.social);

    // hours table (Monday first)
    const order = [1, 2, 3, 4, 5, 6, 0];
    let hoursHtml;
    if (f.is24Hours) hoursHtml = '<tr><td colspan="2">Open 24 hours, every day</td></tr>';
    else if (!f.hours.length) hoursHtml = '<tr><td colspan="2" class="muted">Operating hours not yet published. Contact the facility.</td></tr>';
    else hoursHtml = order.map(day => {
      const rows = f.hours.filter(h => h.day === day && !h.closed);
      const txt = rows.length ? rows.map(h => `${Utils.fmtTime(h.opens)} – ${Utils.fmtTime(h.closes)}`).join(', ') : 'Closed';
      const notes = f.hours.filter(h => h.day === day && h.notes).map(h => h.notes).join('; ');
      return `<tr class="${day === today ? 'today' : ''}"><td>${Utils.DAY_LABELS[day]}</td><td>${esc(txt)}${notes ? `<br><span class="muted small">${esc(notes)}</span>` : ''}</td></tr>`;
    }).join('');

    // services grouped by service category
    const groups = {};
    f.services.forEach(s => { (groups[s.categoryName] = groups[s.categoryName] || []).push(s); });
    const servicesHtml = Object.keys(groups).length
      ? Object.entries(groups).map(([g, list]) => `
          <p class="svc-group-title">${esc(g)}</p>
          <ul class="svc-list">${list.map(s => `
            <li>
              <span>${Icon(s.icon || 'activity', { size: 16 })} ${esc(s.name)}</span>
              <span class="pill avail-${esc(s.status)}">${esc(Utils.availabilityLabel(s.status))}</span>
              ${s.schedule ? `<span class="muted small block">${Icon('calendar', { size: 14 })} ${esc(s.schedule)}</span>` : ''}
              ${s.notes ? `<span class="muted small block">${esc(s.notes)}</span>` : ''}
              ${s.lastVerifiedAt ? `<span class="muted small block">Verified ${Utils.formatDate(s.lastVerifiedAt)}</span>` : ''}
            </li>`).join('')}</ul>`).join('')
      : '<p class="muted">No verified service information yet. Contact the facility.</p>';

    const phones = f.contacts.filter(x => ['landline', 'mobile', 'hotline'].includes(x.type));
    const emails = f.contacts.filter(x => x.type === 'email');
    const image = f.images && f.images[0];

    this.$('detailBody').innerHTML = `
      <div class="detail-head" style="--c:${esc(c.color)}">
        <span class="detail-icon" aria-hidden="true">${Icon(c.icon, { size: 26 })}</span>
        <div>
          <h2>${esc(f.name)}</h2>
          <p>${esc(c.name)}${(f.additionalCategories || []).length ? ' + ' + f.additionalCategories.map(a => esc(a.name)).join(', ') : ''}${f.ownership ? ' · ' + esc(f.ownership.name) : ''}${dist ? ' · ' + esc(dist) : ''}</p>
        </div>
      </div>
      ${image ? `<figure class="detail-img"><img src="${esc(image.url)}" alt="${esc(image.caption || 'Photo of ' + f.name)}" loading="lazy" />${image.credit ? `<figcaption>${esc(image.credit)}</figcaption>` : ''}</figure>` : ''}

      <div class="detail-section status-row">
        <span class="pill big ${st.state}">${esc(st.label)}</span>
        ${f.operationalStatus === 'temporarily_closed' ? '<span class="pill big closed">Facility temporarily closed</span>' : ''}
      </div>
      ${f.accessRestrictions ? `<div class="alert warn" role="note"><strong>${Icon('triangle-alert', { size: 16 })} Access restrictions</strong><p>${esc(f.accessRestrictions)}</p></div>` : ''}

      <div class="actions">
        ${f.location ? `<button class="btn btn-primary" data-action="route" data-id="${esc(f.code)}">${Icon('route')} Get directions</button>` : ''}
        ${phones[0] ? `<a class="btn btn-ghost" href="${esc(Utils.telHref(phones[0].value))}">${Icon('phone')} Call</a>` : ''}
        ${emails[0] ? `<a class="btn btn-ghost" href="mailto:${esc(emails[0].value)}">${Icon('mail')} Email</a>` : ''}
        ${website ? `<a class="btn btn-ghost" href="${esc(website)}" target="_blank" rel="noopener noreferrer">${Icon('globe')} Website</a>` : ''}
        ${!website && social ? `<a class="btn btn-ghost" href="${esc(social)}" target="_blank" rel="noopener noreferrer">${Icon('facebook')} Facebook</a>` : ''}
        <button class="btn btn-ghost" data-action="save" data-id="${esc(f.code)}">${Utils.saveLabel(saved)}</button>
        <button class="btn btn-ghost" data-action="share" data-id="${esc(f.code)}">${Icon('link')} Copy link</button>
        ${f.code !== 'LHC-NEW' ? `<a class="btn btn-ghost" href="${CONFIG.publicUrl}/facility.html?code=${encodeURIComponent(f.code)}">${Icon('file-text')} Full details</a>` : ''}
      </div>

      ${f.description ? `<div class="detail-section"><p>${esc(f.description)}</p></div>` : ''}

      <div class="detail-section">
        <h4>Healthcare services</h4>
        <p class="notice small">Availability may change. Please contact the facility before visiting.</p>
        ${f.serviceAvailabilityNotes ? `<p class="small">${esc(f.serviceAvailabilityNotes)}</p>` : ''}
        ${servicesHtml}
      </div>

      <div class="detail-section"><h4>Operating hours</h4><table class="hours">${hoursHtml}</table>
        ${f.hoursNotes ? `<p class="muted small">${esc(f.hoursNotes)}</p>` : ''}
        ${(f.scheduleExceptions || []).length ? `<p class="svc-group-title">Holiday and schedule changes</p><ul class="svc-list">${f.scheduleExceptions.map(e =>
          `<li><span>${esc(e.description)}</span><span class="muted small">${Utils.formatDate(e.startDate)}${e.endDate !== e.startDate ? ' – ' + Utils.formatDate(e.endDate) : ''}: ${e.closed ? 'Closed' : `${Utils.fmtTime(e.opens)} – ${Utils.fmtTime(e.closes)}`}</span></li>`).join('')}</ul>` : ''}</div>

      <div class="detail-section">
        <h4>Contact & location</h4>
        <p>${Icon('map-pin', { size: 16 })} ${esc(f.address.full)}</p>
        ${f.address.district ? `<p>${Icon('map', { size: 16 })} ${esc(f.address.district.name)}</p>` : ''}
        ${phones.map(p => `<p>${Icon('phone', { size: 16 })} <a href="${esc(Utils.telHref(p.value))}">${esc(p.value)}</a>${p.label ? ` <span class="muted small">(${esc(p.label)})</span>` : ''}</p>`).join('')}
        ${emails.map(e => `<p>${Icon('mail', { size: 16 })} <a href="mailto:${esc(e.value)}">${esc(e.value)}</a></p>`).join('')}
        ${website ? `<p>${Icon('globe', { size: 16 })} <a href="${esc(website)}" target="_blank" rel="noopener noreferrer">${esc(website.replace(/^https?:\/\//, '').replace(/\/$/, ''))}</a></p>` : ''}
        ${social ? `<p>${Icon('message-circle', { size: 16 })} <a href="${esc(social)}" target="_blank" rel="noopener noreferrer">Social media page</a></p>` : ''}
        ${!phones.length && !emails.length && !website && !social ? '<p class="muted">No contact details published yet.</p>' : ''}
      </div>

      ${f.location ? `<div class="detail-section">
        <h4>Map location</h4>
        <p>${this.locationBadge(f)}</p>
        <dl class="kv-mini">
          <dt>Latitude, longitude</dt><dd><span class="mono">${f.location.lat.toFixed(6)}, ${f.location.lng.toFixed(6)}</span> <span class="muted small">(WGS 84, decimal degrees)</span></dd>
          ${f.coordinateSource ? `<dt>Coordinate source</dt><dd>${esc(this.coordinateSourceLabel(f.coordinateSource))}</dd>` : ''}
          ${f.locationVerifiedAt ? `<dt>Location verified</dt><dd>${esc(Utils.formatDate(String(f.locationVerifiedAt).slice(0, 10)))}</dd>` : ''}
          ${dist ? `<dt>Distance</dt><dd>${esc(dist)} from ${typeof Filters !== 'undefined' && Filters.state && Filters.state.radius && userLatLng === Filters.state.radius.center ? esc(Filters.state.radius.label) : 'your location'}. Road distance is shown with directions.</dd>` : ''}
        </dl>
      </div>` : ''}

      <div class="detail-section meta">
        <h4>Record information</h4>
        <dl>
          <dt>Facility ID</dt><dd>${esc(f.code)}</dd>
          ${f.managingInstitution ? `<dt>Managed by</dt><dd>${esc(f.managingInstitution)}</dd>` : ''}
          <dt>Information source</dt><dd>${f.source ? (Utils.safeUrl(f.source.url) ? `<a href="${esc(f.source.url)}" target="_blank" rel="noopener noreferrer">${esc(f.source.name)}</a>` : esc(f.source.name)) : '—'}</dd>
          <dt>Verification</dt><dd>${f.lastVerifiedAt ? 'Verified' : 'Pending verification'}</dd>
          <dt>Last verified</dt><dd>${Utils.formatDate(f.lastVerifiedAt)}</dd>
          <dt>Last updated</dt><dd>${Utils.formatDate(f.updatedAt)}${f.updatedByLabel ? ` · ${esc(f.updatedByLabel)}` : ''}</dd>
        </dl>
        ${age !== null && age > staleAfterDays ? `<p class="alert warn small">This information was last verified ${age} days ago and may be outdated.</p>` : ''}
      </div>`;
    this.$('detailPanel').classList.remove('hidden', 'collapsed');
    this.$('detailPanel').scrollTop = 0;
  },

  closeDetail() { this.$('detailPanel').classList.add('hidden'); },

  coordinateSourceLabel(code) {
    return ({ manual_entry: 'Manual entry', map_selection: 'Selected on the map', geocoding: 'Address search', gps_capture: 'Device GPS on site',
      pasted: 'Mapping platform', openstreetmap: 'OpenStreetMap', csv_import: 'CSV import', geojson_import: 'GeoJSON import',
      field_validation: 'Field validation', official_record: 'Official record' })[code] || code;
  },

  /* ---------- Route panel ---------- */
  openRoutePanel(f) {
    this.$('routeTo').innerHTML = `To <strong>${this.esc(f.name)}</strong>`;
    this.$('routeSummary').classList.add('hidden');
    this.$('routeSteps').innerHTML = '';
    this.$('routeStatus').textContent = '';
    this.$('routePanel').classList.remove('hidden');
  },
  closeRoutePanel() { this.$('routePanel').classList.add('hidden'); },
  routeStatus(msg) { this.$('routeStatus').textContent = msg || ''; },
  showRoute(info, mode) {
    this.$('routeSummary').innerHTML = `<strong>${Utils.formatKm(info.distanceKm)} by road</strong> · about <strong>${Utils.formatMinutes(info.durationSec)}</strong> ${mode === 'walking' ? 'walking' : 'by car'}
      <span class="muted small block">Road distance and time from the OSRM routing service (OpenStreetMap roads), without live traffic. Straight-line distances elsewhere on the map are shorter.</span>`;
    this.$('routeSummary').classList.remove('hidden');
    this.$('routeSteps').innerHTML = info.steps.map(s => `<li><span>${this.esc(this.stepText(s))}</span>${s.distance > 0 ? `<span class="muted small">${Utils.formatKm(s.distance / 1000)}</span>` : ''}</li>`).join('');
  },

  stepText(s) {
    const m = s.maneuver || {};
    const road = s.name ? ` onto ${s.name}` : '';
    const mod = m.modifier || '';
    const dirs = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
    switch (m.type) {
      case 'depart': return `Head ${dirs[Math.round(((m.bearing_after || 0) % 360) / 45) % 8]}${s.name ? ` on ${s.name}` : ''}`;
      case 'arrive': return 'Arrive at the facility' + (mod === 'left' || mod === 'right' ? ` (on your ${mod})` : '');
      case 'roundabout': case 'rotary': return `At the roundabout, take exit ${m.exit || ''}${road}`.replace('exit  ', 'exit ');
      case 'exit roundabout': case 'exit rotary': return `Exit the roundabout${road}`;
      case 'continue': case 'new name':
        if (mod === 'uturn') return `Make a U-turn${s.name ? ' on ' + s.name : ''}`;
        return `Continue ${mod && mod !== 'straight' ? 'slightly ' + mod.replace('slight ', '') + ' ' : ''}${s.name ? 'on ' + s.name : 'straight'}`.replace('slightly sharp', 'sharp');
      case 'merge': return `Merge${road}`;
      case 'on ramp': return `Take the ramp${road}`;
      case 'off ramp': return `Take the exit${road}`;
      case 'fork': return `Keep ${mod.replace('slight ', '')} at the fork${road}`;
      case 'end of road': return `At the end of the road, turn ${mod}${road}`;
      default:
        if (mod === 'uturn') return `Make a U-turn${road}`;
        if (mod === 'straight') return `Go straight${road}`;
        return `Turn ${mod || 'ahead'}${road}`;
    }
  },

  /* ---------- Legend ---------- */
  buildLegend() {
    const esc = this.esc;
    const cats = Utils.meta.categories.filter(c => c.count > 0);
    this.$('legendBody').innerHTML = `
      <p class="legend-title">Facility categories (symbol and colour)</p>` + (cats.length ? cats : Utils.meta.categories).map(c => `
      <div class="legend-row"><span class="dot" style="background:${esc(c.color)}">${Icon(c.icon, { size: 14 })}</span>${esc(c.name)}</div>`).join('') + `
      <p class="legend-title">Ownership (marker shape)</p>
      <div class="legend-row"><span class="legend-pin own-public" aria-hidden="true"></span>Public: round marker</div>
      <div class="legend-row"><span class="legend-pin own-private" aria-hidden="true"></span>Private: square marker</div>
      <p class="legend-title">Other symbols</p>
      <div class="legend-row"><span class="legend-pin selected-sample" aria-hidden="true"></span>Selected facility (enlarged, ringed)</div>
      <div class="legend-row"><span class="dot faded">${Icon('hospital', { size: 14 })}</span>Temporarily closed (grey)</div>
      <div class="legend-row"><span class="legend-cluster">5</span>Group of nearby facilities (click to zoom in)</div>
      <div class="legend-row"><span class="legend-user"></span>Your location</div>
      <div class="legend-row"><span class="legend-radius"></span>Search radius</div>
      <div class="legend-row"><span class="start-pin small">A</span>Route starting point</div>
      <div class="legend-row"><span class="legend-route"></span>Navigation route (road network)</div>
      <div class="legend-row"><span class="legend-line"></span>Lipa City boundary</div>
      <div class="legend-row"><span class="legend-brgy"></span>Barangay boundary</div>
      <p class="muted small">Coordinates: WGS 84 (EPSG:4326). Basemap projection: Web Mercator (EPSG:3857).</p>`;
  },

  /* ---------- Layer panel ---------- */
  buildLayerPanel() {
    const esc = this.esc;
    this.$('basemapOptions').innerHTML = Object.entries(CONFIG.tiles).map(([key, t]) => `
      <label class="check-row"><input type="radio" name="basemap" value="${esc(key)}" ${key === 'standard' ? 'checked' : ''} /><span class="check-label">${esc(t.name)}</span></label>`).join('');
    this.$('layerOwnership').innerHTML = Utils.meta.ownershipTypes.map(o => `
      <label class="check-row"><input type="checkbox" data-layer-ownership="${esc(o.code)}" checked />
        <span class="legend-pin own-${esc(o.code)}" aria-hidden="true"></span><span class="check-label">${esc(o.name)} facilities</span><span class="count">${o.count}</span></label>`).join('');
    this.$('layerCategories').innerHTML = Utils.meta.categories.filter(c => c.count > 0).map(c => `
      <label class="check-row"><input type="checkbox" data-layer-category="${esc(c.code)}" checked />
        <span class="dot" style="background:${esc(c.color)}">${Icon(c.icon, { size: 12 })}</span><span class="check-label">${esc(c.name)}</span><span class="count">${c.count}</span></label>`).join('')
      || '<p class="hint">Categories appear once facilities are published.</p>';
  },
  syncLayerPanel() {
    const s = Filters.state;
    document.querySelectorAll('[data-layer-category]').forEach(el => { el.checked = s.categories.has(el.dataset.layerCategory); });
    document.querySelectorAll('[data-layer-ownership]').forEach(el => { el.checked = s.ownership.has(el.dataset.layerOwnership); });
  },
  buildExternalLayers(layers) {
    const esc = this.esc;
    this.$('externalLayers').innerHTML = layers.length ? `<hr><h4>External map services</h4>${layers.map(l => `
      <label class="check-row"><input type="checkbox" data-external="${esc(l.code)}" ${l.default_visible ? 'checked' : ''} />
        <span class="check-label">${esc(l.title)} <small class="muted">(${esc(l.layer_type.toUpperCase())})</small></span></label>
      <p class="hint ext-note" data-ext-note="${esc(l.code)}">${esc(l.attribution)}${l.license ? ' · ' + esc(l.license) : ''}</p>`).join('')}` : '';
  },
  markExternalFailed(code) {
    const note = document.querySelector(`[data-ext-note="${CSS.escape(code)}"]`);
    if (note) note.innerHTML = `<span class="row-warn">${Icon('triangle-alert', { size: 14 })} This service is not responding, or this site is not configured to allow it (MAP_TILE_ORIGINS).</span>`;
  },

  /* ---------- Tabs ---------- */
  switchTab(name) {
    document.querySelectorAll('.tab').forEach(b => { const on = b.dataset.tab === name; b.classList.toggle('active', on); b.setAttribute('aria-selected', on); });
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === 'tab-' + name));
  },

  /* ---------- Search suggestions ---------- */
  suggestions(q, all) {
    const n = Utils.norm(q);
    if (n.length < 2) return [];
    const out = [];
    Utils.meta.services.filter(s => Utils.norm(s.name).includes(n) || (s.synonyms || []).some(x => Utils.norm(x).includes(n)))
      .sort((a, b) => b.count - a.count).slice(0, 4)
      .forEach(s => out.push({ type: 'service', value: s.code, icon: s.icon || 'stethoscope', label: s.name, hint: s.count === 1 ? '1 facility offers this' : `${s.count} facilities offer this` }));
    Utils.meta.categories.filter(c => c.count && Utils.norm(c.name).includes(n)).slice(0, 2)
      .forEach(c => out.push({ type: 'category', value: c.code, icon: c.icon, label: c.name, hint: 'Facility type' }));
    Utils.meta.barangays.filter(b => Utils.norm(b.name).includes(n)).slice(0, 3)
      .forEach(b => out.push({ type: 'barangay', value: String(b.id), icon: 'map-pin', label: b.name, hint: 'Barangay' }));
    all.filter(f => Utils.norm([f.name, ...(f.alternateNames || [])].join(' ')).includes(n)).slice(0, 6)
      .forEach(f => out.push({ type: 'facility', value: f.code, icon: f.category.icon, label: f.name, hint: f.category.name }));
    return out;
  },

  showSuggestions(items, onPick) {
    const box = this.$('searchSuggest');
    const wrap = box.parentElement;
    this._suggest = { items, onPick, active: -1 };
    if (!items.length) { box.classList.add('hidden'); wrap.setAttribute('aria-expanded', 'false'); return; }
    box.innerHTML = items.map((it, i) =>
      `<button role="option" id="sugg-${i}" data-i="${i}" type="button"><span class="sugg-icon">${Icon(it.icon, { size: 16 })}</span><span>${this.esc(it.label)}<small>${this.esc(it.hint)}</small></span></button>`).join('');
    box.classList.remove('hidden');
    wrap.setAttribute('aria-expanded', 'true');
    box.onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      this.hideSuggestions(); onPick(items[Number(b.dataset.i)]);
    };
  },
  moveSuggestion(delta) {
    const s = this._suggest; if (!s || !s.items.length) return false;
    s.active = (s.active + delta + s.items.length) % s.items.length;
    document.querySelectorAll('#searchSuggest button').forEach((b, i) => b.classList.toggle('active', i === s.active));
    this.$('searchInput').setAttribute('aria-activedescendant', `sugg-${s.active}`);
    return true;
  },
  pickActiveSuggestion() {
    const s = this._suggest;
    if (!s || s.active < 0 || this.$('searchSuggest').classList.contains('hidden')) return false;
    this.hideSuggestions(); s.onPick(s.items[s.active]); return true;
  },
  hideSuggestions() {
    this.$('searchSuggest').classList.add('hidden');
    this.$('searchSuggest').parentElement.setAttribute('aria-expanded', 'false');
  },

  /* ---------- Modals ---------- */
  buildEmergency() {
    const list = CONFIG.emergencyContacts;
    this.$('emergencyList').innerHTML = list.length
      ? list.map(c => `<li><span>${this.esc(c.name)}</span>
          <a class="btn btn-danger" href="tel:${this.esc(c.number)}">${Icon('phone')} ${this.esc(c.number)}</a></li>`).join('')
      : '<li class="muted">No emergency contacts added yet. Add them in <code>js/config.js</code>.</li>';
  },
  buildSources(sources) {
    this.$('sourcesList').innerHTML = sources.length
      ? sources.map(s => `<li>${Utils.safeUrl(s.url) ? `<a href="${this.esc(s.url)}" target="_blank" rel="noopener noreferrer">${this.esc(s.name)}</a>` : this.esc(s.name)}${s.license ? ` <span class="muted small">(${this.esc(s.license)})</span>` : ''}${s.attribution ? ` <span class="muted small">${this.esc(s.attribution)}</span>` : ''}</li>`).join('')
      : '<li class="muted">Sources are listed here once facility records are published.</li>';
  },
  openModal(id) {
    this._lastFocus = document.activeElement;
    this.$(id).classList.remove('hidden');
    const btn = this.$(id).querySelector('.close');
    if (btn) btn.focus();
  },
  closeModals() {
    document.querySelectorAll('.modal').forEach(m => m.classList.add('hidden'));
    if (this._lastFocus) { this._lastFocus.focus(); this._lastFocus = null; }
  },

  /* ---------- Loading / error ---------- */
  setLoading(on, error) {
    const el = this.$('loadingState');
    el.classList.toggle('hidden', !on && !error);
    el.classList.toggle('error', !!error);
    if (error) el.innerHTML = `${Icon('triangle-alert', { size: 16 })} ${this.esc(error)} <button class="btn btn-ghost" data-action="retry">Retry</button>`;
  },

  /* ---------- Toast ---------- */
  toast(msg) {
    const t = this.$('toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(this._tt);
    this._tt = setTimeout(() => t.classList.add('hidden'), 3500);
  }
};
