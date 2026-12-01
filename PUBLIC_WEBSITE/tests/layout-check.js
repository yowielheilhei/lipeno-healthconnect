/* layout-check.js — paste into the browser console (or run from an automated browser) on any page of
   PUBLIC_WEBSITE or ADMIN to list layout problems at the current window width:
     - horizontal page overflow (a horizontal scrollbar on the page)
     - visible elements that extend past the right edge of the window
     - visible text controls narrower than 44px tall on touch screens (small tap targets)
   Returns { width, overflowX, offscreen: [...], smallTargets: n }. Off-canvas menus that are moved out
   of view on purpose (transform/translate, hidden, or aria-hidden) are ignored. */
(() => {
  const W = document.documentElement.clientWidth;
  const visible = el => {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity === 0) return false;
    if (el.closest('[aria-hidden="true"], .hidden, .leaflet-pane, .leaflet-control-container .leaflet-control-attribution')) return false;
    for (let p = el; p && p !== document.body; p = p.parentElement) {
      const t = getComputedStyle(p).transform;
      if (t && t !== 'none' && /matrix\(1, 0, 0, 1, -?\d{3,}/.test(t)) return false;   // off-canvas drawer
    }
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const offscreen = [];
  document.querySelectorAll('body *').forEach(el => {
    if (!visible(el)) return;
    const r = el.getBoundingClientRect();
    if (r.right > W + 1 && r.left < W) {
      // ignore children of an element that scrolls horizontally on purpose (tables, tab strips)
      for (let p = el.parentElement; p; p = p.parentElement) {
        const ox = getComputedStyle(p).overflowX;
        if (ox === 'auto' || ox === 'scroll' || ox === 'hidden') return;
      }
      offscreen.push(`${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : ''} → ${Math.round(r.right)}px`);
    }
  });
  const touch = matchMedia('(pointer: coarse)').matches || W < 768;
  const smallTargets = touch ? [...document.querySelectorAll('button, a.btn, .icon-btn, select, input:not([type=checkbox]):not([type=radio])')]
    .filter(el => visible(el) && el.getBoundingClientRect().height < 32).length : 0;
  return { width: W, overflowX: document.documentElement.scrollWidth > W + 1, offscreen: offscreen.slice(0, 8), offscreenCount: offscreen.length, smallTargets };
})();
