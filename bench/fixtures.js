'use strict';
// Deterministic, realistic tool outputs for the benchmark.
// They are synthetic (generated here, not captured from one machine) so anyone can
// reproduce the numbers exactly. Shapes follow real jest / npm / git / tsc / pytest / docker output.

const fs = require('fs');
const path = require('path');

let seed = 42;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const hex = (n) => Array.from({ length: n }, () => '0123456789abcdef'[Math.floor(rnd() * 16)]).join('');

const MODULES = ['auth', 'billing', 'cart', 'checkout', 'search', 'profile', 'orders', 'inventory', 'payments', 'notifications', 'session', 'api'];
const VERBS = ['handles', 'returns', 'validates', 'rejects', 'renders', 'computes', 'caches', 'retries', 'parses', 'formats'];
const NOUNS = ['empty input', 'large payloads', 'unicode names', 'expired tokens', 'null values', 'pagination', 'currency rounding', 'timezone offsets', 'duplicate ids', 'concurrent writes'];

function jest() {
  const out = [];
  for (const m of MODULES) {
    out.push(`PASS src/${m}/${m}.test.ts (${(rnd() * 3 + 0.4).toFixed(2)} s)`);
    out.push(`  ${m}`);
    for (let i = 0; i < 20; i++) out.push(`    ✓ ${pick(VERBS)} ${pick(NOUNS)} (${Math.floor(rnd() * 40 + 1)} ms)`);
    out.push('');
  }
  out.push('FAIL src/checkout/total.test.ts');
  out.push('  checkout › total');
  out.push('    ✕ applies discount before tax (12 ms)');
  out.push('');
  out.push('  ● checkout › total › applies discount before tax');
  out.push('');
  out.push('    expect(received).toBe(expected) // Object.is equality');
  out.push('');
  out.push('    Expected: 107.1');
  out.push('    Received: 108.0');
  out.push('');
  out.push('      42 |   const t = total(cart, { discount: 0.1, tax: 0.19 });');
  out.push('    > 43 |   expect(t).toBe(107.1);');
  out.push('         |             ^');
  out.push('      44 | });');
  out.push('');
  out.push('      at Object.<anonymous> (src/checkout/total.test.ts:43:13)');
  out.push('');
  out.push('Test Suites: 1 failed, 12 passed, 13 total');
  out.push('Tests:       1 failed, 240 passed, 241 total');
  out.push('Snapshots:   0 total');
  out.push('Time:        18.442 s');
  out.push('Ran all test suites.');
  return { cmd: 'npx jest', text: out.join('\n') };
}

function npmInstall() {
  const pk = ['react', 'react-dom', 'lodash', 'zod', 'axios', 'express', 'typescript', 'eslint', 'vite', 'esbuild', 'rollup', 'postcss', 'tailwindcss', 'prettier', 'jest', 'ts-node', 'chalk', 'debug', 'semver', 'glob'];
  const out = [];
  for (let i = 0; i < 380; i++) {
    const p = pick(pk) + (rnd() > 0.5 ? '-' + pick(['core', 'utils', 'plugin', 'types', 'cli', 'parser']) : '');
    out.push(`npm http fetch GET 200 https://registry.npmjs.org/${p}/-/${p}-${Math.floor(rnd() * 9)}.${Math.floor(rnd() * 20)}.${Math.floor(rnd() * 30)}.tgz ${Math.floor(rnd() * 900 + 20)}ms (cache miss)`);
    if (i % 60 === 0) out.push(`npm timing reifyNode:node_modules/${p} Completed in ${Math.floor(rnd() * 900)}ms`);
  }
  out.push('npm WARN deprecated inflight@1.0.6: This module is not supported, and leaks memory.');
  out.push('npm WARN deprecated glob@7.2.3: Glob versions prior to v9 are no longer supported');
  out.push('');
  out.push('added 412 packages, and audited 413 packages in 21s');
  out.push('');
  out.push('98 packages are looking for funding');
  out.push('  run `npm fund` for details');
  out.push('');
  out.push('2 moderate severity vulnerabilities');
  out.push('');
  out.push('To address all issues, run:');
  out.push('  npm audit fix');
  return { cmd: 'npm install', text: out.join('\n') };
}

