/* directory.js — searchable, paginated facility directory (server-side filtering) */
(async () => {
  await Site.initPage({ active: '/directory.html' });
  const $ = Site.$, esc = Site.esc;
  const form = $('filters');
  const PAGE_SIZE = 12;
  let page = Number(Site.param('page')) || 1;
  let userLatLng = null;
  let meta;

  try { meta = await Site.api('GET', '/api/public/meta'); }
  catch (e) { $('list').innerHTML = `<p class="form-status error">${esc(e.message)}</p>`; return; }
  Utils.setMeta(meta);

  const opt = (v, l) => `<option value="${esc(v)}">${esc(l)}</option>`;
  $('category').insertAdjacentHTML('beforeend', meta.categories.map(c => opt(c.code, `${c.name} (${c.count})`)).join(''));
  $('service').insertAdjacentHTML('beforeend', meta.serviceCategories.map(sc =>
    `<optgroup label="${esc(sc.name)}">${sc.services.map(s => opt(s.code, `${s.name} (${s.count})`)).join('')}</optgroup>`).join(''));
  $('ownership').insertAdjacentHTML('beforeend', meta.ownershipTypes.map(o => opt(o.code, o.name)).join(''));
  $('barangay').insertAdjacentHTML('beforeend', meta.barangays.map(b => opt(b.id, b.name)).join(''));
  $('district').insertAdjacentHTML('beforeend', meta.districts.map(d => opt(d.code, d.name)).join(''));

  // filters from the URL (shareable links)
  const params = new URLSearchParams(location.search);
  for (const el of form.elements) if (el.name && params.get(el.name)) el.value = params.get(el.name);

  const card = (f, distance) => {
    const st = f.hours ? Utils.status(f) : null;
    const svc = (f.services || []).slice(0, 5);
    return `<article class="result-card">
      <span class="card-icon" style="background:${esc(f.category.color)}" aria-hidden="true">${Icon(f.category.icon, { size: 20 })}</span>
      <div>
        <h3><a href="/facility.html?code=${encodeURIComponent(f.code)}">${esc(f.name)}</a></h3>
        <p class="muted">${esc(f.category.name)}${f.ownership ? ' · ' + esc(typeof f.ownership === 'string' ? f.ownership : f.ownership.name) : ''}${distance != null ? ` · <strong>${Utils.formatKm(distance / 1000)}</strong>` : ''}</p>
        <p class="small">${esc(f.address ? f.address.full : (f.barangay ? `${f.barangay}, Lipa City` : 'Lipa City'))}</p>
        ${st ? `<span class="pill ${st.state}">${esc(st.label)}</span>` : ''}
        ${f.operationalStatus === 'temporarily_closed' ? '<span class="pill closed">Temporarily closed</span>' : ''}
        ${svc.length ? `<p class="small" style="margin-top:6px">${svc.map(s => `<span class="chip">${esc(s.name)}</span>`).join(' ')}${f.services.length > 5 ? ` <span class="muted">+${f.services.length - 5} more</span>` : ''}</p>` : ''}
      </div>
      <div class="result-actions">
        <a class="btn btn-ghost" href="/facility.html?code=${encodeURIComponent(f.code)}">Details</a>
        <a class="btn btn-ghost" href="/map.html#facility=${encodeURIComponent(f.code)}">Map</a>
        <button class="btn btn-ghost" data-save="${esc(f.code)}">${Utils.saveLabel(Site.isSaved(f.code))}</button>
      </div>
    </article>`;
  };

  async function load() {
    const v = Site.formValues(form);
    const q = new URLSearchParams();
    for (const k of ['q', 'category', 'service', 'ownership', 'barangay', 'district', 'operational']) if (v[k]) q.set(k, v[k]);
    const share = new URLSearchParams(q);
    if (v.sort && v.sort !== 'name') share.set('sort', v.sort);
    if (page > 1) share.set('page', page);
    history.replaceState(null, '', `${location.pathname}${share.toString() ? '?' + share : ''}`);
    $('mapLink').href = `/map.html${v.service ? `?service=${encodeURIComponent(v.service)}` : v.q ? `?q=${encodeURIComponent(v.q)}` : ''}`;
    $('list').innerHTML = '<p class="muted"><span class="spinner" style="display:inline-block;vertical-align:middle"></span> Loading…</p>';
    try {
      if (v.sort === 'near') {
        if (!userLatLng) userLatLng = await locate();
        const nq = new URLSearchParams({ lat: userLatLng[0], lng: userLatLng[1], radius_km: 25, limit: 100 });
        if (v.category) nq.set('category', v.category);
        if (v.service) nq.set('service', v.service);
        const r = await Site.api('GET', `/api/public/gis/nearby?${nq}`);
        let items = r.facilities;
        if (v.ownership) items = items.filter(f => (f.ownership || '').toLowerCase() === v.ownership);
        const text = (v.q || '').toLowerCase();
        if (text) items = items.filter(f => [f.name, f.category.name, f.barangay].join(' ').toLowerCase().includes(text));
        $('summary').textContent = `${items.length} facilities within 25 km, nearest first.`;
        $('list').innerHTML = items.length ? items.map(f => card(f, f.distanceMeters)).join('') : emptyHtml();
        $('pager').innerHTML = '';
        return;
      }
      q.set('page', page); q.set('pageSize', PAGE_SIZE);
      if (v.sort) q.set('sort', v.sort);
      const r = await Site.api('GET', `/api/public/facilities?${q}`);
      if (page > r.pages) { page = r.pages; return load(); }
      $('summary').textContent = r.total === 0 ? '' : `${r.count} of ${r.total} published facilities match. Page ${r.page} of ${r.pages}.`;
      $('list').innerHTML = r.facilities.length ? r.facilities.map(f => card(f)).join('') : emptyHtml(r.total === 0);
      renderPager(r.page, r.pages);
    } catch (err) {
      $('list').innerHTML = `<p class="form-status error">${esc(err.message)}</p>`;
      $('pager').innerHTML = '';
    }
  }

  const emptyHtml = none => `<div class="box"><p><strong>${none ? 'No facilities have been published yet.' : 'No facilities match these filters.'}</strong></p>
    <p class="muted">${none ? 'Records are published after the information is verified with the Lipa City Health Office and the facilities.' : 'Try another service or barangay, or reset the filters.'}</p></div>`;

  function renderPager(cur, pages) {
    if (pages <= 1) { $('pager').innerHTML = ''; return; }
    const btn = (p, label = p) => `<button class="btn btn-ghost" data-page="${p}" ${p === cur ? 'aria-current="page"' : ''}>${label}</button>`;
    const parts = [];
    if (cur > 1) parts.push(btn(cur - 1, `${Icon('chevron-left', { size: 16 })} Previous`));
    for (let p = Math.max(1, cur - 2); p <= Math.min(pages, cur + 2); p++) parts.push(btn(p));
    if (cur < pages) parts.push(btn(cur + 1, `Next ${Icon('chevron-right', { size: 16 })}`));
    $('pager').innerHTML = parts.join('');
  }

  function locate() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) return reject(new Error('Location is not available in this browser.'));
      navigator.geolocation.getCurrentPosition(p => resolve([p.coords.latitude, p.coords.longitude]),
        () => reject(new Error('Location permission was denied, so the list cannot be sorted by distance.')), { timeout: 12000, maximumAge: 60000 });
    });
  }

  form.addEventListener('change', e => { if (e.target.id === 'sort' && e.target.value !== 'near') userLatLng = null; page = 1; load(); });
  form.addEventListener('submit', e => { e.preventDefault(); page = 1; load(); });
  $('q').addEventListener('input', Utils.debounce(() => { page = 1; load(); }, 350));
  $('resetBtn').onclick = () => { form.reset(); page = 1; load(); };
  $('pager').addEventListener('click', e => { const b = e.target.closest('[data-page]'); if (b) { page = Number(b.dataset.page); load(); $('results').focus(); window.scrollTo({ top: 0 }); } });
  $('list').addEventListener('click', async e => {
    const b = e.target.closest('[data-save]');
    if (!b) return;
    try { const now = await Site.toggleSaved(b.dataset.save); if (now !== null) b.innerHTML = Utils.saveLabel(now); } catch (err) { Site.toast(err.message); }
  });
  load();
})();
