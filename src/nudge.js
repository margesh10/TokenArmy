'use strict';
// A note to the *user* (Claude Code's systemMessage, never added to the model's context) at session
// start, at most once a day per project, when this project pays tokens on every request for
// something it could easily stop paying for:
//   - a memory file (CLAUDE.md, AGENTS.md, …) over ~2,500 tokens: sent with every request;
//   - MCP servers no recent session here used: their tool definitions are sent with every request.
// TOKENARMY_NUDGE=0 turns it off; TOKENARMY_MEMORY_WARN sets the size limit.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { estimateTokens } = require('./tokens');
const stats = require('./stats');

const DAY = 864e5;
const FILES = ['CLAUDE.md', 'CLAUDE.local.md', '.claude/CLAUDE.md', 'AGENTS.md'];

function readJson(f) {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
}

function check(cwd, home = os.homedir()) {
  const limit = +(process.env.TOKENARMY_MEMORY_WARN || 2500);
  const lines = [];
  for (const rel of FILES) {
    let text;
    try {
      text = fs.readFileSync(path.join(cwd, rel), 'utf8');
    } catch {
      continue;
    }
    const t = estimateTokens(text);
    if (t <= limit) continue;
    const after = estimateTokens(require('./prompt').compress(text, 2));
    const cut = t - after;
    lines.push(`${rel} is ~${t.toLocaleString('en-US')} tokens and is sent with every request.${cut > t * 0.05 ? ` \`tokenarmy compress ${rel} --level 2\` trims ~${cut.toLocaleString('en-US')} without touching code or commands;` : ''} moving rarely needed sections into docs/ or a skill saves more.`);
  }
  try {
    const p = require('./mcpfix').plan(cwd, home);
    if (p.unused.length) lines.push(`${p.unused.length} MCP server${p.unused.length === 1 ? '' : 's'} unused in the last ${p.sessions} sessions here (${p.unused.map((s) => s.name).join(', ')}): their tool definitions are sent with every request. \`tokenarmy audit --fix\` switches them off for this project only.`);
  } catch {
    /* no transcripts or unreadable settings: nothing to say */
  }
  return lines;
}

// At most once a day per project. Returns the message, or null.
function sessionNudge(cwd, { now = Date.now(), home = os.homedir() } = {}) {
  if (process.env.TOKENARMY_NUDGE === '0' || !cwd) return null;
  const file = path.join(path.dirname(stats.FILE), 'nudge.json');
  const seen = readJson(file) || {};
  if (seen[cwd] && now - seen[cwd] < DAY) return null;
  const lines = check(cwd, home);
  seen[cwd] = now;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(seen));
  } catch {
    /* read-only home: still say it */
  }
  if (!lines.length) return null;
  return `TokenArmy: tokens this project pays on every request:\n${lines.map((l) => `  • ${l}`).join('\n')}\n  (Shown once a day; TOKENARMY_NUDGE=0 turns it off.)`;
}

module.exports = { sessionNudge, check };
