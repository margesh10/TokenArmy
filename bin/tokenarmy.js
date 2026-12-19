#!/usr/bin/env node
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { estimateTokens, formatTokens, savings } = require('../src/tokens');
const { squeeze } = require('../src/squeeze');
const slop = require('../src/slop');
const prompt = require('../src/prompt');
const ctx = require('../src/context');
const { audit } = require('../src/audit');
const stats = require('../src/stats');

const VERSION = require('../package.json').version;
const HELP = `TokenArmy v${VERSION} — save tokens everywhere. By Margesh.

Usage: tokenarmy <command> [args]

  count [file|-]                     Estimate tokens (stdin if no file)
  squeeze [file|-] [--cmd "git log"] Compress tool/command output
  run -- <command...>                Run a command, print compressed output (any agent)
  pipe --b64 <command>               Compress output piped in (Claude Code wrap mode uses it)
  slop <file|-> [--fix] [--json]     Score AI slop per 100 words; --fix rewrites it
  compress <file> [--level 1|2|3] [--write]
                                     Compress prompts / CLAUDE.md / AGENTS.md
  outline <file>                     Signatures-only skeleton of a code file
  pack <dir> --query "..." [--budget 4000]
                                     BM25 + MMR retrieval packed under a token budget
  graph <dir> --seed <file> [--hops 2]
                                     Files related to <file> via imports (graph-RAG)
  audit [dir] [--json]               Find where this project/agent setup wastes tokens
  audit --fix | --undo               Switch off MCP servers this project never uses (and back)
  setup [--agent claude,copilot,devin] [--wrap] [--no-wrap] [--no-statusline]
                                     One step: finds the coding agents on this machine and turns
                                     TokenArmy on for all of them, in every project and session.
                                     --wrap: Claude Code also shortens failed test runs/builds
  setup --team                       Commit-safe .claude/settings.json: everyone who opens this
                                     repo in Claude Code gets the TokenArmy plugin
  uninstall [--project]              Take TokenArmy out of every agent (keeps your other settings)
  init [--agent claude|copilot|devin|all] [--global] [--skill] [--statusline] [--wrap]
                                     Install the hooks for Claude Code (default), GitHub Copilot
                                     (VS Code agent mode + Copilot CLI) or Devin (CLI/Desktop);
                                     Claude extras: terse skill, status line. Devin: --wrap runs
                                     known-noisy commands through 'tokenarmy run'
  gain                               Local savings ledger
  expand [id|path] [--grep <re>] [--errors] [--lines A-B] [--context N] [--list]
                                     Print a saved raw output (latest if no id), or only the
                                     matching lines, the error lines or a line range
  doctor [--json]                    Is each agent's hook installed, and is it actually running?
  learn [--write]                    What it learned: auto-bypassed commands, proposed noise filters
  brief [dir] [--clear]              The project brief stated at session start
  facts [dir] [--clear]              Environment facts learned here (e.g. "pytest fails; python -m pytest works")
  ab <config.json> [--out dir]       Controlled A/B benchmark on a real task (on vs off, billed tokens)
  statusline                         Status line renderer (reads Claude Code's JSON on stdin)
  help | version
`;

function args(argv) {
  const pos = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') {
      flags['--'] = argv.slice(i + 1);
      break;
    }
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
      flags[k] = v;
    } else pos.push(a);
  }
  return { pos, flags };
}

function readInput(file) {
  if (!file || file === '-') return fs.readFileSync(0, 'utf8');
  return fs.readFileSync(file, 'utf8');
}

function report(kind, before, after) {
  const s = savings(before, after);
  stats.record({ kind, before: s.before, after: s.after });
  process.stderr.write(`[tokenarmy] ${formatTokens(s.before)} → ${formatTokens(s.after)} tokens (−${s.pct}%)\n`);
}

