/* ============================================================
   core.js — admin API client (with CSRF), auth flow, router,
   and small UI helpers shared by all admin views.
   ============================================================ */
const Admin = {
  user: null,
  csrf: null,
  lookups: null,
  $: id => document.getElementById(id),
  esc: s => Utils.escape(s),

  STATUS_LABELS: {
    draft: 'Draft', pending_verification: 'Pending verification', verified: 'Verified', published: 'Published',
    unpublished: 'Unpublished', requires_update: 'Requires update', archived: 'Archived'
  },
  LOCATION_LABELS: { missing: 'No coordinates', pending_verification: 'Location pending', verified: 'Location verified', requires_correction: 'Location needs correction' },
  VERIFICATION: [['pending_verification', 'Pending verification'], ['verified', 'Verified'], ['requires_correction', 'Requires correction']],
  OPERATIONAL_LABELS: { operational: 'Operational', temporarily_closed: 'Temporarily closed', permanently_closed: 'Permanently closed', unknown: 'Not confirmed' },
  AVAILABILITY: [
    ['offered', 'Offered'], ['scheduled', 'Scheduled service'], ['temporarily_unavailable', 'Temporarily unavailable'],
    ['referral_only', 'Referral only'], ['not_offered', 'Not offered'], ['pending_verification', 'Pending verification']
  ],
  CONTACT_TYPES: [['landline', 'Telephone'], ['mobile', 'Mobile'], ['hotline', 'Hotline'], ['fax', 'Fax'], ['email', 'Email'],
    ['website', 'Website'], ['facebook', 'Facebook page'], ['other_social', 'Other social media']],
  COORDINATE_SOURCES: [['manual_entry', 'Manual entry'], ['map_selection', 'Selected on the map'], ['geocoding', 'Address search'],
    ['gps_capture', 'Device GPS'], ['pasted', 'Pasted from a mapping platform'], ['openstreetmap', 'OpenStreetMap'],
    ['csv_import', 'CSV import'], ['geojson_import', 'GeoJSON import'],['field_validation', 'Field validation'], ['official_record', 'Official record']],
  ROLE_NAMES: { super_admin: 'Super Administrator', healthcare_admin: 'Administrator', registered_user: 'Regular User' },

  /* ---------- API ---------- */
  /** "/auth/…" → {API}/api/auth/…, everything else → {API}/api/admin/… (API = API_URL in .env, the shared BACKEND) */
  apiUrl(url) { return CONFIG.apiUrl(url.startsWith('/auth/') || url.startsWith('/demo/') ? `/api${url}` : `/api/admin${url}`); },

  async api(method, url, body, { form = false } = {}) {
    // the API is a separate origin; 'include' sends the session cookie (CORS allows only the configured origins)
    const opts = { method, headers: { Accept: 'application/json' }, credentials: 'include' };
    if (method !== 'GET') opts.headers['X-CSRF-Token'] = this.csrf || '';
    if (body !== undefined) {
      if (form) opts.body = body;
      else { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    }
    let res;
    try { res = await fetch(this.apiUrl(url), opts); } catch { throw new Error('Cannot reach the server. Check the connection.'); }
    const data = await res.json().catch(() => ({}));
    if (data.csrfToken) this.csrf = data.csrfToken;
    if (res.status === 401 && !url.startsWith('/auth/login')) { this.showLogin(); throw new Error(data.error || 'Please sign in.'); }
    if (res.status === 403 && /change your password/i.test(data.error || '')) { this.showChangePassword(); throw new Error(data.error); }
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status}).`);
      err.status = res.status; err.details = data.details;
      throw err;
    }
    return data;
  },
  get(url) { return this.api('GET', url); },
  post(url, body) { return this.api('POST', url, body ?? {}); },
  put(url, body) { return this.api('PUT', url, body ?? {}); },
  del(url, body) { return this.api('DELETE', url, body); },
  download(url) { window.location.href = this.apiUrl(url); },

  /** a page of the separately hosted public website (PUBLIC_WEBSITE_URL in .env) */
  publicHref(path = '/') { return `${CONFIG.publicUrl}${path}`; },

  /* ---------- auth ---------- */
  async boot() {
    let theme = 'light';
    try { theme = localStorage.getItem('hc_theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'); } catch {}
    document.documentElement.dataset.theme = theme;
    this.bindShell();
    try {
      const me = await this.api('GET', '/auth/me');
      this.user = me.user;
      if (this.user.mustChangePassword) return this.showChangePassword();
      await this.enterApp();
    } catch {
      if (!this.user) this.showLogin();
    }
  },

  hideScreens() { ['appView', 'loginView', 'changePwView', 'noAccessView'].forEach(id => this.$(id).classList.add('hidden')); },

  async showLogin() {
    this.user = null;
    this.hideScreens();
    this.$('loginView').classList.remove('hidden');
    try { this.csrf = (await fetch(CONFIG.apiUrl('/api/auth/csrf'), { credentials: 'include' }).then(r => r.json())).csrfToken; } catch {}
    // "Admin Demo" buttons only when the server has a prepared demo database
    try {
      const d = await fetch(CONFIG.apiUrl('/api/demo/status'), { credentials: 'include' }).then(r => r.json());
      this.$('demoBox').classList.toggle('hidden', !(d.enabled && d.ready));
    } catch { this.$('demoBox').classList.add('hidden'); }
    setTimeout(() => this.$('loginUser').focus(), 50);
  },

  async startDemo(role, btn) {
    const err = this.$('demoError');
    err.textContent = '';
    btn.disabled = true;
    const label = btn.innerHTML;
    btn.innerHTML = `${Icon('loader-circle', { cls: 'spin' })} Opening the demo…`;
    try {
      const r = await this.api('POST', '/demo/login', { role });
      this.csrf = r.csrfToken;
      this.user = (await this.get('/auth/me')).user;
      location.hash = '#/dashboard';
      await this.enterApp();
    } catch (ex) { err.textContent = ex.message; }
    btn.disabled = false;
    btn.innerHTML = label;
  },

  showChangePassword() {
    this.hideScreens();
    this.$('changePwView').classList.remove('hidden');
    setTimeout(() => this.$('pwCurrent').focus(), 50);
  },

  async enterApp() {
    this.hideScreens();
    if (!this.user.isAdmin) {
      this.$('naEmail').textContent = this.user.email;
      this.$('noAccessView').classList.remove('hidden');
      return;
    }
    this.$('appView').classList.remove('hidden');
    const demo = !!this.user.demo;
    this.$('demoBanner').classList.toggle('hidden', !demo);
    this.$('demoBadge').classList.toggle('hidden', !demo);
    document.body.classList.toggle('is-demo', demo);
    const roles = this.user.roles.filter(r => r !== 'registered_user').map(r => this.ROLE_NAMES[r] || r).join(', ');
    const name = this.user.fullName || this.user.email;
    this.$('whoami').innerHTML = `<strong>${this.esc(name)}</strong><span>${this.esc(roles)}</span><small>${this.esc(this.user.email)}</small>`;
    this.$('profileName').textContent = this.user.firstName || name;
    this.$('profileAvatar').textContent = (this.user.firstName || name || '?').charAt(0).toUpperCase();
    document.querySelectorAll('[data-super]').forEach(el => el.classList.toggle('hidden', !this.user.isSuper));
    try {
      await this.loadLookups();
    } catch (e) {
      this.$('view').innerHTML = `<div class="panel"><p class="form-error">Could not load reference data: ${this.esc(e.message)}</p><button class="btn btn-ghost" id="reloadBtn">Reload</button></div>`;
      this.$('reloadBtn').onclick = () => location.reload();
      return;
    }
    this.refreshBadges();
    this.route();
  },

  /** Access-request badge + header notifications (what needs attention) */
  async refreshBadges() {
    if (!this.user) return;
    try {
      const n = await this.get('/dashboard/notifications');
      this.notifications = n.items;
      this.$('notifDot').classList.toggle('hidden', !n.total);
      this.$('notifSr').textContent = n.total ? `Notifications: ${n.total} items need attention` : 'Notifications';
      const req = n.items.find(i => i.key === 'requests');
      const b = this.$('reqBadge');
      b.textContent = req ? req.count : 0;
      b.classList.toggle('hidden', !req);
      this.$('notifMenu').innerHTML = `<p class="dropdown-title">Needs attention</p>` + (n.items.length
        ? n.items.map(i => `<a role="menuitem" href="${i.href}">${Icon(i.icon, { size: 16 })}<span><strong>${i.count}</strong> ${this.esc(i.label)}</span></a>`).join('')
        : this.empty('circle-check', 'You are all caught up.'));
    } catch { /* non-critical */ }
  },

  /** Opens one header dropdown and closes the other; Escape or an outside click closes it */
  toggleMenu(btnId, menuId) {
    const menu = this.$(menuId), btn = this.$(btnId);
    const open = menu.classList.contains('hidden');
    document.querySelectorAll('.admin-header .dropdown').forEach(m => m.classList.add('hidden'));
    document.querySelectorAll('.admin-header [aria-haspopup]').forEach(b => b.setAttribute('aria-expanded', 'false'));
    if (open) { menu.classList.remove('hidden'); btn.setAttribute('aria-expanded', 'true'); }
  },
  closeMenus() {
    document.querySelectorAll('.admin-header .dropdown').forEach(m => m.classList.add('hidden'));
    document.querySelectorAll('.admin-header [aria-haspopup]').forEach(b => b.setAttribute('aria-expanded', 'false'));
  },
  setNav(open) {
    this.$('adminNav').classList.toggle('open', open);
    this.$('navScrim').hidden = !open;
    this.$('btnNav').setAttribute('aria-expanded', String(open));
  },

  async logout() {
    try { await this.post('/auth/logout', {}); } catch {}
    this.user = null;
    document.body.classList.remove('is-demo');
    location.hash = '';
    this.showLogin();
  },

  /** Reference lists used by many forms */
  async loadLookups() {
    const names = ['facility-categories', 'ownership-types', 'barangays', 'districts', 'sources', 'services', 'service-categories'];
    const res = await Promise.all(names.map(n => this.get(`/catalog/${n}`)));
    const L = {};
    names.forEach((n, i) => { L[n] = res[i].items; });
    this.lookups = L;
    return L;
  },
  options(list, selected, { empty = null, label = r => r.name, value = r => r.id } = {}) {
    return (empty !== null ? `<option value="">${this.esc(empty)}</option>` : '') + list.map(r =>
      `<option value="${this.esc(value(r))}" ${String(value(r)) === String(selected ?? '') ? 'selected' : ''}>${this.esc(label(r))}</option>`).join('');
  },
  pairOptions(pairs, selected) {
    return pairs.map(([v, l]) => `<option value="${this.esc(v)}" ${v === selected ? 'selected' : ''}>${this.esc(l)}</option>`).join('');
  },

  /* ---------- router ---------- */
  routes: [],
  on(pattern, handler) { this.routes.push({ pattern, handler }); },
  async route() {
    if (!this.user || !this.user.isAdmin) return;
    if (window.Editor && Editor.dirty && !(await this.confirm('You have unsaved changes in the facility editor. Leave without saving?'))) {
      history.replaceState(null, '', Editor.hash);
      return;
    }
    if (window.Editor) Editor.dirty = false;
    const path = (location.hash || '#/dashboard').slice(1);
    this.setNav(false);
    this.closeMenus();
    for (const r of this.routes) {
      const m = path.match(r.pattern);
      if (!m) continue;
      const seg = path.split('?')[0].split('/');
      const nav = seg[1] === 'catalog' ? `catalog:${seg[2] || 'services'}` : seg[1];
      document.querySelectorAll('[data-nav]').forEach(a => a.classList.toggle('active', a.dataset.nav === nav));
      const activeMore = document.querySelector('#navMore [data-nav].active');
      if (activeMore) this.$('navMore').open = true;
      this.$('view').innerHTML = `<div class="loading-state">${Icon('loader-circle', { size: 22, cls: 'spin' })} Loading…</div>`;
      try { await r.handler(...m.slice(1)); } catch (e) { this.$('view').innerHTML = `<div class="panel"><p class="form-error">${this.esc(e.message)}</p></div>`; }
      // the page title lives in the header; the view's own <h1> is hidden to avoid repeating it
      const h1 = this.$('view').querySelector('.page-head h1');
      const title = h1 ? h1.textContent.trim() : 'Dashboard';
      this.$('pageTitle').textContent = title;
      if (h1) h1.classList.add('in-header');
      document.title = `${title} · Admin · Lipeño HealthConnect`;
      // keep the header search box in step with the facility list's search
      this.$('headerSearchInput').value = seg[1] === 'facilities' && !seg[2] ? (new URLSearchParams(path.split('?')[1] || '').get('q') || '') : '';
      this.$('view').scrollTop = 0;
      this.$('view').focus({ preventScroll: true });
      return;
    }
    location.hash = '#/dashboard';
  },

  /* ---------- UI helpers ---------- */
  toast(msg) {
    const t = this.$('toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(this._tt);
    this._tt = setTimeout(() => t.classList.add('hidden'), 4500);
  },
  /** Empty-state block: icon, short title, optional hint (all escaped) */
  empty(icon, title, hint = '') {
    return `<div class="empty-state">${Icon(icon, { size: 28 })}<p><strong>${this.esc(title)}</strong></p>${hint ? `<p class="muted small">${this.esc(hint)}</p>` : ''}</div>`;
  },
  status(code) { return `<span class="status ${this.esc(code)}">${this.esc(this.STATUS_LABELS[code] || code)}</span>`; },
  locStatus(code) { return `<span class="status loc-${this.esc(code)}">${this.esc(this.LOCATION_LABELS[code] || code)}</span>`; },
  verifStatus(code) {
    const label = { pending_verification: 'Pending', verified: 'Verified', requires_correction: 'Needs correction' }[code] || code;
    return `<span class="status loc-${this.esc(code)}">${this.esc(label)}</span>`;
  },
  date(iso) { return iso ? Utils.formatDate(iso) : '—'; },
  datetime(iso) { return iso ? new Date(iso).toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' }) : '—'; },
  todayIso() { return new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10); },

  /** Opens a modal; returns { el, close }. Callers escape data before building the HTML. */
  modal(html, { size = '' } = {}) {
    const wrap = document.createElement('div');
    wrap.className = 'modal';
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-modal', 'true');
    wrap.innerHTML = `<div class="modal-card ${size}"><button class="icon-btn close" data-close aria-label="Close">${Icon('x')}</button>${html}</div>`;
    const prev = document.activeElement;
    const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); if (prev && prev.focus) prev.focus(); };
    const onKey = e => { if (e.key === 'Escape') close(); };
    wrap.addEventListener('click', e => { if (e.target === wrap || e.target.closest('[data-close]')) close(); });
    document.addEventListener('keydown', onKey);
    this.$('modalRoot').appendChild(wrap);
    const first = wrap.querySelector('input, select, textarea, button:not([data-close])');
    if (first) first.focus();
    return { el: wrap, close };
  },
  confirm(message, { ok = 'Confirm', danger = false } = {}) {
    return new Promise(resolve => {
      let done = false;
      const finish = v => { if (!done) { done = true; resolve(v); } };
      const m = this.modal(`<h2>Please confirm</h2><p>${this.esc(message)}</p>
        <div class="modal-actions"><button class="btn btn-ghost" data-close>Cancel</button><button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-ok>${this.esc(ok)}</button></div>`);
      m.el.querySelector('[data-ok]').onclick = () => { finish(true); m.close(); };
      m.el.addEventListener('click', e => { if (e.target.closest('[data-close]') || e.target === m.el) finish(false); });
      m.el.addEventListener('keydown', e => { if (e.key === 'Escape') finish(false); });
    });
  },
  formValues(form) {
    const out = {};
    new FormData(form).forEach((v, k) => {
      if (k in out) out[k] = [].concat(out[k], v); else out[k] = v;
    });
    form.querySelectorAll('input[type=checkbox][name]').forEach(cb => { if (!cb.dataset.multi) out[cb.name] = cb.checked; });
    return out;
  },
  /** Searchable checklist of facilities (used by assignment dialogs) */
  facilityChecklist(facilities, selected, id = 'facChecklist') {
    const sel = new Set(selected || []);
    return `<input type="search" class="field" data-filter-for="${id}" placeholder="Filter facilities…" aria-label="Filter facilities" />
      <div class="checklist" id="${id}">${facilities.map(f => `<label data-name="${this.esc(Utils.norm(f.name + ' ' + (f.facility_code || f.code || '')))}">
        <input type="checkbox" data-fac="${f.id}" ${sel.has(f.id) ? 'checked' : ''} /> ${this.esc(f.name)} <small class="muted">${this.esc(f.facility_code || '')}</small></label>`).join('')}</div>`;
  },
  bindChecklistFilter(root) {
    root.querySelectorAll('[data-filter-for]').forEach(inp => {
      inp.oninput = () => {
        const n = Utils.norm(inp.value);
        root.querySelectorAll(`#${inp.dataset.filterFor} label`).forEach(l => l.classList.toggle('hidden', !!n && !l.dataset.name.includes(n)));
      };
    });
  },
  checkedIds(root, id = 'facChecklist') { return [...root.querySelectorAll(`#${id} [data-fac]:checked`)].map(i => Number(i.dataset.fac)); },

  /** Single-series horizontal bar list (value printed as text; no colour-only encoding) */
  bars(rows, { label = r => r.label, value = r => r.count, part = null, partLabel = '', totalLabel = '' } = {}) {
    if (!rows.length) return '<p class="muted">No data yet.</p>';
    const max = Math.max(1, ...rows.map(value));
    const legend = part ? `<div class="bar-legend"><span><i class="part"></i>${this.esc(totalLabel)}</span><span><i></i>${this.esc(partLabel)}</span></div>` : '';
    return legend + `<div class="bars" role="list">${rows.map(r => {
      const v = value(r), p = part ? part(r) : null;
      const tip = part ? `${label(r)}: ${v} ${totalLabel.toLowerCase()}, ${p} ${partLabel.toLowerCase()}` : `${label(r)}: ${v}`;
      return `<div class="bar-row" role="listitem" title="${this.esc(tip)}">
        <span class="bar-label">${this.esc(label(r))}</span>
        <span class="bar-track" aria-hidden="true">
          <span class="bar-fill ${part ? 'part' : ''}" style="width:${(v / max) * 100}%"></span>
          ${part ? `<span class="bar-fill" style="width:${(p / max) * 100}%"></span>` : ''}
        </span>
        <span class="bar-val">${part ? `${p}/${v}` : v}</span></div>`;
    }).join('')}</div>`;
  },

  setTheme(t) {
    document.documentElement.dataset.theme = t;
    try { localStorage.setItem('hc_theme', t); } catch {}
    document.dispatchEvent(new CustomEvent('themechange', { detail: t }));
  },

  bindShell() {
    this.$('loginForm').addEventListener('submit', async e => {
      e.preventDefault();
      const err = this.$('loginError');
      err.textContent = '';
      try {
        const res = await this.api('POST', '/auth/login', { email: this.$('loginUser').value, password: this.$('loginPass').value });
        this.csrf = res.csrfToken;
        this.$('loginPass').value = '';
        const me = await this.get('/auth/me');
        this.user = me.user;
        if (res.mustChangePassword) return this.showChangePassword();
        await this.enterApp();
      } catch (ex) { err.textContent = ex.message; }
    });
    this.$('changePwForm').addEventListener('submit', async e => {
      e.preventDefault();
      const err = this.$('pwError');
      err.textContent = '';
      const f = this.formValues(e.target);
      if (f.new_password !== f.confirm) { err.textContent = 'The new passwords do not match.'; return; }
      try {
        await this.post('/auth/change-password', { current_password: f.current_password, new_password: f.new_password });
        e.target.reset();
        const me = await this.get('/auth/me');
        this.user = me.user;
        this.toast('Password changed.');
        await this.enterApp();
      } catch (ex) { err.textContent = ex.message; }
    });
    document.querySelectorAll('[data-logout]').forEach(b => b.onclick = () => this.logout());
    document.querySelectorAll('[data-demo-role]').forEach(b => b.onclick = () => this.startDemo(b.dataset.demoRole, b));
    this.$('demoResetBtn').onclick = async () => {
      if (!(await this.confirm('Restore the original demo data? Every change made in the demo (by anyone using it) is discarded. Real records are not affected.', { ok: 'Reset demo data' }))) return;
      const b = this.$('demoResetBtn');
      b.disabled = true;
      try {
        const r = await this.post('/demo/reset', {});
        if (window.Editor) Editor.dirty = false;
        await this.loadLookups();
        this.toast(r.message);
        location.hash = '#/dashboard';
        this.route();
      } catch (e) { this.toast(e.message); }
      b.disabled = false;
    };
    this.$('btnTheme').onclick = () => this.setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
    this.$('btnNav').onclick = () => this.setNav(!this.$('adminNav').classList.contains('open'));
    this.$('navScrim').onclick = () => this.setNav(false);
    // header: facility search, notifications, profile menu
    this.$('headerSearch').onsubmit = e => {
      e.preventDefault();
      const q = this.$('headerSearchInput').value.trim();
      location.hash = q ? `#/facilities?q=${encodeURIComponent(q)}` : '#/facilities';
    };
    this.$('btnNotif').onclick = e => { e.stopPropagation(); this.toggleMenu('btnNotif', 'notifMenu'); };
    this.$('btnProfile').onclick = e => { e.stopPropagation(); this.toggleMenu('btnProfile', 'profileMenu'); };
    document.addEventListener('click', e => { if (!e.target.closest('.menu-wrap')) this.closeMenus(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') { this.closeMenus(); this.setNav(false); } });
    window.addEventListener('hashchange', () => { this.route(); this.refreshBadges(); });
    window.addEventListener('beforeunload', e => { if (window.Editor && Editor.dirty) { e.preventDefault(); e.returnValue = ''; } });
  }
};

document.addEventListener('DOMContentLoaded', () => Admin.boot());
