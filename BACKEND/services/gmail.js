/* ============================================================
   gmail.js — sends email through the Gmail API over HTTPS.

   Used when GMAIL_REFRESH_TOKEN is set. Hosts that block the SMTP
   ports (for example Render's free plan) can still reach Google's
   HTTPS API. The refresh token comes from `npm run mail:gmail-auth`
   and only allows sending mail (scope gmail.send).
   ============================================================ */
const config = require('../config');

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SEND_URL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';
let cached = { token: null, expires: 0 };

async function accessToken() {
  if (cached.token && Date.now() < cached.expires - 60_000) return cached.token;
  const { clientId, clientSecret, refreshToken } = config.mail.gmail;
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new Error(`Google refused the Gmail credentials (${data.error_description || data.error || res.status}). Run npm run mail:gmail-auth again.`);
  }
  cached = { token: data.access_token, expires: Date.now() + (Number(data.expires_in) || 3600) * 1000 }; 
  return cached.token;
}

/** Sends one complete RFC 822 message (Buffer or string). */
async function sendRaw(message) {
  const raw = Buffer.from(message).toString('base64url');
  const res = await fetch(SEND_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) cached = { token: null, expires: 0 };
    throw new Error(`Gmail API ${res.status}: ${(data.error && data.error.message) || 'request failed'}`);
  }
  return data; // { id, threadId, labelIds }
}

module.exports = { sendRaw };
