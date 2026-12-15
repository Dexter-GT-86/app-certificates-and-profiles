'use strict';

const { toLocal } = require('./time');

// Sorting is whitelisted. Equal sort keys always fall back to certificate id,
// so repeated exports of the same query return rows in a stable relative order.
const SORTS = {
  issued: { column: 'c.local_ts', label: 'issue date (tenant local)' },
  learner: { column: 'l.name', label: 'learner name' },
  serial: { column: 'c.serial', label: 'serial number' },
  course: { column: 'co.title', label: 'course title' },
};

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

function parseListParams(query) {
  const search = typeof query.search === 'string' ? query.search.trim() : '';
  const sort = Object.hasOwn(SORTS, query.sort) ? query.sort : 'issued';
  const dir = String(query.dir || '').toLowerCase() === 'asc' ? 'asc' : 'desc';
  const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
  const rawSize = Number.parseInt(query.pageSize, 10) || DEFAULT_PAGE_SIZE;
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, rawSize));
  return { search, sort, dir, page, pageSize };
}

function whereClause(actor, search) {
  const clauses = ['c.tenant_id = ?'];
  const params = [actor.tenant_id];
  if (search) {
    // Learner name or serial number. SQLite LIKE is case-insensitive for ASCII.
    clauses.push('(l.name LIKE ? OR c.serial LIKE ?)');
    const pattern = `%${search}%`;
    params.push(pattern, pattern);
  }
  return { sql: clauses.join(' AND '), params };
}

function orderClause(sort, dir) {
  const column = (SORTS[sort] || SORTS.issued).column;
  const direction = dir === 'asc' ? 'ASC' : 'DESC';
  return `ORDER BY ${column} ${direction}, c.id ASC`;
}

const SELECT_COLUMNS = `
  c.id, c.serial, c.status, c.issued_at, c.local_ts, c.revoked_at,
  l.id AS learner_id, l.name AS learner_name, l.email AS learner_email,
  co.id AS course_id, co.title AS course_title`;

function listCertificates(db, actor, params) {
  const filter = whereClause(actor, params.search);
  const total = db
    .prepare(
      `SELECT COUNT(*) AS n FROM certificates c
         JOIN learners l ON l.id = c.learner_id
         JOIN courses co ON co.id = c.course_id
        WHERE ${filter.sql}`,
    )
    .get(...filter.params).n;

  const offset = (params.page - 1) * params.pageSize;
  const rows = db
    .prepare(
      `SELECT ${SELECT_COLUMNS} FROM certificates c
         JOIN learners l ON l.id = c.learner_id
         JOIN courses co ON co.id = c.course_id
        WHERE ${filter.sql}
        ${orderClause(params.sort, params.dir)}
        LIMIT ? OFFSET ?`,
    )
    .all(...filter.params, params.pageSize, offset);

  return {
    items: rows.map((row) => serializeCertificate(row, actor.timezone)),
    page: params.page,
    pageSize: params.pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / params.pageSize)),
    sort: params.sort,
    dir: params.dir,
    search: params.search,
  };
}

function getCertificateRow(db, actor, id) {
  return (
    db
      .prepare(
        `SELECT ${SELECT_COLUMNS} FROM certificates c
           JOIN learners l ON l.id = c.learner_id
           JOIN courses co ON co.id = c.course_id
          WHERE c.id = ? AND c.tenant_id = ?`,
      )
      .get(id, actor.tenant_id) || null
  );
}

/**
 * Streaming source for the CSV export. It reuses exactly the same filter and
 * sort as the list endpoint, so an export always mirrors what the admin sees.
 * Rows are pulled in chunks so the event loop stays free for other requests.
 */
function buildExportQuery(actor, params) {
  const filter = whereClause(actor, params.search);
  return {
    sql: `SELECT l.name AS learner_name, co.title AS course_title, c.serial, c.local_ts
            FROM certificates c
            JOIN learners l ON l.id = c.learner_id
            JOIN courses co ON co.id = c.course_id
           WHERE ${filter.sql}
           ${orderClause(params.sort, params.dir)}`,
    params: filter.params,
  };
}

function countCertificates(db, actor, params) {
  const filter = whereClause(actor, params.search);
  return db
    .prepare(
      `SELECT COUNT(*) AS n FROM certificates c
         JOIN learners l ON l.id = c.learner_id
         JOIN courses co ON co.id = c.course_id
        WHERE ${filter.sql}`,
    )
    .get(...filter.params).n;
}

function serializeCertificate(row, timeZone) {
  const local = toLocal(row.issued_at, timeZone);
  const revoked = row.revoked_at ? toLocal(row.revoked_at, timeZone) : null;
  return {
    id: row.id,
    serial: row.serial,
    status: row.status,
    learner: { id: row.learner_id, name: row.learner_name, email: row.learner_email },
    course: { id: row.course_id, title: row.course_title },
    issuedAt: row.issued_at,
    issuedDate: local.date,
    issuedAtLocal: local.ts,
    issuedOffsetMinutes: local.offsetMinutes,
    revokedAt: row.revoked_at || null,
    revokedAtLocal: revoked ? revoked.ts : null,
    tenantTimezone: timeZone,
  };
}

module.exports = {
  SORTS,
  parseListParams,
  listCertificates,
  getCertificateRow,
  serializeCertificate,
  countCertificates,
  buildExportQuery,
};
