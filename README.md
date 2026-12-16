<p align="center"><img src="assets/icon-512.png" width="140" alt="Stew Code"></p>

# Stew Code

A terminal coding agent that finishes the job, with a hard spend cap and an approval gate you control.

Stew Code is small on purpose: no build step, no framework, no lock-in. One command, one loop, real tools, and a budget meter so an ambitious task can never quietly cost you a fortune.

```
 █▀▀ ▀█▀ █▀▀ █ █
 ▀▀█  █  █▀▀ █▄█
 ▀▀▀  ▀  ▀▀▀ ▀ ▀
 code · a terminal agent that finishes the job
```

## Install

```bash
npm install -g stew-code
```

Or run from source:

```bash
git clone https://github.com/emmanuelerogian723-alt/stew-code
cd stew-code
node bin/stew-code.js --help
```

## Quick start

```bash
export STEW_API_KEY=stew_live_...        # Stew Cloud key
stew-code "fix the failing test in src/api.js and prove it passes"
```

Any OpenAI-compatible endpoint works, so you can point it at OpenAI, Groq, Together, OpenRouter, vLLM or Ollama:

```bash
export OPENAI_API_KEY=sk-...
export OPENAI_BASE_URL=https://api.openai.com/v1
export STEW_MODEL=gpt-4o-mini
```

## Commands

```
stew-code "task"                  run one task to completion
stew-code run "task"              same, explicit
stew-code doctor                  check key, model and connectivity
stew-code config                  show config (~/.stewcode/config.json)
stew-code config set budgetUsd=0.25
stew-code --help
```

## What makes it different

1. *Hard budget cap.* Every task carries a dollar ceiling (`STEW_BUDGET`, default $0.50). When the meter hits the cap the agent stops and tells you, instead of silently spending.
2. *Approval gate by default.* Writes, edits and shell commands ask first. `STEW_AUTO_APPROVE=true` for unattended runs, and in a non-interactive shell risky tools are denied rather than assumed.
3. *Verify before claiming.* Set `STEW_VERIFY="npm test"` and the agent runs it after editing, reads the output, and fixes failures before it reports success.
4. *Small diffs, no placeholders.* The system prompt forbids `// rest of the code here` and requires the smallest correct change.
5. *Session checkpoints.* Every run writes `.stewcode/session-<ts>.json` with the full transcript and cost, so a task can be audited or resumed.
6. *Workspace jail.* File tools refuse any path outside the project root, and edits fail loudly when a snippet is missing or ambiguous.

## Tools the model can call

| Tool | Risky | Purpose |
| --- | --- | --- |
| `read_file` | no | Read a file with line numbers, optional range |
| `list_dir` | no | List a directory |
| `grep` | no | Regex search across the workspace |
| `write_file` | yes | Create or overwrite a file |
| `edit_file` | yes | Replace one exact, unique snippet |
| `run_bash` | yes | Run any command with a timeout |
| `verify` | yes | Run the configured verification command |

## Honest comparison

| Capability | Stew Code | Claude Code | OpenCode | Devin |
| --- | --- | --- | --- | --- |
| Terminal native | yes | yes | yes | no (cloud) |
| Any OpenAI-compatible model | yes | no | yes | no |
| Hard per-task budget cap | yes | no | partial | no |
| Approval gate for shell and writes | yes | yes | yes | n/a |
| Post-edit verification loop | yes | yes | partial | yes |
| Workspace jail on file tools | yes | yes | yes | n/a |
| Multi-agent parallelism | roadmap | yes (subagents) | yes | yes |
| MCP client | roadmap | yes | yes | no |
| Free and open source | yes | no | yes | no |

Stew Code does not yet match Claude Code on subagents, MCP and IDE integration. It matches it on the loop that matters, and beats it on budget control and model freedom.

## Configuration

`~/.stewcode/config.json`:

```json
{
  "baseUrl": "https://stew-cloud.vercel.app/api/v1",
  "model": "stew-auto",
  "budgetUsd": 0.5,
  "maxSteps": 24,
  "autoApprove": false,
  "verifyCommand": "npm test"
}
```

Environment variables win over the file: `STEW_API_KEY`, `STEW_BASE_URL`, `STEW_MODEL`, `STEW_BUDGET`, `STEW_MAX_STEPS`, `STEW_AUTO_APPROVE`, `STEW_VERIFY`.

## Architecture

```
bin/stew-code.js   CLI, approval prompt, doctor
src/config.js      config, env precedence, cost maths
src/provider.js    streaming OpenAI-compatible client (SSE + tool calls)
src/tools.js       sandboxed file and shell tools
src/agent.js       the loop: model, tools, budget, verify, checkpoint
src/ui.js          terminal rendering, spinner, colours
src/prompt.js      system prompt and operating rules
```

## Tests

```bash
npm test
```

