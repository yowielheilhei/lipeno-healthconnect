/* home.js — landing page */
(async () => {
  await Site.initPage({ active: '/' });
  const esc = Site.esc;
  Site.$('heroSearch').onsubmit = e => {
    e.preventDefault();
    const q = Site.$('heroQ').value.trim();
    location.href = q ? `/map.html?q=${encodeURIComponent(q)}` : '/map.html';
  };

  let meta;
  try { meta = await Site.api('GET', '/api/public/meta'); } catch (e) {
    Site.$('popular').innerHTML = `<p class="form-status error">${esc(e.message)}</p>`;
    return;
  }
  const services = meta.serviceCategories.flatMap(sc => sc.services);
  const covered = meta.barangays.filter(b => b.count > 0).length;
  Site.$('stats').innerHTML = `
    <div class="stat"><b>${meta.totals.facilities}</b><span>verified facilities on the map</span></div>
    <div class="stat"><b>${covered}<small class="muted">/${meta.barangays.length}</small></b><span>barangays with mapped facilities</span></div>
    <div class="stat"><b>${services.filter(s => s.count > 0).length}</b><span>services with verified providers</span></div>
    <div class="stat"><b>${meta.categories.filter(c => c.count > 0).length}</b><span>facility types</span></div>`;

  const popular = [...services].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, 14);
  Site.$('popular').innerHTML = popular.map(s =>
    `<a class="chip-link" href="/map.html?service=${encodeURIComponent(s.code)}">${Icon(s.icon || 'stethoscope', { size: 16 })} ${esc(s.name)} <small>${s.count}</small></a>`).join('')
    + (meta.totals.facilities === 0 ? '<p class="muted small">Facility records are being verified with the Lipa City Health Office and will appear here once published.</p>' : '');

  Site.$('categories').innerHTML = meta.categories.map(c => `
    <a class="cat-tile" href="/directory.html?category=${encodeURIComponent(c.code)}">
      <span class="card-icon" style="background:${esc(c.color)}" aria-hidden="true">${Icon(c.icon, { size: 20 })}</span>
      <span><strong>${esc(c.name)}</strong><span class="muted">${c.count} facilit${c.count === 1 ? 'y' : 'ies'}</span></span>
    </a>`).join('');

  Site.$('accountCta').innerHTML = Site.user ? '' : `<div class="container"><div class="box">
    <h2>Save facilities you visit often</h2>
    <p class="muted">Create a free account to keep a list of saved facilities. The map, search, and directions work without an account.</p>
    ${Site.registrationEnabled ? '<a class="btn btn-primary" href="/register.html">Create an account</a> ' : ''}<a class="btn btn-ghost" href="/login.html">Sign in</a></div></div>`;
})();
