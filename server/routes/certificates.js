'use strict';

const express = require('express');
const { parseListParams, listCertificates, getCertificateRow, serializeCertificate } = require('../lib/queries');

function auditTrail(db, tenantId, certificateId, timeZone) {
  return db
    .prepare(
      `SELECT ae.id, ae.type, ae.actor_id, a.email AS actor_email, ae.at, ae.local_ts, ae.operation_id, ae.meta
         FROM audit_events ae LEFT JOIN admins a ON a.id = ae.actor_id
        WHERE ae.certificate_id = ? AND ae.tenant_id = ?
        ORDER BY ae.id ASC`,
    )
    .all(certificateId, tenantId)
    .map((e) => ({
      id: e.id,
      type: e.type,
      actorId: e.actor_id,
      actorEmail: e.actor_email,
      at: e.at,
      atLocal: e.local_ts,
      operationId: e.operation_id,
      meta: e.meta ? JSON.parse(e.meta) : null,
      timezone: timeZone,
    }));
}

module.exports = function certificateRoutes(db) {
  const router = express.Router();

  router.get('/certificates', (req, res) => {
    const params = parseListParams(req.query);
    res.json(listCertificates(db, req.actor, params));
  });

  router.get('/certificates/:id', (req, res) => {
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) {
      return res.status(400).json({ error: { code: 'invalid_id', message: 'Certificate id must be an integer.' } });
    }
    const row = getCertificateRow(db, req.actor, id);
    if (!row) {
      // Deliberately identical to "no such certificate": a West admin learns
      // nothing about whether this id exists in East.
      return res.status(404).json({ error: { code: 'certificate_not_found', message: 'Certificate not found.' } });
    }
    const certificate = serializeCertificate(row, req.actor.timezone);
    certificate.audit = auditTrail(db, req.actor.tenant_id, id, req.actor.timezone);
    res.json(certificate);
  });

  router.get('/certificates/:id/audit', (req, res) => {
    const id = Number.parseInt(req.params.id, 10);
    const row = getCertificateRow(db, req.actor, id);
    if (!row) {
      return res.status(404).json({ error: { code: 'certificate_not_found', message: 'Certificate not found.' } });
    }
    res.json({ certificateId: id, events: auditTrail(db, req.actor.tenant_id, id, req.actor.timezone) });
  });

  return router;
};
