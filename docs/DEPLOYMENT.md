# Deployment

Lipeño HealthConnect is three separately deployable applications on top of one PostgreSQL database:

| App | Folder | Kind | Example address |
|---|---|---|---|
| Public website | `PUBLIC_WEBSITE/` | Static site (`npm run build` → `dist/`) | `https://healthconnect.example.com` |
| Admin dashboard | `ADMIN/` | Static site (`npm run build` → `dist/`) | `https://admin.healthconnect.example.com` |
| Shared API | `BACKEND/` | Node.js 20+ service | `https://api.healthconnect.example.com` |
| Database | `DATABASE/` | PostgreSQL 13+ with PostGIS (one production database) | private network only |

```
 residents ──▶ healthconnect.example.com ──┐                     ┌──▶ PostgreSQL (production)
                (PUBLIC_WEBSITE, static)    ├─▶ api.healthconnect ─┤
 staff ─────▶ admin.healthconnect.example ─┘    .example.com                           
                (ADMIN, static)                 (BACKEND, Node)
```

Each app can be redeployed without touching the others. Both frontends read and write the same data through the API,
so a change made in the dashboard (for example archiving a facility) is visible on the public map at the next request.

---

## 1. Database

1. Create a PostgreSQL database (managed: Neon, Supabase, RDS, Cloud SQL…, or self-hosted) and enable PostGIS
   (`CREATE EXTENSION postgis;` as a superuser or through the provider's console).
2. Create an application role that owns the database (see `DATABASE/setup/00_create_role_and_database.sql`). The
   application role does not need superuser rights.

The database should accept connections only from the API server.

## 2. BACKEND (API)

On a Linux server with Node.js 20+ (the repository at `/opt/lipeno-healthconnect`, so `BACKEND` and `DATABASE` sit
side by side):

```bash
cd /opt/lipeno-healthconnect/BACKEND
npm ci --omit=dev
cp .env.example .env    # then edit it (below); chmod 600 .env
npm run db:setup        # migrations + reference data + first Super Administrator
```

Production values in `BACKEND/.env`:

```ini
NODE_ENV=production
PORT=3000
API_PUBLIC_URL=https://api.healthconnect.example.com
PUBLIC_WEBSITE_URL=https://healthconnect.example.com
ADMIN_URL=https://admin.healthconnect.example.com
CORS_ORIGINS=https://healthconnect.example.com,https://admin.healthconnect.example.com
COOKIE_SAMESITE=strict
DATABASE_URL=postgres://lipeno_app:<password>@<db-host>:5432/lipeno_healthconnect
DATABASE_SSL=true
SESSION_SECRET=<64+ random characters>
GMAIL_CLIENT_ID=...   GMAIL_CLIENT_SECRET=...   GMAIL_REFRESH_TOKEN=...   MAIL_FROM=...   (or SMTP_HOST/SMTP_USER/SMTP_PASS)
```

Run it as a service behind HTTPS:

* systemd unit: [BACKEND/deploy/lipeno-api.service](../BACKEND/deploy/lipeno-api.service)
* nginx reverse proxy: [BACKEND/deploy/nginx-api.conf](../BACKEND/deploy/nginx-api.conf)

`NODE_ENV=production` makes Express trust the proxy and marks the session cookie `Secure`. `BACKEND/uploads/` must be
on persistent storage, and should be backed up with the database (`npm run db:backup`, scheduled daily).

Platform services (Render, Railway, Fly.io, a VM…) work the same way: root directory `BACKEND` (with `DATABASE` deployed
alongside, or `DATABASE_DIR` pointing to it), start command `node index.js`, the variables above, and a persistent disk
for `uploads/`.

## 3. PUBLIC_WEBSITE and ADMIN (static)

Build each app with its production addresses, then upload `dist/` to any static host.

```bash
cd PUBLIC_WEBSITE
API_URL=https://api.healthconnect.example.com ADMIN_URL=https://admin.healthconnect.example.com npm run build

cd ../ADMIN
API_URL=https://api.healthconnect.example.com PUBLIC_WEBSITE_URL=https://healthconnect.example.com npm run build
```

(PowerShell: `$env:API_URL='https://api.healthconnect.example.com'; $env:ADMIN_URL='…'; npm run build`.)

| Host | Settings |
|---|---|
| Netlify / Cloudflare Pages | Base directory `PUBLIC_WEBSITE` (or `ADMIN`), build command `npm run build`, publish directory `dist`, the variables above. `dist/_headers` applies the security headers. `netlify.toml` is included |
| Vercel | Same build and output settings. Copy the headers from `dist/_headers` into the project's headers configuration |
| nginx / Apache | Copy `dist/` to the web root. Examples with headers: [PUBLIC_WEBSITE/deploy/nginx.conf](../PUBLIC_WEBSITE/deploy/nginx.conf), [ADMIN/deploy/nginx.conf](../ADMIN/deploy/nginx.conf) |
| Object storage + CDN | Upload `dist/`, set the response headers from `dist/_headers` at the CDN |

The frontends contain no secrets: `env.js` holds `API_URL` and the other app's address only, and the build fails if
anything resembling a server credential is bundled.

## 4. Cross-origin checklist

* [ ] Each frontend's exact origin is in the BACKEND's `CORS_ORIGINS` (scheme + host + port, no trailing slash).
* [ ] `PUBLIC_WEBSITE_URL` and `ADMIN_URL` in `BACKEND/.env` match the deployed addresses (email links and redirects).
* [ ] `API_PUBLIC_URL` matches the address browsers use for the API (image URLs), and each frontend's `API_URL` is the same.
* [ ] All three use HTTPS.
* [ ] Same registrable domain (recommended: `example.com`, `admin.example.com`, `api.example.com`): keep
      `COOKIE_SAMESITE=strict`. Unrelated domains: set `COOKIE_SAMESITE=none` (requires HTTPS) and note that some
      browsers block third-party cookies, so the shared-domain layout is more reliable.
* [ ] After deploying, sign in on the ADMIN site, archive and restore a test record, and check
      the public map.

## 5. Updating

| Change | Redeploy |
|---|---|
| Public pages, styles, map logic | PUBLIC_WEBSITE only |
| Dashboard screens | ADMIN only |
| API routes, rules, email | BACKEND only (frontends keep working if the API stays compatible) |
| New migration | BACKEND: `npm run db:migrate` (backs up first when the migration is destructive), then restart |
| API address change | Rebuild both frontends with the new `API_URL`, and update `API_PUBLIC_URL` |

## 6. Local development (all three on one machine)

```powershell
powershell -ExecutionPolicy Bypass -File DATABASE\scripts\dev-db.ps1 start
```
```powershell
cd BACKEND; npm start
```
```powershell
cd PUBLIC_WEBSITE; npm run dev
```
```powershell
cd ADMIN; npm run dev
```

API <http://localhost:3000>, public website <http://localhost:5173>, admin <http://localhost:5174>. Use `localhost`
(not `127.0.0.1`) for all three so the browser treats them as one site for the session cookie.

## 7. Free hosting used for the live site (Neon + Render + Netlify)

| Part | Host | Address |
|---|---|---|
| Database | Neon, PostgreSQL with PostGIS | private connection strings |
| BACKEND API | Render free web service, from [render.yaml](../render.yaml) | <https://lipeno-healthconnect-api.onrender.com> |
| PUBLIC_WEBSITE | Netlify, base directory `PUBLIC_WEBSITE` | <https://lipeno-healthconnect.netlify.app> |
| ADMIN | Netlify, base directory `ADMIN` | <https://lipeno-healthconnect-admin.netlify.app> |

1. **Neon.** Create a project (PostgreSQL 18 if offered, region Singapore). Its `neondb` database is replaced by
   `lipeno_healthconnect` (a `lipeno_healthconnect_demo` database from before the demo was removed is no longer used). Copy the data from the local cluster with `pg_dump -Fc` and
   `pg_restore --no-owner --no-acl` (PostGIS is created by the restore). Keep the connection strings in
   `BACKEND/.env.production`, which is git-ignored.
2. **Render.** New → Blueprint → this repository. Enter `DATABASE_URL` (the Neon connection string) when asked; `SESSION_SECRET` is generated by Render.
3. **Netlify.** Add two sites from this repository, one with base directory `PUBLIC_WEBSITE`, one with `ADMIN`, and
   name them as in the table. The build settings and public addresses come from each folder's `netlify.toml`.
4. **Migrations.** Render's free plan has no pre-deploy step: after adding a migration, run
   `npm run db:migrate` locally with `DATABASE_URL` set to the Neon string.

Free-tier limits:

* The API sleeps after 15 minutes idle; the first request then takes about a minute.
* Uploaded facility photos are lost when the API redeploys, because the free plan has no persistent disk. Use a
  paid disk or object storage before relying on uploads.
* The apps are on unrelated domains, so the session cookie is `SameSite=None`. Browsers that block third-party
  cookies (Safari, Firefox strict mode) cannot keep a sign-in. A custom domain with `api.`, `admin.` and the
  public site on one registrable domain fixes this: set `COOKIE_SAMESITE=strict` and update the addresses in
  `render.yaml` and both `netlify.toml` files.
* Render's free plan blocks outgoing SMTP ports, so email is sent through the Gmail API over HTTPS (section 8).
  Without `GMAIL_*` (or `SMTP_*`) variables, verification and password-reset emails are not delivered.

## 8. Email through the Gmail API

The API sends account emails (verification, password reset, invitations) from one Gmail account through
Google's HTTPS API. The permission only allows sending; it cannot read the mailbox.

1. <https://console.cloud.google.com/> → create a project (for example `lipeno-healthconnect`).
2. **APIs & Services → Library → Gmail API → Enable.**
3. **Google Auth Platform** (OAuth consent screen): app name, the Gmail address as support and contact email,
   audience **External**. Under **Audience**, click **Publish app** (status "In production"); in "Testing" the
   permission expires after 7 days. Google shows an "unverified app" warning to the account owner, which is
   expected for a private sender.
4. **Clients → Create client → Desktop app → Create**, then **Download JSON**.
5. In `BACKEND`: `npm run mail:gmail-auth -- --credentials "<path to the downloaded JSON>"`. Sign in with the
   sending Gmail account, choose **Advanced → Go to … (unsafe)** on the warning, and allow sending email. The
   script saves `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN` and `MAIL_FROM` to
   `BACKEND/.env` and prints them once.
6. `npm run mail:test -- --to <address>` sends a test email locally.
7. Add the same four variables in Render (**Environment → Edit**) and save; the API restarts with
   "Email delivery: gmail" in its log.

Gmail limits a regular account to about 500 emails a day. Delete the JSON file after step 5, or keep it private.
