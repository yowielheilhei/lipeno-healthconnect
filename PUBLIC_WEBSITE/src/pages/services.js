/* services.js — healthcare service directory */
(async () => {
  await Site.initPage({ active: '/services.html' });
  const $ = Site.$, esc = Site.esc;
  let meta;
  try { meta = await Site.api('GET', '/api/public/meta'); }
  catch (e) { $('catalog').innerHTML = `<p class="form-status error">${esc(e.message)}</p>`; return; }

  const render = filter => {
    const n = Utils.norm(filter);
    const html = meta.serviceCategories.map(sc => {
      const items = sc.services.filter(s => !n || Utils.norm([s.name, ...(s.synonyms || [])].join(' ')).includes(n));
      if (!items.length) return '';
      return `<section class="svc-cat"><h2>${Icon(sc.icon, { size: 22 })} ${esc(sc.name)}</h2><div class="svc-grid">${items.map(s => `
        <article class="svc-card">
          <h3>${Icon(s.icon || 'activity', { size: 18 })} ${esc(s.name)}</h3>
          <p>${s.description ? esc(s.description) : ''}${s.synonyms && s.synonyms.length ? `<br><span class="small">Also: ${esc(s.synonyms.slice(0, 5).join(', '))}</span>` : ''}</p>
          <p><strong>${s.count}</strong> verified facilit${s.count === 1 ? 'y' : 'ies'}</p>
          <div class="links">${s.count
            ? `<a href="/directory.html?service=${encodeURIComponent(s.code)}">View list</a><a href="/map.html?service=${encodeURIComponent(s.code)}">Show on map</a>`
            : '<span class="muted">No verified provider published yet</span>'}</div>
        </article>`).join('')}</div></section>`;
    }).join('');
    $('catalog').innerHTML = html || '<p class="muted">No service matches that search.</p>';
  };
  render('');
  $('svcSearch').addEventListener('input', Utils.debounce(e => render(e.target.value), 150));
  const q = Site.param('q');
  if (q) { $('svcSearch').value = q; render(q); }
})();
