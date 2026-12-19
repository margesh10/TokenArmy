'use strict';
// Data and JVM stack: Spark / log4j, Airflow, container logs, Maven, sbt, Gradle, dbt, JVM stack
// folding, the log fallback; Copilot MCP JSON responses.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { applyFilter, detectFilter } = require('../src/filters');
const { squeeze } = require('../src/squeeze');
const logs = require('../src/logs');
const { wrappable } = require('../hooks/devin-pretooluse');
const { writeAll } = require('../bench/fixtures');
const { SIGNAL } = require('../src/squeeze-signal');

const ROOT = path.join(__dirname, '..');
const fresh = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ta5-'));
const fx = writeAll(fresh());
const signalLines = (t) => t.split('\n').filter((l) => SIGNAL.test(l) && !/^\s+at /.test(l));

// ---------------------------------------------------------------- Spark / log4j

test('spark-submit: INFO chatter hidden and summarised, every error, warning and user frame kept', () => {
  const { cmd, text } = fx.spark;
  const out = squeeze(text, { command: cmd });
  assert.ok(out.length < text.length / 10, `≥90% smaller (${text.length} → ${out.length})`);
  assert.match(out, /log lines hidden \(INFO×\d+\); most from Executor×\d+, TaskSetManager×\d+/);
  assert.doesNotMatch(out, /Starting task \d+\.0 in stage/, 'per-task INFO gone');
  assert.doesNotMatch(out, /Submitting 24 missing tasks/, '"missing tasks" is not a problem');
  for (const must of ['WARN NativeCodeLoader', 'ERROR Executor: Exception in task 17.0', '[CAST_OVERFLOW]', 'Caused by: org.apache.spark.SparkArithmeticException', 'ERROR TaskSetManager: Task 17 in stage 5.0 failed', 'Exception in thread "main"', '... 3 more']) assert.ok(out.includes(must), `kept: ${must}`);
  assert.ok(out.includes('at com.acme.etl.OrdersRollup$.$anonfun$rollup$3(OrdersRollup.scala:142)'), 'user frame kept');
  assert.ok(out.includes('at com.acme.etl.OrdersRollup$.main(OrdersRollup.scala:93)'), 'user frame deep in the trace kept');
  assert.match(out, /… \d+ framework frames \(org\.apache\.spark\.\*/);
  assert.match(out, /Job 0 finished: save at OrdersRollup\.scala:88/, 'milestones kept');
  assert.match(out, /Successfully stopped SparkContext/);
  assert.match(out, /Setting parquet\.block\.size .* \(×4\)/, 'repeated warning kept once with its count');
});

test('log4j2, python logging, glog and logfmt lines are recognised', () => {
  assert.deepStrictEqual(logs.parse('2026-12-19 13:21:02,123 INFO  [main] o.a.k.clients.Config - Kafka version: 3.7.0'), { level: 'INFO', logger: 'Config' });
  assert.deepStrictEqual(logs.parse('26/12/19 13:21:02 WARN NativeCodeLoader: Unable to load'), { level: 'WARN', logger: 'NativeCodeLoader' });
  assert.deepStrictEqual(logs.parse('[2026-12-19T13:00:00.000+0000] {taskinstance.py:1157} INFO - Dependencies all met'), { level: 'INFO', logger: 'taskinstance.py' });
  assert.deepStrictEqual(logs.parse('INFO:airflow.task:Starting attempt 1'), { level: 'INFO', logger: 'airflow.task' });
  assert.deepStrictEqual(logs.parse('I1219 13:21:02.123456       1 controller.go:42] synced'), { level: 'INFO', logger: 'controller.go' });
  assert.strictEqual(logs.parse('time=2026-12-19T13:21:02Z level=info msg="request done" status=200').level, 'INFO');
  assert.strictEqual(logs.parse('2026-12-19 13:21:02 INFO Starting server on :8080').level, 'INFO');
  assert.strictEqual(logs.parse('+-------+-----+'), null, 'a df.show() table is not a log line');
  assert.strictEqual(logs.parse('Total revenue: 1204.55'), null);
});

test('logs: the job\'s own output (df.show, prints) survives between log lines', () => {
  const lines = [];
  for (let i = 0; i < 60; i++) lines.push(`26/12/19 13:21:${String(i % 60).padStart(2, '0')} INFO TaskSetManager: Finished task ${i}.0 in stage 1.0 (TID ${i}) in 40 ms`);
  lines.push('+--------+-------+', '|currency|revenue|', '+--------+-------+', '|     CAD| 1204.5|', '|     USD|  880.1|', '+--------+-------+');
  lines.push('Rows written: 2');
  const out = applyFilter('spark-submit job.py', lines.join('\n'));
  assert.ok(out.includes('|     CAD| 1204.5|') && out.includes('Rows written: 2'));
  assert.doesNotMatch(out, /Finished task/);
});

test('logs: not log-shaped output is left to the generic path', () => {
  assert.strictEqual(logs.logStream(Array.from({ length: 80 }, (_, i) => `row ${i}: ok`).join('\n')), null);
  assert.strictEqual(logs.logStream('26/12/19 13:21:02 INFO A: b\n'.repeat(5)), null, 'too short');
});

// ---------------------------------------------------------------- Airflow

test('airflow: task log keeps the traceback, the warning and the final state', () => {
  const { cmd, text } = fx.airflow;
  const out = squeeze(text, { command: cmd });
  assert.ok(out.length < text.length / 4);
  for (const must of ['Traceback (most recent call last):', 'File "/opt/airflow/dags/load_orders.py", line 71', 'psycopg2.errors.UniqueViolation', 'DETAIL:  Key (order_id)=(88412) already exists.', 'WARNING - 14 orders have a NULL currency', 'Marking task as UP_FOR_RETRY', 'Task exited with return code 1']) assert.ok(out.includes(must), `kept: ${must}`);
  assert.doesNotMatch(out, /Fetched page \d+ of orders/);
  assert.match(out, /most from load_orders\.py×\d+/);
});

// ---------------------------------------------------------------- Maven / sbt / Gradle

test('mvn test: downloads, plugin steps and passing classes hidden; the failure and totals kept', () => {
  const { cmd, text } = fx.maven;
  const out = squeeze(text, { command: cmd });
  assert.ok(out.length < text.length / 10, `${text.length} → ${out.length}`);
  assert.match(out, /\[INFO\] lines hidden \(passing tests×11, download×160/);
  assert.doesNotMatch(out, /Downloading from central/);
  assert.doesNotMatch(out, /Failures: 0, Errors: 0, Skipped: 0, Time elapsed/, 'passing classes hidden even though they say "Failures"');
  for (const must of ['<<< FAILURE! -- in com.acme.orders.RefundPolicyTest', 'AssertionFailedError: expected: <12.50> but was: <0.00>', 'at com.acme.orders.RefundPolicyTest.partialRefundKeepsShipping(RefundPolicyTest.java:58)', 'RefundPolicyTest.partialRefundKeepsShipping:58', 'Tests run: 131, Failures: 1, Errors: 0, Skipped: 2', 'BUILD FAILURE', 'Total time:', 'Failed to execute goal', '[WARNING] /src/main/java/com/acme/orders/LegacyMapper.java']) assert.ok(out.includes(must), `kept: ${must}`);
  assert.match(out, /… \d+ framework frames \(org\.junit/);
  for (const l of signalLines(text)) if (!/Failures: 0, Errors: 0/.test(l)) assert.ok(out.includes(l.trim()), `signal line kept: ${l}`);
});

test('sbt test: passing specs hidden, failed spec and summary kept', () => {
  const t = [
    '[info] welcome to sbt 1.10.1 (Eclipse Adoptium Java 21.0.4)',
    '[info] loading settings for project root from build.sbt ...',
    '[info] set current project to etl (in build file:/app/)',
    '[info] compiling 14 Scala sources to /app/target/scala-2.13/classes ...',
    ...Array.from({ length: 40 }, (_, i) => `[info] - should aggregate partition ${i} correctly`),
    '[info] OrdersRollupSpec:',
    '[info] - should cast amounts without overflow *** FAILED ***',
    '[info]   3000000000 did not equal -1294967296 (OrdersRollupSpec.scala:57)',
    '[info] Run completed in 4 seconds, 812 milliseconds.',
    '[info] Tests: succeeded 40, failed 1, canceled 0, ignored 0, pending 0',
    '[info] *** 1 TEST FAILED ***',
    '[error] Failed tests:',
    '[error] \tcom.acme.etl.OrdersRollupSpec',
    '[error] (Test / test) sbt.TestsFailedException: Tests unsuccessful',
    '[error] Total time: 19 s, completed Dec 19, 2026, 1:40:02 PM',
  ].join('\n');
  const out = applyFilter('sbt test', t);
  assert.doesNotMatch(out, /aggregate partition/);
  assert.match(out, /passing tests×40/);
  for (const must of ['*** FAILED ***', 'Tests: succeeded 40, failed 1', '*** 1 TEST FAILED ***', 'Failed tests:', 'TestsFailedException', 'Run completed in']) assert.ok(out.includes(must), `kept: ${must}`);
});

test('gradle: a failing test\'s stack trace is folded to its user frames', () => {
  const t = ['> Task :compileJava UP-TO-DATE', ...Array.from({ length: 14 }, (_, i) => `> Task :module${i}:test`), 'OrderServiceTest > refundsTax() FAILED', '    java.lang.AssertionError: expected:<1> but was:<2>', '        at org.junit.Assert.fail(Assert.java:89)', '        at org.junit.Assert.failNotEquals(Assert.java:835)', '        at org.junit.Assert.assertEquals(Assert.java:120)', '        at com.acme.OrderServiceTest.refundsTax(OrderServiceTest.java:31)', ...Array.from({ length: 30 }, (_, i) => `        at org.gradle.api.internal.tasks.testing.Step${i}.run(Step.java:${i + 10})`), '', '1 test completed, 1 failed', 'BUILD FAILED in 9s'].join('\n');
  const out = applyFilter('./gradlew test', t);
  assert.ok(out.includes('at com.acme.OrderServiceTest.refundsTax(OrderServiceTest.java:31)'));
  assert.match(out, /… 30 framework frames \(org\.gradle\.api\.\*\)/);
  assert.ok(out.includes('BUILD FAILED in 9s') && out.includes('expected:<1> but was:<2>'));
});

test('foldTraces: short traces untouched, head frames, Caused by and "... N more" always kept', () => {
  const short = ['java.lang.IllegalStateException: boom', '\tat java.util.Foo.bar(Foo.java:1)', '\tat java.util.Foo.baz(Foo.java:2)'];
  assert.deepStrictEqual(logs.foldTraces(short).lines, short);
  const long = ['x.Err: bad', ...Array.from({ length: 20 }, (_, i) => `\tat scala.collection.Iter.next${i}(Iter.scala:${i})`), 'Caused by: java.io.IOException: disk', '\tat java.io.File.open(File.java:1)', '\t... 12 more'];
  const r = logs.foldTraces(long);
  assert.strictEqual(r.folded, 17);
  assert.ok(r.lines.includes('Caused by: java.io.IOException: disk') && r.lines.includes('\t... 12 more'));
  assert.strictEqual(r.lines.filter((l) => /^\tat /.test(l)).length, 4, '3 head frames + the short Caused-by run');
});

// ---------------------------------------------------------------- dbt

test('dbt run: OK and START lines counted, error and summary kept, many SKIPs listed by name', () => {
  const { cmd, text } = fx.dbt;
  const out = squeeze(text, { command: cmd });
  assert.ok(out.length < text.length / 4);
  assert.match(out, /dbt: 39 nodes OK\/PASS and 48 START lines hidden/);
  assert.doesNotMatch(out, /\[RUN\]/);
  for (const must of ['31 of 48 ERROR creating sql', "Object 'ANALYTICS.STG_FX_RATES' does not exist", 'Completed with 1 error', 'Done. PASS=39 WARN=0 ERROR=1 SKIP=8 TOTAL=48']) assert.ok(out.includes(must), `kept: ${must}`);
  assert.match(out, /SKIP relation/, 'eight or fewer SKIP lines are shown as they are');
});

// ---------------------------------------------------------------- routing and safety

test('rules: data-stack commands route to the right filter; follow streams are never wrapped', () => {
  const name = (c) => (detectFilter(c) || {}).name;
  assert.strictEqual(name('spark-submit --master yarn job.py'), 'logs');
  assert.strictEqual(name('kubectl logs deploy/etl --since=1h'), 'logs');
  assert.strictEqual(name('docker compose logs worker'), 'logs');
  assert.strictEqual(name('airflow tasks test orders_daily load 2026-12-18'), 'logs');
  assert.strictEqual(name('java -Xmx2g -jar target/app.jar'), 'logs');
  assert.strictEqual(name('mvn -q test'), 'maven-sbt');
  assert.strictEqual(name('./mvnw verify'), 'maven-sbt');
  assert.strictEqual(name('sbt "testOnly *Rollup*"'), 'maven-sbt');
  assert.strictEqual(name('dbt build --select marts'), 'dbt');
  assert.strictEqual(name('./gradlew build'), 'build');
  assert.strictEqual(name('kubectl logs -f deploy/etl'), undefined, 'a follow stream does not end');
  assert.strictEqual(name('cat /var/log/app.log'), undefined);
  assert.strictEqual(name('ls -la /data/hive/warehouse'), 'listing', 'a path is not a command');
  assert.strictEqual(name('python /opt/airflow/dags/load.py'), undefined);
  assert.ok(wrappable('spark-submit job.py') && wrappable('mvn test') && wrappable('dbt run'));
  assert.ok(!wrappable('kubectl logs -f deploy/etl') && !wrappable('docker logs --follow api'));
  assert.ok(!wrappable('python etl.py'), 'the generic log fallback never makes Devin wrap a command');
});

test('fallback: an unknown command whose output is mostly a log still gets the log filter', () => {
  const t = [...Array.from({ length: 60 }, (_, i) => `2026-12-19 13:21:${String(i).padStart(2, '0')},100 - etl.loader - INFO - loaded batch ${i} (500 rows)`), '2026-12-19 13:22:01,100 - etl.loader - ERROR - batch 61 rejected: invalid date "2026-13-01"', 'done'].join('\n');
  const out = applyFilter('python etl.py --date 2026-12-18', t);
  assert.match(out, /60 log lines hidden \(INFO×60\)/);
  assert.ok(out.includes('batch 61 rejected') && out.includes('done'));
  assert.strictEqual(applyFilter('grep INFO app.log', t), null, 'a search asked for those lines');
  assert.strictEqual(applyFilter('tail -n 200 app.log', t), null);
  process.env.TOKENARMY_LOGS = '0';
  try {
    assert.strictEqual(applyFilter('python etl.py', t), null);
    assert.strictEqual(applyFilter('spark-submit job.py', fx.spark.text), null);
  } finally {
    delete process.env.TOKENARMY_LOGS;
  }
});

// ---------------------------------------------------------------- Copilot MCP JSON

function hook(input, home, args = []) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'hooks', 'claude-posttooluse.js'), ...args], { input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, TOKENARMY_OFF: '', TOKENARMY_HOME: home } });
  assert.strictEqual(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout) : null;
}
const issues = JSON.stringify(Array.from({ length: 80 }, (_, i) => ({ number: 1000 + i, title: `Issue number ${i} about the checkout flow`, state: i === 7 ? 'error' : 'open', labels: ['bug', 'p2'], user: { login: `dev${i % 5}`, id: 4000 + i }, body: 'Long description '.repeat(12) })));
const copilot = (toolName, text) => ({ sessionId: 'cp-mcp', timestamp: Date.now(), cwd: os.tmpdir(), toolName, toolArgs: { owner: 'o' }, toolResult: { resultType: 'success', textResultForLlm: text } });