12 tests cover config precedence, cost maths, SSE parsing, tool-call merging, path escapes, ambiguous edits, grep, the full agent loop, denial handling and budget enforcement. No network needed: the model is stubbed.

## Roadmap

1. MCP client so any MCP server becomes a tool.
2. Subagents for parallel exploration of large repos.
3. `stew-code resume <checkpoint>` to continue an interrupted task.
4. Patch mode: propose a unified diff and apply only after approval.
5. Local embedding index for fast repo search without grep.

## License

MIT

## What's new in 0.2.0

*MCP client.* Any Model Context Protocol server over HTTP becomes a local tool, namespaced `mcp__<server>__<tool>`. Drop a `.stewcode/mcp.json` in the project:

```json
{ "servers": { "stew": { "url": "https://stew-cloud.vercel.app/api/mcp",
  "headers": { "Authorization": "Bearer $STEW_API_KEY" } } } }
```

Header values expand `$VAR` from the environment, so secrets never sit in the file.

*Delegate.* A `delegate` tool hands a self-contained subtask to a fresh worker with its own context and half of the remaining budget, then folds its cost and summary back into the parent run. That is how one task fans out without blowing the meter.

*Repository map.* On start the agent builds a compact map of `file: symbols` and puts it in the system prompt, so it navigates instead of grepping blindly. Cheap on tokens, much faster on large repos.

*Snapshots and undo.* Before the first write, every touched file is backed up under `.stewcode/snapshots/`.

```bash
stew-code snapshots     # list restore points
stew-code undo          # restore the latest
stew-code undo 20261215213935
```

*CI mode.* `stew-code --json "task"` prints one JSON object with `text`, `cost`, `steps`, `filesChanged`, `verification` and `snapshot`, and exits 4 when verification fails. No banner, no colour, no spinner.

*Harder to kill.* A model that goes quiet after real work no longer discards the result, and a failed verification triggers one automatic repair pass before the agent reports.

## What's new in 0.3.0

*Secret shield.* Every tool result is scrubbed before it becomes context. Provider keys, GitHub PATs, npm tokens, AWS keys, JWTs, bearer headers and private key blocks are replaced with `[redacted:kind - secret withheld]`, so a careless `cat .env` can never send your credentials to a model. The count is reported per run.

*Plan mode.* `stew-code --plan "task"` asks for a numbered plan first, prints it, then executes. Planning is sent without tool schemas, so it stays a plan and not an action.

*Auto-commit.* `stew-code --commit "task"` or `STEW_COMMIT=true` commits the result with a generated message. Stew's own `.stewcode` state is excluded, so snapshots and checkpoints never land in your history.

*Model fallback.* `STEW_FALLBACK=stew-fast,stew-smart` gives a chain. If the primary model errors or rate-limits, the next one takes over and the cost meter prices whichever actually answered.

*Interactive session.* `stew-code` with no arguments opens a prompt with `/plan`, `/cost`, `/snapshots`, `/undo`, `/diff`, `/help` and `/exit`.

*Fewer wasted steps.* The system prompt now forbids repeating a tool call that already returned the same result, so small tasks stop after the edit instead of exploring.

## What's new in 0.4.0

*Any provider, one box.* `stew-code setup` opens a small box, takes a key from Stew Cloud, OpenAI, Groq, OpenRouter, DeepSeek, Together, Mistral or a local Ollama, detects the endpoint from the key prefix, fetches the model list and lets you pick one by number. No config editing, no env vars.

*Self-updating.* Stew Code checks the npm registry on start (cached 24h) and prints a one-line notice when a newer version exists. `stew-code update` installs it in place, and `STEW_AUTO_UPDATE=true` updates before the task runs, so nobody deletes and reinstalls by hand.

*Ship it.* `stew-code ship` commits, sets the remote and pushes. `stew-code ship --create my-repo` creates the GitHub repo first with `GITHUB_TOKEN`, and `--gitlab` does the same with `GITLAB_TOKEN`.

*First run is the UI.* With no key configured, launching `stew-code` opens the connect box instead of an error, then drops you into the agent.

## What's new in 0.5.0

*Official brand.* The logo is the mango mascot: near-black `#0C0908`, amber `#FDAA00`, gold rule `#B57B08`, cream `#F7EFE1`. The terminal banner, tool cards, status bars and the chat frame all use those exact colours.

*Chat box.* `stew-code chat` (or just `stew-code`) opens a framed chat: `╭─ stew ─╮` header, amber `❯` prompt, slash commands (`/plan`, `/model`, `/cost`, `/snapshots`, `/undo`, `/diff`, `/clear`, `/exit`) and a status bar with live spend after every answer.

*Web research.* `web_search`, `web_fetch` and `web_design` tools. Search the live web, read real pages, and pull a site's actual colour palette, fonts, CSS variables and stack hints. Ask "make it look like <site>" and the agent can read that site's real design tokens first. No API key needed; `TAVILY_API_KEY` or `BRAVE_API_KEY` upgrades it.

