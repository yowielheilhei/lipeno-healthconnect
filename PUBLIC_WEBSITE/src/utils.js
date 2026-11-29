/* ============================================================
   utils.js  —  small helper functions (no DOM / map code here)
   ============================================================ */
const Utils = {
  escape(str) {
    return String(str ?? '').replace(/[&<>"']/g, c =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  },
  /** Only allows http(s) links (blocks javascript: and data: URLs from stored data) */
  safeUrl(url) {
    try {
      const u = new URL(url);
      return ['http:', 'https:'].includes(u.protocol) ? u.href : null;
    } catch { return null; }
  },
  norm(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  },

  /* ---------- metadata lookups (filled from /api/public/meta) ---------- */
  meta: { categories: [], serviceCategories: [], services: [], availability: [], operational: [], barangays: [], districts: [], ownershipTypes: [] },
  setMeta(m) {
    this.meta = { ...m, services: m.serviceCategories.flatMap(sc => sc.services.map(s => ({ ...s, categoryName: sc.name }))) };
  },
  categoryMeta(code) {
    return this.meta.categories.find(c => c.code === code) || { code, name: code, icon: 'map-pin', color: '#687076' };
  },
  serviceMeta(code) {
    return this.meta.services.find(s => s.code === code) || { code, name: code, icon: 'activity', synonyms: [] };
  },
  /** Label of the save button (bookmark icon + text) */
  saveLabel(saved) {
    return `${typeof Icon === 'function' ? Icon(saved ? 'bookmark-check' : 'bookmark', { size: 16 }) : ''} ${saved ? 'Saved' : 'Save'}`;
  },
  availabilityLabel(code) {
    const map = { offered: 'Offered', scheduled: 'Scheduled', temporarily_unavailable: 'Temporarily unavailable', referral_only: 'Referral only', not_offered: 'Not offered', pending_verification: 'Pending verification' };
    return map[code] || code;
  },

  /* ---------- Opening hours ---------- */
  DAYS: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
  DAY_LABELS: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],

  /** Current day index (0 = Sunday) + minutes since midnight in the configured time zone */
  nowInZone() {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: CONFIG.timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false
    }).formatToParts(new Date());
    const get = t => parts.find(p => p.type === t).value;
    const day = this.DAYS.indexOf(get('weekday').slice(0, 3).toLowerCase());
    return { day, minutes: (parseInt(get('hour'), 10) % 24) * 60 + parseInt(get('minute'), 10) };
  },

  toMinutes(hhmm) { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; },
  fmtTime(hhmm) {
    if (!hhmm) return '';
    const [h, m] = hhmm.split(':').map(Number);
    return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
  },

  /** True when one opening interval covers the given day/minute (handles past-midnight closing) */
  _inInterval(h, day, minutes) {
    if (h.closed || !h.opens || !h.closes) return false;
    const a = this.toMinutes(h.opens), b = this.toMinutes(h.closes);
    if (b > a) return h.day === day && minutes >= a && minutes < b;
    // overnight: e.g. 20:00-06:00
    return (h.day === day && minutes >= a) || (h.day === (day + 6) % 7 && minutes < b);
  },

  /** Today's date (YYYY-MM-DD) in the configured time zone */
  todayInZone() {
    return new Intl.DateTimeFormat('en-CA', { timeZone: CONFIG.timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  },
  /** Holiday closure or special schedule that covers today, if any */
  exceptionToday(f) {
    const t = this.todayInZone();
    return (f.scheduleExceptions || []).find(e => e.startDate <= t && (e.endDate || e.startDate) >= t) || null;
  },

  /** Returns { state: 'open' | 'closed' | 'limited' | 'unknown', label } */
  status(f) {
    if (f.operationalStatus === 'temporarily_closed') return { state: 'closed', label: 'Temporarily closed' };
    const ex = this.exceptionToday(f);
    if (ex) {
      if (ex.closed || !ex.opens || !ex.closes) return { state: 'closed', label: `Closed today · ${ex.description}` };
      const { minutes } = this.nowInZone();
      const a = this.toMinutes(ex.opens), b = this.toMinutes(ex.closes);
      const open = b > a ? minutes >= a && minutes < b : minutes >= a || minutes < b;
      if (open) return { state: 'open', label: `Open now · special hours until ${this.fmtTime(ex.closes)}` };
      return { state: 'closed', label: minutes < a ? `Closed · opens ${this.fmtTime(ex.opens)} today (special hours)` : `Closed · ${ex.description}` };
    }
    if (f.is24Hours) return { state: 'open', label: 'Open 24 hours' };
    const hours = (f.hours || []).filter(h => !h.closed);
    if (!hours.length) return { state: 'unknown', label: 'Hours not published' };
    const { day, minutes } = this.nowInZone();
    const current = hours.find(h => this._inInterval(h, day, minutes));
    if (current) return { state: 'open', label: `Open now · closes ${this.fmtTime(current.closes)}` };
    const todayLater = hours.filter(h => h.day === day && this.toMinutes(h.opens) > minutes)
      .sort((a, b) => this.toMinutes(a.opens) - this.toMinutes(b.opens))[0];
    if (todayLater) return { state: 'closed', label: `Closed · opens ${this.fmtTime(todayLater.opens)}` };
    for (let i = 1; i <= 7; i++) {
      const d = (day + i) % 7;
      const next = hours.filter(h => h.day === d).sort((a, b) => this.toMinutes(a.opens) - this.toMinutes(b.opens))[0];
      if (next) return { state: 'closed', label: `Closed · opens ${i === 1 ? 'tomorrow' : this.DAY_LABELS[d]} ${this.fmtTime(next.opens)}` };
    }
    return { state: 'closed', label: 'Closed' };
  },
  isOpenNow(f) { return this.status(f).state === 'open'; },
  opensOnWeekend(f) { return f.is24Hours || (f.hours || []).some(h => !h.closed && (h.day === 0 || h.day === 6)); },

  /* ---------- Distance ---------- */
  haversineKm(a, b) {
    const R = 6371, rad = x => x * Math.PI / 180;
    const dLat = rad(b[0] - a[0]), dLng = rad(b[1] - a[1]);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  },
  distanceTo(from, f) { return from && f.location ? this.haversineKm(from, [f.location.lat, f.location.lng]) : null; },
  formatKm(km) { return km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`; },
  formatMinutes(sec) {
    const m = Math.max(1, Math.round(sec / 60));
    return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
  },
  formatDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso.length === 10 ? iso + 'T00:00:00+08:00' : iso);
    return d.toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric', timeZone: CONFIG.timeZone });
  },
  daysSince(iso) { return iso ? Math.floor((Date.now() - new Date(iso + 'T00:00:00+08:00').getTime()) / 86400000) : null; },

  /* ---------- Saved facilities (browser localStorage, keyed by facility code) ---------- */
  savedIds() {
    try { return JSON.parse(localStorage.getItem('hc_saved') || '[]'); } catch { return []; }
  },
  toggleSaved(id) {
    const ids = this.savedIds();
    const i = ids.indexOf(id);
    i === -1 ? ids.push(id) : ids.splice(i, 1);
    try { localStorage.setItem('hc_saved', JSON.stringify(ids)); } catch { /* storage blocked */ }
    return i === -1; // true when now saved
  },
  isSaved(id) { return this.savedIds().includes(id); },

  /* ---------- Misc ---------- */
  debounce(fn, ms = 200) {
    let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  },
  telHref(phone) { return 'tel:' + String(phone).replace(/(loc|local|ext).*$/i, '').replace(/[^\d+]/g, ''); },
  googleMapsUrl(f, from = null, mode = 'driving') {
    const p = new URLSearchParams({ api: '1', destination: `${f.location.lat},${f.location.lng}`, travelmode: mode === 'walking' ? 'walking' : 'driving' });
    if (from) p.set('origin', `${from[0]},${from[1]}`);
    return `https://www.google.com/maps/dir/?${p.toString()}`;
  }
};
