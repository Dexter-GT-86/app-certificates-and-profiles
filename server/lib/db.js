'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const { toLocal } = require('./time');

const DEFAULT_DB_PATH = path.join(__dirname, '..', '..', 'data', 'console.db');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS tenants (
  id       TEXT PRIMARY KEY,
  name     TEXT NOT NULL,
  timezone TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS admins (
  id        TEXT PRIMARY KEY,
  email     TEXT NOT NULL UNIQUE,
  name      TEXT NOT NULL,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  token     TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS learners (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  name      TEXT NOT NULL,
  email     TEXT NOT NULL,
  UNIQUE (tenant_id, email)
);
CREATE INDEX IF NOT EXISTS ix_learners_name ON learners (tenant_id, name);

CREATE TABLE IF NOT EXISTS courses (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  title     TEXT NOT NULL,
  UNIQUE (tenant_id, title)
);

CREATE TABLE IF NOT EXISTS enrollments (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id    TEXT NOT NULL REFERENCES tenants(id),
  course_id    INTEGER NOT NULL REFERENCES courses(id),
  learner_id   INTEGER NOT NULL REFERENCES learners(id),
  status       TEXT NOT NULL CHECK (status IN ('completed', 'incomplete')),
  completed_at TEXT,
  UNIQUE (course_id, learner_id)
);
CREATE INDEX IF NOT EXISTS ix_enrollments_course ON enrollments (tenant_id, course_id, status);

CREATE TABLE IF NOT EXISTS certificates (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id     TEXT NOT NULL REFERENCES tenants(id),
  serial        TEXT NOT NULL,
  enrollment_id INTEGER NOT NULL REFERENCES enrollments(id),
  course_id     INTEGER NOT NULL REFERENCES courses(id),
  learner_id    INTEGER NOT NULL REFERENCES learners(id),
  issued_at     TEXT NOT NULL,          -- UTC, ISO-8601
  local_ts      TEXT NOT NULL,          -- tenant-local 'YYYY-MM-DD HH:mm:ss', used for sorting
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  revoked_at    TEXT,
  revoked_by    TEXT,
  issue_op_id   TEXT,
  UNIQUE (tenant_id, serial)
);
-- At most one ACTIVE certificate per enrollment. This is the database-level
-- guarantee behind retry safety: even a duplicated request cannot mint a
-- second active certificate for the same learner/course.
CREATE UNIQUE INDEX IF NOT EXISTS ux_certificates_active_enrollment
  ON certificates (enrollment_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS ix_certificates_tenant_local ON certificates (tenant_id, local_ts);
CREATE INDEX IF NOT EXISTS ix_certificates_tenant_serial ON certificates (tenant_id, serial);
CREATE INDEX IF NOT EXISTS ix_certificates_learner ON certificates (tenant_id, learner_id);
CREATE INDEX IF NOT EXISTS ix_certificates_course ON certificates (tenant_id, course_id);

CREATE TABLE IF NOT EXISTS audit_events (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id      TEXT NOT NULL REFERENCES tenants(id),
  certificate_id INTEGER NOT NULL REFERENCES certificates(id),
  type           TEXT NOT NULL CHECK (type IN ('issue', 'revoke')),
  actor_id       TEXT NOT NULL,
  at             TEXT NOT NULL,
  local_ts       TEXT NOT NULL,
  operation_id   TEXT,
  meta           TEXT
);
CREATE INDEX IF NOT EXISTS ix_audit_certificate ON audit_events (certificate_id);
-- One issuance event and one revocation event per certificate at most, no
-- matter how many times the request is retried.
CREATE UNIQUE INDEX IF NOT EXISTS ux_audit_issue ON audit_events (certificate_id) WHERE type = 'issue';
CREATE UNIQUE INDEX IF NOT EXISTS ux_audit_revoke ON audit_events (certificate_id) WHERE type = 'revoke';

CREATE TABLE IF NOT EXISTS operations (
  id            TEXT PRIMARY KEY,
  tenant_id     TEXT NOT NULL REFERENCES tenants(id),
  idem_key      TEXT NOT NULL,
  request_hash  TEXT NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('running', 'completed')),
  http_status   INTEGER,
  response      TEXT,
  created_at    TEXT NOT NULL,
  completed_at  TEXT,
  UNIQUE (tenant_id, idem_key)
);

CREATE TABLE IF NOT EXISTS counters (
  tenant_id TEXT NOT NULL,
  name      TEXT NOT NULL,
  value     INTEGER NOT NULL,
  PRIMARY KEY (tenant_id, name)
);
`;

function openDatabase(dbPath = DEFAULT_DB_PATH) {
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec('PRAGMA synchronous = NORMAL');
  db.exec(SCHEMA);
  return db;
}

/** Run fn inside an IMMEDIATE transaction so writers are serialized. */
function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* rollback on an already-closed transaction is not interesting */
    }
    throw err;
  }
}

/**
 * Allocate the next serial for a tenant. Must be called inside a transaction:
 * serials are per tenant and strictly increasing so they stay unique even
 * under concurrent issuance.
 */
function nextSerial(db, tenantId) {
  const row = db
    .prepare(
      `INSERT INTO counters (tenant_id, name, value) VALUES (?, 'certificate_serial', 1)
       ON CONFLICT (tenant_id, name) DO UPDATE SET value = value + 1
       RETURNING value`,
    )
    .get(tenantId);
  const prefix = tenantId.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4).padEnd(4, 'X');
  return `${prefix}-${String(row.value).padStart(6, '0')}`;
}

/** Current counter value without incrementing (used by seeders to keep numbering). */
function peekSerial(db, tenantId) {
  const row = db
    .prepare(`SELECT value FROM counters WHERE tenant_id = ? AND name = 'certificate_serial'`)
    .get(tenantId);
  return row ? row.value : 0;
}

function setSerial(db, tenantId, value) {
  db.prepare(
    `INSERT INTO counters (tenant_id, name, value) VALUES (?, 'certificate_serial', ?)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = excluded.value`,
  ).run(tenantId, value);
}

/** Store the tenant-local representation next to the UTC instant. */
function insertCertificate(db, fields) {
  const tz = fields.timezone;
  const local = toLocal(fields.issuedAt, tz);
  return db
    .prepare(
      `INSERT INTO certificates
         (tenant_id, serial, enrollment_id, course_id, learner_id, issued_at, local_ts, status, issue_op_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
    )
    .run(
      fields.tenantId,
      fields.serial,
      fields.enrollmentId,
      fields.courseId,
      fields.learnerId,
      new Date(fields.issuedAt).toISOString(),
      local.ts,
      fields.operationId || null,
    );
}

module.exports = {
  openDatabase,
  transaction,
  nextSerial,
  peekSerial,
  setSerial,
  insertCertificate,
  DEFAULT_DB_PATH,
};
