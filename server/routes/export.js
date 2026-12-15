'use strict';

const express = require('express');
const { parseListParams, countCertificates, buildExportQuery } = require('../lib/queries');

const CHUNK_ROWS = 500;

function csvCell(value) {
  const s = value === null || value === undefined ? '' : String(value);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function writeChunk(res, chunk) {
  if (res.write(chunk)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const onDrain = () => {
      cleanup();
      resolve(true);
    };
    const onClose = () => {
      cleanup();
      resolve(false);
    };
    const cleanup = () => {
      res.off('drain', onDrain);
      res.off('close', onClose);
    };
    res.on('drain', onDrain);
    res.on('close', onClose);
  });
}

/**
 * CSV export for the current search + sort.
 *
 * The query is streamed in chunks with a yield to the event loop between them,
 * so a 100,000-row export does not block the list endpoint (A6). Rows come from
 * one SQL statement, so the export sees a consistent snapshot.
 */
module.exports = function exportRoutes(db) {
  const router = express.Router();

  router.get('/export.csv', async (req, res, next) => {
    const params = parseListParams(req.query);
    const actor = req.actor;
    try {
      const total = countCertificates(db, actor, params);
      const { sql, params: bind } = buildExportQuery(actor, params);
      const stmt = db.prepare(sql);
      const iterator = stmt.iterate(...bind);

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="certificates-${actor.tenant_id}.csv"`);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Total-Rows', String(total));
      res.setHeader('X-Tenant', actor.tenant_id);

      let closed = false;
      res.on('close', () => {
        if (!res.writableEnded) closed = true;
      });

      if (!(await writeChunk(res, 'learner_name,course_title,serial_number,issued_date_local\n'))) return;

      let buffer = '';
      let pending = 0;
      let finished = false;
      while (!closed) {
        const next = iterator.next();
        if (next.done) {
          finished = true;
          break;
        }
        const row = next.value;
        buffer += `${csvCell(row.learner_name)},${csvCell(row.course_title)},${csvCell(row.serial)},${csvCell(row.local_ts.slice(0, 10))}\n`;
        pending += 1;
        if (pending >= CHUNK_ROWS) {
          if (!(await writeChunk(res, buffer))) {
            closed = true;
            break;
          }
          buffer = '';
          pending = 0;
          await new Promise((resolve) => setImmediate(resolve)); // let the list endpoint breathe
        }
      }
      if (!closed && buffer) await writeChunk(res, buffer);

      if (typeof iterator.return === 'function') iterator.return();
      if (!closed) res.end();
      if (finished) res.locals.exportedRows = total;
    } catch (err) {
      if (res.headersSent) {
        res.destroy(err);
      } else {
        next(err);
      }
    }
  });

  return router;
};
