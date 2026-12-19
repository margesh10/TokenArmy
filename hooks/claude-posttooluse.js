#!/usr/bin/env node
'use strict';
// PostToolUse hook for Claude Code, GitHub Copilot and Devin (src/agents.js adapts each agent's
// payload and reply; `--agent <name>` pins the agent, else it's detected). Shrinks tool results:
//   Bash / PowerShell  noisy command output -> errors, failures, summaries (built-in + learned filters)
//   Grep               long match lists -> grouped by file with counts
//   Read               re-reading an unchanged file -> a short note; a changed file -> just the diff
//   mcp__*             large JSON responses reshaped like `gh api` output; text left alone
//                      (Copilot: any non-built-in tool that answered with JSON)
//   PostToolUseFailure a command that exited non-zero: loop guard, facts and brief only (Claude
//                      Code does not let a hook replace a failed call's output)
//
// Why PostToolUse (and not rewriting commands in a PreToolUse hook)?
//   - The command the user approved is exactly the command that runs.
//   - We never return permissionDecision, so no permission prompt is bypassed.
//   - Raw output is saved to ~/.tokenarmy/raw/ and its path is shown, so nothing is lost.
//
// It also learns: opening a raw log means a compression hid something needed. Command families
// that keep getting expanded are automatically left alone (see src/learn.js).
//
// Opt out: add `# raw` to a command, TOKENARMY_OFF=1 (everything), TOKENARMY_READ_DEDUPE=0,
// TOKENARMY_SEARCH=0, or list commands under "bypass" in ~/.tokenarmy/filters.json.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { squeeze, stripAnsi, collapseCarriageReturns, squashBlankLines } = require('../src/squeeze');
const { estimateTokens } = require('../src/tokens');
const { compressSearch } = require('../src/search');
const { crushJson } = require('../src/json');
const { SIGNAL } = require('../src/squeeze-signal');
const { isVerbatim } = require('../src/filters');
const { diffLines } = require('../src/diff');
const stats = require('../src/stats');
const session = require('../src/session');
const learn = require('../src/learn');
const facts = require('../src/facts');
const { redact } = require('../src/redact');
const brief = require('../src/brief');
const agents = require('../src/agents');
const { unwrap } = require('../src/wrap');

const env = process.env;
const MIN_TOKENS = +(env.TOKENARMY_MIN_TOKENS || 300); // don't touch small outputs
const MIN_GAIN = +(env.TOKENARMY_MIN_GAIN || 0.2); // need >= 20% saving to bother
const MAX_LINES = +(env.TOKENARMY_MAX_LINES || 120);
const READ_MIN_TOKENS = +(env.TOKENARMY_READ_MIN_TOKENS || 200);
const READ_TTL_MS = +(env.TOKENARMY_READ_TTL_MIN || 10) * 60 * 1000; // older reads may have left context

// The agent already chose what to look at: only lossless cleanup, never cut lines.
const NARROWED = /\|\s*(head|tail|grep|rg|sed|awk|cut|sort|uniq|wc|jq|Select-Object|Select-String|findstr|Where-Object|Measure-Object)\b|\bsed\s+-n\b|\b(head|tail)\s+-n?\s*\d+/i;
const SEARCH_CMD = /^\s*(grep|egrep|rg|ag|ack|git\s+grep|Select-String|sls|findstr)\b/i;
// JSON is only reshaped when it's an API/CLI *response*. Printing a file (cat package.json) means the
// agent wants the file itself, maybe to edit it: a reshaped table would be read back as the file.
const API_CMD = /(^|[|;&]\s*|\s)(curl|wget|xh|https?|gh\s+api|gh\s+\S+\s+(list|view|status)\b.*--json|kubectl|oc|helm|aws|az|gcloud|doctl|flyctl|vercel|heroku|stripe|docker\s+(inspect|network\s+inspect|volume\s+inspect)|podman\s+inspect|terraform\s+(show|output)|Invoke-RestMethod|Invoke-WebRequest|irm|iwr)\b|\s(--json|--output[= ]json|-o\s*json|--format[= ]json)\b/i;
const FILE_READER = /^\s*(cat|type|more|less|bat|head|tail|Get-Content|gc|nl|xxd|od)\b/i;
const isApiCommand = (cmd) => API_CMD.test(cmd) && !FILE_READER.test(cmd);

