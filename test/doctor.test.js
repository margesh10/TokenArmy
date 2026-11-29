'use strict';
// `tokenarmy doctor` (install + heartbeat per agent) and `tokenarmy expand` views.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const CLI = path.join(ROOT, 'bin', 'tokenarmy.js');

// A throwaway machine: HOME, TOKENARMY_HOME and a project folder.
function machine() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ta-doc-'));
  const home = path.join(base, 'home');
  const proj = path.join(base, 'proj');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(proj, { recursive: true });
  const env = { ...process.env, HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'AppData'), COPILOT_HOME: path.join(home, '.copilot'), TOKENARMY_HOME: path.join(home, '.tokenarmy'), TOKENARMY_OFF: '' };
  const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: proj, env, encoding: 'utf8' });
  const hook = (file, payload, args = []) => {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'hooks', file), ...args], { cwd: proj, env, encoding: 'utf8', input: JSON.stringify(payload) });
    assert.strictEqual(r.status, 0, r.stderr);
    return r;
  };
  const doctor = () => JSON.parse(cli('doctor', '--json').stdout);
  const node = (code) => spawnSync(process.execPath, ['-e', code], { cwd: ROOT, env, encoding: 'utf8' });
  return { home, proj, env, cli, hook, doctor, node };
}
const status = (r, agent) => r.agents.find((a) => a.agent === agent).status;
const noisy = Array.from({ length: 300 }, (_, i) => `  ✓ test number ${i} passes (2 ms)`).join('\n') + '\n  ● suite › breaks\n    Error: boom\nTests: 1 failed, 300 passed';

test('doctor: not installed, then never fired, then working, per agent', () => {
  const m = machine();
  let r = m.doctor();
  for (const a of ['claude', 'copilot', 'devin']) assert.strictEqual(status(r, a), 'not installed');
  assert.strictEqual(r.problems, 0);

  m.cli('init');
  m.cli('init', '--agent', 'copilot');
  m.cli('init', '--agent', 'devin');
  r = m.doctor();
  for (const a of ['claude', 'copilot', 'devin']) assert.strictEqual(status(r, a), 'never fired', a);
  assert.ok(r.agents.find((a) => a.agent === 'devin').tips.some((t) => /--wrap/.test(t)), 'Devin without --wrap gets a tip');

  m.hook('claude-posttooluse.js', { session_id: 'c1', cwd: m.proj, tool_name: 'Bash', tool_input: { command: 'npm test' }, tool_response: { stdout: noisy, stderr: '' } });
  m.hook('claude-posttooluse.js', { sessionId: 'p1', cwd: m.proj, toolName: 'bash', toolArgs: { command: 'npm test' }, toolResult: { resultType: 'success', textResultForLlm: noisy } }, ['--agent', 'copilot']);
  m.hook('claude-lifecycle.js', { session_id: 'd1', cwd: m.proj, hook_event_name: 'SessionStart', source: 'startup' }, ['--agent', 'devin']);
  r = m.doctor();
  for (const a of ['claude', 'copilot', 'devin']) assert.strictEqual(status(r, a), 'working', a);
  const cp = r.agents.find((a) => a.agent === 'copilot').beats[0];
  assert.strictEqual(cp.event, 'PostToolUse');
  assert.strictEqual(cp.count, 1);
  assert.strictEqual(m.cli('doctor').status, 0);
});

test('doctor: Copilot and Devin are covered by a .claude/settings.json install', () => {
  const m = machine();
  m.cli('init');
  const r = m.doctor();
  const cp = r.agents.find((a) => a.agent === 'copilot');
  assert.strictEqual(cp.status, 'never fired');
  assert.match(cp.installs[0].scope, /via \.claude\/settings\.json/);
});

test('doctor: a hook file pointing at a TokenArmy path that no longer exists is a problem', () => {
  const m = machine();
  m.cli('init', '--agent', 'copilot');
  const f = path.join(m.proj, '.github', 'hooks', 'tokenarmy.json');
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').split(path.join(ROOT, 'hooks').replace(/\\/g, '/')).join('/gone/tokenarmy/hooks'));
  const r = m.doctor();
  assert.strictEqual(status(r, 'copilot'), 'failing');
  assert.match(r.agents.find((a) => a.agent === 'copilot').problems[0], /no longer exists.*init --agent copilot/);
  assert.strictEqual(m.cli('doctor').status, 1);
});

