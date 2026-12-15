'use strict';

/**
 * Demo + load data generator.
 *
 *   node scripts/seed.js                              # quick-start demo dataset (idempotent)
 *   node scripts/seed.js --reset                      # wipe the database first
 *   node scripts/seed.js --tenant east --certificates 100000   # A6 load fixture
 *
 * The load fixture only ever adds rows; it never rewrites the quick-start rows,
 * so the two can coexist and the demo data stays reproducible.
 */

const fs = require('node:fs');
const path = require('node:path');
const { openDatabase, transaction, nextSerial, setSerial, insertCertificate, DEFAULT_DB_PATH } = require('../server/lib/db');
const { toLocal } = require('../server/lib/time');

function parseArgs(argv) {
  const out = { reset: false, db: null, tenant: null, certificates: 0, quiet: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--reset') out.reset = true;
    else if (arg === '--quiet') out.quiet = true;
    else if (arg === '--db') out.db = argv[++i];
    else if (arg === '--tenant') out.tenant = argv[++i];
    else if (arg === '--certificates') out.certificates = Number.parseInt(argv[++i], 10) || 0;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return out;
}

function log(args, ...rest) {
  if (!args.quiet) console.log(...rest);
}

function getOrCreateTenant(db, id, name, timezone) {
  const existing = db.prepare('SELECT id FROM tenants WHERE id = ?').get(id);
  if (existing) return id;
  db.prepare('INSERT INTO tenants (id, name, timezone) VALUES (?, ?, ?)').run(id, name, timezone);
  return id;
}

function getOrCreateAdmin(db, { id, email, name, tenantId, token }) {
  const existing = db.prepare('SELECT id FROM admins WHERE id = ?').get(id);
  if (!existing) {
    db.prepare('INSERT INTO admins (id, email, name, tenant_id, token) VALUES (?, ?, ?, ?, ?)').run(
      id,
      email,
      name,
      tenantId,
      token,
    );
  }
  return id;
}

function getOrCreateLearner(db, tenantId, name, email) {
  const existing = db.prepare('SELECT id FROM learners WHERE tenant_id = ? AND email = ?').get(tenantId, email);
  if (existing) return existing.id;
  const info = db
    .prepare('INSERT INTO learners (tenant_id, name, email) VALUES (?, ?, ?)')
    .run(tenantId, name, email);
  return Number(info.lastInsertRowid);
}

function getOrCreateCourse(db, tenantId, title) {
  const existing = db.prepare('SELECT id FROM courses WHERE tenant_id = ? AND title = ?').get(tenantId, title);
  if (existing) return existing.id;
  const info = db.prepare('INSERT INTO courses (tenant_id, title) VALUES (?, ?)').run(tenantId, title);
  return Number(info.lastInsertRowid);
}

function getOrCreateEnrollment(db, tenantId, courseId, learnerId, status) {
  const existing = db
    .prepare('SELECT id FROM enrollments WHERE course_id = ? AND learner_id = ?')
    .get(courseId, learnerId);
  if (existing) return existing.id;
  const info = db
    .prepare('INSERT INTO enrollments (tenant_id, course_id, learner_id, status, completed_at) VALUES (?, ?, ?, ?, ?)')
    .run(tenantId, courseId, learnerId, status, status === 'completed' ? '2025-12-01T00:00:00.000Z' : null);
  return Number(info.lastInsertRowid);
}

function addCertificate(db, { tenantId, timezone, enrollmentId, courseId, learnerId, issuedAt, actorId, operationId }) {
  const serial = nextSerial(db, tenantId);
  const info = insertCertificate(db, {
    tenantId,
    serial,
    enrollmentId,
    courseId,
    learnerId,
    issuedAt,
    timezone,
    operationId: operationId || null,
  });
  const certificateId = Number(info.lastInsertRowid);
  if (actorId) {
    const local = toLocal(issuedAt, timezone).ts;
    db.prepare(
      `INSERT INTO audit_events (tenant_id, certificate_id, type, actor_id, at, local_ts, operation_id, meta)
       VALUES (?, ?, 'issue', ?, ?, ?, ?, ?)`,
    ).run(
      tenantId,
      certificateId,
      actorId,
      new Date(issuedAt).toISOString(),
      local,
      operationId || null,
      JSON.stringify({ serial, courseId, learnerId, source: 'seed' }),
    );
  }
  return { certificateId, serial };
}

function revokeSeeded(db, { tenantId, timezone, certificateId, actorId, revokedAt }) {
  db.prepare(`UPDATE certificates SET status = 'revoked', revoked_at = ?, revoked_by = ? WHERE id = ?`).run(
    new Date(revokedAt).toISOString(),
    actorId,
    certificateId,
  );
  db.prepare(
    `INSERT INTO audit_events (tenant_id, certificate_id, type, actor_id, at, local_ts, operation_id, meta)
     VALUES (?, ?, 'revoke', ?, ?, ?, NULL, ?)`,
  ).run(
    tenantId,
    certificateId,
    actorId,
    new Date(revokedAt).toISOString(),
    toLocal(revokedAt, timezone).ts,
    JSON.stringify({ previousStatus: 'active', source: 'seed' }),
  );
}

function seedDemo(db, args) {
  const already = db.prepare('SELECT COUNT(*) AS n FROM tenants').get().n;
  if (already > 0) {
    log(args, 'Demo data already present - skipping quick-start seed.');
    return;
  }

  transaction(db, () => {
    // --- Tenants -----------------------------------------------------------------
    getOrCreateTenant(db, 'east', 'East Training', 'Australia/Sydney');
    getOrCreateTenant(db, 'west', 'West Training', 'Australia/Perth');

    const east = { id: 'east', tz: 'Australia/Sydney' };
    const west = { id: 'west', tz: 'Australia/Perth' };

    getOrCreateAdmin(db, {
      id: 'adm_alice',
      email: 'alice@east.test',
      name: 'Alice Nguyen',
      tenantId: east.id,
      token: 'tok_east_alice',
    });
    getOrCreateAdmin(db, {
      id: 'adm_bob',
      email: 'bob@west.test',
      name: 'Bob Ferreira',
      tenantId: west.id,
      token: 'tok_west_bob',
    });

    const A5_INSTANT = '2026-01-10T13:30:00.000Z'; // East 2026-01-11 00:30, West 2026-01-10 21:30

    // --- East --------------------------------------------------------------------
    const eastSafety = getOrCreateCourse(db, east.id, 'Safety 101');
    const eastPrivacy = getOrCreateCourse(db, east.id, 'Data Privacy 101');
    const eastInduction = getOrCreateCourse(db, east.id, 'Workplace Induction');

    const alexEast = getOrCreateLearner(db, east.id, 'Alex Lee', 'alex.lee@east.test');
    const priya = getOrCreateLearner(db, east.id, 'Priya Nair', 'priya.nair@east.test');
    const sam = getOrCreateLearner(db, east.id, 'Sam Okafor', 'sam.okafor@east.test');
    const mei = getOrCreateLearner(db, east.id, 'Mei Chen', 'mei.chen@east.test');
    const hannah = getOrCreateLearner(db, east.id, 'Hannah Kim', 'hannah.kim@east.test');
    const tomas = getOrCreateLearner(db, east.id, 'Tomas Ruiz', 'tomas.ruiz@east.test');

    // Safety 101: one completed-but-unissued, one incomplete, one already
    // certified (A5 row), one revoked.
    getOrCreateEnrollment(db, east.id, eastSafety, alexEast, 'completed');
    getOrCreateEnrollment(db, east.id, eastSafety, priya, 'completed');
    getOrCreateEnrollment(db, east.id, eastSafety, sam, 'incomplete');
    const meiEnrollment = getOrCreateEnrollment(db, east.id, eastSafety, mei, 'completed');
    const hannahEnrollment = getOrCreateEnrollment(db, east.id, eastSafety, hannah, 'completed');

    addCertificate(db, {
      tenantId: east.id,
      timezone: east.tz,
      enrollmentId: meiEnrollment,
      courseId: eastSafety,
      learnerId: mei,
      issuedAt: A5_INSTANT,
      actorId: 'adm_alice',
      operationId: 'op_seed_east',
    });
    const hannahCert = addCertificate(db, {
      tenantId: east.id,
      timezone: east.tz,
      enrollmentId: hannahEnrollment,
      courseId: eastSafety,
      learnerId: hannah,
      issuedAt: '2025-11-02T02:00:00.000Z',
      actorId: 'adm_alice',
      operationId: 'op_seed_east',
    });
    revokeSeeded(db, {
      tenantId: east.id,
      timezone: east.tz,
      certificateId: hannahCert.certificateId,
      actorId: 'adm_alice',
      revokedAt: '2025-11-05T04:15:00.000Z',
    });

    getOrCreateEnrollment(db, east.id, eastPrivacy, tomas, 'completed');
    getOrCreateEnrollment(db, east.id, eastPrivacy, priya, 'completed');

    // Workplace Induction: 24 certified learners, so the list has enough rows to
    // exercise pagination and sorting in the UI.
    const inductionNames = [
      'Noah Williams', 'Ava Patel', 'Liam Chen', 'Sofia Rossi', 'Ethan Brown', 'Mia Johnson',
      'Lucas Silva', 'Zara Ahmed', 'Owen Clark', 'Emma Wilson', 'Kai Tanaka', 'Nina Petrov',
      'Diego Alvarez', 'Chloe Martin', 'Ravi Menon', 'Ella Novak', 'Jonas Berg', 'Lena Fischer',
      'Marco Bianchi', 'Sara Haddad', 'Theo Dubois', 'Iris van Dijk', 'Adam Kowalski', 'Ruby Osei',
    ];
    inductionNames.forEach((name, index) => {
      const slug = name.toLowerCase().replace(/[^a-z]+/g, '.');
      const learnerId = getOrCreateLearner(db, east.id, name, `${slug}@east.test`);
      const enrollmentId = getOrCreateEnrollment(db, east.id, eastInduction, learnerId, 'completed');
      // Deliberate duplicates of the same instant so equal sort keys exist.
      const day = 1 + Math.floor(index / 6);
      const issuedAt = new Date(Date.UTC(2025, 8, day, 6, 0, 0)).toISOString();
      addCertificate(db, {
        tenantId: east.id,
        timezone: east.tz,
        enrollmentId,
        courseId: eastInduction,
        learnerId,
        issuedAt,
        actorId: 'adm_alice',
        operationId: 'op_seed_east',
      });
    });

    // --- West --------------------------------------------------------------------
    const westSafety = getOrCreateCourse(db, west.id, 'Safety 101');
    const westIncident = getOrCreateCourse(db, west.id, 'Incident Reporting');

    const alexWest = getOrCreateLearner(db, west.id, 'Alex Lee', 'alex.lee@west.test');
    const grace = getOrCreateLearner(db, west.id, 'Grace Wu', 'grace.wu@west.test');
    const noah = getOrCreateLearner(db, west.id, 'Noah Patel', 'noah.patel@west.test');
    const ivy = getOrCreateLearner(db, west.id, 'Ivy Chen', 'ivy.chen@west.test');
    const nora = getOrCreateLearner(db, west.id, 'Nora Diaz', 'nora.diaz@west.test');

    const alexWestEnrollment = getOrCreateEnrollment(db, west.id, westSafety, alexWest, 'completed');
    const graceEnrollment = getOrCreateEnrollment(db, west.id, westSafety, grace, 'completed');
    getOrCreateEnrollment(db, west.id, westSafety, nora, 'completed');
    getOrCreateEnrollment(db, west.id, westSafety, noah, 'incomplete');
    getOrCreateEnrollment(db, west.id, westIncident, ivy, 'completed');

    // West also has a certified "Alex Lee": the same display name as East's
    // uncertified learner, which makes tenant isolation observable in the UI.
    addCertificate(db, {
      tenantId: west.id,
      timezone: west.tz,
      enrollmentId: alexWestEnrollment,
      courseId: westSafety,
      learnerId: alexWest,
      issuedAt: '2025-12-20T03:00:00.000Z',
      actorId: 'adm_bob',
      operationId: 'op_seed_west',
    });

    addCertificate(db, {
      tenantId: west.id,
      timezone: west.tz,
      enrollmentId: graceEnrollment,
      courseId: westSafety,
      learnerId: grace,
      issuedAt: A5_INSTANT,
      actorId: 'adm_bob',
      operationId: 'op_seed_west',
    });
  });

  const tenants = db.prepare('SELECT id, name, timezone FROM tenants ORDER BY id').all();
  const counts = db
    .prepare(
      `SELECT t.id AS tenant, (SELECT COUNT(*) FROM certificates c WHERE c.tenant_id = t.id) AS certificates,
              (SELECT COUNT(*) FROM enrollments e WHERE e.tenant_id = t.id) AS enrollments
         FROM tenants t ORDER BY t.id`,
    )
    .all();
  log(args, 'Seeded quick-start data:');
  tenants.forEach((t) => {
    const c = counts.find((x) => x.tenant === t.id);
    log(args, `  ${t.id.padEnd(5)} ${t.timezone.padEnd(18)} certificates=${c.certificates} enrollments=${c.enrollments}`);
  });
}

/**
 * A6 fixture: `count` active certificates for one tenant, in groups that share
 * an identical timestamp so that equal sort keys are exercised.
 */
function seedLoad(db, tenantId, count) {
  const tenant = db.prepare('SELECT id, name, timezone FROM tenants WHERE id = ?').get(tenantId);
  if (!tenant) throw new Error(`Unknown tenant "${tenantId}". Seed the demo data first.`);
  if (!Number.isInteger(count) || count <= 0) throw new Error('--certificates must be a positive integer');

  const started = Date.now();
  const GROUP = 250; // rows per identical timestamp
  const LEARNERS = 5000; // learners per course; blocks of 5,000 get their own course

  transaction(db, () => {
    const learnerIds = [];
    for (let i = 0; i < LEARNERS; i += 1) {
      const n = String(i + 1).padStart(5, '0');
      learnerIds.push(getOrCreateLearner(db, tenant.id, `Load Learner ${n}`, `load.learner.${n}@${tenant.id}.test`));
    }
    const courses = [];
    const courseCount = Math.ceil(count / LEARNERS);
    for (let i = 0; i < courseCount; i += 1) {
      const title = `Load Test 2026 ${String(i + 1).padStart(2, '0')}`;
      courses.push(getOrCreateCourse(db, tenant.id, title));
    }

    const insertEnrollment = db.prepare(
      `INSERT INTO enrollments (tenant_id, course_id, learner_id, status, completed_at)
       VALUES (?, ?, ?, 'completed', '2025-12-01T00:00:00.000Z')`,
    );
    const insertCert = db.prepare(
      `INSERT INTO certificates (tenant_id, serial, enrollment_id, course_id, learner_id, issued_at, local_ts, status, issue_op_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'active', 'op_load')`,
    );

    const startSerial = db.prepare(`SELECT value FROM counters WHERE tenant_id = ? AND name = 'certificate_serial'`).get(tenant.id);
    let serialValue = startSerial ? startSerial.value : 0;
    const prefix = tenant.id.toUpperCase().slice(0, 4).padEnd(4, 'X');
    const localCache = new Map();

    for (let i = 0; i < count; i += 1) {
      const courseIndex = Math.min(courses.length - 1, Math.floor(i / LEARNERS));
      const courseId = courses[courseIndex];
      const learnerId = learnerIds[i % LEARNERS];
      const enrollment = insertEnrollment.run(tenant.id, courseId, learnerId);
      const groupIndex = Math.floor(i / GROUP);
      // 400 distinct instants spread across 2025, in 30-minute steps.
      const instant = new Date(Date.UTC(2025, 0, 1, 0, 0, 0) + groupIndex * 30 * 60 * 1000).toISOString();
      let localTs = localCache.get(instant);
      if (!localTs) {
        localTs = toLocal(instant, tenant.timezone).ts;
        localCache.set(instant, localTs);
      }
      serialValue += 1;
      insertCert.run(
        tenant.id,
        `${prefix}-${String(serialValue).padStart(6, '0')}`,
        Number(enrollment.lastInsertRowid),
        courseId,
        learnerId,
        instant,
        localTs,
      );
    }
    setSerial(db, tenant.id, serialValue);
  });

  const ms = Date.now() - started;
  console.log(`Added ${count} certificates to tenant "${tenant.id}" in ${(ms / 1000).toFixed(1)}s.`);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const dbPath = args.db || process.env.DB_PATH || DEFAULT_DB_PATH;

  if (args.reset) {
    for (const suffix of ['', '-wal', '-shm']) {
      const target = `${dbPath}${suffix}`;
      if (fs.existsSync(target)) fs.rmSync(target);
    }
    log(args, `Removed ${dbPath}`);
  }

  const db = openDatabase(dbPath);
  seedDemo(db, args);
  if (args.certificates > 0) {
    if (!args.tenant) throw new Error('--tenant is required with --certificates');
    seedLoad(db, args.tenant, args.certificates);
  }
  db.close();
  log(args, `Database: ${path.resolve(dbPath)}`);
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error(err.message || err);
    process.exit(1);
  }
}

module.exports = { seedDemo, seedLoad };
