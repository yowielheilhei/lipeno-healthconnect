/* ============================================================
   site.js — shared by every public page: session state, account
   menu, navigation header, saved facilities, API helper with
   CSRF, theme, notices, small form helpers.
   ============================================================ */
const Site = {
  user: null,
  csrf: null,
  registrationEnabled: true,
  favorites: new Set(),
  esc: s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
  $: id => document.getElementById(id),

  NAV: [
    ['/', 'Home'], ['/map.html', 'Map'], ['/directory.html', 'Facilities'], ['/services.html', 'Services'], ['/about.html', 'About']
  ],

  /* ---------- API ---------- */
  async api(method, url, body) {
    // the API is a separate origin (BACKEND); 'include' sends the session cookie with each call
    const opts = { method, credentials: 'include', headers: { Accept: 'application/json' } };
    if (method !== 'GET') opts.headers['X-CSRF-Token'] = this.csrf || '';
    if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    let res;
    try { res = await fetch(CONFIG.apiUrl(url), opts); } catch { throw new Error('Cannot reach the server. Check your internet connection and try again.'); }
    const data = await res.json().catch(() => ({}));
    if (data.csrfToken) this.csrf = data.csrfToken;
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status}).`);
      err.status = res.status; err.details = data.details;
      throw err;
    }
    return data;
  },

  /* ---------- session ---------- */
  async loadSession() {
    try {
      const s = await this.api('GET', '/api/auth/session');
      this.user = s.user;
      this.registrationEnabled = s.registrationEnabled;
      this.publicNotice = s.publicNotice;
      this.demo = !!s.demo;
      this.demoEnabled = !!s.demoEnabled;
    } catch { this.user = null; }
    if (this.user) await this.loadFavorites();
    return this.user;
  },

  async loadFavorites() {
    try {
      // facilities saved on this device before signing in are moved into the account once
      const local = this.localSaved();
      const data = local.length
        ? await this.api('POST', '/api/auth/favorites/merge', { codes: local })
        : await this.api('GET', '/api/auth/favorites');
      if (local.length) { try { localStorage.removeItem('hc_saved'); } catch {} }
      this.favoriteList = data.favorites;
      this.favorites = new Set(data.favorites.map(f => f.code));
    } catch { this.favorites = new Set(); this.favoriteList = []; }
  },
  localSaved() { try { return JSON.parse(localStorage.getItem('hc_saved') || '[]').filter(c => /^LHC-\d+$/.test(c)); } catch { return []; } },
  isSaved(code) { return this.favorites.has(code); },

  /** Saves/unsaves a facility. Guests are asked to sign in (saving needs an account). Returns the new state or null. */
  async toggleSaved(code) {
    if (!this.user) { this.promptSignIn('Sign in to save facilities to your account.'); return null; }
    const saved = this.isSaved(code);
    await this.api(saved ? 'DELETE' : 'PUT', `/api/auth/favorites/${encodeURIComponent(code)}`);
    saved ? this.favorites.delete(code) : this.favorites.add(code);
    this.toast(saved ? 'Removed from your saved facilities' : 'Saved to your account');
    return !saved;
  },

  promptSignIn(message) {
    const next = encodeURIComponent(location.pathname + location.search + location.hash);
    this.modal(`<h2>Sign in required</h2><p>${this.esc(message)}</p>
      <div class="modal-actions"><a class="btn btn-ghost" href="/register.html?next=${next}">Create an account</a>
      <a class="btn btn-primary" href="/login.html?next=${next}">Sign in</a></div>`);
  },

  async logout() {
    try { await this.api('POST', '/api/auth/logout', {}); } catch {}
    location.href = '/';
  },

  /** Redirects guests to the sign-in page (for account pages) */
  requireUser() {
    if (!this.user) { location.replace(`/login.html?next=${encodeURIComponent(location.pathname + location.search)}`); return false; }
    return true;
  },

  /** Sign-in link that returns to the current page; on sign-in/registration pages it never points back to itself
      (and never copies a one-time token from the address bar) */
  signInHref() {
    const authPages = ['/login.html', '/register.html', '/verify-email.html', '/forgot-password.html', '/reset-password.html', '/accept-invite.html'];
    if (authPages.includes(location.pathname)) {
      const keep = this.nextParam();
      return keep ? `/login.html?next=${encodeURIComponent(keep)}` : '/login.html';
    }
    return `/login.html?next=${encodeURIComponent(location.pathname + location.search)}`;
  },

  /** The separately hosted admin dashboard (ADMIN app, ADMIN_URL in .env) */
  adminHref() { return `${CONFIG.adminUrl}/`; },

  /* ---------- header + account menu ---------- */
  accountMenuHtml() {
    const u = this.user;
    if (!u) {
      return `<a class="btn btn-ghost" href="${this.esc(this.signInHref())}">Sign in</a>
        ${this.registrationEnabled ? '<a class="btn btn-primary hide-sm" href="/register.html">Create account</a>' : ''}`;
    }
    return `<div class="account-menu">
      <button class="btn btn-ghost account-btn" id="accountBtn" aria-haspopup="true" aria-expanded="false">
        <span class="avatar" aria-hidden="true">${this.esc((u.firstName || u.email || '?').charAt(0).toUpperCase())}</span>
        <span class="hide-sm">${this.esc(u.firstName || 'Account')}</span> ▾</button>
      <div class="account-dropdown hidden" id="accountDropdown" role="menu">
        <p class="muted small">${this.esc(u.email)}</p>
        <a role="menuitem" href="/profile.html">${Icon('user', { size: 16 })} My profile</a>
        <a role="menuitem" href="/saved.html">${Icon('bookmark', { size: 16 })} Saved facilities</a>
        ${u.isAdmin ? `<a role="menuitem" href="${this.esc(this.adminHref())}">${Icon('layout-dashboard', { size: 16 })} Admin dashboard</a>` : ''}
        <button role="menuitem" id="logoutBtn">${Icon('log-out', { size: 16 })} Sign out</button>
      </div></div>`;
  },

  bindAccountMenu() {
    const btn = this.$('accountBtn');
    if (btn) {
      const dd = this.$('accountDropdown');
      btn.onclick = e => { e.stopPropagation(); const open = dd.classList.toggle('hidden') === false; btn.setAttribute('aria-expanded', String(open)); };
      document.addEventListener('click', e => { if (!e.target.closest('.account-menu')) dd.classList.add('hidden'); });
      this.$('logoutBtn').onclick = () => this.logout();
    }
  },

  /** Shown on every public page while this browser is in the Admin Demo */
  demoBannerHtml() {
    if (!this.demo) return '';
    return `<div class="public-notice demo-notice" role="status">${Icon('flask-conical', { size: 16 })}
      <span><strong>Demo Mode:</strong> you are viewing fictional sample data from the Admin Demo, not real facility information.</span>
      <a href="${this.esc(this.adminHref())}">Back to the demo dashboard</a></div>`;
  },

  /** Signs in to the Admin Demo (separate demo database) and opens the dashboard */
  async startDemo(role = 'super') {
    const r = await this.api('POST', '/api/demo/login', { role });
    location.href = r.redirect || this.adminHref();
  },

  renderHeader(active) {
    const el = document.querySelector('[data-site-header]');
    if (!el) return;
    el.className = 'site-header';
    el.innerHTML = `
      <div class="site-header-inner">
        <a class="brand" href="/"><span class="brand-logo" aria-hidden="true">${Icon('cross', { size: 18 })}</span>
          <span class="brand-text"><strong>Lipeño HealthConnect</strong><small>Lipa City Healthcare Map</small></span></a>
        <button class="icon-btn only-mobile" id="navToggle" aria-label="Menu" aria-expanded="false" aria-controls="siteNav">${Icon('menu')}</button>
        <nav id="siteNav" class="site-nav" aria-label="Main">
          ${this.NAV.map(([href, label]) => `<a href="${href}" ${active === href ? 'aria-current="page" class="active"' : ''}>${label}</a>`).join('')}
        </nav>
        <div class="site-actions">
          <button class="icon-btn" id="themeBtn" title="Toggle light / dark" aria-label="Toggle light or dark theme">${Icon('sun-moon')}</button>
          ${this.accountMenuHtml()}
        </div>
      </div>
      ${this.demoBannerHtml()}
      ${this.publicNotice ? `<div class="public-notice" role="note">${Icon('megaphone', { size: 16 })} ${this.esc(this.publicNotice)}</div>` : ''}`;
    this.$('navToggle').onclick = () => {
      const open = this.$('siteNav').classList.toggle('open');
      this.$('navToggle').setAttribute('aria-expanded', String(open));
    };
    this.$('themeBtn').onclick = () => this.setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
    this.bindAccountMenu();
  },

  renderFooter() {
    const el = document.querySelector('[data-site-footer]');
    if (!el) return;
    el.className = 'site-footer';
    el.innerHTML = `<div class="site-footer-inner">
      <p><strong>Lipeño HealthConnect</strong>: a geographic information system for healthcare facilities and services in Lipa City, Batangas.</p>
      <p class="small">Service availability is based on periodically verified information, not real-time monitoring. Contact the facility before visiting. In an emergency, call <a href="tel:911">911</a>.</p>
      <nav class="footer-links" aria-label="Footer"><a href="/about.html">About</a><a href="/privacy.html">Privacy Policy</a><a href="/terms.html">Terms of Use</a><a href="${this.esc(this.adminHref())}">Administrator sign-in</a></nav>
      <p class="muted small">Map data © OpenStreetMap contributors (ODbL). Barangay codes: Philippine Standard Geographic Code (PSA).</p></div>`;
  },

  /* ---------- theme ---------- */
  initTheme() {
    let theme = 'light';
    try { theme = localStorage.getItem('hc_theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'); } catch {}
    document.documentElement.dataset.theme = theme;
  },
  setTheme(theme) {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem('hc_theme', theme); } catch {}
    document.dispatchEvent(new CustomEvent('themechange', { detail: theme }));
  },

  /* ---------- UI helpers ---------- */
  toast(msg) {
    let t = this.$('toast');
    if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'toast hidden'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(this._tt);
    this._tt = setTimeout(() => t.classList.add('hidden'), 4000);
  },
  modal(html) {
    const wrap = document.createElement('div');
    wrap.className = 'modal';
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-modal', 'true');
    wrap.innerHTML = `<div class="modal-card"><button class="icon-btn close" data-close aria-label="Close">${Icon('x')}</button>${html}</div>`;
    const prev = document.activeElement;
    const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); if (prev && prev.focus) prev.focus(); };
    const onKey = e => { if (e.key === 'Escape') close(); };
    wrap.addEventListener('click', e => { if (e.target === wrap || e.target.closest('[data-close]')) close(); });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(wrap);
    const first = wrap.querySelector('a, button:not([data-close]), input');
    if (first) first.focus();
    return { el: wrap, close };
  },
  formValues(form) {
    const out = {};
    new FormData(form).forEach((v, k) => { out[k] = v; });
    form.querySelectorAll('input[type=checkbox][name]').forEach(cb => { out[cb.name] = cb.checked; });
    return out;
  },
  /** Shows an error/success message in a form's status element */
  status(el, msg, ok = false) {
    if (!el) return;
    el.textContent = msg || '';
    el.className = `form-status ${ok ? 'ok' : 'error'}`;
  },
  setBusy(btn, busy, label) {
    if (!btn) return;
    if (busy) {
      btn.dataset.html = btn.innerHTML;
      btn.innerHTML = `${Icon('loader-circle', { size: 16, cls: 'spin' })} ${this.esc(label || 'Please wait…')}`;
      btn.disabled = true;
      btn.setAttribute('aria-busy', 'true');
    } else {
      if (btn.dataset.html !== undefined) btn.innerHTML = btn.dataset.html;
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
    }
  },
  /** Adds show/hide buttons to password fields marked data-reveal */
  bindPasswordToggles(root = document) {
    root.querySelectorAll('input[data-reveal]').forEach(input => {
      if (input.dataset.bound) return;
      input.dataset.bound = '1';
      const btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'reveal-btn'; btn.textContent = 'Show';
      btn.setAttribute('aria-label', 'Show password');
      btn.onclick = () => {
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        btn.textContent = show ? 'Hide' : 'Show';
        btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
      };
      input.parentElement.classList.add('reveal-wrap');
      input.insertAdjacentElement('afterend', btn);
    });
  },
  /** Live password strength hint (mirrors the server policy) */
  bindStrength(input, out) {
    if (!input || !out) return;
    const check = () => {
      const pw = input.value;
      const rules = [[pw.length >= 10, '10+ characters'], [/[A-Za-z]/.test(pw), 'a letter'], [/\d/.test(pw), 'a number']];
      const missing = rules.filter(r => !r[0]).map(r => r[1]);
      const score = rules.filter(r => r[0]).length + (pw.length >= 14 ? 1 : 0) + (/[^A-Za-z0-9]/.test(pw) ? 1 : 0);
      out.innerHTML = pw ? (missing.length
        ? `<span class="weak">Needs ${missing.join(', ')}</span>`
        : `<span class="${score >= 5 ? 'strong' : 'ok'}">${score >= 5 ? 'Strong password' : 'Good password'}</span>`) : '';
    };
    input.addEventListener('input', check);
  },
  param(name) { return new URLSearchParams(location.search).get(name); },
  /** Same-site path only (same rule as the server): blocks "//host", "/\host" and other open-redirect tricks */
  nextParam() { const n = this.param('next'); return n && /^\/(?!\/)[\w\-./?=&#%]*$/.test(n) && !n.startsWith('/api/') ? n : null; },

  /** Common start-up for content pages */
  async initPage({ active = null, requireUser = false } = {}) {
    this.initTheme();
    await this.loadSession();
    this.renderHeader(active);
    this.renderFooter();
    if (requireUser && !this.requireUser()) return false;
    return true;
  }
};
