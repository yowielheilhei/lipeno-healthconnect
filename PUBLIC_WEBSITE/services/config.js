/* ============================================================
   config.js  —  front-end settings in one place. Edit freely.
   Facility categories, services, barangays, and districts now come
   from the database (GET /api/public/meta), so administrators can
   add new ones without touching this file.

   Addresses come from /env.js, which the app's dev server and build
   generate from its .env (API_URL, ADMIN_URL, PUBLIC_WEBSITE_URL).
   env.js holds addresses only, never secrets. An empty value means
   "this app's own origin".
   ============================================================ */
const APP_ENV = (typeof window !== 'undefined' && window.__APP_ENV__) || {};
const trimUrl = u => String(u || '').trim().replace(/\/+$/, '');
const API_BASE = trimUrl(APP_ENV.API_URL);

const CONFIG = {
  /** shared REST API (BACKEND), e.g. https://api.healthconnect.example.com */
  apiBase: API_BASE,
  apiUrl: path => `${API_BASE}${path}`,
  /** the other application's address ('' = same origin) */
  adminUrl: trimUrl(APP_ENV.ADMIN_URL),
  publicUrl: trimUrl(APP_ENV.PUBLIC_WEBSITE_URL),

  // Lipa City, Batangas (approximate center)
  center: [13.9411, 121.1631],
  zoom: 13,
  minZoom: 11,
  maxZoom: 19,
  // Keeps users from panning far away from Lipa City: [[south, west], [north, east]]
  maxBounds: [[13.78, 121.0], [14.08, 121.32]],

  api: {
    meta: `${API_BASE}/api/public/meta`,
    facilities: `${API_BASE}/api/public/facilities`,
    facility: code => `${API_BASE}/api/public/facilities/${encodeURIComponent(code)}`
  },
  // boundaries are served from the PostGIS database (simplified for display with a 3 m tolerance,
  // well below what is visible at city zoom levels)
  geo: {
    boundary: `${API_BASE}/api/public/gis/boundary?simplify=3`,
    barangays: `${API_BASE}/api/public/gis/barangays?simplify=3`,
    districts: `${API_BASE}/api/public/gis/districts?simplify=3`,
    layers: `${API_BASE}/api/public/gis/layers`,
    nearby: `${API_BASE}/api/public/gis/nearby`,
    ogc: `${API_BASE}/api/ogc`
  },

  // Base maps: free sources that allow this use with attribution. Their usage policies apply:
  //   OpenStreetMap  https://operations.osmfoundation.org/policies/tiles/ (no bulk downloading or prefetching;
  //                  the browser's normal HTTP cache is used, tiles are never cached by this app)
  //   Esri World Imagery / Transportation  attribution "Esri" and its data providers
  //   OpenTopoMap    CC-BY-SA, light use only (https://opentopomap.org/about)
  // In dark theme the standard OpenStreetMap tiles are darkened with a CSS filter (.dark-tiles), and the
  // light basemap is the same OpenStreetMap tiles desaturated (.light-tiles), so no extra provider is involved.
  tiles: {
    standard: {
      name: 'Standard (OpenStreetMap)',
      url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      attr: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    },
    light: {
      name: 'Light (grey OpenStreetMap)',
      url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      className: 'light-tiles',
      attr: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    },
    satellite: {
      name: 'Satellite (Esri World Imagery)',
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      attr: 'Imagery &copy; Esri, Maxar, Earthstar Geographics, and the GIS User Community'
    },
    terrain: {
      name: 'Terrain (OpenTopoMap)',
      url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
      subdomains: 'abc',
      maxNativeZoom: 17,
      attr: 'Map data &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, SRTM | Style &copy; <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)'
    }
  },
  overlays: {
    // road network reference overlay (transparent), useful over satellite imagery
    roads: {
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}',
      attr: 'Roads &copy; Esri, HERE, Garmin, &copy; OpenStreetMap contributors',
      maxNativeZoom: 19
    }
  },

  // radius search presets in kilometres ("custom" lets users type 0.1–50 km)
  radiusOptions: [0.5, 1, 3, 5, 10],

  // Default "offers this service" statuses for search and service filters
  defaultAvailability: ['offered', 'scheduled'],

  // Emergency contacts shown in the Emergency modal. Add verified local numbers here.
  emergencyContacts: [
    { name: 'National Emergency Hotline', number: '911' }
  ],

  routing: {
    // Public OSRM servers (free, fine for a capstone demo; self-host OSRM for heavy production use).
    // Each mode lists endpoints tried in order.
    driving: [
      'https://routing.openstreetmap.de/routed-car/route/v1/driving',
      'https://router.project-osrm.org/route/v1/driving'
    ],
    walking: [
      'https://routing.openstreetmap.de/routed-foot/route/v1/foot'
    ]
  },

  // "Open now" is computed in this time zone
  timeZone: 'Asia/Manila'
};
