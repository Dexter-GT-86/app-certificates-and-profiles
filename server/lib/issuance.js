'use strict';

const crypto = require('node:crypto');
const { transaction, nextSerial, insertCertificate } = require('./db');
const { toLocal } = require('./time');

const ISSUE = 'issue';
const REVOKE = 'revoke';

class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Payload fingerprint: the same key with a different payload is a client bug. */
function payloadHash(payload) {
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

function newOperationId() {
  return `op_${crypto.randomBytes(9).toString('hex')}`;
}

/**
 * Bulk issue with idempotency.
 *
 * The whole operation - eligibility check, certificate inserts, audit events and
 * the stored response - happens in one IMMEDIATE transaction, and the operation
 * key is written in that same transaction. A retry either replays the stored
 * response or is rejected as a misuse (409); it can never issue twice.
 */
function issueCertificates(db, actor, { courseId, idempotencyKey }) {
  const hash = payloadHash({ courseId });
  const existing = db
    .prepare(`SELECT * FROM operations WHERE tenant_id = ? AND idem_key = ?`)
    .get(actor.tenant_id, idempotencyKey);

  if (existing) {
    if (existing.request_hash !== hash) {
      throw new ApiError(
        409,
        'idempotency_key_reuse',
        'This idempotency key was already used for a different request payload.',
      );
    }
    if (existing.status === 'completed') {
      return { status: existing.http_status || 200, body: JSON.parse(existing.response), replayed: true };
    }
    // Another process is still running the operation with this key.
    throw new ApiError(409, 'idempotency_key_in_progress', 'This idempotency key is still being processed.');
  }

  return transaction(db, () => {
    const course = db
      .prepare(`SELECT id, title FROM courses WHERE id = ? AND tenant_id = ?`)
      .get(courseId, actor.tenant_id);
    if (!course) {
      // Same response for "does not exist" and "belongs to another tenant".
      throw new ApiError(404, 'course_not_found', 'Course not found.');
    }

    const rows = db
      .prepare(
        `SELECT e.id AS enrollment_id, e.status AS enrollment_status,
                l.id AS learner_id, l.name AS learner_name,
                (SELECT c.id FROM certificates c
                  WHERE c.enrollment_id = e.id AND c.status = 'active' LIMIT 1) AS active_certificate_id
           FROM enrollments e
           JOIN learners l ON l.id = e.learner_id
          WHERE e.course_id = ? AND e.tenant_id = ?
          ORDER BY l.name COLLATE NOCASE ASC, l.id ASC`,
      )
      .all(courseId, actor.tenant_id);

    const operationId = newOperationId();
    const now = new Date().toISOString();
    const localNow = toLocal(now, actor.timezone).ts;
    const outcomes = [];
    const insertAudit = db.prepare(
      `INSERT INTO audit_events (tenant_id, certificate_id, type, actor_id, at, local_ts, operation_id, meta)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    for (const row of rows) {
      if (row.enrollment_status !== 'completed') {
        outcomes.push({
          learnerId: row.learner_id,
          learnerName: row.learner_name,
          outcome: 'skipped',
          reason: 'enrollment_incomplete',
          detail: 'Learner has not completed the course.',
        });
        continue;
      }
      if (row.active_certificate_id) {
        outcomes.push({
          learnerId: row.learner_id,
          learnerName: row.learner_name,
          outcome: 'skipped',
          reason: 'already_certified',
          detail: 'Learner already holds an active certificate for this course.',
        });
        continue;
      }
      try {
        const serial = nextSerial(db, actor.tenant_id);
        const inserted = insertCertificate(db, {
          tenantId: actor.tenant_id,
          serial,
          enrollmentId: row.enrollment_id,
          courseId: course.id,
          learnerId: row.learner_id,
          issuedAt: now,
          timezone: actor.timezone,
          operationId,
        });
        const certificateId = Number(inserted.lastInsertRowid);
        insertAudit.run(
          actor.tenant_id,
          certificateId,
          ISSUE,
          actor.id,
          now,
          localNow,
          operationId,
          JSON.stringify({ serial, courseId: course.id, learnerId: row.learner_id, source: 'bulk_issue' }),
        );
        outcomes.push({ learnerId: row.learner_id, learnerName: row.learner_name, outcome: 'issued', serial });
      } catch (err) {
        // One learner failing (for example a uniqueness race) must not hide the
        // rest of the batch; the per-learner outcome records why.
        outcomes.push({
          learnerId: row.learner_id,
          learnerName: row.learner_name,
          outcome: 'failed',
          reason: 'insert_failed',
          detail: String(err.message || err),
        });
      }
    }

    const totals = outcomes.reduce(
      (acc, o) => {
        acc.total += 1;
        acc[o.outcome] += 1;
        return acc;
      },
      { total: 0, issued: 0, skipped: 0, failed: 0 },
    );

    const body = {
      operationId,
      status: totals.failed > 0 ? 'completed_with_failures' : 'completed',
      course: { id: course.id, title: course.title },
      requestedAt: now,
      completedAt: new Date().toISOString(),
      totals,
      outcomes,
    };

    db.prepare(
      `INSERT INTO operations (id, tenant_id, idem_key, request_hash, status, http_status, response, created_at, completed_at)
       VALUES (?, ?, ?, ?, 'completed', 200, ?, ?, ?)`,
    ).run(operationId, actor.tenant_id, idempotencyKey, hash, JSON.stringify(body), now, body.completedAt);

    return { status: 200, body, replayed: false };
  });
}

/**
 * Revocation. Repeating the call is a no-op: the status transition is guarded
 * by `status = 'active'`, and the audit table only accepts one revoke event per
 * certificate, so retries cannot duplicate audit history.
 */
function revokeCertificate(db, actor, certificateId) {
  return transaction(db, () => {
    const row = db
      .prepare(`SELECT id, status FROM certificates WHERE id = ? AND tenant_id = ?`)
      .get(certificateId, actor.tenant_id);
    if (!row) throw new ApiError(404, 'certificate_not_found', 'Certificate not found.');

    if (row.status === 'revoked') {
      const current = db.prepare(`SELECT revoked_at FROM certificates WHERE id = ?`).get(certificateId);
      return {
        status: 200,
        body: {
          id: certificateId,
          status: 'revoked',
          revokedAt: current.revoked_at,
          changed: false,
          message: 'Certificate was already revoked; no new audit event was written.',
        },
      };
    }

    const now = new Date().toISOString();
    const localNow = toLocal(now, actor.timezone).ts;
    db.prepare(`UPDATE certificates SET status = 'revoked', revoked_at = ?, revoked_by = ? WHERE id = ?`).run(
      now,
      actor.id,
      certificateId,
    );
    db.prepare(
      `INSERT INTO audit_events (tenant_id, certificate_id, type, actor_id, at, local_ts, operation_id, meta)
       VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`,
    ).run(actor.tenant_id, certificateId, REVOKE, actor.id, now, localNow, JSON.stringify({ previousStatus: 'active' }));

    return { status: 200, body: { id: certificateId, status: 'revoked', revokedAt: now, changed: true } };
  });
}

module.exports = { ApiError, issueCertificates, revokeCertificate, payloadHash };
