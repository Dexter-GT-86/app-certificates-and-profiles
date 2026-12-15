# Certificate Admin Console

Internal, multi-tenant console for reviewing course completions, issuing certificates in bulk, revoking them with an audit trail, and exporting certificate data. Built for the Ocean AI Labs technical assessment (briefing pack v20261102).

Stack: **Node.js 22 + Express 4 + SQLite (`node:sqlite`)** for the API, **React 18 + Vite** for the UI. One process serves both.

---

## 1. Quick start (one command)

```bash
npm start
```

That single command installs declared dependencies if `node_modules` is missing, builds the frontend bundle if it is stale, creates and seeds the demo database at `data/console.db` if it is empty, and serves the app on <http://localhost:8787>.

Verification (second command):

```bash
npm run verify
```

Requirements: Node.js >= 22.5 (uses the built-in `node:sqlite`). No database server, no Docker, no environment file.

## 2. Actor context

There is no login UI. Every API request is resolved to one tenant admin through a header and the tenant comes from that admin's record, never from the request.

| Admin | Token (`X-Actor-Token`) | Tenant | Timezone |
|---|---|---|---|
| alice@east.test | `tok_east_alice` | East Training | `Australia/Sydney` |
| bob@west.test | `tok_west_bob` | West Training | `Australia/Perth` |

The UI exposes the same thing as an "Acting as" picker. `GET /api/bootstrap` lists the actors and tokens — it is a demo-only convenience endpoint so the console works without a login screen, and it can be switched off with `EXPOSE_DEMO_ACTORS=false`.

```bash
curl -s -H 'X-Actor-Token: tok_east_alice' 'http://localhost:8787/api/certificates?pageSize=5'
```

## 3. Demo data

Seeded by `npm start` (or explicitly with `npm run seed`):

- **Tenants**: East (`Australia/Sydney`, UTC+11 in January), West (`Australia/Perth`, UTC+8 all year).
- **Admins**: alice@east.test bound to East, bob@west.test bound to West.
- **Both tenants** contain a course titled `Safety 101` and a learner named `Alex Lee` (different learner rows, different emails — East's is uncertified, West's is certified, which makes isolation visible in the UI).
- **Safety 101 (East)**: Alex Lee and Priya Nair completed and uncertified; Sam Okafor incomplete; Mei Chen completed with an active certificate issued at `2026-01-10T13:30:00Z`; Hannah Kim completed with a **revoked** certificate. This one course covers issued, skipped-incomplete, skipped-already-certified and revoked cases.
- **Safety 101 (West)**: Grace Wu certified at the same UTC instant as Mei Chen (the A5 pair), Alex Lee certified earlier, Nora Diaz completed and uncertified, Noah Patel incomplete.
- **Workplace Induction (East)**: 24 certificates across a handful of dates, so pagination and sorting have something to work with.

Reseed from scratch at any time:

```bash
npm run seed -- --reset
```

### 100,000-row fixture (A6)

```bash
npm run seed:big
# equivalent: node scripts/seed.js --tenant east --certificates 100000
```

It **adds** 100,000 East certificates (5,000 learners across 20 `Load Test 2026 NN` courses, issued in groups of 250 that share an identical timestamp so equal sort keys are exercised) and never rewrites the quick-start rows. To keep the demo dataset pristine, point it at a separate file:

```bash
node scripts/seed.js --db /tmp/big.db --tenant east --certificates 100000
DB_PATH=/tmp/big.db npm start
```

## 4. Reproducing the acceptance scenarios

`npm run verify` boots a real HTTP server on an ephemeral port against a fresh temp database, runs A1–A5 and A7 there, then builds a second temp database with 100,000 rows for A6. It prints each assertion with the numbers it asserted on:

```
A1. Tenant isolation across list, detail, bulk issue and export
  [PASS] Bob list returns only West rows — total=2, west rows in db=2
  ...
Checks: 7 · assertions: 40 · failed checks: 0
```

Use `npm run verify -- --skip-a6` for a fast loop (A6 takes a few seconds of fixture generation).

Manual reproduction, with the app running on `:8787`:

**A1 — tenant isolation.** Sign in as Bob in the UI: the tenant chip reads West Training / Australia/Perth and the list only ever shows `WEST-…` serials. Over HTTP:

```bash
# East certificate (id 1 = EAST-000001 / Mei Chen), requested by the West admin
curl -s -o /dev/null -w '%{http_code}\n' -H 'X-Actor-Token: tok_west_bob' localhost:8787/api/certificates/1   # 404
# West admin issues to an East course
curl -s -X POST -H 'X-Actor-Token: tok_west_bob' -H 'Idempotency-Key: x1' \
     -H 'content-type: application/json' -d '{"courseId":1}' localhost:8787/api/bulk-issue            # 404 course_not_found
curl -s -H 'X-Actor-Token: tok_west_bob' 'localhost:8787/api/export.csv?sort=serial&dir=asc' | head -3  # WEST rows only
```

Cross-tenant detail answers with the same `certificate_not_found` body as a genuinely missing id, so the response never reveals that the row exists elsewhere. A cross-tenant bulk issue fails the course lookup before any write, so no certificate and no audit event is created.

**A2 — retry safety.** In the UI, issue to Safety 101 and watch the button disable while the operation runs. Over HTTP, the same key concurrently and sequentially:

```bash
for i in 1 2 3 4 5; do
  curl -s -X POST -H 'X-Actor-Token: tok_east_alice' -H 'Idempotency-Key: demo-k1' \
       -H 'content-type: application/json' -d '{"courseId":2}' localhost:8787/api/bulk-issue &
done; wait
```

All five responses carry the same `operationId` and the same body; replayed responses also carry `Idempotency-Replayed: true`. The database has one certificate per learner and one issuance audit event per certificate (enforced by `ux_certificates_active_enrollment` and `ux_audit_issue`).

**A3 — key misuse.** Repeat the call with the same key but `"courseId":1` → `409` `idempotency_key_reuse`; no second operation runs and the stored first result is untouched.

**A4 — learner outcomes.** Bulk issue on Safety 101 (East) returns per-learner outcomes: Alex Lee / Priya Nair `issued`, Sam Okafor `skipped: enrollment_incomplete`, Mei Chen `skipped: already_certified`. The UI shows the same table with the reason text.

**A5 — DST and tenant-local date.** Open Mei Chen's certificate (East) and Grace Wu's (West); both are `2026-01-10T13:30:00Z`:

| Tenant | Displayed local time | Offset |
|---|---|---|
| East (Australia/Sydney) | `2026-01-11 00:30` | +11h (AEDT) |
| West (Australia/Perth) | `2026-01-10 21:30` | +8h (AWST) |

The detail modal also shows the raw UTC timestamp. List sorting and the CSV's `issued_date_local` column use the same tenant-local calendar date.

**A6 — export growth.**

```bash
npm run seed:big      # or: npm run verify  (builds its own 100k fixture)
```

Apply a search and sort in the UI (`Load Learner`, sorted by issue date ascending), then click **Export CSV** twice. The exports measure 100,000 rows and return in well under a second locally; while the first export streams, the certificate list stays responsive (the verifier asserts the list request completes in <2s during the export). Repeating the export yields a byte-identical file because every sort has a deterministic `c.id` tiebreaker.

**A7 — revocation audit.** Open any active certificate → Revoke → confirm. Status becomes `revoked`, one `revoke` event appears in the audit trail. Press revoke again (or `curl` the same URL twice): the second call returns `changed: false` and writes no new audit event.

## 5. API

| Method | Path | Notes |
|---|---|---|
| GET | `/api/health` | liveness |
| GET | `/api/bootstrap` | demo actors + tokens (no auth; disable with `EXPOSE_DEMO_ACTORS=false`) |
| GET | `/api/me` | calling actor and tenant |
| GET | `/api/courses` | tenant courses with `enrollments`, `completed`, `eligible` counts |
| GET | `/api/certificates` | `search` (learner name or serial), `sort` (`issued`\|`learner`\|`serial`\|`course`), `dir`, `page`, `pageSize` (max 100) |
| GET | `/api/certificates/:id` | detail + audit trail; 404 for other tenants |
| GET | `/api/certificates/:id/audit` | audit events only |
| POST | `/api/bulk-issue` | body `{courseId}`, header `Idempotency-Key` (required) |
| POST | `/api/certificates/:id/revoke` | idempotent; second call is a no-op |
| GET | `/api/export.csv` | same `search`/`sort`/`dir` as the list; `X-Total-Rows` header |

## 6. Design notes

**Data model.** `tenants → admins / learners / courses → enrollments → certificates` plus `audit_events`, `operations` (idempotency records) and `counters` (per-tenant serial numbers). Serials look like `EAST-000027` and come from an atomic per-tenant counter inside the issuance transaction.

**Tenant isolation.** Every query is filtered by `req.actor.tenant_id`; the tenant is derived from the token, never from a query parameter or body. Cross-tenant reads return the same 404 as a missing row; cross-tenant writes fail the course lookup before any insert.

