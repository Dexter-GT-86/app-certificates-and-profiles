# Requirement traceability

A line-by-line check of this repository against the briefing pack (v20261102). Every "Met" row points at something a reviewer can open or run; the caveats and the two outstanding items are listed at the bottom rather than buried.

Status key: **Met** · **Met, caveat** (works, but a reviewer should know the limit) · **Outstanding** (cannot be closed by the build alone).

## Section 1 — Rules and deliverables

| Requirement | Where | Evidence | Status |
|---|---|---|---|
| Empty repository, built from scratch | `git log` starts at `bb9844c` with no parent, no vendored app code | `git log --reverse --oneline` | Met |
| One-hour sitting including docs | Session bounded 14:39–14:56 (+08:00) | `ai/session-index.csv`, commit timestamps | Met |
| AI may generate the codebase | Whole build is one AI session | `ai/sessions/` | Met |
| No human help; Section 6 is the only no-AI part | `written-answers.md` left empty by design | this file, `ai/completeness-declaration.md` | Met |
| Commit as you work | 4 commits: backend → UI/scripts → fixes → docs | `git log --oneline` | Met |
| AI instruction files in the repository | `AGENTS.md` | repository root | Met |
| Complete exports of all AI interactions | `ai/sessions/doubao-agent-2026-12-15.{jsonl,md}` + raw trace | `ai/tool-action-evidence/run-trace.jsonl` | **Met, caveat** — derived from the agent run trace; the client has no native export (declared) |
| Stop at the limit; ship unfinished work honestly with risks/defects in README | README §7 lists 10 defects | README | Met |

## Section 2 — Product and technical constraints

| Requirement | Where | Evidence | Status |
|---|---|---|---|
| Backend in Go/Python/Node with a mainstream framework | Node 22 + Express 4 | `package.json`, `server/index.js` | Met |
| SQLite/MySQL/PostgreSQL, in-memory not sufficient | SQLite file at `data/console.db`, WAL, real transactions | `server/lib/db.js` | Met |
| Frontend Vue 3 or React, Vite optional | React 18 + Vite | `web/src`, `web/vite.config.js` | Met |
| One documented command: install/use deps, init demo data, start the complete app | `npm start` | `scripts/start.js`; verified from a deleted `data/` directory | Met |
| Second command may run verification | `npm run verify` | 7 checks / 40 assertions | Met |
| No login UI; one seeded admin per tenant; actor via header or token | `X-Actor-Token`; alice/bob seeded per tenant; UI actor picker | README §2, `server/lib/actor.js` | Met |
| No production auth, cloud deployment, notifications, unrelated features | No auth stack, no deploy config, no mail/notification code | `git ls-files` | Met, caveat — `GET /api/bootstrap` exists so the demo needs no login; flag-disabled, justified in README |

## Section 3 — Required product scope

| Requirement | Where | Evidence | Status |
|---|---|---|---|
| List: select actor | Header picker → `X-Actor-Token` on every request | `web/src/App.jsx` | Met |
| List: search by learner name **or** serial | `search` param → `(l.name LIKE ? OR c.serial LIKE ?)` | `server/lib/queries.js`; A1 asserts the West-only result for "Alex" | Met |
| List: paginate | `page`/`pageSize` (max 100), totals + totalPages | `listCertificates` | Met |
| List: sort | Whitelisted `issued` / `learner` / `serial` / `course`, asc/desc, id tiebreak | `SORTS`, `orderClause` | Met |
| List: loading, empty, error states | Three explicit render branches | `web/src/CertificatesPanel.jsx` | Met — error state photographed in `ai/evidence/ui-list-error-404.png` |
| Bulk: choose a course | Course select showing eligible/total | `web/src/BulkIssuePanel.jsx` | Met |
| Bulk: issue to all eligible learners | One operation over all completed, uncertified enrollments | `server/lib/issuance.js` | Met |
| Bulk: disable duplicate UI submission | Button disabled while in flight, key reused on retry | `BulkIssuePanel` `busy` state | Met |
| Bulk: show operation status | `Issuing…` → `4 issued, 1 skipped` + operation id | same | Met |
| Bulk: per-learner outcomes issued/skipped/failed | `outcomes[]` with `reason` + `detail` | A4 assertions | Met |
| Detail: serial, course, learner, tenant-local issue date, status | Modal, plus raw UTC for contrast | `web/src/CertificateDetail.jsx`; A5 | Met |
| Detail: revocation with confirmation | Two-step confirm inside the modal | browser-evidenced in transcript | Met |
| Detail: audit both issuance and revocation | `audit_events`, one row per fact, unique indexes | A7 assertions | Met |
| Export: learner name, course title, serial, tenant-local issue date | CSV header `learner_name,course_title,serial_number,issued_date_local` | `server/routes/export.js` | Met |
| Export: preserve current search and sort | Same query builder as the list | `buildExportQuery` | Met |
| Export: 100,000 rows per A6 | Chunked streaming, 0.16 s local | A6 assertions | Met |

