/* PUBLIC_WEBSITE app settings used by the dev server, build, and tests */
module.exports = {
  name: 'PUBLIC_WEBSITE',
  defaultPort: 5173,
  // the only settings the browser receives (written to /env.js and %KEY% placeholders), with dev defaults
  publicEnv: {
    API_URL: 'http://localhost:3000',     // the shared BACKEND API
    ADMIN_URL: 'http://localhost:5174',    // the separately hosted ADMIN app ("Administrator sign-in" links)
    // HTTPS origins of external WMS/WMTS/XYZ services added in ADMIN > Map layers (comma-separated)
    MAP_TILE_ORIGINS: ''
  },
  // "Facilities near me" uses the browser location on this site
  permissionsPolicy: 'geolocation=(self), camera=(), microphone=(), payment=()',
  extraHeaders: {}
};
