/* ============================================================
   paths.js — folder locations used by the backend and its scripts.
   The DATABASE folder (migrations, seeds, boundary files) sits next
   to BACKEND in the repository; set DATABASE_DIR when it is
   deployed somewhere else.
   ============================================================ */
const path = require('path');

const BACKEND_DIR = __dirname;
const REPO_ROOT = path.join(__dirname, '..');
const ENV_FILE = path.join(BACKEND_DIR, '.env');

// read .env before DATABASE_DIR is looked up (scripts may load this file before config.js)
require('dotenv').config({ path: ENV_FILE, quiet: true });

const DATABASE_DIR = path.resolve(BACKEND_DIR, process.env.DATABASE_DIR || path.join('..', 'DATABASE'));

module.exports = {
  BACKEND_DIR,
  REPO_ROOT,
  ENV_FILE,
  DATABASE_DIR,
  MIGRATIONS_DIR: path.join(DATABASE_DIR, 'migrations'),
  SEEDS_DIR: path.join(DATABASE_DIR, 'seeds'),
  GEO_DIR: path.join(DATABASE_DIR, 'geo'),
  RESEARCH_DIR: path.join(DATABASE_DIR, 'research'),
  SETUP_DIR: path.join(DATABASE_DIR, 'setup'),
  DOCS_DIR: path.join(REPO_ROOT, 'docs'),
  /** a path inside the DATABASE folder */
  database: (...p) => path.join(DATABASE_DIR, ...p),
  /** a path inside the BACKEND folder */
  backend: (...p) => path.join(BACKEND_DIR, ...p)
};
