/* ============================================================
   app.js — the shared REST API (exported for tests / serverless).
   Serves JSON under /api and uploaded images under /uploads only:
   the public website (PUBLIC_WEBSITE) and the admin dashboard
   (ADMIN) are separate applications hosted on their own.
   ============================================================ */
const express = require('express');
const helmet = require('helmet');
const session = require('express-session');
const PgSession = require('connect-pg-simple')(session);
const rateLimit = require('express-rate-limit');
const config = require('./config');
const db = require('./models/db');
const { pool } = db;
const { cors } = require('./middleware/cors');
const { notFound, errorHandler } = require('./middleware/errors');

const app = express();
app.disable('x-powered-by');
if (config.isProd) app.set('trust proxy', 1);

/* ---------- security headers: the API returns data, never pages ---------- */
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: { 'default-src': ["'none'"], 'frame-ancestors': ["'none'"], 'base-uri': ["'none'"], 'form-action': ["'none'"] }
  },
  crossOriginEmbedderPolicy: false,
  // JSON is read through CORS (not affected); uploaded images set their own policy below
  crossOriginResourcePolicy: { policy: 'same-site' },
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' }
}));
app.use((req, res, next) => { res.set('Permissions-Policy', 'geolocation=(), camera=(), microphone=(), payment=()'); next(); });

/* ---------- CORS for the public website and admin dashboard origins ---------- */
app.use(cors);

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false, limit: '100kb' }));

/* ---------- sessions (stored in PostgreSQL) ---------- */
app.use(session({
  name: 'lhc.sid',
  store: new PgSession({ pool, tableName: 'session', createTableIfMissing: false, pruneSessionInterval: 15 * 60 }),
  secret: config.sessionSecret,
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: {
    httpOnly: true,
    sameSite: config.cookieSameSite,
    secure: config.isProd || config.cookieSameSite === 'none',
    domain: config.cookieDomain,
    maxAge: config.sessionTtlMinutes * 60 * 1000
  }
}));

/* ---------- Admin Demo: a demo session's requests use the separate demo database ---------- */
app.use((req, res, next) => {
  if (req.session && req.session.demo) {
    if (!config.demoEnabled) { req.session.demo = false; req.session.user = null; return next(); }
    return db.runAs('demo', next);
  }
  next();
});

/* ---------- API ---------- */
app.get('/', (req, res) => res.json({
  name: 'Lipeño HealthConnect API',
  health: '/api/health',
  publicWebsite: config.publicWebsiteUrl,
  admin: config.adminUrl
}));
app.use('/api/', rateLimit({ windowMs: 60 * 1000, limit: 300, skip: () => config.isTest, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many requests. Please slow down.' } }));
app.get('/api/health', async (req, res) => {
  await pool.query('SELECT 1');
  res.json({ ok: true, time: new Date().toISOString() });
});
app.use('/api/public', require('./routes/public'));
app.use('/api/auth', require('./routes/auth'));
app.use('/api/demo', require('./routes/demo'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api/ogc', require('./routes/ogc'));   // OGC API - Features (public, read-only)
app.use('/api', notFound);

/* ---------- uploaded facility images (images only, never executed; embeddable by both frontends) ---------- */
app.use('/uploads', express.static(config.uploadDir, {
  index: false, dotfiles: 'deny', fallthrough: false, maxAge: '7d',
  setHeaders: res => {
    res.set('Content-Security-Policy', "default-src 'none'");
    res.set('Cross-Origin-Resource-Policy', 'cross-origin');
  }
}));

app.use(notFound);
app.use(errorHandler);

module.exports = app;
