# Local testing guide

How to run Lipeño HealthConnect on your computer and test it yourself, end to end, against the real
PostgreSQL database. There is no demo mode: everything you do is saved in the database and shows up in both apps.

## 1. Start everything

Four PowerShell terminals, from the repository root (`G:\lipeno-healthconnect`):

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

| What | Address |
|---|---|
| Public website | <http://localhost:5173/> |
| Admin dashboard | <http://localhost:5174/> |
| API (health check) | <http://localhost:3000/api/health> |
| Database (development cluster) | `localhost:5433`, database `lipeno_healthconnect` |

Use `localhost` (not `127.0.0.1`) for all three, so the browser sends the sign-in cookie to the API.

The first time only: `cd BACKEND; npm install`, then `npm run db:setup` (migrations and reference data). After
pulling new code, run `npm run db:migrate` in `BACKEND` (it backs up the database first when a migration is
destructive). The frontends have no dependencies to install.

## 2. Environment variables

Only `BACKEND/.env` holds secrets. Copy `BACKEND/.env.example` to `BACKEND/.env` (or run `npm run env:init`).

| Variable | Needed | What |
|---|---|---|
| `DATABASE_URL` | yes | `postgres://lipeno_app:<password>@localhost:5433/lipeno_healthconnect` |
| `SESSION_SECRET` | yes | Long random string (32+ characters) |
| `API_PUBLIC_URL`, `PUBLIC_WEBSITE_URL`, `ADMIN_URL` | yes | `http://localhost:3000`, `http://localhost:5173`, `http://localhost:5174` |
| `CORS_ORIGINS` | yes | `http://localhost:5173,http://localhost:5174` |
| `ADMIN_USERNAME`, `ADMIN_EMAIL`, `ADMIN_INITIAL_PASSWORD` | first setup | The first Super Administrator, created by `npm run db:seed` |
| `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`, `MAIL_FROM` | optional | Real email through the Gmail API (set up with `npm run mail:gmail-auth`, see [DEPLOYMENT.md](DEPLOYMENT.md) section 8). `SMTP_*` also works where SMTP ports are open. Without either, emails are saved in `BACKEND/storage/mail-outbox` and their links are printed in the API terminal |
| `DATABASE_SSL` | hosted databases | `true` for Neon and similar |

`PUBLIC_WEBSITE/.env` and `ADMIN/.env` hold only addresses (`API_URL`, and the other app's address); the defaults
work locally.

## 3. Administrator accounts

List the accounts (no passwords or tokens are ever printed):

```powershell
cd BACKEND; npm run admin:list -- --all
```

Accounts in the development database on 2026-12-01:

| ID | Name | Username | Email | Role | Status | Created | Last sign-in |
|---|---|---|---|---|---|---|---|
| 1 | System Administrator | `superadmin` | admin@lipeno-healthconnect.local | Super Administrator | Active, must change password at next sign-in | 2026-11-27 | never |
| 4 | UI Test Super Admin | `uitest_super` | uitest@lipeno-healthconnect.local | Super Administrator | Archived (suspended); cannot sign in. Kept because the audit log refers to it | 2026-11-27 | 2026-11-27 |
| 49 | (your resident account) | none | (your Gmail address) | Regular User | Email not verified | 2026-11-28 | never |

**Signing in as `superadmin`.** Its password is `ADMIN_INITIAL_PASSWORD` in `BACKEND/.env`; you are asked to choose
a new one at the first sign-in. Passwords are stored as bcrypt hashes and cannot be read back. If you do not know
the password, issue a new temporary one:

```powershell
cd BACKEND; npm run admin:reset-password -- --user superadmin
```

It prints a temporary password once, signs the account out everywhere, and logs the reset. Sign in with it at
<http://localhost:5174/> and choose a new password.

**More administrators.** In the dashboard: **Administrators → Create with temporary password** (or **Invite by
email**). From the command line:

```powershell
cd BACKEND; npm run admin:create -- --email you@example.com --first Juan --last "Dela Cruz" --role super_admin
```

Public registration always creates a Regular User; only a Super Administrator can grant administrative roles
(Users → Roles, or Access requests).

## 4. Email verification without an email server

`require_email_verification` is on (Admin → Settings). Without email settings, a new resident account stays
"Email not verified" until one of these happens:

* open the verification link printed in the API terminal (also saved as an `.eml` file in
  `BACKEND/storage/mail-outbox`), or
* in the dashboard, **Users → Activate** on that account (this also marks the email as verified), or
* turn off **Require email verification before sign-in** in Admin → Settings.

## 5. Manual testing checklist

| # | Step | Where | Expected |
|---|---|---|---|
| 1 | Open the public website | <http://localhost:5173/> | Home page loads; counts come from the database (0 published until you publish one) |
| 2 | Register an account | Create account | "We sent a verification link to …" |
| 3 | Confirm the account exists | Admin → Users (search the email), or `npm run admin:list -- --all` | Listed as Regular User, Email not verified |
| 4 | Verify and sign in | Link in the API terminal, or Users → Activate; then Sign in | Signed in; your initial appears in the header |
| 5 | Search facilities and services | Home search, Map, Facilities, Services | Results come only from published facilities |
| 6 | Open the dashboard | <http://localhost:5174/> | Sign-in page (no demo buttons) |
| 7 | Sign in as an administrator | `superadmin` (see section 3) | Dashboard with real counts |
| 8 | Add a facility | Facilities → Add facility; name, category, ownership | "Saved."; new draft with an LHC code |
| 9 | Enter exact coordinates | Editor → Location: latitude/longitude (or click the map), "How the coordinates were obtained" | Marker moves to the point; values saved with 6 decimals |
| 10 | Services and details | Editor → Services: choose, **Add service**, set availability; contacts, hours, operational status → **Save changes** | "Saved." |
| 11 | Publish | Publication panel → Verify & publish (a draft is submitted automatically) → tick "I confirmed the map location" | Status "Published", location "Location verified". Missing requirements are reported by the server (for example an unconfirmed operational status) |
| 12 | Open the public website | Map | |
| 13 | Find the facility | Map / search | Marker at the entered coordinates; detail panel |
| 14 | Update it | Editor: change name, a service, or the coordinates → Save | Moving a published facility takes it off the map until the new location is verified again (Location verification → Verify, then Publish) |
| 15 | Check the public site | Map, facility page | New name/services; marker at the new position |
| 16 | Archive or unpublish | Publication panel → Archive (or Unpublish) | Confirmation naming the facility |
| 17 | Check the public site | Map, Facilities, facility page | Gone from the map, lists, and search; its page says it is not available |
| 18 | Persistence | Stop and restart the API and both apps; refresh | Everything above is still there |

## 6. Automated end-to-end check

The same workflow, run through the API the two apps use (start the API first):

```powershell
cd BACKEND; npm run e2e -- --admin superadmin
```

It asks for the administrator's password (not shown, not stored), prints PASS/FAIL per step, and deletes the
"ZZ E2E …" facility and test account it created (add `--keep` to leave them for inspection). Last result on
2026-12-01: all 20 checks passed.

Unit and integration tests: `npm test` in `BACKEND`, `PUBLIC_WEBSITE`, and `ADMIN`.

## 7. Layout check at any screen width

`PUBLIC_WEBSITE/tests/layout-check.js` is a snippet you can paste into the browser console on any page of either
app. It reports horizontal overflow, elements running off the screen edge, and small tap targets at the current
window width (use the browser's device toolbar for 360, 390, 430, 768, 1024, 1280, 1440, and 1920 px).
