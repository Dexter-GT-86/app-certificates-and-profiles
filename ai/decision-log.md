# Decision log

Three required kinds are covered: one AI suggestion I **accepted**, two **corrections** to AI output, and two **design/scope tradeoffs**. Session IDs refer to `ai/session-index.csv`; the whole build is a single session (`s1-doubao-agent-2026-12-15`), so turn numbers below point into `ai/sessions/doubao-agent-2026-12-15.md`.

No mistake in this log was invented: each one has a captured observation (a failing assertion, an HTTP status, or a browser snapshot) that I can point at.

---

## D1 — Accepted: Node + Express + built-in `node:sqlite`, no ORM

**Suggestion.** The AI proposed three stacks and recommended Node 22 + Express with the standard-library SQLite driver, arguing that (a) Python would need a virtualenv plus a second language for the UI, (b) Go would need CGO or a third-party SQLite driver, and (c) an ORM would hide exactly the transaction and constraint behaviour the acceptance scenarios test.

**Why I accepted it.** For a one-hour build, "one language, zero native modules, real SQLite file" is the smallest number of things that can break during `npm start`. The performance claim was verifiable rather than assumed, so I set the bar before agreeing: 100,000 inserts and a 100,000-row streaming export had to fit inside the A6 budget on this machine.

**Verification.** `npm run verify` → A6: fixture of 100,000 certificates generated in 0.7 s, exports in 0.16 s / 0.15 s, list request served in 14 ms *during* the export. All 40 assertions passed.

**Cost accepted.** No ORM means hand-written SQL and manual index management; every query is reviewed for the `tenant_id` filter rather than getting it from a framework default.

Session: `s1` (turn ~14, stack proposal). Commit: `bb9844c`.

---

## D2 — Corrected: the list screen requested `/api?sort=…` instead of `/api/certificates?sort=…`

**What the AI produced.** `CertificatesPanel` built the query string with `certificateQuery(...)` and then called `getJSON(certificateQuery(...))`. The helper returns only `sort=…&dir=…` — the resource path was never prepended.

**How I caught it.** Not by reading the diff. I opened the running app in a browser, read the rendered page, and saw the panel's own error state: *"Could not load certificates. Request failed with status 404."* under a `0 matching` counter — the UI rendered its error path correctly, but the request URL was wrong. Screenshot: `ai/evidence/ui-list-error-404.png`.

**Fix.** `getJSON(`/certificates?${certificateQuery(...)}`)`, plus a rebuild.

**Second defect found in the same pass.** While exercising the revoke flow I noticed the bulk-issue panel still advertised `Safety 101 — 3 eligible of 5` after a certificate had been revoked (it was now 4). The panel only reloaded its course counts on an actor change. Fixed by threading the app-level `refreshKey` into `BulkIssuePanel` and reloading counts without discarding the last operation result.

**Why this matters for the submission.** The scenario suite could not have caught either bug: `verify.js` calls the API directly and never renders the UI. The browser observation is the only evidence that the *screens* work, which is why I kept it in the loop.

Session: `s1` (browser observation turns). Commit: `FIXCOMMIT`.

---

## D3 — Corrected: `/api/courses` returned 500 because the router was mounted before actor resolution

**What the AI produced.** One `metaRoutes(db)` router held both `/bootstrap` (needs no actor) and `/me` + `/courses` (need one), and `server/index.js` mounted that router *before* `actorMiddleware`.

**How I caught it.** A curl smoke test immediately after the first boot: `/api/certificates` worked, `/api/courses` returned `{"error":{"code":"internal_error"}}`. The route read `req.actor.tenant_id` on `undefined` and the central error handler swallowed the stack trace into a generic 500.

**Fix.** Split the module into `publicRoutes` and `actorRoutes`; mount the public one before the middleware and the actor-scoped one after. Verified with `curl -H 'X-Actor-Token: tok_east_alice' /api/courses` returning the three East courses with correct `eligible` counts, and by A1's assertion that Bob only sees West data.

**Note.** The generic 500 was the right response shape but a poor debugging signal; the server log line (`[error] GET /api/courses …`) is what located it.

Session: `s1` (smoke-test turns). Commit: `bb9844c`.

---

## D4 — Tradeoff: retry safety is enforced by the database, not by a distributed lock

**The choice.** Correct A2 behaviour needs one logical operation per key even when requests race. Options were a distributed lock / background worker (correct across instances, more moving parts) or durable unique constraints plus one transaction that stores the response (correct within one process, degrades to `409 idempotency_key_in_progress` when a *second process* races an uncommitted key).

**What I chose.** The database version: `UNIQUE (tenant_id, idem_key)` on `operations`, a partial unique index for at most one active certificate per enrollment, partial unique indexes for at most one `issue` and one `revoke` audit row per certificate, and the key + certificates + audits + response committed in one `BEGIN IMMEDIATE` transaction.

**Evidence.** A2 fires five concurrent requests with the same key before anything has run: all five return `200`, one `operationId`, byte-identical bodies, exactly one certificate per learner and exactly one audit event per certificate; sequential retries then replay with `Idempotency-Replayed: true` and add nothing.

**Cost, stated rather than hidden.** The in-flight *wait* is process-local. On two instances the loser gets `409` instead of the stored result — safe (no duplicate issuance) but a worse API contract. Recorded as known defect 1 in the README, with the fix (poll/re-read the `operations` row) written down.

Session: `s1` (schema + issuance turns). Commit: `bb9844c`.

---

## D5 — Tradeoff: materialise the tenant-local timestamp at write time

**Problem.** A5 requires sorting, display and CSV to use the *tenant-local calendar date* while storage stays UTC. Sorting 100,000 rows by an expression that calls a timezone function per row kills the index, and storing a fixed offset breaks the moment a tenant crosses a DST boundary (East is UTC+11 in January, UTC+10 in July).

**The choice.** Store `issued_at` (UTC ISO) **and** `local_ts` (`YYYY-MM-DD HH:mm:ss` in the tenant's IANA zone, computed once at write, indexed with `tenant_id`). Reads format for display; sorts and the export use the stored column.

**Evidence.** A5: the same `2026-01-10T13:30:00Z` renders as `2026-01-11 00:30` for East (+660 min, AEDT) and `2026-01-10 21:30` for West (+480 min, AWST); the CSV column matches; the list sorts ascending by local date. A6 exports 100,000 rows in 0.16 s using that index.

**Cost.** The local representation is frozen at write time, so changing a tenant's timezone later leaves historical rows in the old zone. Acceptable for this scope, recorded as known defect 5 (a backfill migration would be needed).

Session: `s1` (time handling turns). Commit: `bb9844c`.

---

## Also decided, briefly

- **Rejected: a login screen.** The brief says no login UI is required and asks to avoid production authentication; the actor picker plus `X-Actor-Token` covers "select an actor" with far less surface. `/api/bootstrap` exists only to make the demo runnable without a login and is disabled with `EXPOSE_DEMO_ACTORS=false`.
- **Rejected: computing per-learner failures as a batch abort.** One insert failure now yields a `failed` outcome for that learner and lets the rest commit, because A4's outcome vocabulary explicitly includes `failed`.
- **Rejected: a queue for bulk issue.** A queued job would have cost the "return per-learner outcomes in the response" simplicity for a scale this brief does not ask for; recorded instead as a scale limitation.
