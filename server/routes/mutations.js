'use strict';

const express = require('express');
const { issueCertificates, revokeCertificate, ApiError } = require('../lib/issuance');

const IDEMPOTENCY_HEADER = 'idempotency-key';
const MAX_KEY_LENGTH = 128;

module.exports = function mutationRoutes(db) {
  const router = express.Router();

  router.post('/bulk-issue', (req, res) => {
    const key = String(req.get(IDEMPOTENCY_HEADER) || '').trim();
    if (!key) {
      return res.status(400).json({
        error: {
          code: 'idempotency_key_required',
          message: 'Send an Idempotency-Key header. Bulk issuance is only accepted as an idempotent operation.',
        },
      });
    }
    if (key.length > MAX_KEY_LENGTH) {
      return res
        .status(400)
        .json({ error: { code: 'idempotency_key_too_long', message: `Idempotency keys must be <= ${MAX_KEY_LENGTH} characters.` } });
    }

    const rawCourseId = req.body && req.body.courseId;
    const courseId = typeof rawCourseId === 'string' ? Number.parseInt(rawCourseId, 10) : rawCourseId;
    if (!Number.isInteger(courseId) || courseId <= 0) {
      return res.status(400).json({ error: { code: 'invalid_course_id', message: 'courseId must be a positive integer.' } });
    }

    try {
      const result = issueCertificates(db, req.actor, { courseId, idempotencyKey: key });
      if (result.replayed) res.set('Idempotency-Replayed', 'true');
      res.status(result.status).json(result.body);
    } catch (err) {
      if (err instanceof ApiError) {
        return res.status(err.status).json({ error: { code: err.code, message: err.message } });
      }
      throw err;
    }
  });

  router.post('/certificates/:id/revoke', (req, res) => {
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) {
      return res.status(400).json({ error: { code: 'invalid_id', message: 'Certificate id must be an integer.' } });
    }
    try {
      const result = revokeCertificate(db, req.actor, id);
      res.status(result.status).json(result.body);
    } catch (err) {
      if (err instanceof ApiError) {
        return res.status(err.status).json({ error: { code: err.code, message: err.message } });
      }
      throw err;
    }
  });

  return router;
};
