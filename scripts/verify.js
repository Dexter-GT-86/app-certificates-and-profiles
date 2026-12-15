'use strict';

/**
 * Acceptance checks A1-A7 against a real HTTP server and real SQLite files.
 *
 *   npm run verify            # A1-A5, A7 on a fresh temp database + A6 on a 100k fixture
 *   npm run verify -- --skip-a6   # faster loop while developing
 *
 * Every check prints PASS/FAIL with the numbers it asserted on, so a reviewer can
 * see why a scenario is considered reproduced.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const originalEmitWarning = process.emitWarning;
process.emitWarning = (warning, ...args) => {
  if (String(warning).includes('SQLite is an experimental feature')) return;
  originalEmitWarning.call(process, warning, ...args);
};

const { openDatabase } = require('../server/lib/db');
const { createApp } = require('../server/index');
const { seedDemo, seedLoad } = require('./seed');

const results = [];
let currentCheck = null;

function check(name, description) {
  currentCheck = { name, description, assertions: [], passed: true };
  results.push(currentCheck);
  console.log(`\n${name}. ${description}`);
}

function assert(label, condition, detail) {
  const status = condition ? 'PASS' : 'FAIL';
  if (!condition) currentCheck.passed = false;
  currentCheck.assertions.push({ label, ok: Boolean(condition), detail });
  console.log(`  [${status}] ${label}${detail ? ` — ${detail}` : ''}`);
}

function bootServer(dbPath) {
  const db = openDatabase(dbPath);
  seedDemo(db, { quiet: true });
  const { app } = createApp({ db, dbPath });
  return new Promise((resolve) => {
    const server = app.listen(0, () => {
      resolve({ db, server, port: server.address().port, close: () => new Promise((r) => server.close(() => { db.close(); r(); })) });
    });
  });
}

function client(port) {
  return async function api(pathname, { token, method = 'GET', body, headers = {} } = {}) {
    const res = await fetch(`http://127.0.0.1:${port}/api${pathname}`, {
      method,
      headers: {
        ...(token ? { 'X-Actor-Token': token } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let parsed = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
    return { status: res.status, body: parsed, text, headers: res.headers };
  };
}

const countCerts = (db, tenant) =>
  db.prepare('SELECT COUNT(*) AS n FROM certificates WHERE tenant_id = ?').get(tenant).n;
const countAudit = (db, tenant, type) =>
  db
    .prepare('SELECT COUNT(*) AS n FROM audit_events WHERE tenant_id = ? AND type = ?')
    .get(tenant, type).n;

async function run() {
  const skipA6 = process.argv.includes('--skip-a6');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cert-admin-verify-'));
  const dbPath = path.join(tmpDir, 'verify.db');
  const ctx = await bootServer(dbPath);
  const api = client(ctx.port);
  const { db } = ctx;

  const eastCourse = db.prepare(`SELECT id FROM courses WHERE tenant_id='east' AND title='Safety 101'`).get().id;
  const eastPrivacy = db.prepare(`SELECT id FROM courses WHERE tenant_id='east' AND title='Data Privacy 101'`).get().id;
  const eastCertId = db.prepare(`SELECT id FROM certificates WHERE tenant_id='east' AND issued_at='2026-01-10T13:30:00.000Z'`).get().id;
  const westCertId = db.prepare(`SELECT id FROM certificates WHERE tenant_id='west' AND issued_at='2026-01-10T13:30:00.000Z'`).get()
    .id;

  // ---------------------------------------------------------------- A1
  check('A1', 'Tenant isolation across list, detail, bulk issue and export');
  {
    const bobList = await api('/certificates?pageSize=100', { token: 'tok_west_bob' });
    const westTotal = countCerts(db, 'west');
    assert(
      'Bob list returns only West rows',
      bobList.status === 200 && bobList.body.total === westTotal,
      `total=${bobList.body.total}, west rows in db=${westTotal}`,
    );

    const crossDetail = await api(`/certificates/${eastCertId}`, { token: 'tok_west_bob' });
    assert(
      'Cross-tenant detail is a non-revealing 404',
      crossDetail.status === 404 && crossDetail.body.error.code === 'certificate_not_found',
      `status=${crossDetail.status}`,
    );

    const before = {
      certs: countCerts(db, 'east'),
      audit: countAudit(db, 'east', 'issue'),
    };
    const crossIssue = await api('/bulk-issue', {
      token: 'tok_west_bob',
      method: 'POST',
      body: { courseId: eastCourse },
      headers: { 'Idempotency-Key': 'a1-cross-tenant' },
    });
    const after = {
      certs: countCerts(db, 'east'),
      audit: countAudit(db, 'east', 'issue'),
    };
    assert('Cross-tenant bulk issue is rejected', crossIssue.status === 404, `status=${crossIssue.status}`);
    assert(
      'Rejected bulk issue created no certificates or audit events',
      before.certs === after.certs && before.audit === after.audit,
      `certs ${before.certs}->${after.certs}, audit ${before.audit}->${after.audit}`,
    );

    const crossExport = await api('/export.csv?sort=serial&dir=asc', { token: 'tok_west_bob' });
    const lines = crossExport.text.trim().split('\n').slice(1);
    assert(
      'Bob export contains only West serials',
      lines.every((line) => line.includes('WEST-')),
      `${lines.length} rows, serial prefix check`,
    );

    const westAlexOnly = await api('/certificates?search=Alex', { token: 'tok_west_bob' });
    assert(
      'Same learner name resolves to the West record only',
      westAlexOnly.body.items.length > 0 &&
        westAlexOnly.body.items.every((c) => c.learner.email.endsWith('@west.test')),
      `rows=${westAlexOnly.body.items.map((c) => c.learner.email).join(',')}`,
    );
  }

  // ---------------------------------------------------------------- A4
  check('A4', 'Per-learner outcomes: only eligible learners receive certificates');
  {
    const key = `a4-${crypto.randomUUID()}`;
    const res = await api('/bulk-issue', {
      token: 'tok_east_alice',
      method: 'POST',
      body: { courseId: eastCourse },
      headers: { 'Idempotency-Key': key },
    });
    const outcomes = res.body.outcomes;
    const byName = Object.fromEntries(outcomes.map((o) => [o.learnerName, o]));
    assert(
      'Outcome covers every learner in the course',
      outcomes.length === 5,
      `outcomes=${outcomes.length}`,
    );
    assert(
      'Incomplete learner is skipped with a reason',
      byName['Sam Okafor'] && byName['Sam Okafor'].outcome === 'skipped' && byName['Sam Okafor'].reason === 'enrollment_incomplete',
      `Sam=${JSON.stringify(byName['Sam Okafor'])}`,
    );
    assert(
      'Already certified learner is skipped with a reason',
      byName['Mei Chen'] && byName['Mei Chen'].outcome === 'skipped' && byName['Mei Chen'].reason === 'already_certified',
      `Mei=${JSON.stringify(byName['Mei Chen'])}`,
    );
    assert(
      'Completed, uncertified learners are issued',
      byName['Alex Lee'].outcome === 'issued' && byName['Priya Nair'].outcome === 'issued',
      `Alex=${byName['Alex Lee'].serial}, Priya=${byName['Priya Nair'].serial}`,
    );
  }

  // ---------------------------------------------------------------- A2
  check('A2', 'Retry safety: one logical operation, one certificate per learner, one audit event');
  {
    const key = 'a2-concurrent-key';
    const certsBefore = countCerts(db, 'east');
    const auditBefore = countAudit(db, 'east', 'issue');

    // Concurrent first execution: nothing has run for this key yet.
    const concurrent = await Promise.all(
      Array.from({ length: 5 }, () =>
        api('/bulk-issue', {
          token: 'tok_east_alice',
          method: 'POST',
          body: { courseId: eastPrivacy },
          headers: { 'Idempotency-Key': key },
        }),
      ),
    );
    const opIds = new Set(concurrent.map((r) => r.body.operationId));
    const bodies = new Set(concurrent.map((r) => JSON.stringify(r.body)));
    assert('All concurrent callers get 200', concurrent.every((r) => r.status === 200));
    assert('All concurrent callers share one operation id', opIds.size === 1, `ids=${[...opIds].join(',')}`);
    assert('All concurrent callers receive an identical body', bodies.size === 1, `distinct bodies=${bodies.size}`);

    const issuedCount = concurrent[0].body.totals.issued;
    const certsAfter = countCerts(db, 'east');
    assert(
      'Certificates created once per eligible learner',
      certsAfter - certsBefore === issuedCount,
      `db delta=${certsAfter - certsBefore}, issued=${issuedCount}`,
    );

    const dupes = db
      .prepare(
        `SELECT learner_id, course_id, COUNT(*) AS n FROM certificates
          WHERE tenant_id='east' AND status='active'
          GROUP BY learner_id, course_id HAVING COUNT(*) > 1`,
      )
      .all();
    assert('No learner holds two active certificates for one course', dupes.length === 0, `duplicate groups=${dupes.length}`);

    const issuedCerts = db
      .prepare(`SELECT id FROM certificates WHERE tenant_id='east' AND course_id=? AND status='active'`)
      .all(eastPrivacy);
    const auditPerCert = db
      .prepare(
        `SELECT certificate_id, COUNT(*) AS n FROM audit_events WHERE type='issue' AND certificate_id IN (${issuedCerts
          .map(() => '?')
          .join(',')}) GROUP BY certificate_id`,
      )
      .all(...issuedCerts.map((c) => c.id));
    assert(
      'Exactly one issuance audit event per certificate',
      auditPerCert.length === issuedCerts.length && auditPerCert.every((r) => r.n === 1),
      `certs=${issuedCerts.length}, audit rows=${auditPerCert.length}`,
    );

    // Sequential retries of the same key.
    const seq1 = await api('/bulk-issue', {
      token: 'tok_east_alice',
      method: 'POST',
      body: { courseId: eastPrivacy },
      headers: { 'Idempotency-Key': key },
    });
    const seq2 = await api('/bulk-issue', {
      token: 'tok_east_alice',
      method: 'POST',
      body: { courseId: eastPrivacy },
      headers: { 'Idempotency-Key': key },
    });
    assert(
      'Sequential retries replay the same stored outcome',
      JSON.stringify(seq1.body) === JSON.stringify(concurrent[0].body) &&
        JSON.stringify(seq2.body) === JSON.stringify(concurrent[0].body),
      `replay header=${seq1.headers.get('idempotency-replayed')}`,
    );
    assert(
      'Retries added no certificates or audit events',
      countCerts(db, 'east') === certsAfter && countAudit(db, 'east', 'issue') === auditBefore + issuedCount,
      `certs=${countCerts(db, 'east')}, audit=${countAudit(db, 'east', 'issue')}`,
    );
  }

  // ---------------------------------------------------------------- A3
  check('A3', 'Key misuse with a different payload is rejected with 409');
  {
    const key = 'a3-reuse-key';
    const first = await api('/bulk-issue', {
      token: 'tok_east_alice',
      method: 'POST',
      body: { courseId: eastCourse },
      headers: { 'Idempotency-Key': key },
    });
    const certsAfterFirst = countCerts(db, 'east');
    const misuse = await api('/bulk-issue', {
      token: 'tok_east_alice',
      method: 'POST',
      body: { courseId: eastPrivacy },
      headers: { 'Idempotency-Key': key },
    });
    assert('First request succeeds', first.status === 200, `issued=${first.body.totals.issued}`);
    assert('Different payload with the same key returns 409', misuse.status === 409, `status=${misuse.status}`);
    assert(
      'No second operation ran',
      countCerts(db, 'east') === certsAfterFirst,
      `certs=${countCerts(db, 'east')} (expected ${certsAfterFirst})`,
    );
    const replay = await api('/bulk-issue', {
      token: 'tok_east_alice',
      method: 'POST',
      body: { courseId: eastCourse },
      headers: { 'Idempotency-Key': key },
    });
    assert(
      'First result is preserved, not overwritten',
      replay.body.operationId === first.body.operationId && replay.body.totals.issued === first.body.totals.issued,
      `opId=${replay.body.operationId}`,
    );
  }

  // ---------------------------------------------------------------- A5
  check('A5', 'DST and tenant-local dates');
  {
    const eastDetail = await api(`/certificates/${eastCertId}`, { token: 'tok_east_alice' });
    const westDetail = await api(`/certificates/${westCertId}`, { token: 'tok_west_bob' });
    assert(
      'East renders 2026-01-11 00:30 (AEDT, UTC+11)',
      eastDetail.body.issuedAtLocal === '2026-01-11 00:30:00',
      `${eastDetail.body.issuedAt} -> ${eastDetail.body.issuedAtLocal} (offset ${eastDetail.body.issuedOffsetMinutes}m)`,
    );
    assert(
      'West renders 2026-01-10 21:30 (AWST, UTC+8)',
      westDetail.body.issuedAtLocal === '2026-01-10 21:30:00',
      `${westDetail.body.issuedAt} -> ${westDetail.body.issuedAtLocal} (offset ${westDetail.body.issuedOffsetMinutes}m)`,
    );

    const eastCsv = await api('/export.csv?sort=serial&dir=asc', { token: 'tok_east_alice' });
    const eastRow = eastCsv.text.split('\n').find((line) => line.includes(eastDetail.body.serial));
    assert('East CSV uses the tenant-local calendar date', eastRow && eastRow.endsWith('2026-01-11'), `row="${eastRow}"`);

    const westCsv = await api('/export.csv?sort=serial&dir=asc', { token: 'tok_west_bob' });
    const westRow = westCsv.text.split('\n').find((line) => line.includes(westDetail.body.serial));
    assert('West CSV uses the tenant-local calendar date', westRow && westRow.endsWith('2026-01-10'), `row="${westRow}"`);

    const sorted = await api('/certificates?sort=issued&dir=asc&pageSize=5', { token: 'tok_east_alice' });
    const dates = sorted.body.items.map((c) => c.issuedDate);
    assert(
      'List sorts by the tenant-local date ascending',
      dates.join('|') === [...dates].sort().join('|'),
      `first page dates=${dates.join(',')}`,
    );
  }

  // ---------------------------------------------------------------- A7
  check('A7', 'Revocation writes exactly one audit event, even when repeated');
  {
    const list = await api('/certificates?search=EAST-&sort=serial&dir=asc&pageSize=100', { token: 'tok_east_alice' });
    const target = list.body.items.find((c) => c.status === 'active');
    const revokeBefore = countAudit(db, 'east', 'revoke');
    const first = await api(`/certificates/${target.id}/revoke`, { token: 'tok_east_alice', method: 'POST' });
    const second = await api(`/certificates/${target.id}/revoke`, { token: 'tok_east_alice', method: 'POST' });
    const revokeAfter = countAudit(db, 'east', 'revoke');
    const detail = await api(`/certificates/${target.id}`, { token: 'tok_east_alice' });

    assert('First revoke changes status to revoked', first.status === 200 && first.body.changed === true);
    assert('Repeat revoke is a no-op', second.status === 200 && second.body.changed === false);
    assert('Exactly one revocation audit event exists', revokeAfter - revokeBefore === 1, `delta=${revokeAfter - revokeBefore}`);
    assert(
      'Detail shows the audit trail (issue + revoke)',
      detail.body.status === 'revoked' && detail.body.audit.filter((e) => e.type === 'revoke').length === 1,
      `events=${detail.body.audit.map((e) => e.type).join(',')}`,
    );
  }

  await ctx.close();

  // ---------------------------------------------------------------- A6
  if (!skipA6) {
    check('A6', 'Export growth: 100,000 rows, two exports, list stays available');
    const bigDbPath = path.join(tmpDir, 'verify-big.db');
    const bigCtx = await bootServer(bigDbPath);
    const bigApi = client(bigCtx.port);
    const seedStart = Date.now();
    seedLoad(bigCtx.db, 'east', 100000);
    console.log(`  (fixture: 100,000 East certificates generated in ${((Date.now() - seedStart) / 1000).toFixed(1)}s)`);

    const params = '/export.csv?search=Load+Learner&sort=issued&dir=asc';
    const firstStart = Date.now();
    const firstExportPromise = bigApi(params, { token: 'tok_east_alice' });
    // While the export streams, the list endpoint must stay responsive.
    await new Promise((r) => setTimeout(r, 15));
    const listStart = Date.now();
    const listDuring = await bigApi('/certificates?search=Load+Learner&sort=issued&dir=asc&page=2&pageSize=20', {
      token: 'tok_east_alice',
    });
    const listMs = Date.now() - listStart;
    const firstExport = await firstExportPromise;
    const firstMs = Date.now() - firstStart;

    const secondStart = Date.now();
    const secondExport = await bigApi(params, { token: 'tok_east_alice' });
    const secondMs = Date.now() - secondStart;

    const rowsOf = (text) => text.trim().split('\n').slice(1);
    const firstRows = rowsOf(firstExport.text);
    const secondRows = rowsOf(secondExport.text);

    assert('List request during export succeeds', listDuring.status === 200, `status=${listDuring.status}`);
    assert('List stays fast while exporting', listMs < 2000, `${listMs}ms`);
    assert('First export completes within 60s', firstMs < 60000, `${(firstMs / 1000).toFixed(2)}s`);
    assert('Second export completes within 60s', secondMs < 60000, `${(secondMs / 1000).toFixed(2)}s`);
    assert('CSV has exactly the 100,000 matching rows', firstRows.length === 100000, `rows=${firstRows.length}`);
    assert(
      'Repeated export is byte-identical (stable order for equal sort keys)',
      crypto.createHash('sha1').update(firstExport.text).digest('hex') ===
        crypto.createHash('sha1').update(secondExport.text).digest('hex'),
      `sha1=${crypto.createHash('sha1').update(firstExport.text).digest('hex').slice(0, 12)}`,
    );
    const keys = firstRows.map((line) => line.split(',')[3]);
    const monotonic = keys.every((d, i) => i === 0 || keys[i - 1] <= d);
    assert('Rows are ordered by tenant-local date ascending', monotonic, `first=${keys[0]}, last=${keys[keys.length - 1]}`);
    assert(
      'CSV stays inside the tenant',
      firstRows.every((line) => line.includes('EAST-')),
      `sample="${firstRows[0]}"`,
    );

    // Default quick-start dataset is untouched by the load fixture.
    const quick = bigCtx.db
      .prepare(`SELECT COUNT(*) AS n FROM certificates WHERE tenant_id='east' AND serial LIKE 'EAST-0000%' AND course_id != (SELECT id FROM courses WHERE tenant_id='east' AND title LIKE 'Load Test%')`)
      .get().n;
    assert('Quick-start rows still present after generating 100k rows', quick === 26, `quick-start rows=${quick}`);
    await bigCtx.close();
  }

  fs.rmSync(tmpDir, { recursive: true, force: true });

  const failed = results.filter((r) => !r.passed);
  console.log('\n────────────────────────────────────────');
  console.log(`Checks: ${results.length} · assertions: ${results.reduce((n, r) => n + r.assertions.length, 0)} · failed checks: ${failed.length}`);
  if (failed.length) {
    for (const f of failed) {
      const bad = f.assertions.filter((a) => !a.ok).map((a) => a.label);
      console.log(`  ${f.name} failed: ${bad.join(' | ')}`);
    }
  } else {
    console.log('All acceptance scenarios reproduced.');
  }
  process.exit(failed.length ? 1 : 0);
}

run().catch((err) => {
  console.error('\nVerification crashed:', err && err.stack ? err.stack : err);
  process.exit(2);
});
