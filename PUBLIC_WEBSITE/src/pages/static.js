/* static.js — About, Privacy Policy, Terms of Use pages */
(async () => {
  const page = document.body.dataset.page;
  await Site.initPage({ active: page === 'about' ? '/about.html' : null });
  if (page === 'terms') return;
  const esc = Site.esc;
  let meta;
  try { meta = await Site.api('GET', '/api/public/meta'); } catch {
    const s = document.getElementById('sources');
    if (s) s.innerHTML = '<li class="muted">Sources could not be loaded.</li>';
    return;
  }
  const email = meta.settings.siteContactEmail;
  if (page === 'about') {
    document.getElementById('sources').innerHTML = meta.sources.length
      ? meta.sources.map(s => `<li>${Utils.safeUrl(s.url) ? `<a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.name)}</a>` : esc(s.name)}${s.license ? ` <span class="muted small">(${esc(s.license)})</span>` : ''}${s.attribution ? ` <span class="muted small">${esc(s.attribution)}</span>` : ''}</li>`).join('')
      : '<li class="muted">Sources are listed here once facility records are published.</li>';
    if (email) document.getElementById('contact').insertAdjacentHTML('beforeend', ` For questions about this system, email <a href="mailto:${esc(email)}">${esc(email)}</a>.`);
  }
  if (page === 'privacy' && email) {
    document.getElementById('contact').innerHTML = `Email <a href="mailto:${esc(email)}">${esc(email)}</a>.`;
  }
})();
