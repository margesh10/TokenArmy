'use strict';
// `tokenarmy doctor`: is TokenArmy installed, and is it actually running, for each agent?
//
// "Installed" comes from the agents' own hook files. "Running" comes from the heartbeat every hook
// writes (src/heartbeat.js). The gap between the two is the common failure: a hook file the agent
// never calls (hooks off, workspace not trusted, a new session not started yet) or one that points
// at a TokenArmy path that no longer exists after an upgrade or a move.
const fs = require('fs');
const os = require('os');
const path = require('path');
const heartbeat = require('./heartbeat');
const install = require('./install');
const stats = require('./stats');

const OURS = /tokenarmy|claude-posttooluse\.js|claude-lifecycle\.js|devin-pretooluse\.js/i;
const LABEL = { claude: 'Claude Code', copilot: 'GitHub Copilot', devin: 'Devin' };
const DAY = 864e5;

function readText(f) {
  try {
    return fs.readFileSync(f, 'utf8');
  } catch {
    return null;
  }
}

// Hook scripts a config file runs: `node "<abs path>.js"`. Plugin paths (${CLAUDE_PLUGIN_ROOT}) are
// resolved by Claude Code itself, so they are not checked here.
function scriptPaths(text) {
  const out = new Set();
  for (const m of text.matchAll(/node\s+\\?"([^"\\]+\.js)\\?"/g)) if (!m[1].includes('${')) out.add(m[1]);
  return [...out];
}

function found(file, scope, extra = {}) {
  const text = readText(file);
  if (text == null || !OURS.test(text)) return null;
  const missing = scriptPaths(text).filter((p) => !fs.existsSync(p));
  return { file, scope, missing, ...extra(text) };
}

