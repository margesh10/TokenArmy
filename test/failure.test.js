'use strict';
// Claude Code reports a command that exited non-zero only as PostToolUseFailure, with the text the
// model saw in `error` and no tool_response (payload shape as documented for Claude Code 2.1.x:
// {tool_name, tool_input, tool_use_id, error, is_interrupt, duration_ms}). It ignores
// updatedToolOutput there, so TokenArmy can't shorten it, but the loop guard, facts and the brief
// must still see the failure.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const fresh = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ta-fail-'));
function run(file, input, home, env = {}) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'hooks', file)], { input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, TOKENARMY_OFF: '', TOKENARMY_HOME: home, ...env } });
  assert.strictEqual(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout) : null;
}
const failed = (sid, cwd, command, error) => ({ session_id: sid, cwd, hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command }, tool_use_id: 'toolu_1', error, is_interrupt: false, duration_ms: 812 });
const ok = (sid, cwd, command, stdout) => ({ session_id: sid, cwd, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command }, tool_response: { stdout, stderr: '', interrupted: false, isImage: false } });
const start = (sid, cwd) => ({ session_id: sid, cwd, hook_event_name: 'SessionStart', source: 'startup' });
const jestFail = (n) => `Exit code 1\nFAIL src/checkout/total.test.ts\n  ● checkout › total › applies discount before tax\n    Expected: 107.1\n    Received: 108.0\nTests: 1 failed, ${n} passed, ${n + 1} total`;

test('failure: the loop guard sees repeated failures and answers on PostToolUseFailure', () => {
  const home = fresh();
  const cwd = fresh();
  assert.strictEqual(run('claude-posttooluse.js', failed('s', cwd, 'npm test', jestFail(240)), home), null);
  assert.strictEqual(run('claude-posttooluse.js', failed('s', cwd, 'npm test', jestFail(240)), home), null);
  const out = run('claude-posttooluse.js', failed('s', cwd, 'npm test', jestFail(240)), home);
  assert.strictEqual(out.hookSpecificOutput.hookEventName, 'PostToolUseFailure', 'Claude Code drops an answer that names another event');
  assert.match(out.hookSpecificOutput.additionalContext, /`npm test` has failed 3 times in a row/);
  // The signature is the real error line, not the "Exit code 1" header.
  assert.match(out.hookSpecificOutput.additionalContext, /FAIL src\/checkout\/total\.test\.ts/);
  assert.ok(!('updatedToolOutput' in out.hookSpecificOutput), 'never tries to replace a failed call');
});

test('failure: different errors behind the same exit code are not a loop', () => {
  const home = fresh();
  const cwd = fresh();
  for (const e of ['Exit code 1\nError: cannot find module ./a', 'Exit code 1\nTypeError: x is undefined', 'Exit code 1\nFAIL test/b.test.js']) {
    assert.strictEqual(run('claude-posttooluse.js', failed('s', cwd, 'npm test', e), home), null);
  }
});

test('failure: a bare exit code with no error text still counts as a failure', () => {
  const home = fresh();
  const cwd = fresh();
  let out;
  for (let i = 0; i < 3; i++) out = run('claude-posttooluse.js', failed('s', cwd, 'make check', 'Exit code 2\n'), home);
  assert.match(out.hookSpecificOutput.additionalContext, /`make check` has failed 3 times.*exit code 2/);
});

test('failure: "command not found" (exit 127) teaches a fact, as it does in a real session', () => {
  const home = fresh();
  const cwd = fresh();
  for (const sid of ['s1', 's2']) {
    run('claude-posttooluse.js', failed(sid, cwd, 'pytest -q', 'Exit code 127\nbash: pytest: command not found'), home);
    run('claude-posttooluse.js', ok(sid, cwd, 'python -m pytest -q', '3 passed in 0.12s'), home);
  }
  const ctx = run('claude-lifecycle.js', start('s3', cwd), home).hookSpecificOutput.additionalContext;
  assert.match(ctx, /`pytest` fails here \(command not found\); `python -m pytest` works\./);
});

test('failure: a check still failing at the end of sessions reaches the brief', () => {
  const home = fresh();
  const cwd = fresh();
  for (const sid of ['a', 'b', 'c']) run('claude-posttooluse.js', failed(sid, cwd, 'npm run lint', "Exit code 1\nsrc/a.ts:3:1 error 'x' is unused"), home);
  const ctx = run('claude-lifecycle.js', start('d', cwd), home).hookSpecificOutput.additionalContext;
  assert.match(ctx, /Still failing at the end of earlier sessions: `npm run lint`/);
});

test('failure: opt-outs, other tools, and the heartbeat event name', () => {
  const home = fresh();
  const cwd = fresh();
  const many = (cmd) => {
    let out;
    for (let i = 0; i < 3; i++) out = run('claude-posttooluse.js', failed('s', cwd, cmd, jestFail(10)), home);
    return out;
  };
  assert.strictEqual(many('npm test # raw'), null, '# raw opts out');
  assert.strictEqual(run('claude-posttooluse.js', { ...failed('s', cwd, '', 'File does not exist.'), tool_name: 'Read', tool_input: { file_path: '/x' } }, home), null);
  const hb = JSON.parse(fs.readFileSync(path.join(home, 'heartbeat.json'), 'utf8'));
  assert.ok(hb['claude|PostToolUseFailure'], 'doctor can see the failure hook running');
  const home2 = fresh();
  for (let i = 0; i < 3; i++) assert.strictEqual(run('claude-posttooluse.js', failed('s', cwd, 'npm test', jestFail(10)), home2, { TOKENARMY_LOOPGUARD: '0' }), null);
});

test('failure: init and the plugin register PostToolUseFailure for Bash/PowerShell', () => {
  const plugin = JSON.parse(fs.readFileSync(path.join(ROOT, 'hooks', 'hooks.json'), 'utf8'));
  assert.strictEqual(plugin.hooks.PostToolUseFailure[0].matcher, 'Bash|PowerShell');
  const cwd = fresh();
  spawnSync(process.execPath, [path.join(ROOT, 'bin', 'tokenarmy.js'), 'init'], { cwd, encoding: 'utf8', env: { ...process.env, TOKENARMY_HOME: fresh() } });
  const s = JSON.parse(fs.readFileSync(path.join(cwd, '.claude', 'settings.json'), 'utf8'));
  assert.match(JSON.stringify(s.hooks.PostToolUseFailure), /claude-posttooluse\.js/);
});