function gitLog() {
  const out = [];
  const msgs = ['Fix race in session refresh', 'Add pagination to orders API', 'Bump deps', 'Refactor cart totals', 'Handle unicode in search', 'Speed up CI cache', 'Add retry to payment webhook', 'Docs: update README', 'Remove dead feature flag', 'Tighten zod schemas'];
  for (let i = 0; i < 60; i++) {
    out.push(`commit ${hex(40)}`);
    out.push(`Author: ${pick(['Margesh', 'Alex Chen', 'Priya Nair', 'Sam Lee'])} <dev${i % 4}@example.com>`);
    out.push(`Date:   ${pick(['Mon', 'Tue', 'Wed', 'Thu', 'Fri'])} Oct ${30 - (i % 28)} ${String(9 + (i % 9)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}:00 2026 -0400`);
    out.push('');
    out.push(`    ${pick(msgs)}`);
    if (rnd() > 0.6) {
      out.push('');
      out.push('    Longer explanation of the change that most agents do not need to');
      out.push('    read when they only want to know what happened recently.');
    }
    out.push('');
  }
  return { cmd: 'git log', text: out.join('\n') };
}

function gitStatus() {
  const out = ['On branch feature/checkout-v2', "Your branch is ahead of 'origin/feature/checkout-v2' by 3 commits.", '  (use "git push" to publish your local commits)', '', 'Changes to be committed:', '  (use "git restore --staged <file>..." to unstage)'];
  for (let i = 0; i < 6; i++) out.push(`\tmodified:   src/${pick(MODULES)}/index.ts`);
  out.push('', 'Changes not staged for commit:', '  (use "git add <file>..." to update what will be committed)', '  (use "git restore <file>..." to discard changes in working directory)');
  for (let i = 0; i < 18; i++) out.push(`\tmodified:   src/${pick(MODULES)}/${pick(['service', 'routes', 'model', 'utils'])}.ts`);
  out.push('', 'Untracked files:', '  (use "git add <file>..." to include in what will be committed)');
  for (let i = 0; i < 8; i++) out.push(`\tsrc/${pick(MODULES)}/new-${i}.ts`);
  out.push('');
  return { cmd: 'git status', text: out.join('\n') };
}

function tsc() {
  const kinds = [
    ['TS2322', "Type 'string | undefined' is not assignable to type 'string'."],
    ['TS2532', "Object is possibly 'undefined'."],
    ['TS7006', "Parameter 'e' implicitly has an 'any' type."],
  ];
  const out = [];
  for (let i = 0; i < 90; i++) {
    const [code, msg] = kinds[i % 3];
    out.push(`src/${pick(MODULES)}/${pick(['service', 'routes', 'model', 'utils'])}.ts(${Math.floor(rnd() * 300 + 1)},${Math.floor(rnd() * 40 + 1)}): error ${code}: ${msg}`);
  }
  out.push('');
  out.push('Found 90 errors in 31 files.');
  return { cmd: 'npx tsc --noEmit', text: out.join('\n') };
}

function pytest() {
  const out = ['============================= test session starts ==============================', 'platform linux -- Python 3.12.4, pytest-8.3.2, pluggy-1.5.0', 'rootdir: /app', 'collected 301 items', ''];
  for (let i = 0; i < 300; i++) out.push(`tests/test_${pick(MODULES)}.py::test_${pick(VERBS)}_${pick(NOUNS).replace(/ /g, '_')}_${i} PASSED${' '.repeat(10)}[${String(Math.floor((i / 301) * 100)).padStart(3)}%]`);
  out.push('tests/test_orders.py::test_refund_partial FAILED                         [100%]');
  out.push('', '=================================== FAILURES ===================================', '____________________________ test_refund_partial _____________________________', '', '    def test_refund_partial():', '        order = make_order(total=100)', '>       assert refund(order, 30).remaining == 70', 'E       AssertionError: assert 100 == 70', '', 'tests/test_orders.py:88: AssertionError', '=========================== short test summary info ============================', 'FAILED tests/test_orders.py::test_refund_partial - AssertionError: assert 100 == 70', '======================== 1 failed, 300 passed in 9.81s =========================');
  return { cmd: 'pytest -v', text: out.join('\n') };
}

