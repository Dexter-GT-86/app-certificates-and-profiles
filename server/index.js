'use strict';

const path = require('node:path');
const express = require('express');
const { openDatabase, DEFAULT_DB_PATH } = require('./lib/db');
const { actorMiddleware } = require('./lib/actor');
const metaRoutes = require('./routes/meta');
const certificateRoutes = require('./routes/certificates');
const mutationRoutes = require('./routes/mutations');
const exportRoutes = require('./routes/export');

function createApp({ dbPath = process.env.DB_PATH || DEFAULT_DB_PATH, db: suppliedDb } = {}) {
  const db = suppliedDb || openDatabase(dbPath);
  const app = express();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  const api = express.Router();
  api.get('/health', (req, res) => res.json({ ok: true }));
  const { publicRoutes, actorRoutes } = metaRoutes(db);
  api.use(publicRoutes);
  api.use(actorMiddleware(db));
  api.use(actorRoutes);
  api.use(certificateRoutes(db));
  api.use(mutationRoutes(db));
  api.use(exportRoutes(db));

  api.use((req, res) => res.status(404).json({ error: { code: 'not_found', message: 'Endpoint not found.' } }));

  app.use('/api', api);

  const distDir = path.join(__dirname, '..', 'web', 'dist');
  app.use(express.static(distDir, { index: 'index.html' }));
  app.get(/^\/(?!api).*/, (req, res, next) => {
    res.sendFile(path.join(distDir, 'index.html'), (err) => (err ? next() : undefined));
  });

  // Central error handler: never leak stack traces, always answer with JSON.
  app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    if (err && err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: { code: 'invalid_json', message: 'Request body is not valid JSON.' } });
    }
    console.error('[error]', req.method, req.originalUrl, err && err.stack ? err.stack : err);
    res.status(500).json({ error: { code: 'internal_error', message: 'Unexpected server error.' } });
  });

  app.locals.db = db;
  return { app, db };
}

if (require.main === module) {
  const port = Number.parseInt(process.env.PORT, 10) || 8787;
  const { app, db } = createApp();
  const server = app.listen(port, () => {
    const tenants = db.prepare('SELECT COUNT(*) AS n FROM tenants').get().n;
    console.log(`Certificate admin console listening on http://localhost:${port} (tenants: ${tenants})`);
  });
  const shutdown = () => {
    server.close(() => {
      try {
        db.close();
      } catch {
        /* ignore */
      }
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = { createApp };