test('copilot: a large JSON answer from an MCP tool is reshaped through modifiedResult, raw kept', () => {
  const home = fresh();
  const out = hook(copilot('github-mcp-server-list_issues', issues), home);
  const t = out.modifiedResult.textResultForLlm;
  assert.strictEqual(out.modifiedResult.resultType, 'success');
  assert.ok(t.length < issues.length / 3);
  assert.match(t, /1007/, 'the item mentioning an error is always shown');
  assert.ok(fs.readFileSync(t.match(/full output: (\S+\.log)/)[1], 'utf8').includes('"number":1079'));
  const row = fs.readFileSync(path.join(home, 'gain.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((r) => r.kind === 'hook:mcp');
  assert.strictEqual(row.agent, 'copilot');
});

test('copilot: file, edit and fetch tools, text answers and small JSON are left alone', () => {
  const home = fresh();
  assert.strictEqual(hook(copilot('read_file', issues), home), null, 'a JSON file the agent opened');
  assert.strictEqual(hook(copilot('fetch_webpage', issues), home), null);
  assert.strictEqual(hook(copilot('github-mcp-server-get_file_contents', issues), home), null);
  assert.strictEqual(hook(copilot('confluence-get_page', '# Runbook\n' + 'Step: check the canary.\n'.repeat(300)), home), null);
  assert.strictEqual(hook(copilot('jira-get_issue', JSON.stringify({ key: 'OPS-1', status: 'open' })), home), null);
});
