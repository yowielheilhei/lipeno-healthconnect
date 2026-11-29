-- =====================================================================
-- Lipeño HealthConnect: one-time database setup (run as the postgres superuser)
--
-- How to run (pick one):
--   * pgAdmin 4: connect to "PostgreSQL 18" as postgres, open Query Tool on the
--     "postgres" database, paste this file, and press F5. Then run the
--     second part (after "\connect") in a Query Tool opened on the new
--     lipeno_healthconnect database.
--   * psql:  "C:\Program Files\PostgreSQL\18\bin\psql.exe" -U postgres -f DATABASE\setup\00_create_role_and_database.sql
--
-- Replace __APP_DB_PASSWORD__ with the password stored in your .env file
-- (DATABASE_URL). A generated copy of this file with the password already
-- filled in may exist as DATABASE/setup/00_create_role_and_database.local.sql
-- (git-ignored); prefer running that one.
-- =====================================================================

-- 1) Application login role (no superuser rights)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'lipeno_app') THEN
    CREATE ROLE lipeno_app LOGIN PASSWORD '__APP_DB_PASSWORD__';
  ELSE
    ALTER ROLE lipeno_app WITH LOGIN PASSWORD '__APP_DB_PASSWORD__';
  END IF;
END $$;

-- 2) Database owned by the application role
SELECT 'CREATE DATABASE lipeno_healthconnect OWNER lipeno_app ENCODING ''UTF8'' TEMPLATE template0'
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'lipeno_healthconnect')\gexec

-- 3) Lock the database down to the owner
\connect lipeno_healthconnect
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT ALL ON SCHEMA public TO lipeno_app;
ALTER SCHEMA public OWNER TO lipeno_app;

-- 4) Optional: enable PostGIS if it is installed (Stack Builder > Spatial Extensions).
--    The application works without it; when present, migrations add a spatial index.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'postgis') THEN
    CREATE EXTENSION IF NOT EXISTS postgis;
    RAISE NOTICE 'PostGIS enabled.';
  ELSE
    RAISE NOTICE 'PostGIS is not installed; continuing without it.';
  END IF;
END $$;
