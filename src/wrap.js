'use strict';
// Claude Code wrap mode (opt-in: `tokenarmy setup --wrap`, `tokenarmy init --wrap`).
//
// Claude Code sends a command that exits non-zero to PostToolUseFailure, where a hook cannot
// replace the output, so a failing test run or build reaches the model in full. A PreToolUse hook
// can rewrite the command, so for known-noisy, single, stateless commands it becomes:
//
//   set -o pipefail; npm test 2>&1 | node "<tokenarmy>/bin/tokenarmy.js" pipe --b64 <…> # tokenarmy: npm test
//
// The command itself is unchanged and stays in plain sight, so Claude Code still checks it against
// your permission rules exactly as before. Only its output goes through `tokenarmy pipe`, which
// compresses it, keeps the raw copy, and exits 0; `pipefail` keeps the command's own exit code.
const path = require('path');
const { detectFilter } = require('./filters');

const CLI = path.resolve(__dirname, '..', 'bin', 'tokenarmy.js').replace(/\\/g, '/');
const MARK = '# tokenarmy: ';
const NARROWED = /\|\s*(head|tail|grep|rg|sed|awk|cut|sort|uniq|wc|jq|less|more|tee)\b|\bsed\s+-n\b/i;
const STATEFUL = /(^|\s)(cd|pushd|popd|export|unset|source|\.|alias|set|eval|exec|ulimit|umask|nvm|conda|pyenv|workon|deactivate|activate)(\s|$)/;
const INTERACTIVE = /\b(vim?|nano|emacs|less|more|top|htop|watch|ssh|tmux|screen)\b|--watch\b|\s-it?\s|\s(-f|--follow)\b/;
// One simple command: no chaining, pipes, background, substitution, redirection or heredoc.
const COMPOUND = /[;&|<>`\n]|\$\(/;
const SEARCH = /^\s*(grep|egrep|rg|ag|git\s+grep)\b/;

// `set -o pipefail` needs bash or zsh (what Claude Code runs commands in; Git Bash on Windows).
function shellOk(env = process.env) {
  if (process.platform === 'win32') return true;
  const sh = path.basename(String(env.SHELL || 'bash'));
  return sh === 'bash' || sh === 'zsh';
}

function wrappable(cmd) {
  if (!shellOk()) return false;
  if (!cmd || /#\s*raw\b/.test(cmd) || cmd.includes(MARK) || cmd.includes(CLI)) return false;
  if (COMPOUND.test(cmd) || NARROWED.test(cmd) || STATEFUL.test(cmd) || INTERACTIVE.test(cmd)) return false;
  return !!(detectFilter(cmd) || SEARCH.test(cmd));
}

function wrap(cmd, sessionId) {
  const b64 = Buffer.from(cmd, 'utf8').toString('base64');
  const sid = sessionId ? ` --session ${String(sessionId).replace(/[^\w-]/g, '')}` : '';
  return `set -o pipefail; ${cmd.trim()} 2>&1 | node "${CLI}" pipe --agent claude${sid} --b64 ${b64} ${MARK}${cmd.trim().replace(/\s+/g, ' ').slice(0, 200)}`;
}

// The command the agent meant, for the loop guard, facts and brief. Null if it is not wrapped.
function unwrap(cmd) {
  if (!cmd || !cmd.includes(MARK) || !/\bpipe\b.*--b64 /.test(cmd)) return null;
  const m = cmd.match(/--b64 ([A-Za-z0-9+/=]+)/);
  try {
    return m ? Buffer.from(m[1], 'base64').toString('utf8') : null;
  } catch {
    return null;
  }
}

// The two allow rules wrap mode needs so the wrapper itself never adds a permission prompt.
// They cover only `set -o pipefail` and TokenArmy's own filter reading stdin.
function allowRules() {
  return ['Bash(set -o pipefail)', `Bash(node "${CLI}" pipe:*)`];
}

module.exports = { shellOk, wrappable, wrap, unwrap, allowRules, CLI, MARK };
