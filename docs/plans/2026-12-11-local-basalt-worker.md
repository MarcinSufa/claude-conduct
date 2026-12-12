# Local Basalt worker (Qwen4 through pi): plan

Status: task 1 done (2026-12-12), tasks 2-6 open. Interim contract: `skills/conduct/references/local.md`.

## Goal

Route cheap execute legs (mechanical edits, test writing, doc syncs, simple slices with a clear brief) to the
local Qwen4-35B-A3B on Basalt at zero marginal cost, without trusting the worker's own report. Opus keeps
planning and review. It becomes a default only if the A/B in task 6 shows it holds up against Luna.

## Facts this plan rests on (checked 2026-12-11)

- Basalt serves an OpenAI-compatible endpoint on `127.0.0.1:8080/v1`, model `qwen4-code`, n_ctx 131072,
  reasoning on, ~32 tok/s decode (one request, n=1).
- pi 1.8.0 (`@earendil-works/pi-coding-agent`) is installed; `~/.pi/agent/models.json` defines provider
  `basalt` with `qwen4-code` (text + image). `pi --list-models` lists it.
- pi has `-p` (non-interactive), `--mode json` (JSONL event stream on stdout), `--model provider/id:<thinking>`,
  `--tools` allowlist.
- `skills/conduct/scripts/progress-watchdog.mjs` parses Claude Code session jsonl and `codex exec --json` only.
- Basalt refuses requests when free RAM drops under 1024 MiB (seen today: 106 MiB free, request stopped).
- Seen 2026-12-12 (n=1): a pi run against Basalt made read, edit and bash calls and fixed the file, 7 s
  wall time. Run from a directory under home, pi also loaded the global AGENTS.md and skills catalog;
  `-nc -ns -ne --no-mcp --no-session` and a cwd outside home stop that.

## Design

1. **Transport.** `pi -p --mode json -nc -ns -ne --no-mcp --no-session --model basalt/qwen4-code:high "<brief>"`
   with cwd = slice worktree (outside home),
   stdout to `.conduct/qwen-<slice>.jsonl`, stdin closed. One local leg at a time (Basalt `max-running: 1`).
2. **Diff guard (the main guard).** A wrapper records `git status --porcelain` and `HEAD` before the run and
   compares after. Worker claims a change and the tree is unchanged = leg `no-op`, failed. The wrapper runs the
   brief's gate command itself and records the real exit code; the worker's own "tests pass" is never used.
3. **Loop guard.** Teach `progress-watchdog.mjs` the pi JSON event format so its existing fast path (same
   command repeated, same error repeated, no tool calls) and the Haiku slow path cover local legs. No second
   detector. Shadow first, `act` after one clean week.
4. **Review.** Unchanged: `review-pack.mjs` (diff + gate output only) to Opus. Qwen implements, Anthropic
   reviews, so cross-vendor independence holds.
5. **Preflight and fallback.** Before dispatch: `GET /v1/models` answers and free RAM is above 2 GiB. Either
   fails = recast the leg to Luna and record the swap in the ledger `vendor swaps` column.
6. **Data rule.** Local weights, so client repos (Sysdyne) are allowed (operator, 2026-12-11). A hosted
   Qwen/DeepSeek endpoint stays forbidden for client code.

## Tasks (test first in each)

1. **Fixture (done 2026-12-12).** Record one real pi JSON run against Basalt (read a file, edit a file, run a command) into
   `docs/fixtures/pi-json.jsonl`. Needs free RAM. Also confirm: does pi cap turns, and how does it end on
   a tool-call parse error? (Not seen in the first run: still open.)
2. **Watchdog parser.** Red test: `parseTranscript(pi fixture)` yields tool, file and output events like the
   codex fixture. Then extend `parseTranscript`. Add a looping pi fixture (same command 4x) and assert `looping`.
3. **`skills/conduct/scripts/local-leg.mjs`.** Dispatch + diff guard + gate run. Tests use a temp git repo and an injected
   worker command (no model): worker that edits = `changed`; worker that only claims = `no-op`; gate exit code
   comes from the wrapper's own run; Basalt down or low RAM = `recast` before any spawn.
4. **Contract and routing.** Finish `skills/conduct/references/local.md` (interim version exists: transport, guards, preflight, thinking level, known
   failure modes); one routing-table row in SKILL.md; one freshness line in `references/routing.md`
   (`curl 127.0.0.1:8080/v1/models` before the first local dispatch).
5. **Smoke.** One real leg on a throwaway task in a scratch repo; film not needed (CLI only, no UI).
6. **A/B before default.** n=10 past execute-leg briefs, same brief to Qwen and to Luna, one variable (the
   worker). Measure: gate green on first run, correction rounds, wall time, diff-guard `no-op` count. Qwen
   becomes the default execute leg only if first-run gate pass is within 1/10 of Luna.

## Open questions

- Thinking level for implementation legs: `high` until the low-vs-high measurement says otherwise.
- KV cache: the Basalt brief bans `kv q4_0`; whether `nvfp4` is allowed waits on the int8-vs-nvfp4 test.