function docker() {
  const out = [];
  let n = 1;
  for (const step of ['[internal] load build definition from Dockerfile', '[internal] load metadata for docker.io/library/node:20-alpine', '[1/6] FROM docker.io/library/node:20-alpine', '[2/6] WORKDIR /app', '[3/6] COPY package*.json ./', '[4/6] RUN npm ci', '[5/6] COPY . .', '[6/6] RUN npm run build']) {
    out.push(`#${n} ${step}`);
    const k = step.includes('npm') ? 70 : 4;
    for (let i = 0; i < k; i++) out.push(`#${n} ${(rnd() * 20).toFixed(3)} ${step.includes('npm ci') ? `npm http fetch GET 200 https://registry.npmjs.org/pkg-${i} ${Math.floor(rnd() * 300)}ms` : step.includes('build') ? `vite v5.4.0 transforming (${i * 13}) src/${pick(MODULES)}/index.ts` : `sha256:${hex(64)} ${Math.floor(rnd() * 90)}MB / 90MB`}`);
    out.push(`#${n} DONE ${(rnd() * 30).toFixed(1)}s`);
    out.push('');
    n++;
  }
  out.push(`#${n} exporting to image`, `#${n} writing image sha256:${hex(64)} done`, `#${n} naming to docker.io/library/shop:latest done`, `#${n} DONE 1.2s`);
  return { cmd: 'docker build .', text: out.join('\n') };
}

function sloppyClaudeMd() {
  const text = `# Project Guidelines

<!-- Maintainer note: last reviewed by the platform team. -->

Welcome! In today's fast-paced world of software development, it's important to note that following these guidelines is crucial.

## Overview

This project is a **robust**, **seamless**, cutting-edge e-commerce platform. We leverage TypeScript and utilize a wide range of tools in order to deliver a world-class experience.

## Rules

- You must always run the tests before committing.
- You must always run the tests before committing.
- Please make sure to use "pnpm" instead of npm.
- You should never commit secrets.
- It should be noted that we use ESLint and Prettier.
- Please note that all API handlers live in \`src/api\`.
- Due to the fact that we deploy on Fly.io, please make sure that you test with \`fly deploy --dry-run\`.

---

## Architecture

Basically, the app is split into modules. Each module essentially has a service, routes and a model. At the end of the day, the service layer is where business logic lives.

\`\`\`json
{
  "modules": ["auth", "billing", "cart", "checkout"],
  "runtime": "node20",
  "deploy": "fly.io"
}
\`\`\`

## Final Notes

Needless to say, code quality matters. Feel free to ask if anything is unclear. I hope this helps! Happy coding!
`;
  return { text };
}

// ---- data / JVM stack (appended after the originals so their random sequence is unchanged)

const SPARK_FRAMES = [
  'org.apache.spark.sql.execution.datasources.FileFormatWriter$.executeTask(FileFormatWriter.scala:{n})',
  'org.apache.spark.sql.execution.datasources.WriteFilesExec.$anonfun$doExecuteWrite$1(WriteFiles.scala:{n})',
  'org.apache.spark.rdd.RDD.$anonfun$mapPartitionsInternal$2(RDD.scala:{n})',
  'org.apache.spark.rdd.MapPartitionsRDD.compute(MapPartitionsRDD.scala:{n})',
  'org.apache.spark.rdd.RDD.computeOrReadCheckpoint(RDD.scala:{n})',
  'org.apache.spark.rdd.RDD.iterator(RDD.scala:{n})',
  'org.apache.spark.scheduler.ResultTask.runTask(ResultTask.scala:{n})',
  'org.apache.spark.scheduler.Task.run(Task.scala:{n})',
  'org.apache.spark.executor.Executor$TaskRunner.$anonfun$run$3(Executor.scala:{n})',
  'org.apache.spark.util.Utils$.tryWithSafeFinally(Utils.scala:{n})',
  'org.apache.spark.executor.Executor$TaskRunner.run(Executor.scala:{n})',
  'java.util.concurrent.ThreadPoolExecutor.runWorker(ThreadPoolExecutor.java:{n})',
  'java.util.concurrent.ThreadPoolExecutor$Worker.run(ThreadPoolExecutor.java:{n})',
  'java.lang.Thread.run(Thread.java:{n})',
];
const frames = (indent = '\t') => SPARK_FRAMES.map((f) => `${indent}at ${f.replace('{n}', Math.floor(rnd() * 900 + 20))}`);

function sparkSubmit() {
  const out = [];
  let t = 0;
  const ts = () => {
    t += Math.floor(rnd() * 3);
    return `26/12/19 13:${String(21 + Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
  };
  const info = (logger, msg) => out.push(`${ts()} INFO ${logger}: ${msg}`);
  out.push(`${ts()} WARN NativeCodeLoader: Unable to load native-hadoop library for your platform... using builtin-java classes where applicable`);
  info('SparkContext', 'Running Spark version 3.5.1');
  info('ResourceUtils', '==============================================================');
  info('ResourceUtils', 'No custom resources configured for spark.driver.');
  info('SparkContext', 'Submitted application: orders_daily_rollup');
  for (const l of ['SecurityManager', 'Utils', 'SparkEnv', 'BlockManagerMasterEndpoint', 'DiskBlockManager', 'MemoryStore', 'SparkEnv', 'Utils']) info(l, pick(['Changing view acls to: spark', 'Successfully started service', 'Registering MapOutputTracker', 'Using org.apache.spark.storage.DefaultTopologyMapper for getting topology information', 'Created local directory at /tmp/blockmgr-' + hex(8), 'MemoryStore started with capacity 434.4 MiB']));
  info('Utils', "Successfully started service 'SparkUI' on port 4040.");
  info('Executor', 'Starting executor ID driver on host 10.0.3.17');
  for (let stage = 0; stage < 6; stage++) {
    info('DAGScheduler', `Got job ${stage} (save at OrdersRollup.scala:${88 + stage}) with 24 output partitions`);
    info('DAGScheduler', `Final stage: ResultStage ${stage} (save at OrdersRollup.scala:${88 + stage})`);
    info('DAGScheduler', `Submitting ${24} missing tasks from ResultStage ${stage}`);
    info('TaskSchedulerImpl', `Adding task set ${stage}.0 with 24 tasks resource profile 0`);
    for (let task = 0; task < 24; task++) {
      info('TaskSetManager', `Starting task ${task}.0 in stage ${stage}.0 (TID ${stage * 24 + task}) (10.0.3.17, executor driver, partition ${task}, PROCESS_LOCAL, 9${Math.floor(rnd() * 900)} bytes)`);
      info('Executor', `Running task ${task}.0 in stage ${stage}.0 (TID ${stage * 24 + task})`);
      if (stage === 3 && task % 6 === 0) out.push(`${ts()} WARN ParquetOutputFormat: Setting parquet.block.size to 134217728 overrides the default page size for partition ${task}`);
      if (stage === 5 && task === 17) break;
      info('Executor', `Finished task ${task}.0 in stage ${stage}.0 (TID ${stage * 24 + task}). ${Math.floor(rnd() * 4000 + 1000)} bytes result sent to driver`);
      info('TaskSetManager', `Finished task ${task}.0 in stage ${stage}.0 (TID ${stage * 24 + task}) in ${Math.floor(rnd() * 900 + 40)} ms on 10.0.3.17 (executor driver) (${task + 1}/24)`);
    }
    if (stage < 5) {
      info('TaskSchedulerImpl', `Removed TaskSet ${stage}.0, whose tasks have all completed, from pool`);
      info('DAGScheduler', `ResultStage ${stage} (save at OrdersRollup.scala:${88 + stage}) finished in ${(rnd() * 9 + 1).toFixed(3)} s`);
      info('DAGScheduler', `Job ${stage} finished: save at OrdersRollup.scala:${88 + stage}, took ${(rnd() * 9 + 1).toFixed(6)} s`);
    }
  }
  out.push(`${ts()} ERROR Executor: Exception in task 17.0 in stage 5.0 (TID 137)`);
  out.push('org.apache.spark.SparkArithmeticException: [CAST_OVERFLOW] The value 3000000000L of the type "BIGINT" cannot be cast to "INT" due to an overflow. Use `try_cast` to tolerate overflow and return NULL instead.');
  out.push('\tat org.apache.spark.sql.errors.QueryExecutionErrors$.castingCauseOverflowError(QueryExecutionErrors.scala:182)');
  out.push('\tat org.apache.spark.sql.catalyst.expressions.Cast.$anonfun$castToInt$7(Cast.scala:1004)');
  out.push('\tat org.apache.spark.sql.catalyst.expressions.GeneratedClass$GeneratedIteratorForCodegenStage2.processNext(Unknown Source)');
  out.push('\tat com.acme.etl.OrdersRollup$.$anonfun$rollup$3(OrdersRollup.scala:142)');
  out.push('\tat com.acme.etl.OrdersRollup$.rollup(OrdersRollup.scala:131)');
  out.push(...frames());
  out.push(`${ts()} WARN TaskSetManager: Lost task 17.0 in stage 5.0 (TID 137) (10.0.3.17 executor driver): org.apache.spark.SparkArithmeticException: [CAST_OVERFLOW] The value 3000000000L of the type "BIGINT" cannot be cast to "INT" due to an overflow.`);
  out.push(`${ts()} ERROR TaskSetManager: Task 17 in stage 5.0 failed 1 times; aborting job`);
  info('TaskSchedulerImpl', 'Cancelling stage 5');
  info('DAGScheduler', 'ResultStage 5 (save at OrdersRollup.scala:93) failed in 4.112 s due to Job aborted due to stage failure');
  info('DAGScheduler', 'Job 5 failed: save at OrdersRollup.scala:93, took 4.130211 s');
  out.push('Exception in thread "main" org.apache.spark.SparkException: Job aborted due to stage failure: Task 17 in stage 5.0 failed 1 times, most recent failure: Lost task 17.0 in stage 5.0 (TID 137): org.apache.spark.SparkArithmeticException: [CAST_OVERFLOW] The value 3000000000L of the type "BIGINT" cannot be cast to "INT" due to an overflow.');
  out.push('\tat org.apache.spark.scheduler.DAGScheduler.failJobAndIndependentStages(DAGScheduler.scala:2856)');
  for (let i = 0; i < 18; i++) out.push(`\tat org.apache.spark.scheduler.DAGScheduler.$anonfun$abortStage$${i}(DAGScheduler.scala:${2792 + i})`);
  out.push('\tat com.acme.etl.OrdersRollup$.main(OrdersRollup.scala:93)');
  out.push('\tat com.acme.etl.OrdersRollup.main(OrdersRollup.scala)');
  out.push(...frames().slice(11));
  out.push('Caused by: org.apache.spark.SparkArithmeticException: [CAST_OVERFLOW] The value 3000000000L of the type "BIGINT" cannot be cast to "INT" due to an overflow.');
  out.push('\tat org.apache.spark.sql.errors.QueryExecutionErrors$.castingCauseOverflowError(QueryExecutionErrors.scala:182)');
  out.push('\tat com.acme.etl.OrdersRollup$.$anonfun$rollup$3(OrdersRollup.scala:142)');
  out.push(...frames().slice(0, 9));
  out.push('\t... 3 more');
  info('SparkContext', 'Invoking stop() from shutdown hook');
  info('SparkUI', 'Stopped Spark web UI at http://10.0.3.17:4040');
  for (const l of ['MapOutputTrackerMasterEndpoint', 'MemoryStore', 'BlockManager', 'BlockManagerMaster', 'OutputCommitCoordinator$OutputCommitCoordinatorEndpoint']) info(l, 'stopped!');
  info('SparkContext', 'Successfully stopped SparkContext');
  info('ShutdownHookManager', 'Shutdown hook called');
  info('ShutdownHookManager', `Deleting directory /tmp/spark-${hex(8)}-${hex(4)}`);
  return { cmd: 'spark-submit --class com.acme.etl.OrdersRollup target/orders-rollup.jar --date 2026-12-18', text: out.join('\n') };
}

function mavenTest() {
  const out = ['[INFO] Scanning for projects...', '[INFO] ', '[INFO] ----------------------< com.acme:orders-service >-----------------------', '[INFO] Building orders-service 1.4.0-SNAPSHOT', '[INFO]   from pom.xml', '[INFO] --------------------------------[ jar ]---------------------------------'];
  const deps = ['org/springframework/boot/spring-boot-starter-web/3.3.2/spring-boot-starter-web-3.3.2.pom', 'com/fasterxml/jackson/core/jackson-databind/2.17.2/jackson-databind-2.17.2.jar', 'org/junit/jupiter/junit-jupiter-api/5.10.3/junit-jupiter-api-5.10.3.jar', 'org/mockito/mockito-core/5.12.0/mockito-core-5.12.0.jar', 'org/postgresql/postgresql/42.7.3/postgresql-42.7.3.jar'];
  for (let i = 0; i < 80; i++) {
    const d = pick(deps);
    out.push(`[INFO] Downloading from central: https://repo.maven.apache.org/maven2/${d}`);
    out.push(`[INFO] Downloaded from central: https://repo.maven.apache.org/maven2/${d} (${Math.floor(rnd() * 900 + 4)} kB at ${(rnd() * 9).toFixed(1)} MB/s)`);
  }
  for (const [plugin, goal] of [['maven-resources-plugin:3.3.1', 'resources'], ['maven-compiler-plugin:3.13.0', 'compile'], ['maven-resources-plugin:3.3.1', 'testResources'], ['maven-compiler-plugin:3.13.0', 'testCompile'], ['maven-surefire-plugin:3.2.5', 'test']]) {
    out.push('[INFO] ', `[INFO] --- ${plugin}:${goal} (default-${goal}) @ orders-service ---`);
    if (goal.includes('esources')) out.push('[INFO] Copying 3 resources from src/main/resources to target/classes');
    if (goal.includes('ompile')) out.push('[INFO] Recompiling the module because of changed source code.', `[INFO] Compiling ${Math.floor(rnd() * 80 + 20)} source files with javac [debug release 21] to target/classes`);
  }
  out.push('[WARNING] /src/main/java/com/acme/orders/LegacyMapper.java: Some input files use or override a deprecated API.');
  out.push('[INFO] ', '[INFO] -------------------------------------------------------', '[INFO]  T E S T S', '[INFO] -------------------------------------------------------');
  const classes = ['OrderServiceTest', 'OrderControllerTest', 'PricingTest', 'RefundPolicyTest', 'InventoryClientTest', 'OrderRepositoryTest', 'TaxCalculatorTest', 'DiscountRulesTest', 'ShipmentTest', 'AuditLogTest', 'CurrencyTest', 'CartTest'];
  for (const c of classes) {
    out.push(`[INFO] Running com.acme.orders.${c}`);
    if (c === 'RefundPolicyTest') {
      out.push(`[ERROR] Tests run: 9, Failures: 1, Errors: 0, Skipped: 0, Time elapsed: 0.412 s <<< FAILURE! -- in com.acme.orders.${c}`);
      out.push(`[ERROR] com.acme.orders.${c}.partialRefundKeepsShipping -- Time elapsed: 0.031 s <<< FAILURE!`);
      out.push('org.opentest4j.AssertionFailedError: expected: <12.50> but was: <0.00>');
      out.push('\tat org.junit.jupiter.api.AssertionFailureBuilder.build(AssertionFailureBuilder.java:151)');
      out.push('\tat org.junit.jupiter.api.AssertionFailureBuilder.buildAndThrow(AssertionFailureBuilder.java:132)');
      out.push('\tat org.junit.jupiter.api.AssertEquals.failNotEqual(AssertEquals.java:197)');
      out.push('\tat org.junit.jupiter.api.Assertions.assertEquals(Assertions.java:1145)');
      out.push(`\tat com.acme.orders.${c}.partialRefundKeepsShipping(${c}.java:58)`);
      for (let i = 0; i < 22; i++) out.push(`\tat ${pick(['java.base/java.lang.reflect.Method.invoke(Method.java:580)', 'org.junit.platform.commons.util.ReflectionUtils.invokeMethod(ReflectionUtils.java:728)', 'org.junit.jupiter.engine.execution.MethodInvocation.proceed(MethodInvocation.java:60)', 'org.junit.jupiter.engine.descriptor.TestMethodTestDescriptor.execute(TestMethodTestDescriptor.java:156)', 'org.junit.platform.engine.support.hierarchical.NodeTestTask.executeRecursively(NodeTestTask.java:146)', 'org.apache.maven.surefire.junitplatform.JUnitPlatformProvider.invoke(JUnitPlatformProvider.java:153)'])}`);
      out.push('');
    } else out.push(`[INFO] Tests run: ${Math.floor(rnd() * 20 + 3)}, Failures: 0, Errors: 0, Skipped: 0, Time elapsed: ${(rnd() * 2).toFixed(3)} s -- in com.acme.orders.${c}`);
  }
  out.push('[INFO] ', '[INFO] Results:', '[INFO] ', '[ERROR] Failures: ', '[ERROR]   RefundPolicyTest.partialRefundKeepsShipping:58 expected: <12.50> but was: <0.00>', '[INFO] ', '[ERROR] Tests run: 131, Failures: 1, Errors: 0, Skipped: 2', '[INFO] ');
  out.push('[INFO] ------------------------------------------------------------------------', '[INFO] BUILD FAILURE', '[INFO] ------------------------------------------------------------------------', '[INFO] Total time:  41.873 s', '[INFO] Finished at: 2026-12-19T13:24:11-05:00', '[INFO] ------------------------------------------------------------------------');
  out.push('[ERROR] Failed to execute goal org.apache.maven.plugins:maven-surefire-plugin:3.2.5:test (default-test) on project orders-service: There are test failures.', '[ERROR] ', '[ERROR] Please refer to /app/target/surefire-reports for the individual test results.');
  return { cmd: 'mvn test', text: out.join('\n') };
}

function airflowTask() {
  const out = [];
  let s = 0;
  const line = (file, lv, msg) => out.push(`[2026-12-19T13:${String(30 + Math.floor(s / 60)).padStart(2, '0')}:${String(s++ % 60).padStart(2, '0')}.${String(Math.floor(rnd() * 999)).padStart(3, '0')}+0000] {${file}} ${lv} - ${msg}`);
  line('dagbag.py:588', 'INFO', 'Filling up the DagBag from /opt/airflow/dags');
  line('taskinstance.py:2076', 'INFO', 'Dependencies all met for dep_context=non-requeueable deps ti=<TaskInstance: orders_daily.load_orders manual__2026-12-19T13:29:58+00:00 [queued]>');
  line('taskinstance.py:2306', 'INFO', 'Starting attempt 1 of 3');
  line('taskinstance.py:2330', 'INFO', 'Executing <Task(PythonOperator): load_orders> on 2026-12-19 13:29:58+00:00');
  for (let i = 0; i < 90; i++) line(pick(['load_orders.py:41', 'load_orders.py:57', 'base.py:84', 'postgres.py:168', 's3.py:212']), 'INFO', pick([`Fetched page ${i} of orders (500 rows)`, `Using connection ID 'warehouse' for task execution.`, `Uploading s3://acme-raw/orders/2026-12-18/part-${String(i).padStart(4, '0')}.parquet`, `Batch ${i}: 500 rows staged`, 'Running statement: INSERT INTO staging.orders ...']));
  line('load_orders.py:63', 'WARNING', '14 orders have a NULL currency; defaulting to CAD');
  line('taskinstance.py:2905', 'ERROR', 'Task failed with exception');
  out.push('Traceback (most recent call last):');
  out.push('  File "/opt/airflow/dags/load_orders.py", line 71, in load_orders');
  out.push('    hook.insert_rows("staging.orders", rows, target_fields=COLUMNS)');
  out.push('  File "/home/airflow/.local/lib/python3.11/site-packages/airflow/providers/common/sql/hooks/sql.py", line 642, in insert_rows');
  out.push('    cur.execute(sql, values)');
  out.push('psycopg2.errors.UniqueViolation: duplicate key value violates unique constraint "orders_pkey"');
  out.push('DETAIL:  Key (order_id)=(88412) already exists.');
  line('taskinstance.py:1206', 'INFO', 'Marking task as UP_FOR_RETRY. dag_id=orders_daily, task_id=load_orders, run_id=manual__2026-12-19T13:29:58+00:00, execution_date=20261219T132958, start_date=20261219T133000, end_date=20261219T133131');
  line('standard_task_runner.py:110', 'ERROR', 'Failed to execute job 4412 for task load_orders (duplicate key value violates unique constraint "orders_pkey"; 4401)');
  line('local_task_job_runner.py:240', 'INFO', 'Task exited with return code 1');
  return { cmd: 'airflow tasks test orders_daily load_orders 2026-12-18', text: out.join('\n') };
}

function dbtRun() {
  const out = ['13:40:01  Running with dbt=1.8.4', '13:40:02  Registered adapter: snowflake=1.8.3', '13:40:03  Found 48 models, 162 data tests, 6 seeds, 12 sources, 731 macros', '13:40:03  ', '13:40:05  Concurrency: 8 threads (target=\'dev\')', '13:40:05  '];
  const names = ['stg_orders', 'stg_customers', 'stg_payments', 'stg_refunds', 'int_order_items', 'int_payments_pivoted', 'dim_customers', 'fct_orders', 'fct_daily_revenue', 'rpt_refund_rate'];
  const N = 48;
  for (let i = 1; i <= N; i++) {
    const m = `analytics.${pick(names)}_${i}`;
    const kind = pick(['view', 'table', 'incremental']);
    const dots = '.'.repeat(Math.max(4, 50 - m.length));
    out.push(`13:40:${String(5 + Math.floor(i / 2)).padStart(2, '0')}  ${i} of ${N} START sql ${kind} model ${m} ${dots} [RUN]`);
    if (i === 31) out.push(`13:40:${String(6 + Math.floor(i / 2)).padStart(2, '0')}  ${i} of ${N} ERROR creating sql ${kind} model ${m} ${dots} [ERROR in 1.21s]`);
    else if (i > 40) out.push(`13:40:${String(6 + Math.floor(i / 2)).padStart(2, '0')}  ${i} of ${N} SKIP relation ${m} ${dots} [SKIP]`);
    else out.push(`13:40:${String(6 + Math.floor(i / 2)).padStart(2, '0')}  ${i} of ${N} OK created sql ${kind} model ${m} ${dots} [${pick(['SUCCESS 1', 'OK', 'SUCCESS 4120'])} in ${(rnd() * 4).toFixed(2)}s]`);
  }
  out.push('13:41:02  ', '13:41:02  Finished running 30 table models, 18 view models in 0 hours 0 minutes and 59.10 seconds (59.10s).', '13:41:02  ', '13:41:02  Completed with 1 error and 0 warnings:', '13:41:02  ');
  out.push('13:41:02    Database Error in model fct_daily_revenue_31 (models/marts/fct_daily_revenue.sql)', "  002003 (42S02): SQL compilation error: Object 'ANALYTICS.STG_FX_RATES' does not exist or not authorized.", '  compiled code at target/run/shop/models/marts/fct_daily_revenue.sql', '13:41:02  ', '13:41:02  Done. PASS=39 WARN=0 ERROR=1 SKIP=8 TOTAL=48');
  return { cmd: 'dbt run', text: out.join('\n') };
}

function psqlResult() {
  const out = [' order_id | customer_id | currency |  amount  |     created_at      ', '----------+-------------+----------+----------+---------------------'];
  for (let i = 0; i < 2000; i++) {
    const cur = i % 211 === 0 ? '' : pick(['CAD', 'USD', 'EUR']);
    out.push(` ${String(88000 + i).padStart(8)} | ${String(Math.floor(rnd() * 90000)).padStart(11)} | ${(cur || 'NULL').padEnd(8)} | ${(rnd() * 900 + 5).toFixed(2).padStart(8)} | 2026-12-${String(1 + (i % 18)).padStart(2, '0')} ${String(Math.floor(rnd() * 24)).padStart(2, '0')}:${String(Math.floor(rnd() * 60)).padStart(2, '0')}:00`);
  }
  out.push('(2000 rows)', '');
  return { cmd: 'psql -d warehouse -c "select * from staging.orders where created_at >= \'2026-12-01\'"', text: out.join('\n') };
}

function writeAll(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const all = { jest: jest(), npmInstall: npmInstall(), gitLog: gitLog(), gitStatus: gitStatus(), tsc: tsc(), pytest: pytest(), docker: docker(), claudeMd: sloppyClaudeMd(), spark: sparkSubmit(), maven: mavenTest(), airflow: airflowTask(), dbt: dbtRun(), psql: psqlResult() };
  for (const [k, v] of Object.entries(all)) fs.writeFileSync(path.join(dir, `${k}.txt`), v.text);
  return all;
}

module.exports = { writeAll };
