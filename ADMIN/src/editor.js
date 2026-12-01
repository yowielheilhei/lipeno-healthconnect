/* ============================================================
   editor.js — add / edit a healthcare facility:
   exact coordinate management (manual entry, map click/drag,
   address search, device GPS, pasted coordinates), location
   verification, contacts, hours and schedule exceptions,
   services with availability + verification, images, workflow,
   duplicate detection, and "preview before publishing".
   ============================================================ */
const Editor = {
  map: null, tiles: null, marker: null,
  id: null, f: null, canEdit: true, dirty: false, hash: '',
  contacts: [], hours: [], services: [], exceptions: [],

  async open(id) {
    const A = Admin;
    this.id = id;
    this.hash = location.hash;
    this.f = id ? await A.get(`/facilities/${id}`) : null;
    this.canEdit = id ? !!this.f.canEdit : true;
    const f = this.f;
    this.contacts = f ? f.contacts.map(c => ({ type: c.type, value: c.value, label: c.label || '', is_primary: c.isPrimary, source_id: c.sourceId || '' })) : [];
    this.hours = f ? f.hours.filter(h => !h.closed).map(h => ({ day: h.day, opens: h.opens, closes: h.closes, notes: h.notes || '' })) : [];
    this.exceptions = f ? f.scheduleExceptions.map(e => ({ start_date: e.startDate, end_date: e.endDate, closed: e.closed, opens: e.opens || '', closes: e.closes || '', description: e.description })) : [];
    this.services = f ? f.services.map(s => ({ service_id: s.id, status: s.status, verification_status: s.verificationStatus, schedule: s.schedule || '', notes: s.notes || '', source_id: s.sourceId || '', last_verified_at: s.lastVerifiedAt || '' })) : [];
    this.dirty = false;
    this.render();
  },

  /* =========================================================
     LAYOUT
     ========================================================= */
  render() {
    const A = Admin, esc = A.esc, L = A.lookups, f = this.f, u = A.user;
    const val = (k, d = '') => (f ? (f[k] ?? d) : d);
    const lm = f ? f.locationMeta : { status: 'pending_verification', source: null, sourceId: null, gpsAccuracyMeters: null, notes: null, sharedConfirmed: false };
    const cats = L['facility-categories'].filter(c => !c.archived_at);
    const extra = new Set(f ? f.additionalCategories.map(c => c.id) : []);

    A.$('view').innerHTML = `
      <div class="page-head">
        <h1>${f ? esc(f.name) : 'Add healthcare facility'}</h1>
        <div class="actions">
          ${f ? `<span class="muted small">${esc(f.code)}</span> ${A.status(f.publicationStatus)} ${A.locStatus(f.location ? lm.status : 'missing')}` : ''}
          <button class="btn btn-ghost" id="edPreview" type="button">${Icon('eye')} Preview</button>
          ${f && f.publicationStatus === 'published' ? `<a class="btn btn-ghost" href="${Admin.esc(Admin.publicHref(`/facility.html?code=${encodeURIComponent(f.code)}`))}" target="_blank" rel="noopener">Public page ${Icon('external-link', { size: 14 })}</a>` : ''}
        </div>
      </div>
      ${this.canEdit ? '' : '<p class="notice">This facility is not assigned to your account, so it is shown read-only. Ask a Super Administrator for access.</p>'}
      ${f && f.verificationNotes ? `<p class="notice"><strong>Verification notes:</strong> ${esc(f.verificationNotes)}</p>` : ''}
      <div class="editor-layout">
        <form id="edForm" novalidate>
          <fieldset ${this.canEdit ? '' : 'disabled'} style="border:0;padding:0;margin:0">

          <section class="panel"><h2>1. General information</h2>
            <div class="form-grid">
              <div class="span-2"><label class="field-label req" for="ed_name">Official facility name</label>
                <input id="ed_name" name="name" class="field" maxlength="200" required value="${esc(val('name'))}" /></div>
              <div class="span-2"><label class="field-label" for="ed_alt">Other names (comma-separated)</label>
                <input id="ed_alt" name="alternate_names" class="field" value="${esc((val('alternateNames', []) || []).join(', '))}" /></div>
              <div><label class="field-label req" for="ed_cat">Primary category</label>
                <select id="ed_cat" name="primary_category_id" class="field" required>${A.options(cats, f ? f.category.id : '', { empty: '— choose —', label: c => c.name })}</select></div>
              <div><label class="field-label" for="ed_own">Ownership</label>
                <select id="ed_own" name="ownership_type_id" class="field">${A.options(L['ownership-types'], f && f.ownership ? f.ownership.id : '', { empty: 'Not yet verified' })}</select>
                <p class="help">Required before publishing. Never guess: confirm with the facility or an official registry.</p></div>
              <div class="span-2"><p class="field-label">Additional categories <span class="muted">(optional)</span></p>
                <div class="checklist cat-checklist" id="ed_extra">${cats.map(c => `<label><input type="checkbox" data-extra-cat="${c.id}" ${extra.has(c.id) ? 'checked' : ''} /> ${Icon(c.icon, { size: 16 })} ${esc(c.name)}</label>`).join('')}</div></div>
              <div class="span-2"><label class="field-label" for="ed_inst">Managing institution</label>
                <input id="ed_inst" name="managing_institution" class="field" maxlength="200" value="${esc(val('managingInstitution'))}" placeholder="e.g. City Government of Lipa, Department of Health, private corporation" /></div>
              <div class="span-2"><label class="field-label" for="ed_desc">Facility description</label>
                <textarea id="ed_desc" name="description" class="field" maxlength="4000">${esc(val('description'))}</textarea></div>
              <div class="span-2"><label class="field-label" for="ed_info">Additional facility information</label>
                <textarea id="ed_info" name="additional_info" class="field" maxlength="2000" placeholder="e.g. PhilHealth accredited; wheelchair accessible entrance at the side">${esc(val('additionalInfo'))}</textarea></div>
            </div>
            <div id="dupBox" class="dup-box"></div>
          </section>

          <section class="panel"><h2>2. Location and exact coordinates</h2>
            <p class="help">Coordinates use WGS 84 decimal degrees (EPSG:4326), for example latitude <code>13.941234</code>, longitude <code>121.162345</code> (example only). Set them with any method below, then zoom in and drag the marker onto the actual building. A coordinate is not accurate just because it has six decimals: it must be verified.</p>
            <div class="coord-tools toolbar">
              <button type="button" class="btn btn-ghost" id="toolSearch">${Icon('search')} Search address</button>
              <button type="button" class="btn btn-ghost" id="toolGps">${Icon('locate-fixed')} Use device GPS</button>
              <input id="toolPaste" class="field" placeholder="Paste coordinates, e.g. 13.941234, 121.162345" aria-label="Paste coordinates" />
              <button type="button" class="btn btn-ghost" id="toolPasteBtn">Apply</button>
              <button type="button" class="btn btn-ghost" id="toolClear">${Icon('x')} Clear</button>
            </div>
            <div id="edMap" class="editor-map" role="application" aria-label="Map for placing the facility location. Click to place the marker; drag it to adjust."></div>
            <div class="form-grid">
              <div><label class="field-label" for="ed_lat">Latitude</label><input id="ed_lat" name="latitude" class="field" inputmode="decimal" autocomplete="off" value="${f && f.location ? f.location.lat.toFixed(6) : ''}" placeholder="13.941234" /></div>
              <div><label class="field-label" for="ed_lng">Longitude</label><input id="ed_lng" name="longitude" class="field" inputmode="decimal" autocomplete="off" value="${f && f.location ? f.location.lng.toFixed(6) : ''}" placeholder="121.162345" /></div>
              <div id="locMsg" class="span-2 loc-msg" aria-live="polite"></div>
              <div><label class="field-label" for="ed_csrc">How the coordinates were obtained</label>
                <select id="ed_csrc" name="coordinate_source" class="field"><option value="">—</option>${A.pairOptions(A.COORDINATE_SOURCES, lm.source)}</select></div>
              <div><label class="field-label" for="ed_acc">GPS accuracy (metres)</label>
                <input id="ed_acc" name="gps_accuracy_meters" class="field" type="number" min="0" step="0.1" value="${lm.gpsAccuracyMeters ?? ''}" placeholder="from device GPS" /></div>
              <div><label class="field-label" for="ed_locsrc">Location information source</label>
                <select id="ed_locsrc" name="location_source_id" class="field">${A.options(L.sources, lm.sourceId, { empty: '—' })}</select></div>
              <div><label class="field-label" for="ed_locstat">Coordinate verification</label>
                <select id="ed_locstat" name="location_status" class="field" ${u.isSuper ? '' : 'disabled'}>${A.pairOptions(A.VERIFICATION, lm.status)}</select>
                <p class="help">${u.isSuper ? 'Mark as verified only after a field visit, a GPS reading at the facility, or confirmation from the facility.' : 'Set by a Super Administrator.'}</p></div>
              ${u.isSuper ? `<div class="span-2" id="confirmBox" style="display:none"><label class="inline"><input type="checkbox" name="verify_location_confirmed" id="ed_confirm" /> I confirm these exact coordinates were verified</label></div>
                <div class="span-2"><label class="inline"><input type="checkbox" name="shared_location_confirmed" ${lm.sharedConfirmed ? 'checked' : ''} /> Several facilities legitimately share this building (suppresses the overlap warning)</label></div>` : ''}
              <div class="span-2"><label class="field-label" for="ed_locnotes">Location notes</label>
                <input id="ed_locnotes" name="location_notes" class="field" maxlength="1000" value="${esc(lm.notes || '')}" placeholder="e.g. Entrance on the side street; pin set on the main building" /></div>
              <div class="span-2"><label class="field-label" for="ed_street">Address (building, street, landmark)</label>
                <input id="ed_street" name="address_line" class="field" maxlength="300" value="${esc(f ? f.address.line || '' : '')}" /></div>
              <div><label class="field-label" for="ed_brgy">Barangay</label>
                <select id="ed_brgy" name="barangay_id" class="field">${A.options(L.barangays, f && f.address.barangay ? f.address.barangay.id : '', { empty: '— not set —' })}</select></div>
              <div><label class="field-label" for="ed_dist">Health district (if different from the barangay's)</label>
                <select id="ed_dist" name="district_id" class="field">${A.options(L.districts, f ? f.address.explicitDistrictId : '', { empty: 'Use the barangay\'s district' })}</select></div>
              <div><label class="field-label" for="ed_city">City</label><input id="ed_city" name="city" class="field" maxlength="80" value="${esc(f ? f.address.city : 'Lipa City')}" /></div>
              <div><label class="field-label" for="ed_prov">Province</label><input id="ed_prov" name="province" class="field" maxlength="80" value="${esc(f ? f.address.province : 'Batangas')}" /></div>
            </div>
          </section>

          <section class="panel"><h2>3. Contact information</h2>
            <div id="contactRows" class="inline-rows"></div>
            <button type="button" class="btn btn-ghost" id="addContact">＋ Add contact</button>
          </section>

          <section class="panel"><h2>4. Operating days and hours</h2>
            <label class="inline"><input type="checkbox" name="is_24_hours" id="ed_24" ${f && f.is24Hours ? 'checked' : ''} /> Open 24 hours, every day</label>
            <div id="hoursGrid"></div>
            <div class="toolbar" id="hoursTools"><button type="button" class="btn btn-ghost" id="copyMon">Copy Monday to Tue–Fri</button>
              <button type="button" class="btn btn-ghost" id="clearHours">Clear all hours</button></div>
            <label class="field-label" for="ed_hnotes">Hours notes</label>
            <input id="ed_hnotes" name="hours_notes" class="field" maxlength="500" value="${esc(val('hoursNotes'))}" placeholder="e.g. Emergency room open 24 hours" />
            <h3>Holiday and schedule exceptions</h3>
            <div id="excRows" class="inline-rows"></div>
            <button type="button" class="btn btn-ghost" id="addExc">＋ Add holiday or schedule change</button>
          </section>

          <section class="panel"><h2>5. Healthcare services and availability</h2>
            <p class="help">Assign only services confirmed by a reliable source. The public sees a service only when it is <strong>verified</strong> and its availability is Offered, Scheduled, Temporarily unavailable, or Referral only. Availability is periodically verified information, not real-time monitoring.</p>
            <div id="serviceRows" class="inline-rows"></div>
            <div class="toolbar" style="margin-top:8px">
              <select id="svcAdd" class="field" aria-label="Service to add"></select>
              <button type="button" class="btn btn-ghost" id="svcAddBtn">＋ Add service</button>
            </div>
            <label class="field-label" for="ed_svcnotes">General service availability notes (public)</label>
            <input id="ed_svcnotes" name="service_availability_notes" class="field" maxlength="1000" value="${esc(val('serviceAvailabilityNotes'))}" />
          </section>

          <section class="panel"><h2>6. Status, access, and source</h2>
            <div class="form-grid">
              <div><label class="field-label" for="ed_op">Operational status</label>
                <select id="ed_op" name="operational_status" class="field">${A.pairOptions(Object.entries(A.OPERATIONAL_LABELS), f ? f.operationalStatus : 'unknown')}</select></div>
              <div><label class="field-label" for="ed_src">Main information source</label>
                <select id="ed_src" name="primary_source_id" class="field">${A.options(L.sources, f && f.source ? f.source.id : '', { empty: '—' })}</select>
                <p class="help">Missing? <a href="#/catalog/sources" target="_blank">Add a source</a>, then reload.</p></div>
              <div class="span-2"><label class="field-label" for="ed_srcref">Source reference (link, document, or contact person and date)</label>
                <input id="ed_srcref" name="source_reference" class="field" maxlength="500" value="${esc(val('sourceReference'))}" /></div>
              <div class="span-2"><label class="field-label" for="ed_access">Public access restrictions</label>
                <textarea id="ed_access" name="access_restrictions" class="field" maxlength="1000" placeholder="e.g. Military facility: civilian access requires prior coordination">${esc(val('accessRestrictions'))}</textarea></div>
              <div class="span-2"><label class="field-label" for="ed_vnotes">Internal verification notes (not public)</label>
                <textarea id="ed_vnotes" name="verification_notes" class="field" maxlength="2000">${esc(val('verificationNotes'))}</textarea></div>
            </div>
          </section>
          </fieldset>

          ${this.canEdit ? `<div class="sticky-save">
            ${!f ? `<label class="inline"><input type="checkbox" name="submit_for_verification" ${u.isSuper ? '' : 'checked'} /> Submit for verification after saving (needs coordinates)</label>` : ''}
            <button class="btn btn-primary" type="submit">${Icon('save')} ${f ? 'Save changes' : 'Create facility'}</button>
            <a class="btn btn-ghost" href="#/facilities">Cancel</a>
            <span id="saveMsg" class="small muted"></span>
          </div>` : ''}
        </form>

        <aside class="editor-side">${f ? this.sideHtml() : `<section class="panel"><h2>Workflow</h2><p class="small muted">New records start as <strong>Draft</strong>. A draft may be saved without coordinates; submitting for verification needs them. A Super Administrator verifies the details and the exact location, then publishes.</p></section>`}</aside>
      </div>`;

    this.renderContacts();
    this.renderHours();
    this.renderExceptions();
    this.renderServices();
    this.initMap();
    this.bind();
    if (f) this.bindSide();
    if (f && f.location) this.validateCoords(false);
  },

  /* =========================================================
     SIDE PANEL
     ========================================================= */
  sideHtml() {
    const A = Admin, esc = A.esc, f = this.f, u = A.user, lm = f.locationMeta;
    const s = f.publicationStatus;
    const acts = [];
    const add = (action, label, cls = 'btn-ghost') => acts.push(`<button type="button" class="btn ${cls} block" data-wf="${action}">${label}</button>`);
    // Super Administrators publish a draft in one step (it is submitted and verified on the way)
    if (u.isSuper && s === 'draft') add('verify_publish', `${Icon('badge-check')} Verify &amp; publish`, 'btn-primary');
    if (['draft', 'requires_update', 'unpublished'].includes(s) && this.canEdit) add('submit', `${Icon('send')} Submit for verification`, u.isSuper ? 'btn-ghost' : 'btn-primary');
    if (u.isSuper && ['pending_verification', 'requires_update'].includes(s)) { add('verify_publish', `${Icon('badge-check')} Verify &amp; publish`, 'btn-primary'); add('verify', 'Verify only'); }
    if (u.isSuper && ['verified', 'unpublished'].includes(s)) add('publish', `${Icon('globe')} Publish`, 'btn-primary');
    if (u.isSuper && s === 'published') add('unpublish', 'Unpublish');
    if (u.isSuper && ['pending_verification', 'verified', 'published', 'unpublished'].includes(s)) add('request_update', 'Request update');
    if (s === 'pending_verification' && this.canEdit) add('return_to_draft', 'Return to draft');
    // archive / restore: Administrators for their facilities, Super Administrators for all; delete: Super Administrators only
    if (s !== 'archived' && this.canEdit) acts.push(`<button type="button" class="btn btn-ghost block" data-fact="archive" title="Hide from the public map; can be restored">${Icon('archive')} Archive</button>`);
    if (s === 'archived' && this.canEdit) acts.push(`<button type="button" class="btn btn-primary block" data-fact="restore" title="Bring the facility back">${Icon('archive-restore')} Restore</button>`);
    if (u.isSuper) acts.push(`<button type="button" class="btn btn-danger block" data-fact="delete" title="Remove this record and its history permanently">${Icon('trash-2')} Delete permanently</button>`);
    const unverifiedSvc = f.services.filter(x => x.verificationStatus !== 'verified' && x.status !== 'pending_verification').length;

    return `
      <section class="panel"><h2>Publication</h2>
        <p>${A.status(s)}</p>
        <dl class="kv">
          <dt>Facility ID</dt><dd>${esc(f.code)}</dd>
          <dt>Last verified</dt><dd>${A.date(f.lastVerifiedAt)}${f.lastVerifiedBy ? ` by ${esc(f.lastVerifiedBy)}` : ''}</dd>
          <dt>Published</dt><dd>${A.datetime(f.publishedAt)}</dd>
          <dt>Created</dt><dd>${A.datetime(f.createdAt)}${f.createdBy ? ` by ${esc(f.createdBy)}` : ''}</dd>
          <dt>Updated</dt><dd>${A.datetime(f.updatedAt)}${f.updatedBy ? ` by ${esc(f.updatedBy)}` : ''}</dd>
          ${f.osm ? `<dt>OpenStreetMap</dt><dd><a href="https://www.openstreetmap.org/${esc(f.osm.type)}/${f.osm.id}" target="_blank" rel="noopener">${esc(f.osm.type)}/${f.osm.id}</a></dd>` : ''}
        </dl>
        <div class="inline-rows" style="margin-top:10px">${acts.join('') || '<p class="muted small">No actions available for your role.</p>'}</div>
        ${['verified', 'pending_verification', 'unpublished'].includes(s) ? '<p class="help" style="margin-top:8px">Publishing needs a verified location, ownership, a verification date, and a confirmed operational status.</p>' : ''}
      </section>
      <section class="panel"><h2>Location verification</h2>
        <p>${A.locStatus(f.location ? lm.status : 'missing')}</p>
        <dl class="kv">
          <dt>Coordinates</dt><dd>${f.location ? `${f.location.lat.toFixed(6)}, ${f.location.lng.toFixed(6)}` : '—'}</dd>
          <dt>Obtained by</dt><dd>${esc((A.COORDINATE_SOURCES.find(c => c[0] === lm.source) || [])[1] || '—')}${lm.gpsAccuracyMeters ? ` (±${esc(lm.gpsAccuracyMeters)} m)` : ''}</dd>
          <dt>Collected</dt><dd>${A.datetime(lm.collectedAt)}</dd>
          <dt>Verified</dt><dd>${lm.verifiedAt ? `${A.datetime(lm.verifiedAt)}${lm.verifiedBy ? ` by ${esc(lm.verifiedBy)}` : ''}` : '—'}</dd>
          ${Number(lm.boundaryDistanceMeters) > 0 ? `<dt>Boundary</dt><dd class="row-warn">${esc(lm.boundaryDistanceMeters)} m outside the city boundary</dd>` : ''}
          ${lm.sharedConfirmed ? '<dt>Shared building</dt><dd>Confirmed</dd>' : ''}
        </dl>
        ${(f.overlaps || []).length ? `<p class="row-warn small">Within ${esc(String(f.overlaps[0].meters))}–${esc(String(f.overlaps[f.overlaps.length - 1].meters))} m of: ${f.overlaps.map(o => `<a href="#/facilities/${o.id}">${esc(o.name)}</a>`).join(', ')}</p>` : ''}
        ${u.isSuper && f.location ? `<div class="inline-rows" style="margin-top:8px">
          ${lm.status !== 'verified' ? '<button type="button" class="btn btn-primary block" data-loc="verify">' + Icon('badge-check') + ' Verify location</button>' : ''}
          ${lm.status !== 'requires_correction' ? '<button type="button" class="btn btn-ghost block" data-loc="correct">Request correction</button>' : ''}</div>` : ''}
      </section>
      ${this.canEdit && unverifiedSvc ? `<section class="panel"><h2>Services</h2><p class="small">${unverifiedSvc} assigned service(s) with an availability status are not yet verified.</p>
        <button type="button" class="btn btn-ghost block" id="verifySvcBtn">${Icon('list-checks')} Mark them verified</button><p class="help">Only after confirming them with the facility or an official source.</p></section>` : ''}
      ${u.isSuper ? '<section class="panel"><h2>Assigned administrators</h2><div id="assignBox" class="small muted">Loading…</div></section>' : ''}
      <section class="panel"><h2>Facility images</h2>
        ${this.canEdit ? `<form id="imgForm" class="inline-rows">
          <input type="file" name="image" accept="image/jpeg,image/png,image/webp" class="field" required aria-label="Image file" />
          <input name="caption" class="field" placeholder="Caption / alt text" maxlength="200" />
          <input name="credit" class="field" placeholder="Photo credit (required if not your own)" maxlength="200" />
          <button class="btn btn-ghost">${Icon('upload')} Upload (JPG, PNG, WebP)</button></form>` : ''}
        <div class="gallery">${(f.images || []).map(i => `<figure><img src="${esc(i.url)}" alt="${esc(i.caption || '')}" loading="lazy" />
          <figcaption>${i.isPrimary ? '<span class="status published">Primary</span>' : (this.canEdit ? `<button type="button" class="link-btn" data-img-primary="${i.id}">Make primary</button>` : '')}
          ${this.canEdit ? `<button type="button" class="link-btn" data-img-del="${i.id}">Delete</button>` : ''}</figcaption></figure>`).join('') || '<p class="muted small">No images yet.</p>'}</div>
      </section>
      <section class="panel"><h2>History</h2><ul class="history">${(f.history || []).map(h => `<li><b>${esc(h.action.replace(/_/g, ' '))}</b>${h.to_status ? ` ${Icon('arrow-right', { size: 12 })} ${esc(A.STATUS_LABELS[h.to_status] || h.to_status)}` : ''}<br>
        <span class="muted">${A.datetime(h.created_at)}${h.performed_by ? ' · ' + esc(h.performed_by) : ''}${h.source ? ' · source: ' + esc(h.source) : ''}</span>${h.remarks ? `<br>${esc(h.remarks)}` : ''}</li>`).join('')}</ul></section>`;
  },

  async bindSide() {
    const A = Admin, f = this.f;
    const view = A.$('view');
    const reopen = () => { this.dirty = false; this.open(f.id); };
    // same confirmation dialogs (showing the facility name) as the facility list
    view.querySelectorAll('.editor-side [data-fact]').forEach(b => b.onclick = async () => {
      if (this.dirty && !(await A.confirm('You have unsaved changes. Continue without saving them?'))) return;
      const act = b.dataset.fact;
      Views.facilityAction(act, { id: f.id, name: f.name, code: f.code, status: f.publicationStatus }, () => {
        this.dirty = false;
        if (act === 'delete') location.hash = '#/facilities'; else reopen();
      });
    });
    view.querySelectorAll('[data-wf]').forEach(b => b.onclick = async () => {
      if (this.dirty && !(await A.confirm('You have unsaved changes. Continue without saving them?'))) return;
      const action = b.dataset.wf;
      const run = async v => { await A.post(`/facilities/${f.id}/workflow`, { ...v, action }); A.toast('Status updated.'); reopen(); };
      if (['verify', 'verify_publish', 'request_update', 'archive', 'unpublish', 'publish'].includes(action)) Views.workflowDialog(action, 1, run);
      else run({}).catch(e => A.toast(e.message));
    });
    view.querySelectorAll('[data-loc]').forEach(b => b.onclick = () => {
      if (b.dataset.loc === 'verify') Views.workflowDialog('verify_location', 1, async v => { await A.post(`/facilities/${f.id}/location/verify`, v); A.toast('Location verified.'); reopen(); });
      else Views.workflowDialog('request_correction', 1, async v => { await A.post(`/facilities/${f.id}/location/request-correction`, v); A.toast('Marked as requiring correction.'); reopen(); });
    });
    const vs = A.$('verifySvcBtn');
    if (vs) vs.onclick = async () => {
      if (!(await A.confirm('Mark all assigned services that have an availability status as verified today?'))) return;
      try { const r = await A.post(`/facilities/${f.id}/services/verify`, {}); A.toast(`${r.verified} service record(s) verified.`); reopen(); } catch (e) { A.toast(e.message); }
    };
    const imgForm = A.$('imgForm');
    if (imgForm) imgForm.onsubmit = async e => {
      e.preventDefault();
      try { await A.api('POST', `/facilities/${f.id}/images`, new FormData(imgForm), { form: true }); A.toast('Image uploaded.'); reopen(); } catch (ex) { A.toast(ex.message); }
    };
    view.querySelectorAll('[data-img-primary]').forEach(b => b.onclick = async () => {
      try { await A.api('PATCH', `/facilities/${f.id}/images/${b.dataset.imgPrimary}`, { is_primary: true }); reopen(); } catch (e) { A.toast(e.message); }
    });
    view.querySelectorAll('[data-img-del]').forEach(b => b.onclick = async () => {
      if (!(await A.confirm('Delete this image permanently?', { danger: true, ok: 'Delete' }))) return;
      try { await A.del(`/facilities/${f.id}/images/${b.dataset.imgDel}`); reopen(); } catch (e) { A.toast(e.message); }
    });
    if (A.user.isSuper && A.$('assignBox')) {
      try {
        const users = (await A.get('/users?type=administrators')).items.filter(x => x.roles.includes('healthcare_admin') && x.account_status === 'active');
        const assigned = new Set((f.assignedUsers || []).map(x => x.id));
        A.$('assignBox').innerHTML = users.length
          ? `<div class="checklist">${users.map(x => `<label><input type="checkbox" data-assign="${x.id}" ${assigned.has(x.id) ? 'checked' : ''} /> ${A.esc([x.first_name, x.last_name].join(' '))}</label>`).join('')}</div>
             <button type="button" class="btn btn-ghost block" id="saveAssign" style="margin-top:8px">Save assignments</button>`
          : 'No active Administrator accounts yet.';
        if (A.$('saveAssign')) A.$('saveAssign').onclick = async () => {
          const ids = [...A.$('assignBox').querySelectorAll('[data-assign]:checked')].map(i => Number(i.dataset.assign));
          try { await A.put(`/facilities/${f.id}/assignments`, { user_ids: ids }); A.toast('Assignments saved.'); } catch (e) { A.toast(e.message); }
        };
      } catch (e) { A.$('assignBox').textContent = e.message; }
    }
  },

  /* =========================================================
     REPEATING ROWS
     ========================================================= */
  renderContacts() {
    const A = Admin, esc = A.esc;
    A.$('contactRows').innerHTML = this.contacts.map((c, i) => `
      <div class="inline-row contact-row">
        <select class="field" data-c="${i}" data-k="type" aria-label="Contact type">${A.pairOptions(A.CONTACT_TYPES, c.type)}</select>
        <input class="field" data-c="${i}" data-k="value" value="${esc(c.value)}" placeholder="${c.type === 'email' ? 'name@example.com' : ['website', 'facebook', 'other_social'].includes(c.type) ? 'https://…' : '(043) 000-0000'}" aria-label="Contact value" />
        <input class="field" data-c="${i}" data-k="label" value="${esc(c.label)}" placeholder="Label (e.g. ER)" aria-label="Contact label" />
        <label class="inline small"><input type="radio" name="primaryContact" data-c="${i}" data-k="is_primary" ${c.is_primary ? 'checked' : ''} /> Primary</label>
        <button type="button" class="icon-btn sm" data-c-del="${i}" aria-label="Remove contact">${Icon('x', { size: 16 })}</button>
      </div>`).join('') || '<p class="muted small">No contact details yet. Add only numbers and addresses published by the facility.</p>';
  },

  renderHours() {
    const A = Admin, esc = A.esc;
    const is24 = A.$('ed_24').checked;
    A.$('hoursGrid').classList.toggle('hidden', is24);
    A.$('hoursTools').classList.toggle('hidden', is24);
    A.$('hoursGrid').innerHTML = [1, 2, 3, 4, 5, 6, 0].map(day => {
      const rows = this.hours.map((h, i) => ({ ...h, i })).filter(h => h.day === day);
      return `<div class="hours-day"><strong>${Utils.DAY_LABELS[day]}</strong><div class="intervals">
        ${rows.map(h => `<div class="interval">
          <input type="time" class="field" data-h="${h.i}" data-k="opens" value="${esc(h.opens)}" aria-label="${Utils.DAY_LABELS[day]} opening time" />
          <span>to</span>
          <input type="time" class="field" data-h="${h.i}" data-k="closes" value="${esc(h.closes)}" aria-label="${Utils.DAY_LABELS[day]} closing time" />
          <input class="field note" data-h="${h.i}" data-k="notes" value="${esc(h.notes)}" placeholder="Note (optional)" aria-label="Note" />
          <button type="button" class="icon-btn sm" data-h-del="${h.i}" aria-label="Remove hours">${Icon('x', { size: 16 })}</button></div>`).join('') || '<span class="muted small">Closed / not published</span>'}
        <div><button type="button" class="link-btn" data-h-add="${day}">＋ add hours</button></div></div></div>`;
    }).join('');
  },

  renderExceptions() {
    const A = Admin, esc = A.esc;
    A.$('excRows').innerHTML = this.exceptions.map((e, i) => `
      <div class="inline-row exc-row">
        <input type="date" class="field" data-e="${i}" data-k="start_date" value="${esc(e.start_date)}" aria-label="Start date" />
        <input type="date" class="field" data-e="${i}" data-k="end_date" value="${esc(e.end_date)}" aria-label="End date" />
        <label class="inline small"><input type="checkbox" data-e="${i}" data-k="closed" ${e.closed ? 'checked' : ''} /> Closed</label>
        <input type="time" class="field" data-e="${i}" data-k="opens" value="${esc(e.opens)}" ${e.closed ? 'disabled' : ''} aria-label="Special opening time" />
        <input type="time" class="field" data-e="${i}" data-k="closes" value="${esc(e.closes)}" ${e.closed ? 'disabled' : ''} aria-label="Special closing time" />
        <input class="field" data-e="${i}" data-k="description" value="${esc(e.description)}" placeholder="e.g. Christmas Day" maxlength="200" aria-label="Description" />
        <button type="button" class="icon-btn sm" data-e-del="${i}" aria-label="Remove exception">${Icon('x', { size: 16 })}</button>
      </div>`).join('') || '<p class="muted small">No holiday closures or special schedules.</p>';
  },

  renderServices() {
    const A = Admin, esc = A.esc, L = A.lookups;
    const svc = id => L.services.find(s => s.id === id) || { name: `#${id}` };
    A.$('serviceRows').innerHTML = this.services.length ? `
      <div class="inline-row svc-row small muted"><span>Service</span><span>Availability</span><span>Verification</span><span>Schedule</span><span>Notes</span><span>Verified on</span><span></span></div>` +
      this.services.map((s, i) => `
      <div class="inline-row svc-row">
        <strong>${Icon(svc(s.service_id).icon || 'activity', { size: 16 })} ${esc(svc(s.service_id).name)}</strong>
        <select class="field" data-s="${i}" data-k="status" aria-label="Availability">${A.pairOptions(A.AVAILABILITY, s.status)}</select>
        <select class="field" data-s="${i}" data-k="verification_status" aria-label="Verification">${A.pairOptions(A.VERIFICATION.filter(x => A.user.isSuper || x[0] !== 'requires_correction' || s.verification_status === 'requires_correction'), s.verification_status)}</select>
        <input class="field" data-s="${i}" data-k="schedule" value="${esc(s.schedule)}" placeholder="e.g. Mon–Fri 8 AM–12 NN" aria-label="Schedule" />
        <input class="field" data-s="${i}" data-k="notes" value="${esc(s.notes)}" placeholder="Notes" aria-label="Notes" />
        <input type="date" class="field" data-s="${i}" data-k="last_verified_at" value="${esc(s.last_verified_at || '')}" max="${A.todayIso()}" aria-label="Verified on" />
        <button type="button" class="icon-btn sm" data-s-del="${i}" aria-label="Remove service">${Icon('x', { size: 16 })}</button>
      </div>`).join('') : '<p class="muted small">No services assigned yet.</p>';
    const taken = new Set(this.services.map(s => s.service_id));
    A.$('svcAdd').innerHTML = '<option value="">— choose a service —</option>' + L['service-categories'].map(sc => {
      const opts = L.services.filter(s => s.service_category_id === sc.id && !taken.has(s.id) && s.service_status === 'active');
      return opts.length ? `<optgroup label="${esc(sc.name)}">${opts.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</optgroup>` : '';
    }).join('');
  },

  /* =========================================================
     MAP + COORDINATE METHODS
     ========================================================= */
  initMap() {
    if (this.map) { this.map.remove(); this.map = null; this.marker = null; }
    const f = this.f;
    this.map = L.map('edMap', { center: CONFIG.center, zoom: 13, maxBounds: CONFIG.maxBounds, minZoom: 11, maxZoom: 19 });
    this.tiles = GeoTools.tiles(this.map);
    if (f && f.location) { this.setMarker([f.location.lat, f.location.lng]); this.map.setView([f.location.lat, f.location.lng], 18); }
    if (this.canEdit) this.map.on('click', e => this.placeAt(e.latlng.lat, e.latlng.lng, 'map_selection'));
    GeoTools.boundary(this.map).then(b => { if (b && this.map && !(f && f.location)) this.map.fitBounds(b.getBounds()); });
    setTimeout(() => this.map && this.map.invalidateSize(), 200);
    this._themeHandler = this._themeHandler || (() => { if (this.map && document.body.contains(this.map.getContainer())) { this.map.removeLayer(this.tiles); this.tiles = GeoTools.tiles(this.map); } });
    document.removeEventListener('themechange', this._themeHandler);
    document.addEventListener('themechange', this._themeHandler);
  },

  setMarker(ll) {
    if (!this.marker) {
      this.marker = L.marker(ll, { draggable: this.canEdit, title: 'Facility location (drag to adjust)', autoPan: true, keyboard: true }).addTo(this.map);
      this.marker.on('dragend', () => { const p = this.marker.getLatLng(); this.placeAt(p.lat, p.lng, 'map_selection', false); });
    } else this.marker.setLatLng(ll);
  },

  /** Remembers how precise typed/pasted values were (decimal places → approximate metres at Lipa's latitude) */
  precisionFrom(latS, lngS) {
    const dec = s => ((String(s).split('.')[1] || '').match(/^\d*/) || [''])[0].length;
    const d = Math.min(dec(latS), dec(lngS));
    const metres = { 0: '110 km', 1: '11 km', 2: '1.1 km', 3: '110 m', 4: '11 m' }[d];
    this._precision = metres ? `Only ${d} decimal place${d === 1 ? '' : 's'} entered (precise to about ${metres}). Use at least 6 decimal places for an exact building location.` : null;
  },

  /** Single entry point for every coordinate method */
  placeAt(lat, lng, source, recenter = true, accuracy = null) {
    const A = Admin;
    if (!['manual_entry', 'pasted'].includes(source)) this._precision = null;
    const r6 = n => Math.round(Number(n) * 1e6) / 1e6;
    lat = r6(lat); lng = r6(lng);
    // only draw plausible points; the validator explains anything else (e.g. swapped values)
    if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
      this.setMarker([lat, lng]);
      if (recenter) this.map.setView([lat, lng], Math.max(this.map.getZoom(), 18));
    }
    A.$('ed_lat').value = lat.toFixed(6);
    A.$('ed_lng').value = lng.toFixed(6);
    if (source) A.$('ed_csrc').value = source;
    A.$('ed_acc').value = source === 'gps_capture' && accuracy !== null ? accuracy : (source === 'gps_capture' ? A.$('ed_acc').value : '');
    // a moved point needs (re-)verification
    const st = A.$('ed_locstat');
    const moved = !this.f || !this.f.location || this.f.location.lat !== lat || this.f.location.lng !== lng;
    if (st && moved && ['verified', 'requires_correction'].includes(st.value)) st.value = 'pending_verification';
    this.updateConfirmBox();
    this.dirty = true;
    this.validateCoords(true);
  },

  updateConfirmBox() {
    const box = Admin.$('confirmBox');
    if (!box) return;
    const st = Admin.$('ed_locstat');
    const moved = !this.f || !this.f.location || this.f.locationMeta.status !== 'verified'
      || Number(Admin.$('ed_lat').value) !== this.f.location.lat || Number(Admin.$('ed_lng').value) !== this.f.location.lng;
    box.style.display = st.value === 'verified' && moved ? '' : 'none';
  },

  async validateCoords(withDuplicates) {
    const A = Admin, esc = A.esc, msg = A.$('locMsg');
    const lat = A.$('ed_lat').value.trim(), lng = A.$('ed_lng').value.trim();
    clearTimeout(this._vt);
    if (!lat && !lng) { msg.innerHTML = '<span class="muted">No coordinates yet. Drafts can be saved without them.</span>'; return; }
    if (!lat || !lng) { msg.innerHTML = '<span class="row-error">' + Icon('triangle-alert', { size: 16 }) + ' Enter both latitude and longitude.</span>'; return; }
    this._vt = setTimeout(async () => {
      try {
        const r = await A.post('/gis/validate', { latitude: lat, longitude: lng, exclude_id: this.id || undefined, name: withDuplicates ? A.$('ed_name').value : undefined });
        if (!r.valid) {
          msg.innerHTML = `<span class="row-error">${Icon('triangle-alert', { size: 16 })} ${esc(r.reason)}</span>${r.suggestion ? ` <button type="button" class="btn btn-ghost" id="swapBtn">Swap to ${r.suggestion.latitude}, ${r.suggestion.longitude}</button>` : ''}`;
          const sw = A.$('swapBtn');
          if (sw) sw.onclick = () => this.placeAt(r.suggestion.latitude, r.suggestion.longitude, A.$('ed_csrc').value || 'manual_entry');
          return;
        }
        const parts = [r.inside ? `${Icon('circle-check', { size: 16 })} Inside the Lipa City boundary` : `${Icon('triangle-alert', { size: 16 })} ${esc(r.warning || 'Just outside the city boundary.')}`];
        if (r.barangay) {
          parts.push(`within <strong>${esc(r.barangay.name)}</strong>`);
          const sel = A.$('ed_brgy');
          // fill the barangay from the map unless an administrator chose it by hand
          if (!sel.value || this._autoBrgy) { sel.value = r.barangay.id; this._autoBrgy = true; }
          else if (sel.value !== String(r.barangay.id)) parts.push(`<button type="button" class="link-btn" id="useBrgy">Set barangay to ${esc(r.barangay.name)}</button>`);
        } else parts.push('<span class="muted">no barangay boundary here: choose the barangay manually</span>');
        let html = `<p>${parts.join(' · ')}</p>`;
        if (this._precision) html += `<p class="row-warn">${Icon('triangle-alert', { size: 16 })} ${esc(this._precision)}</p>`;
        if (r.overlaps.length) html += `<p class="row-warn">Other facilities within ${esc(String(Math.max(...r.overlaps.map(o => o.meters))))} m: ${r.overlaps.map(o => `<a href="#/facilities/${o.id}" target="_blank">${esc(o.name)}</a> (${o.meters} m${o.sharedConfirmed ? ', shared building confirmed' : ''})`).join(', ')}. Check that the pin is on the right building, or confirm the shared building.</p>`;
        if (r.duplicates && r.duplicates.length) html += `<p class="row-warn">Possible duplicates: ${r.duplicates.map(d => `<a href="#/facilities/${d.id}" target="_blank">${esc(d.name)}</a> (${esc(d.reason)})`).join(', ')}</p>`;
        msg.innerHTML = html;
        const ub = A.$('useBrgy');
        if (ub) ub.onclick = () => { A.$('ed_brgy').value = r.barangay.id; this._autoBrgy = true; ub.remove(); this.dirty = true; };
      } catch (e) { msg.textContent = e.message; }
    }, 250);
  },

  async checkDuplicates() {
    const A = Admin;
    const name = A.$('ed_name').value.trim();
    if (name.length < 3) { A.$('dupBox').innerHTML = ''; return; }
    try {
      const r = await A.post('/facilities/check-duplicates', {
        name, latitude: A.$('ed_lat').value || null, longitude: A.$('ed_lng').value || null, barangay_id: A.$('ed_brgy').value || null, exclude_id: this.id || undefined
      });
      A.$('dupBox').innerHTML = r.duplicates.length ? `<div class="notice"><strong>Possible duplicates:</strong><ul class="list-plain">${r.duplicates.map(d =>
        `<li><a href="#/facilities/${d.id}" target="_blank">${A.esc(d.name)}</a><span class="muted small">${A.esc(d.code)} · ${A.esc(d.reason)}</span></li>`).join('')}</ul></div>` : '';
    } catch { /* non-blocking */ }
  },

  /* =========================================================
     EVENTS
     ========================================================= */
  bind() {
    const A = Admin;
    const form = A.$('edForm');
    form.addEventListener('input', () => { this.dirty = true; });
    form.addEventListener('change', () => { this.dirty = true; });
    A.$('ed_name').addEventListener('blur', () => this.checkDuplicates());
    this._autoBrgy = false;
    A.$('ed_brgy').addEventListener('change', () => { this._autoBrgy = false; });

    // coordinate methods
    const typed = () => {
      const latS = A.$('ed_lat').value.trim(), lngS = A.$('ed_lng').value.trim();
      const lat = Number(latS), lng = Number(lngS);
      if (latS && lngS && Number.isFinite(lat) && Number.isFinite(lng)) {
        this.precisionFrom(latS, lngS);
        this.placeAt(lat, lng, 'manual_entry');
      } else { this.dirty = true; this._precision = null; this.validateCoords(false); }
    };
    A.$('ed_lat').addEventListener('change', typed);
    A.$('ed_lng').addEventListener('change', typed);
    // pasting "lat, lng" into either box splits it automatically
    ['ed_lat', 'ed_lng'].forEach(id => A.$(id).addEventListener('paste', e => {
      const text = (e.clipboardData || window.clipboardData).getData('text');
      const p = GeoTools.parsePair(text);
      if (p && /[,\s]/.test(text.trim())) { e.preventDefault(); this.precisionFrom(p.raw[0], p.raw[1]); this.placeAt(p.latitude, p.longitude, 'pasted'); }
    }));
    const applyPaste = () => {
      const p = GeoTools.parsePair(A.$('toolPaste').value);
      if (!p) return A.toast('Coordinates must look like "13.941234, 121.162345".');
      this.precisionFrom(p.raw[0], p.raw[1]);
      this.placeAt(p.latitude, p.longitude, 'pasted');
      A.$('toolPaste').value = '';
    };
    A.$('toolPasteBtn').onclick = applyPaste;
    A.$('toolPaste').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); applyPaste(); } });
    A.$('toolSearch').onclick = () => GeoTools.searchDialog([A.$('ed_name').value, A.$('ed_street').value].filter(Boolean).join(', '),
      r => { this.placeAt(r.latitude, r.longitude, 'geocoding'); A.toast('Suggested location placed. Zoom in and drag the marker onto the actual building.'); });
    A.$('toolGps').onclick = async () => {
      A.$('toolGps').disabled = true;
      A.toast('Reading the device location…');
      try {
        const g = await GeoTools.gps();
        this.placeAt(g.latitude, g.longitude, 'gps_capture', true, g.accuracy);
        A.toast(`GPS location captured (accuracy ±${g.accuracy} m).${g.accuracy > 30 ? ' Accuracy is low: adjust the marker if needed.' : ''}`);
      } catch (e) { A.toast(e.message); }
      A.$('toolGps').disabled = false;
    };
    A.$('toolClear').onclick = async () => {
      if (!(await A.confirm('Remove the coordinates? A facility without coordinates must stay in draft and is not shown on the public map.', { danger: true, ok: 'Remove' }))) return;
      if (this.marker) { this.map.removeLayer(this.marker); this.marker = null; }
      A.$('ed_lat').value = ''; A.$('ed_lng').value = ''; A.$('ed_csrc').value = ''; A.$('ed_acc').value = '';
      this.dirty = true;
      this.validateCoords(false);
    };
    if (A.$('ed_locstat')) A.$('ed_locstat').addEventListener('change', () => this.updateConfirmBox());

    // contacts
    A.$('addContact').onclick = () => { this.contacts.push({ type: 'landline', value: '', label: '', is_primary: !this.contacts.length, source_id: '' }); this.renderContacts(); };
    A.$('contactRows').addEventListener('input', e => {
      const i = e.target.dataset.c; if (i === undefined) return;
      const k = e.target.dataset.k;
      if (k === 'is_primary') this.contacts.forEach((c, j) => { c.is_primary = String(j) === i; });
      else this.contacts[i][k] = e.target.value;
      if (k === 'type') this.renderContacts();
    });
    A.$('contactRows').addEventListener('click', e => { const d = e.target.closest('[data-c-del]'); if (d) { this.contacts.splice(Number(d.dataset.cDel), 1); this.renderContacts(); this.dirty = true; } });

    // hours
    A.$('ed_24').onchange = () => this.renderHours();
    A.$('hoursGrid').addEventListener('input', e => { const i = e.target.dataset.h; if (i !== undefined) this.hours[i][e.target.dataset.k] = e.target.value; });
    A.$('hoursGrid').addEventListener('click', e => {
      const add = e.target.closest('[data-h-add]'), del = e.target.closest('[data-h-del]');
      if (add) {
        // a second interval on the same day (e.g. after a lunch break) starts where the last one ends
        const day = Number(add.dataset.hAdd);
        const last = this.hours.filter(h => h.day === day).pop();
        this.hours.push(last ? { day, opens: last.closes || '', closes: '', notes: '' } : { day, opens: '08:00', closes: '17:00', notes: '' });
        this.renderHours(); this.dirty = true;
      }
      if (del) { this.hours.splice(Number(del.dataset.hDel), 1); this.renderHours(); this.dirty = true; }
    });
    A.$('copyMon').onclick = () => {
      const mon = this.hours.filter(h => h.day === 1);
      if (!mon.length) return A.toast('Enter Monday\'s hours first.');
      this.hours = this.hours.filter(h => ![2, 3, 4, 5].includes(h.day));
      [2, 3, 4, 5].forEach(d => mon.forEach(h => this.hours.push({ ...h, day: d })));
      this.renderHours(); this.dirty = true;
    };
    A.$('clearHours').onclick = () => { this.hours = []; this.renderHours(); this.dirty = true; };

    // schedule exceptions
    A.$('addExc').onclick = () => { const d = A.todayIso(); this.exceptions.push({ start_date: d, end_date: d, closed: true, opens: '', closes: '', description: '' }); this.renderExceptions(); this.dirty = true; };
    A.$('excRows').addEventListener('input', e => {
      const i = e.target.dataset.e; if (i === undefined) return;
      const k = e.target.dataset.k;
      this.exceptions[i][k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
      if (k === 'closed') this.renderExceptions();
    });
    A.$('excRows').addEventListener('click', e => { const d = e.target.closest('[data-e-del]'); if (d) { this.exceptions.splice(Number(d.dataset.eDel), 1); this.renderExceptions(); this.dirty = true; } });

    // services
    A.$('svcAddBtn').onclick = () => {
      const id = Number(A.$('svcAdd').value);
      if (!id) return;
      this.services.push({ service_id: id, status: 'pending_verification', verification_status: 'pending_verification', schedule: '', notes: '', source_id: '', last_verified_at: '' });
      this.renderServices(); this.dirty = true;
    };
    A.$('serviceRows').addEventListener('input', e => {
      const i = e.target.dataset.s; if (i === undefined) return;
      const s = this.services[i];
      s[e.target.dataset.k] = e.target.value;
      if (e.target.dataset.k === 'status' && e.target.value === 'pending_verification') s.verification_status = 'pending_verification';
      if (e.target.dataset.k === 'verification_status' && e.target.value === 'verified') {
        if (s.status === 'pending_verification') { A.toast('Choose the availability first; "Pending verification" cannot be verified.'); s.verification_status = 'pending_verification'; }
        else if (!s.last_verified_at) s.last_verified_at = A.todayIso();
      }
      if (['status', 'verification_status'].includes(e.target.dataset.k)) this.renderServices();
    });
    A.$('serviceRows').addEventListener('click', e => { const d = e.target.closest('[data-s-del]'); if (d) { this.services.splice(Number(d.dataset.sDel), 1); this.renderServices(); this.dirty = true; } });

    A.$('edPreview').onclick = () => this.preview();
    form.onsubmit = e => { e.preventDefault(); this.save(false); };
  },

  collect() {
    const A = Admin;
    const v = A.formValues(A.$('edForm'));
    v.is_24_hours = A.$('ed_24').checked;
    // only Super Administrators set the coordinate verification status; the server decides for everyone else
    if (A.user.isSuper && A.$('ed_locstat')) v.location_status = A.$('ed_locstat').value;
    else delete v.location_status;
    v.alternate_names = (v.alternate_names || '').split(',').map(s => s.trim()).filter(Boolean);
    v.additional_category_ids = [...document.querySelectorAll('[data-extra-cat]:checked')].map(i => Number(i.dataset.extraCat)).filter(id => String(id) !== String(v.primary_category_id));
    v.contacts = this.contacts.filter(c => c.value.trim()).map(c => ({ ...c, source_id: c.source_id || null }));
    v.hours = v.is_24_hours ? [] : this.hours.map(h => ({ day: h.day, opens: h.opens, closes: h.closes, notes: h.notes }));
    v.schedule_exceptions = this.exceptions.filter(e => e.description.trim() || e.start_date).map(e => ({ ...e, opens: e.closed ? null : e.opens, closes: e.closed ? null : e.closes }));
    v.services = this.services.map(s => ({ ...s, source_id: s.source_id || null, last_verified_at: s.last_verified_at || null }));
    if (!v.latitude || !v.longitude) { v.latitude = null; v.longitude = null; }
    delete v.primaryContact;
    return v;
  },

  async save(ignoreDuplicates) {
    const A = Admin;
    const body = { ...this.collect(), ignore_duplicates: ignoreDuplicates };
    A.$('saveMsg').textContent = 'Saving…';
    try {
      const saved = this.id ? await A.put(`/facilities/${this.id}`, body) : await A.post('/facilities', body);
      this.dirty = false;
      A.$('saveMsg').textContent = '';
      const notices = saved.notices || [];
      A.toast(notices[0] || 'Saved.');
      if (notices.length > 1 || notices.some(n => /unpublished|re-verification|Pending verification|draft/i.test(n))) {
        A.modal(`<h2>Saved</h2><ul class="list-plain">${notices.map(n => `<li>${A.esc(n)}</li>`).join('')}</ul><div class="modal-actions"><button class="btn btn-primary" data-close>OK</button></div>`);
      }
      if (!this.id) location.hash = `#/facilities/${saved.id}`; else this.open(this.id);
    } catch (e) {
      A.$('saveMsg').textContent = '';
      if (e.status === 409 && e.details && e.details.duplicates) {
        const m = A.modal(`<h2>Possible duplicate records</h2><p>${A.esc(e.message)}</p>
          <ul class="list-plain">${e.details.duplicates.map(d => `<li><a href="#/facilities/${d.id}" target="_blank">${A.esc(d.name)}</a><span class="muted small">${A.esc(d.code)} · ${A.esc(d.reason)}</span></li>`).join('')}</ul>
          <div class="modal-actions"><button class="btn btn-ghost" data-close>Go back</button><button class="btn btn-primary" data-ok>It is a different facility — save</button></div>`);
        m.el.querySelector('[data-ok]').onclick = () => { m.close(); this.save(true); };
      } else {
        A.modal(`<h2>Could not save</h2><p class="form-error">${A.esc(e.message)}</p><div class="modal-actions"><button class="btn btn-primary" data-close>OK</button></div>`);
      }
    }
  },

  /** Shows the facility as the public detail panel would (only verified, public service statuses) */
  preview() {
    const A = Admin, L = A.lookups, v = this.collect();
    const cat = L['facility-categories'].find(c => String(c.id) === String(v.primary_category_id)) || { name: 'Category not set', icon: 'map-pin', color: '#687076' };
    const own = L['ownership-types'].find(o => String(o.id) === String(v.ownership_type_id));
    const brgy = L.barangays.find(b => String(b.id) === String(v.barangay_id));
    const distId = v.district_id || (brgy && brgy.district_id);
    const dist = L.districts.find(d => String(d.id) === String(distId));
    const src = L.sources.find(s => String(s.id) === String(v.primary_source_id));
    const publicStatuses = ['offered', 'scheduled', 'temporarily_unavailable', 'referral_only'];
    const sc = id => L['service-categories'].find(c => c.id === id) || {};
    const first = types => (v.contacts.find(c => types.includes(c.type)) || {}).value || null;
    const shown = v.services.filter(s => publicStatuses.includes(s.status) && s.verification_status === 'verified');
    const pf = {
      code: this.f ? this.f.code : 'LHC-NEW', name: v.name || '(no name yet)',
      category: { name: cat.name, icon: cat.icon, color: cat.color },
      additionalCategories: L['facility-categories'].filter(c => v.additional_category_ids.includes(c.id)).map(c => ({ name: c.name })),
      ownership: own ? { name: own.name } : null, managingInstitution: v.managing_institution, description: v.description,
      address: { full: [v.address_line, brgy && brgy.name, v.city || 'Lipa City', v.province || 'Batangas'].filter(Boolean).join(', '), district: dist ? { name: dist.name } : null },
      location: v.latitude ? { lat: Number(v.latitude), lng: Number(v.longitude) } : null,
      contacts: v.contacts.map(c => ({ type: c.type, value: c.value, label: c.label })), website: first(['website']), social: first(['facebook', 'other_social']),
      is24Hours: v.is_24_hours, hours: v.hours.map(h => ({ ...h, closed: false })), hoursNotes: v.hours_notes,
      scheduleExceptions: v.schedule_exceptions.map(e => ({ startDate: e.start_date, endDate: e.end_date || e.start_date, closed: e.closed, opens: e.opens, closes: e.closes, description: e.description })),
      services: shown.map(s => {
        const m = L.services.find(x => x.id === Number(s.service_id)) || {};
        return { name: m.name, icon: m.icon, categoryName: sc(m.service_category_id).name, status: s.status, schedule: s.schedule, notes: s.notes, lastVerifiedAt: s.last_verified_at };
      }),
      serviceAvailabilityNotes: v.service_availability_notes, accessRestrictions: v.access_restrictions, operationalStatus: v.operational_status,
      images: this.f ? this.f.images : [], source: src ? { name: src.name, url: src.url } : null,
      lastVerifiedAt: this.f ? this.f.lastVerifiedAt : null, updatedAt: new Date().toISOString(), updatedByLabel: 'Authorized administrator'
    };
    const hidden = v.services.length - shown.length;
    A.modal(`<h2>Public preview</h2>
      <p class="muted small">How residents will see this record once it is published.${hidden ? ` ${hidden} service(s) that are unverified, pending, or not offered are hidden.` : ''}${v.location_status !== 'verified' ? ' The record cannot be published until its location is verified.' : ''}</p>
      <div class="preview-wrap"><aside id="detailPanel" class="detail"><div id="detailBody"></div></aside></div>`, { size: 'lg' });
    UI.openDetail(pf, null, 180);
    document.querySelectorAll('.preview-wrap [data-action], .preview-wrap a.btn').forEach(b => { b.setAttribute('tabindex', '-1'); b.style.pointerEvents = 'none'; b.setAttribute('aria-disabled', 'true'); });
  }
};
