#!/usr/bin/env node
/* ============================================================
   init-env.js — first-time local setup helper.
   Creates .env from .env.example with freshly generated secrets
   (database password, session secret, initial admin password) and
   writes DATABASE/setup/00_create_role_and_database.local.sql with the
   database password filled in. Both files are git-ignored.
   Refuses to overwrite an existing .env.
   ============================================================ */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const root = path.join(__dirname, '..');   // BACKEND
const SETUP_DIR = path.join(root, '..', 'DATABASE', 'setup');
const envPath = path.join(root, '.env');
if (fs.existsSync(envPath)) {
  console.log('.env already exists; nothing changed.');
  process.exit(0);
}
const rand = (n, alphabet = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789') =>
  Array.from(crypto.randomBytes(n), b => alphabet[b % alphabet.length]).join('');

const dbPassword = rand(24);
const adminPassword = `${rand(5)}-${rand(5)}-${rand(5)}-7`;
let env = fs.readFileSync(path.join(root, '.env.example'), 'utf8');
env = env
  .replace('postgres://lipeno_app:CHANGE_ME@', `postgres://lipeno_app:${dbPassword}@`)
  .replace('SESSION_SECRET=CHANGE_ME_TO_A_LONG_RANDOM_STRING', `SESSION_SECRET=${crypto.randomBytes(48).toString('hex')}`)
  .replace('ADMIN_INITIAL_PASSWORD=CHANGE_ME_INITIAL_PASSWORD', `ADMIN_INITIAL_PASSWORD=${adminPassword}`)
  .replace('ADMIN_EMAIL=admin@example.com', 'ADMIN_EMAIL=admin@lipeno-healthconnect.local');
fs.writeFileSync(envPath, env);

const sql = fs.readFileSync(path.join(SETUP_DIR, '00_create_role_and_database.sql'), 'utf8')
  .replaceAll('__APP_DB_PASSWORD__', dbPassword);
fs.writeFileSync(path.join(SETUP_DIR, '00_create_role_and_database.local.sql'), sql);

console.log('Created .env (secrets generated) and DATABASE/setup/00_create_role_and_database.local.sql.');
console.log('The initial Super Administrator password is ADMIN_INITIAL_PASSWORD in .env.');
