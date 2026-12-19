'use strict';
// v0.5: query-result tables, MCP switch-off (audit --fix/--undo), the session-start nudge,
// and Claude Code wrap mode.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { applyFilter, detectFilter } = require('../src/filters');
const { queryTable } = require('../src/tables');

const ROOT = path.join(__dirname, '..');
const CLI = path.join(ROOT, 'bin', 'tokenarmy.js');
const fresh = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ta6-'));
const json = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

// ---------------------------------------------------------------- query tables

const rows = (n, sep = ' | ') => Array.from({ length: n }, (_, i) => ` ${String(i).padStart(4)}${sep}cust_${i}${sep}${i % 97 === 0 ? 'NULL' : (i * 1.5).toFixed(2)}`);

test('query: psql result keeps header, first rows, NULL rows, last rows and footer', () => {
  const t = [' id   | name     | amount', '------+----------+--------', ...rows(500), '(500 rows)', ''].join('\n');
  const out = applyFilter('psql -c "select * from orders"', t);
  assert.ok(out.length < t.length / 5);
  assert.ok(out.includes(' id   | name     | amount') && out.includes('(500 rows)'));
  assert.match(out, /472 of 500 rows hidden; NULLs: amount×6/);
  for (const i of [0, 19, 97, 485, 499]) assert.ok(out.includes(`cust_${i} `) || out.includes(`cust_${i}\n`) || out.includes(`cust_${i} |`), `row ${i} kept`);
  assert.ok(!out.includes('cust_250 '), 'an ordinary middle row is hidden');
});

test('query: box tables (mysql, snowsql, bq, beeline, duckdb) and sqlplus dashes', () => {
  const box = ['+------+----------+--------+', '| id   | name     | amount |', '+------+----------+--------+', ...rows(200).map((r) => `|${r} |`), '+------+----------+--------+', '200 rows in set (0.01 sec)'].join('\n');
  const out = applyFilter('mysql -e "select * from orders"', box);
  assert.match(out, /of 200 rows hidden; NULLs: amount×3/);
  assert.ok(out.endsWith('200 rows in set (0.01 sec)'));
  assert.strictEqual(out.split('\n').filter((l) => /^\+-/.test(l)).length, 3, 'all three borders kept');
  const uni = ['┌──────┬──────────┐', '│  id  │   name   │', '├──────┼──────────┤', ...Array.from({ length: 100 }, (_, i) => `│ ${String(i).padStart(4)} │ c${i} │`), '└──────┴──────────┘'].join('\n');
  assert.match(applyFilter('duckdb db.duckdb -c "from t"', uni), /of 100 rows hidden/);
  const plus = ['ID NAME', '---------- ----------', ...Array.from({ length: 90 }, (_, i) => `${i} name${i}`), '', '90 rows selected.'].join('\n');
  assert.match(applyFilter('sqlplus -s u/p@db @q.sql', plus), /of 90 rows hidden/);
});

test('query: spark-sql result rows (tabs, no header) and its log lines are both shortened', () => {
  const t = [...Array.from({ length: 40 }, (_, i) => `26/12/19 13:21:${String(i % 60).padStart(2, '0')} INFO TaskSetManager: Finished task ${i}.0 in stage 1.0 (TID ${i}) in 40 ms`), ...Array.from({ length: 300 }, (_, i) => `${i}\tcust_${i}\t${i === 42 ? 'NULL' : i}`), 'Time taken: 3.1 seconds, Fetched 300 row(s)'].join('\n');
  const out = applyFilter('spark-sql -e "select * from orders"', t);
  assert.match(out, /log lines hidden/);
  assert.match(out, /of 300 rows hidden; NULLs: col3×1/);
  assert.ok(out.includes('42\tcust_42\tNULL') && out.includes('Fetched 300 row(s)'));
});

test('query: small results and non-query commands are left alone', () => {
  assert.strictEqual(queryTable([' id | n', '----+---', ...rows(30)].join('\n')), null);
  assert.strictEqual((detectFilter('psql -c "select 1"') || {}).name, 'query');
  assert.strictEqual((detectFilter('bq query --nouse_legacy_sql "select 1"') || {}).name, 'query');
  assert.strictEqual((detectFilter('cat /etc/mysql/my.cnf') || {}).name, undefined);
});

// ---------------------------------------------------------------- audit --fix / --undo

function fakeProject() {
  const home = fresh();
  // The real path: on macOS the temp folder is a symlink, and a process's cwd is the resolved one.
  const root = fs.realpathSync(fresh());
  fs.writeFileSync(path.join(root, '.mcp.json'), JSON.stringify({ mcpServers: { playwright: {}, jira: {} } }));
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ numStartups: 7, mcpServers: { github: {}, notion: {} }, projects: { [root]: { allowedTools: ['x'] } } }));
  const tdir = path.join(home, '.claude', 'projects', path.resolve(root).replace(/[^A-Za-z0-9]/g, '-'));
  fs.mkdirSync(tdir, { recursive: true });
  for (let i = 0; i < 6; i++) fs.writeFileSync(path.join(tdir, `s${i}.jsonl`), i === 2 ? '{"type":"tool_use","id":"t1","name":"mcp__github__list_issues"}\n{"type":"tool_use","id":"t2","name":"mcp__jira__search"}\n' : '{"type":"text"}\n');
  return { home, root };
}
const run = (args, { home, cwd }) => {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home, TOKENARMY_HOME: path.join(home, '.tokenarmy') } });
  assert.strictEqual(r.status, 0, r.stderr);
  return r.stdout;
};