// Shared by `run` and `pipe`: compress, and inside an agent keep the hooks' contract (raw copy on
// disk, its path in the output, a ledger entry).
function emitCompressed(line, raw, stdout, stderr, flags) {
  const agent = typeof flags.agent === 'string' ? flags.agent : null;
  const before = estimateTokens(raw);
  let out = before < 300 ? raw.replace(/\n$/, '') : squeeze(raw, { command: line });
  if (agent) {
    require('../src/heartbeat').beat(agent, flags.event || 'run', { project: process.cwd(), script: __filename });
    const after = estimateTokens(out);
    if (out !== raw.replace(/\n$/, '')) {
      const learn = require('../src/learn');
      const { redact } = require('../src/redact');
      let rawPath = '';
      try {
        fs.mkdirSync(learn.RAW_DIR, { recursive: true });
        rawPath = path.join(learn.RAW_DIR, `${Date.now()}-${require('crypto').randomBytes(3).toString('hex')}.log`);
        fs.writeFileSync(rawPath, redact(`$ ${line}\n--- stdout ---\n${stdout}\n--- stderr ---\n${stderr}`));
      } catch {
        rawPath = '';
      }
      out += `\n[tokenarmy: ~${before}→~${after} tokens${rawPath ? `; full output: ${rawPath}` : ''}]`;
      stats.record({ kind: `${flags.event || 'run'}:${agent}`, agent, session: typeof flags.session === 'string' ? flags.session : undefined, family: learn.family(line), cmd: line.slice(0, 80), before, after });
    }
    process.stdout.write(out + '\n');
  } else {
    process.stdout.write(out + '\n');
    report('run', raw, out);
  }
}

