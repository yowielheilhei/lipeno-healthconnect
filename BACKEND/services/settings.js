/* ============================================================
   settings.js — system settings stored in system_settings
   (cached for 30 s so every request does not hit the database)
   ============================================================ */
const db = require('../models/db');
const config = require('../config');
const { HttpError } = require('./validate');

/** key → { type, validate(value) → normalised value, public } */
const SCHEMA = {
  registration_enabled:       { type: 'boolean', public: true },
  require_email_verification: { type: 'boolean', public: false },
  stale_after_days:           { type: 'integer', min: 7, max: 3650, public: false },
  location_overlap_meters:    { type: 'integer', min: 1, max: 200, public: false },
  site_contact_email:         { type: 'email', public: true },
  public_notice:              { type: 'text', max: 500, public: true },
  show_admin_names_publicly:  { type: 'boolean', public: false }
};

const DEFAULTS = {
  registration_enabled: true, require_email_verification: true, stale_after_days: config.staleAfterDays,
  location_overlap_meters: 10, site_contact_email: '', public_notice: '', show_admin_names_publicly: false
};

// one cache per database (main / demo), so demo settings never leak into the real site
const caches = new Map();

async function all() {
  const key = db.contextKey();
  const hit = caches.get(key);
  if (hit && Date.now() - hit.at < 30000) return hit.value;
  const out = { ...DEFAULTS };
  try {
    const { rows } = await db.query('SELECT key, value FROM system_settings');
    for (const r of rows) if (r.key in SCHEMA) out[r.key] = r.value;
  } catch { /* table missing before migration 004: defaults */ }
  caches.set(key, { value: out, at: Date.now() });
  return out;
}

async function get(key) { return (await all())[key]; }

async function publicSettings() {
  const s = await all();
  return Object.fromEntries(Object.entries(s).filter(([k]) => SCHEMA[k] && SCHEMA[k].public));
}

function normalise(key, value) {
  const s = SCHEMA[key];
  if (!s) throw new HttpError(400, `Unknown setting "${key}".`);
  switch (s.type) {
    case 'boolean': return value === true || value === 'true' || value === 1 || value === '1' || value === 'on';
    case 'integer': {
      const n = Number(value);
      if (!Number.isInteger(n) || n < s.min || n > s.max) throw new HttpError(400, `${key} must be a whole number from ${s.min} to ${s.max}.`);
      return n;
    }
    case 'email': {
      const v = String(value ?? '').trim();
      if (v && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) throw new HttpError(400, `${key} must be an email address or empty.`);
      return v;
    }
    default: {
      const v = String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim();
      if (v.length > (s.max || 500)) throw new HttpError(400, `${key} is too long.`);
      return v;
    }
  }
}

async function update(changes, userId, client = db) {
  const applied = {};
  for (const [key, value] of Object.entries(changes)) {
    const v = normalise(key, value);
    await client.query(
      `INSERT INTO system_settings (key, value, updated_by, updated_at) VALUES ($1, $2::jsonb, $3, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [key, JSON.stringify(v), userId]);
    applied[key] = v;
  }
  caches.delete(db.contextKey());
  return applied;
}

module.exports = { all, get, publicSettings, update, SCHEMA, invalidate: () => caches.clear() };