function claudeInstalls(cwd, home) {
  const list = [];
  const extra = () => ({});
  for (const [file, scope] of [
    [path.join(cwd, '.claude', 'settings.json'), 'project'],
    [path.join(cwd, '.claude', 'settings.local.json'), 'project (local)'],
    [path.join(home, '.claude', 'settings.json'), 'global'],
  ]) {
    const text = readText(file);
    if (text == null) continue;
    if (/claude-(posttooluse|lifecycle)\.js/.test(text)) list.push(found(file, scope, extra));
    // Plugin enabled in this settings file ("enabledPlugins": {"tokenarmy@…": true}).
    try {
      const s = JSON.parse(text);
      if (s && s.enabledPlugins && Object.entries(s.enabledPlugins).some(([k, v]) => /^tokenarmy@/i.test(k) && v)) list.push({ file, scope: `plugin (${scope})`, missing: [], plugin: true });
    } catch {
      /* not JSON */
    }
  }
  // Plugin registry, when the plugin is installed but enabled elsewhere.
  if (!list.some((i) => i.plugin)) {
    const reg = path.join(home, '.claude', 'plugins', 'installed_plugins.json');
    const t = readText(reg);
    if (t && /"tokenarmy@/i.test(t)) list.push({ file: reg, scope: 'plugin', missing: [], plugin: true });
  }
  return list.filter(Boolean);
}

function copilotInstalls(cwd) {
  return [
    found(install.copilotFile({ global: false, cwd }), 'project', () => ({})),
    found(install.copilotFile({ global: true }), 'global', () => ({})),
  ].filter(Boolean);
}

function devinInstalls(cwd) {
  const extra = (t) => ({ wrap: /devin-pretooluse\.js/.test(t) });
  return [found(install.devinFile({ global: false, cwd }), 'project', extra), found(install.devinFile({ global: true }), 'global', extra)].filter(Boolean);
}

// Two different hook scripts both ran for the same agent+event within a day: the hook runs twice
// (typically the Claude Code plugin plus `tokenarmy init`).
function doubled(rows) {
  for (const r of rows) {
    const s = Object.entries(r.scripts && !Array.isArray(r.scripts) ? r.scripts : {});
    if (s.length > 1 && Math.abs(s[0][1] - s[1][1]) < DAY) return { event: r.event, scripts: s.slice(0, 2).map((x) => x[0]) };
  }
  return null;
}

const NEVER_FIRED = {
  claude: 'Start a new Claude Code session here (hooks load at session start) and run any shell command. `/hooks` in Claude Code lists what it loaded.',
  copilot: 'Open a new agent session (VS Code agent mode or Copilot CLI) in this folder and run a terminal command. If it still never fires, check that hooks are enabled for your Copilot version and not turned off by your organisation.',
  devin: 'Start a new Devin session in this folder and run a shell command.',
};

function check({ cwd = process.cwd(), home = os.homedir(), now = Date.now() } = {}) {
  const installs = { claude: claudeInstalls(cwd, home), copilot: copilotInstalls(cwd), devin: devinInstalls(cwd) };
  // Copilot and Devin also read .claude/settings.json, so a Claude-format install covers them too.
  const claudeFile = installs.claude.find((i) => !i.plugin);
  const agents = [];
  for (const agent of ['claude', 'copilot', 'devin']) {
    const own = installs[agent];
    const viaClaude = agent !== 'claude' && !own.length && claudeFile ? [{ file: claudeFile.file, scope: 'via .claude/settings.json', missing: [] }] : [];
    const inst = [...own, ...viaClaude];
    const beats = heartbeat.rows(agent);
    const problems = [];
    const tips = [];
    for (const i of inst) for (const m of i.missing) problems.push(`${i.file} runs ${m}, which no longer exists. Run \`${i.scope === 'global' ? 'tokenarmy setup' : `tokenarmy init${agent === 'claude' ? '' : ` --agent ${agent}`}`}\` again.`);
    const failing = beats.filter((b) => b.failures > 0);
    for (const b of failing) problems.push(`${b.event} failed its last ${b.failures} run${b.failures === 1 ? '' : 's'}: ${b.lastError || 'unknown error'}`);
    const dbl = doubled(beats);
    if (dbl) problems.push(`${dbl.event} runs twice, from ${dbl.scripts.join(' and ')}. Keep one: the Claude Code plugin or \`tokenarmy init\`, not both.`);
    const plugin = inst.some((i) => i.plugin);
    if (agent === 'claude' && plugin && inst.some((i) => !i.plugin)) tips.push('Both the plugin and a settings.json install are present; every hook may run twice.');
    if (agent === 'claude' && inst.some((i) => !i.plugin) && !inst.some((i) => /claude-pretooluse\.js/.test(readText(i.file) || ''))) tips.push('Failing test runs and builds reach Claude in full. `tokenarmy setup --wrap` shortens them too (your permission rules still apply).');
    if (agent === 'devin' && inst.length && !inst.some((i) => i.wrap)) tips.push('Without --wrap Devin gets the brief, facts and loop guard, but command output is not shrunk. `tokenarmy init --agent devin --wrap` adds that.');
    let status;
    if (failing.length || inst.some((i) => i.missing.length)) status = 'failing';
    else if (dbl) status = 'runs twice';
    else if (beats.length) status = now - beats[0].last > 14 * DAY ? 'idle' : 'working';
    else if (inst.length) status = 'never fired';
    else status = 'not installed';
    if (status === 'never fired') tips.push(NEVER_FIRED[agent]);
    if (status === 'idle') tips.push('Hooks ran before but not in the last 14 days. If you used this agent since, start a new session and check again.');
    if (status === 'not installed') tips.push(`Install: \`tokenarmy setup${agent === 'claude' ? '' : ` --agent ${agent}`}\` (every project on this machine).`);
    agents.push({ agent, label: LABEL[agent], status, installs: inst, beats, problems, tips });
  }
  const general = [];
  const major = +process.versions.node.split('.')[0];
  if (major < 18) general.push(`Node ${process.versions.node} is too old; TokenArmy needs Node 18 or newer.`);
  if (process.env.TOKENARMY_OFF === '1') general.push('TOKENARMY_OFF=1 is set in this shell: every hook started from it does nothing.');
  const dir = path.dirname(stats.FILE);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
  } catch {
    general.push(`${dir} is not writable: no raw copies, ledger or heartbeat can be saved.`);
  }
  let raw = { count: 0, bytes: 0 };
  try {
    const rd = path.join(dir, 'raw');
    for (const f of fs.readdirSync(rd)) if (f.endsWith('.log')) (raw.count++, (raw.bytes += fs.statSync(path.join(rd, f)).size));
  } catch {
    /* none yet */
  }
  const problems = agents.reduce((n, a) => n + a.problems.length, 0) + general.length;
  return { agents, general, home: dir, raw, problems };
}

function ago(ms) {
  if (ms < 60e3) return 'just now';
  if (ms < 3600e3) return `${Math.round(ms / 60e3)} min ago`;
  if (ms < DAY) return `${Math.round(ms / 3600e3)} h ago`;
  return `${Math.round(ms / DAY)} d ago`;
}

const MARK = { working: '✓', 'runs twice': '!', idle: '·', 'never fired': '!', failing: '✗', 'not installed': '–' };

function render(r, now = Date.now()) {
  const out = ['TokenArmy doctor', ''];
  for (const a of r.agents) {
    out.push(`${MARK[a.status]} ${a.label}: ${a.status}`);
    for (const i of a.installs) out.push(`    installed  ${i.scope}: ${i.file}${i.wrap ? ' (wrap on)' : ''}`);
    for (const b of a.beats) out.push(`    ran        ${b.event.padEnd(14)} ${ago(now - b.last).padEnd(12)} ${b.count}×${b.failures ? `, last error: ${b.lastError}` : ''}`);
    for (const p of a.problems) out.push(`    problem    ${p}`);
    for (const t of a.tips) out.push(`    tip        ${t}`);
    out.push('');
  }
  for (const g of r.general) out.push(`✗ ${g}`);
  out.push(`Data: ${r.home} (${r.raw.count} raw log${r.raw.count === 1 ? '' : 's'}, ${(r.raw.bytes / 1048576).toFixed(1)} MB)`);
  out.push(r.problems ? `${r.problems} problem${r.problems === 1 ? '' : 's'} found.` : 'No problems found.');
  return out.join('\n');
}

module.exports = { check, render, scriptPaths, claudeInstalls };
