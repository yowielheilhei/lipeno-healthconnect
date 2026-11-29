/* ============================================================
   filters.js  —  filter state + logic (no DOM code here)
   Every filter combines with AND; options inside one filter
   (e.g. several facility types) combine with OR.
   ============================================================ */
const Filters = {
  state: null,

  defaults() {
    return {
      categories: new Set(Utils.meta.categories.map(c => c.code)),   // all types ON
      ownership: new Set(Utils.meta.ownershipTypes.map(o => o.code)), // public + private
      services: new Set(),                                             // none required
      availability: new Set(CONFIG.defaultAvailability),               // what counts as "offers"
      operational: new Set(Utils.meta.operational.map(o => o.code)),
      barangay: '',
      district: '',
      radius: null,   // { center: [lat, lng], km, distances: Map(code -> metres from the database) }
      openNow: false,
      open24: false,
      weekends: false,
      query: ''
    };
  },

  init() { this.state = this.defaults(); },
  reset() { this.state = this.defaults(); },

  /** Number of filters that differ from the defaults (shown as a badge) */
  activeCount() {
    const s = this.state, d = this.defaults();
    let n = 0;
    if (s.categories.size !== d.categories.size) n++;
    if (s.ownership.size !== d.ownership.size) n++;
    n += s.services.size;
    if ([...s.availability].sort().join() !== [...d.availability].sort().join()) n++;
    if (s.operational.size !== d.operational.size) n++;
    if (s.barangay) n++;
    if (s.district) n++;
    if (s.radius) n++;
    if (s.openNow) n++;
    if (s.open24) n++;
    if (s.weekends) n++;
    return n;
  },

  /** If the whole query is a service name or keyword (e.g. "CT scan", "bakuna"), return that service */
  serviceFromQuery(q) {
    const n = Utils.norm(q);
    if (n.length < 2) return null;
    return Utils.meta.services.find(s => Utils.norm(s.name) === n || (s.synonyms || []).some(x => Utils.norm(x) === n)) || null;
  },

  offers(f, code) {
    return (f.services || []).some(s => s.code === code && this.state.availability.has(s.status));
  },

  haystack(f) {
    const svc = (f.services || []).filter(s => this.state.availability.has(s.status)).flatMap(s => {
      const m = Utils.serviceMeta(s.code);
      return [s.name, ...(m.synonyms || [])];
    });
    return Utils.norm([
      f.name, ...(f.alternateNames || []), f.code, f.category.name, f.ownership && f.ownership.name,
      f.address.full, f.address.district && f.address.district.name, f.managingInstitution, ...svc
    ].join(' '));
  },

  /** Returns the facilities that pass every active filter */
  apply(all, userLatLng) {
    const s = this.state;
    const q = s.query.trim();
    const queryService = this.serviceFromQuery(q);
    const tokens = queryService ? [] : Utils.norm(q).split(' ').filter(Boolean);

    return all.filter(f => {
      // a facility matches a type through its primary or any additional category
      if (!s.categories.has(f.category.code) && !(f.additionalCategories || []).some(a => s.categories.has(a.code))) return false;
      if (f.ownership && !s.ownership.has(f.ownership.code)) return false;
      if (!s.operational.has(f.operationalStatus)) return false;
      for (const code of s.services) if (!this.offers(f, code)) return false;   // AND logic
      if (queryService && !this.offers(f, queryService.code)) return false;
      if (s.barangay && !(f.address.barangay && String(f.address.barangay.id) === s.barangay)) return false;
      if (s.district && !(f.address.district && f.address.district.code === s.district)) return false;
      if (s.open24 && !f.is24Hours) return false;
      if (s.weekends && !Utils.opensOnWeekend(f)) return false;
      if (s.openNow && !Utils.isOpenNow(f)) return false;
      // radius search: membership comes from the PostGIS ST_DWithin query
      if (s.radius && !s.radius.distances.has(f.code)) return false;
      if (tokens.length) {
        const hay = this.haystack(f);
        if (!tokens.every(t => hay.includes(t))) return false;
      }
      return true;
    });
  },

  /** How many published facilities have each category / service (for sidebar counts) */
  counts(all) {
    const categories = {}, services = {};
    all.forEach(f => {
      for (const code of new Set([f.category.code, ...(f.additionalCategories || []).map(a => a.code)])) categories[code] = (categories[code] || 0) + 1;
      (f.services || []).forEach(sv => {
        if (this.state.availability.has(sv.status)) services[sv.code] = (services[sv.code] || 0) + 1;
      });
    });
    return { categories, services };
  }
};
