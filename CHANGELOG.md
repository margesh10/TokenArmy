# Changelog

All notable changes to TokenArmy. Dates are release dates (YYYY-MM-DD).

## 0.5.0 (2026-12-19)

### Added
- **Failed commands on Claude Code** (opt-in, `tokenarmy setup --wrap` or `init --wrap`): a PreToolUse hook runs known-noisy single commands as `set -o pipefail; <cmd> 2>&1 | tokenarmy pipe …`, so failing test runs and builds are shortened too, with the exit code kept and the raw copy saved. The command stays in plain sight, so Claude Code checks it against your permission rules as before; no permission decision is returned, and only two allow rules are added (`set -o pipefail` and `tokenarmy pipe`). Never wraps chained, piped, redirected, background, follow-mode or state-changing commands, and only under bash or zsh. The PostToolUse and PostToolUseFailure hooks learn from the real command and never compress twice. `TOKENARMY_WRAP=0` turns it off.
- **Query result tables**: `psql`, `mysql`/`mariadb`, `snowsql`, `bq query`, `beeline`, `sqlplus`, `sqlcmd`, `duckdb`, `sqlite3`, `trino`/`presto`, `clickhouse`, `spark-sql`, `hive`, `impala-shell`, `cqlsh`, `databricks sql`. Header, first 20 rows, every row with a NULL or an error (up to 20), last 3 rows and the footer stay; one line counts the hidden rows and the NULLs per column. Box, dashed and tab-separated layouts. Log lines around the result (spark-sql, beeline) are shortened too. Fixture: 2,000-row `psql` result −98%. `TOKENARMY_TABLE_ROWS` sets the size that triggers it (default 60).
- **`tokenarmy audit --fix` / `--undo`**: switches off, for this project only, the MCP servers none of its last sessions used (at least 5 sessions of history), through the same settings Claude Code's `/mcp` toggle writes (`disabledMcpjsonServers` in `.claude/settings.local.json`, per-project `disabledMcpServers` in `~/.claude.json`). `--undo` turns back on exactly those; servers you switched off yourself stay off.
- **Session-start note** (Claude Code): once a day per project, a `systemMessage` for the user, never in the model's context, when a memory file is over ~2,500 tokens (`TOKENARMY_MEMORY_WARN`) or MCP servers are unused, with the command that fixes each. `TOKENARMY_NUDGE=0` turns it off.
- `tokenarmy pipe`: compresses output piped into it (used by wrap mode).

## 0.4.0 (2026-12-19)

