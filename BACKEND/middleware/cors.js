/* ============================================================
   cors.js — lets the separately hosted public website and admin
   dashboard call this API with the session cookie.

   * Only origins listed in CORS_ORIGINS (default: PUBLIC_WEBSITE_URL
     and ADMIN_URL) receive Access-Control-Allow-* headers; browsers
     block every other site from reading API responses.
   * Credentials are allowed (the session cookie), so wildcards are
     never used.
   * State-changing requests that carry an Origin header from an
     unlisted site are refused outright. This adds to, and does not
     replace, the CSRF token and the SameSite cookie.
   ============================================================ */
const config = require('../config');

const ALLOWED_METHODS = 'GET, POST, PUT, PATCH, DELETE, OPTIONS';
const ALLOWED_HEADERS = 'Accept, Content-Type, X-CSRF-Token';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function isAllowedOrigin(origin) {
  return !!origin && config.corsOrigins.includes(origin);
}

function cors(req, res, next) {
  const origin = req.headers.origin;
  res.append('Vary', 'Origin');

  if (isAllowedOrigin(origin)) {
    res.set('Access-Control-Allow-Origin', origin);
    res.set('Access-Control-Allow-Credentials', 'true');
    res.set('Access-Control-Expose-Headers', 'Content-Disposition, RateLimit, RateLimit-Policy');
    if (req.method === 'OPTIONS') {
      res.set('Access-Control-Allow-Methods', ALLOWED_METHODS);
      res.set('Access-Control-Allow-Headers', ALLOWED_HEADERS);
      res.set('Access-Control-Max-Age', '600');
      return res.status(204).end();
    }
    return next();
  }

  // a browser on some other site: preflights get no CORS headers, writes are refused
  if (origin && origin !== 'null' && origin !== config.apiPublicUrl) {
    if (req.method === 'OPTIONS') return res.status(204).end();
    if (!SAFE_METHODS.has(req.method)) return res.status(403).json({ error: 'This origin is not allowed to use the API.' });
  }
  // sandboxed documents and file:// pages send "Origin: null"; they may only read
  if (origin === 'null' && !SAFE_METHODS.has(req.method)) return res.status(403).json({ error: 'This origin is not allowed to use the API.' });
  next();
}

module.exports = { cors, isAllowedOrigin };
