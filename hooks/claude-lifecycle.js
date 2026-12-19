#!/usr/bin/env node
'use strict';
// Claude Code PreCompact + SessionStart hook.
//   PreCompact            save a checkpoint (user asks, files changed, commands, todos) from the transcript
//   SessionStart:compact  hand the checkpoint back as context, so facts survive the summary
//   SessionStart:*        forget which files were read (the re-read dedupe must not assume old context)
//                         and state the environment facts learned in this repository (src/facts.js)
// Opt out: TOKENARMY_OFF=1, TOKENARMY_CHECKPOINT=0 or TOKENARMY_FACTS=0.
const fs = require('fs');
const path = require('path');
const session = require('../src/session');
const checkpoint = require('../src/checkpoint');
const facts = require('../src/facts');
const { redact } = require('../src/redact');
const brief = require('../src/brief');
const agents = require('../src/agents');
const stats = require('../src/stats');
const { estimateTokens } = require('../src/tokens');

let LAST = null; // agent + event this run handled, for the heartbeat

function main(raw) {
  if (process.env.TOKENARMY_OFF === '1') return;
  let evt;
  try {
    evt = JSON.parse(raw);
  } catch {
    return;
  }
  // Other agents: Copilot sends camelCase without an event name (we pass it: `--event sessionStart`);
  // Devin uses Claude's event names plus PostCompaction. Normalise to Claude's shape.
  const arg = (k) => {
    const i = process.argv.indexOf(k);
    return i > 0 ? process.argv[i + 1] : undefined;
  };
  const agent = agents.detect(evt, arg('--agent'));
  if (!arg('--agent') && agent !== 'claude' && require('../src/install').hasDedicatedInstall(agent, evt.cwd)) return;
  const EVENTS = { sessionStart: 'SessionStart', preCompact: 'PreCompact', PostCompaction: 'PostCompaction' };
  const named = arg('--event') || evt.hook_event_name || evt.hookEventName;
  evt = { ...evt, session_id: evt.session_id || evt.sessionId, hook_event_name: EVENTS[named] || named, transcript_path: evt.transcript_path || evt.transcriptPath, cwd: evt.cwd || process.cwd() };
  LAST = { agent, event: evt.hook_event_name || 'unknown', project: evt.cwd };
  const sid = evt.session_id;
  if (!sid) return;
  if (evt.hook_event_name === 'PostCompaction') {
    session.remove(sid, 'reads.json');
    return;
  }
  // Only Claude Code can hand context back after compaction; elsewhere a checkpoint would never be read.
  if (agent !== 'claude' && evt.hook_event_name === 'PreCompact') {
    session.remove(sid, 'reads.json');
    return;
  }
  // Whatever happens next, earlier reads may no longer be in context.
  session.remove(sid, 'reads.json');
  const checkpoints = process.env.TOKENARMY_CHECKPOINT !== '0';

  if (evt.hook_event_name === 'PreCompact' && evt.transcript_path && checkpoints) {
    const cp = checkpoint.build(evt.transcript_path);
    if (cp) {
      fs.mkdirSync(session.dir(sid), { recursive: true });
      fs.writeFileSync(path.join(session.dir(sid), 'checkpoint.md'), redact(cp));
    }
    return;
  }
  if (evt.hook_event_name !== 'SessionStart') return;
  require('../src/retention').prune();
  const parts = [];
  // Environment facts learned in earlier sessions here (see src/facts.js). Re-sent after
  // compaction too: the summary may not keep them.
  // Together with the project brief (src/brief.js) under one header.
  const factLines = facts.lines(evt.cwd);
  const block = brief.render(evt.cwd, factLines);
  if (block) {
    parts.push(block);
    stats.record({ kind: 'facts', session: sid, cmd: `session start (${evt.source || 'startup'})`, before: 0, after: 0, facts: factLines.length, lines: block.split('\n').length - 1, restored: estimateTokens(block) });
  }
  if (evt.source === 'compact' && checkpoints) {
    try {
      const cp = fs.readFileSync(path.join(session.dir(sid), 'checkpoint.md'), 'utf8');
      parts.push(cp);
      stats.record({ kind: 'checkpoint', session: sid, cmd: 'restore after compaction', before: 0, after: 0, restored: estimateTokens(cp) });
    } catch {
      /* no checkpoint saved */
    }
  }
  const reply = (parts.length && agents.contextReply(agent, 'SessionStart', parts.join('\n\n'))) || {};
  // A note for the user, not the model (Claude Code shows systemMessage and keeps it out of context).
  if (agent === 'claude' && evt.source !== 'compact') {
    try {
      const msg = require('../src/nudge').sessionNudge(evt.cwd);
      if (msg) reply.systemMessage = msg;
    } catch {
      /* never let a nudge break session start */
    }
  }
  if (Object.keys(reply).length) process.stdout.write(JSON.stringify(reply));
}

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => (buf += d));
process.stdin.on('end', () => {
  const hb = (error) => {
    try {
      if (LAST) require('../src/heartbeat').beat(LAST.agent, LAST.event, { error, project: LAST.project, script: __filename });
    } catch {
      /* ignore */
    }
  };
  try {
    main(buf);
    hb();
  } catch (e) {
    /* a hook must never break the agent; record the failure for `tokenarmy doctor` */
    hb(e);
  }
});
