'use strict';
// `tokenarmy setup`: one command, every agent on this machine, every project, every prompt.
//
// Finds which coding agents are installed (Claude Code, GitHub Copilot, Devin) and installs
// TokenArmy's hooks for each in the agent's *user* configuration, so it runs in every session in
// every folder without anything per project. Safe to run again (it replaces its own entries and
// keeps everything else), and `tokenarmy uninstall` takes it all back out.
//
// `setup --team` is for a repository: it writes only plugin settings to the project's
// .claude/settings.json (no machine paths), so it can be committed and every teammate who opens
// the repository in Claude Code gets the TokenArmy plugin.
const fs = require('fs');
const os = require('os');
const path = require('path');
const install = require('./install');

const MARKETPLACE = 'tokenarmy';
const PLUGIN_KEY = `tokenarmy@${MARKETPLACE}`;
const REPO = 'margesh10/TokenArmy';
const OURS = /tokenarmy|claude-posttooluse\.js|claude-lifecycle\.js|devin-pretooluse\.js/i;

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file)) fs.copyFileSync(file, file + '.bak');
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
}

// Is an executable on PATH? (PATHEXT on Windows.)
function onPath(name, env = process.env) {
  const exts = process.platform === 'win32' ? (env.PATHEXT || '.EXE;.CMD;.BAT').split(';') : [''];
  for (const dir of String(env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    for (const e of exts) {
      try {
        if (fs.statSync(path.join(dir, name + e)).isFile()) return true;
      } catch {
        /* not here */
      }
    }
  }
  return false;
}

function devinDir(home) {
  return process.platform === 'win32' ? path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'devin') : path.join(home, '.config', 'devin');
}

// Which agents does this machine have? Each answer says why, so setup can tell the user.
function detect({ home = os.homedir(), env = process.env } = {}) {
  const has = (p) => fs.existsSync(p);
  const why = (pairs) => (pairs.find(([ok]) => ok) || [false, ''])[1];
  const claude = why([
    [has(path.join(home, '.claude')), '~/.claude exists'],
    [onPath('claude', env), '`claude` is on PATH'],
  ]);
  const copilot = why([
    [has(path.join(env.COPILOT_HOME || path.join(home, '.copilot'))), '~/.copilot exists'],
    [onPath('copilot', env), '`copilot` is on PATH'],
    [has(path.join(home, '.vscode')) || onPath('code', env), 'VS Code is installed'],
  ]);
  const devin = why([
    [has(devinDir(home)), 'Devin config exists'],
    [onPath('devin', env), '`devin` is on PATH'],
  ]);
  return { claude, copilot, devin };
}

// Is the Claude Code plugin installed for this user? Then hooks in settings.json would run twice.
function claudePluginInstalled(home) {
  try {
    return /"tokenarmy@/i.test(fs.readFileSync(path.join(home, '.claude', 'plugins', 'installed_plugins.json'), 'utf8'));
  } catch {
    return false;
  }
}

function setup({ home = os.homedir(), env = process.env, agents, wrap = process.platform !== 'win32', claudeWrap = false, statusline = true } = {}) {
  const found = detect({ home, env });
  const wanted = agents && agents.length ? agents : ['claude', 'copilot', 'devin'].filter((a) => found[a]);
  // No agent found at all: Claude Code is the default (its config folder is created on first run).
  if (!wanted.length) wanted.push('claude');
  const done = [];
  for (const a of wanted) {
    if (a === 'claude') {
      const plugin = claudePluginInstalled(home);
      const r = install.installClaude({ base: path.join(home, '.claude'), hooks: !plugin, statusline, wrap: claudeWrap && !plugin });
      done.push({ agent: 'claude', label: 'Claude Code', file: r.file, reason: found.claude || 'default', notes: [plugin ? 'The TokenArmy plugin is installed, so only the status line was added (hooks come from the plugin).' : '', ...r.notes].filter(Boolean) });
    } else if (a === 'copilot') {
      const r = install.installCopilot({ global: true });
      done.push({ agent: 'copilot', label: 'GitHub Copilot', file: r.file, reason: found.copilot || 'asked for', notes: r.notes });
    } else if (a === 'devin') {
      const r = install.installDevin({ global: true, wrap });
      done.push({ agent: 'devin', label: 'Devin', file: r.file, reason: found.devin || 'asked for', notes: r.notes });
    } else throw new Error(`unknown agent "${a}" (use claude, copilot or devin)`);
  }
  const skipped = ['claude', 'copilot', 'devin'].filter((a) => !wanted.includes(a));
  return { done, skipped };
}

