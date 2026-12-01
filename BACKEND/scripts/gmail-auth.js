#!/usr/bin/env node
/* ============================================================
   gmail-auth.js — connects a Gmail account for sending the site's
   emails through the Gmail API (no SMTP ports needed).

   Usage:
     npm run mail:gmail-auth -- --credentials "C:\path\client_secret_....json"

   1. Reads the OAuth client file downloaded from Google Cloud
      (Credentials → OAuth client ID → Desktop app → Download JSON).
   2. Opens Google's consent page; sign in with the Gmail account that
      should send the emails and allow "Send email on your behalf".
   3. Saves GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN and
      MAIL_FROM to BACKEND/.env (git-ignored) and prints the same four
      values once so they can be entered in the hosting provider.
   The token can only send email; it cannot read the mailbox.
   ============================================================ */
const fs = require('fs');
const http = require('http');
const { execFile } = require('child_process');
const paths = require('../paths');

const SCOPE = 'https://www.googleapis.com/auth/gmail.send';
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, arr) => {
  if (a.startsWith('--')) acc.push([a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : 'true']);
  return acc;
}, []));

function fail(msg) { console.error(`\n${msg}\n`); process.exit(1); }

function readClient() {
  if (!args.credentials) fail('Required: --credentials "<path to the client_secret_....json file from Google Cloud>"');
  let json;
  try { json = JSON.parse(fs.readFileSync(args.credentials.replace(/^"|"$/g, ''), 'utf8')); }
  catch (e) { fail(`Could not read the credentials file: ${e.message}`); }
  const c = json.installed || json.web;
  if (!c || !c.client_id || !c.client_secret) fail('This file is not an OAuth client file. Download it from Google Cloud → Credentials → your OAuth client → Download JSON.');
  if (!json.installed) console.warn('Note: this client is not a "Desktop app" client; if Google reports a redirect error, create a Desktop app client instead.');
  return { clientId: c.client_id, clientSecret: c.client_secret };
}

/** Sets KEY=value lines in BACKEND/.env, replacing existing ones. */
function saveEnv(values) {
  let text = fs.existsSync(paths.ENV_FILE) ? fs.readFileSync(paths.ENV_FILE, 'utf8') : '';
  for (const [k, v] of Object.entries(values)) {
    const line = `${k}=${v}`;
    const re = new RegExp(`^${k}=.*$`, 'm');
    text = re.test(text) ? text.replace(re, line) : `${text.replace(/\s*$/, '')}\n${line}\n`;
  }
  fs.writeFileSync(paths.ENV_FILE, text);
}

async function exchange(client, code, redirectUri) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: client.clientId, client_secret: client.clientSecret, redirect_uri: redirectUri, grant_type: 'authorization_code' })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) fail(`Google did not issue a token: ${data.error_description || data.error || res.status}`);
  if (!data.refresh_token) fail('Google did not return a refresh token. Remove the app at https://myaccount.google.com/permissions and run this again.');
  return data;
}

async function senderAddress(accessToken) {
  // gmail.send cannot read the profile; ask the token info endpoint for the email instead
  const res = await fetch(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(accessToken)}`);
  const data = await res.json().catch(() => ({}));
  return data.email || null;
}

(async () => {
  const client = readClient();
  const server = http.createServer();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const redirectUri = `http://127.0.0.1:${server.address().port}`;
  const state = require('crypto').randomBytes(16).toString('hex');
  const authUrl = 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
    client_id: client.clientId, redirect_uri: redirectUri, response_type: 'code', scope: `${SCOPE} email`,
    access_type: 'offline', prompt: 'consent', state
  });

  console.log('\nOpening Google in your browser. Sign in with the Gmail account that should send the emails,');
  console.log('then allow the app to send email. If the browser does not open, copy this address into it:\n');
  console.log(authUrl + '\n');
  if (process.platform === 'win32') execFile('cmd', ['/c', 'start', '', authUrl.replace(/&/g, '^&')]);
  else execFile(process.platform === 'darwin' ? 'open' : 'xdg-open', [authUrl]);

  const code = await new Promise(resolve => {
    server.on('request', (req, res) => {
      const u = new URL(req.url, redirectUri);
      if (!u.searchParams.has('code') && !u.searchParams.has('error')) { res.writeHead(404).end(); return; }
      const ok = u.searchParams.get('state') === state && u.searchParams.get('code');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<p style="font-family:sans-serif">${ok ? 'Gmail is connected. You can close this tab and return to the terminal.' : 'Google did not grant access. Return to the terminal.'}</p>`);
      resolve(ok ? u.searchParams.get('code') : null);
    });
  });
  server.close();
  if (!code) fail('Access was not granted.');

  const tokens = await exchange(client, code, redirectUri);
  const email = await senderAddress(tokens.access_token);
  const values = {
    GMAIL_CLIENT_ID: client.clientId,
    GMAIL_CLIENT_SECRET: client.clientSecret,
    GMAIL_REFRESH_TOKEN: tokens.refresh_token,
    MAIL_FROM: `Lipeño HealthConnect <${email || 'your-address@gmail.com'}>`
  };
  saveEnv(values);
  console.log(`Connected${email ? ` as ${email}` : ''}. Saved to BACKEND/.env (local).\n`);
  console.log('For the live API, add these four variables in Render (Environment → Edit).');
  console.log('They are shown once here; keep them private:\n');
  for (const [k, v] of Object.entries(values)) console.log(`  ${k}\n  ${v}\n`);
  console.log('Then send a test: npm run mail:test -- --to you@example.com');
})().catch(e => fail(e.message));
