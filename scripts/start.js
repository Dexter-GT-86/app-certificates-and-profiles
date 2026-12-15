'use strict';

/**
 * One documented command: `npm start`.
 *
 * It (1) installs declared dependencies if they are missing, (2) builds the
 * frontend bundle if it is stale, (3) creates + seeds the demo database if it is
 * empty, and (4) serves the API and the built UI on one port.
 */

// node:sqlite is stable enough for this assessment but still prints an
// ExperimentalWarning on require; keep the startup output readable.
const originalEmitWarning = process.emitWarning;
process.emitWarning = (warning, ...args) => {
  if (String(warning).includes('SQLite is an experimental feature')) return;
  originalEmitWarning.call(process, warning, ...args);
};

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const DIST_INDEX = path.join(ROOT, 'web', 'dist', 'index.html');

function ensureDependencies() {
  const required = ['express', 'react', 'react-dom', 'vite', '@vitejs/plugin-react'];
  const missing = required.filter((dep) => !fs.existsSync(path.join(ROOT, 'node_modules', dep)));
  if (missing.length === 0) return;
  console.log(`Installing dependencies (missing: ${missing.join(', ')})…`);
  execFileSync('npm', ['install', '--no-audit', '--no-fund'], { cwd: ROOT, stdio: 'inherit' });
}

function newestSourceMtime(dir) {
  let newest = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) newest = Math.max(newest, newestSourceMtime(full));
    else newest = Math.max(newest, fs.statSync(full).mtimeMs);
  }
  return newest;
}

function ensureWebBuild() {
  const sources = path.join(ROOT, 'web', 'src');
  const needsBuild =
    !fs.existsSync(DIST_INDEX) ||
    fs.statSync(DIST_INDEX).mtimeMs < newestSourceMtime(sources) ||
    fs.statSync(DIST_INDEX).mtimeMs < fs.statSync(path.join(ROOT, 'web', 'index.html')).mtimeMs;
  if (!needsBuild) return;
  console.log('Building the frontend…');
  execFileSync('npm', ['run', 'build:web'], { cwd: ROOT, stdio: 'inherit' });
}

function ensureDemoData(db) {
  const { seedDemo } = require('./seed');
  const tenants = db.prepare('SELECT COUNT(*) AS n FROM tenants').get().n;
  if (tenants > 0) return false;
  console.log('Seeding demo data…');
  seedDemo(db, { quiet: false });
  return true;
}

function main() {
  ensureDependencies();
  ensureWebBuild();

  const { openDatabase, DEFAULT_DB_PATH } = require('../server/lib/db');
  const dbPath = process.env.DB_PATH || DEFAULT_DB_PATH;
  const db = openDatabase(dbPath);
  ensureDemoData(db);

  const { createApp } = require('../server/index');
  const { app } = createApp({ db, dbPath });
  const port = Number.parseInt(process.env.PORT, 10) || 8787;
  const server = app.listen(port, () => {
    const actors = db
      .prepare(
        `SELECT a.email, a.token, t.name AS tenant, t.timezone
           FROM admins a JOIN tenants t ON t.id = a.tenant_id ORDER BY a.email`,
      )
      .all();
    console.log('');
    console.log(`Certificate Admin Console → http://localhost:${port}`);
    console.log(`Database: ${dbPath}`);
    console.log('Actor tokens (send as X-Actor-Token):');
    for (const actor of actors) {
      console.log(`  ${actor.token.padEnd(16)} ${actor.email.padEnd(16)} ${actor.tenant} (${actor.timezone})`);
    }
    console.log('');
    console.log('Verification suite: npm run verify');
  });

  const shutdown = () => {
    server.close(() => {
      try {
        db.close();
      } catch {
        /* already closed */
      }
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main();
