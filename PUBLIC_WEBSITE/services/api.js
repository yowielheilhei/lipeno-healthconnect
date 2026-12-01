/* ============================================================
   api.js  —  fetch wrapper for the public API (map data)
   Requests time out after 20 s so a slow connection shows an error
   with a Retry button instead of an endless spinner.
   ============================================================ */
const Api = {
  TIMEOUT_MS: 20000,

  async _fetch(url, opts = {}) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.TIMEOUT_MS);
    try {
      // credentials: the API is on another origin; the session cookie identifies the signed-in account
      return await fetch(url, { ...opts, credentials: 'include', signal: ctrl.signal });
    } catch (e) {
      throw new Error(e.name === 'AbortError'
        ? 'The server is taking too long to respond. Check your connection and try again.'
        : 'Cannot reach the server. Check your internet connection and try again.');
    } finally { clearTimeout(timer); }
  },

  async get(url) {
    const res = await this._fetch(url, { headers: { Accept: 'application/json' } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || data.description || `Request failed (${res.status}).`);
    return data;
  },
  meta() { return this.get(CONFIG.api.meta); },
  facilities() { return this.get(CONFIG.api.facilities).then(d => d.facilities || []); },
  facility(code) { return this.get(CONFIG.api.facility(code)); },
  async geojson(url) {
    try {
      const res = await this._fetch(url, { headers: { Accept: 'application/geo+json, application/json' } });
      return res.ok ? res.json() : null;
    } catch { return null; }
  }
};
