/* auth.js — sign in, registration, email verification, password reset, invitations */
(async () => {
  const page = document.body.dataset.page;
  await Site.initPage({ active: null });
  Site.bindPasswordToggles();
  const $ = Site.$, esc = Site.esc;
  const token = Site.param('token');

  /* ---------- sign in ---------- */
  if (page === 'login') {
    if (Site.user) { location.replace(Site.user.isAdmin ? Site.adminHref() : (Site.nextParam() || '/profile.html')); return; }
    if (!Site.registrationEnabled) $('registerLink').textContent = 'Public registration is currently closed. You can still use the map without an account.';
    let lastEmail = '';
    $('loginForm').onsubmit = async e => {
      e.preventDefault();
      const v = Site.formValues(e.target);
      lastEmail = v.email;
      $('resendBox').classList.add('hidden');
      if (!v.email || !v.password) return Site.status($('status'), 'Enter your email address and password.');
      Site.setBusy($('submitBtn'), true, 'Signing in…');
      try {
        const r = await Site.api('POST', '/api/auth/login', { email: v.email, password: v.password, remember: v.remember, next: Site.nextParam() });
        Site.status($('status'), 'Signed in. Redirecting…', true);
        location.href = r.redirect || '/';
      } catch (err) {
        Site.status($('status'), err.message);
        if (err.details && err.details.code === 'EMAIL_NOT_VERIFIED') $('resendBox').classList.remove('hidden');
        Site.setBusy($('submitBtn'), false);
      }
    };
    $('resendBtn').onclick = async () => {
      try { const r = await Site.api('POST', '/api/auth/resend-verification', { email: lastEmail }); Site.status($('status'), r.message, true); }
      catch (err) { Site.status($('status'), err.message); }
    };
    // Admin Demo (only when the server has a prepared demo database)
    try {
      const d = await Site.api('GET', '/api/demo/status');
      if (d.enabled && d.ready) {
        $('demoArea').classList.remove('hidden');
        $('demoBtn').onclick = async () => {
          Site.setBusy($('demoBtn'), true, 'Opening the demo…');
          try { await Site.startDemo('super'); } catch (err) { Site.status($('status'), err.message); Site.setBusy($('demoBtn'), false); }
        };
      }
    } catch { /* demo not available */ }
    $('email').focus();
  }

  /* ---------- registration ---------- */
  if (page === 'register') {
    if (Site.user) { location.replace('/profile.html'); return; }
    if (!Site.registrationEnabled) {
      $('registerForm').innerHTML = '<h1>Registration is closed</h1><p class="muted">Creating new accounts is currently disabled. You can still use the map, search, and directions without an account.</p><a class="btn btn-primary" href="/map.html">Open the map</a>';
      return;
    }
    Site.bindStrength($('password'), $('strength'));
    try {
      const meta = await Site.api('GET', '/api/public/meta');
      $('barangay_id').insertAdjacentHTML('beforeend', meta.barangays.map(b => `<option value="${b.id}">${esc(b.name)}</option>`).join(''));
    } catch { /* optional field */ }
    let registeredEmail = '';
    $('registerForm').onsubmit = async e => {
      e.preventDefault();
      const v = Site.formValues(e.target);
      if (!v.first_name || !v.last_name || !v.email || !v.password) return Site.status($('status'), 'Fill in your name, email address, and password.');
      if (v.password !== v.confirm_password) return Site.status($('status'), 'The passwords do not match.');
      if (!v.accept_terms) return Site.status($('status'), 'Please accept the Terms of Use and the Privacy Policy.');
      Site.setBusy($('submitBtn'), true, 'Creating account…');
      try {
        const r = await Site.api('POST', '/api/auth/register', { ...v, barangay_id: v.barangay_id || null });
        registeredEmail = r.email;
        $('registerForm').classList.add('hidden');
        $('donePanel').classList.remove('hidden');
        $('doneMsg').textContent = r.message;
        if (!r.requiresVerification) { $('donePanel').querySelector('h1').textContent = 'Account created'; $('resendBtn').classList.add('hidden'); }
      } catch (err) {
        Site.status($('status'), err.message);
        Site.setBusy($('submitBtn'), false);
      }
    };
    $('resendBtn').onclick = async () => {
      try { const r = await Site.api('POST', '/api/auth/resend-verification', { email: registeredEmail }); Site.status($('doneStatus'), r.message, true); }
      catch (err) { Site.status($('doneStatus'), err.message); }
    };
  }

  /* ---------- email verification ---------- */
  if (page === 'verify') {
    const panel = $('panel');
    const fail = msg => {
      panel.innerHTML = `<div class="big-icon warn" aria-hidden="true">${Icon('triangle-alert', { size: 44 })}</div><h1>Link not valid</h1><p>${esc(msg)}</p>`;
      $('resendForm').classList.remove('hidden');
    };
    history.replaceState(null, '', location.pathname); // keep the token out of history
    if (!token) fail('The verification link is incomplete.');
    else {
      try {
        const r = await Site.api('POST', '/api/auth/verify-email', { token });
        panel.innerHTML = `<div class="big-icon" aria-hidden="true">${Icon('circle-check', { size: 44 })}</div><h1>${r.purpose === 'change_email' ? 'Email address updated' : 'Email verified'}</h1>
          <p>${esc(r.message)}</p><a class="btn btn-primary" href="${Site.user ? '/profile.html' : '/login.html'}">${Site.user ? 'Go to my profile' : 'Sign in'}</a>`;
      } catch (err) { fail(err.message); }
    }
    $('resendForm').onsubmit = async e => {
      e.preventDefault();
      try { const r = await Site.api('POST', '/api/auth/resend-verification', Site.formValues(e.target)); Site.status($('status'), r.message, true); }
      catch (err) { Site.status($('status'), err.message); }
    };
  }

  /* ---------- forgot password ---------- */
  if (page === 'forgot') {
    $('forgotForm').onsubmit = async e => {
      e.preventDefault();
      const v = Site.formValues(e.target);
      if (!v.email) return Site.status($('status'), 'Enter your email address.');
      Site.setBusy($('submitBtn'), true, 'Sending…');
      try { const r = await Site.api('POST', '/api/auth/forgot-password', v); Site.status($('status'), r.message, true); }
      catch (err) { Site.status($('status'), err.message); }
      Site.setBusy($('submitBtn'), false);
    };
  }

  /* ---------- reset password ---------- */
  if (page === 'reset') {
    history.replaceState(null, '', location.pathname);
    Site.bindStrength($('password'), $('strength'));
    if (!token) { Site.status($('status'), 'The reset link is incomplete. Request a new one.'); $('submitBtn').disabled = true; }
    $('resetForm').onsubmit = async e => {
      e.preventDefault();
      const v = Site.formValues(e.target);
      if (v.password !== v.confirm_password) return Site.status($('status'), 'The passwords do not match.');
      Site.setBusy($('submitBtn'), true, 'Saving…');
      try {
        const r = await Site.api('POST', '/api/auth/reset-password', { token, ...v });
        e.target.innerHTML = `<div class="success-panel"><div class="big-icon" aria-hidden="true">${Icon('circle-check', { size: 44 })}</div><h1>Password changed</h1><p>${esc(r.message)}</p><a class="btn btn-primary" href="/login.html">Sign in</a></div>`;
      } catch (err) {
        Site.status($('status'), err.message);
        Site.setBusy($('submitBtn'), false);
      }
    };
  }

  /* ---------- administrator invitation ---------- */
  if (page === 'invite') {
    history.replaceState(null, '', location.pathname);
    Site.bindStrength($('password'), $('strength'));
    try {
      if (!token) throw new Error('The invitation link is incomplete.');
      const info = await Site.api('GET', `/api/auth/invitation?token=${encodeURIComponent(token)}`);
      $('inviteInfo').innerHTML = `Welcome, <strong>${esc(info.firstName)}</strong>. You were invited as <strong>${esc(info.roles.join(', '))}</strong>. Set a password for <strong>${esc(info.email)}</strong> to activate your account.`;
      $('inviteFields').classList.remove('hidden');
    } catch (err) {
      $('inviteInfo').textContent = err.message;
    }
    $('inviteForm').onsubmit = async e => {
      e.preventDefault();
      const v = Site.formValues(e.target);
      if (v.password !== v.confirm_password) return Site.status($('status'), 'The passwords do not match.');
      Site.setBusy($('submitBtn'), true, 'Activating…');
      try {
        const r = await Site.api('POST', '/api/auth/accept-invite', { token, ...v });
        e.target.innerHTML = `<div class="success-panel"><div class="big-icon" aria-hidden="true">${Icon('circle-check', { size: 44 })}</div><h1>Account activated</h1><p>${esc(r.message)}</p><a class="btn btn-primary" href="${Site.esc(Site.adminHref())}">Sign in to the dashboard</a></div>`;
      } catch (err) {
        Site.status($('status'), err.message);
        Site.setBusy($('submitBtn'), false);
      }
    };
  }
})();
