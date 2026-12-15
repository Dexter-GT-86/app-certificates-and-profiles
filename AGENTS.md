# AGENTS.md — working agreement for AI assistants on this repo

This file is the instruction set I gave the AI while building the console. It is kept in git so the constraints behind the code are auditable. The original task prompt is the assessment briefing pack (not stored in the repo); this file records the rules I added on top of it.

## Scope

- Build exactly the workflows in section 3 of the briefing: certificate list, bulk issue, certificate detail + revocation, CSV export.
- Correct core behaviour (A1–A7) comes before visual polish. Do not add features outside the brief: no production auth, no deployment config, no notifications, no file uploads, no analytics.
- Tenants East and West only, one admin each, actor identified by a header. No login screen.

## Non-negotiable behaviours

1. **Tenant scope is never taken from the client.** The tenant comes from the authenticated actor row. Any query must filter on it. A cross-tenant detail request returns the same response as a missing row (404, `certificate_not_found`) — never a distinct "forbidden" error that confirms existence.
2. **Bulk issue is idempotent.** `Idempotency-Key` is required. The key, the payload hash, the certificates, the audit events and the stored response are written in a single transaction. Same key + same payload → replay the stored response. Same key + different payload → 409, never overwrite.
3. **One audit event per fact.** One `issue` event per issued certificate, one `revoke` event per revoked certificate, no duplicates on retries. Enforce in the schema where possible, not only in code.
4. **Time is UTC in storage, tenant-local in the API.** Compute local time from the tenant's IANA zone, never from a fixed offset. Sorting and CSV use the tenant-local calendar date.
5. **Exports must not block the API.** Stream, chunk, yield, and keep the list responsive. Ordering must be fully deterministic (tiebreak on id) so repeated exports are identical.
6. **Startup is one command.** Dependencies, demo data, and both servers. A second command runs verification.

## Working rules

- Commit at each coherent step; the git history must show the build sequence, not one squashed commit.
- Every acceptance claim needs evidence: a verification run output, a curl result, or a UI observation. Do not claim a scenario passes because the code "looks right".
- When a check fails, fix the cause; do not weaken the assertion to make it pass. If the assertion itself was wrong, say so in the commit message.
- Do not fabricate AI history. Rejected suggestions and failed runs stay in the evidence.
- Never write `written-answers.md`. Section 6 is the candidate's own work; the AI must decline even to outline it.

## Code conventions

- No ORM; explicit SQL, explicit transactions.
- Errors are JSON: `{"error": {"code": "...", "message": "..."}}`, no stack traces in responses.
- The frontend must render explicit loading, empty, and error states for every fetch, and disable duplicate submissions.
- Keep comments to the "why", not the "what".