### Added
- **One-line install.** `curl -fsSL …/install.sh | sh` (macOS, Linux, WSL) and `irm …/install.ps1 | iex` (Windows) check Node 18+, install the CLI (from npm when published, otherwise straight from GitHub; into `~/.tokenarmy/npm` when the global npm folder is not writable) and run `tokenarmy setup`.
- **`tokenarmy setup`**: finds Claude Code, GitHub Copilot and Devin on the machine and installs TokenArmy for each in the user settings, so it runs in every project and session. Status line on by default (an existing one is kept), Devin `--wrap` on by default where it works, hooks skipped when the Claude Code plugin is already installed. Safe to run again.
- **`tokenarmy setup --team`**: writes only the plugin keys (`extraKnownMarketplaces`, `enabledPlugins`) to the project's `.claude/settings.json`, removes machine-specific TokenArmy hooks from it, and prints the managed-settings JSON for organisation-wide rollout.
- **`tokenarmy uninstall [--project]`**: removes every TokenArmy entry from every agent's settings, nothing else.
- npm publish workflow on `v*` tags (needs the `NPM_TOKEN` secret).
- **Data and JVM stack filters.** `spark-submit`, `pyspark`, `spark-sql`, Databricks, Airflow, Hadoop, Kafka, Flink, `java -jar`, `kubectl`/`docker`/`podman logs`, `journalctl` and CloudWatch/GCP log reads: INFO/DEBUG chatter is replaced by one line that counts it by level and by logger; every WARN/ERROR line, milestone (job finished, task state, exit code) and the job's own printed output (`df.show()` tables, `print`) stays. Repeated warnings are kept once with a count. Recognises log4j/log4j2/logback, Airflow, Python logging, glog and logfmt lines. `-f/--follow` streams are never wrapped by Devin `--wrap`. Fixture: failed Spark job −95%, Airflow task −87%.
- **Maven and sbt.** `[INFO]` noise (downloads, plugin steps, compile lines, passing test classes, passing ScalaTest specs) is counted and hidden; warnings (deduplicated), failures, `Results:`, totals and `BUILD FAILURE` stay. Fixture: `mvn test` with one failure −96%.
- **dbt** (`run`, `build`, `test`, `seed`, `snapshot`): OK/PASS and START lines counted; WARN, FAIL, ERROR, SKIP and the run summary kept. More than 8 SKIPs become one line of model names. Fixture −86%.
- **JVM stack-trace folding** in log, Maven, sbt and Gradle output: the first 3 frames and every frame outside known framework packages (java, scala, Spark, Hadoop, JUnit, Spring, Netty, …) stay; runs of framework frames become `… N framework frames (org.apache.spark.*, …)`. `Caused by:` and `... N more` are never touched.
- Log fallback: a command no rule knows (`python etl.py`, `./run.sh`) whose output is mostly log lines gets the log filter too. Never for searches or file readers, and never a reason for Devin `--wrap` to wrap a command. `TOKENARMY_LOGS=0` turns the log filters off.
- **MCP tool responses on GitHub Copilot.** A tool outside Copilot's built-ins that answers with JSON (e.g. `github-mcp-server-list_issues`) gets the same reshaping as on Claude Code, through `modifiedResult`, raw copy kept. Tools that read, edit or fetch files and pages are left alone.
- `mvn`/`sbt` and `dbt` runs count as checks in the project brief.
- **MCP tool responses (Claude Code).** Large JSON from `mcp__*` tools (issue lists, search hits, query rows) gets the same reshaping as `gh api` output: items mentioning errors always shown, raw copy saved, `tokenarmy expand` to get it back. The response keeps its shape (string, content blocks, or an object with `content`), because Claude Code ignores a replacement of another shape. Text and markdown responses are left alone. `TOKENARMY_MCP=0` turns it off.
- `tokenarmy doctor [--json]`: for Claude Code, GitHub Copilot and Devin, shows whether the hook is installed (project, global, plugin, or via `.claude/settings.json`), whether it has actually run, when, how often, and its last error. Flags hook files that point at a TokenArmy path that no longer exists (after an upgrade or a move), hooks that run twice (the plugin plus `tokenarmy init`), and Devin installs without `--wrap`. Exits 1 when it finds a problem.
- Hook heartbeat: every hook entry point records agent, event, last run and last error in `~/.tokenarmy/heartbeat.json` (`TOKENARMY_HEARTBEAT=0` turns it off).
- `tokenarmy expand` views: `--grep <re>`, `--errors` and `--lines A-B` print only those lines of a raw log, numbered, with `--context N` (default 2) and a 200-line cap; `--list [n]` lists recent raw logs with their command and size.
- A `tokenarmy expand …` command run by the agent now counts as opening the raw log, so auto-bypass learns from it.

### Changed
- README quick start is the one-line installer; the plugin command is now the correct `/plugin marketplace add` + `/plugin install tokenarmy@tokenarmy`. `tokenarmy doctor` points at `tokenarmy setup`.
- Versions in `package.json` and both plugin manifests move together (a test checks it), so plugin users get updates.
- **Diffs and printed files are no longer compressed.** `git diff`, `git show`, `git log -p`, `git blame` and `cat`/`type`/`Get-Content`/`bat`/`nl` reach the agent exactly as they came, in the hook, `tokenarmy run` and `squeeze --cmd`, and Devin `--wrap` no longer wraps them. GitHub found that compressing `git diff` made agents reopen the original and cost more overall; an agent about to edit a file also needs its real lines. `TOKENARMY_DIFF=compact` restores the compact diff.

### Fixed
- **Claude Code: failed commands were invisible.** Claude Code sends a command that exits non-zero only to `PostToolUseFailure`, which TokenArmy did not register. So on Claude Code the loop guard never fired, facts such as "`pytest` fails here; `python -m pytest` works" never formed (exit 127), and the brief never listed open failures. The plugin and `tokenarmy init` now register `PostToolUseFailure` for Bash/PowerShell, and the answer names that event, as Claude Code requires. Claude Code ignores replaced output on that event, so a failed command's output is still not shortened there; the README says so.
- The project brief shortened `npm run lint` to `npm run`, which merged different scripts into one entry. It now keeps the script name after `run`/`exec`.