## Section 4 — Acceptance scenarios

| Scenario | Implementation basis | Automated evidence | Status |
|---|---|---|---|
| A1 tenant isolation (list/detail/bulk/export) | Tenant from actor only; cross-tenant = same 404 as missing | 6 assertions | Met |
| A2 retry safety (sequential + concurrent) | Single IMMEDIATE transaction storing key + response; unique active-cert and audit indexes | 8 assertions | Met, caveat — in-flight wait is process-local (README defect 1) |
| A3 key misuse → 409 | Payload hash compared to stored hash | 4 assertions | Met |
| A4 learner outcomes | Eligibility from enrollment status + active certificate | 3 assertions | Met |
| A5 DST / tenant-local date | IANA zone per instant, stored `local_ts` | 5 assertions | Met |
| A6 export growth (100k, twice, list during export) | Chunked stream + deterministic ordering | 8 assertions | Met |
| A7 revocation audit, repeat is a no-op | `status='active'` guard + unique revoke audit index | 4 assertions | Met |
| README explains how to reproduce each | README §4, per-scenario commands and UI steps | — | Met |
| Required demo data (East/West, alice/bob, Safety 101 + Alex Lee in both, completed/incomplete/certified, 100k generator that leaves the quick-start set alone) | `scripts/seed.js` | A6 asserts the 26 quick-start rows survive the 100k run | Met |

## Section 5 — AI interaction evidence

| Artifact | Where | Status |
|---|---|---|
| `ai/sessions/` (JSON/JSONL/Markdown) | 220-turn transcript + verbatim JSONL trace | **Met, caveat** — no native export exists in this client; provenance and limitation stated in the transcript header and declaration |
| `ai/session-index.csv` (id, tool, model, start, end, file, purpose, commits) | 1 row, `+08:00` throughout | **Met, caveat** — model id is not recorded by the tool, cell says so rather than guessing |
| `ai/decision-log.md` (≥1 accepted, ≥1 rejected/corrected, ≥1 tradeoff, linked to session + evidence + commit) | 5 decisions: 1 accepted, 2 corrections, 2 tradeoffs | Met |
| Tool action evidence when the native export lacks commands/edits | `ai/tool-action-evidence/run-trace.jsonl` + `ai/commit-timeline.md` | Met |
| AGENTS.md in git | yes | Met |
| Completeness declaration (tools, limitations, autocomplete disclosure, Section 6 confirmation) | `ai/completeness-declaration.md` | **Met, caveat** — the Section 6 confirmation can only become true after the candidate writes that file; the declaration carries a to-do for it |
| No credentials / private data | seeded demo tokens only | Met |

## Section 6 — Written answers

| Requirement | Where | Status |
|---|---|---|
| Three answers in the candidate's words, no AI, no translation/polish | `written-answers.md` (headings only) | **Outstanding — candidate** |

## Section 8 — Submission checklist

| Item | Status |
|---|---|
| Repository URL with full history + final commit SHA | **Outstanding — candidate**: the repo is local only (`certificate-admin-console/`), no remote configured; tag `v1.0-submission` marks the submitted commit |
| README: one-command startup, actor tokens/headers, A1–A7 steps, 100k generation, known defects, unfinished work | Met (README §1, §2, §4, §3, §7) |
| Demo data + verification commands | Met |
| `ai/sessions/`, `session-index.csv`, `decision-log.md`, tool evidence, completeness declaration | Met |
| `written-answers.md` + AI instruction files | `AGENTS.md` Met; `written-answers.md` Outstanding — candidate |

## What a reviewer will notice first, and the honest answers

1. **The AI evidence is derived, not native.** Stated in three places (transcript header, session index, declaration). It is the complete turn-by-turn record, including the two failing runs and their fixes.
2. **Timestamps are bounded, not per-turn.** The trace has no clock. Commit times anchor the sequence; per-turn times would have to be invented, so they are absent.
3. **Two items cannot be closed by the build:** the repository URL and `written-answers.md`.
4. **Scope additions are deliberate and flagged:** `/api/bootstrap` (demo actor directory) and `/api/courses` (needed for the course picker).