function saveRaw(label, body) {
  try {
    const dir = path.join(path.dirname(stats.FILE), 'raw');
    fs.mkdirSync(dir, { recursive: true });
    const p = path.join(dir, `${Date.now()}-${crypto.randomBytes(3).toString('hex')}.log`);
    fs.writeFileSync(p, redact(`$ ${label}\n--- stdout ---\n${body}`));
    return p;
  } catch {
    return '';
  }
}

const note = (before, after, rawPath) => `\n[tokenarmy: ~${before}→~${after} tokens${rawPath ? `; full output: ${rawPath}` : ''}]`;
const gainOk = (before, after) => before - after >= before * MIN_GAIN;
// The engine produces a Claude-shaped updatedToolOutput; src/agents.js turns it into each agent's reply.
let RESULT = null;
let AGENT = 'claude';
let HANDLED = null; // agent this run handled (null: ignored or stood aside), for the heartbeat
let HANDLED_EVENT = 'PostToolUse';
let PROJECT = '';
const emit = (updatedToolOutput) => {
  RESULT = updatedToolOutput;
};
const record = (e) => stats.record({ ...e, agent: AGENT, proj: PROJECT || undefined });
// What the agent has kept undoing in this project lately (see src/learn.js).
const bypassed = () => learn.autoBypassed(stats.readRows(), { project: PROJECT, archive: stats.readArchive() }).bypass;

function lossless(text) {
  return squashBlankLines(collapseCarriageReturns(stripAnsi(text).replace(/\r\n/g, '\n')).split('\n')).join('\n');
}

// A line that says the command actually FAILED. Deliberately narrower than SIGNAL (which keeps
// anything that might matter, warnings included): warnings and deprecations come back on every
// successful run, and calling those a "repeated failure" would send the agent chasing nothing.
const FAILURE = /\b(error|errors|err!|fail|failed|failure|failing|fatal|panic(ked)?|exception|traceback|segfault|abort(ed)?|cannot|unable to|not found|denied|refused|timed out)\b|^\s*(E\d{3,}|FAIL\b)|✕|✗|✘|❌|exit (code|status):? *[1-9]/i;
const NOT_FAILURE = /\bwarn(ing|ings)?\b|\bdeprecat|\b(0|no) (failed|failures?|errors?)\b|\b0 failing\b|\bpassed\b|\berror(s)?: 0\b/i;
const isFailureLine = (l) => FAILURE.test(l) && !NOT_FAILURE.test(l);

// Loop guard: the same command failing with the same error again and again burns tokens.
// From the 3rd identical failure in a session, say so (the output itself is left intact).
function loopNote(evt, cmd, text) {
  if (env.TOKENARMY_LOOPGUARD === '0' || !evt.session_id) return '';
  const fam = learn.family(cmd);
  const loops = session.load(evt.session_id, 'loops.json', {});
  const first = text.split('\n').find(isFailureLine);
  if (!first) {
    if (loops[fam]) {
      delete loops[fam];
      session.save(evt.session_id, 'loops.json', loops);
    }
    return '';
  }
  const sig = first.trim().replace(/\d+(\.\d+)?/g, '#').replace(/0x[0-9a-f]+/gi, 'H').slice(0, 160);
  const cur = loops[fam] && loops[fam].sig === sig ? loops[fam] : { sig, n: 0 };
  cur.n++;
  loops[fam] = cur;
  session.save(evt.session_id, 'loops.json', loops);
  // Speak at the 3rd repeat, then only every 3rd after that: a note on every retry is itself noise.
  if (cur.n < 3 || cur.n % 3 !== 0) return '';
  record({ kind: 'loop', family: fam, session: evt.session_id, cmd: cmd.slice(0, 80), before: 0, after: 0, repeats: cur.n });
  // Mirror the agent's own actions back and redirect; never tell it to stop.
  return `\n[tokenarmy] \`${fam}\` has failed ${cur.n} times in a row with the same error ("${first.trim().slice(0, 120)}"). Another run without a different change will fail the same way. Keep going, but test a materially different hypothesis: re-read what the failing check expects, and consider a different file or root cause than the one you have been changing.`;
}

