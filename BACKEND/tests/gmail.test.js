/* Gmail API transport: token refresh, raw message encoding, and error reporting (fetch is mocked). */
process.env.NODE_ENV = 'test';
const test = require('node:test');
const assert = require('node:assert/strict');
const config = require('../config');
const gmail = require('../services/gmail');

const realFetch = global.fetch;
test.after(() => { global.fetch = realFetch; });
config.mail.gmail = { clientId: 'cid', clientSecret: 'csecret', refreshToken: 'rtoken' };

test('sends the message as base64url with a refreshed access token', async () => {
  const calls = [];
  global.fetch = async (url, opts) => {
    calls.push({ url, opts });
    if (url.includes('oauth2')) return { ok: true, json: async () => ({ access_token: 'at-1', expires_in: 3600 }) };
    return { ok: true, json: async () => ({ id: 'm1' }) };
  };
  const msg = 'From: a@example.com\r\nTo: b@example.com\r\nSubject: Hi\r\n\r\nHello ~~ ??';
  const out = await gmail.sendRaw(Buffer.from(msg));
  assert.equal(out.id, 'm1');
  const body = new URLSearchParams(calls[0].opts.body);
  assert.equal(body.get('grant_type'), 'refresh_token');
  assert.equal(body.get('refresh_token'), 'rtoken');
  assert.equal(calls[1].opts.headers.Authorization, 'Bearer at-1');
  const raw = JSON.parse(calls[1].opts.body).raw;
  assert.match(raw, /^[A-Za-z0-9_-]+$/);
  assert.equal(Buffer.from(raw, 'base64url').toString(), msg);

  // the access token is reused while it is valid
  calls.length = 0;
  await gmail.sendRaw('x');
  assert.equal(calls.length, 1);
});

test('reports a Gmail API error', async () => {
  global.fetch = async () => ({ ok: false, status: 403, json: async () => ({ error: { message: 'Insufficient Permission' } }) });
  await assert.rejects(gmail.sendRaw('x'), /Gmail API 403: Insufficient Permission/);
});