test('audit --fix: switches off only the servers unused here, where /mcp would; --undo puts them back', () => {
  const { home, root } = fakeProject();
  const out = run(['audit', '--fix'], { home, cwd: root });
  assert.match(out, /Switched off for this project only .*: (playwright, notion|notion, playwright)/);
  const local = json(path.join(root, '.claude', 'settings.local.json'));
  assert.deepStrictEqual(local.disabledMcpjsonServers, ['playwright'], '.mcp.json servers: disabledMcpjsonServers');
  const cj = json(path.join(home, '.claude.json'));
  assert.deepStrictEqual(cj.projects[root].disabledMcpServers, ['notion'], 'user servers: per-project disabledMcpServers');
  assert.strictEqual(cj.numStartups, 7, 'everything else in ~/.claude.json kept');
  assert.deepStrictEqual(cj.projects[root].allowedTools, ['x']);
  assert.match(run(['audit', '--fix'], { home, cwd: root }), /Nothing to switch off/, 'running it again changes nothing');

  // A server the user switched off by hand stays off after --undo.
  cj.projects[root].disabledMcpServers.push('slack');
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify(cj));
  assert.match(run(['audit', '--undo'], { home, cwd: root }), /Turned back on .*(playwright|notion)/);
  assert.deepStrictEqual(json(path.join(home, '.claude.json')).projects[root].disabledMcpServers, ['slack']);
  assert.ok(!json(path.join(root, '.claude', 'settings.local.json')).disabledMcpjsonServers);
});

test('audit --fix: with fewer than 5 sessions of history nothing is changed', () => {
  const home = fresh();
  const root = fresh();
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ mcpServers: { github: {} } }));
  assert.match(run(['audit', '--fix'], { home, cwd: root }), /Not enough history/);
  assert.ok(!json(path.join(home, '.claude.json')).projects);
});

// ---------------------------------------------------------------- session-start nudge

function lifecycle(evt, home) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'hooks', 'claude-lifecycle.js')], { input: JSON.stringify(evt), encoding: 'utf8', env: { ...process.env, TOKENARMY_OFF: '', HOME: home, USERPROFILE: home, TOKENARMY_HOME: path.join(home, '.tokenarmy') } });
  assert.strictEqual(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout) : null;
}

test('nudge: a big CLAUDE.md and unused MCP servers are shown to the user once a day, never to the model', () => {
  const { home, root } = fakeProject();
  fs.writeFileSync(path.join(root, 'CLAUDE.md'), '# Rules\n' + Array.from({ length: 400 }, (_, i) => `- It is important to note that rule ${i} should basically always be followed in order to keep quality high.`).join('\n'));
  const out = lifecycle({ session_id: 'n1', cwd: root, hook_event_name: 'SessionStart', source: 'startup' }, home);
  assert.match(out.systemMessage, /CLAUDE\.md is ~[\d,]+ tokens and is sent with every request/);
  assert.match(out.systemMessage, /tokenarmy compress CLAUDE\.md --level 2/);
  assert.match(out.systemMessage, /2 MCP servers unused .*tokenarmy audit --fix/);
  assert.ok(!(out.hookSpecificOutput && /CLAUDE\.md is/.test(out.hookSpecificOutput.additionalContext || '')), 'not in the model context');
  const again = lifecycle({ session_id: 'n2', cwd: root, hook_event_name: 'SessionStart', source: 'startup' }, home);
  assert.ok(!again || !again.systemMessage, 'once a day per project');
});

// ---------------------------------------------------------------- Claude Code wrap mode

const pre = (command, extra = {}) => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'hooks', 'claude-pretooluse.js')], { input: JSON.stringify({ session_id: 'w1', tool_name: 'Bash', tool_input: { command, timeout: 60000, ...extra } }), encoding: 'utf8', env: { ...process.env, SHELL: '/bin/bash' } });
  assert.strictEqual(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout) : null;
};

