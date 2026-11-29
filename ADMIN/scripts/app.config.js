/* ADMIN app settings used by the dev server, build, and tests */
module.exports = {
  name: 'ADMIN',
  defaultPort: 5174,
  // the only settings the browser receives (written to /env.js and %KEY% placeholders), with dev defaults
  publicEnv: {
    API_URL: 'http://localhost:3000',              // the shared BACKEND API
    PUBLIC_WEBSITE_URL: 'http://localhost:5173',    // the PUBLIC_WEBSITE app (public map, password reset, resident sign-in)
    // HTTPS origins of external WMS/WMTS/XYZ services, so Map layers can preview them (comma-separated)
    MAP_TILE_ORIGINS: ''
  },
  // "Use device GPS" in the coordinate tools
  permissionsPolicy: 'geolocation=(self), camera=(), microphone=(), payment=()',
  // the dashboard is never indexed by search engines
  extraHeaders: { 'X-Robots-Tag': 'noindex, nofollow' }
};
