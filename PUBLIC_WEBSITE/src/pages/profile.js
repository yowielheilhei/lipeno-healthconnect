/* profile.js — account profile and saved facilities */
(async () => {
  const page = document.body.dataset.page;
  if (!(await Site.initPage({ requireUser: true }))) return;
  const $ = Site.$, esc = Site.esc;
  Site.bindPasswordToggles();

  /* ---------- saved facilities ---------- */
  if (page === 'saved') {
    const render = async () => {
      await Site.loadFavorites();
      const list = Site.favoriteList || [];
      if (!list.length) {
        $('savedList').innerHTML = '<div class="box"><p>You have no saved facilities yet.</p><p class="muted small">Open a facility on the map or in the directory and choose <strong>Save</strong>.</p><a class="btn btn-primary" href="/map.html">Open the map</a> <a class="btn btn-ghost" href="/directory.html">Browse facilities</a></div>';
        $('savedMap').classList.add('hidden');
        return;
      }
      $('savedList').innerHTML = list.map(f => `
        <article class="result-card">
          <span class="card-icon" style="background:${esc(f.category.color)}" aria-hidden="true">${Icon(f.category.icon, { size: 20 })}</span>
          <div>
            <h3><a href="/facility.html?code=${encodeURIComponent(f.code)}">${esc(f.name)}</a></h3>
            <p class="muted">${esc(f.category.name)}${f.ownership ? ' · ' + esc(f.ownership) : ''}${f.barangay ? ' · ' + esc(f.barangay) : ''}</p>
            <p class="muted small">Saved ${Utils.formatDate(f.savedAt)}${f.operationalStatus === 'temporarily_closed' ? ' · <span class="pill closed">Temporarily closed</span>' : ''}</p>
          </div>
          <div class="result-actions">
            <a class="btn btn-ghost" href="/facility.html?code=${encodeURIComponent(f.code)}">Details</a>
            <a class="btn btn-ghost" href="/map.html#facility=${encodeURIComponent(f.code)}">Map</a>
            <button class="btn btn-ghost" data-remove="${esc(f.code)}">Remove</button>
          </div>
        </article>`).join('');
      const pts = list.filter(f => f.location);
      if (pts.length && window.L) {
        $('savedMap').classList.remove('hidden');
        if (!render.map) {
          render.map = L.map('savedMap', { scrollWheelZoom: false });
          L.tileLayer(CONFIG.tiles.standard.url, { attribution: CONFIG.tiles.standard.attr, maxZoom: 19, className: document.documentElement.dataset.theme === 'dark' ? 'dark-tiles' : '' }).addTo(render.map);
          render.layer = L.layerGroup().addTo(render.map);
        }
        render.layer.clearLayers();
        pts.forEach(f => L.marker([f.location.lat, f.location.lng], { title: f.name }).bindPopup(`<a href="/facility.html?code=${encodeURIComponent(f.code)}">${esc(f.name)}</a>`).addTo(render.layer));
        render.map.fitBounds(L.latLngBounds(pts.map(f => [f.location.lat, f.location.lng])), { padding: [30, 30], maxZoom: 16 });
      }
    };
    $('savedList').addEventListener('click', async e => {
      const b = e.target.closest('[data-remove]');
      if (!b) return;
      try { await Site.toggleSaved(b.dataset.remove); await render(); } catch (err) { Site.toast(err.message); }
    });
    await render();
    return;
  }

  /* ---------- profile ---------- */
  let me, meta;
  const load = async () => { me = (await Site.api('GET', '/api/auth/me')).user; };
  try {
    [meta] = await Promise.all([Site.api('GET', '/api/public/meta'), load()]);
  } catch (err) { $('overviewBody').innerHTML = `<p class="form-status error">${esc(err.message)}</p>`; return; }

  $('barangay_id').insertAdjacentHTML('beforeend', meta.barangays.map(b => `<option value="${b.id}">${esc(b.name)}</option>`).join(''));
  const roleNames = { super_admin: 'Super Administrator', healthcare_admin: 'Administrator', registered_user: 'Regular User' };

  const renderOverview = () => {
    $('overviewBody').innerHTML = `
      <dl class="kv-list">
        <dt>Name</dt><dd>${esc(me.fullName)}</dd>
        <dt>Email</dt><dd>${esc(me.email)}${me.pendingEmail ? ` <span class="pill limited">change to ${esc(me.pendingEmail)} pending confirmation</span>` : ''}</dd>
        <dt>Barangay</dt><dd>${me.barangay ? esc(me.barangay.name) : '<span class="na">Not provided</span>'}</dd>
        <dt>Account type</dt><dd>${me.roles.map(r => esc(roleNames[r] || r)).join(', ')}</dd>
        <dt>Member since</dt><dd>${Utils.formatDate(me.createdAt)}</dd>
        <dt>Saved facilities</dt><dd><a href="/saved.html">${me.favoritesCount}</a></dd>
      </dl>
      ${me.isAdmin ? `<p style="margin-top:12px"><a class="btn btn-primary" href="${esc(Site.adminHref())}">Open the admin dashboard</a></p>` : ''}
      <p class="muted small" style="margin-top:12px">We store only your name, email address, optional barangay, saved facilities, and security logs. See the <a href="/privacy.html">Privacy Policy</a>.</p>`;
    $('first_name').value = me.firstName || '';
    $('last_name').value = me.lastName === '-' ? '' : (me.lastName || '');
    $('barangay_id').value = me.barangay ? me.barangay.id : '';
    $('emailInfo').textContent = `Current sign-in email: ${me.email}`;
  };
  renderOverview();
  Site.bindStrength($('new_password'), $('strength'));

  $('profileForm').onsubmit = async e => {
    e.preventDefault();
    const v = Site.formValues(e.target);
    try { const r = await Site.api('PUT', '/api/auth/profile', { ...v, barangay_id: v.barangay_id || null }); Site.status($('profileStatus'), r.message, true); await load(); renderOverview(); }
    catch (err) { Site.status($('profileStatus'), err.message); }
  };
  $('emailForm').onsubmit = async e => {
    e.preventDefault();
    try { const r = await Site.api('POST', '/api/auth/change-email', Site.formValues(e.target)); Site.status($('emailStatus'), r.message, true); e.target.reset(); await load(); renderOverview(); }
    catch (err) { Site.status($('emailStatus'), err.message); }
  };
  $('passwordForm').onsubmit = async e => {
    e.preventDefault();
    const v = Site.formValues(e.target);
    if (v.new_password !== v.confirm) return Site.status($('passwordStatus'), 'The new passwords do not match.');
    try { const r = await Site.api('POST', '/api/auth/change-password', v); Site.status($('passwordStatus'), r.message, true); e.target.reset(); }
    catch (err) { Site.status($('passwordStatus'), err.message); }
  };

  /* administrative access request */
  const renderAccess = async () => {
    if (me.isAdmin) {
      $('accessBody').innerHTML = `<p>Your account has administrative access${me.assignedFacilities.length ? ` for: ${me.assignedFacilities.map(f => esc(f.name)).join(', ')}` : ''}.</p><a class="btn btn-ghost" href="${esc(Site.adminHref())}">Open the dashboard</a>`;
      return;
    }
    const { items } = await Site.api('GET', '/api/auth/access-requests');
    const pending = items.find(i => i.status === 'pending');
    $('accessBody').innerHTML = `
      <p class="muted">For authorized staff of the Lipa City Health Office or of a healthcare facility who need to keep facility information up to date. A Super Administrator reviews every request.</p>
      ${items.map(i => `<div class="req-item"><strong>${esc(i.organization)}</strong> · ${esc(i.position_title)} · <span class="status ${i.status === 'approved' ? 'published' : i.status === 'pending' ? 'pending_verification' : ''}">${esc(i.status)}</span>
        <br><span class="muted small">Requested ${Utils.formatDate(i.created_at)}${i.review_notes ? ` · Note: ${esc(i.review_notes)}` : ''}</span>
        ${i.status === 'pending' ? ` <button class="link-btn" data-cancel="${i.id}">Cancel request</button>` : ''}</div>`).join('')}
      ${pending ? '' : `<form id="accessForm" novalidate style="margin-top:12px">
        <div class="form-row">
          <div><label class="field-label" for="organization">Office or organization</label><input class="field" id="organization" name="organization" maxlength="160" required placeholder="e.g. Lipa City Health Office" /></div>
          <div><label class="field-label" for="position_title">Position</label><input class="field" id="position_title" name="position_title" maxlength="120" required /></div>
        </div>
        <div class="form-row">
          <div><label class="field-label" for="facility_name">Facility you represent <span class="muted">(optional)</span></label><input class="field" id="facility_name" name="facility_name" maxlength="200" /></div>
          <div><label class="field-label" for="facility_code">Facility ID <span class="muted">(optional, e.g. LHC-00012)</span></label><input class="field" id="facility_code" name="facility_code" maxlength="20" pattern="LHC-[0-9]+" /></div>
        </div>
        <label class="field-label" for="reason">Why do you need access?</label>
        <textarea class="field" id="reason" name="reason" rows="3" maxlength="1000" required style="height:auto;padding:8px 10px"></textarea>
        <p class="form-status" id="accessStatus" role="alert"></p>
        <button class="btn btn-primary" type="submit">Send request</button></form>`}`;
    const f = $('accessForm');
    if (f) f.onsubmit = async e => {
      e.preventDefault();
      const v = Site.formValues(e.target);
      if (!v.facility_code) delete v.facility_code;
      try { const r = await Site.api('POST', '/api/auth/access-requests', v); Site.toast(r.message); await renderAccess(); }
      catch (err) { Site.status($('accessStatus'), err.message); }
    };
    $('accessBody').querySelectorAll('[data-cancel]').forEach(b => b.onclick = async () => {
      try { await Site.api('POST', `/api/auth/access-requests/${b.dataset.cancel}/cancel`, {}); await renderAccess(); } catch (err) { Site.toast(err.message); }
    });
  };
  await renderAccess();

  /* delete account */
  if (me.isAdmin) {
    $('deleteBody').innerHTML = '<p class="muted">Administrator accounts cannot be deleted here. A Super Administrator archives administrator accounts so that the audit trail stays complete.</p>';
  } else {
    $('deleteForm').onsubmit = async e => {
      e.preventDefault();
      const v = Site.formValues(e.target);
      if (v.confirm !== 'DELETE') return Site.status($('deleteStatus'), 'Type DELETE in capital letters to confirm.');
      try {
        await Site.api('DELETE', '/api/auth/account', v);
        document.querySelector('main').innerHTML = `<div class="auth-wrap"><div class="form-card success-panel"><div class="big-icon" aria-hidden="true">${Icon('circle-check', { size: 44 })}</div><h1>Account deleted</h1><p>Your account and personal data were deleted.</p><a class="btn btn-primary" href="/">Back to the home page</a></div></div>`;
      } catch (err) { Site.status($('deleteStatus'), err.message); }
    };
  }

  // highlight the section in view
  const links = [...document.querySelectorAll('.profile-nav a[href^="#"]')];
  const onScroll = () => {
    let current = links[0];
    for (const a of links) { const s = document.querySelector(a.getAttribute('href')); if (s && s.getBoundingClientRect().top < 140) current = a; }
    links.forEach(a => a.classList.toggle('active', a === current));
  };
  document.addEventListener('scroll', onScroll, { passive: true });
})();
