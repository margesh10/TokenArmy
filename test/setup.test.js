'use strict';
// One-step setup for every agent, uninstall, and the commit-safe team settings.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const CLI = path.join(ROOT, 'bin', 'tokenarmy.js');
const fresh = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ta-setup-'));
const json = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
function cli(args, { home, cwd = home, env = {} }) {
  const r = spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    encoding: 'utf8',
    // An empty PATH apart from node's folder, so agents installed on the test machine don't count.
    env: { ...process.env, HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'AppData'), COPILOT_HOME: '', PATH: path.dirname(process.execPath), TOKENARMY_HOME: path.join(home, '.tokenarmy'), ...env },
  });
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  return r.stdout;
}
const devinConfig = (home) => (process.platform === 'win32' ? path.join(home, 'AppData', 'devin', 'config.json') : path.join(home, '.config', 'devin', 'config.json'));

test('setup: installs for every agent it finds, in user settings, keeping what was there', () => {
  const home = fresh();
  fs.mkdirSync(path.join(home, '.claude'));
  fs.mkdirSync(path.join(home, '.copilot'));
  fs.mkdirSync(path.dirname(devinConfig(home)), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({ model: 'opus', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo bye' }] }] } }));
  fs.writeFileSync(devinConfig(home), JSON.stringify({ theme: 'dark' }));
  const out = cli(['setup'], { home });
  assert.match(out, /Claude Code/);
  assert.match(out, /GitHub Copilot/);
  assert.match(out, /Devin/);
  const s = json(path.join(home, '.claude', 'settings.json'));
  assert.strictEqual(s.model, 'opus');
  assert.strictEqual(s.hooks.Stop[0].hooks[0].command, 'echo bye', 'other hooks kept');
  assert.match(JSON.stringify(s.hooks.PostToolUse), /claude-posttooluse\.js/);
  assert.match(s.statusLine.command, /tokenarmy\.js" statusline/);
  assert.ok(fs.existsSync(path.join(home, '.copilot', 'hooks', 'tokenarmy.json')));
  const d = json(devinConfig(home));
  assert.strictEqual(d.theme, 'dark');
  assert.match(JSON.stringify(d.hooks.PostToolUse), /claude-posttooluse\.js/);
  assert.strictEqual(!!d.hooks.PreToolUse, process.platform !== 'win32', 'Devin output shrinking (--wrap) on by default where it works');

  // Running it again changes nothing but replaces its own entries.
  cli(['setup'], { home });
  const again = json(path.join(home, '.claude', 'settings.json'));
  assert.strictEqual(again.hooks.PostToolUse.length, 1, 'no duplicate hooks after a second run');
});

test('setup: with no agent found, Claude Code is set up; --agent picks exactly which', () => {
  const home = fresh();
  assert.match(cli(['setup'], { home }), /Not found: GitHub Copilot, Devin/);
  assert.ok(fs.existsSync(path.join(home, '.claude', 'settings.json')));
  const h2 = fresh();
  cli(['setup', '--agent', 'copilot', '--no-statusline'], { home: h2 });
  assert.ok(fs.existsSync(path.join(h2, '.copilot', 'hooks', 'tokenarmy.json')));
  assert.ok(!fs.existsSync(path.join(h2, '.claude', 'settings.json')));
});

test('setup: a custom status line and an installed plugin are respected', () => {
  const home = fresh();
  fs.mkdirSync(path.join(home, '.claude', 'plugins'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: 'my-line' } }));
  fs.writeFileSync(path.join(home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'tokenarmy@tokenarmy': [{}] } }));
  const out = cli(['setup'], { home });
  const s = json(path.join(home, '.claude', 'settings.json'));
  assert.strictEqual(s.statusLine.command, 'my-line');
  assert.ok(!s.hooks || !s.hooks.PostToolUse, 'hooks come from the plugin, never twice');
  assert.match(out, /plugin is installed/);
});

test('uninstall: removes every TokenArmy entry and nothing else', () => {
  const home = fresh();
  fs.mkdirSync(path.join(home, '.copilot'));
  fs.mkdirSync(path.join(home, '.claude'));
  fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({ model: 'opus', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo bye' }] }] } }));
  cli(['setup'], { home });
  const out = cli(['uninstall'], { home });
  assert.match(out, /Removed TokenArmy from/);
  const s = json(path.join(home, '.claude', 'settings.json'));
  assert.deepStrictEqual(s, { model: 'opus', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo bye' }] }] } });
  assert.ok(!fs.existsSync(path.join(home, '.copilot', 'hooks', 'tokenarmy.json')));
  assert.match(cli(['uninstall'], { home }), /Nothing to remove/);
});

test('setup --team: commit-safe plugin settings, machine paths taken out', () => {
  const home = fresh();
  const repo = fresh();
  cli(['init'], { home, cwd: repo }); // a project install with this machine's absolute paths
  fs.writeFileSync(path.join(repo, '.claude', 'settings.json'), JSON.stringify({ ...json(path.join(repo, '.claude', 'settings.json')), permissions: { deny: ['Read(./dist/**)'] } }));
  const out = cli(['setup', '--team'], { home, cwd: repo });
  const s = json(path.join(repo, '.claude', 'settings.json'));
  assert.deepStrictEqual(s.extraKnownMarketplaces, { tokenarmy: { source: { source: 'github', repo: 'margesh10/TokenArmy' } } });
  assert.deepStrictEqual(s.enabledPlugins, { 'tokenarmy@tokenarmy': true });
  assert.deepStrictEqual(s.permissions, { deny: ['Read(./dist/**)'] }, 'other project settings kept');
  assert.ok(!s.hooks, 'no machine-specific hooks left in the shared file');
  assert.ok(!JSON.stringify(s).includes(ROOT.replace(/\\/g, '/')), 'no absolute paths');
  assert.match(out, /Managed settings/);
  // The marketplace name and plugin name match what the repository publishes.
  const mk = json(path.join(ROOT, '.claude-plugin', 'marketplace.json'));
  assert.strictEqual(mk.name, 'tokenarmy');
  assert.ok(mk.plugins.some((p) => p.name === 'tokenarmy' && p.source === './'), 'relative source: installs from repository settings alone');
});

test('versions agree across package.json and the plugin manifests', () => {
  const v = json(path.join(ROOT, 'package.json')).version;
  assert.strictEqual(json(path.join(ROOT, '.claude-plugin', 'plugin.json')).version, v);
  assert.strictEqual(json(path.join(ROOT, '.claude-plugin', 'marketplace.json')).plugins[0].version, v);
});
