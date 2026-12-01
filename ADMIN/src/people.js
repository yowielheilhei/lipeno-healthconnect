/* ============================================================
   people.js — registered users, administrators (create, invite,
   roles, facility assignments), administrative access requests,
   system settings. Super Administrator only.
   ============================================================ */
const People = {
  STATUS: { pending_verification: 'Email not verified', active: 'Active', suspended: 'Deactivated', invited: 'Invitation sent' },

  statusBadge(s) {
    const cls = { active: 'published', pending_verification: 'pending_verification', suspended: 'requires_update', invited: 'verified' }[s] || '';
    return `<span class="status ${cls}">${Admin.esc(People.STATUS[s] || s)}</span>`;
  },
  guard() { if (!Admin.user.isSuper) { location.hash = '#/dashboard'; return false; } return true; },

  /* =========================================================
     REGISTERED USERS
     ========================================================= */
  async users(query = '') {
    const A = Admin, esc = A.esc;
    if (!People.guard()) return;
    const params = new URLSearchParams(query.replace(/^\?/, ''));
    const p = k => params.get(k) || '';
    // "resident" = accounts without an administrative role; otherwise filter by one role
    const api = new URLSearchParams();
    ['q', 'status', 'page'].forEach(k => { if (p(k)) api.set(k, p(k)); });
    if (p('role') === 'resident') api.set('type', 'registered');
    else if (p('role')) api.set('role', p('role'));
    if (p('archived') === '1') api.set('archived', '1');
    const data = await A.get(`/users?${api}`);
    const ROLE_FILTER = [['', 'All roles'], ['resident', 'Residents only'], ['healthcare_admin', 'Administrator'], ['super_admin', 'Super Administrator']];
    const roleNames = u => u.roles.filter(r => r !== 'registered_user' || u.roles.length === 1).map(r => esc(A.ROLE_NAMES[r] || r)).join(', ');
    const isAdminRow = u => u.roles.some(r => r === 'super_admin' || r === 'healthcare_admin');
    const fullName = u => [u.first_name, u.last_name === '-' ? '' : u.last_name].filter(Boolean).join(' ') || u.username || '(no name)';
    A.$('view').innerHTML = `
      <div class="page-head"><h1>Users</h1></div>
      <p class="muted small">Every account in the database. Public registration always gives the Regular User role; only a Super Administrator can grant administrative roles.</p>
      <form id="uFilters" class="toolbar">
        <input type="search" name="q" class="field" placeholder="Search name, username or email" aria-label="Search accounts" value="${esc(p('q'))}" />
        <select name="role" class="field" aria-label="Role">${ROLE_FILTER.map(([k, l]) => `<option value="${k}" ${p('role') === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
        <select name="status" class="field" aria-label="Status"><option value="">Any status</option>${Object.entries(People.STATUS).map(([k, l]) => `<option value="${k}" ${p('status') === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
        <label class="inline"><input type="checkbox" name="archived" value="1" ${p('archived') === '1' ? 'checked' : ''} /> Include archived</label>
        <button class="btn btn-ghost">Apply</button>
      </form>
      <p class="muted small">${data.total} account(s)</p>
      <div class="table-wrap"><table class="data"><thead><tr><th>Name</th><th>Role</th><th>Status</th><th>Joined</th><th>Last sign-in</th><th></th></tr></thead>
      <tbody>${data.items.map(u => `<tr>
        <td class="name-cell"><strong>${esc(fullName(u))}</strong><small>${esc(u.email)}${u.pending_email ? ` ${Icon('arrow-right', { size: 12 })} ${esc(u.pending_email)} (pending)` : ''}</small></td>
        <td>${roleNames(u)}</td>
        <td>${u.archived_at ? '<span class="status">Archived</span>' : People.statusBadge(u.account_status)}</td>
        <td>${A.date(u.created_at)}</td><td>${A.datetime(u.last_login_at)}</td>
        <td class="row-actions">
          <button class="btn btn-ghost" data-view="${u.id}">Details</button>
          ${u.archived_at ? '' : `
          ${u.account_status === 'pending_verification' ? `<button class="btn btn-ghost" data-resend="${u.id}">Resend verification</button>` : ''}
          ${u.account_status === 'active' && u.id !== A.user.id ? `<button class="btn btn-ghost" data-status="${u.id}" data-to="suspended">Deactivate</button>` : ''}
          ${['suspended', 'pending_verification'].includes(u.account_status) ? `<button class="btn btn-ghost" data-status="${u.id}" data-to="active">Activate</button>` : ''}
          ${['active', 'pending_verification'].includes(u.account_status) ? `<button class="btn btn-ghost" data-sendreset="${u.id}">Email reset link</button>` : ''}
          <button class="btn btn-ghost" data-edit="${u.id}">Roles</button>
          ${u.id !== A.user.id ? `<button class="btn btn-ghost" data-delete="${u.id}">${isAdminRow(u) ? 'Archive' : 'Delete'}</button>` : ''}`}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">No accounts match.</td></tr>'}</tbody></table></div>
      <div class="pager">${data.page > 1 ? '<button class="btn btn-ghost" data-page="-1">' + Icon('chevron-left', { size: 16 }) + ' Previous</button>' : ''}<span>Page ${data.page}</span>${data.page * data.pageSize < data.total ? '<button class="btn btn-ghost" data-page="1">Next ' + Icon('chevron-right', { size: 16 }) + '</button>' : ''}</div>`;
    const reload = () => People.users(query);
    const view = A.$('view');
    const go = extra => {
      const np = new URLSearchParams();
      Object.entries(A.formValues(A.$('uFilters'))).forEach(([k, v]) => { if (v) np.set(k, v); });
      Object.entries(extra || {}).forEach(([k, v]) => np.set(k, v));
      location.hash = `#/users?${np}`;
    };
    A.$('uFilters').onsubmit = e => { e.preventDefault(); go(); };
    view.querySelectorAll('[data-page]').forEach(b => b.onclick = () => go({ page: data.page + Number(b.dataset.page) }));
    view.querySelectorAll('[data-resend]').forEach(b => b.onclick = async () => {
      try { const r = await A.post(`/users/${b.dataset.resend}/resend-verification`); A.toast(r.message); } catch (e) { A.toast(e.message); }
    });
    view.querySelectorAll('[data-status]').forEach(b => b.onclick = async () => {
      const u = data.items.find(x => x.id === Number(b.dataset.status));
      const to = b.dataset.to;
      const msg = to === 'suspended' ? `Deactivate ${u.email}? They will be signed out and cannot sign in until the account is activated again.`
        : `Activate ${u.email}?${u.account_status === 'pending_verification' ? ' This also marks the email address as verified.' : ''}`;
      if (!(await A.confirm(msg, { danger: to === 'suspended', ok: to === 'suspended' ? 'Deactivate' : 'Activate' }))) return;
      try { await A.put(`/users/${u.id}`, People.payload(u, { account_status: to })); A.toast('Account updated.'); reload(); } catch (e) { A.toast(e.message); }
    });
    view.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => People.userForm(data.items.find(x => x.id === Number(b.dataset.edit)), data.roles, reload));
    view.querySelectorAll('[data-view]').forEach(b => b.onclick = () => People.userDetails(data.items.find(x => x.id === Number(b.dataset.view))));
    view.querySelectorAll('[data-sendreset]').forEach(b => b.onclick = async () => {
      try { const r = await A.post(`/users/${b.dataset.sendreset}/send-reset`); A.toast(r.message); } catch (e) { A.toast(e.message); }
    });
    view.querySelectorAll('[data-delete]').forEach(b => b.onclick = async () => {
      const u = data.items.find(x => x.id === Number(b.dataset.delete));
      const admin = isAdminRow(u);
      const msg = admin ? `Archive the administrator account ${u.email}? It can no longer sign in. Its activity log entries are kept.`
        : `Permanently delete the account ${u.email}, with its profile and saved facilities? This cannot be undone.`;
      if (!(await A.confirm(msg, { danger: true, ok: admin ? 'Archive account' : 'Delete account' }))) return;
      try { const r = await A.del(`/users/${u.id}`); A.toast(r.archived ? 'Account archived.' : 'Account deleted.'); reload(); } catch (e) { A.toast(e.message); }
    });
  },

  /** Read-only account summary (the API never sends password hashes or tokens) */
  userDetails(u) {
    const A = Admin, esc = A.esc;
    const row = (k, v) => `<dt>${esc(k)}</dt><dd>${v}</dd>`;
    const name = [u.first_name, u.last_name === '-' ? '' : u.last_name].filter(Boolean).join(' ');
    A.modal(`<h2>Account details</h2>
      <dl class="kv">
        ${row('Account ID', String(u.id))}
        ${row('Name', esc(name || '—'))}
        ${row('Username', esc(u.username || '—'))}
        ${row('Email', esc(u.email) + (u.pending_email ? ` (changing to ${esc(u.pending_email)})` : ''))}
        ${row('Roles', u.roles.map(r => esc(A.ROLE_NAMES[r] || r)).join(', ') || '—')}
        ${row('Status', u.archived_at ? `Archived ${A.datetime(u.archived_at)}` : esc(People.STATUS[u.account_status] || u.account_status))}
        ${row('Email verified', u.email_verified_at ? A.datetime(u.email_verified_at) : 'No')}
        ${row('Must change password', u.must_change_password ? 'Yes' : 'No')}
        ${row('Barangay', esc(u.barangay || '—'))}
        ${u.position_title || u.organization ? row('Position', esc([u.position_title, u.organization].filter(Boolean).join(', '))) : ''}
        ${row('Saved facilities', String(u.saved_count))}
        ${row('Created', A.datetime(u.created_at))}
        ${row('Last sign-in', A.datetime(u.last_login_at))}
      </dl>
      <div class="modal-actions"><button class="btn btn-primary" data-close>Close</button></div>`);
  },

  /** Body for PUT /users/:id built from a list row */
  payload(u, extra = {}) {
    return {
      first_name: u.first_name, last_name: u.last_name === '-' ? '-' : u.last_name, position_title: u.position_title, organization: u.organization,
      email: u.email, username: u.username, roles: u.roles, account_status: u.account_status, ...extra
    };
  },

  /* =========================================================
     ADMINISTRATORS
     ========================================================= */
  async administrators() {
    const A = Admin, esc = A.esc;
    if (!People.guard()) return;
    const data = await A.get('/users?type=administrators');
    A.$('view').innerHTML = `
      <div class="page-head"><h1>Administrators</h1>
        <div class="actions"><button class="btn btn-primary" id="inviteBtn">${Icon('mail-plus')} Invite by email</button><button class="btn btn-ghost" id="createBtn">${Icon('user-plus')} Create with temporary password</button></div></div>
      <p class="muted small">Administrators can edit only the facilities assigned to them. Administrator accounts are created, invited, or approved only by a Super Administrator.</p>
      <div class="table-wrap"><table class="data"><thead><tr><th>Name</th><th>Role</th><th>Assigned facilities</th><th>Status</th><th>Last sign-in</th><th></th></tr></thead>
      <tbody>${data.items.map(u => `<tr>
        <td class="name-cell"><strong>${esc([u.first_name, u.last_name === '-' ? '' : u.last_name].filter(Boolean).join(' '))}</strong><small>${esc(u.email)}${u.username ? ' · ' + esc(u.username) : ''}${u.position_title ? ' · ' + esc(u.position_title) : ''}${u.organization ? ' · ' + esc(u.organization) : ''}</small></td>
        <td>${u.roles.filter(r => r !== 'registered_user').map(r => esc(A.ROLE_NAMES[r] || r)).join('<br>')}</td>
        <td>${u.roles.includes('super_admin') ? '<span class="muted">All</span>' : (u.facilities.length ? u.facilities.slice(0, 3).map(f => esc(f.name)).join('<br>') + (u.facilities.length > 3 ? `<br><small class="muted">+${u.facilities.length - 3} more</small>` : '') : '<span class="muted">None</span>')}</td>
        <td>${People.statusBadge(u.account_status)}${u.must_change_password ? '<br><small class="muted">Must change password</small>' : ''}${u.locked_until && new Date(u.locked_until) > new Date() ? '<br><small class="row-error">Locked</small>' : ''}</td>
        <td>${A.datetime(u.last_login_at)}</td>
        <td class="row-actions"><button class="btn btn-ghost" data-edit="${u.id}">Edit</button>
          ${u.account_status === 'invited' ? `<button class="btn btn-ghost" data-reinvite="${u.id}">Resend invitation</button>` : `<button class="btn btn-ghost" data-sendreset="${u.id}">Email reset link</button> <button class="btn btn-ghost" data-temp="${u.id}">Temporary password</button>`}
          ${u.id !== A.user.id ? `<button class="btn btn-ghost" data-archive="${u.id}">Archive</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`;
    const reload = () => People.administrators();
    const view = A.$('view');
    A.$('inviteBtn').onclick = () => People.userForm(null, data.roles, reload, 'invite');
    A.$('createBtn').onclick = () => People.userForm(null, data.roles, reload, 'create');
    view.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => People.userForm(data.items.find(u => u.id === Number(b.dataset.edit)), data.roles, reload));
    view.querySelectorAll('[data-reinvite]').forEach(b => b.onclick = async () => { try { const r = await A.post(`/users/${b.dataset.reinvite}/resend-invite`); A.toast(r.message); } catch (e) { A.toast(e.message); } });
    view.querySelectorAll('[data-sendreset]').forEach(b => b.onclick = async () => { try { const r = await A.post(`/users/${b.dataset.sendreset}/send-reset`); A.toast(r.message); } catch (e) { A.toast(e.message); } });
    view.querySelectorAll('[data-temp]').forEach(b => b.onclick = async () => {
      if (!(await A.confirm('Generate a temporary password? The user is signed out and must change it at the next sign-in.'))) return;
      try { const r = await A.post(`/users/${b.dataset.temp}/reset-password`); People.showTempPassword(r.temporaryPassword); reload(); } catch (e) { A.toast(e.message); }
    });
    view.querySelectorAll('[data-archive]').forEach(b => b.onclick = async () => {
      if (!(await A.confirm('Archive this administrator account? The user will no longer be able to sign in. The audit trail is kept.', { danger: true, ok: 'Archive' }))) return;
      try { await A.del(`/users/${b.dataset.archive}`); A.toast('Account archived.'); reload(); } catch (e) { A.toast(e.message); }
    });
  },

  showTempPassword(pw) {
    Admin.modal(`<h2>Temporary password</h2><p>Give this password to the user through a secure channel. It is shown only once, and the user must change it at first sign-in.</p>
      <p class="temp-pw">${Admin.esc(pw)}</p><div class="modal-actions"><button class="btn btn-primary" data-close>Done</button></div>`);
  },

  /** mode: 'edit' (u given), 'create' (temporary password) or 'invite' (email link) */
  async userForm(u, roles, done, mode = 'edit') {
    const A = Admin, esc = A.esc;
    const facs = (await A.get('/facilities?status=active&pageSize=500&mine=0')).items;
    const isAdminUser = !u || u.roles.some(r => r !== 'registered_user');
    const title = mode === 'invite' ? 'Invite an administrator' : mode === 'create' ? 'Create an administrator' : `Edit ${u.email}`;
    const m = A.modal(`<h2>${esc(title)}</h2>
      <form id="userForm" class="form-grid">
        <div><label class="field-label req" for="uf_fn">First name</label><input id="uf_fn" name="first_name" class="field" value="${esc(u?.first_name || '')}" required /></div>
        <div><label class="field-label req" for="uf_ln">Last name</label><input id="uf_ln" name="last_name" class="field" value="${esc(u && u.last_name !== '-' ? u.last_name : '')}" required /></div>
        <div><label class="field-label req" for="uf_email">Email</label><input id="uf_email" name="email" type="email" class="field" value="${esc(u?.email || '')}" ${u && !isAdminUser ? 'readonly' : ''} required /></div>
        ${mode !== 'invite' ? `<div><label class="field-label" for="uf_user">Username (optional)</label><input id="uf_user" name="username" class="field" value="${esc(u?.username || '')}" pattern="[A-Za-z0-9._-]{3,40}" /></div>` : '<div></div>'}
        <div><label class="field-label" for="uf_pos">Position</label><input id="uf_pos" name="position_title" class="field" value="${esc(u?.position_title || '')}" /></div>
        <div><label class="field-label" for="uf_org">Office / organization</label><input id="uf_org" name="organization" class="field" value="${esc(u?.organization || '')}" placeholder="e.g. Lipa City Health Office" /></div>
        <div class="span-2"><p class="field-label req">Roles</p>${roles.filter(r => mode === 'edit' || r.code !== 'registered_user').map(r => `<label class="inline" title="${esc(r.description)}"><input type="checkbox" name="roles" data-multi="1" value="${esc(r.code)}" ${u?.roles.includes(r.code) || (!u && r.code === 'healthcare_admin') ? 'checked' : ''} /> ${esc(r.name)}</label>`).join('')}</div>
        ${mode === 'edit' ? `<div class="span-2"><label class="field-label" for="uf_status">Account status</label><select id="uf_status" name="account_status" class="field">
            ${[['active', 'Active'], ['suspended', 'Deactivated']].concat(['pending_verification', 'invited'].includes(u.account_status) ? [[u.account_status, People.STATUS[u.account_status]]] : []).map(([k, l]) => `<option value="${k}" ${u.account_status === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>`
          : `<div class="span-2"><p class="help">${mode === 'invite' ? 'An email with a link to set a password is sent (valid for 7 days).' : 'A temporary password is generated and shown once after saving.'}</p></div>`}
        <div class="span-2"><p class="field-label">Assigned facilities (Administrators can edit only these)</p>${A.facilityChecklist(facs, (u?.facilities || []).map(f => f.id))}</div>
        <p id="ufErr" class="form-error span-2"></p>
        <div class="modal-actions span-2"><button type="button" class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" type="submit">${mode === 'invite' ? 'Send invitation' : 'Save'}</button></div>
      </form>`, { size: 'lg' });
    A.bindChecklistFilter(m.el);
    const form = m.el.querySelector('#userForm');
    form.onsubmit = async e => {
      e.preventDefault();
      const v = A.formValues(form);
      v.roles = [...form.querySelectorAll('input[name=roles]:checked')].map(i => i.value);
      v.facility_ids = A.checkedIds(m.el);
      if (!v.username) delete v.username;
      try {
        if (mode === 'invite') { const r = await A.post('/users/invite', v); m.close(); A.toast(r.message); }
        else if (mode === 'create') { const r = await A.post('/users', v); m.close(); People.showTempPassword(r.temporaryPassword); }
        else { await A.put(`/users/${u.id}`, v); m.close(); A.toast('Account updated.'); }
        done();
      } catch (ex) { m.el.querySelector('#ufErr').textContent = ex.message; }
    };
  },

  /* =========================================================
     ACCESS REQUESTS
     ========================================================= */
  async accessRequests(query = '') {
    const A = Admin, esc = A.esc;
    if (!People.guard()) return;
    const status = new URLSearchParams(query.replace(/^\?/, '')).get('status') || 'pending';
    const { items } = await A.get(`/users/access-requests?status=${status}`);
    A.$('view').innerHTML = `
      <div class="page-head"><h1>Administrative access requests</h1></div>
      <nav class="tabs-inline">${['pending', 'approved', 'rejected', 'cancelled', 'all'].map(s => `<a href="#/access-requests?status=${s}" class="${s === status ? 'active' : ''}">${s[0].toUpperCase() + s.slice(1)}</a>`).join('')}</nav>
      <p class="muted small">Registered users ask for Administrator access from their profile. Check the person's identity and position with their office before approving.</p>
      ${items.length ? items.map(r => `<section class="panel">
        <h2>${esc(r.full_name)} <small class="muted">${esc(r.email)}</small></h2>
        <dl class="kv"><dt>Requested role</dt><dd>${esc(r.requested_role)}</dd><dt>Organization</dt><dd>${esc(r.organization)}</dd><dt>Position</dt><dd>${esc(r.position_title)}</dd>
          <dt>Facility</dt><dd>${r.facility ? `<a href="#/facilities/${r.facility_id}">${esc(r.facility)}</a> (${esc(r.facility_code)})` : esc(r.facility_name || '—')}</dd>
          <dt>Reason</dt><dd>${esc(r.reason)}</dd><dt>Requested</dt><dd>${A.datetime(r.created_at)}</dd>
          ${r.status !== 'pending' ? `<dt>Decision</dt><dd>${esc(r.status)}${r.reviewed_by ? ` by ${esc(r.reviewed_by)}` : ''} ${A.datetime(r.reviewed_at)}${r.review_notes ? ` · ${esc(r.review_notes)}` : ''}</dd>` : ''}</dl>
        ${r.status === 'pending' ? `<div class="toolbar" style="margin-top:10px"><button class="btn btn-primary" data-approve="${r.id}">Approve…</button><button class="btn btn-ghost" data-reject="${r.id}">Reject…</button></div>` : ''}
      </section>`).join('') : '<p class="muted">No requests in this list.</p>'}`;
    const reload = () => { A.refreshBadges(); People.accessRequests(query); };
    A.$('view').querySelectorAll('[data-approve]').forEach(b => b.onclick = async () => {
      const r = items.find(x => x.id === Number(b.dataset.approve));
      const facs = (await A.get('/facilities?status=active&pageSize=500&mine=0')).items;
      const m = A.modal(`<h2>Approve ${esc(r.full_name)}</h2><p class="muted small">The account receives the Administrator role. Choose the facilities this person may edit.</p>
        <form id="apForm">${A.facilityChecklist(facs, r.facility_id ? [r.facility_id] : [])}
          <label class="field-label" for="apNotes">Note to the user (optional)</label><textarea id="apNotes" name="notes" class="field" maxlength="1000"></textarea>
          <div class="modal-actions"><button type="button" class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" type="submit">Approve</button></div></form>`, { size: 'lg' });
      A.bindChecklistFilter(m.el);
      m.el.querySelector('#apForm').onsubmit = async e => {
        e.preventDefault();
        try { await A.post(`/users/access-requests/${r.id}/approve`, { notes: e.target.notes.value, facility_ids: A.checkedIds(m.el) }); m.close(); A.toast('Request approved; the user was notified by email.'); reload(); }
        catch (ex) { A.toast(ex.message); }
      };
    });
    A.$('view').querySelectorAll('[data-reject]').forEach(b => b.onclick = () => {
      const m = A.modal(`<h2>Reject request</h2><form id="rjForm"><label class="field-label req" for="rjNotes">Reason (sent to the user)</label>
        <textarea id="rjNotes" name="notes" class="field" maxlength="1000" required></textarea>
        <div class="modal-actions"><button type="button" class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-danger" type="submit">Reject</button></div></form>`);
      m.el.querySelector('#rjForm').onsubmit = async e => {
        e.preventDefault();
        try { await A.post(`/users/access-requests/${b.dataset.reject}/reject`, { notes: e.target.notes.value }); m.close(); A.toast('Request rejected.'); reload(); }
        catch (ex) { A.toast(ex.message); }
      };
    });
  },

  /* =========================================================
     SYSTEM SETTINGS
     ========================================================= */
  async settings() {
    const A = Admin, esc = A.esc;
    if (!People.guard()) return;
    const data = await A.get('/settings');
    const s = Object.fromEntries(data.settings.map(x => [x.key, x]));
    const val = k => (s[k] ? s[k].value : '');
    const sys = data.system;
    A.$('view').innerHTML = `
      <div class="page-head"><h1>System settings</h1></div>
      <div class="grid-2">
        <section class="panel"><h2>Configuration</h2>
          <form id="setForm">
            <label class="inline"><input type="checkbox" name="registration_enabled" ${val('registration_enabled') ? 'checked' : ''} /> Allow residents to create accounts</label>
            <label class="inline"><input type="checkbox" name="require_email_verification" ${val('require_email_verification') ? 'checked' : ''} /> Require email verification before sign-in</label>
            <label class="inline"><input type="checkbox" name="show_admin_names_publicly" ${val('show_admin_names_publicly') ? 'checked' : ''} /> Show administrator names on public pages (otherwise the organization is shown)</label>
            <label class="field-label" for="st_stale">Flag published records for review after (days)</label>
            <input id="st_stale" name="stale_after_days" type="number" min="7" max="3650" class="field" value="${esc(val('stale_after_days'))}" />
            <label class="field-label" for="st_ov">Flag different facilities closer than (metres)</label>
            <input id="st_ov" name="location_overlap_meters" type="number" min="1" max="200" class="field" value="${esc(val('location_overlap_meters'))}" />
            <label class="field-label" for="st_mail">Public contact email (About and Privacy pages)</label>
            <input id="st_mail" name="site_contact_email" type="email" class="field" value="${esc(val('site_contact_email'))}" />
            <label class="field-label" for="st_notice">Public announcement (shown on top of public pages; leave empty to hide)</label>
            <textarea id="st_notice" name="public_notice" class="field" maxlength="500">${esc(val('public_notice'))}</textarea>
            <p id="setErr" class="form-error"></p>
            <button class="btn btn-primary">Save settings</button>
          </form></section>
        <section class="panel"><h2>System information</h2>
          <dl class="kv">
            <dt>Spatial engine</dt><dd>${esc(sys.spatialEngine)}${sys.spatialEngine === 'portable' ? ' <span class="muted small">(PostGIS not installed; using portable SQL + JavaScript)</span>' : ''}</dd>
            <dt>Email delivery</dt><dd>${esc(sys.mailTransport)}${sys.mailTransport === 'outbox' ? ' <span class="row-warn small">SMTP not configured: emails are saved to the server outbox.</span>' : ''}</dd>
            <dt>Public website</dt><dd>${esc(sys.publicWebsiteUrl)}</dd>
            <dt>Admin dashboard</dt><dd>${esc(sys.adminUrl)}</dd>
            <dt>API</dt><dd>${esc(sys.apiUrl)}</dd>
            <dt>Session timeout</dt><dd>${sys.sessionTtlMinutes} minutes idle (residents with "remember me": ${sys.rememberMeDays} days)</dd>
            <dt>Image upload limit</dt><dd>${sys.maxUploadMb} MB</dd>
            <dt>Node.js</dt><dd>${esc(sys.nodeVersion)}</dd>
            <dt>Migrations</dt><dd>${sys.migrations.map(mg => esc(mg.filename)).join('<br>')}</dd>
          </dl>
          <h3>Study-area boundary</h3>
          <p class="help">Replace the Lipa City boundary used for coordinate validation and the public map (GeoJSON Polygon/MultiPolygon, WGS 84).</p>
          <form id="cityForm" class="inline-rows">
            <input type="file" name="file" accept=".geojson,.json,application/geo+json,application/json" class="field" required aria-label="Boundary GeoJSON file" />
            <input name="source" class="field" maxlength="200" placeholder="Source of the boundary" required aria-label="Boundary source" />
            <button class="btn btn-ghost">Upload boundary</button>
          </form>
          <p class="hint">Backups: run <code>npm run db:backup</code> on the server (pg_dump), or download the JSON data backup under Import &amp; export.</p></section>
      </div>`;
    A.$('setForm').onsubmit = async e => {
      e.preventDefault();
      try { await A.put('/settings', A.formValues(e.target)); A.toast('Settings saved.'); A.$('setErr').textContent = ''; } catch (ex) { A.$('setErr').textContent = ex.message; }
    };
    A.$('cityForm').onsubmit = async e => {
      e.preventDefault();
      if (!(await A.confirm('Replace the study-area boundary? Coordinate validation will use the new boundary immediately.', { danger: true, ok: 'Replace' }))) return;
      try { await A.api('PUT', '/gis/city-boundary', new FormData(e.target), { form: true }); A.toast('Boundary replaced.'); e.target.reset(); } catch (ex) { A.toast(ex.message); }
    };
  }
};

Admin.on(/^\/users(\?.*)?$/, q => People.users(q || ''));
Admin.on(/^\/administrators$/, () => People.administrators());
Admin.on(/^\/access-requests(\?.*)?$/, q => People.accessRequests(q || ''));
Admin.on(/^\/settings$/, () => People.settings());
