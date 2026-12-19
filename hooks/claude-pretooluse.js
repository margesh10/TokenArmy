#!/usr/bin/env node
'use strict';
// Claude Code PreToolUse hook: opt-in wrap mode (see src/wrap.js). Rewrites only known-noisy,
// single, stateless Bash commands so their output, failed runs included, is compressed. Never
// returns a permission decision: Claude Code checks the command against your rules as always.
const { wrappable, wrap } = require('../src/wrap');

function handle(raw) {
  if (process.env.TOKENARMY_OFF === '1' || process.env.TOKENARMY_WRAP === '0') return null;
  let evt;
  try {
    evt = JSON.parse(raw);
  } catch {
    return null;
  }
  if (evt.tool_name !== 'Bash' || !evt.tool_input || typeof evt.tool_input.command !== 'string') return null;
  if (evt.tool_input.run_in_background) return null;
  const cmd = evt.tool_input.command;
  if (!wrappable(cmd)) return null;
  // updatedInput replaces the whole input: keep every other field (timeout, description, …).
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: { ...evt.tool_input, command: wrap(cmd, evt.session_id) } } };
}

module.exports = { handle };

if (require.main === module) {
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => (buf += d));
  process.stdin.on('end', () => {
    try {
      const out = handle(buf);
      if (out) process.stdout.write(JSON.stringify(out));
      if (process.env.TOKENARMY_OFF !== '1') require('../src/heartbeat').beat('claude', 'PreToolUse', { script: __filename });
    } catch (e) {
      try {
        require('../src/heartbeat').beat('claude', 'PreToolUse', { error: e, script: __filename });
      } catch {
        /* a hook must never break the agent */
      }
    }
  });
}
