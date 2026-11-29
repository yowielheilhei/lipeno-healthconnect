/* ============================================================
   views.js — dashboard, facility list, verification queue,
   catalog (services, categories, barangays…), activity log,
   import/export, my account
   ============================================================ */
const Views = {
  /* =========================================================
     DASHBOARD
     ========================================================= */
  async dashboard() {
    const A = Admin, esc = A.esc;
    const d = await A.get('/dashboard');
    const t = d.totals;
    const statusRows = ['draft', 'pending_verification', 'verified', 'published', 'unpublished', 'requires_update', 'archived']
      .map(k => ({ label: A.STATUS_LABELS[k], count: d.byStatus[k] || 0 }));
    const locRows = [['missing', 'No coordinates'], ['pending_verification', 'Pending verification'], ['verified', 'Verified'], ['requires_correction', 'Requires correction']]
      .map(([k, l]) => ({ label: l, count: d.locationStatus[k] || 0 }));
    const classified = t.public + t.private;
    const pubPct = classified ? Math.round((t.public / classified) * 100) : 0;
    const stat = (icon, tone, label, value, sub, href) => `<a class="stat-card tone-${tone}" href="${href}">
        <span class="stat-icon">${Icon(icon, { size: 20 })}</span>
        <span class="stat-label">${esc(label)}</span>
        <span class="stat-value">${value}</span>
        <span class="stat-sub">${sub}</span></a>`;
    const facilityTable = (rows, dateKey, byKey, empty) => (rows.length ? `<table class="data compact"><thead><tr><th>Facility</th><th>Status</th><th>${dateKey === 'created_at' ? 'Added' : 'Updated'}</th></tr></thead>
        <tbody>${rows.map(f => `<tr><td class="name-cell"><a href="#/facilities/${f.id}">${esc(f.name)}</a><small>${esc(f.facility_code)}${f[byKey] ? ' · ' + esc(f[byKey]) : ''}</small></td>
          <td>${A.status(f.publication_status)}</td><td class="nowrap muted small">${A.datetime(f[dateKey])}</td></tr>`).join('')}</tbody></table>` : A.empty('hospital', empty));
    const quick = [
      ['#/facilities/new', 'plus', 'Add facility'], ['#/coordinates', 'map', 'Map management'],
      ['#/verification', 'badge-check', `Verification queue${t.pending ? ` (${t.pending})` : ''}`], ['#/archived', 'archive', 'Archived facilities'],
      ['#/catalog/services', 'stethoscope', 'Manage services'], [Admin.publicHref('/map.html'), 'external-link', 'Open public map']
    ];
    const people = A.user.isSuper
      ? `<section class="panel people-strip"><h2>People</h2><div class="people-figures">
          <a href="#/users"><strong>${t.registered_users}</strong> registered users</a>
          <a href="#/administrators"><strong>${t.admin_accounts}</strong> administrator accounts</a>
          <a href="#/access-requests"><strong>${t.pending_access_requests}</strong> pending access requests</a></div></section>`
      : `<section class="panel"><h2>My assigned facilities</h2>${d.myFacilities.length ? `<ul class="list-plain">${d.myFacilities.map(f => `<li><a href="#/facilities/${f.id}">${esc(f.name)}</a>${A.status(f.publication_status)}</li>`).join('')}</ul>` : A.empty('building-2', 'No facilities are assigned to you yet.', 'Ask a Super Administrator, or add a new facility.')}</section>`;

    A.$('view').innerHTML = `
      <div class="page-head"><h1>Dashboard</h1></div>
      <section class="stat-row" aria-label="Key figures">
        ${stat('hospital', 'primary', 'Healthcare facilities', t.total, `${t.published} published · ${t.drafts} drafts`, '#/facilities')}
        ${stat('building-2', 'blue', 'Public vs private', `${t.public}<small> / ${t.private}</small>`,
          `<span class="split" role="img" aria-label="${t.public} public, ${t.private} private"><i style="width:${pubPct}%"></i></span>${t.ownership_unknown ? `${t.ownership_unknown} not yet classified` : 'public / private'}`, '#/facilities')}
        ${stat('folder-tree', 'amber', 'Service categories', t.service_categories, `${t.services} active services`, '#/catalog/service-categories')}
        ${stat('activity', 'green', 'Active / archived', `${t.active}<small> / ${t.archived}</small>`, `${t.inactive} closed · ${t.operational_unknown} not confirmed`, '#/archived')}
      </section>

      <div class="dash-grid">
        <section class="panel"><div class="panel-head"><h2>Recently added facilities</h2><a class="small" href="#/facilities?sort=created">View all</a></div>
          ${facilityTable(d.recentlyAdded, 'created_at', 'created_by', 'No facilities yet.')}</section>
        <section class="panel quick-panel"><h2>Quick actions</h2>
          <div class="quick-grid">${quick.map(([href, icon, label]) => `<a class="quick-action" href="${esc(href)}" ${href.startsWith('#') ? '' : 'target="_blank" rel="noopener"'}>${Icon(icon, { size: 18 })}<span>${esc(label)}</span></a>`).join('')}</div>
          <p class="muted small">Only <strong>published</strong> facilities appear on the public map. Archiving or deleting a facility removes its marker immediately.</p></section>
        <section class="panel"><div class="panel-head"><h2>Recently updated facilities</h2><a class="small" href="#/facilities?sort=updated">View all</a></div>
          ${facilityTable(d.recent.slice(0, 6), 'updated_at', 'updated_by', 'Nothing updated yet.')}</section>
        <section class="panel"><div class="panel-head"><h2>Recent activity</h2><a class="small" href="#/logs">Activity logs</a></div>
          ${d.recentActivity.length ? `<ul class="list-plain activity-list">${d.recentActivity.slice(0, 7).map(a => `<li><span>${esc(a.summary || a.action)}<br><small class="muted">${esc(a.actor)}</small></span><span class="muted small nowrap">${A.datetime(a.created_at)}</span></li>`).join('')}</ul>` : A.empty('history', 'No activity recorded yet.')}</section>
      </div>

      <div class="grid-3">
        <section class="panel"><h2>Facilities by category</h2>
          ${A.bars(d.byCategory, { label: r => r.label, value: r => r.total, part: r => r.published, totalLabel: 'Registered', partLabel: 'Published' })}</section>
        <section class="panel"><h2>Publication status</h2>${A.bars(statusRows)}</section>
        <section class="panel"><h2>Coordinates</h2>${A.bars(locRows)}
          <h3>Needs information update</h3>
          ${d.needsUpdate.length ? `<ul class="list-plain">${d.needsUpdate.slice(0, 5).map(f => `<li><a href="#/facilities/${f.id}">${esc(f.name)}</a><span class="muted small">${esc(f.reason)}</span></li>`).join('')}</ul>` : '<p class="muted small">Nothing is overdue for review.</p>'}</section>
      </div>
      ${people}`;
  },

  /* =========================================================
     FACILITY LIST (also used by the verification queue)
     ========================================================= */
  async facilities(query = '', opts = {}) {
    const A = Admin, esc = A.esc, L = A.lookups;
    const params = new URLSearchParams(query.replace(/^\?/, ''));
    if (!params.get('pageSize')) params.set('pageSize', '50');
    if (opts.fixedStatus) params.set('status', opts.fixedStatus);   // e.g. the Archived facilities page
    const own = params.get('ownership');
    if (own && own !== 'none' && !/^\d+$/.test(own)) {
      const o = L['ownership-types'].find(x => x.code === own);
      o ? params.set('ownership', o.id) : params.delete('ownership');
    }
    const data = await A.get(`/facilities?${params.toString()}`);
    const sel = new Set();
    const p = k => params.get(k) || '';
    const isSuper = A.user.isSuper;
    const routeBase = opts.routeBase || '#/facilities';

    A.$('view').innerHTML = `
      <div class="page-head"><h1>${esc(opts.title || 'Healthcare facilities')}</h1>
        <div class="actions"><a class="btn btn-primary" href="#/facilities/new">${Icon('plus')} Add facility</a></div></div>
      ${opts.tabs || ''}
      <form id="facFilters" class="toolbar" role="search">
        <input type="search" name="q" class="field" placeholder="Search name, ID, other names…" value="${esc(p('q'))}" aria-label="Search facilities" />
        ${opts.fixedStatus ? `<input type="hidden" name="status" value="${esc(opts.fixedStatus)}" />` : `<select name="status" class="field" aria-label="Publication status">
          <option value="active">All active</option>
          ${Object.entries(A.STATUS_LABELS).map(([k, l]) => `<option value="${k}" ${p('status') === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}
          <option value="all" ${p('status') === 'all' ? 'selected' : ''}>Everything (incl. archived)</option></select>`}
        <select name="category" class="field" aria-label="Category">${A.options(L['facility-categories'], p('category'), { empty: 'All categories' })}</select>
        <select name="ownership" class="field" aria-label="Ownership"><option value="">Any ownership</option>${L['ownership-types'].map(o => `<option value="${o.id}" ${p('ownership') === String(o.id) || own === o.code ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}<option value="none" ${p('ownership') === 'none' ? 'selected' : ''}>Not yet classified</option></select>
        <select name="barangay" class="field" aria-label="Barangay">${A.options(L.barangays, p('barangay'), { empty: 'All barangays' })}<option value="none" ${p('barangay') === 'none' ? 'selected' : ''}>Barangay not set</option></select>
        <select name="location" class="field" aria-label="Location status"><option value="">Any location status</option>${A.pairOptions(Object.entries(A.LOCATION_LABELS), p('location'))}</select>
        <select name="sort" class="field" aria-label="Sort"><option value="name">Sort: name</option><option value="updated" ${p('sort') === 'updated' ? 'selected' : ''}>Recently updated</option><option value="created" ${p('sort') === 'created' ? 'selected' : ''}>Recently added</option><option value="verified" ${p('sort') === 'verified' ? 'selected' : ''}>Oldest verification</option><option value="code" ${p('sort') === 'code' ? 'selected' : ''}>Facility ID</option></select>
        ${opts.fixedFlag ? `<input type="hidden" name="${opts.fixedFlag}" value="1" />` : `<label class="inline"><input type="checkbox" name="stale" value="1" ${p('stale') === '1' ? 'checked' : ''} /> Needs update</label>
        <label class="inline"><input type="checkbox" name="services_pending" value="1" ${p('services_pending') === '1' ? 'checked' : ''} /> Services to verify</label>`}
        ${isSuper ? `<label class="inline"><input type="checkbox" name="mine" value="1" ${p('mine') === '1' ? 'checked' : ''} /> Mine only</label>` : `<label class="inline"><input type="checkbox" name="mine" value="0" ${p('mine') === '0' ? 'checked' : ''} /> Show all (read-only)</label>`}
        ${p('operational') ? `<input type="hidden" name="operational" value="${esc(p('operational'))}" />` : ''}
        <button class="btn btn-ghost" type="submit">Apply</button>
      </form>
      ${isSuper ? `<div id="bulkbar" class="bulkbar hidden"><strong><span id="selCount">0</span> selected</strong>
        <button class="btn btn-primary" data-bulk="verify_publish">${Icon('badge-check')} Verify &amp; publish</button>
        <button class="btn btn-ghost" data-bulk="verify">Verify</button>
        <button class="btn btn-ghost" data-bulk="verify_location">Verify locations</button>
        <button class="btn btn-ghost" data-bulk="publish">Publish</button>
        <button class="btn btn-ghost" data-bulk="submit">Submit for verification</button>
        <button class="btn btn-ghost" data-bulk="request_update">Request update</button>
        <button class="btn btn-ghost" data-bulk="unpublish">Unpublish</button>
        <button class="btn btn-ghost" data-bulk="archive">Archive</button></div>` : ''}
      <p class="muted small">${data.total} record(s). Only <strong>Published</strong> records appear on the public map.</p>
      <div class="table-wrap"><table class="data">
        <thead><tr>${isSuper ? '<th><input type="checkbox" id="selAll" aria-label="Select all on this page" /></th>' : ''}<th>Facility</th><th>Category</th><th>Barangay</th><th>Status</th><th>Location</th><th class="num">Services</th><th>Last verified</th><th>Updated</th><th class="actions-col">Actions</th></tr></thead>
        <tbody>${data.items.map(f => `
          <tr>
            ${isSuper ? `<td><input type="checkbox" data-sel="${f.id}" aria-label="Select ${esc(f.name)}" /></td>` : ''}
            <td class="name-cell"><a href="#/facilities/${f.id}">${esc(f.name)}</a><small>${esc(f.facility_code)}${f.ownership_name ? ' · ' + esc(f.ownership_name) : ' · ownership not set'}${f.can_edit ? '' : ' · read-only'}</small></td>
            <td>${Icon(f.category_icon, { size: 16 })} ${esc(f.category_name)}</td>
            <td>${esc(f.barangay_name || '—')}</td>
            <td>${A.status(f.publication_status)}${f.operational_status === 'temporarily_closed' ? '<br><span class="status requires_update">Temp. closed</span>' : ''}</td>
            <td>${A.locStatus(f.location_status)}${Number(f.boundary_distance_meters) > 0 ? '<br><small class="row-warn">outside boundary</small>' : ''}</td>
            <td class="num">${f.services_count}${f.services_pending ? `<br><small class="muted">${f.services_pending} unverified</small>` : ''}</td>
            <td>${A.date(f.last_verified_at)}</td>
            <td>${A.date(f.updated_at)}</td>
            <td class="row-actions icon-actions">${Views.rowActions(f)}</td>
          </tr>`).join('') || `<tr><td colspan="${isSuper ? 10 : 9}">${A.empty(opts.fixedStatus === 'archived' ? 'archive' : 'search-x', opts.fixedStatus === 'archived' ? 'No archived facilities.' : 'No facilities match these filters.', opts.fixedStatus === 'archived' ? 'Archived records appear here and can be restored.' : 'Clear a filter or search for another name.')}</td></tr>`}
        </tbody></table></div>
      <div class="pager">${data.page > 1 ? '<button class="btn btn-ghost" data-page="-1">' + Icon('chevron-left', { size: 16 }) + ' Previous</button>' : ''}
        <span>Page ${data.page} of ${Math.max(1, Math.ceil(data.total / data.pageSize))}</span>
        ${data.page * data.pageSize < data.total ? '<button class="btn btn-ghost" data-page="1">Next ' + Icon('chevron-right', { size: 16 }) + '</button>' : ''}</div>`;

    const go = extra => {
      const f = A.$('facFilters');
      const np = new URLSearchParams(opts.keepParams || '');
      for (const el of f.elements) {
        if (!el.name) continue;
        if (el.type === 'checkbox') { if (el.checked) np.set(el.name, el.value); continue; }
        if (el.value && el.value !== 'active') np.set(el.name, el.value);
      }
      Object.entries(extra || {}).forEach(([k, v]) => np.set(k, v));
      location.hash = `${routeBase}?${np.toString()}`;
    };
    A.$('facFilters').onsubmit = e => { e.preventDefault(); go(); };
    A.$('facFilters').querySelectorAll('select, input[type=checkbox]').forEach(el => el.onchange = () => go());
    A.$('view').querySelectorAll('[data-page]').forEach(b => b.onclick = () => go({ page: data.page + Number(b.dataset.page) }));
    Views.bindRowActions(A.$('view'), data.items, () => A.route());

    if (!isSuper) return;
    const update = () => { A.$('selCount').textContent = sel.size; A.$('bulkbar').classList.toggle('hidden', !sel.size); };
    A.$('view').querySelectorAll('[data-sel]').forEach(cb => cb.onchange = () => { cb.checked ? sel.add(Number(cb.dataset.sel)) : sel.delete(Number(cb.dataset.sel)); update(); });
    A.$('selAll').onchange = e => { A.$('view').querySelectorAll('[data-sel]').forEach(cb => { cb.checked = e.target.checked; cb.onchange(); }); };
    A.$('view').querySelectorAll('[data-bulk]').forEach(b => b.onclick = () => Views.bulkDialog(b.dataset.bulk, [...sel], () => A.route()));
  },

  /* ---------- per-record actions: view, edit, archive, restore, delete ---------- */
  rowActions(f) {
    const A = Admin, archived = f.publication_status === 'archived';
    const b = (act, icon, label, cls = '') => `<button type="button" class="icon-btn sm ${cls}" data-fact="${act}" data-id="${f.id}" title="${label}" aria-label="${label}: ${A.esc(f.name)}">${Icon(icon, { size: 16 })}</button>`;
    return [
      b('view', 'eye', 'View'),
      f.can_edit || A.user.isSuper ? `<a class="icon-btn sm" href="#/facilities/${f.id}" title="Edit" aria-label="Edit: ${A.esc(f.name)}">${Icon('pencil', { size: 16 })}</a>` : '',
      !archived && (f.can_edit || A.user.isSuper) ? b('archive', 'archive', 'Archive') : '',
      archived && (f.can_edit || A.user.isSuper) ? b('restore', 'archive-restore', 'Restore') : '',
      A.user.isSuper ? b('delete', 'trash-2', 'Delete permanently', 'danger') : ''
    ].join('');
  },

  bindRowActions(root, items, done) {
    root.querySelectorAll('[data-fact]').forEach(btn => btn.onclick = () => {
      const f = items.find(x => x.id === Number(btn.dataset.id));
      Views.facilityAction(btn.dataset.fact, { id: f.id, name: f.name, code: f.facility_code, status: f.publication_status }, done);
    });
  },

  /** Confirmation dialogs (with the facility name) for archive / restore / delete, and a quick view */
  async facilityAction(action, f, done) {
    const A = Admin, esc = A.esc;
    if (action === 'view') return Views.quickView(f.id);
    if (action === 'archive') {
      const m = A.modal(`<h2>Archive “${esc(f.name)}”?</h2>
        <p>The facility is removed from the public map, its marker disappears, and it no longer appears in search or filter results. Its services, hours, contacts, and history are kept, and you can restore it at any time.</p>
        <label class="field-label" for="arcWhy">Reason (optional)</label><textarea id="arcWhy" class="field" maxlength="2000"></textarea>
        <div class="modal-actions"><button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-danger" id="arcGo">${Icon('archive')} Archive facility</button></div>`);
      m.el.querySelector('#arcGo').onclick = async e => {
        e.target.disabled = true;
        try { await A.post(`/facilities/${f.id}/workflow`, { action: 'archive', remarks: m.el.querySelector('#arcWhy').value }); m.close(); A.toast(`${f.name} was archived and removed from the public map.`); A.refreshBadges(); done(); }
        catch (ex) { A.toast(ex.message); e.target.disabled = false; }
      };
    }
    if (action === 'restore') {
      if (!(await A.confirm(`Restore “${f.name}”? It returns to the status it had before it was archived. A published facility reappears on the public map, in search, and in the facility list.`, { ok: 'Restore facility' }))) return;
      try {
        const r = await A.post(`/facilities/${f.id}/workflow`, { action: 'restore' });
        A.toast(`${f.name} was restored as ${A.STATUS_LABELS[r.publicationStatus] || r.publicationStatus}${r.publicationStatus === 'published' ? ' and is back on the public map' : ''}.`);
        A.refreshBadges(); done();
      } catch (ex) { A.toast(ex.message); }
    }
    if (action === 'delete') {
      const m = A.modal(`<h2>Delete “${esc(f.name)}” permanently?</h2>
        <p>This removes the facility, its marker, location, contacts, hours, services, images, and verification history. It <strong>cannot be undone</strong>. Archive it instead if it may return.</p>
        <label class="field-label" for="delCode2">Type the facility ID <strong>${esc(f.code)}</strong> to confirm</label>
        <input id="delCode2" class="field" autocomplete="off" />
        <p id="delErr2" class="form-error"></p>
        <div class="modal-actions"><button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-danger" id="delGo2">${Icon('trash-2')} Delete permanently</button></div>`);
      m.el.querySelector('#delGo2').onclick = async () => {
        try { const r = await A.del(`/facilities/${f.id}`, { confirm_code: m.el.querySelector('#delCode2').value.trim() }); m.close(); A.toast(r.message); A.refreshBadges(); done(); }
        catch (ex) { m.el.querySelector('#delErr2').textContent = ex.message; }
      };
    }
  },

  async quickView(id) {
    const A = Admin, esc = A.esc;
    const f = await A.get(`/facilities/${id}`);
    const svc = f.services.filter(s => s.verificationStatus === 'verified');
    A.modal(`<h2>${esc(f.name)}</h2>
      <p class="muted small">${esc(f.code)} · ${A.status(f.publicationStatus)} ${A.locStatus(f.location ? f.locationMeta.status : 'missing')}</p>
      <dl class="kv">
        <dt>Category</dt><dd>${Icon(f.category.icon, { size: 16 })} ${esc(f.category.name)}</dd>
        <dt>Ownership</dt><dd>${esc(f.ownership ? f.ownership.name : 'Not yet verified')}</dd>
        <dt>Address</dt><dd>${esc(f.address.full || '—')}</dd>
        <dt>Coordinates</dt><dd>${f.location ? `${f.location.lat.toFixed(6)}, ${f.location.lng.toFixed(6)}` : 'Not set'}</dd>
        <dt>Operational</dt><dd>${esc(A.OPERATIONAL_LABELS[f.operationalStatus] || f.operationalStatus)}</dd>
        <dt>Verified services</dt><dd>${svc.length ? svc.map(s => esc(s.name)).join(', ') : 'None yet'}</dd>
        <dt>Last updated</dt><dd>${A.datetime(f.updatedAt)}${f.updatedBy ? ' · ' + esc(f.updatedBy) : ''}</dd>
      </dl>
      <div class="modal-actions">
        ${f.publicationStatus === 'published' ? `<a class="btn btn-ghost" href="${Admin.esc(Admin.publicHref(`/map.html?facility=${encodeURIComponent(f.code)}`))}" target="_blank" rel="noopener">${Icon('map')} Show on public map</a>` : ''}
        <a class="btn btn-primary" href="#/facilities/${f.id}" data-close>${Icon('pencil')} Edit</a></div>`, { size: 'lg' });
  },

  /* ---------- archived facilities ---------- */
  async archived(query = '') {
    await Views.facilities(query, { title: 'Archived facilities', fixedStatus: 'archived', routeBase: '#/archived' });
    const head = Admin.$('view').querySelector('.page-head');
    if (head) head.insertAdjacentHTML('afterend', '<p class="help">Archived facilities are hidden from the public map, search, and filters, but keep all their data. Restore a facility to bring it back, or delete it permanently (Super Administrators only).</p>');
  },

  /* ---------- verification & publication queue ---------- */
  async verification(query = '') {
    const params = new URLSearchParams(query.replace(/^\?/, ''));
    const tab = params.get('tab') || 'pending';
    params.delete('tab');
    const tabs = [
      ['pending', 'Pending verification', { status: 'pending_verification' }],
      ['verified', 'Verified, not published', { status: 'verified' }],
      ['unpublished', 'Unpublished', { status: 'unpublished' }],
      ['requires_update', 'Requires update', { status: 'requires_update' }],
      ['services', 'Services to verify', { flag: 'services_pending' }],
      ['location', 'Locations needing correction', { location: 'requires_correction' }],
      ['drafts', 'Drafts', { status: 'draft' }]
    ];
    const cur = tabs.find(t => t[0] === tab) || tabs[0];
    const html = `<nav class="tabs-inline">${tabs.map(([k, l]) => `<a href="#/verification?tab=${k}" class="${k === cur[0] ? 'active' : ''}">${Admin.esc(l)}</a>`).join('')}</nav>
      <p class="help">Verify each record against a reliable source (City Health Office, DOH NHFR, PhilHealth, official facility page, direct coordination, or field validation). Only verified records with a verified location can be published.</p>`;
    const q = new URLSearchParams(params);
    if (cur[2].status) q.set('status', cur[2].status);
    if (cur[2].location) q.set('location', cur[2].location);
    if (cur[2].flag) q.set(cur[2].flag, '1');
    await Views.facilities(q.toString(), {
      title: 'Verification & publication', tabs: html, routeBase: '#/verification', keepParams: `tab=${cur[0]}`,
      fixedStatus: cur[2].status || null, fixedFlag: cur[2].flag || null
    });
  },

  /** Dialog for verify / publish / request update etc. — used by the list (bulk) and the editor (single) */
  workflowDialog(action, count, onSubmit) {
    const A = Admin, esc = A.esc;
    const titles = {
      verify: 'Verify information', verify_publish: 'Verify & publish', publish: 'Publish to the public map', request_update: 'Request an update',
      unpublish: 'Remove from the public map', archive: 'Archive', submit: 'Submit for verification', return_to_draft: 'Return to draft',
      restore: 'Restore record', verify_location: 'Verify map location', request_correction: 'Request location correction'
    };
    const verifying = ['verify', 'verify_publish', 'verify_location'].includes(action);
    const m = A.modal(`
      <h2>${esc(titles[action] || action)}${count > 1 ? ` — ${count} records` : ''}</h2>
      <form id="wfForm">
        ${['verify', 'verify_publish'].includes(action) ? `
          <p class="muted small">Confirm that the name, categories, ownership, address, contacts, hours, and services were checked against a reliable source.</p>
          <label class="field-label" for="wfDate">Verification date</label>
          <input id="wfDate" type="date" name="verified_on" class="field" value="${A.todayIso()}" max="${A.todayIso()}" />` : ''}
        ${verifying ? `
          <label class="field-label" for="wfSource">Verified against</label>
          <select id="wfSource" name="source_id" class="field">${A.options(A.lookups.sources, null, { empty: '— choose a source —' })}</select>` : ''}
        ${['verify', 'verify_publish'].includes(action) ? `<label class="inline"><input type="checkbox" name="confirm_location" /> I confirmed the map location${count > 1 ? 's' : ''} (required to publish)</label>` : ''}
        ${action === 'verify_location' ? `<p class="muted small">Confirm the coordinates against a field visit, a GPS reading at the facility, or confirmation from the facility. Six decimal places do not by themselves make a location accurate.</p>
          <label class="inline"><input type="checkbox" name="shared_location_confirmed" /> Several facilities legitimately share this building</label>` : ''}
        ${['publish', 'verify_publish'].includes(action) ? '<p class="hint">Publishing requires: verified location, ownership set, a verification date, and a confirmed operational status.</p>' : ''}
        <label class="field-label ${['request_update', 'request_correction'].includes(action) ? 'req' : ''}" for="wfRemarks">${action === 'request_correction' ? 'What is wrong with the location?' : 'Remarks'}</label>
        <textarea id="wfRemarks" name="remarks" class="field" maxlength="2000" ${['request_update', 'request_correction'].includes(action) ? 'required' : ''}></textarea>
        <div class="modal-actions"><button type="button" class="btn btn-ghost" data-close>Cancel</button>
          <button class="btn ${['archive', 'request_correction'].includes(action) ? 'btn-danger' : 'btn-primary'}" type="submit">${esc(titles[action] || 'Apply')}</button></div>
      </form>`);
    m.el.querySelector('#wfForm').onsubmit = async e => {
      e.preventDefault();
      const v = A.formValues(e.target);
      if (['request_update', 'request_correction'].includes(action) && !v.remarks.trim()) return A.toast('Please describe what needs to change.');
      if (verifying && !v.source_id && !(await A.confirm('No verification source selected. Continue anyway?'))) return;
      try { await onSubmit({ ...v, notes: v.remarks }); m.close(); } catch (ex) { A.toast(ex.message); }
    };
  },

  bulkDialog(action, ids, done) {
    const A = Admin;
    Views.workflowDialog(action, ids.length, async v => {
      const res = await A.post('/facilities/bulk-workflow', { ...v, ids, action });
      const failures = res.results.filter(r => !r.ok);
      A.toast(`${res.ok} updated${res.failed ? `, ${res.failed} not changed` : ''}.`);
      if (failures.length) {
        A.modal(`<h2>Some records were not changed</h2><ul class="list-plain">${failures.map(f => `<li><a href="#/facilities/${f.id}">Record #${f.id}</a><span class="row-error">${A.esc(f.error)}</span></li>`).join('')}</ul>`);
      }
      done();
    });
  },

  /* =========================================================
     CATALOG
     ========================================================= */
  CATALOGS: {
    services: { title: 'Healthcare services', fields: [
      ['name', 'Name', 'text', { req: true }], ['code', 'Code', 'code', { req: true }],
      ['service_category_id', 'Service category', 'lookup:service-categories', { req: true }],
      ['description', 'Description', 'textarea'], ['synonyms', 'Search keywords (comma-separated)', 'list', { help: 'Other words people may search for, e.g. "CT, CAT scan" or Filipino terms such as "bakuna".' }],
      ['icon', 'Icon (Lucide name, e.g. stethoscope)', 'icon'], ['sort_order', 'Sort order', 'number'], ['service_status', 'Status', 'select:active=Active (shown publicly),inactive=Inactive']],
      cols: r => [r.name, Admin.lookups['service-categories'].find(c => c.id === r.service_category_id)?.name || '', (r.synonyms || []).join(', '), r.service_status === 'active' ? 'Active' : 'Inactive', String(r.verified_count ?? 0)],
      heads: ['Service', 'Category', 'Keywords', 'Status', 'Verified providers'], extraActions: r => `<button class="btn btn-ghost" data-svc-facilities="${r.id}">Facilities…</button>` },
    'service-categories': { title: 'Service categories', fields: [
      ['name', 'Name', 'text', { req: true }], ['code', 'Code', 'code', { req: true }], ['description', 'Description', 'textarea'],
      ['icon', 'Icon (Lucide name, e.g. stethoscope)', 'icon'], ['sort_order', 'Sort order', 'number']], cols: r => [`${Icon(r.icon, { size: 16 })} ${Admin.esc(r.name)}`, Admin.esc(r.description || '')], heads: ['Category', 'Description'], htmlCols: [0, 1] },
    'facility-categories': { title: 'Facility categories', fields: [
      ['name', 'Name', 'text', { req: true }], ['code', 'Code', 'code', { req: true }], ['description', 'Description', 'textarea'],
      ['icon', 'Map marker icon (Lucide name, e.g. hospital)', 'icon', { req: true }], ['color', 'Map marker color', 'color'], ['sort_order', 'Sort order', 'number'],
      ['is_active', 'Active (shown in public filters)', 'bool']],
      cols: r => [`${Icon(r.icon, { size: 16 })} ${Admin.esc(r.name)}`, `<span class="color-swatch" style="background:${Admin.esc(r.color)}"></span> ${Admin.esc(r.color)}`, r.is_active ? 'Yes' : 'No'], heads: ['Category', 'Marker color', 'Active'], htmlCols: [0, 1] },
    'ownership-types': { title: 'Ownership classifications', fields: [
      ['name', 'Name', 'text', { req: true }], ['code', 'Code', 'code', { req: true }], ['description', 'Description', 'textarea'],
      ['color', 'Color', 'color'], ['sort_order', 'Sort order', 'number']], cols: r => [r.name, r.description || ''], heads: ['Ownership', 'Description'] },
    barangays: { title: 'Barangays', fields: [
      ['name', 'Name', 'text', { req: true }], ['psgc_code', 'PSGC code', 'text'], ['district_id', 'Health district', 'lookup:districts'],
      ['classification', 'Classification', 'select:urban=Urban,rural=Rural'], ['centroid_lat', 'Center latitude', 'number'], ['centroid_lng', 'Center longitude', 'number']],
      cols: r => [r.name, r.psgc_code || '', Admin.lookups.districts.find(d => d.id === r.district_id)?.name || '—', r.has_boundary ? 'Yes' : 'No'],
      heads: ['Barangay', 'PSGC', 'Health district', 'Boundary'], extraActions: r => `<button class="btn btn-ghost" data-boundary="${r.id}">Boundary…</button>` },
    districts: { title: 'Health districts', fields: [
      ['name', 'Name', 'text', { req: true }], ['code', 'Code', 'code', { req: true }], ['description', 'Description', 'textarea']],
      cols: r => [r.name, String(r.barangay_count ?? 0), r.description || ''], heads: ['District', 'Barangays', 'Description'] },
    sources: { title: 'Information sources', healthcareMayCreate: true, fields: [
      ['name', 'Name', 'text', { req: true }], ['source_type', 'Source type', 'select:' + 'government,health_office,doh,nhfr,philhealth,official_website,official_social_media,openstreetmap,mapping_platform,direct_coordination,field_validation,project_beneficiary,other'.split(',').map(s => `${s}=${s.replace(/_/g, ' ')}`).join(','), { req: true }],
      ['url', 'Link', 'text'], ['license', 'License', 'text'], ['attribution', 'Attribution text', 'text'], ['notes', 'Notes', 'textarea']],
      cols: r => [r.name, r.source_type.replace(/_/g, ' '), r.license || ''], heads: ['Source', 'Type', 'License'] }
  },

  async catalog(entity = 'services') {
    const A = Admin, esc = A.esc;
    const cfg = Views.CATALOGS[entity];
    if (!cfg) { location.hash = '#/catalog/services'; return; }
    let showArchived = false;
    try { showArchived = sessionStorage.getItem('cat_archived') === '1'; } catch {}
    const { items } = await A.get(`/catalog/${entity}${showArchived ? '?archived=1' : ''}`);
    const canCreate = A.user.isSuper || cfg.healthcareMayCreate;
    A.$('view').innerHTML = `
      <div class="page-head"><h1>${esc(cfg.title)}</h1>
        <div class="actions">${canCreate ? '<button class="btn btn-primary" id="catNew">' + Icon('plus') + ' Add</button>' : ''}</div></div>
      <nav class="tabs-inline">${Object.entries(Views.CATALOGS).map(([k, c]) => `<a href="#/catalog/${k}" class="${k === entity ? 'active' : ''}">${esc(c.title)}</a>`).join('')}</nav>
      ${A.user.isSuper ? '' : '<p class="notice">Only a Super Administrator can change these lists. You may add information sources and assign services to your facilities.</p>'}
      ${entity === 'barangays' ? '<p class="help">Barangay boundaries enable automatic barangay detection and the boundary layer on the public map. Upload official boundaries (GeoJSON, WGS 84) where OpenStreetMap has none. Assign each barangay to its health district.</p>' : ''}
      <label class="inline"><input type="checkbox" id="catArchived" ${showArchived ? 'checked' : ''} /> Show archived</label>
      <div class="table-wrap"><table class="data"><thead><tr>${cfg.heads.map(h => `<th>${esc(h)}</th>`).join('')}<th class="num">Used by</th><th></th></tr></thead>
      <tbody>${items.map(r => `<tr class="${r.archived_at ? 'dim' : ''}">${cfg.cols(r).map((c, i) => `<td>${(cfg.htmlCols || []).includes(i) ? c : esc(c)}</td>`).join('')}
        <td class="num">${r.usage_count}</td>
        <td class="row-actions">${cfg.extraActions && !r.archived_at ? cfg.extraActions(r) : ''}
          ${A.user.isSuper ? (r.archived_at ? `<button class="btn btn-ghost" data-restore="${r.id}">Restore</button>` : `<button class="btn btn-ghost" data-edit="${r.id}">Edit</button> <button class="btn btn-ghost" data-archive="${r.id}" ${r.usage_count ? 'disabled title="In use"' : ''}>Archive</button>`) : ''}</td></tr>`).join('')}</tbody></table></div>`;

    A.$('catArchived').onchange = e => { try { sessionStorage.setItem('cat_archived', e.target.checked ? '1' : '0'); } catch {} Views.catalog(entity); };
    const reload = async () => { await A.loadLookups(); Views.catalog(entity); };
    if (canCreate) A.$('catNew').onclick = () => Views.catalogForm(entity, null, reload);
    const view = A.$('view');
    view.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => Views.catalogForm(entity, items.find(i => i.id === Number(b.dataset.edit)), reload));
    view.querySelectorAll('[data-archive]').forEach(b => b.onclick = async () => {
      if (!(await A.confirm('Archive this entry? It will be hidden from forms and public filters.'))) return;
      try { await A.del(`/catalog/${entity}/${b.dataset.archive}`); A.toast('Archived.'); reload(); } catch (e) { A.toast(e.message); }
    });
    view.querySelectorAll('[data-restore]').forEach(b => b.onclick = async () => {
      try { await A.post(`/catalog/${entity}/${b.dataset.restore}/restore`, {}); A.toast('Restored.'); reload(); } catch (e) { A.toast(e.message); }
    });
    view.querySelectorAll('[data-svc-facilities]').forEach(b => b.onclick = () => Views.serviceFacilities(items.find(i => i.id === Number(b.dataset.svcFacilities))));
    view.querySelectorAll('[data-boundary]').forEach(b => b.onclick = () => Views.barangayBoundary(items.find(i => i.id === Number(b.dataset.boundary)), reload));
  },

  catalogForm(entity, rec, done) {
    const A = Admin, esc = A.esc, cfg = Views.CATALOGS[entity];
    const field = ([name, label, type, opt = {}]) => {
      const val = rec ? rec[name] : (type === 'bool' ? true : type === 'color' ? '#0f8a7e' : name === 'service_status' ? 'active' : '');
      const id = `cf_${name}`;
      const lab = `<label class="field-label ${opt.req ? 'req' : ''}" for="${id}">${esc(label)}</label>`;
      const help = opt.help ? `<p class="help">${esc(opt.help)}</p>` : '';
      if (type === 'textarea') return `<div class="span-2">${lab}<textarea id="${id}" name="${name}" class="field">${esc(val || '')}</textarea>${help}</div>`;
      if (type === 'bool') return `<div class="span-2"><label class="inline"><input type="checkbox" name="${name}" ${val ? 'checked' : ''} /> ${esc(label)}</label></div>`;
      if (type === 'icon') return `<div>${lab}<div class="icon-field"><span class="icon-preview" aria-hidden="true">${Icon(val || 'circle', { size: 20 })}</span>
        <input id="${id}" name="${name}" class="field" value="${esc(val || '')}" pattern="[a-z0-9]+(-[a-z0-9]+)*" title="Lucide icon name, e.g. hospital" ${opt.req ? 'required' : ''} list="iconSuggestions" /></div>
        <p class="help">Any name from <a href="https://lucide.dev/icons" target="_blank" rel="noopener">lucide.dev/icons</a>. The preview shows a circle for unknown names.</p>
        <datalist id="iconSuggestions">${['hospital', 'building-2', 'house-plus', 'stethoscope', 'flask-conical', 'microscope', 'test-tube', 'pill', 'syringe', 'heart-pulse', 'heart', 'baby', 'eye', 'ear', 'smile', 'brain', 'bone', 'droplet', 'droplets', 'accessibility', 'ambulance', 'bed', 'scan', 'shield-plus', 'shield-check', 'ribbon', 'hand-heart', 'dog', 'wind', 'hard-hat', 'activity', 'users', 'book-open', 'map-pin'].map(n => `<option value="${n}"></option>`).join('')}</datalist></div>`;
      if (type === 'list') return `<div class="span-2">${lab}<input id="${id}" name="${name}" class="field" value="${esc((val || []).join(', '))}" />${help}</div>`;
      if (type.startsWith('lookup:')) return `<div>${lab}<select id="${id}" name="${name}" class="field">${A.options(A.lookups[type.slice(7)], val, { empty: '—' })}</select></div>`;
      if (type.startsWith('select:')) return `<div>${lab}<select id="${id}" name="${name}" class="field">${name === 'service_status' ? '' : '<option value="">—</option>'}${type.slice(7).split(',').map(p => p.split('=')).map(([v, l]) => `<option value="${esc(v)}" ${v === val ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>`;
      const inputType = type === 'number' ? 'number" step="any' : type === 'color' ? 'color' : 'text';
      const pattern = type === 'code' ? ' pattern="[a-z0-9_]+" title="lowercase letters, digits, underscores"' : '';
      return `<div>${lab}<input id="${id}" name="${name}" type="${inputType}" class="field" value="${esc(val ?? '')}"${pattern} ${opt.req ? 'required' : ''} />${help}</div>`;
    };
    const m = A.modal(`<h2>${rec ? 'Edit' : 'Add'} — ${esc(cfg.title)}</h2>
      <form id="catForm" class="form-grid">${cfg.fields.map(field).join('')}
        <p id="catErr" class="form-error span-2"></p>
        <div class="modal-actions span-2"><button type="button" class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" type="submit">Save</button></div></form>`, { size: 'lg' });
    const form = m.el.querySelector('#catForm');
    if (form.elements.icon) {
      const prev = m.el.querySelector('.icon-preview');
      form.elements.icon.addEventListener('input', () => { prev.innerHTML = Icon(form.elements.icon.value.trim() || 'circle', { size: 20 }); });
    }
    if (!rec && form.elements.name && form.elements.code) {
      form.elements.name.addEventListener('input', () => { if (!form.elements.code.dataset.touched) form.elements.code.value = Utils.norm(form.elements.name.value).replace(/ /g, '_').slice(0, 40); });
      form.elements.code.addEventListener('input', () => { form.elements.code.dataset.touched = '1'; });
    }
    form.onsubmit = async e => {
      e.preventDefault();
      const v = A.formValues(form);
      try {
        if (rec) await A.put(`/catalog/${entity}/${rec.id}`, v); else await A.post(`/catalog/${entity}`, v);
        m.close(); A.toast('Saved. Public filters update immediately.'); done();
      } catch (ex) { m.el.querySelector('#catErr').textContent = ex.message; }
    };
  },

  /** Which facilities offer a service + assign it to many facilities at once */
  async serviceFacilities(svc) {
    const A = Admin, esc = A.esc;
    const [list, facs] = await Promise.all([A.get(`/services/${svc.id}/facilities`), A.get('/facilities?status=active&pageSize=500')]);
    const offered = new Set(list.items.map(i => i.id));
    const m = A.modal(`<h2>${esc(svc.name)}</h2>
      <h3>Facilities with this service (${list.items.length})</h3>
      ${list.items.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>Facility</th><th>Availability</th><th>Verification</th><th>Schedule</th><th></th></tr></thead><tbody>
        ${list.items.map(i => `<tr><td><a href="#/facilities/${i.id}" data-close>${esc(i.name)}</a><br><small class="muted">${esc(i.facility_code)} · ${esc(A.STATUS_LABELS[i.publication_status])}</small></td>
          <td>${esc((A.AVAILABILITY.find(a => a[0] === i.availability_status) || [])[1] || i.availability_status)}</td><td>${A.verifStatus(i.verification_status)}</td>
          <td class="small">${esc(i.service_schedule || '')}</td><td><button class="btn btn-ghost" data-unassign="${i.id}">Remove</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">No facility has this service yet.</p>'}
      <h3>Assign to more facilities</h3>
      <form id="assignForm">
        ${A.facilityChecklist(facs.items.filter(f => f.can_edit && !offered.has(f.id)), [], 'assignList')}
        <div class="form-grid" style="margin-top:8px">
          <div><label class="field-label" for="as_av">Availability</label><select id="as_av" name="availability_status" class="field">${A.pairOptions(A.AVAILABILITY, 'offered')}</select></div>
          <div><label class="field-label" for="as_ver">Verification</label><select id="as_ver" name="verification_status" class="field">${A.pairOptions(A.VERIFICATION.filter(x => A.user.isSuper || x[0] !== 'requires_correction'), 'pending_verification')}</select></div>
          <div class="span-2"><label class="field-label" for="as_sch">Schedule (optional)</label><input id="as_sch" name="service_schedule" class="field" maxlength="300" placeholder="e.g. Mon–Fri 8 AM–12 NN" /></div>
          <div><label class="field-label" for="as_src">Source</label><select id="as_src" name="source_id" class="field">${A.options(A.lookups.sources, null, { empty: '—' })}</select></div>
        </div>
        <div class="modal-actions"><button type="button" class="btn btn-ghost" data-close>Close</button><button class="btn btn-primary" type="submit">Assign to selected</button></div>
      </form>`, { size: 'lg' });
    A.bindChecklistFilter(m.el);
    m.el.querySelectorAll('[data-unassign]').forEach(b => b.onclick = async () => {
      if (!(await A.confirm('Remove this service from the facility?', { danger: true, ok: 'Remove' }))) return;
      try { await A.del(`/services/${svc.id}/facilities/${b.dataset.unassign}`); m.close(); Views.serviceFacilities(svc); } catch (e) { A.toast(e.message); }
    });
    m.el.querySelector('#assignForm').onsubmit = async e => {
      e.preventDefault();
      const ids = A.checkedIds(m.el, 'assignList');
      if (!ids.length) return A.toast('Select at least one facility.');
      try {
        const r = await A.post(`/services/${svc.id}/assign`, { ...A.formValues(e.target), facility_ids: ids });
        A.toast(`Assigned to ${r.ok} facility(ies).`);
        m.close(); Views.serviceFacilities(svc);
      } catch (ex) { A.toast(ex.message); }
    };
  },

  barangayBoundary(b, done) {
    const A = Admin, esc = A.esc;
    const m = A.modal(`<h2>Boundary — ${esc(b.name)}</h2>
      <p class="muted small">${b.has_boundary ? `A boundary is stored (source: ${esc(b.boundary_source || 'unknown')}). Upload a new file to replace it.` : 'No boundary is stored for this barangay.'}</p>
      <form id="bForm">
        <label class="field-label req" for="bFile">GeoJSON file (Polygon or MultiPolygon, WGS 84 longitude/latitude)</label>
        <input id="bFile" type="file" name="file" accept=".geojson,.json,application/geo+json,application/json" class="field" />
        <label class="field-label req" for="bSrc">Source of the boundary</label>
        <input id="bSrc" name="source" class="field" maxlength="200" placeholder="e.g. Lipa City Planning and Development Office, 2026" />
        <p id="bErr" class="form-error"></p>
        <div class="modal-actions">${b.has_boundary ? '<button type="button" class="btn btn-ghost" id="bClear">Remove boundary</button>' : ''}<button type="button" class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" type="submit">Upload</button></div>
      </form>`);
    m.el.querySelector('#bForm').onsubmit = async e => {
      e.preventDefault();
      const fd = new FormData(e.target);
      if (!e.target.file.files.length) { m.el.querySelector('#bErr').textContent = 'Choose a GeoJSON file.'; return; }
      try { await A.api('PUT', `/catalog/barangays/${b.id}/boundary`, fd, { form: true }); m.close(); A.toast('Boundary saved.'); done(); }
      catch (ex) { m.el.querySelector('#bErr').textContent = ex.message; }
    };
    const clr = m.el.querySelector('#bClear');
    if (clr) clr.onclick = async () => {
      if (!(await A.confirm(`Remove the boundary of ${b.name}?`, { danger: true, ok: 'Remove' }))) return;
      const fd = new FormData(); fd.append('clear', 'true');
      try { await A.api('PUT', `/catalog/barangays/${b.id}/boundary`, fd, { form: true }); m.close(); A.toast('Boundary removed.'); done(); } catch (ex) { A.toast(ex.message); }
    };
  },

  /* =========================================================
     ACTIVITY LOG
     ========================================================= */
  async logs(query = '') {
    const A = Admin, esc = A.esc;
    const params = new URLSearchParams(query.replace(/^\?/, ''));
    const data = await A.get(`/logs?${params.toString()}`);
    const p = k => params.get(k) || '';
    const TYPE = { add: ['Add', 'plus'], edit: ['Edit', 'pencil'], archive: ['Archive', 'archive'], restore: ['Restore', 'archive-restore'], delete: ['Delete', 'trash-2'], other: ['Other', 'activity'] };
    A.$('view').innerHTML = `
      <div class="page-head"><h1>Activity logs</h1></div>
      ${A.user.isSuper ? '' : '<p class="help">You see the actions recorded for your own account.</p>'}
      <form id="logFilters" class="toolbar">
        <input type="search" name="q" class="field" placeholder="Search admin, facility, or summary…" value="${esc(p('q'))}" aria-label="Search the activity log" />
        <select name="type" class="field" aria-label="Action type"><option value="">All action types</option>${Object.entries(TYPE).map(([k, [l]]) => `<option value="${k}" ${p('type') === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <label class="small muted">From <input type="date" name="from" class="field" value="${esc(p('from'))}" /></label>
        <label class="small muted">To <input type="date" name="to" class="field" value="${esc(p('to'))}" /></label>
        <button class="btn btn-ghost">Apply</button>
      </form>
      <p class="muted small">${data.total} entries.</p>
      <div class="table-wrap"><table class="data"><thead><tr><th>Date &amp; time</th><th>Admin</th><th>Action type</th><th>Facility / record</th><th>Details</th></tr></thead>
      <tbody>${data.items.map(l => {
        const [tl, ti] = TYPE[l.action_type] || TYPE.other;
        const target = l.entity_type === 'facility' && l.entity_exists ? `<a href="#/facilities/${esc(l.entity_id)}">${esc(l.entity_name || '#' + l.entity_id)}</a>` : esc(l.entity_name || '—');
        return `<tr><td class="nowrap">${A.datetime(l.created_at)}</td><td>${esc(l.actor || '—')}</td>
          <td><span class="type-badge type-${esc(l.action_type || 'other')}">${Icon(ti, { size: 14 })} ${tl}</span></td>
          <td>${target}</td><td>${esc(l.summary || l.action)}<br><small class="muted"><code>${esc(l.action)}</code></small></td></tr>`;
      }).join('') || `<tr><td colspan="5">${A.empty('history', 'No activity matches these filters.')}</td></tr>`}</tbody></table></div>
      <div class="pager">${data.page > 1 ? '<button class="btn btn-ghost" data-page="-1">' + Icon('chevron-left', { size: 16 }) + ' Newer</button>' : ''}<span>Page ${data.page}</span>${data.page * data.pageSize < data.total ? '<button class="btn btn-ghost" data-page="1">Older ' + Icon('chevron-right', { size: 16 }) + '</button>' : ''}</div>`;
    const go = extra => {
      const np = new URLSearchParams();
      Object.entries(A.formValues(A.$('logFilters'))).forEach(([k, v]) => { if (v) np.set(k, v); });
      Object.entries(extra || {}).forEach(([k, v]) => np.set(k, v));
      location.hash = `#/logs?${np.toString()}`;
    };
    A.$('logFilters').onsubmit = e => { e.preventDefault(); go(); };
    A.$('view').querySelectorAll('[data-page]').forEach(b => b.onclick = () => go({ page: data.page + Number(b.dataset.page) }));
  },

  /* =========================================================
     IMPORT / EXPORT
     ========================================================= */
  async transfer() {
    const A = Admin, esc = A.esc;
    A.$('view').innerHTML = `
      <div class="page-head"><h1>Import &amp; export</h1></div>
      <section class="panel"><h2>Export</h2>
        <div class="toolbar">
          <label class="small muted">Records <select id="expStatus" class="field">
            <option value="published">Published only</option><option value="all">All active records</option>
            ${Object.entries(A.STATUS_LABELS).filter(([k]) => k !== 'published').map(([k, l]) => `<option value="${k}">${esc(l)} only</option>`).join('')}</select></label>
          <button class="btn btn-ghost" data-exp="facilities.csv">${Icon('download')} Facilities CSV</button>
          <button class="btn btn-ghost" data-exp="facilities.geojson">${Icon('download')} Facilities GeoJSON</button>
          <button class="btn btn-ghost" data-exp="services.csv">${Icon('download')} Service assignments CSV</button>
          ${A.user.isSuper ? '<button class="btn btn-ghost" id="expBackup">' + Icon('download') + ' JSON data backup</button>' : ''}
        </div>
        <p class="hint">GeoJSON uses WGS 84 (EPSG:4326) and contains only records with coordinates. Exports that include OpenStreetMap-derived locations must keep the attribution "© OpenStreetMap contributors" (ODbL). For a full restorable backup, run <code>npm run db:backup</code> on the server.</p>
      </section>
      ${A.user.isSuper ? `
      <section class="panel"><h2>Import facilities from CSV or GeoJSON (bulk registration and updates)</h2>
        <ol class="small">
          <li>Download the <a href="#" id="tplLink">CSV template</a>, or export existing records (CSV or GeoJSON) to edit them, for example in QGIS or ArcGIS.</li>
          <li><strong>GeoJSON</strong> must follow RFC 7946: a FeatureCollection of <code>Point</code> features in WGS 84 with coordinates in <strong>[longitude, latitude]</strong> order. Files in another coordinate reference system, non-point geometries, and coordinates that look reversed are rejected. Properties use the same names as the CSV columns (the GeoJSON export's names such as <code>category</code>, <code>ownership</code>, and <code>health_district</code> are recognised too). Features without geometry are imported without coordinates.</li>
          <li>Leave <code>facility_code</code> empty to create a new record; fill it in to update that record. Columns you leave out are not changed.</li>
          <li>Use catalog codes: <code>category_code</code> (e.g. <code>hospital</code>), <code>additional_categories</code> (<code>laboratory|pharmacy</code>), <code>ownership_code</code> (<code>public</code>/<code>private</code>), <code>barangay_psgc</code>, <code>services</code> as <code>ct_scan:offered|xray:scheduled</code>, <code>operating_hours</code> as <code>Mon 08:00-17:00; Sat 08:00-12:00</code>.</li>
          <li>Imported coordinates and services are always <strong>pending verification</strong>, and records are never published automatically.</li>
          <li>Every location is checked against the Lipa City boundary. Points outside it are rejected, or flagged for review when they are just outside, and cannot be published until corrected.</li>
        </ol>
        <form id="impForm" class="toolbar"><input type="file" name="file" accept=".csv,text/csv,.geojson,.json,application/geo+json,application/json" class="field" required aria-label="CSV or GeoJSON file" /><button class="btn btn-primary">Upload &amp; preview</button></form>
        <div id="impPreview"></div>
      </section>` : '<p class="notice">CSV import is available to Super Administrators.</p>'}`;

    A.$('view').querySelectorAll('[data-exp]').forEach(b => b.onclick = () => A.download(`/transfer/export/${b.dataset.exp}?status=${encodeURIComponent(A.$('expStatus').value)}`));
    if (!A.user.isSuper) return;
    A.$('expBackup').onclick = () => A.download('/transfer/backup.json');
    A.$('tplLink').onclick = e => { e.preventDefault(); A.download('/transfer/import/template.csv'); };
    A.$('impForm').onsubmit = async e => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const box = A.$('impPreview');
      box.innerHTML = '<p class="muted">Checking the file…</p>';
      try {
        const r = await A.api('POST', '/transfer/import/preview', fd, { form: true });
        box.innerHTML = `
          <h3>Preview: ${esc(r.fileName)}</h3>
          <p>${r.format === 'geojson' ? 'GeoJSON · ' : ''}${r.summary.total} ${r.rowLabel === 'feature' ? 'features' : 'rows'} · <strong>${r.summary.create}</strong> new · <strong>${r.summary.update}</strong> updates · <strong>${r.summary.skip}</strong> with errors (skipped) · <strong>${r.summary.duplicates}</strong> possible duplicates</p>
          ${r.unknownColumns.length ? `<p class="row-warn">Ignored unknown columns: ${r.unknownColumns.map(esc).join(', ')}</p>` : ''}
          <div class="table-wrap"><table class="data"><thead><tr><th>Row</th><th>Action</th><th>Name</th><th>Problems / notes</th></tr></thead><tbody>
          ${r.rows.map(x => `<tr><td>${x.row}</td><td>${x.action === 'skip' ? '<span class="status requires_update">Skip</span>' : `<span class="status ${x.action === 'create' ? 'published' : 'verified'}">${x.action}</span>`}</td>
            <td>${esc(x.name || '')}${x.code ? `<br><small class="muted">${esc(x.code)}</small>` : ''}</td>
            <td>${x.errors.map(m => `<div class="row-error">${Icon('circle-x', { size: 14 })} ${esc(m)}</div>`).join('')}${x.warnings.map(m => `<div class="row-warn">${Icon('triangle-alert', { size: 14 })} ${esc(m)}</div>`).join('')}
              ${(x.duplicates || []).map(dp => `<div class="row-warn">Possible duplicate: <a href="#/facilities/${dp.id}">${esc(dp.name)}</a> (${esc(dp.reason)})</div>`).join('')}</td></tr>`).join('')}
          </tbody></table></div>
          <div class="toolbar" style="margin-top:12px">
            <label class="inline"><input type="checkbox" id="impDup" /> Also import rows flagged as possible duplicates</label>
            <label class="inline"><input type="checkbox" id="impSubmit" checked /> Send new records with coordinates to "Pending verification"</label>
            <button class="btn btn-primary" id="impCommit" ${r.summary.create + r.summary.update === 0 ? 'disabled' : ''}>Import ${r.summary.create + r.summary.update} row(s)</button>
          </div>`;
        A.$('impCommit').onclick = async () => {
          try {
            const c = await A.post('/transfer/import/commit', { token: r.token, include_duplicates: A.$('impDup').checked, submit_for_verification: A.$('impSubmit').checked });
            box.innerHTML = `<p><strong>${c.ok}</strong> saved, <strong>${c.failed}</strong> skipped or failed.</p>
              <ul class="list-plain">${c.results.map(x => `<li><span>Row ${x.row}</span>${x.ok ? `<a href="#/facilities/${x.id}">${esc(x.action)}</a>` : `<span class="row-error">${esc(x.error)}</span>`}</li>`).join('')}</ul>`;
            A.toast('Import finished.');
          } catch (ex) { A.toast(ex.message); }
        };
      } catch (ex) { box.innerHTML = `<p class="form-error">${esc(ex.message)}</p>`; }
    };
  },

  /* =========================================================
     MY ACCOUNT
     ========================================================= */
  async account() {
    const A = Admin, esc = A.esc;
    const u = (await A.get('/auth/me')).user;
    A.$('view').innerHTML = `
      <div class="page-head"><h1>My account</h1></div>
      <div class="grid-2">
        <section class="panel"><h2>Profile</h2>
          <form id="acctProfile" class="form-grid">
            <div><label class="field-label req" for="ap_fn">First name</label><input id="ap_fn" name="first_name" class="field" value="${esc(u.firstName || '')}" required /></div>
            <div><label class="field-label req" for="ap_ln">Last name</label><input id="ap_ln" name="last_name" class="field" value="${esc(u.lastName === '-' ? '' : u.lastName || '')}" required /></div>
            <div class="span-2"><p class="help">Email: ${esc(u.email)}${u.username ? ` · Username: ${esc(u.username)}` : ''}. Roles: ${u.roles.map(r => esc(A.ROLE_NAMES[r] || r)).join(', ')}.</p></div>
            <p id="apMsg" class="form-error span-2"></p>
            <div class="span-2"><button class="btn btn-primary">Save profile</button></div>
          </form>
          <h3>Assigned facilities</h3>
          <p>${u.isSuper ? 'All facilities' : (u.assignedFacilities.map(f => `<a href="#/facilities/${f.id}">${esc(f.name)}</a>`).join('<br>') || 'None')}</p>
          <p class="hint">Ask a Super Administrator to change your email, roles, or assignments.</p></section>
        <section class="panel"><h2>Change password</h2>
          <form id="acctPw">
            <label class="field-label" for="ap1">Current password</label><input id="ap1" type="password" name="current_password" class="field" autocomplete="current-password" required />
            <label class="field-label" for="ap2">New password</label><input id="ap2" type="password" name="new_password" class="field" autocomplete="new-password" minlength="10" required />
            <label class="field-label" for="ap3">Confirm new password</label><input id="ap3" type="password" name="confirm" class="field" autocomplete="new-password" required />
            <p class="hint">At least 10 characters with letters and numbers. Other signed-in sessions will be signed out.</p>
            <p id="apErr" class="form-error"></p><button class="btn btn-primary">Change password</button></form></section>
      </div>`;
    A.$('acctProfile').onsubmit = async e => {
      e.preventDefault();
      try { await A.put('/auth/profile', { ...A.formValues(e.target), barangay_id: null }); A.toast('Profile saved.'); A.user = (await A.get('/auth/me')).user; }
      catch (ex) { A.$('apMsg').textContent = ex.message; }
    };
    A.$('acctPw').onsubmit = async e => {
      e.preventDefault();
      const v = A.formValues(e.target);
      if (v.new_password !== v.confirm) { A.$('apErr').textContent = 'The new passwords do not match.'; return; }
      try { await A.post('/auth/change-password', v); e.target.reset(); A.$('apErr').textContent = ''; A.toast('Password changed.'); } catch (ex) { A.$('apErr').textContent = ex.message; }
    };
  }
};

/* ---------- routes ---------- */
Admin.on(/^\/dashboard$/, () => Views.dashboard());
Admin.on(/^\/facilities\/new$/, () => Editor.open(null));
Admin.on(/^\/facilities\/(\d+)$/, id => Editor.open(Number(id)));
Admin.on(/^\/facilities(\?.*)?$/, q => Views.facilities(q || ''));
Admin.on(/^\/verification(\?.*)?$/, q => Views.verification(q || ''));
Admin.on(/^\/archived(\?.*)?$/, q => Views.archived(q || ''));
Admin.on(/^\/catalog(?:\/([a-z-]+))?$/, e => Views.catalog(e || 'services'));
Admin.on(/^\/logs(\?.*)?$/, q => Views.logs(q || ''));
Admin.on(/^\/transfer$/, () => Views.transfer());
Admin.on(/^\/account$/, () => Views.account());
