<div align="center">

# 🪖 TokenArmy

**Keeps noisy tool output out of your coding agent's context, without hiding a single error.**<br>
Test runs, installs, builds, logs, searches and re-reads, trimmed before the agent sees them, raw copy always kept.<br>
Built for web and data stacks alike: Spark, Airflow, dbt, Maven and sbt included.<br>
For Claude Code, GitHub Copilot and Devin. Plus prompt compression, budgeted RAG and a context audit.

[![test](https://github.com/margesh10/TokenArmy/actions/workflows/test.yml/badge.svg)](https://github.com/margesh10/TokenArmy/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-2a78d6.svg)](LICENSE)
[![Node ≥ 18](https://img.shields.io/badge/node-%E2%89%A518-2a78d6.svg)](package.json)
[![Zero dependencies](https://img.shields.io/badge/dependencies-0-2a78d6.svg)](package.json)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/hero-dark.svg">
  <img alt="Benchmark headline: −95% command output tokens, −68% per 40-turn agent session, −88% file reads, −97% RAG context" src="assets/hero-light.svg" width="860">
</picture>

<sub>Fixture benchmarks: one output before and after, and a modelled 40-turn session (<a href="#-benchmarks">method</a>). Real-session savings depend on your work; <a href="#measure-it-on-your-own-project">measure yours</a>.</sub>

[Quick start](#-quick-start) · [Before / after](#-before--after) · [Benchmarks](#-benchmarks) · [How it works](#-how-it-works) · [Commands](#-commands) · [Why TokenArmy](#-why-tokenarmy) · [Patterns](docs/PATTERNS.md)

</div>

---

## Why

In an agent loop, **every turn resends the entire history**. A 3,000-token test log on turn 3 of a 40-turn session is paid for 37 more times, about 110,000 input tokens for one command. Most of that log is passing tests, progress bars and download lines the model never needed.

TokenArmy removes that noise **at the source**, before it enters the context window. It never removes the errors, failures and file:line locations the agent needs.

Every number here says how it was measured, and `tokenarmy ab` lets you [measure it on your own project](#measure-it-on-your-own-project).

## ⚡ Quick start

**One line. Every agent on your machine, every project, every prompt.**

macOS, Linux, WSL:
```bash
curl -fsSL https://raw.githubusercontent.com/margesh10/TokenArmy/main/install.sh | sh
```

Windows (PowerShell):
```powershell
irm https://raw.githubusercontent.com/margesh10/TokenArmy/main/install.ps1 | iex
```

That's it. The installer needs Node 18+ (it tells you how to get it if it's missing), installs the `tokenarmy` command, and runs `tokenarmy setup`, which finds **Claude Code, GitHub Copilot and Devin** on your machine and turns TokenArmy on for each of them in your user settings. From the next session on, every command, search and file read in every project goes through it; nothing to do per project or per prompt. Run it again any time to update. `tokenarmy uninstall` takes it all back out and leaves your other settings as they were.

```text
TokenArmy is on for every project on this machine:

  ✓ Claude Code     ~/.claude/settings.json            (~/.claude exists)
  ✓ GitHub Copilot  ~/.copilot/hooks/tokenarmy.json    (VS Code is installed)
  ✓ Devin           ~/.config/devin/config.json        (Devin config exists)
```

Then, whenever you like:

```bash
tokenarmy doctor   # is it installed and actually running, per agent?
tokenarmy gain     # what it saved
tokenarmy audit    # where this project still leaks tokens
```

<details>
<summary>Other ways to install</summary>

**Already have npm:** `npm install -g github:margesh10/TokenArmy && tokenarmy setup` (or `npm install -g tokenarmy` once it is on npm).

**Claude Code plugin only** (no CLI, no Copilot or Devin), inside Claude Code:
```
/plugin marketplace add margesh10/TokenArmy
/plugin install tokenarmy@tokenarmy
```
Pick one: the plugin or `tokenarmy setup` for Claude Code. `setup` notices the plugin and adds only the status line, so hooks never run twice.

**One agent, or one project only:**
```bash
tokenarmy setup --agent claude,copilot   # just these agents, every project
tokenarmy setup --wrap                   # Claude Code: also shorten failing test runs and builds (see ¹ below)
tokenarmy setup --no-wrap                # Devin: brief and loop guard only, never wrap commands
tokenarmy init --agent all               # this project only (files hold this machine's paths: keep them out of git)
```
</details>

### 👥 Roll it out to your whole team

**Everyone who opens a repository** (Claude Code): run this once in the repository and commit the file.

```bash
tokenarmy setup --team    # writes .claude/settings.json with the TokenArmy plugin, no machine paths
git add .claude/settings.json && git commit -m "Use TokenArmy"
```

Teammates who open the repository in Claude Code and trust the folder get the plugin, with nothing to install themselves.

**Your whole organisation** (Claude Code): an organisation owner adds the same two keys under *claude.ai › Organization settings › Claude Code › Managed settings*, and every member's Claude Code installs the plugin:

```json
{
  "extraKnownMarketplaces": { "tokenarmy": { "source": { "source": "github", "repo": "margesh10/TokenArmy" } } },
  "enabledPlugins": { "tokenarmy@tokenarmy": true }
}
```

**GitHub Copilot and Devin** have no team-wide plugin mechanism, so each person runs the one-line installer above once. Share the line in your team channel or onboarding doc.

### 🤝 What each agent gets

| | Claude Code | GitHub Copilot | Devin |
|---|:---:|:---:|:---:|
| Command output (tests, installs, builds, git, docker, JSON) | ✅ | ✅ | ✅ with `--wrap` |
| Output of a command that **failed** (non-zero exit) | ✅ with `--wrap` ¹ | ✅ | ✅ with `--wrap` |
| Query results (`psql`, `snowsql`, `bq`, `spark-sql`, `sqlplus`, `beeline`, `mysql`, `duckdb`…) | ✅ | ✅ | ✅ with `--wrap` |
| Search results grouped by file | ✅ | ✅ | ✅ `grep`/`rg` with `--wrap` |
| Logs: Spark, Airflow, `kubectl`/`docker logs`, Maven, sbt, dbt (stack traces folded) | ✅ | ✅ | ✅ with `--wrap` |
| Large JSON responses from MCP tools (issue lists, search hits, query rows) | ✅ | ✅ | Not yet |
| File re-reads → note or diff | ✅ | ✅ | — |
| Loop guard on repeated failures | ✅ | ✅ | ✅ |
| Project brief and learned facts at session start | ✅ | ✅ | ✅ |
| Checkpoint handed back after compaction | ✅ | — | — |
| Live status line | ✅ | — | — |
| Raw output kept, `tokenarmy expand`, `gain`, `learn` | ✅ | ✅ | ✅ |

One engine serves all three: the hook recognises which agent called it and answers in that agent's format. Where a cell is empty, the agent's hook system has no way to do it today:

- ¹ **Claude Code** sends a command that exits non-zero to a separate `PostToolUseFailure` event, where a hook can't replace the output ([anthropics/claude-code#77180](https://github.com/anthropics/claude-code/issues/77180)), so by default a failing test run or build reaches the model in full. **`tokenarmy setup --wrap`** fixes that: a known-noisy single command such as `npm test` runs as `set -o pipefail; npm test 2>&1 | tokenarmy pipe …`. The command itself is unchanged and stays in plain sight, so Claude Code checks it against your permission rules exactly as before; two allow rules cover only the wrapper (`set -o pipefail` and `tokenarmy pipe`). Its exit code is kept, the output is compressed whether it passes or fails, and the raw copy is saved. Chained, piped, redirected, background and state-changing commands are never wrapped, and it runs only under bash or zsh. Without `--wrap`, the loop guard, learned facts and the brief still see every failure.
- **Copilot** replaces a tool result through `modifiedResult`, so it gets the full set. A tool outside Copilot's built-ins that answers with JSON (an MCP server's `list_issues`, a query tool) gets the JSON reshaping; tools that read, edit or fetch files and pages are never touched. Its compaction event can't add context, so the checkpoint is Claude Code only.
- **Devin** hooks can't change a tool's output after it runs. With `--wrap`, known-noisy shell commands (tests, installs, builds, `git log/push`, `docker`, searches) run through `tokenarmy run`: the same command, the same exit code, compressed output, raw copy on disk. Commands that change shell state (`cd`, `export`, `source`…), commands you already narrowed (`| tail`) and anything interactive are never wrapped. Without `--wrap`, Devin gets the brief, facts and loop guard only.
- Both agents also read `.claude/settings.json`. If you install for Claude Code and for Copilot or Devin in the same project, each tool call is still handled exactly once.

### 📟 Live status line

`--statusline` adds a line under Claude Code's prompt box that updates after every message:

```
Opus 5.5 · ctx 43.0k/1.00M (4%) · 182.0k in / 9.4k out · $0.87 · TokenArmy saved 3.0k tok (−94%, ≥$0.01)
```

| Part | Meaning |
|---|---|
| `ctx 43.0k/1.00M (4%)` | Context window currently in use |
| `182.0k in / 9.4k out` | Total tokens sent and received this session |
| `$0.87` | Session cost as Claude Code reports it. On a Pro/Max plan this is the API-price equivalent, not a charge |
| `TokenArmy saved …` | Tokens the hook removed **in this session**, valued at the model's input price |

The saved `$` is a lower bound (`≥`): a token kept out of context also isn't re-read on every later turn. Prices are Anthropic's list input rates (Opus 5.5 $4/M, Sonnet 5.5 $2/M, Haiku 5.5 $0.10/M, Fable 5.1 $10/M); set `TOKENARMY_PRICE_PER_MTOK` to use your own. Savings only grow when a Bash/PowerShell command prints a large output (≥ ~300 tokens that can be cut by ≥ 20%), so a fresh session shows `saved 0`. `tokenarmy gain` shows the all-time total. An existing custom `statusLine` in your settings is never replaced.

Using another agent (Codex, Cursor, Aider, Gemini CLI)? Wrap noisy commands with `tokenarmy run -- <cmd>` and copy [`templates/AGENTS.md`](templates/AGENTS.md) into your project.

## 🔍 Before / after

A jest run with 241 tests, one of them failing. This is what your agent would otherwise read on every following turn:

<table>
<tr><th>Before: 299 lines · 2,725 tokens</th><th>After: 24 lines · 192 tokens (−93%)</th></tr>
<tr valign="top"><td>

```text
PASS src/auth/auth.test.ts (2.15 s)
  auth
    ✓ computes concurrent writes (28 ms)
    ✓ retries currency rounding (21 ms)
    ✓ returns empty input (10 ms)
    ✓ validates concurrent writes (29 ms)
    ✓ caches expired tokens (11 ms)
    … 15 more ✓ lines …
PASS src/billing/billing.test.ts
  … 11 more suites, 220 more ✓ lines …
FAIL src/checkout/total.test.ts
  ● checkout › total › applies discount…
    Expected: 107.1
    Received: 108.0
  …
Tests: 1 failed, 240 passed, 241 total
```

</td><td>

```text
[tokenarmy] 252 passing test lines hidden
FAIL src/checkout/total.test.ts
  checkout › total
    ✕ applies discount before tax (12 ms)

  ● checkout › total › applies discount before tax

    expect(received).toBe(expected)

    Expected: 107.1
    Received: 108.0

      42 |   const t = total(cart, {…});
    > 43 |   expect(t).toBe(107.1);
         |             ^
      at Object.<anonymous> (src/checkout/total.test.ts:43:13)

Test Suites: 1 failed, 12 passed, 13 total
Tests:       1 failed, 240 passed, 241 total
Time:        18.442 s
```

</td></tr>
</table>

The failure, the expected and received values, the code frame and the stack location all survive. (On Claude Code, a run that exits non-zero is shortened with `setup --wrap`; see [¹](#-what-each-agent-gets).) The full raw output is saved to `~/.tokenarmy/raw/`, and its path is appended, so the agent can open it if it ever needs more.

<details>
<summary><b>More examples</b>: npm install, tsc, git log, spark-submit, CLAUDE.md</summary>

**`npm install` (verbose), 399 lines → 5 lines (−99%)**
```text
npm WARN deprecated inflight@1.0.6: This module is not supported, and leaks memory.
npm WARN deprecated glob@7.2.3: Glob versions prior to v9 are no longer supported
added 412 packages, and audited 413 packages in 21s
98 packages are looking for funding
2 moderate severity vulnerabilities
```

**`tsc --noEmit` with 90 errors, 92 lines → 7 lines (−66%).** Each message appears once, followed by every `file:line` location:
```text
error TS2322: Type 'string | undefined' is not assignable to type 'string'. (×30)
  src/orders/routes.ts:229, src/orders/service.ts:38, src/api/model.ts:94, …
error TS2532: Object is possibly 'undefined'. (×30)
  src/cart/routes.ts:117, src/billing/utils.ts:94, src/orders/utils.ts:62, …
```

**`git log`, 60 commits, 429 lines → 60 lines (−76%)**
```text
3b58b5b Oct 30 2026 Alex Chen: Add pagination to orders API
72d9ee8 Oct 29 2026 Priya Nair: Remove dead feature flag
```

**`spark-submit` that fails in stage 5, 682 lines → 38 lines (−95%).** Per-task INFO lines become one summary; the exception, `Caused by`, your own frames and the job milestones stay:
```text
[tokenarmy] 607 log lines hidden (INFO×604); most from Executor×276, TaskSetManager×275, DAGScheduler×23, …
26/12/19 13:22:49 INFO DAGScheduler: Job 0 finished: save at OrdersRollup.scala:88, took 8.408083 s
26/12/19 13:30:53 ERROR Executor: Exception in task 17.0 in stage 5.0 (TID 137)
org.apache.spark.SparkArithmeticException: [CAST_OVERFLOW] The value 3000000000L of the type "BIGINT" cannot be cast to "INT" …
	at org.apache.spark.sql.errors.QueryExecutionErrors$.castingCauseOverflowError(QueryExecutionErrors.scala:182)
	…
	at com.acme.etl.OrdersRollup$.$anonfun$rollup$3(OrdersRollup.scala:142)
	at com.acme.etl.OrdersRollup$.rollup(OrdersRollup.scala:131)
	… 14 framework frames (org.apache.spark.*, java.util.*, java.lang.*)
```

**Sloppy `CLAUDE.md` (`tokenarmy compress --level 2`), −40%.** This file is sent with every request:
```diff
- Welcome! In today's fast-paced world of software development, it's important to note that following these guidelines is crucial.
+ Welcome! Following these guidelines is crucial.
- This project is a **robust**, **seamless**, cutting-edge e-commerce platform. We leverage TypeScript and utilize a wide range of tools in order to deliver a world-class experience.
+ This project is an e-commerce platform. We use TypeScript and use many tools to deliver an experience.
- - You must always run the tests before committing.
- - You must always run the tests before committing.
+ - Always run the tests before committing.
- - Please make sure to use "pnpm" instead of npm.
+ - Use "pnpm" instead of npm.
- - Due to the fact that we deploy on Fly.io, please make sure that you test with `fly deploy --dry-run`.
+ - Because we deploy on Fly.io, test with `fly deploy --dry-run`.
- Needless to say, code quality matters. Feel free to ask if anything is unclear. I hope this helps! Happy coding!
+ Code quality matters.
```

All inputs and outputs are in [`bench/fixtures/`](bench/fixtures) and [`bench/out/`](bench/out).
</details>

## 📊 Benchmarks

### Measure it on your own project

Savings depend on your work: sessions with verbose builds and installs, big test suites, long searches, large JSON responses, files read again after edits, and long sessions benefit most. `tokenarmy ab` runs the same task with TokenArmy **off** and **on** in throwaway copies of your project, interleaved, and reports billed tokens (from Claude's own transcripts), cost, turns and success rate. A run only counts if your check command passes. See [`bench/ab/example.json`](bench/ab/example.json).

<!-- REAL_TASK_RESULTS: add measured A/B results here once published -->

### Fixture benchmarks: what one filter does to one output

These measure a single command's output before and after, on synthetic but realistic fixtures. They show what each filter can do. **They are not per-session savings**: a real session mixes compressible output with everything else.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/savings-dark.svg">
  <img alt="Bar chart of tokens saved per scenario: npm install 99%, pytest 96%, docker build 96%, jest 93%, RAG pack 97%, source file outline 88%, git log 76%, tsc 66%, spark-submit 95%, mvn test 96%, airflow 87%, dbt 86%, psql 98%, CLAUDE.md 40%, git status 30%" src="assets/savings-light.svg" width="860">
</picture>

| Scenario | Tool | Before | After | Saved |
|---|---|---:|---:|---:|
| `npm install` (verbose) | hook / `run` | 14,625 | 78 | **99%** |
| `pytest -v`: 301 tests, 1 failing | hook / `run` | 8,091 | 357 | **96%** |
| `docker build` | hook / `run` | 4,902 | 192 | **96%** |
| `jest`: 241 tests, 1 failing | hook / `run` | 2,725 | 192 | **93%** |
| RAG: a snapshot of `src/` + `docs/` vs a 1.5k-token pack | `pack` | 53,997 | 1,534 | **97%** |
| Reading a 230-line source file | `outline` | 3,213 | 376 | **88%** |
| `git log`: 60 commits | hook / `run` | 4,173 | 1,010 | **76%** |
| `tsc`: 90 type errors (all locations kept) | hook / `run` | 2,920 | 990 | **66%** |
| `spark-submit`: failed job, 600+ INFO lines | hook / `run` | 27,321 | 1,291 | **95%** |
| `mvn test`: 131 tests, 1 failing | hook / `run` | 12,119 | 544 | **96%** |
| `airflow tasks test`: failed task | hook / `run` | 4,509 | 575 | **87%** |
| `dbt run`: 48 models, 1 error | hook / `run` | 5,023 | 694 | **86%** |
| `psql`: 2,000-row query result | hook / `run` | 45,687 | 863 | **98%** |
| Sloppy `CLAUDE.md` | `compress` | 371 | 222 | **40%** |
| `git status`: 32 files | hook / `run` | 470 | 331 | **30%** |

### A model of how savings compound (a model, not a measurement)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/session-dark.svg">
  <img alt="Line chart of cumulative input tokens over a 40-turn agent session: 2.9M without TokenArmy versus 937k with TokenArmy, 68% less" src="assets/session-light.svg" width="860">
</picture>

Without compression, total input grows **quadratically**, because every command's output is resent on every later turn. With TokenArmy the curve stays close to linear. This *model* assumes every other turn runs an uncompressed noisy command, and gives **2.92M → 937k input tokens (−68%)**. Real sessions have far fewer noisy outputs than that; see the A/B above for measured numbers.

> **About these numbers.** The fixtures are synthetic but shaped like real tool output, and generated deterministically, so `npm run bench` reproduces every figure on any machine. Token counts use TokenArmy's built-in estimator, a fast heuristic that has not yet been checked against a real tokenizer; treat absolute counts as approximate and the before/after ratios as the result. The session model assumes a 15k-token system prompt plus tool definitions, a command every second turn and no prompt caching. Caching lowers the *price* of a resent prefix, but not the context-window space it takes. Measure your own work with `tokenarmy gain` and Claude Code's `/context`.

## 🧠 How it works

```mermaid
flowchart LR
    A["Agent runs a command"] --> B["Raw output<br/>e.g. 2,725 tokens"]
    B --> H{{"PostToolUse hook"}}
    H -->|"small output or opted out"| P["Passed through unchanged"]
    H --> F["Command filter<br/>jest · pytest · npm · tsc · git · docker · ls"]
    F --> G["Generic squeeze<br/>ANSI · progress bars · repeated lines · smart truncate"]
    G --> S{"Signal check<br/>every error line kept?"}
    S -->|"no"| X["Fall back to safer path"]
    S -->|"yes"| C["Compressed output<br/>192 tokens + raw-log path"]
    B -.->|"full copy"| R[("~/.tokenarmy/raw/")]
    C --> M["Model context"]
    C -.-> L[("gain ledger")]
```

Twelve layers, each targeting a different place tokens leak:

| Layer | Where tokens leak | TokenArmy |
|---|---|---|
| **Tool output** | Tests, installs, builds, git: resent every turn | PostToolUse hook on Bash/PowerShell, `run`, `squeeze`. Filters for test runners (jest, vitest, pytest, go test, cargo test/nextest, bun, deno, playwright…), installs, tsc/eslint/mypy, ruff/flake8 (grouped by rule), cargo/maven/gradle progress, terraform/tofu plan, docker build, `git status/log/push/pull`, `docker ps`/`kubectl get` (unhealthy rows first). Logs from Spark/Hadoop/Kafka (log4j), Airflow, Python logging, glog and logfmt, `kubectl`/`docker logs`: INFO chatter summarised by level and logger, WARN/ERROR and the job's own output kept. Maven and sbt (`[INFO]` noise, passing test classes), dbt (OK/START lines). JVM stack traces folded to the head frames plus your own code's frames. Any other command whose output is mostly a log gets the log filter too (`TOKENARMY_LOGS=0` turns it off) |
| **JSON output** | `curl`, `gh api`, `kubectl -o json`, `aws` and MCP tools (`mcp__*`, Claude Code): hundreds of near-identical objects | Arrays of objects become one header + rows; long arrays/strings trimmed with counts; items mentioning errors always shown |
| **Hidden lines** | A bare "200 lines omitted" makes the agent open the raw log to check | Every elision marker says what the hidden lines had in common: `INFO×200; status: 200×196 404×4; ms=3..812; no problem lines` |
| **Retry loops** | Re-running the same failing command | At the 3rd identical failure in a session (then every 3rd), a one-line note redirects the agent to a different hypothesis. It never tells it to stop |
| **Rediscovery** | Every session re-learns how to run the tests, which files matter, and that `pytest` is missing here but `python -m pytest` works | A project brief at session start: commands that ran clean, files read in most sessions, failures still open, and environment facts, each with its session count ([below](#-it-learns-from-your-sessions-locally)) |
| **Search output** | Hundreds of grep/rg hits, minified lines | Grep tool + grep/rg/Select-String grouped by file with counts; error hits always shown |
| **File re-reads** | Reading the same file again after an edit | Unchanged → a one-line note; changed → only the diff. Reset at every compaction |
| **Compaction** | The summary loses exact files, asks and todos | PreCompact checkpoint, handed back verbatim by SessionStart |
| **Memory files** | `CLAUDE.md` / `AGENTS.md`: sent with every request | `compress`, `slop --fix`, [`templates/`](templates) |
| **File reads** | Reading 2,000 lines to change 3 | `outline`, Read-deny rules for lock, log and dist files |
| **Retrieval** | Top-k chunks full of near-duplicates | `pack` (structure-aware chunks → BM25 → MMR → token budget) and `graph` (import-graph neighbourhood) |
| **Setup** | MCP schemas, skill descriptions, cache-busting timestamps | `audit`, including MCP servers no session of this project has called |

Plus a terse-output skill, [`skills/tokenarmy/SKILL.md`](skills/tokenarmy/SKILL.md), for the model's own replies.

### 🔁 It learns from your sessions (locally)

- **It notices when it cut too much.** If the agent opens a raw log TokenArmy saved, that compression hid something it needed. Command families the agent keeps expanding are automatically left alone from then on.
- **It remembers how this repository runs.** When a command fails to resolve (`pytest: command not found`, `The term 'tsc' is not recognized`, `No module named pytest`) and another form of the same tool works later in the session, that pair becomes a candidate. Seen in 2 sessions, it is stated at every session start: "`pytest` fails here (command not found); `python -m pytest` works." At most 4 lines, ~150 tokens. A fact retires by itself when the bare form works in 2 sessions in a row. `tokenarmy facts` lists them; `--clear` forgets them.
- **It briefs each new session.** A new session usually spends its first turns working out how to run the tests and where the code that matters lives. TokenArmy states what earlier sessions here already found, under ~220 tokens, every line with its evidence (local, no LLM):

```
# Project brief from earlier sessions in this repository (TokenArmy; numbers = sessions)
- Commands that ran clean here: `npm test` (6), `npx tsc --noEmit` (4)
- Files read in most sessions: src/filters.js (5), hooks/claude-posttooluse.js (4)
- Still failing at the end of earlier sessions: `npm run lint`: "src/a.ts:3:1 error 'x' is unused" (3)
- `pytest` fails here (command not found); `python -m pytest` works.
```

  Only test/build/lint/typecheck commands are counted. A file needs 3 sessions; a failure needs 3 sessions *and* to have been the latest result of that command, so a fixed failure drops out by itself. `tokenarmy brief` shows it; `--clear` forgets it.
- **It learns your noise.** `tokenarmy learn` finds lines that repeat across your saved outputs and never carry errors, and proposes filters; `--write` saves them to `~/.tokenarmy/filters.json`. Add your own per project in `.tokenarmy/filters.json`:

```json
{ "rules": [{ "name": "deploy-noise", "cmd": "deploy", "drop": ["^uploading chunk"] }],
  "bypass": ["^make\\b"] }
```

Filter rules can never drop an error or failure line. Everything stays on your machine.

## 🧰 Commands

| Command | What it does |
|---|---|
| `tokenarmy audit [dir]` | Lists token leaks in a project or agent setup, with fixes and estimated savings |
| `tokenarmy audit --fix` / `--undo` | Switches off, for this project only, MCP servers its last sessions never used (their tool definitions are sent with every request), the same way Claude Code's `/mcp` toggle does; `--undo` turns back on exactly those |
| `tokenarmy setup [--agent …] [--team]` | One step: every agent on this machine, every project. `--team` writes commit-safe plugin settings for a repository |
| `tokenarmy uninstall [--project]` | Removes TokenArmy from every agent, keeps your other settings |
| `tokenarmy init [--global] [--skill] [--statusline]` | Installs the Claude Code hook (plus the terse-mode skill and the [live status line](#-live-status-line)) and backs up your settings first |
| `tokenarmy init --agent copilot\|devin\|all [--global] [--wrap]` | Installs the hooks for [GitHub Copilot and Devin](#-github-copilot-and-devin) |
| `tokenarmy statusline` | Renders the status line from Claude Code's JSON on stdin (used by `init --statusline`) |
| `tokenarmy run -- <cmd>` | Runs any command and prints compressed output. Works with any agent |
| `tokenarmy squeeze [file] --cmd "<cmd>"` | Compresses saved output or piped stdin |
| `tokenarmy compress <file> --level 1\|2\|3 [--write]` | Compresses prompts or memory files (code, URLs and quoted strings are never changed) |
| `tokenarmy slop <file> [--fix]` | Scores AI slop per 100 words and removes it |
| `tokenarmy outline <file>` | Signatures-only skeleton of a code file |
| `tokenarmy pack <dir> --query "…" --budget N` | Retrieval packed under a hard token budget |
| `tokenarmy graph <dir> --seed <file>` | Related files by import hops (graph-RAG for code) |
| `tokenarmy count [file]` · `gain` | Estimates tokens · shows your local savings ledger |
| `tokenarmy expand [id]` | Prints a saved raw output (the latest if no id). `--grep <re>`, `--errors` or `--lines 120-180` print only those lines, numbered, with `--context N` around each hit; `--list` shows recent logs |
| `tokenarmy doctor [--json]` | For Claude Code, Copilot and Devin: is the hook installed, has it actually run, when, and did it fail? Flags hook files pointing at a TokenArmy path that no longer exists, and hooks that run twice. Exits 1 on a problem |
| `tokenarmy brief [dir] [--clear]` | The project brief stated at session start (commands that work, hot files, open failures, facts) |
| `tokenarmy facts [dir] [--clear]` | Environment facts learned in this repository, and the block stated at session start |
| `tokenarmy learn [--write]` | Shows auto-bypassed commands and proposes noise filters mined from your raw logs |
| `tokenarmy ab <config.json>` | Controlled A/B on a real task: TokenArmy off vs on, interleaved, billed tokens from transcripts, success checked. Example: [`bench/ab/example.json`](bench/ab/example.json) |

## 🛡️ Safe by design

- **Never rewrites or auto-approves commands.** It compresses *after* the command runs and never returns `permissionDecision`, so your permission prompts stay exactly as they are.
- **Recoverable.** Every compressed output keeps a full raw copy on disk, and its path goes into the output.
- **Errors are never dropped.** Lines with error, fail, panic, traceback, assert and similar words always survive. If a filter would lose one, it falls back to the generic compressor.
- **Diffs and files are passed through untouched.** `git diff`, `git show`, `git log -p`, `git blame` and printed files (`cat`, `type`, `Get-Content`, `bat`, `nl`) reach the agent exactly as they came. GitHub found that compressing `git diff` made Copilot agents reopen the original, costing more than it saved, and an agent about to edit a file needs its real lines. `TOKENARMY_DIFF=compact` brings back the compact diff. MCP responses that are text or markdown (a page, a document) are left alone too; only large JSON is reshaped.
- **Code is never changed.** Slop removal and prompt compression mask fenced code, inline code, URLs and quoted strings first.
- **Respects the agent's choices.** If a command already narrows its output (`| tail`, `| grep`, `sed -n`, `Select-Object -First`…), only lossless cleanup is applied: colour codes and carriage-return spam go, no lines are cut.
- **Re-reads are conservative.** A re-read is only shortened when the same agent read the same range of the same file within the last 10 minutes and no compaction has happened since. Reading with an explicit `limit` always returns the full file. If the agent re-reads a file in full right after a note, the note is counted as a miss, and a project that keeps missing stops getting notes.
- **No secrets on disk.** Raw outputs and checkpoints are scanned before they are written: API keys, tokens, private keys, JWTs, passwords in URLs and `*_SECRET=`/`*_PASSWORD=` values become `[REDACTED:<kind>]`. What the agent sees is not changed.
- **Tells you, not the model.** At most once a day per project, a note at session start (Claude Code's `systemMessage`, never added to the model's context) points out a memory file over ~2,500 tokens or MCP servers the project never uses, with the one command that fixes each.
- **Easy to skip.** Add `# raw` to a command, set `TOKENARMY_OFF=1`, or turn off one layer: `TOKENARMY_READ_DEDUPE=0`, `TOKENARMY_SEARCH=0`, `TOKENARMY_JSON=0`, `TOKENARMY_LOOPGUARD=0`, `TOKENARMY_CHECKPOINT=0`, `TOKENARMY_FACTS=0`, `TOKENARMY_BRIEF=0`, `TOKENARMY_REDACT=0`, `TOKENARMY_HEARTBEAT=0`, `TOKENARMY_MCP=0`, `TOKENARMY_LOGS=0`, `TOKENARMY_WRAP=0`, `TOKENARMY_NUDGE=0`.
- **You can check it runs.** Every hook writes a local heartbeat (`~/.tokenarmy/heartbeat.json`: agent, event, last run, last error). `tokenarmy doctor` reads it, so "installed" and "actually running" are never confused.
- **Local only.** No network calls and no telemetry. The savings ledger is a local JSONL file.

## 💪 Why TokenArmy

1. **The command you approve is the command that runs.** On Claude Code and Copilot, TokenArmy never rewrites or wraps a command. It only shrinks the *output* after the command has run, never returns a permission decision, and if the hook ever fails the agent simply gets the original output. (Devin's hooks can't change output, so there wrapping is opt-in with `--wrap`, and runs the identical command byte-for-byte.)
2. **Nothing sits between you and the API.** Plain Claude Code hooks: no proxy, no network calls, no background process, no telemetry. Your traffic goes exactly where it went before.
3. **It never hides an error.** Error, failure, panic, traceback and assertion lines survive every filter, built-in or learned. Items in JSON and rows in tables that mention a failure are always shown, even past the cut-off.
4. **It knows when to back off.** If the agent already narrowed a command (`| tail -40`, `| grep`), no lines are cut. If the agent keeps opening the raw output of some command, TokenArmy stops compressing that command by itself.
5. **Nothing is lost.** Every compressed output keeps a full raw copy on disk, its path is in the output, and `tokenarmy expand` prints it back.
6. **Covers the whole session, not just command output.** Command output, search results, JSON responses, file re-reads, retry loops and compaction, plus `audit`, memory-file compression, slop removal, budgeted RAG `pack`, import `graph` and a live cost status line, in one tool.
7. **It learns from you, locally.** It notices which compressions you needed to undo and which noise repeats in your projects, and adapts. Nothing leaves your machine.
8. **Measure it yourself.** `tokenarmy ab` runs your own task with TokenArmy off and on, in throwaway copies of your project, and reports billed tokens and success rate from Claude's own transcripts, run-to-run noise included.
9. **Small enough to read, free to use.** MIT, about 3,500 lines of dependency-free Node. You can audit all of it in an afternoon. Works the same on Windows PowerShell as on bash.

## 🗺️ Roadmap

- [x] Per-turn file diffs: send only what changed since the agent last read a file
- [x] Compaction checkpoint (PreCompact + SessionStart)
- [x] Grep / search compression
- [x] Local learning loop (auto-bypass, mined filters)
- [x] Claude Code plugin
- [x] GitHub Copilot (VS Code agent mode, Copilot CLI) and Devin (CLI, Desktop) hooks
- [ ] Live check on the Copilot cloud coding agent (needs TokenArmy installed in its sandbox)
- [x] `tokenarmy ab`: reproducible real-task benchmark
- [x] One-line installer (`install.sh`, `install.ps1`) and `tokenarmy setup` for every agent at once
- [x] Team rollout: commit-safe `setup --team`, organisation managed settings
- [ ] Published to npm (`npm install -g tokenarmy`): workflow ready, needs the `NPM_TOKEN` secret and a `v0.4.0` tag
- [ ] A/B results on more public projects (noisy builds, large monorepos, long sessions)
- [x] Filters for `cargo test`, `go test`, `gradle` and `terraform plan`
- [x] Environment facts learned across sessions
- [x] Elision markers that describe what they hide
- [x] `mvn test` (surefire), sbt, Spark/log4j, Airflow, dbt and container-log filters; JVM stack-trace folding
- [x] Project brief at session start: test/build commands that work, open failures, hot files (local, no LLM)
- [ ] Decisions from git history in the brief (commit messages that settle a rule)
- [ ] Calibrate the token estimator against a real tokenizer (needs an API key; `tokenarmy calibrate`)
- [x] `tokenarmy doctor`: per-agent install check plus a heartbeat from every hook run
- [x] `expand --grep / --errors / --lines`: take back only the part of a raw log that was needed
- [ ] Live-verify the Copilot and Devin hooks in a real session (VS Code, Copilot CLI, Devin CLI); `tokenarmy doctor` now shows whether they fired
- [x] Claude Code `PostToolUseFailure`: loop guard, facts and brief see failed commands
- [x] Shorten failed-command output on Claude Code: opt-in `setup --wrap` (permission rules still apply)
- [x] Query result tables (psql, snowsql, bq, spark-sql, sqlplus, beeline, mysql, duckdb…)
- [x] `audit --fix`: switch off MCP servers a project never uses; session-start note about oversized memory files
- [x] MCP tool responses (Claude Code): large JSON reshaped, text left alone
- [x] Diffs, blame and printed files passed through untouched (`TOKENARMY_DIFF=compact` to opt back in)
- [x] MCP responses on Copilot
- [ ] MCP responses on Devin (its hooks can't replace output)
- [ ] Codex and Gemini CLI native hooks

## 📚 Learn more

[**docs/PATTERNS.md**](docs/PATTERNS.md) covers the session cost model, prompt caching, context budgets, RAG that retrieves less, graph engineering for code, prompt and loop patterns, and what's coming next.

## 🤝 Contributing

PRs welcome, especially new command filters with real-world fixtures. See [CONTRIBUTING.md](CONTRIBUTING.md). Run `npm test` and `npm run bench` before opening one.

## License

MIT © 2026 **Margesh**.
