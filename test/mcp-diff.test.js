'use strict';
// MCP tool responses (JSON reshaped, shape preserved, text left alone) and verbatim diffs/files.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const fresh = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ta-mcp-'));
function hook(input, home, env = {}) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'hooks', 'claude-posttooluse.js')], { input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, TOKENARMY_OFF: '', TOKENARMY_HOME: home, ...env } });
  assert.strictEqual(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout) : null;
}
const ledger = (home) => fs.readFileSync(path.join(home, 'gain.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const issues = JSON.stringify(Array.from({ length: 80 }, (_, i) => ({ number: 1000 + i, title: `Issue number ${i} about the checkout flow`, state: i === 7 ? 'error' : 'open', labels: ['bug', 'p2'], user: { login: `dev${i % 5}`, id: 4000 + i }, body: 'Long description '.repeat(12), created_at: '2026-11-0' + ((i % 9) + 1) })));
const mcp = (tool_response, tool_name = 'mcp__github__list_issues') => ({ session_id: 's', cwd: os.tmpdir(), hook_event_name: 'PostToolUse', tool_name, tool_input: { owner: 'o', repo: 'r' }, tool_response });

test('MCP: a large JSON response in content blocks is reshaped, same shape, raw kept', () => {
  const home = fresh();
  const res = [{ type: 'text', text: issues }];
  const out = hook(mcp(res), home);
  const h = out.hookSpecificOutput;
  assert.strictEqual(h.hookEventName, 'PostToolUse');
  assert.deepStrictEqual(h.updatedToolOutput, h.updatedMCPToolOutput);
  assert.ok(Array.isArray(h.updatedToolOutput) && h.updatedToolOutput.length === 1 && h.updatedToolOutput[0].type === 'text', 'same shape as the tool returned');
  const text = h.updatedToolOutput[0].text;
  assert.ok(text.length < issues.length / 3, 'much smaller');
  assert.match(text, /1007/, 'the item mentioning an error is always shown');
  const raw = text.match(/full output: (\S+\.log)/)[1];
  assert.ok(fs.readFileSync(raw, 'utf8').includes('"number":1079'), 'raw copy has everything');
  const row = ledger(home).find((r) => r.kind === 'hook:mcp');
  assert.strictEqual(row.family, 'mcp__github__list_issues');
});

test('MCP: string responses and {content:[…]} objects keep their shape and other fields', () => {
  const home = fresh();
  const s = hook(mcp(issues), home).hookSpecificOutput.updatedToolOutput;
  assert.strictEqual(typeof s, 'string');
  const obj = { content: [{ type: 'text', text: issues }, { type: 'image', data: 'AAAA', mimeType: 'image/png' }], isError: false, structuredContent: { total: 80 } };
  const o = hook(mcp(obj), home).hookSpecificOutput.updatedToolOutput;
  assert.strictEqual(o.isError, false);
  assert.deepStrictEqual(o.structuredContent, { total: 80 });
  assert.deepStrictEqual(o.content[1], obj.content[1], 'non-text blocks untouched');
  assert.ok(o.content[0].text.length < issues.length / 3);
});

test('MCP: text/markdown, small JSON and opt-outs are left alone', () => {
  const home = fresh();
  const page = '# Release runbook\n\n' + Array.from({ length: 300 }, (_, i) => `Step ${i}: check the dashboard and confirm the canary is healthy.`).join('\n');
  assert.strictEqual(hook(mcp([{ type: 'text', text: page }], 'mcp__confluence__get_page'), home), null, 'documents are content, not noise');
  assert.strictEqual(hook(mcp([{ type: 'text', text: JSON.stringify({ ok: true, id: 3 }) }]), home), null);
  assert.strictEqual(hook(mcp([{ type: 'text', text: issues }]), home, { TOKENARMY_MCP: '0' }), null);
  assert.strictEqual(hook(mcp([{ type: 'text', text: issues }]), home, { TOKENARMY_JSON: '0' }), null);
});

// ---------------------------------------------------------------- verbatim diffs and files
const bigDiff = ['diff --git a/src/app.js b/src/app.js', 'index 1a2b3c4..5d6e7f8 100644', '--- a/src/app.js', '+++ b/src/app.js', '@@ -1,400 +1,400 @@', ...Array.from({ length: 400 }, (_, i) => (i === 200 ? '-old\n+new' : ` unchanged line ${i} of the file with enough text to count`))].join('\n');
const bash = (command, stdout) => ({ session_id: 's', cwd: os.tmpdir(), hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command }, tool_response: { stdout, stderr: '', interrupted: false, isImage: false } });

test('diffs, blame and printed files reach the agent exactly as they came', () => {
  const home = fresh();
  for (const cmd of ['git diff', 'git show HEAD~1', 'git log -p -2', 'git blame src/app.js', 'cat src/app.js', 'Get-Content src/app.js']) {
    assert.strictEqual(hook(bash(cmd, bigDiff), home), null, cmd);
  }
  assert.notStrictEqual(hook(bash('npm test', bigDiff), home), null, 'other noisy output is still compressed');
  const compact = hook(bash('git diff', bigDiff), home, { TOKENARMY_DIFF: 'compact' });
  assert.match(compact.hookSpecificOutput.updatedToolOutput.stdout, /=== src\/app\.js/, 'TOKENARMY_DIFF=compact restores the compact diff');
});

test('verbatim also holds for `tokenarmy run`, `squeeze --cmd` and Devin wrap mode', () => {
  const dir = fresh();
  const file = path.join(dir, 'big.txt');
  fs.writeFileSync(file, bigDiff);
  const CLI = path.join(ROOT, 'bin', 'tokenarmy.js');
  const r = spawnSync(process.execPath, [CLI, 'run', '--', `cat "${file}"`], { encoding: 'utf8', env: { ...process.env, TOKENARMY_HOME: fresh() } });
  assert.strictEqual(r.stdout.trimEnd(), bigDiff);
  const sq = spawnSync(process.execPath, [CLI, 'squeeze', file, '--cmd', 'git diff'], { encoding: 'utf8', env: { ...process.env, TOKENARMY_HOME: fresh() } });
  assert.strictEqual(sq.stdout.trimEnd(), bigDiff);
  const { wrappable } = require('../hooks/devin-pretooluse');
  assert.strictEqual(wrappable('git diff'), false);
  assert.strictEqual(wrappable('git log -20'), true);
});
