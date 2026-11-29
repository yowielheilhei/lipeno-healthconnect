/* ============================================================
   icons.js — Lucide icons (https://lucide.dev, ISC license) as
   inline SVG. Load after lucide.min.js.
     Icon('hospital')                 → '<svg …>' string for templates
     Icon('x', { size: 16, label: 'Close' })
     <i data-icon="map-pin"></i>      → replaced on page load (static HTML)
   Unknown names fall back to a neutral circle; names are only used
   as lookup keys, never inserted into the markup.
   ============================================================ */
const Icons = {
  cache: new Map(),
  pascal: n => String(n || '').split('-').map(p => p.charAt(0).toUpperCase() + p.slice(1)).join(''),
  has(name) { return !!(window.lucide && window.lucide.icons[this.pascal(name)]); },

  svg(name, { size = 18, cls = '', label = '' } = {}) {
    if (!window.lucide) return '';
    const key = `${name}|${size}|${cls}|${label}`;
    if (this.cache.has(key)) return this.cache.get(key);
    const node = lucide.icons[this.pascal(name)] || lucide.icons.Circle;
    const el = lucide.createElement(node);
    el.setAttribute('width', size);
    el.setAttribute('height', size);
    el.setAttribute('class', `icon${cls ? ' ' + cls : ''}`);
    el.setAttribute('focusable', 'false');
    if (label) { el.setAttribute('role', 'img'); el.setAttribute('aria-label', label); }
    else el.setAttribute('aria-hidden', 'true');
    const html = el.outerHTML;
    this.cache.set(key, html);
    return html;
  },

  /** Replaces <i data-icon="name" data-size="20"> placeholders inside root */
  hydrate(root = document) {
    root.querySelectorAll('i[data-icon]').forEach(i => {
      const t = document.createElement('template');
      t.innerHTML = Icons.svg(i.dataset.icon, { size: Number(i.dataset.size) || 18, cls: i.className, label: i.getAttribute('aria-label') || '' });
      if (t.content.firstChild) i.replaceWith(t.content.firstChild);
    });
  }
};
const Icon = (name, opts) => Icons.svg(name, opts);

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => Icons.hydrate());
else Icons.hydrate();