test('wrap: known-noisy single commands are rewritten in plain sight, other fields kept, no permission decision', () => {
  const out = pre('npm test');
  const h = out.hookSpecificOutput;
  assert.strictEqual(h.hookEventName, 'PreToolUse');
  assert.ok(!('permissionDecision' in h), 'permission rules still decide');
  assert.strictEqual(h.updatedInput.timeout, 60000);
  assert.match(h.updatedInput.command, /^set -o pipefail; npm test 2>&1 \| node ".*tokenarmy\.js" pipe --agent claude --session w1 --b64 \S+ # tokenarmy: npm test$/);
  for (const c of ['cd app && npm test', 'npm test | tail -5', 'npm test > out.txt', 'echo hi', 'npm test # raw', 'kubectl logs -f api', 'export A=1']) assert.strictEqual(pre(c), null, `not wrapped: ${c}`);
  assert.strictEqual(pre('npm test', { run_in_background: true }), null);
  assert.strictEqual(require('../src/wrap').unwrap(h.updatedInput.command), 'npm test');
});

test('wrap: a failing run is shortened and keeps its exit code; the hooks learn from the real command', { skip: process.platform === 'win32' }, () => {
  const dir = fresh();
  const home = fresh();
  fs.writeFileSync(path.join(dir, 't.js'), "for (let i=0;i<300;i++) console.log(`    ✓ handles case ${i} (3 ms)`);\nconsole.log('FAIL src/a.test.js\\n  ● a › adds\\n    Expected: 3\\n    Received: 4\\nTests: 1 failed, 300 passed, 301 total'); process.exit(1);");
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'node t.js' } }));
  const cmd = pre('npm test').hookSpecificOutput.updatedInput.command;
  const r = spawnSync('bash', ['-c', cmd], { cwd: dir, encoding: 'utf8', env: { ...process.env, TOKENARMY_HOME: path.join(home, '.tokenarmy') } });
  assert.strictEqual(r.status, 1, 'exit code of npm test, not of the filter');
  assert.match(r.stdout, /300 passing test lines hidden/);
  assert.ok(r.stdout.includes('Expected: 3') && r.stdout.includes('Received: 4'));
  assert.match(r.stdout, /full output: \S+\.log/);

  // PostToolUseFailure with the wrapped command: the loop guard counts `npm test`.
  const fail = (sid) => spawnSync(process.execPath, [path.join(ROOT, 'hooks', 'claude-posttooluse.js')], { input: JSON.stringify({ session_id: sid, cwd: dir, hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: cmd }, error: `Exit code 1\n${r.stdout}` }), encoding: 'utf8', env: { ...process.env, TOKENARMY_OFF: '', TOKENARMY_HOME: path.join(home, '.tokenarmy') } });
  let last;
  for (let i = 0; i < 3; i++) last = fail('loop-1');
  assert.match(JSON.parse(last.stdout).hookSpecificOutput.additionalContext, /`npm test` has failed 3 times/);

  // PostToolUse on a wrapped command never compresses a second time.
  const ok = spawnSync(process.execPath, [path.join(ROOT, 'hooks', 'claude-posttooluse.js')], { input: JSON.stringify({ session_id: 's2', cwd: dir, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: cmd }, tool_response: { stdout: 'line\n'.repeat(2000), stderr: '', interrupted: false, isImage: false } }), encoding: 'utf8', env: { ...process.env, TOKENARMY_OFF: '', TOKENARMY_HOME: path.join(home, '.tokenarmy') } });
  assert.strictEqual(ok.stdout, '');
});

test('wrap: only under bash or zsh', () => {
  const { shellOk } = require('../src/wrap');
  assert.ok(shellOk({ SHELL: '/bin/zsh' }) && shellOk({ SHELL: '/usr/bin/bash' }));
  if (process.platform !== 'win32') assert.ok(!shellOk({ SHELL: '/bin/sh' }) && !shellOk({ SHELL: '/usr/bin/fish' }));
});

test('setup --wrap: adds the PreToolUse hook and its two allow rules; setup without it and uninstall take them out', () => {
  const home = fresh();
  fs.mkdirSync(path.join(home, '.claude'));
  fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({ permissions: { allow: ['Bash(npm test:*)'] } }));
  run(['setup', '--agent', 'claude', '--wrap'], { home, cwd: home });
  let s = json(path.join(home, '.claude', 'settings.json'));
  assert.match(JSON.stringify(s.hooks.PreToolUse), /claude-pretooluse\.js/);
  assert.strictEqual(s.permissions.allow[0], 'Bash(npm test:*)');
  assert.ok(s.permissions.allow.includes('Bash(set -o pipefail)'));
  assert.ok(s.permissions.allow.some((r) => /tokenarmy\.js" pipe:\*\)$/.test(r)));
  run(['setup', '--agent', 'claude', '--wrap'], { home, cwd: home });
  assert.strictEqual(json(path.join(home, '.claude', 'settings.json')).permissions.allow.length, 3, 'no duplicates');
  run(['setup', '--agent', 'claude'], { home, cwd: home });
  s = json(path.join(home, '.claude', 'settings.json'));
  assert.ok(!s.hooks.PreToolUse);
  assert.deepStrictEqual(s.permissions.allow, ['Bash(npm test:*)']);
  run(['setup', '--agent', 'claude', '--wrap'], { home, cwd: home });
  run(['uninstall'], { home, cwd: home });
  assert.deepStrictEqual(json(path.join(home, '.claude', 'settings.json')), { permissions: { allow: ['Bash(npm test:*)'] } });
});