// Remove every TokenArmy entry this machine's agents have (user configuration and, when given,
// one project's). Everything else in those files is kept.
function uninstall({ home = os.homedir(), cwd = null } = {}) {
  const removed = [];
  const stripHooks = (hooks) => {
    if (!hooks || typeof hooks !== 'object') return { hooks, n: 0 };
    let n = 0;
    const out = {};
    for (const [event, entries] of Object.entries(hooks)) {
      const kept = Array.isArray(entries) ? entries.filter((e) => !OURS.test(JSON.stringify(e))) : entries;
      if (Array.isArray(entries)) n += entries.length - kept.length;
      if (!Array.isArray(kept) || kept.length) out[event] = kept;
    }
    return { hooks: out, n };
  };
  const claudeFiles = [path.join(home, '.claude', 'settings.json')];
  if (cwd) claudeFiles.push(path.join(cwd, '.claude', 'settings.json'), path.join(cwd, '.claude', 'settings.local.json'));
  for (const file of claudeFiles) {
    const s = readJson(file);
    if (!s) continue;
    const { hooks, n } = stripHooks(s.hooks);
    let changed = n > 0;
    if (changed) s.hooks = hooks;
    if (s.hooks && !Object.keys(s.hooks).length) delete s.hooks;
    if (s.statusLine && OURS.test(JSON.stringify(s.statusLine))) {
      delete s.statusLine;
      changed = true;
    }
    if (s.permissions && Array.isArray(s.permissions.allow)) {
      const kept = s.permissions.allow.filter((r) => !/tokenarmy\.js" pipe:\*|^Bash\(set -o pipefail\)$/.test(r));
      if (kept.length !== s.permissions.allow.length) {
        changed = true;
        if (kept.length) s.permissions.allow = kept;
        else delete s.permissions.allow;
        if (!Object.keys(s.permissions).length) delete s.permissions;
      }
    }
    if (changed) {
      writeJson(file, s);
      removed.push(file);
    }
  }
  const copilotFiles = [install.copilotFile({ global: true })];
  if (cwd) copilotFiles.push(install.copilotFile({ global: false, cwd }));
  for (const f of copilotFiles) {
    if (fs.existsSync(f) && OURS.test(fs.readFileSync(f, 'utf8'))) {
      fs.unlinkSync(f);
      removed.push(f);
    }
  }
  const devinFiles = [[install.devinFile({ global: true }), true]];
  if (cwd) devinFiles.push([install.devinFile({ global: false, cwd }), false]);
  for (const [f, global] of devinFiles) {
    const s = readJson(f);
    if (!s) continue;
    const { hooks, n } = stripHooks(global ? s.hooks : s);
    if (!n) continue;
    writeJson(f, global ? { ...s, hooks } : hooks);
    removed.push(f);
  }
  return { removed };
}

// The two keys that make Claude Code install the plugin for everyone who opens the repository.
// No machine paths, so the file can be committed.
function teamSettings() {
  return {
    extraKnownMarketplaces: { [MARKETPLACE]: { source: { source: 'github', repo: REPO } } },
    enabledPlugins: { [PLUGIN_KEY]: true },
  };
}

function setupTeam({ cwd = process.cwd() } = {}) {
  const file = path.join(cwd, '.claude', 'settings.json');
  const s = readJson(file) || {};
  const t = teamSettings();
  s.extraKnownMarketplaces = { ...(s.extraKnownMarketplaces || {}), ...t.extraKnownMarketplaces };
  s.enabledPlugins = { ...(s.enabledPlugins || {}), ...t.enabledPlugins };
  // Hooks with this machine's absolute paths would break on every other machine (and run twice
  // next to the plugin): take them out of the shared file.
  let moved = 0;
  if (s.hooks) {
    for (const [event, entries] of Object.entries(s.hooks)) {
      if (!Array.isArray(entries)) continue;
      const kept = entries.filter((e) => !OURS.test(JSON.stringify(e)));
      moved += entries.length - kept.length;
      if (kept.length) s.hooks[event] = kept;
      else delete s.hooks[event];
    }
    if (!Object.keys(s.hooks).length) delete s.hooks;
  }
  if (s.statusLine && OURS.test(JSON.stringify(s.statusLine))) {
    delete s.statusLine;
    moved++;
  }
  writeJson(file, s);
  return { file, moved };
}

// For an organisation owner: the same keys as managed settings reach every member's Claude Code.
function managedSnippet() {
  return JSON.stringify(teamSettings(), null, 2);
}

module.exports = { detect, setup, uninstall, setupTeam, teamSettings, managedSnippet, onPath, PLUGIN_KEY };