**Idempotency.** `POST /api/bulk-issue` requires an `Idempotency-Key`. The operation key, the payload hash, the certificate inserts, the audit events and the stored response are written in one `BEGIN IMMEDIATE` transaction. A retry either replays the stored response or gets `409`; a key reused with a different payload gets `409` and cannot overwrite the first result. The UI generates a key per attempt, keeps it across a failed retry, and disables the button while the request is in flight. Two database constraints back the application logic: at most one **active** certificate per enrollment, and at most one `issue` / `revoke` audit row per certificate.

**Timezone.** UTC ISO timestamps are stored; the tenant-local representation is computed from the tenant's IANA zone (never a fixed offset) and stored alongside (`local_ts`) so sorting and export stay index-friendly while remaining DST-correct.

**Export.** The export reuses the list's filter and ordering, streams the CSV in 500-row chunks with a `setImmediate` yield and backpressure handling, so a 100k-row export does not block other requests. Ordering always ends with `c.id ASC`, which is what makes repeated exports byte-identical when sort keys tie.

## 7. Known defects and unfinished work

Honest list of what is weak or missing:

1. **In-flight waits are process-local.** If two app instances share a database and both receive the same key before the first commits, the loser returns `409 idempotency_key_in_progress` instead of waiting for the stored result. Single-process behaviour is correct and the DB constraints still prevent double issuance, but a multi-instance deployment should poll/re-read the `operations` row.
2. **Search is `LIKE '%term%'`.** Fine at 100k rows (the A6 list stays in the low milliseconds), but it cannot use an index; millions of rows would need FTS5 or a trigram index.
3. **Pagination is `OFFSET`-based.** Deep pages on a very large tenant degrade; keyset pagination would be the fix.
4. **No real authentication.** Tokens are plaintext in the database and `/api/bootstrap` exposes them for the demo. That endpoint is flag-disabled, but a production build needs real sessions and hashed secrets.
5. **Historical rows keep the timezone they were written in.** `local_ts` is materialised at write time; changing a tenant's timezone later would leave old rows in the old zone. A tz-change migration would need to recompute (or the column would need to go).
6. **Revoked certificates can be reissued.** A revocation frees the enrollment, so a later bulk issue mints a new certificate (new serial). That is a deliberate reading of "already certified" = "holds an *active* certificate", but it is a product decision worth confirming.
7. **Bulk issue is synchronous.** A course with tens of thousands of eligible learners would hold the HTTP request open and lock the writer for the duration; this should become a queued job with a status endpoint.
8. **No unit-test suite.** `scripts/verify.js` is an end-to-end scenario suite (40 assertions, HTTP + SQLite), not unit tests; there is no coverage measurement, no lint config and no CI.
9. **Export has no size cap** and no resumability; a 10M-row tenant would produce a multi-hundred-MB download.
10. **UI niceties missing**: no virtualised table, no column-level filters, no toast system, no optimistic update after revoke (the list refetches instead).

## 8. AI evidence and written answers

- `ai/sessions/` — native/derived exports of every AI session used, including the failed steps.
- `ai/session-index.csv` — one row per session.
- `ai/decision-log.md` — three material decisions (accepted, corrected, tradeoff) with session/commit/verification links.
- `ai/completeness-declaration.md` — tools used, export limitations, Section 6 confirmation.
- `AGENTS.md` — the instructions I gave the AI while building this.
- `written-answers.md` — Section 6. **Written by me without AI assistance**; the file in the repo is an empty template on purpose.
- `ai/commit-timeline.md` — every commit mapped to the transcript turns and the verification behind it (closes the "unexplained gap" the brief warns about).
- `docs/requirements-traceability.md` — the brief, requirement by requirement, with where each one is satisfied and what is still outstanding.
- `ai/tool-action-evidence/run-trace.jsonl` — the raw run trace the transcript was rendered from (tool-action evidence; see the completeness declaration for exactly what was and was not recordable).

## 9. Repository layout

```
server/
  index.js            app assembly, static UI, error handling
  lib/db.js           connection, schema, transaction, serial allocation
  lib/time.js         IANA-zone local conversion (DST-correct)
  lib/actor.js        token → actor → tenant
  lib/queries.js      list/detail queries, sort whitelist, serialisation
  lib/issuance.js     bulk issue (idempotent) and revocation
  routes/             meta, certificates, mutations, export
web/src/              React console (App, BulkIssuePanel, CertificatesPanel, CertificateDetail, api)
scripts/              start.js (one command), seed.js, verify.js
ai/                   AI interaction evidence
```
