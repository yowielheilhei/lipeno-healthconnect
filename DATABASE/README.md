# DATABASE: schema, migrations, seed data

One PostgreSQL production database, shared by both frontends through the [BACKEND](../BACKEND/README.md) API. The
frontends never connect to it directly. A second, separate database holds the fictional Admin Demo data.

| Database | Purpose | Setting (BACKEND/.env) |
|---|---|---|
| `lipeno_healthconnect` | Production data: facilities, services, locations, accounts, logs, settings, sessions | `DATABASE_URL` |
| `lipeno_healthconnect_demo` | Admin Demo sample data only (same schema) | `DEMO_DATABASE_URL` |

## Contents

```
DATABASE/
├─ schema.sql        structure snapshot of the migrated database (regenerate: cd BACKEND; npm run db:schema)
├─ migrations/       001–014, applied in order by `npm run db:migrate` (the source of truth)
├─ rollback/         down scripts for 004, 005, 007, 008, 011, 012, 013
├─ seeds/            barangays.seed.json, facilities.seed.json (generated research seed data)
├─ geo/              Lipa City and barangay boundary GeoJSON (seed source, and fallback when the database has none)
├─ research/         PSGC barangay list, initial facility list, osm/raw (raw OpenStreetMap Overpass responses)
├─ setup/            role/database creation SQL for a system PostgreSQL service (*.local.sql are git-ignored)
├─ scripts/dev-db.ps1  private development cluster manager (Windows)
└─ .pgdata/ .pgsql/ .postgis/   development cluster data and binaries (git-ignored)
```

Table-by-table documentation: [docs/DATABASE.md](../docs/DATABASE.md) · [ERD](../docs/ERD.md) ·
[audit of corrected issues](../docs/DB-AUDIT.md).

## Development cluster (Windows, recommended)

A private PostgreSQL instance runs from `DATABASE\.pgdata` on port **5433** under your Windows account, without
touching the system PostgreSQL service. It reads `DATABASE_URL` and stores the cluster superuser password in
`BACKEND/.env` (`-EnvFile` points elsewhere).

```powershell
powershell -ExecutionPolicy Bypass -File DATABASE\scripts\dev-db.ps1 init
```
After restarting the computer:
```powershell
powershell -ExecutionPolicy Bypass -File DATABASE\scripts\dev-db.ps1 start
```

Other actions: `stop`, `status`, `postgis` (adds PostGIS 3.7.0 to a private copy of the binaries in `.pgsql`, after
checking the official bundle's MD5), and `demo` (creates `lipeno_healthconnect_demo` and sets `DEMO_DATABASE_URL`).

Then, from `BACKEND`:

```powershell
npm run db:setup
```
```powershell
npm run demo:setup
```

## System PostgreSQL service instead

As the `postgres` superuser (port 5432 in `DATABASE_URL`):

```powershell
& "C:\Program Files\PostgreSQL\18\bin\psql.exe" -U postgres -h localhost -f "DATABASE\setup\00_create_role_and_database.local.sql"
```

With pgAdmin 4: `cd BACKEND; npm run db:setup-sql`, then run `DATABASE\setup\pgadmin-step1-role.local.sql`,
`pgadmin-step2-database.local.sql`, and `pgadmin-step3-schema.local.sql` in the Query Tool. Enable PostGIS as a
superuser (`CREATE EXTENSION postgis;`), then `npm run db:setup` in BACKEND.

## Migrations

* Files are applied once each, in name order, and recorded in `schema_migrations`.
* A `-- destructive` header makes the runner take a `pg_dump` backup first.
* A `-- requires-extension: postgis` header applies the file only when PostGIS is enabled (the application role is not
  a superuser and cannot enable it itself).
* The runner migrates the demo database too, so both stay on the same schema.
* Add a migration as `011_description.sql`, run `npm run db:migrate`, then `npm run db:schema` to refresh `schema.sql`.

## Backup, restore, rollback

* Backup: `cd BACKEND; npm run db:backup` (writes `BACKEND/backups/*.dump`). Schedule it daily.
* Restore:
  ```powershell
  & "C:\Program Files\PostgreSQL\18\bin\pg_restore.exe" --clean --if-exists -d "<DATABASE_URL>" BACKEND\backups\<file>.dump
  ```
  Backups contain PostGIS columns, so enable PostGIS in the empty target database first.
* Rollback scripts (when no backup is available), newest first: `rollback/013_down.sql`, `012_down.sql`, `011_down.sql`, `008_down.sql`, `005_down.sql`,
  `007_down.sql`, `004_down.sql`, each with `psql -d "<DATABASE_URL>" -v ON_ERROR_STOP=1 -f <file>`.

## Production

Use one managed or self-hosted PostgreSQL 13+ database with PostGIS. Set `DATABASE_URL` (and `DATABASE_SSL=true` if
required) in the BACKEND's environment only, and run `npm run db:setup` once from BACKEND. Optionally create a second
empty database for the Admin Demo and set `DEMO_DATABASE_URL`.
