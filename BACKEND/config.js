/* ============================================================
   config.js — reads and validates environment variables
   ============================================================ */
const path = require('path');
const paths = require('./paths');   // also loads BACKEND/.env

const env = process.env;
const isProd = env.NODE_ENV === 'production';
const isTest = env.NODE_ENV === 'test';

function required(name) {
  const v = env[name];
  if (!v || /CHANGE_ME/.test(v)) {
    throw new Error(`Environment variable ${name} is missing or still has its placeholder value. See .env.example.`);
  }
  return v;
}

const port = Number(env.PORT) || 3000;
const origin = (value, fallback) => (value || fallback).trim().replace(/\/+$/, '');

// The three applications are hosted separately: the API (this server), the public website, and
// the admin dashboard. Their addresses build email links, redirects, image URLs, and the CORS list.
const apiPublicUrl = origin(env.API_PUBLIC_URL, `http://localhost:${port}`);
const publicWebsiteUrl = origin(env.PUBLIC_WEBSITE_URL, 'http://localhost:5173');
const adminUrl = origin(env.ADMIN_URL, 'http://localhost:5174');
const corsOrigins = (env.CORS_ORIGINS ? env.CORS_ORIGINS.split(',') : [publicWebsiteUrl, adminUrl])
  .map(o => o.trim().replace(/\/+$/, '')).filter(Boolean);
const cookieSameSite = (env.COOKIE_SAMESITE || 'strict').toLowerCase();

const config = {
  isProd,
  isTest,
  port,
  apiPublicUrl,
  publicWebsiteUrl,
  adminUrl,
  corsOrigins,
  // "strict" or "lax" when the three apps share one registrable domain (api.example.com,
  // admin.example.com, example.com); "none" (HTTPS only) when they are on unrelated domains
  cookieSameSite,
  cookieDomain: env.COOKIE_DOMAIN || undefined,
  databaseUrl: required('DATABASE_URL'),
  databaseSsl: env.DATABASE_SSL === 'true',
  // separate database with sample data for the "Admin Demo"; demo sessions never touch DATABASE_URL
  demoDatabaseUrl: env.DEMO_DATABASE_URL || null,
  demoEnabled: !!env.DEMO_DATABASE_URL && env.DEMO_ENABLED !== 'false',
  sessionSecret: required('SESSION_SECRET'),
  sessionTtlMinutes: Number(env.SESSION_TTL_MINUTES) || 120,
  rememberMeDays: Number(env.REMEMBER_ME_DAYS) || 30,
  staleAfterDays: Number(env.STALE_AFTER_DAYS) || 180,
  uploadDir: path.resolve(paths.BACKEND_DIR, env.UPLOAD_DIR || 'uploads'),
  maxUploadBytes: (Number(env.MAX_UPLOAD_MB) || 5) * 1024 * 1024,
  databaseDir: paths.DATABASE_DIR,
  admin: {
    username: env.ADMIN_USERNAME || 'superadmin',
    email: env.ADMIN_EMAIL || 'admin@example.com',
    fullName: env.ADMIN_FULL_NAME || 'System Administrator',
    initialPassword: env.ADMIN_INITIAL_PASSWORD
  },
  mail: {
    // "smtp" when SMTP_HOST is set; otherwise "outbox" (messages saved to MAIL_OUTBOX_DIR); "memory" in tests
    transport: isTest ? 'memory' : (env.SMTP_HOST ? 'smtp' : 'outbox'),
    from: env.MAIL_FROM || 'Lipeño HealthConnect <no-reply@lipeno-healthconnect.local>',
    smtp: {
      host: env.SMTP_HOST,
      port: Number(env.SMTP_PORT) || 587,
      secure: env.SMTP_SECURE === 'true',
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined
    },
    outboxDir: path.resolve(paths.BACKEND_DIR, env.MAIL_OUTBOX_DIR || 'storage/mail-outbox'),
    logLinks: !isProd   // print verification/reset links to the console in development
  },
  geocoder: {
    url: env.GEOCODER_URL || 'https://nominatim.openstreetmap.org/search',
    email: env.GEOCODER_EMAIL || '',     // optional contact address sent to Nominatim (their usage policy recommends one)
    userAgent: 'LipenoHealthConnect/2.0 (healthcare GIS capstone project)'
  },
  pgDumpPath: env.PG_DUMP_PATH || 'pg_dump'
};

if (config.demoDatabaseUrl && config.demoDatabaseUrl === config.databaseUrl) {
  throw new Error('DEMO_DATABASE_URL must point to a different database than DATABASE_URL (demo data is kept separate).');
}
if (!['strict', 'lax', 'none'].includes(cookieSameSite)) {
  throw new Error('COOKIE_SAMESITE must be "strict", "lax", or "none".');
}
if (cookieSameSite === 'none' && isProd === false && !apiPublicUrl.startsWith('https://')) {
  console.warn('COOKIE_SAMESITE=none needs HTTPS: browsers reject SameSite=None cookies without the Secure flag.');
}
for (const o of corsOrigins) {
  if (o === '*' || !/^https?:\/\/[^/]+$/.test(o)) throw new Error(`CORS_ORIGINS entry "${o}" must be an exact origin such as https://admin.example.com (no wildcards or paths).`);
}
if (config.sessionSecret.length < 32) {
  throw new Error('SESSION_SECRET must be at least 32 characters long.');
}

module.exports = config;
