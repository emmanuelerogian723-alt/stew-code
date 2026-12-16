<p align="center"><img src="assets/icon-512.png" width="140" alt="Stew Code"></p>

# Stew Code

A terminal coding agent that finishes the job. Any inference provider, free models out of the box, and no approval prompt in your way.

```
 █▀▀ ▀█▀ █▀▀ █ █
 ▀▀█  █  █▀▀ █▄█
 ▀▀▀  ▀  ▀▀▀ ▀ ▀
 code · a terminal agent that finishes the job
```

## Install

```bash
npm install -g stew-code
stew-code provider use stew-free      # free, no key needed
stew-code "fix the failing test in src/api.js and prove it passes"
```

## What is new in 0.10.0

*33 inference providers, and you choose.* `stew-code provider list` shows every
one. `provider set <id> <key>` saves a key, `provider use <id>` switches, and
`provider add <id> <baseUrl> --key=<key>` wires any other OpenAI-compatible
endpoint. Keys live in `~/.stewcode/keys.json` with 0600 permissions, never in
the repo and never in git.

*Free models.* `stew-free` needs no key at all. Ollama, LM Studio, llama.cpp and
vLLM are first-class local providers. The free tiers of Groq, Gemini, Cerebras
and OpenRouter work the moment you paste a key.

*No approval gate.* Writes, shell and git run to the end. Use `--ask` when you
want the old per-action prompt, or `--safe` for read-only.

*Search, research and fetch that actually work.* `stew-code search`, `research`
and `fetch` run keyless through Bing with automatic fallback to DuckDuckGo and
Wikipedia; a Brave, Tavily or Exa key upgrades quality. The same backends power
the agent's `web_search` and `web_research` tools.

*Voice.* `stew-code voice 6` records six seconds and transcribes it, and the chat
box has `/voice`. Needs a microphone plus a speech key or the local whisper CLI.

*Heavy tasks.* Context compaction, 200 steps per round, retries with backoff,
parallel-safe tool execution, `todo` planning, `multi_edit` for many edits in one
call, and `glob` for fast file discovery.

*Fixed in this release.* `doctor` no longer crashes, and it now tests a real
completion instead of a public model list, so a bad key is caught. `verify` runs
inside the sandbox with secrets stripped. Workspace `.stewcode/mcp.json` is
ignored unless you set `STEW_MCP_TRUST_WORKSPACE=1`, which closes a key-leak
path. `ok` is false when verification fails, and the step counter no longer
resets on repair rounds.

## Commands

```
stew-code "task"                  run one task to completion
stew-code run "task"              same, explicit
stew-code chat                    interactive chat with /voice, /preview, /provider
stew-code provider list|use|set|add|test|models
stew-code models                  models for the active provider
stew-code search "query"          web search, no key required
stew-code research "question"     search and read the top pages
stew-code fetch <url>             readable text from a page
stew-code plans                   free and paid plans
stew-code subscribe pro           open the Paystack checkout for a plan
stew-code activate <license>      activate a plan
stew-code voice [seconds]         record and transcribe
stew-code doctor                  provider, model, sandbox and a real key test
stew-code plan                    one-screen status
stew-code config [set k=v]        read or change config
stew-code preview                 serve the workspace and screenshot it
stew-code review                  review the working diff
stew-code mcp-serve               expose Stew Code as an MCP server
```

Flags: `--json`, `--safe`, `--ask`, `--no-review`, `--commit`,
`--hard-budget`, `--max-steps=N`, `--mode=auto|manual|safe`.

## Providers

Run `stew-code provider list`. Stew Cloud and Stew Free are built in; so are
OpenAI, Anthropic, Groq, OpenRouter, DeepSeek, Together, Mistral, Cerebras,
Fireworks, Gemini, xAI, Perplexity, Moonshot, Zhipu, Qwen, MiniMax, NVIDIA NIM,
Hyperbolic, SambaNova, Scaleway, Nebius, GitHub Models, Copilot, Cloudflare
Workers AI, Azure OpenAI, Ollama, LM Studio, llama.cpp and vLLM.

Anything else that speaks `/chat/completions` works too:

```bash
stew-code provider add myhost https://api.myhost.ai/v1 --key=sk-...
stew-code provider use myhost
stew-code provider test myhost
```

## Plans

Free forever with free and local models. Pro is NGN 4,900/month and Business is
NGN 14,900/month, both paid through Paystack. Set your checkout links once:

```bash
stew-code config set paystackProLink=https://paystack.com/pay/...
stew-code config set paystackBusinessLink=https://paystack.com/pay/...
```

`stew-code activate <key>` stores the plan. When `licenseEndpoint` is set the key
is verified server side; otherwise the plan is marked unverified so nobody is
misled about what was checked.

## Safety

The sandbox is unchanged and still real: docker, podman or bwrap when available,
otherwise a guarded runner with secrets stripped from the environment,
workspace-only cwd, rlimits, a hard timeout and a command policy that refuses
`rm -rf /`, fork bombs, raw disk writes, `curl | sh`, force pushes and publishing
from inside the agent. `verify` now runs through it too. Secrets are redacted
from every tool result before the model sees them.

## Licence

MIT. Built by MUTYINT.