*Vision and OCR.* `look_at_image` accepts a path or URL, tries your vision model then fallbacks, and falls back to local `tesseract` for text when no multimodal model is available. Set `stew-code config set visionModel=gpt-4o` for a reliable vision model.

*Pluggable into any IDE.* `stew-code mcp-serve` exposes Stew Code as an MCP server over stdio, so Cursor, Claude Desktop, Zed or any MCP client can call its tools. Read-only by default; `STEW_MCP_ALLOW_WRITE=1` enables edits and shell.

## What's new in 0.6.0

*Sandboxed execution.* `run_bash` now goes through a sandbox layer. If the machine has docker, podman or bwrap, commands run isolated with no network and 512MB/1 CPU. Otherwise it uses a guarded runner: secrets stripped from the environment, workspace-only working directory, rlimits, hard timeout and a command policy that refuses `rm -rf /`, fork bombs, raw disk writes, `curl | sh`, force pushes and publishing from inside the agent. `stew-code doctor` shows which mode you are in, and `--sandbox=docker` forces one.

*Diff review pass.* After edits and verification, a second model reads the real `git diff` and returns `SHIP` or `FIX` with per-file issues. On `FIX` the agent gets one repair round, re-verifies, and the diff is reviewed again. `stew-code review` reviews the working changes alone. `--no-review` skips it.

*Brain.* Durable memory in `.stewcode/memory.json` plus a global store. The `remember` and `recall` tools let the agent write lessons; every finished run records one automatically; relevant and recent memories are injected into the system prompt. `stew-code memory list|add|search|forget` inspects and edits it.

## What's new in 0.7.0

*Clean output.* Model answers are rendered, not dumped. Headings, bold, italics, bullets and code fences are turned into real terminal styling, and the raw `**`, `#` and backticks never reach your screen.

*Swarm.* `stew-code swarm --workers=8 "task"` plans independent subtasks and runs them in parallel against one workspace, with a concurrency cap and a per-worker budget. Up to 1000 workers. The `swarm` tool lets the agent do this itself on a heavy job.

*Background jobs.* `stew-code job start "task"` detaches a real Stew Code process. Close the terminal, the work continues. `stew-code job list`, `job tail <id>`, `job result <id>`, `job kill <id>`.

*Screenshots.* The `screenshot` tool captures any URL or local `.html` with headless Chrome when available, and falls back to hosted engines. `stew-code shots` lists what was captured. Ask "screenshot what you built" and it saves a PNG you can share.

*Self-written capabilities.* `create_skill` lets Stew Code write a new permanent tool into `.stewcode/skills`, usable immediately and on every later run. `stew-code skills` lists them, `stew-code skills remove <name>` deletes one.

*Identity.* `stew-code about` and the system prompt both state that Stew Code is built by MUTYINT.

## What's new in 0.8.0 — Forge foundations

*Deterministic budget engine.* `src/budget.js` reserves money before every paid request, reconciles actual usage afterwards, and persists the ledger to `.stewcode/budget/<task>.json` with atomic writes, so parallel workers cannot race past the cap. The model never enforces its own budget. Verified live: a $0.0000001 cap stopped the run before any provider call.

*Task state machine.* `src/state.js` records INITIALIZING → ANALYZING → EXECUTING → VERIFYING → REVIEWING → COMPLETED, plus PAUSED, FAILED, CANCELLED and BUDGET_EXHAUSTED, in `.stewcode/tasks/<id>.json`. `stew-code tasks` lists them, `--resume <id>` and `--continue` re-run a recorded task.

*Approval levels.* READ, SAFE, MODIFY, EXECUTE, PRIVILEGED. `--safe` is read-only and refuses writes and shell; `ask` prompts; `trusted` auto-approves up to EXECUTE and still asks for PRIVILEGED. Verified live: safe mode refused `write_file`.

*Model router.* Cheap models explore, strong models implement and review, and manual selection always wins. `stew-code models` shows the endpoint's models plus the router's cheap and strong picks.

*`stew` alias.* The CLI now answers to both `stew` and `stew-code`, with `models`, `tasks`, `checkpoints`, `--safe`, `--resume` and `--continue`.

## What's new in 0.8.1

*Update that heals itself.* `stew-code update` no longer dies on `EEXIST /usr/local/bin/stew`. It detects the stale bin link, clears it when it belongs to an older Stew Code install, retries, and falls back to `--force` as a last resort. Verified by planting a stale link and updating through it.

*Live preview.* `stew-code preview` detects what the workspace runs (static `index.html`, a `dev`/`start`/`serve` script, or `app.py`), serves it on localhost, prints the URL, and captures a screenshot. Apps run their own command with the port injected. The agent can start it itself through the `preview` tool, and the chat box has `/preview`.

*Mature chat panel.* The chat opens with a framed header: project, model, budget and spend, approval mode and sandbox kind, then the conversation and a status bar.
