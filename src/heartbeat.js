'use strict';
// Hook heartbeat (~/.tokenarmy/heartbeat.json): every hook entry point records that it ran, per
// agent and event, with its last error. `tokenarmy doctor` reads it to tell "installed" apart from
// "actually firing": an agent can have the hook file and still never call it (hooks disabled, the
// workspace not trusted, a stale path after an upgrade).
//
// One small JSON object keyed "agent|event". Written with a temp file + rename so a crash or two
// hooks running at once can lose an update, never corrupt the file. Local only, like everything else.
const fs = require('fs');
const path = require('path');
const stats = require('./stats');

const FILE = path.join(path.dirname(stats.FILE), 'heartbeat.json');

function read() {
  try {
    const v = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

function write(all) {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    const tmp = `${FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(all));
    fs.renameSync(tmp, FILE);
  } catch {
    /* best-effort: a heartbeat must never break a hook */
  }
}

// Record one hook run. `error` (an Error or string) marks it failed.
function beat(agent, event, { error, project, script, now = Date.now() } = {}) {
  if (process.env.TOKENARMY_HEARTBEAT === '0') return;
  const key = `${agent || 'unknown'}|${event || 'unknown'}`;
  const all = read();
  const cur = all[key] || { agent: agent || 'unknown', event: event || 'unknown', count: 0, failures: 0 };
  cur.count += 1;
  cur.last = now;
  if (project) cur.project = project;
  // Which install ran it. Two different scripts for one agent+event = the hook runs twice.
  if (script) {
    const seen = { ...(cur.scripts && !Array.isArray(cur.scripts) ? cur.scripts : {}), [String(script).replace(/\\/g, '/')]: now };
    cur.scripts = Object.fromEntries(Object.entries(seen).sort((a, b) => b[1] - a[1]).slice(0, 4)); // path -> last run
  }
  if (error) {
    cur.failures += 1;
    cur.lastError = String((error && error.message) || error).split('\n')[0].slice(0, 200);
    cur.lastErrorAt = now;
  } else {
    cur.failures = 0; // consecutive failures
    cur.lastOk = now;
  }
  all[key] = cur;
  write(all);
}

// Rows for one agent (or all), newest first.
function rows(agent) {
  return Object.values(read())
    .filter((r) => !agent || r.agent === agent)
    .sort((a, b) => (b.last || 0) - (a.last || 0));
}

module.exports = { beat, read, rows, FILE };