test('doctor: consecutive hook failures and a hook running from two installs', () => {
  const m = machine();
  m.node(`const hb = require('./src/heartbeat');
    hb.beat('devin', 'PreToolUse', { error: new Error('boom happened') });
    hb.beat('devin', 'PreToolUse', { error: 'boom again' });
    hb.beat('claude', 'PostToolUse', { script: '/a/plugin/hooks/claude-posttooluse.js' });
    hb.beat('claude', 'PostToolUse', { script: '/b/npm/hooks/claude-posttooluse.js' });`);
  let r = m.doctor();
  const dv = r.agents.find((a) => a.agent === 'devin');
  assert.strictEqual(dv.status, 'failing');
  assert.match(dv.problems[0], /failed its last 2 runs: boom again/);
  assert.strictEqual(status(r, 'claude'), 'runs twice');
  // A success resets the consecutive-failure count.
  m.node(`require('./src/heartbeat').beat('devin', 'PreToolUse')`);
  r = m.doctor();
  assert.notStrictEqual(status(r, 'devin'), 'failing');
});

test('heartbeat: TOKENARMY_OFF=1 hooks leave no heartbeat; TOKENARMY_HEARTBEAT=0 turns it off', () => {
  const m = machine();
  const hbFile = path.join(m.env.TOKENARMY_HOME, 'heartbeat.json');
  spawnSync(process.execPath, [path.join(ROOT, 'hooks', 'claude-posttooluse.js')], { env: { ...m.env, TOKENARMY_OFF: '1' }, input: JSON.stringify({ session_id: 'x', tool_name: 'Bash', tool_input: { command: 'ls' }, tool_response: { stdout: 'a', stderr: '' } }), encoding: 'utf8' });
  assert.ok(!fs.existsSync(hbFile));
  spawnSync(process.execPath, [path.join(ROOT, 'hooks', 'claude-posttooluse.js')], { env: { ...m.env, TOKENARMY_HEARTBEAT: '0' }, input: JSON.stringify({ session_id: 'x', tool_name: 'Bash', tool_input: { command: 'ls' }, tool_response: { stdout: 'a', stderr: '' } }), encoding: 'utf8' });
  assert.ok(!fs.existsSync(hbFile));
});

// ---------------------------------------------------------------- expand
function withLog() {
  const m = machine();
  m.hook('claude-posttooluse.js', { session_id: 'c1', cwd: m.proj, tool_name: 'Bash', tool_input: { command: 'npm test' }, tool_response: { stdout: noisy, stderr: '' } });
  return m;
}

test('expand --errors / --grep / --lines return numbered slices, not the whole log', () => {
  const m = withLog();
  const full = m.cli('expand').stdout;
  const err = m.cli('expand', '--errors', '--context', '0').stdout;
  assert.match(err, /error and failure lines: \d+ matching lines/);
  assert.match(err, /\d+: +Error: boom/);
  assert.ok(!/test number 5 passes/.test(err));
  assert.ok(err.length < full.length / 10);

  const g = m.cli('expand', '--grep', 'number 15[0-2] ', '--context', '0').stdout.trim().split('\n');
  assert.strictEqual(g.length, 4); // header + 3 hits
  assert.match(g[1], /^\s*\d+: +✓ test number 150 passes/);

  const l = m.cli('expand', '--lines', '3-5').stdout.trim().split('\n');
  assert.strictEqual(l.length, 4);
  assert.match(l[1], /^\s*3: /);

  const ctx = m.cli('expand', '--grep', 'number 100 ', '--context', '1').stdout.trim().split('\n');
  assert.strictEqual(ctx.length, 4); // header + hit + 1 line either side
  assert.match(m.cli('expand', '--grep', 'zzz-nothing').stdout, /\(no match\)/);
  assert.strictEqual(m.cli('expand', '--grep', '(').status, 1);
});

test('expand: long views stop at a cap and say how to narrow; --list shows every log', () => {
  const m = withLog();
  const out = m.cli('expand', '--grep', 'passes').stdout;
  assert.match(out, /stopped at 200 lines/);
  m.hook('claude-posttooluse.js', { session_id: 'c1', cwd: m.proj, tool_name: 'Bash', tool_input: { command: 'npx jest' }, tool_response: { stdout: noisy, stderr: '' } });
  const list = m.cli('expand', '--list').stdout.trim().split('\n');
  assert.strictEqual(list.length, 2);
  assert.match(list[0], /npx jest/);
  assert.strictEqual(m.cli('expand', '--list', '1').stdout.trim().split('\n').length, 1);
  assert.strictEqual(m.cli('expand', 'no-such-id').status, 1);
});

test('learn: `tokenarmy expand …` run by the agent counts as opening the raw log; --list does not', () => {
  const m = withLog();
  const r = m.node(`const l = require('./src/learn');
    console.log(JSON.stringify([
      l.expandTarget('Bash', { command: 'tokenarmy expand --grep Error' }),
      l.expandTarget('Bash', { command: 'node "/x/bin/tokenarmy.js" expand --errors' }),
      l.expandTarget('Bash', { command: 'tokenarmy expand --list' }),
      l.expandTarget('Bash', { command: 'npm test' }),
    ]));`);
  assert.deepStrictEqual(JSON.parse(r.stdout), ['npm test', 'npm test', null, null]);
});
