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
  const n = meta.totals.facilities;
  Site.$('stats').innerHTML = `<span><b>${n}</b> published facilit${n === 1 ? 'y' : 'ies'}</span>
    <span><b>${covered}</b> of ${meta.barangays.length} barangays covered</span>
    <span><b>${services.filter(s => s.count > 0).length}</b> services listed</span>`;

  // only services that a published facility actually offers, most widely available first
  const offered = services.filter(s => s.count > 0).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, 16);
  Site.$('popular').innerHTML = offered.length
    ? offered.map(s => `<a class="chip-link" href="/map.html?service=${encodeURIComponent(s.code)}">${Icon(s.icon || 'stethoscope', { size: 16 })} ${esc(s.name)} <small>${s.count}</small></a>`).join('')
    : '<p class="muted">No facility has been published yet. Published facilities and their services appear here and on the map.</p>';

  Site.$('categories').innerHTML = meta.categories.map(c => `
    <a class="cat-tile" href="/directory.html?category=${encodeURIComponent(c.code)}">
      <span class="card-icon" style="background:${esc(c.color)}" aria-hidden="true">${Icon(c.icon, { size: 16 })}</span>
      <span><strong>${esc(c.name)}</strong><span class="muted">${c.count} facilit${c.count === 1 ? 'y' : 'ies'}</span></span>
    </a>`).join('');

  Site.$('accountCta').innerHTML = Site.user ? '' : `<div class="container"><div class="box">
    <h2>Save facilities you visit often</h2>
    <p class="muted">Create a free account to keep a list of saved facilities. The map, search, and directions work without an account.</p>
    ${Site.registrationEnabled ? '<a class="btn btn-primary" href="/register.html">Create an account</a> ' : ''}<a class="btn btn-ghost" href="/login.html">Sign in</a></div></div>`;
})();