function shell(evt, res) {
  const cmd = (evt.tool_input && evt.tool_input.command) || '';
  if (/#\s*raw\b/.test(cmd)) return;
  if (res.isImage || typeof res.stdout !== 'string') return;
  const stdout = res.stdout;
  const stderr = typeof res.stderr === 'string' ? res.stderr : '';
  // Wrap mode (src/wrap.js): `tokenarmy pipe` already compressed this output. Learn from the
  // command the agent meant; never compress twice.
  const meant = unwrap(cmd);
  if (meant) {
    const loop = loopNote(evt, meant, `${stdout}\n${stderr}`);
    facts.observe(evt, meant, `${stdout}\n${stderr}`);
    brief.observeCommand(evt, meant, `${stdout}\n${stderr}`);
    if (loop) emit({ ...res, stdout: stdout + loop });
    return;
  }
  const loop = loopNote(evt, cmd, `${stdout}\n${stderr}`);
  facts.observe(evt, cmd, `${stdout}\n${stderr}`);
  brief.observeCommand(evt, cmd, `${stdout}\n${stderr}`);
  const before = estimateTokens(stdout) + estimateTokens(stderr);
  // Diffs, blame and printed files reach the agent exactly as they came (src/filters.js isVerbatim).
  if (isVerbatim(cmd)) {
    if (loop) emit({ ...res, stdout: stdout + loop });
    return;
  }
  if (before < MIN_TOKENS) {
    if (loop) emit({ ...res, stdout: stdout + loop });
    return;
  }

  const fam = learn.family(cmd);
  const filters = learn.loadFilters(evt.cwd);
  const hands_off = NARROWED.test(cmd) || learn.isBypassed(cmd, filters) || bypassed().has(fam);

  let newOut;
  let mode;
  if (hands_off) {
    newOut = lossless(stdout);
    mode = 'lossless';
  } else {
    const ruled = learn.applyUserRules(cmd, stdout, filters);
    const json = env.TOKENARMY_JSON !== '0' && isApiCommand(cmd) ? crushJson(ruled.output) : null;
    const searched = !json && SEARCH_CMD.test(cmd) && env.TOKENARMY_SEARCH !== '0' ? compressSearch(lossless(ruled.output)) : null;
    newOut = json || searched || squeeze(ruled.output, { command: cmd, maxLines: MAX_LINES });
    mode = json ? 'json' : searched ? 'search' : ruled.applied ? 'rules' : 'squeeze';
  }
  const newErr = stderr ? (hands_off ? lossless(stderr) : squeeze(stderr, { command: '', maxLines: Math.max(40, MAX_LINES / 2) })) : '';
  const after = estimateTokens(newOut) + estimateTokens(newErr);
  if (!gainOk(before, after)) {
    if (loop) emit({ ...res, stdout: stdout + loop });
    return;
  }

  const rawPath = saveRaw(cmd, `${stdout}\n--- stderr ---\n${stderr}`);
  record({
    kind: evt.tool_name === 'PowerShell' ? 'hook:powershell' : 'hook:bash',
    mode,
    family: fam,
    session: evt.session_id || undefined,
    cmd: cmd.slice(0, 80),
    before,
    after,
  });
  emit({ ...res, stdout: newOut + note(before, after, rawPath) + loop, stderr: newErr });
}

function grep(evt, res) {
  if (env.TOKENARMY_SEARCH === '0' || res.mode !== 'content' || typeof res.content !== 'string') return;
  const before = estimateTokens(res.content);
  if (before < MIN_TOKENS) return;
  const out = compressSearch(res.content);
  if (!out) return;
  const after = estimateTokens(out);
  if (!gainOk(before, after)) return;
  const label = `Grep ${(evt.tool_input && evt.tool_input.pattern) || ''}`;
  const rawPath = saveRaw(label, res.content);
  record({ kind: 'hook:grep', mode: 'search', family: 'grep-tool', session: evt.session_id || undefined, cmd: label.slice(0, 80), before, after });
  emit({ ...res, content: out + note(before, after, rawPath) });
}

function read(evt, res) {
  const file = res.file;
  if (res.type !== 'text' || !file || typeof file.content !== 'string') return;
  brief.observeRead(evt, file.filePath);
  if (env.TOKENARMY_READ_DEDUPE === '0') return;
  const input = evt.tool_input || {};
  const content = file.content;
  const tokens = estimateTokens(content);
  const sid = evt.session_id;
  if (!sid) return;
  // Same file + same range + same agent; subagents have their own context.
  const key = [file.filePath, input.offset || '', input.limit || '', evt.agent_id || ''].join('|');
  const reads = session.load(sid, 'reads.json', {});
  const prev = reads[key];
  const h = session.hash(content);
  const now = Date.now();
  // Did a recent "unchanged" note fail? Re-reading the same file with a different range right after
  // one means the agent didn't really have it any more. Count it like opening a raw log, so a project
  // where the notes keep missing stops getting them (autoBypassed on family 'read').
  const noted = reads[`note:${file.filePath}`];
  if (noted && noted.key !== key && now - noted.at < 10 * 60 * 1000) {
    record({ kind: 'expand', family: 'read', session: sid, cmd: `Read ${path.basename(file.filePath)} (full, after a re-read note)`, before: 0, after: 0 });
    delete reads[`note:${file.filePath}`];
  }
  reads[key] = { hash: h, at: now };
  session.save(sid, 'reads.json', reads);
  session.save(sid, `read-${h}.json`, content);
  if (!prev || tokens < READ_MIN_TOKENS || now - prev.at > READ_TTL_MS) return;
  if (bypassed().has('read')) return;

  const howFull = agents.fullReadHint(AGENT);
  let replacement;
  let kind;
  if (prev.hash === h) {
    replacement = `[tokenarmy] Unchanged since you read it ${Math.round((now - prev.at) / 60000)} min ago in this session (${file.numLines} lines, identical content). Your earlier read is still in context. ${howFull}`;
    kind = 'hook:read-same';
  } else {
    const old = session.load(sid, `read-${prev.hash}.json`, null);
    if (typeof old !== 'string') return;
    const d = diffLines(old, content);
    if (!d || !d.text || estimateTokens(d.text) > tokens * 0.6) return; // big rewrite: show it all
    replacement = `[tokenarmy] Changed since your earlier read in this session. Showing only the diff (${d.changes} changed lines; "+" added, "-" removed; line numbers are in the new file). ${howFull}\n${d.text}`;
    kind = 'hook:read-diff';
  }
  const after = estimateTokens(replacement);
  if (!gainOk(tokens, after)) return;
  record({ kind, family: 'read', session: sid, cmd: `Read ${path.basename(file.filePath)}`, before: tokens, after });
  reads[`note:${file.filePath}`] = { key, at: now };
  session.save(sid, 'reads.json', reads);
  emit({ ...res, file: { ...file, content: replacement, numLines: replacement.split('\n').length } });
}

// MCP tools (mcp__<server>__<tool>): large JSON responses (issue lists, search hits, query rows)
// get the same JSON reshaping as `curl`/`gh api` output. Text and markdown responses (a page, a
// document) are left alone: that is content the agent asked to read. Claude Code ignores a
// replacement whose shape differs from the tool's own, so only the text inside the response is
// changed: a string, an array of {type:'text'} blocks, or an object with such a `content` array.
const MCP_TOOL = /^mcp__/;
function mapTexts(res, fn) {
  if (typeof res === 'string') return fn(res);
  if (Array.isArray(res)) return res.map((b) => (b && b.type === 'text' && typeof b.text === 'string' ? { ...b, text: fn(b.text) } : b));
  if (res && typeof res === 'object' && Array.isArray(res.content)) return { ...res, content: mapTexts(res.content, fn) };
  return res;
}
function textsOf(res) {
  const out = [];
  mapTexts(res, (t) => (out.push(t), t));
  return out;
}

let MCP_REPLY = null;
let MCP_UPDATED = null;
function mcp(evt, res) {
  if (env.TOKENARMY_MCP === '0' || env.TOKENARMY_JSON === '0') return;
  const texts = textsOf(res);
  if (!texts.length) return;
  const before = texts.reduce((n, t) => n + estimateTokens(t), 0);
  if (before < MIN_TOKENS) return;
  const fam = learn.family(evt.tool_name);
  if (bypassed().has(fam)) return;
  let changed = false;
  const crushed = texts.map((t) => {
    const c = estimateTokens(t) >= MIN_TOKENS ? crushJson(t) : null;
    if (c != null) changed = true;
    return c != null ? c : t;
  });
  if (!changed) return;
  const after = crushed.reduce((n, t) => n + estimateTokens(t), 0);
  if (!gainOk(before, after)) return;
  const rawPath = saveRaw(evt.tool_name, texts.join('\n\n'));
  record({ kind: 'hook:mcp', mode: 'json', family: fam, session: evt.session_id || undefined, cmd: evt.tool_name.slice(0, 80), before, after });
  let i = 0;
  const last = crushed.length - 1;
  const updated = mapTexts(res, () => {
    const t = crushed[i];
    return i++ === last ? t + note(before, after, rawPath) : t;
  });
  MCP_UPDATED = updated;
  // updatedToolOutput: Claude Code 2.1.121+ (all tools); updatedMCPToolOutput: earlier versions.
  MCP_REPLY = { hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput: updated, updatedMCPToolOutput: updated } };
}

