# BACKEND: shared REST API

The single API used by both frontends:
[PUBLIC_WEBSITE](../PUBLIC_WEBSITE/README.md) (residents) and [ADMIN](../ADMIN/README.md) (the dashboard). It is
the only part of the system that holds credentials or talks to PostgreSQL. It serves JSON under `/api` and uploaded
facility images under `/uploads`, and no HTML pages.

| | |
|---|---|
| Runtime | Node.js 20+ (tested on 26), Express 5 |
| Database | PostgreSQL 13+ with PostGIS (tested on 18.6 / 3.7.0). Schema in [../DATABASE](../DATABASE/README.md) |
| Sessions | express-session + connect-pg-simple (table `session`), cookie `lhc.sid` (HttpOnly, SameSite, Secure in production) |
| Security | helmet, CORS allow-list, CSRF tokens, rate limits, bcrypt, role checks on every admin route, parameterized SQL |
| API reference | [docs/API.md](../docs/API.md) |

## Folder layout

```
BACKEND/
├─ index.js             starts the HTTP server (port PORT)
├─ app.js               Express app: headers, CORS, sessions, routes, /uploads
├─ config.js            reads and validates .env (URLs of the three apps, CORS, cookies, database, mail)
├─ paths.js             folder locations (DATABASE_DIR, migrations, seeds, boundary files)
├─ routes/              public.js · auth.js · ogc.js · admin/ (dashboard, facilities, services, catalog, gis,
│                       users, settings, logs, transfer). Each route module holds its handlers (controllers)
├─ middleware/          auth.js (session user, roles, CSRF) · cors.js (allowed origins) · errors.js
├─ models/              db.js (PostgreSQL pool and transactions)
│                       facilities.js (facility data access, validation, workflow) · constants.js
├─ services/            activity (audit log) · geo (boundaries, point-in-polygon)
│                       mailer · settings · spatial (PostGIS / portable engine) · tokens · validate
├─ scripts/             migrate, seed, backup, export-schema, create-admin, reset-password, list-accounts, e2e-check, init-env, setup-sql,
│                       build-seed-data, verification-report
├─ tests/               unit.test.js (no database) · api.test.js (integration, real database)
├─ deploy/              nginx-api.conf (reverse proxy) · lipeno-api.service (systemd)
├─ uploads/             facility images (git-ignored)
├─ storage/mail-outbox/ development emails as .eml files (git-ignored)
├─ backups/             pg_dump files (git-ignored)
└─ .env.example         every setting, documented
```

The DATABASE folder must sit next to BACKEND (or set `DATABASE_DIR`): the migration runner, seeder, and boundary
fallback read from it.

## Setup (Windows, development)

```powershell
cd BACKEND
```
```powershell
npm install
```
```powershell
npm run env:init
```

`env:init` creates `BACKEND/.env` with generated secrets (database password, session secret, initial admin password)
and `DATABASE/setup/00_create_role_and_database.local.sql`. Then create the database: see
[DATABASE/README.md](../DATABASE/README.md). With the project's development cluster:

```powershell
powershell -ExecutionPolicy Bypass -File ..\DATABASE\scripts\dev-db.ps1 init
```
```powershell
npm run db:setup
```
```powershell
npm start
```

The start-up log prints the API address, the two frontend addresses, the CORS origins, the spatial engine, email
delivery. Then start the frontends ([PUBLIC_WEBSITE](../PUBLIC_WEBSITE/README.md),
[ADMIN](../ADMIN/README.md)).

## Environment variables

All settings live in `BACKEND/.env` (never committed, never sent to a browser). See [.env.example](.env.example).

