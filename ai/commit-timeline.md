# Commit ↔ AI activity timeline

The brief warns that "an unexplained gap between AI activity and commits makes the submission unreviewable". This file closes that gap: each commit is mapped to the transcript turns that produced it and to the verification that backed it.

Turn numbers are line numbers in `ai/sessions/doubao-agent-2026-12-15.jsonl` and the matching `## n.` headings in the `.md` rendering. Times are from `git log --date=iso-local`.

| # | Commit | Local time | Transcript turns | Contents | Verified before committing by |
|---|---|---|---|---|---|
| 1 | `bb9844c` backend | 14:44:04 | 1–65 | `server/`, `scripts/seed.js`, `package.json`, `.gitignore`; includes the fix for the `/api/courses` 500 | Seed into a temp DB (turn ~31), curl smoke tests for list/detail/bulk-issue/replay/409/revoke/export (turns 33–63), re-test of `/api/courses` after the router split (turn 59) |
| 2 | `7381524` web + scripts | 14:47:05 | 66–107 | `web/`, `scripts/start.js`, `scripts/verify.js` | `npm run verify -- --skip-a6` until A1–A5/A7 were green (turns 89–103, after two test-ordering fixes) |
| 3 | `ed7b37d` fixes | 14:52:27 | 108–187 | `/certificates?` path fix (turn 117), eligibility refresh after revoke (turn 135), layout `min-width` fixes (turn 153), favicon | Full `npm run verify` → 7 checks / 40 assertions, 0 failures (turn 187); UI re-observed in the browser (turns 191–193) |
| 4 | `bd8cf65` docs + evidence | 14:52:54 | 188–194 (plus the export turn itself) | README, AGENTS.md, decision log, completeness declaration, session export, `written-answers.md` template | `npm start` from a deleted `data/` directory (turn 191); browser console clean (turn 193) |
| 5 | *this commit* (`git log -1`) | ~14:58 | 195–220 | Requirement traceability matrix, this timeline, declaration update | Manual re-read of the briefing section by section — see `docs/requirements-traceability.md` |

## Where each correction is visible

| Defect | First observed | Fixed at | Evidence |
|---|---|---|---|
| `/api/courses` → 500 (router mounted before actor middleware) | turn 49 (curl) | turn 59 | trace: `{"error":{"code":"internal_error"}}` then the split routers returning three East courses |
| List request hit `/api?sort=…`, not `/api/certificates?sort=…` | turn 115 (browser text + `ai/evidence/ui-list-error-404.png`) | turn 117 | "Could not load certificates. Request failed with status 404." under a `0 matching` counter |
| Bulk panel showed stale eligibility after a revoke (`3 eligible` when it was 4) | turn ~133 (browser) | turn 135 | browser text before/after the `refreshKey` wiring |
| Verification assertions ran in an order that made A4 see already-issued learners | turns 93–103 | turns 103–105 | assertions failing, then reordered and green |

## Notes

- Every commit is preceded in the transcript by the command that made it, so the history cannot have been assembled afterwards.
- The transcript is an export snapshot: `ai/sessions/*.jsonl` was regenerated at the end of this documentation pass and covers turns 1–220, i.e. commits 1–4 in full plus the file edits of commit 5. By construction a snapshot cannot contain the turn that writes it, so the final `git commit` and anything after it are outside the file. `node scripts/export-ai-session.js --raw <trace>` regenerates it from the live run trace.
- The client records no per-turn clock, so the sequence above is ordered by turn and anchored by commit times. No per-turn timestamp was invented.