// Devin can't take a replaced output, so only observe (facts, brief, raw-log opens) and pass
// the loop-guard note along as extra context.
function devin(evt) {
  const cmd = evt.tool_input.command || '';
  const text = `${evt.tool_response.stdout}\n${evt.tool_response.stderr}`;
  if (evt.tool_name !== 'Bash') return '';
  facts.observe(evt, cmd, text);
  brief.observeCommand(evt, cmd, text);
  return loopNote(evt, cmd, text).trim();
}

// Claude Code reports a command that exited non-zero (and other failed calls) only as
// PostToolUseFailure, with the text the model saw in `error` ("Exit code 1\n<output>") and no
// tool_response. It ignores updatedToolOutput there, so a failed command's output cannot be
// shortened. What still works: the loop guard, learned facts and the brief all depend on seeing
// failures, and the loop-guard note can go back as additionalContext. The answer must name
// PostToolUseFailure, or Claude Code drops it.
const FAILURE_EVENT = 'PostToolUseFailure';
const isFailurePayload = (input) => input.hook_event_name === FAILURE_EVENT || (input.tool_response == null && input.tool_result == null && typeof input.error === 'string' && !!input.tool_name);

function failure(evt) {
  if (evt.tool_name !== 'Bash' && evt.tool_name !== 'PowerShell') return null;
  const typed = (evt.tool_input && evt.tool_input.command) || '';
  const cmd = unwrap(typed) || typed;
  if (!cmd || /#\s*raw\b/.test(cmd)) return null;
  if (learn.expandTarget(evt.tool_name, evt.tool_input)) return null; // e.g. a grep over a raw log that found nothing
  // Move the leading "Exit code N" to the end: the first real error line should be the loop
  // guard's signature, and the exit code still marks the run as failed when nothing else does.
  const raw = String(evt.error || '');
  const m = raw.match(/^\s*Exit code (\d+)\s*\n?/i);
  const text = m ? `${raw.slice(m[0].length)}\nexit code ${m[1]}` : raw;
  facts.observe(evt, cmd, text);
  brief.observeCommand(evt, cmd, text);
  const loop = loopNote(evt, cmd, text).trim();
  return loop ? { hookSpecificOutput: { hookEventName: FAILURE_EVENT, additionalContext: loop } } : null;
}

// Returns the JSON to print (or null). Exported for tests and other entry points.
function handle(raw, agentHint) {
  RESULT = null;
  HANDLED = null;
  HANDLED_EVENT = 'PostToolUse';
  if (env.TOKENARMY_OFF === '1') return null;
  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    return null;
  }
  AGENT = agents.detect(input, agentHint);
  PROJECT = input.cwd || '';
  // Called from .claude/settings.json by another agent that has its own TokenArmy install: let that one run.
  if (!agentHint && AGENT !== 'claude' && require('../src/install').hasDedicatedInstall(AGENT, input.cwd)) return null;
  HANDLED = AGENT;
  if (AGENT === 'claude' && isFailurePayload(input)) {
    HANDLED_EVENT = FAILURE_EVENT;
    return failure(input);
  }
  const evt = AGENT === 'copilot' ? agents.fromCopilot(input) : AGENT === 'devin' ? agents.fromDevin(input) : input;
  if (!evt) return null;
  const res = evt.tool_response;
  if (AGENT === 'claude' && MCP_TOOL.test(evt.tool_name || '') && res != null) {
    MCP_REPLY = null;
    mcp(evt, res);
    return MCP_REPLY;
  }
  // Copilot: a tool outside its built-ins that answered with JSON (an MCP server's tool).
  if (AGENT === 'copilot' && evt.mcp) {
    MCP_UPDATED = null;
    mcp(evt, res);
    return MCP_UPDATED == null ? null : agents.reply('copilot', evt, { content: MCP_UPDATED });
  }
  if (!res || typeof res !== 'object') return null;

  // Opening one of our raw logs = the compression hid something. Record it, never compress it.
  const expanded = learn.expandTarget(evt.tool_name, evt.tool_input);
  if (expanded) {
    record({ kind: 'expand', family: learn.family(expanded), session: evt.session_id || undefined, cmd: expanded.slice(0, 80), before: 0, after: 0 });
    return null;
  }

  if (AGENT === 'devin') return agents.reply('devin', evt, null, devin(evt));
  if (evt.tool_name === 'Bash' || evt.tool_name === 'PowerShell') shell(evt, res);
  else if (evt.tool_name === 'Grep') grep(evt, res);
  else if (evt.tool_name === 'Read') read(evt, res);
  return agents.reply(AGENT, evt, RESULT);
}

module.exports = { handle, handledAgent: () => HANDLED };

if (require.main === module) {
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => (buf += d));
  process.stdin.on('end', () => {
    try {
      // Optional first argument names the agent (`--agent copilot`), else it's detected from the payload.
      const i = process.argv.indexOf('--agent');
      const out = handle(buf, i > 0 ? process.argv[i + 1] : undefined);
      if (out) process.stdout.write(JSON.stringify(out));
      if (HANDLED) require('../src/heartbeat').beat(HANDLED, HANDLED_EVENT, { project: PROJECT, script: __filename });
    } catch (e) {
      /* a hook must never break the agent; record the failure for `tokenarmy doctor` */
      try {
        require('../src/heartbeat').beat(HANDLED || AGENT, HANDLED_EVENT, { error: e, project: PROJECT, script: __filename });
      } catch {
        /* ignore */
      }
    }
  });
}