## 0.3.0 (2026-11-21)

### Added
- **GitHub Copilot** (VS Code agent mode, Copilot CLI): tool results are replaced through Copilot's `modifiedResult`; shell, file-view and grep results; project brief at session start. `tokenarmy init --agent copilot`.
- **Devin** (CLI, Desktop): project brief, learned facts and loop guard. Opt-in `--wrap` runs known-noisy, stateless shell commands through `tokenarmy run`, because Devin's hooks can't replace output. `tokenarmy init --agent devin [--wrap]`.
- `tokenarmy init --agent claude|copilot|devin|all [--global]`. When an agent also reads `.claude/settings.json`, each tool call is still handled once.
- `tokenarmy run --b64` runs a command byte-for-byte (quotes, pipes, exit code intact); `--agent` and `--session` record where it ran.
- Project brief at session start: commands that ran clean, files read in most sessions, failures still open (`tokenarmy brief`).
- Environment facts learned across sessions (`tokenarmy facts`).
- Elision markers say what they hid (levels, counts, ranges).
- Filters: terraform/tofu, gradle, mypy, more test runners (bun, deno, nextest, gotestsum, playwright).
- `audit` flags MCP servers that no recent session of the project used.
- Secrets are redacted from everything TokenArmy writes to disk, now including npm tokens, Azure connection-string keys and `*CREDENTIALS*` variables.
- Retention: raw outputs and session state older than 7 days are deleted (`TOKENARMY_KEEP_DAYS`).
- CI on Windows, macOS and Linux (Node 18, 20, 22), including a check that published benchmark numbers match the code.

### Fixed
- The loop guard called a *successful* command a repeated failure when it printed the same warning every run (e.g. `npm WARN deprecated`). Only real failures count now: error, failure, panic or traceback lines, or a non-zero exit code. Warnings, deprecations and "0 failed" never do.
- `cat data.json` (or `type` / `Get-Content`) was returned as a reshaped table, so an agent about to edit the file saw something else. JSON is now only reshaped for API and CLI responses (`curl`, `gh api`, `kubectl`, cloud CLIs, `--json` / `-o json`).
- The savings ledger grew forever and was read in full on every hook call and status-line refresh (+80 ms per call at 50k entries). It now rotates past 1 MB into running totals; `gain` stays all-time.
- Auto-bypass was global and permanent: a few raw-log opens in one project disabled that command's compression everywhere, forever. It is now per project and looks at the last 14 days (`TOKENARMY_BYPASS_DAYS`).
- Re-read notes now check themselves: a full re-read right after a note counts as a miss, and a project where notes keep missing stops getting them. The window is now 10 minutes (was 20).
- Devin wrap mode keeps the original command readable in a trailing comment.
- Fixture benchmarks used the live source tree as input, so the published numbers moved with every commit. They now use frozen snapshots in `bench/fixtures/`, and a re-run leaves the files unchanged.
- go test failure details printed before `--- FAIL` were dropped.

## 0.2.0 (2026-11-01)

### Added
- Search output grouped by file with counts (Grep tool, grep/rg/Select-String).
- File re-reads: an unchanged file becomes a one-line note, a changed one just the diff.
- JSON compression; filters for git diff/show/push/pull, ruff/flake8, build progress, docker ps / kubectl get.
- Loop guard on repeated identical failures.
- Compaction checkpoint (Claude Code): asks, changed files, commands and todos handed back after compaction.
- Commands the agent already narrowed (`| tail`, `| grep`) get lossless cleanup only.
- Learning loop: auto-bypass for compressions the agent keeps undoing; `tokenarmy learn` proposes noise filters.
- `tokenarmy ab` (controlled A/B on a real task), `expand`, `statusline`, `init --statusline`; Claude Code plugin manifest.

## 0.1.0 (2026-10-31)

- First release: Claude Code PostToolUse hook for command output, `run`, `squeeze`, `slop`, `compress`, `outline`, `pack`, `graph`, `audit`, `count`, `gain`; reproducible fixture benchmarks.
