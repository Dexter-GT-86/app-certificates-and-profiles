# Completeness declaration

Session: `s1-doubao-agent-2026-12-15`. Everything in this repository was produced in that one session; there is no other AI tool, and no human help.

## Tools used and how they are evidenced

| Tool | What it did | Evidence |
|---|---|---|
| Doubao desktop agent mode (tool-calling agent) | The only AI used. Planned, wrote and edited every file, ran the shell commands, opened the app in a browser and read the rendered page, ran the acceptance suite, wrote the docs. | `ai/sessions/doubao-agent-2026-12-15.jsonl` (run trace, one turn per line) and `ai/sessions/doubao-agent-2026-12-15.md` (rendered transcript). Turn count is printed at the end of the `.md`. |
| File tools inside that agent (`Read`, `Write`, `Edit`, `Glob`, `Grep`) | Reading the briefing PDF, creating and patching source files | Every call, with its arguments and its full result, is a turn in the transcript. |
| Shell (`Bash`, `npm`, `git`, `curl`, `node`) | Installing dependencies, seeding, running the server, smoke tests, the verification suite, git commits | The exact command strings and their stdout/stderr are turns in the transcript. `git log` gives the resulting commits. |
| Browser automation (page snapshot / text read / screenshot / click / select / download) | Verifying the UI actually renders and the flows work: found the list 404, confirmed the revoke confirmation, triggered a real CSV download | Turns in the transcript containing page observations; screenshots kept in `ai/evidence/`. |

## Export limitations — stated plainly

1. **There is no native "export conversation" feature in this client.** The assessment prefers native exports (JSON/JSONL/Markdown/HTML). What exists is the agent's own run trace: an append-only JSON-Lines file in which each entry is one assistant turn (with its tool calls and arguments) or one tool result. `ai/sessions/doubao-agent-2026-12-15.jsonl` and `ai/tool-action-evidence/run-trace.jsonl` are that file copied byte-for-byte. The `.md` is a presentation-only rendering of the same data: no turn was dropped, reordered, merged or rewritten to make the build look cleaner — including the failing runs (D2, D3 in the decision log).
2. **No wall-clock timestamps in the trace.** The client records turn order but not times. The session window in `ai/session-index.csv` is therefore derived: bounded below by the creation time of the agent workspace and above by the final commit time, with `git log --date=iso-local` providing the intermediate anchors (14:44:04 and 14:47:05 +08:00). I did not invent per-turn timestamps.
3. **No model identifier in the trace.** The client does not expose one to the session, so `ai/session-index.csv` says so rather than guessing.
4. **Tool output is complete but not byte-perfect for binary results.** Binary outputs (PNG screenshots) appear in the trace as observations/short metadata, not as payloads; the files themselves are in `ai/evidence/`. The 115 KB briefing PDF appears as its extracted text.
5. **The export is a snapshot.** `ai/sessions/*.jsonl` was regenerated at the end of the documentation audit and covers turns 1–220 of the same session. The export is always a snapshot: the commit that stores it, and anything after it, cannot be inside it; `scripts/export-ai-session.js` regenerates the export from the live run trace if a reviewer wants the tail. `ai/commit-timeline.md` maps every commit to its turns so the gap is explained rather than silent.
6. **No inline autocomplete was used.** There was no IDE, no Copilot-style completion, and no second chat window, so there is nothing to disclose as "non-exportable autocomplete". Prompt-and-response history is entirely inside this one session.
7. **No credentials or third-party data to redact.** The demo tokens are seeded test values created for this exercise (`tok_east_alice`, `tok_west_bob`); no real secrets, no personal data beyond invented demo names.

## Section 6

`written-answers.md` was **not** written, outlined, summarised, translated, or proofread by AI. The candidate wrote all three answers. The only AI involvement was mechanical transcription: the candidate's finished text was pasted into the file verbatim, with no edits, and the AI declined to help with the section's substance.

> **Status:** Section 6 completed by the candidate. The three answers are in `written-answers.md`; AI involvement is limited to verbatim transcription, as stated above.
