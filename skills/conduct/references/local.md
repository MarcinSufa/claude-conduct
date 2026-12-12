# Local Qwen worker contract (pi + Basalt, experimental)

Read this before dispatching a leg to the local Qwen model. Status: experimental and opt-in. A
local leg runs only when the operator asks for one; it is not a default route until the A/B in
`docs/plans/2026-12-11-local-basalt-worker.md` (task 6) holds up against Luna. First live run
2026-12-12 (pi 1.8.0, `qwen4-code`, n=1): read, edit and bash calls all landed, 7 s wall time.

- **What it is.** Qwen4-35B-A3B served by Basalt on the operator's machine as an OpenAI-compatible
  endpoint (`http://127.0.0.1:8080/v1`, model id `qwen4-code`, 131K context, ~32 tok/s decode, one
  request at a time). The harness is pi (`@earendil-works/pi-coding-agent`); provider `basalt` is
  defined in `~/.pi/agent/models.json`. No per-call cost.
- **Data rule.** The weights run locally, so client code may go to this worker. A hosted Qwen or
  DeepSeek endpoint stays forbidden for client code.
- **Preflight (every dispatch).** `curl -s -m 5 http://127.0.0.1:8080/v1/models` must list
  `qwen4-code` with status `loaded`, and free RAM must be above 2 GiB: Basalt refuses requests
  under a 1 GiB floor. Either check fails: do not start or restart the server yourself, recast the
  leg to Luna and record the swap in the ledger `vendor swaps` column. Never retry in a loop.
- **Dispatch.** Run from the slice worktree, which must sit outside the home directory: pi loads
  AGENTS.md and CLAUDE.md from every parent directory, and the first live run under home pulled
  the operator's global AGENTS.md and skills catalog into the prompt.

  ```
  pi -p --mode json -nc -ns -ne --no-mcp --no-session \
    --model basalt/qwen4-code:high "<brief>" < /dev/null > .conduct/qwen-<slice>.jsonl 2> .conduct/qwen-<slice>.err
  ```

  `-nc` (no context files), `-ns` (no skills), `-ne` (no extensions), `--no-mcp` and
  `--no-session` keep the prompt to the brief (Token hygiene). Thinking `high` until a low vs high
  measurement says otherwise. Close stdin. One local leg at a time.
- **Reading the result.** The stream is JSONL (fixture: `docs/fixtures/pi-json.jsonl`). Tool calls
  are `tool_execution_start` / `tool_execution_end` events with `toolName` and `args`; the final
  answer is the text of the last assistant message in `agent_end.messages`. Read it with one `node -e` filter, never
  the raw stream.
- **Do not trust the report.** Before and after the run, record `git status --porcelain` and
  `HEAD`. A worker that claims a change on an unchanged tree is a failed `no-op` leg. Run the
  brief's gate command yourself and use that exit code, never the worker's "tests pass".
- **Review.** Unchanged: the diff and gate output go to an Anthropic reviewer, so the
  cross-vendor gate holds (Qwen implements, Opus reviews).
- **Not yet known.** Whether pi caps turns, and how a run ends on a malformed tool call (the
  first run had neither). `progress-watchdog.mjs` does not parse pi events yet, so a looping
  local leg is not caught automatically: watch wall time and kill a run past its budget.
