/* facility.js — full facility profile page (facility.html?code=LHC-00001) */
(async () => {
  await Site.initPage({ active: '/directory.html' });
  const esc = Site.esc;
  const main = document.querySelector('main');
  const code = Site.param('code');
  const NA = '<span class="na">Not available</span>';

  if (!code || !/^LHC-\d+$/.test(code)) {
    main.innerHTML = '<div class="container auth-wrap"><div class="form-card"><h1>Facility not found</h1><p>The link is incomplete.</p><a class="btn btn-primary" href="/directory.html">Browse facilities</a></div></div>';
    return;
  }
  let f, meta;
  try { [f, meta] = await Promise.all([Site.api('GET', `/api/public/facilities/${encodeURIComponent(code)}`), Site.api('GET', '/api/public/meta')]); }
  catch (err) {
    main.innerHTML = `<div class="container auth-wrap"><div class="form-card"><h1>Facility not available</h1><p>${esc(err.message)}</p><p class="muted small">It may not be published yet, or it was removed.</p><a class="btn btn-primary" href="/directory.html">Browse facilities</a></div></div>`;
    return;
  }
  document.title = `${f.name} · Lipeño HealthConnect`;
  const st = Utils.status(f);
  const phones = f.contacts.filter(c => ['landline', 'mobile', 'hotline'].includes(c.type));
  const landlines = phones.filter(c => c.type !== 'mobile'), mobiles = phones.filter(c => c.type === 'mobile');
  const emails = f.contacts.filter(c => c.type === 'email');
  const website = Utils.safeUrl(f.website), social = Utils.safeUrl(f.social);
  const today = Utils.nowInZone().day;
  const age = Utils.daysSince(f.lastVerifiedAt);
  const contactLine = c => `<a href="${esc(Utils.telHref(c.value))}">${esc(c.value)}</a>${c.label ? ` <span class="muted small">(${esc(c.label)})</span>` : ''}`;

  const hoursRows = f.is24Hours ? '<tr><td colspan="2">Open 24 hours, every day</td></tr>'
    : !f.hours.length ? `<tr><td colspan="2">${NA}. Contact the facility.</td></tr>`
      : [1, 2, 3, 4, 5, 6, 0].map(d => {
        const rows = f.hours.filter(h => h.day === d && !h.closed);
        return `<tr class="${d === today ? 'today' : ''}"><td>${Utils.DAY_LABELS[d]}</td><td>${rows.length ? rows.map(h => `${Utils.fmtTime(h.opens)} – ${Utils.fmtTime(h.closes)}`).join(', ') : 'Closed'}</td></tr>`;
      }).join('');

  const groups = {};
  f.services.forEach(s => (groups[s.categoryName] = groups[s.categoryName] || []).push(s));
  const servicesHtml = Object.keys(groups).length ? Object.entries(groups).map(([g, list]) => `
    <p class="svc-group-title">${esc(g)}</p>
    <ul class="svc-list">${list.map(s => `<li><span>${Icon(s.icon || 'activity', { size: 16 })} ${esc(s.name)}</span>
      <span class="pill avail-${esc(s.status)}">${esc(Utils.availabilityLabel(s.status))}</span>
      ${s.schedule ? `<span class="muted small block">${Icon('calendar', { size: 14 })} ${esc(s.schedule)}</span>` : ''}
      ${s.notes ? `<span class="muted small block">${esc(s.notes)}</span>` : ''}
      ${s.lastVerifiedAt ? `<span class="muted small block">Verified ${Utils.formatDate(s.lastVerifiedAt)}</span>` : ''}</li>`).join('')}</ul>`).join('')
    : '<p class="na">No verified service information yet. Contact the facility.</p>';

  const exceptions = f.scheduleExceptions || [];
  const excHtml = exceptions.length ? `<ul class="svc-list">${exceptions.map(e => `<li><span>${esc(e.description)}</span>
      <span class="muted small">${Utils.formatDate(e.startDate)}${e.endDate !== e.startDate ? ' – ' + Utils.formatDate(e.endDate) : ''}: ${e.closed ? 'Closed' : `${Utils.fmtTime(e.opens)} – ${Utils.fmtTime(e.closes)}`}</span></li>`).join('')}</ul>`
    : '<p class="muted small">No announced schedule changes.</p>';

  main.innerHTML = `
    <section class="facility-hero" style="--c:${esc(f.category.color)}">
      <div class="container">
        <span class="detail-icon" aria-hidden="true">${Icon(f.category.icon, { size: 28 })}</span>
        <div><h1>${esc(f.name)}</h1>
          <p>${esc(f.category.name)}${f.ownership ? ' · ' + esc(f.ownership.name) : ''} · ${esc(f.address.city)}</p></div>
      </div>
    </section>
    <div class="container facility-layout">
      <div>
        <div class="facility-actions">
          ${f.location ? `<a class="btn btn-primary" href="/map.html?facility=${encodeURIComponent(f.code)}&route=1">${Icon('route')} Get directions</a>
            <a class="btn btn-ghost" target="_blank" rel="noopener" href="${esc(Utils.googleMapsUrl(f))}">Google Maps ${Icon('external-link', { size: 14 })}</a>` : ''}
          ${phones[0] ? `<a class="btn btn-ghost" href="${esc(Utils.telHref(phones[0].value))}">${Icon('phone')} Call</a>` : ''}
          ${emails[0] ? `<a class="btn btn-ghost" href="mailto:${esc(emails[0].value)}">${Icon('mail')} Email</a>` : ''}
          ${website ? `<a class="btn btn-ghost" target="_blank" rel="noopener noreferrer" href="${esc(website)}">${Icon('globe')} Website</a>` : ''}
          <button class="btn btn-ghost" id="saveBtn">${Utils.saveLabel(Site.isSaved(f.code))}</button>
          <button class="btn btn-ghost" id="shareBtn">${Icon('link')} Copy link</button>
        </div>
        <div class="box"><span class="pill big ${st.state}">${esc(st.label)}</span>
          ${f.operationalStatus === 'temporarily_closed' ? ' <span class="pill big closed">Facility temporarily closed</span>' : ''}
          <p class="notice small" style="margin-top:12px">Availability may change. Please contact the facility before visiting.</p></div>
        ${f.accessRestrictions ? `<div class="alert warn" style="margin:0 0 16px"><strong>${Icon('triangle-alert', { size: 16 })} Public access restrictions</strong><p>${esc(f.accessRestrictions)}</p></div>` : ''}

        <section class="box"><h2>Healthcare services</h2>${f.serviceAvailabilityNotes ? `<p class="small">${esc(f.serviceAvailabilityNotes)}</p>` : ''}${servicesHtml}</section>

        <section class="box"><h2>Operating hours</h2><table class="hours">${hoursRows}</table>
          ${f.hoursNotes ? `<p class="muted small">${esc(f.hoursNotes)}</p>` : ''}
          <h2 style="margin-top:16px">Holiday and schedule changes</h2>${excHtml}</section>

        <section class="box"><h2>About this facility</h2>
          ${f.description ? `<p>${esc(f.description)}</p>` : '<p class="na">No description available.</p>'}
          <dl class="kv-list">
            <dt>Facility ID</dt><dd>${esc(f.code)}</dd>
            <dt>Official name</dt><dd>${esc(f.name)}${f.alternateNames.length ? `<br><span class="muted small">Also known as: ${esc(f.alternateNames.join('; '))}</span>` : ''}</dd>
            <dt>Primary category</dt><dd>${esc(f.category.name)}</dd>
            <dt>Additional categories</dt><dd>${f.additionalCategories.length ? f.additionalCategories.map(c => esc(c.name)).join(', ') : NA}</dd>
            <dt>Ownership</dt><dd>${f.ownership ? esc(f.ownership.name) : NA}</dd>
            <dt>Managing institution</dt><dd>${f.managingInstitution ? esc(f.managingInstitution) : NA}</dd>
            <dt>Operational status</dt><dd>${esc({ operational: 'Operational', temporarily_closed: 'Temporarily closed' }[f.operationalStatus] || 'Pending verification')}</dd>
            <dt>Additional information</dt><dd>${f.additionalInfo ? esc(f.additionalInfo) : NA}</dd>
          </dl></section>
      </div>

      <aside>
        <section class="box"><h2>Location</h2>
          ${f.location ? '<div id="miniMap" class="mini-map" role="region" aria-label="Facility location map"></div>' : ''}
          <dl class="kv-list">
            <dt>Address</dt><dd>${f.address.line ? esc(f.address.line) : NA}</dd>
            <dt>Barangay</dt><dd>${f.address.barangay ? esc(f.address.barangay.name) : NA}</dd>
            <dt>Health district</dt><dd>${f.address.district ? esc(f.address.district.name) : NA}</dd>
            <dt>City</dt><dd>${esc(f.address.city)}</dd>
            <dt>Province</dt><dd>${esc(f.address.province)}</dd>
            <dt>Latitude</dt><dd>${f.location ? f.location.lat.toFixed(6) : NA}</dd>
            <dt>Longitude</dt><dd>${f.location ? f.location.lng.toFixed(6) : NA}</dd>
          </dl></section>

        <section class="box"><h2>Contact information</h2>
          <dl class="kv-list">
            <dt>Telephone</dt><dd>${landlines.length ? landlines.map(contactLine).join('<br>') : NA}</dd>
            <dt>Mobile</dt><dd>${mobiles.length ? mobiles.map(contactLine).join('<br>') : NA}</dd>
            <dt>Email</dt><dd>${emails.length ? emails.map(e => `<a href="mailto:${esc(e.value)}">${esc(e.value)}</a>`).join('<br>') : NA}</dd>
            <dt>Website</dt><dd>${website ? `<a target="_blank" rel="noopener noreferrer" href="${esc(website)}">${esc(website.replace(/^https?:\/\//, '').replace(/\/$/, ''))}</a>` : NA}</dd>
            <dt>Social media</dt><dd>${social ? `<a target="_blank" rel="noopener noreferrer" href="${esc(social)}">Official page</a>` : NA}</dd>
          </dl></section>

        <section class="box"><h2>Verification</h2>
          <dl class="kv-list">
            <dt>Status</dt><dd><span class="pill open">Verified</span></dd>
            <dt>Information source</dt><dd>${f.source ? (Utils.safeUrl(f.source.url) ? `<a target="_blank" rel="noopener noreferrer" href="${esc(f.source.url)}">${esc(f.source.name)}</a>` : esc(f.source.name)) : NA}</dd>
            <dt>Last verified</dt><dd>${Utils.formatDate(f.lastVerifiedAt)}</dd>
            <dt>Last updated</dt><dd>${Utils.formatDate(f.updatedAt)}</dd>
            <dt>Updated by</dt><dd>${esc(f.updatedByLabel || 'Authorized administrator')}</dd>
          </dl>
          ${age !== null && age > meta.staleAfterDays ? `<p class="alert warn small" style="margin:10px 0 0">Last verified ${age} days ago; some details may be outdated.</p>` : ''}
          <p class="muted small" style="margin-top:10px">See something wrong? Tell the facility or the Lipa City Health Office.</p></section>
      </aside>
    </div>`;

  if (f.location && window.L) {
    const map = L.map('miniMap', { scrollWheelZoom: false }).setView([f.location.lat, f.location.lng], 17);
    const dark = document.documentElement.dataset.theme === 'dark';
    L.tileLayer(CONFIG.tiles.standard.url, { attribution: CONFIG.tiles.standard.attr, maxZoom: 19, className: dark ? 'dark-tiles' : '' }).addTo(map);
    L.marker([f.location.lat, f.location.lng], {
      title: f.name, alt: f.name,
      icon: L.divIcon({ className: 'hc-marker-wrap', html: `<div class="hc-marker" style="--c:${esc(f.category.color)}"><span>${Icon(f.category.icon, { size: 18 })}</span></div>`, iconSize: [38, 46], iconAnchor: [19, 44] })
    }).addTo(map);
  }
  document.getElementById('saveBtn').onclick = async e => {
    try { const now = await Site.toggleSaved(f.code); if (now !== null) e.currentTarget.innerHTML = Utils.saveLabel(now); } catch (err) { Site.toast(err.message); }
  };
  document.getElementById('shareBtn').onclick = () => {
    (navigator.clipboard ? navigator.clipboard.writeText(location.href) : Promise.reject()).then(() => Site.toast('Link copied'), () => Site.toast(location.href));
  };
})();