| Variable | Purpose |
|---|---|
| `PORT` | Listening port (default 3000) |
| `API_PUBLIC_URL` | This API's address as browsers reach it. Used for absolute image URLs |
| `PUBLIC_WEBSITE_URL` | The PUBLIC_WEBSITE app. Used in verification, reset, and invitation email links |
| `ADMIN_URL` | The ADMIN app. Administrators are redirected here after signing in or accepting an invitation |
| `CORS_ORIGINS` | Comma-separated exact origins allowed to call the API with cookies (default: the two URLs above) |
| `COOKIE_SAMESITE` | `strict` (default) or `lax` when all apps share one registrable domain; `none` (HTTPS only) for unrelated domains |
| `COOKIE_DOMAIN` | Optional. Leave empty so the cookie belongs to the API host only |
| `DATABASE_URL`, `DATABASE_SSL` | Production PostgreSQL database (`DATABASE_SSL=true` for hosted databases that need TLS) |
| `SESSION_SECRET` | 32+ random characters for signing the session cookie |
| `SESSION_TTL_MINUTES`, `REMEMBER_ME_DAYS` | Idle session lifetime (administrators) and residents' "remember me" |
| `ADMIN_USERNAME`, `ADMIN_EMAIL`, `ADMIN_FULL_NAME`, `ADMIN_INITIAL_PASSWORD` | First Super Administrator (created by `db:seed` if none exists; must change the password at first sign-in) |
| `MAIL_FROM`, `GMAIL_*`, `SMTP_*`, `MAIL_OUTBOX_DIR` | Outgoing email: Gmail API when `GMAIL_REFRESH_TOKEN` is set, else SMTP when `SMTP_HOST` is set, else messages are saved to the outbox |
| `GEOCODER_EMAIL`, `GEOCODER_URL` | OpenStreetMap Nominatim (admin address search, called by the server) |
| `STALE_AFTER_DAYS`, `UPLOAD_DIR`, `MAX_UPLOAD_MB` | Stale-record threshold, image folder, image size limit |
| `PG_DUMP_PATH` | `pg_dump` location for backups and `db:schema` |
| `DATABASE_DIR` | Optional location of the DATABASE folder (default `../DATABASE`) |

## Scripts

| Command | Description |
|---|---|
| `npm start` / `npm run dev` | Start the API (`dev` restarts on file changes) |
| `npm test` | Unit tests, plus integration tests when the database is reachable |
| `npm run env:init` | Create `.env` with generated secrets |
| `npm run db:migrate` | Apply pending migrations from `DATABASE/migrations` (automatic backup before destructive ones) |
| `npm run db:seed` | Load barangays, boundaries, the first Super Administrator, and research facilities as drafts (idempotent) |
| `npm run db:setup` | migrate + seed |
| `npm run db:schema` | Regenerate `DATABASE/schema.sql` (structure snapshot) |
| `npm run db:backup` | `pg_dump` backup to `backups/` (keeps the 30 newest) |
| `npm run db:setup-sql` | Write pgAdmin-friendly setup SQL into `DATABASE/setup/` |
| `npm run admin:list [-- --all]` | List administrator accounts (or every account): id, name, email, role, status, created, last sign-in. Never prints passwords or tokens |
| `npm run admin:reset-password -- --user <username or email>` | Issue a new temporary password for an existing account (printed once; must be changed at the next sign-in) |
| `npm run mail:gmail-auth -- --credentials <client.json>` | Connect a Gmail account for sending the site's emails (Gmail API); saves the `GMAIL_*` values to `.env` |
| `npm run mail:test -- --to <address>` | Send one test email with the current settings |
| `npm run e2e -- --admin <username or email>` | End-to-end check of the running system through the API (register, sign in, add, publish, update, archive). Asks for the password; deletes its test records afterwards |
| `npm run admin:create -- --email e --first F --last L [--role super_admin\|healthcare_admin]` | Create an administrator (prints a temporary password once) |
| `npm run data:build` / `npm run data:report` | Rebuild seed files from `DATABASE/research`; regenerate `docs/DATA-VERIFICATION.md` |

## Security model for separately hosted frontends

* **Credentials stay here.** Database URLs, the session secret, SMTP passwords, and the initial admin password exist
  only in `BACKEND/.env`. The frontends receive addresses only (their own `env.js`).
* **Authentication and roles are enforced by the API.** Every `/api/admin/*` route requires a signed-in administrator
  (`requireAuth`, `requireAdmin`) and a CSRF token on writes. Super Administrator–only actions use `requireSuper`, and
  Administrators can change only their assigned facilities. Hiding a button in the ADMIN app is never the protection.
* **CORS** lets only the configured origins read responses or send cookies; writes from any other origin are refused.
* **Cookies** are HttpOnly and SameSite (Secure in production), so scripts cannot read them and other sites cannot use them.

## Deployment

See [docs/DEPLOYMENT.md](../docs/DEPLOYMENT.md). In short: run `node index.js` with `NODE_ENV=production` behind an HTTPS
reverse proxy ([deploy/nginx-api.conf](deploy/nginx-api.conf), [deploy/lipeno-api.service](deploy/lipeno-api.service)),
set the three URLs and `CORS_ORIGINS` to the production addresses, configure SMTP, run `npm run db:migrate`, and keep
`uploads/` on persistent storage.
