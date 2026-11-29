#!/usr/bin/env node
/* ============================================================
   setup-sql.js — writes pgAdmin-friendly database setup files
   (three short steps) using the password already in .env:
     DATABASE/setup/pgadmin-step1-role.local.sql
     DATABASE/setup/pgadmin-step2-database.local.sql
     DATABASE/setup/pgadmin-step3-schema.local.sql
   Use these when running psql from a terminal is not convenient.
   ============================================================ */
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const url = new URL(process.env.DATABASE_URL);
const user = decodeURIComponent(url.username);
const pw = decodeURIComponent(url.password).replace(/'/g, "''");
const dbName = url.pathname.slice(1);
const dir = require('../paths').SETUP_DIR;   // DATABASE/setup

fs.writeFileSync(path.join(dir, 'pgadmin-step1-role.local.sql'),
`-- pgAdmin STEP 1: right-click the "postgres" database > Query Tool, paste this, press F5 (Execute)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${user}') THEN
    CREATE ROLE ${user} LOGIN PASSWORD '${pw}';
  ELSE
    ALTER ROLE ${user} WITH LOGIN PASSWORD '${pw}';
  END IF;
END $$;
`);

fs.writeFileSync(path.join(dir, 'pgadmin-step2-database.local.sql'),
`-- pgAdmin STEP 2: in the same Query Tool, replace everything with this ONE line and press F5
CREATE DATABASE ${dbName} OWNER ${user} ENCODING 'UTF8' TEMPLATE template0;
`);

fs.writeFileSync(path.join(dir, 'pgadmin-step3-schema.local.sql'),
`-- pgAdmin STEP 3: refresh Databases, right-click "${dbName}" > Query Tool, paste this, press F5
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT ALL ON SCHEMA public TO ${user};
ALTER SCHEMA public OWNER TO ${user};
`);

console.log('Wrote DATABASE/setup/pgadmin-step1-role.local.sql, pgadmin-step2-database.local.sql, pgadmin-step3-schema.local.sql');