const commands = {
  count({ pos }) {
    const t = readInput(pos[0]);
    console.log(`${estimateTokens(t)} tokens (estimate), ${t.length} chars, ${t.split('\n').length} lines`);
  },

  squeeze({ pos, flags }) {
    const t = readInput(pos[0]);
    const out = squeeze(t, { command: flags.cmd || '', maxLines: +(flags['max-lines'] || 120) });
    process.stdout.write(out + '\n');
    report('squeeze', t, out);
  },

  run({ flags }) {
    // --b64 carries the command byte-for-byte (quotes, pipes, redirects intact); used by agent wrappers.
    const line = typeof flags.b64 === 'string' ? Buffer.from(flags.b64, 'base64').toString('utf8') : (flags['--'] || []).join(' ');
    if (!line.trim()) throw new Error('usage: tokenarmy run -- <command...>   (or --b64 <base64 command>)');
    const r = spawnSync(line, { shell: true, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    const raw = (r.stdout || '') + (r.stderr ? '\n' + r.stderr : '');
    emitCompressed(line, raw, r.stdout || '', r.stderr || '', flags);
    process.exitCode = r.status == null ? 1 : r.status;
  },

  // Claude Code wrap mode (src/wrap.js): `cmd 2>&1 | tokenarmy pipe --b64 <cmd>` compresses the
  // output of a command that ran in the agent's own shell. Exits 0; pipefail keeps cmd's exit code.
  pipe({ flags }) {
    const line = typeof flags.b64 === 'string' ? Buffer.from(flags.b64, 'base64').toString('utf8') : '';
    const raw = fs.readFileSync(0, 'utf8');
    if (process.env.TOKENARMY_OFF === '1' || /#\s*raw\b/.test(line)) return process.stdout.write(raw);
    emitCompressed(line, raw, raw, '', { ...flags, event: 'pipe' });
  },

  slop({ pos, flags }) {
    const t = readInput(pos[0]);
    if (flags.fix) {
      const fixed = slop.deslop(t);
      if (pos[0] && pos[0] !== '-' && flags.write) fs.writeFileSync(pos[0], fixed);
      else process.stdout.write(fixed + '\n');
      report('slop', t, fixed);
      return;
    }
    const s = slop.score(t);
    if (flags.json) return console.log(JSON.stringify(s, null, 2));
    console.log(`slop: ${s.per100words} markers / 100 words → ${s.verdict} (${s.markers} markers in ${s.words} words)`);
    for (const h of s.hits.slice(0, 12)) console.log(`  ${String(h.count).padStart(3)}× ${h.marker}`);
    if (s.markers) console.log('fix: tokenarmy slop <file> --fix [--write]');
  },

  compress({ pos, flags }) {
    const t = readInput(pos[0]);
    const out = prompt.compress(t, +(flags.level || 2));
    if (flags.write && pos[0] && pos[0] !== '-') {
      fs.writeFileSync(pos[0] + '.bak', t);
      fs.writeFileSync(pos[0], out);
      process.stderr.write(`[tokenarmy] wrote ${pos[0]} (backup: ${pos[0]}.bak)\n`);
    } else process.stdout.write(out);
    report('compress', t, out);
  },

  outline({ pos }) {
    const t = readInput(pos[0]);
    const out = ctx.outline(t, pos[0] || '');
    process.stdout.write(out + '\n');
    report('outline', t, out);
  },

  pack({ pos, flags }) {
    const dir = pos[0] || '.';
    if (!flags.query) throw new Error('usage: tokenarmy pack <dir> --query "..." [--budget 4000]');
    const files = ctx.walk(path.resolve(dir), /\.(md|mdx|txt|rst|js|ts|tsx|jsx|py|go|rs|java|cs|rb|php|ya?ml|toml|sql)$/i);
    const chunks = [];
    let all = 0;
    for (const f of files) {
      const t = fs.readFileSync(f, 'utf8');
      all += estimateTokens(t);
      chunks.push(...ctx.chunk(t, { source: path.relative(process.cwd(), f) }));
    }
    const res = ctx.pack(chunks, flags.query, +(flags.budget || 4000));
    process.stdout.write(res.text + '\n');
    stats.record({ kind: 'pack', before: all, after: res.used });
    process.stderr.write(`[tokenarmy] ${res.chunks}/${res.considered} chunks, ~${res.used} tokens (corpus ~${formatTokens(all)})\n`);
  },

  graph({ pos, flags }) {
    const dir = path.resolve(pos[0] || '.');
    if (!flags.seed) throw new Error('usage: tokenarmy graph <dir> --seed <file> [--hops 2]');
    const files = ctx.walk(dir, /\.(js|ts|tsx|jsx|mjs|cjs|py)$/i);
    const g = ctx.buildGraph(files);
    const seed = path.resolve(flags.seed);
    for (const { file, hops } of ctx.neighbourhood(g, seed, +(flags.hops || 2))) console.log(`${hops}  ${path.relative(process.cwd(), file)}`);
  },

  audit({ pos, flags }) {
    if (flags.fix || flags.undo) {
      const fix = require('../src/mcpfix');
      const root = path.resolve(pos[0] || '.');
      if (flags.undo) {
        const u = fix.undo(root);
        return console.log(u.restored.length ? `Turned back on for this project: ${u.restored.join(', ')}. Takes effect in the next session.` : 'Nothing to undo: `audit --fix` has not switched anything off here.');
      }
      const p = fix.plan(root);
      if (!p.enough) return console.log(`Not enough history to tell which MCP servers are unused here (${p.sessions} Claude Code session${p.sessions === 1 ? '' : 's'}, need 5). Nothing changed.`);
      if (!p.unused.length) return console.log(`Every MCP server configured for this project was used in its last ${p.sessions} sessions${p.all.length ? '' : ' (none configured)'}. Nothing to switch off.`);
      const r = fix.apply(p);
      console.log(`Switched off for this project only (unused in its last ${p.sessions} sessions): ${r.changed.map((s) => s.name).join(', ')}`);
      console.log(`  ~${formatTokens(r.changed.length * 3000)}+ fewer tokens of tool definitions on every request (each server's real cost: /context).`);
      console.log(`  Written to ${r.files.join(' and ')}, the same settings Claude Code's /mcp toggle uses.`);
      console.log('  Turn one back on in /mcp, or all of them: `tokenarmy audit --undo`. Takes effect in the next session.');
      return;
    }
    const r = audit(path.resolve(pos[0] || '.'));
    if (flags.json) return console.log(JSON.stringify(r, null, 2));
    console.log(`TokenArmy audit — ${r.root}`);
    console.log(`always-loaded memory files: ~${r.memoryTokens} tokens/request · MCP servers: ${r.mcpServers.length}`);
    if (!r.findings.length) return console.log('No leaks found. 🫡');
    for (const f of r.findings) {
      console.log(`\n[${f.severity.toUpperCase()}] (${f.area}) ${f.title}`);
      if (f.detail) console.log('  ' + f.detail.split('\n').join('\n  '));
      console.log('  fix: ' + f.fix);
    }
    if (r.perTurnSavings) console.log(`\nEstimated recoverable: ~${formatTokens(r.perTurnSavings)} tokens per request.`);
  },

  setup({ flags }) {
    const su = require('../src/setup');
    if (flags.team) {
      const r = su.setupTeam();
      console.log(`Wrote the TokenArmy plugin settings to ${r.file}`);
      if (r.moved) console.log(`  Took ${r.moved} machine-specific TokenArmy entr${r.moved === 1 ? 'y' : 'ies'} out of it (they would break on other machines).`);
      console.log('  Commit it. Everyone who opens this repository in Claude Code (and trusts the folder) gets the plugin.');
      console.log('  Whole organisation instead: an owner pastes this into claude.ai › Organization settings › Claude Code › Managed settings:');
      console.log(su.managedSnippet().replace(/^/gm, '    '));
      console.log('  Copilot and Devin users: run the one-line installer from the README once on each machine.');
      return;
    }
    const agents = typeof flags.agent === 'string' ? flags.agent.split(',').map((a) => a.trim().toLowerCase()).filter((a) => a && a !== 'all') : [];
    const r = su.setup({ agents, wrap: !flags['no-wrap'] && process.platform !== 'win32', claudeWrap: !!flags.wrap, statusline: !flags['no-statusline'] });
    console.log('TokenArmy is on for every project on this machine:\n');
    for (const d of r.done) {
      console.log(`  ✓ ${d.label.padEnd(15)} ${d.file}${d.reason && d.reason !== 'asked for' && d.reason !== 'default' ? `  (${d.reason})` : ''}`);
      for (const n of d.notes) console.log(`      ${n}`);
    }
    const names = { claude: 'Claude Code', copilot: 'GitHub Copilot', devin: 'Devin' };
    if (r.skipped.length) console.log(`\n  Not found: ${r.skipped.map((a) => names[a]).join(', ')}. Installed one later? Run \`tokenarmy setup\` again.`);
    console.log('\nStart a new session in your agent and work as usual: every command, search and file read is handled from now on.');
    console.log('Check it anytime: `tokenarmy doctor` (is it running?) and `tokenarmy gain` (what it saved). Undo: `tokenarmy uninstall`.');
  },

  uninstall({ flags }) {
    const r = require('../src/setup').uninstall({ cwd: flags.project ? process.cwd() : null });
    if (!r.removed.length) return console.log('Nothing to remove: no TokenArmy hooks found' + (flags.project ? '.' : ' in your user settings (add --project for this folder).'));
    for (const f of r.removed) console.log(`Removed TokenArmy from ${f}`);
    console.log('Your other settings are unchanged (a .bak copy sits next to each file). The Claude Code plugin, if installed, is removed with `/plugin uninstall tokenarmy@tokenarmy`.');
  },

  init({ flags }) {
    const agentsWanted = String(flags.agent || 'claude').toLowerCase().split(',');
    const all = agentsWanted.includes('all');
    const inst = require('../src/install');
    for (const a of all ? ['copilot', 'devin'] : agentsWanted.filter((x) => x !== 'claude')) {
      if (a !== 'copilot' && a !== 'devin') throw new Error(`unknown agent "${a}" (use claude, copilot, devin or all)`);
      const r = a === 'copilot' ? inst.installCopilot({ global: !!flags.global }) : inst.installDevin({ global: !!flags.global, wrap: !!flags.wrap });
      console.log(`Installed TokenArmy hooks for ${a === 'copilot' ? 'GitHub Copilot' : 'Devin'} in ${r.file}`);
      for (const n of r.notes) console.log(`  note: ${n}`);
    }
    if (!all && !agentsWanted.includes('claude')) {
      console.log('Restart the agent (or start a new session) to load the hooks. Disable anytime with TOKENARMY_OFF=1.');
      return;
    }
    const base = flags.global ? path.join(os.homedir(), '.claude') : path.join(process.cwd(), '.claude');
    const r = inst.installClaude({ base, statusline: !!flags.statusline, skill: !!flags.skill, wrap: !!flags.wrap });
    console.log(`${r.upgraded ? 'Updated' : 'Installed'} TokenArmy hooks in ${r.file}`);
    console.log('  PostToolUse  Bash/PowerShell output, Grep results, Read re-reads');
    console.log('  PostToolUseFailure  failed commands: loop guard, learned facts, brief');
    console.log('  PreCompact + SessionStart  checkpoint that survives compaction');
    if (r.statusline) console.log(`Installed status line in ${r.file}`);
    if (r.skillDir) console.log(`Installed skill → ${r.skillDir}`);
    for (const n of r.notes) console.log(n);
    if (!flags.global) console.log('Tip: `tokenarmy setup` installs for every project and every agent on this machine at once.');
    console.log('Restart Claude Code to load it. Disable anytime with TOKENARMY_OFF=1 or add "# raw" to a command.');
  },

  statusline() {
    // Must never throw or print junk: Claude Code shows whatever we write.
    let input = {};
    try {
      input = JSON.parse(fs.readFileSync(0, 'utf8').replace(/^﻿/, '') || '{}');
    } catch {
      /* no/invalid stdin: render with defaults */
    }
    process.stdout.write(require('../src/statusline').render(input) + '\n');
  },

  gain() {
    const s = stats.summary();
    if (!s.events) return console.log('No savings recorded yet.');
    console.log(`${s.events} events · ${formatTokens(s.before)} → ${formatTokens(s.after)} tokens · saved ${formatTokens(s.saved)} (−${s.pct}%)`);
    for (const [k, v] of Object.entries(s.byKind)) console.log(`  ${k.padEnd(16)} ${String(v.events).padStart(5)} events  saved ${formatTokens(v.saved)}`);
    if (s.expands) console.log(`  raw logs opened by the agent: ${s.expands} (see \`tokenarmy learn\`)`);
    if (s.checkpoints) console.log(`  checkpoints restored after compaction: ${s.checkpoints}`);
    if (s.loops) console.log(`  repeated-failure warnings (loop guard): ${s.loops}`);
    if (s.factStarts) console.log(`  sessions started with learned environment facts: ${s.factStarts} (see \`tokenarmy facts\`)`);
    console.log(`ledger: ${s.file}`);
  },

  // The project brief stated at session start (src/brief.js + src/facts.js).
  brief({ pos, flags }) {
    const brief = require('../src/brief');
    const dir = path.resolve(pos[0] || (typeof flags.clear === 'string' ? flags.clear : process.cwd()));
    if (flags.clear) return console.log(brief.clear(dir) ? `Forgot the brief for ${dir} (facts are kept; \`tokenarmy facts --clear\` forgets them).` : `No brief stored for ${dir}.`);
    const block = brief.render(dir, require('../src/facts').lines(dir));
    console.log(block || 'Nothing yet. The brief fills in as sessions here run tests/builds and read files.');
    console.log(`\nStored in ${brief.file(dir)}. Local only. TOKENARMY_BRIEF=0 turns it off.`);
  },

  // Environment facts learned in this repository (src/facts.js).
  facts({ pos, flags }) {
    const facts = require('../src/facts');
    const dir = path.resolve(pos[0] || (typeof flags.clear === 'string' ? flags.clear : process.cwd()));
    if (flags.clear) return console.log(facts.clear(dir) ? `Forgot every fact for ${dir}.` : `No facts stored for ${dir}.`);
    const all = facts.list(dir);
    console.log(`Environment facts for ${dir} (local only):\n`);
    if (!all.length) {
      console.log('  None yet. A fact forms when a command fails to resolve (`pytest: command not found`)');
      console.log(`  and another form of it works later in the same session, in ${facts.MIN_SESSIONS}+ sessions.`);
      return;
    }
    for (const f of all) console.log(`  [${f.state.padEnd(9)}] ${facts.claim(f)}  (${f.sessions.length} session${f.sessions.length === 1 ? '' : 's'})`);
    const block = facts.render(dir);
    console.log(block ? `\nStated at the start of every session here:\n\n${block}` : `\nNothing active yet: a candidate needs ${facts.MIN_SESSIONS} sessions of evidence.`);
    console.log(`\nStored in ${facts.file(dir)}. \`tokenarmy facts --clear\` forgets them; TOKENARMY_FACTS=0 turns this off.`);
  },

  // Print a saved raw output (by path, id or the latest), or only part of it.
  expand({ pos, flags }) {
    const ex = require('../src/expand');
    if (flags.list) {
      const rows = ex.list({ limit: typeof flags.list === 'string' && +flags.list > 0 ? +flags.list : 20 });
      if (!rows.length) return console.log('No raw logs yet. They are saved whenever TokenArmy shortens an output.');
      const age = (ms) => (ms < 3600e3 ? `${Math.max(1, Math.round(ms / 60e3))}m` : ms < 864e5 ? `${Math.round(ms / 3600e3)}h` : `${Math.round(ms / 864e5)}d`);
      for (const r of rows) console.log(`${r.id}  ${age(r.age).padStart(4)}  ${String(r.tokens).padStart(6)} tok  ${r.cmd.slice(0, 70)}`);
      return;
    }
    const file = require('../src/learn').resolveRaw(pos[0]);
    if (!file) throw new Error(pos[0] ? `no raw log matching "${pos[0]}" (see \`tokenarmy expand --list\`)` : 'no raw logs yet');
    const out = ex.expand(file, { grep: typeof flags.grep === 'string' ? flags.grep : undefined, errors: !!flags.errors, lines: flags.lines, context: flags.context });
    process.stdout.write(out.endsWith('\n') ? out : out + '\n');
  },

  doctor({ flags }) {
    const doctor = require('../src/doctor');
    const r = doctor.check();
    if (flags.json) console.log(JSON.stringify(r, null, 2));
    else console.log(doctor.render(r));
    if (r.problems) process.exitCode = 1;
  },

  learn({ flags }) {
    const learn = require('../src/learn');
    const rows = stats.readRows() || [];
    const { families, bypass } = learn.autoBypassed(rows);
    const fams = Object.entries(families).sort((a, b) => b[1].compressed - a[1].compressed);
    console.log('What TokenArmy has learned from your sessions (local only):\n');
    if (!fams.length) console.log('  Nothing yet. Compressions and raw-log opens are recorded as you work.');
    for (const [f, v] of fams.slice(0, 20)) {
      console.log(`  ${f.padEnd(24)} compressed ${String(v.compressed).padStart(4)}×  raw log opened ${String(v.expanded).padStart(3)}×${bypass.has(f) ? '  → auto-bypassed (agent kept needing the full output)' : ''}`);
    }
    const proposals = learn.mine();
    if (!proposals.length) {
      console.log('\nNo new noise filters to propose (need the same command family in 3+ saved raw logs).');
      return;
    }
    console.log(`\nProposed noise filters (lines that repeat across runs and never carry errors):`);
    for (const p of proposals) {
      console.log(`\n  ${p.name}  (seen in ${p.evidence.logs} logs, ~${p.evidence.lines} lines)`);
      for (const e of p.evidence.examples) console.log(`    drop: ${e}`);
    }
    if (flags.write) console.log(`\nSaved to ${learn.writeRules(proposals)}. Error/failure lines are always kept. Edit or delete the file to undo.`);
    else console.log(`\nRun \`tokenarmy learn --write\` to save these to ${learn.USER_FILTERS}.`);
  },

  async ab({ pos, flags }) {
    if (!pos[0]) throw new Error('usage: tokenarmy ab <config.json> [--out dir]   (see src/ab.js for the config format)');
    const r = await require('../src/ab').ab(pos[0], { out: flags.out });
    console.log(r.md);
    console.log(`\nAll runs, transcripts and results.json: ${r.dir}`);
  },

  help() {
    process.stdout.write(HELP);
  },
  version() {
    console.log(VERSION);
  },
};

const [cmd, ...rest] = process.argv.slice(2);
const fn = commands[cmd] || (cmd === '-v' || cmd === '--version' ? commands.version : commands.help);
const fail = (e) => {
  console.error(`tokenarmy: ${e.message}`);
  process.exitCode = 1;
};
try {
  const r = fn(args(rest));
  if (r && typeof r.catch === 'function') r.catch(fail);
} catch (e) {
  fail(e);
}
