/* ============================================================
   validate.js — server-side input validation helpers.
   Each helper throws an HttpError(400) with a readable message.
   ============================================================ */
class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

const isBlank = v => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

/** Trimmed string or null; enforces max length and optional pattern */
function str(value, field, { max = 500, min = 0, required = false, pattern, patternMsg } = {}) {
  if (isBlank(value)) {
    if (required) throw new HttpError(400, `${field} is required.`);
    return null;
  }
  if (typeof value !== 'string' && typeof value !== 'number') throw new HttpError(400, `${field} must be text.`);
  // strip control characters except tab/newline
  const s = String(value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  if (s.length < min) throw new HttpError(400, `${field} must be at least ${min} characters.`);
  if (s.length > max) throw new HttpError(400, `${field} must be at most ${max} characters.`);
  if (pattern && !pattern.test(s)) throw new HttpError(400, patternMsg || `${field} has an invalid format.`);
  return s;
}

function int(value, field, { required = false, min = -2147483648, max = 2147483647 } = {}) {
  if (isBlank(value)) {
    if (required) throw new HttpError(400, `${field} is required.`);
    return null;
  }
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${field} must be a whole number.`);
  return n;
}

function num(value, field, { required = false, min = -Infinity, max = Infinity } = {}) {
  if (isBlank(value)) {
    if (required) throw new HttpError(400, `${field} is required.`);
    return null;
  }
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) throw new HttpError(400, `${field} must be a number between ${min} and ${max}.`);
  return n;
}

function bool(value) {
  return value === true || value === 'true' || value === 1 || value === '1' || value === 'on';
}

function oneOf(value, field, allowed, { required = false, fallback = null } = {}) {
  if (isBlank(value)) {
    if (required) throw new HttpError(400, `${field} is required.`);
    return fallback;
  }
  if (!allowed.includes(value)) throw new HttpError(400, `${field} must be one of: ${allowed.join(', ')}.`);
  return value;
}

function date(value, field, { required = false } = {}) {
  if (isBlank(value)) {
    if (required) throw new HttpError(400, `${field} is required.`);
    return null;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value))) throw new HttpError(400, `${field} must be a date (YYYY-MM-DD).`);
  if (new Date(value) > new Date(Date.now() + 86400000)) throw new HttpError(400, `${field} cannot be in the future.`);
  return value;
}

function time(value, field) {
  if (isBlank(value)) return null;
  if (!/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(value)) throw new HttpError(400, `${field} must be a time (HH:MM).`);
  return value.slice(0, 5);
}

function url(value, field) {
  const s = str(value, field, { max: 300 });
  if (!s) return null;
  let u;
  try { u = new URL(s); } catch { throw new HttpError(400, `${field} must be a valid web address (https://…).`); }
  if (!['http:', 'https:'].includes(u.protocol)) throw new HttpError(400, `${field} must start with http:// or https://.`);
  return u.toString();
}

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
function email(value, field, opts = {}) {
  return str(value, field, { max: 254, pattern: EMAIL_RE, patternMsg: `${field} must be a valid email address.`, ...opts });
}

function phone(value, field) {
  return str(value, field, { max: 60, min: 3, pattern: /^[0-9+()\-.\s/]+(\s*(loc|local|ext)\.?\s*[0-9\s,/]+)?$/i,
    patternMsg: `${field} may contain only digits, spaces, and + ( ) - . / characters.` });
}

function code(value, field, opts = {}) {
  return str(value, field, { max: 40, min: 2, pattern: /^[a-z0-9_]+$/, patternMsg: `${field} may contain only lowercase letters, digits, and underscores.`, ...opts });
}

function color(value, field) {
  return str(value, field, { max: 7, pattern: /^#[0-9a-fA-F]{6}$/, patternMsg: `${field} must be a hex color such as #0f8a7e.` });
}

/** Array of strings (from JSON array or comma/newline separated text) */
function strList(value, field, { maxItems = 20, maxLen = 120 } = {}) {
  if (isBlank(value)) return [];
  const arr = Array.isArray(value) ? value : String(value).split(/[\n,]/);
  const out = [...new Set(arr.map(v => str(v, field, { max: maxLen })).filter(Boolean))];
  if (out.length > maxItems) throw new HttpError(400, `${field} accepts at most ${maxItems} entries.`);
  return out;
}

function idParam(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(404, 'Record not found.');
  return n;
}

module.exports = { HttpError, isBlank, str, int, num, bool, oneOf, date, time, url, email, phone, code, color, strList, idParam };
