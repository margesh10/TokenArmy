'use strict';
// Log-shaped output: Spark / Hadoop / Kafka (log4j), Airflow, Python logging, container logs,
// Maven and sbt ("[INFO]"/"[info]"), dbt. Plus JVM stack-trace folding.
//
// What is kept, always: every WARN/ERROR/FATAL line, every line matching SIGNAL, every line that
// is not a log line (the job's own printed output: df.show() tables, print(), results), stack
// traces (folded, see below), and milestone lines (job finished, task marked SUCCESS, BUILD
// FAILURE, totals). What goes: INFO/DEBUG/TRACE chatter, summarised by level and by logger so
// the agent knows what was there without opening the raw log.
//
// Filters return null when the output is not log-shaped, so they can be tried on anything.

const { SIGNAL } = require('./squeeze-signal');

// ---------------------------------------------------------------- JVM stack traces

const FRAME = /^\s+at\s+([\w$.<>/-]+)\(.*\)\s*$/;
const MORE = /^\s+\.\.\. \d+ (more|common frames omitted)\s*$/;
// Frames from these packages are the platform, not the user's code. The first few frames of a
// trace are kept whatever they are (they say where it was thrown), and so is every frame outside
// these packages: that is where the fix usually goes.
const FRAMEWORK = /^(java|javax|jdk|sun|com\.sun|scala|kotlin|org\.apache\.(spark|hadoop|hive|kafka|flink|parquet|arrow|maven|commons|log4j|logging|calcite|zookeeper|thrift|http)|org\.junit|junit|org\.scalatest|org\.gradle|org\.testng|org\.mockito|org\.springframework|org\.eclipse\.jetty|org\.glassfish|org\.slf4j|io\.netty|akka|org\.apache\.pekko|py4j|com\.databricks|com\.google\.common|com\.fasterxml|org\.codehaus|io\.delta|software\.amazon|com\.amazonaws|reactor|io\.grpc|okhttp3|feign|net\.bytebuddy|cats\.effect|zio)\./;
const HEAD_FRAMES = 3;
const MAX_USER_FRAMES = 12;

const pkgOf = (cls) => cls.split('.').slice(0, cls.startsWith('org.') || cls.startsWith('com.') || cls.startsWith('io.') ? 3 : 2).join('.');

// Folds every run of `at …` frames. Never touches the exception line, "Caused by:" or
// "Suppressed:" lines, or "... N more".
function foldTraces(lines) {
  const out = [];
  let folded = 0;
  let i = 0;
  while (i < lines.length) {
    if (!FRAME.test(lines[i])) {
      out.push(lines[i++]);
      continue;
    }
    let j = i;
    while (j < lines.length && FRAME.test(lines[j])) j++;
    const run = lines.slice(i, j);
    if (run.length <= HEAD_FRAMES + 2) {
      out.push(...run);
    } else {
      let hidden = [];
      let users = 0;
      const flush = () => {
        if (!hidden.length) return;
        if (hidden.length <= 2) {
          // A marker would be as long as what it hides.
          out.push(...hidden);
          hidden = [];
          return;
        }
        const pk = new Map();
        for (const h of hidden) {
          const p = pkgOf(h.match(FRAME)[1]);
          pk.set(p, (pk.get(p) || 0) + 1);
        }
        const top = [...pk].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([p]) => `${p}.*`).join(', ');
        const indent = (hidden[0].match(/^\s*/) || [''])[0];
        out.push(`${indent}… ${hidden.length} framework frame${hidden.length === 1 ? '' : 's'} (${top})`);
        folded += hidden.length;
        hidden = [];
      };
      run.forEach((f, k) => {
        const cls = f.match(FRAME)[1];
        if (k < HEAD_FRAMES || (!FRAMEWORK.test(cls) && users++ < MAX_USER_FRAMES)) {
          flush();
          out.push(f);
        } else hidden.push(f);
      });
      flush();
    }
    i = j;
  }
  return { lines: out, folded };
}

// ---------------------------------------------------------------- timestamped / levelled logs

const LEVELS = 'TRACE|DEBUG|FINE|FINER|FINEST|INFO|NOTICE|CONFIG|WARN|WARNING|ERROR|SEVERE|FATAL|CRITICAL';
const QUIET = /^(TRACE|DEBUG|FINE|FINER|FINEST|INFO|NOTICE|CONFIG)$/;
const TS = /^\s*(\[?\d{2,4}[-/]\d{2}[-/]\d{2}[T ,]?\s*\d{2}:\d{2}(:\d{2})?|\[?\d{2}:\d{2}:\d{2}|[A-Z][a-z]{2} \d{1,2} \d{2}:\d{2}:\d{2}|\d{10,13}\b|[IWEF]\d{4} \d{2}:\d{2})/;
// The level and, when the format has one, the logger. Tried in order on the first ~160 chars.
const SHAPES = [
  // log4j / Spark / Hadoop: "24/12/19 13:21:02 INFO SparkContext: Running Spark version 3.5.1"
  // log4j2 / logback:       "2026-12-19 13:21:02,123 INFO  [main] o.a.k.c.Config - …"
  new RegExp(`^\\S.*?\\b(${LEVELS})\\b\\s*(?:\\[[^\\]]*\\]\\s*)?([\\w$.]+(?:\\.[\\w$]+)*)?(?:\\s*[:-]\\s|\\s+-\\s)`),
  // Airflow: "[2026-12-19T13:00:00.000+0000] {taskinstance.py:1157} INFO - Dependencies all met"
  new RegExp(`^\\[[^\\]]+\\]\\s*\\{([\\w.]+):\\d+\\}\\s*(${LEVELS})\\b`),
  // Python logging default: "INFO:airflow.task:Starting attempt 1"
  new RegExp(`^(${LEVELS}):([\\w.]+):`),
  // glog / k8s: "I1219 13:21:02.123456   1 controller.go:42] synced"
  /^([IWEF])\d{4} \d{2}:\d{2}:\d{2}\.\d+\s+\d+\s+([\w.-]+):\d+\]/,
  // logfmt / JSON-ish: level=info msg=… / "level":"info"
  new RegExp(`(?:\\blevel=|"level"\\s*:\\s*")(${LEVELS})\\b`, 'i'),
];
const GLOG = { I: 'INFO', W: 'WARN', E: 'ERROR', F: 'FATAL' };

const ANY_LEVEL = new RegExp(`\\b(${LEVELS})\\b`);
const BARE = /^\s*\[?(TRACE|DEBUG|INFO|WARN|WARNING|ERROR|FATAL)\]?[\s:]/;

function parse(line) {
  const head = line.slice(0, 160);
  let m = head.match(SHAPES[1]);
  if (m) return { level: m[2].toUpperCase(), logger: m[1] };
  m = head.match(SHAPES[2]);
  if (m) return { level: m[1].toUpperCase(), logger: m[2] };
  m = head.match(SHAPES[3]);
  if (m) return { level: GLOG[m[1]], logger: m[2] };
  m = head.match(SHAPES[4]);
  if (m) return { level: m[1].toUpperCase(), logger: '' };
  m = head.match(BARE);
  if (m) return { level: m[1].toUpperCase(), logger: '' };
  // Timestamp first, then a level word near the start of the line.
  const ts = head.match(TS);
  if (!ts) return null;
  const rest = head.slice(ts[0].length, ts[0].length + 70);
  m = rest.match(ANY_LEVEL);
  if (!m) return null;
  const lg = head.match(SHAPES[0]);
  return { level: m[1].toUpperCase(), logger: lg && lg[1].toUpperCase() === m[1].toUpperCase() ? (lg[2] || '').split('.').pop() : '' };
}

// INFO lines worth keeping: they say what happened, not how.
const MILESTONE = /\b(Job \d+ finished|took [\d.]+ ?s\b|Submitted application|Final app status|final status:|application_\d+_\d+ .*(state|status)|Marking task as|Task exited with return code|exit(ed)? with (code|status)|Successfully stopped SparkContext|Running Spark version|Spark web UI|Bound SparkUI|Starting job:|Stage \d+ \([^)]*\) finished|Shutdown hook called|Done\b|Completed in|Started .* in [\d.]+ seconds|Tomcat started|Executing <Task|DagRun Finished|state=(success|failed)|SUCCESS\b|returned \d+ rows?|rows? (written|inserted|affected))/i;

// INFO messages that contain a SIGNAL word but report nothing wrong.
const BENIGN = /\b(Submitting \d+ missing tasks|Missing parents: List\(\)|missing parents|Registering RDD|No custom resources|spark\.\S+ is not set|with 0 (failed|errors?)|errors=0|failures=0)\b/i;

function logStream(out, { minLines = 30, minShare = 0.5 } = {}) {
  const lines = out.split('\n');
  const parsed = lines.map(parse);
  const logged = parsed.filter(Boolean).length;
  const nonBlank = lines.filter((l) => l.trim()).length;
  if (logged < minLines || logged < nonBlank * minShare) return null;

  const kept = [];
  const levels = new Map();
  const loggers = new Map();
  const warnSeen = new Map(); // shape -> index in kept, for repeated warnings
  let hidden = 0;
  let droppingContinuation = false;
  const shape = (l) => l.replace(/^.*?\b(WARN|WARNING)\b/, '$1').replace(/\d+(\.\d+)?/g, '#').trim();
  lines.forEach((l, i) => {
    const p = parsed[i];
    if (!p) {
      // An indented continuation of a hidden INFO line (a multi-line message) goes with it;
      // everything else that isn't a log line is the job's own output and stays.
      if (droppingContinuation && /^\s+\S/.test(l) && !SIGNAL.test(l) && !FRAME.test(l)) {
        hidden++;
        return;
      }
      droppingContinuation = false;
      kept.push(l);
      return;
    }
    droppingContinuation = false;
    if (QUIET.test(p.level) && (!SIGNAL.test(l) || BENIGN.test(l)) && !MILESTONE.test(l)) {
      hidden++;
      levels.set(p.level, (levels.get(p.level) || 0) + 1);
      if (p.logger) loggers.set(p.logger, (loggers.get(p.logger) || 0) + 1);
      droppingContinuation = true;
      return;
    }
    // The same warning over and over (one per partition, per task, per retry): keep the first,
    // count the rest.
    if (/^WARN/.test(p.level)) {
      const sh = shape(l);
      if (warnSeen.has(sh)) {
        const e = warnSeen.get(sh);
        e.n++;
        hidden++;
        return;
      }
      warnSeen.set(sh, { at: kept.length, n: 1 });
    }
    kept.push(l);
  });
  for (const e of warnSeen.values()) if (e.n > 1) kept[e.at] += `  (×${e.n})`;
  if (hidden < 10) return null;

  const { lines: foldedLines } = foldTraces(kept);
  const lv = [...levels].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k}×${n}`).join(' ');
  const top = [...loggers].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, n]) => `${k}×${n}`).join(', ');
  const header = `[tokenarmy] ${hidden} log lines hidden${lv ? ` (${lv})` : ''}${top ? `; most from ${top}` : ''}. Warnings, errors and the job's own output are below.`;
  return [header, ...foldedLines].join('\n');
}

// ---------------------------------------------------------------- Maven / sbt / Gradle

// "[INFO] …", "[info] …", "[WARNING]", "[warn]", "[ERROR]", "[error]", "[success]".
const BRACKET = /^\[(INFO|info|WARNING|WARN|warn|ERROR|error|success|DEBUG|debug)\]\s?(.*)$/;
const BUILD_KEEP = /^(BUILD (SUCCESS|FAILURE)|Total time|Finished at|Reactor Summary|Results:|Tests run:.*,\s*Failures: [1-9]|Tests run:.*,\s*Errors: [1-9]|Tests run: \d+, Failures: \d+, Errors: \d+, Skipped: \d+\s*$|Tests: succeeded|Passed: Total|Failed: Total|\*\*\* .*(FAILED|ABORTED)|All tests passed|Failed tests:|Error during tests:|Run completed in|Suites: completed|Total number of tests run|Building .*\[\d+\/\d+\]|.*\b(SUCCESS|FAILURE|SKIPPED) \[\s*[\d.:]+\s*\w*\]$)/;
const PASSING_TEST = /^(Tests run: \d+, Failures: 0, Errors: 0, Skipped: \d+, Time elapsed: .*-{1,2} in |- [^*]+$|\+ )/;

function bracketLog(out) {
  const lines = out.split('\n');
  const tagged = lines.filter((l) => BRACKET.test(l)).length;
  if (tagged < 20) return null;
  const kept = [];
  const counts = new Map();
  let passing = 0;
  const warnSeen = new Map();
  let hidden = 0;
  const bump = (k) => counts.set(k, (counts.get(k) || 0) + 1);
  for (const l of lines) {
    const m = l.match(BRACKET);
    if (!m) {
      kept.push(l);
      continue;
    }
    const lv = m[1].toLowerCase();
    const msg = m[2].trim();
    const passed = PASSING_TEST.test(msg);
    if ((lv === 'info' || lv === 'debug') && (passed || !SIGNAL.test(msg)) && !BUILD_KEEP.test(msg)) {
      hidden++;
      if (passed) passing++;
      else if (/^(Running [\w$.]+|Test \S+ started|Test run finished)$/.test(msg)) bump('test class started');
      else if (/^Download(ing|ed)|^Resolving|^Fetching|^downloading/i.test(msg)) bump('download');
      else if (/^---.*---$|^>>>|^<<</.test(msg)) bump('plugin step');
      else if (/^Compiling|^compiling|^Changes detected|^Nothing to compile|^Recompiling|^done compiling/.test(msg)) bump('compile');
      else if (/^(loading|Loading|welcome to sbt|set current project|Updating)/.test(msg)) bump('setup');
      else if (msg === '' || /^-+$/.test(msg)) bump('separator');
      else bump('other');
      continue;
    }
    if ((lv === 'warning' || lv === 'warn') && !/^\s*$/.test(msg)) {
      const sh = msg.replace(/\d+/g, '#');
      if (warnSeen.has(sh)) {
        warnSeen.get(sh).n++;
        hidden++;
        continue;
      }
      warnSeen.set(sh, { at: kept.length, n: 1 });
    }
    kept.push(l);
  }
  for (const e of warnSeen.values()) if (e.n > 1) kept[e.at] += `  (×${e.n})`;
  if (hidden < 10) return null;
  const parts = [];
  if (passing) parts.push(`passing tests×${passing}`);
  for (const [k, n] of [...counts].sort((a, b) => b[1] - a[1])) if (k !== 'separator') parts.push(`${k}×${n}`);
  const { lines: folded } = foldTraces(kept);
  return [`[tokenarmy] ${hidden} [INFO] lines hidden (${parts.join(', ')}). Warnings, errors, failures and totals are below.`, ...folded].join('\n');
}

// ---------------------------------------------------------------- dbt

// "12:01:03  1 of 40 START sql view model analytics.stg_orders ........ [RUN]"
// "12:01:03  1 of 40 OK created sql view model analytics.stg_orders ... [OK in 0.52s]"
// "12:01:03  2 of 40 PASS not_null_orders_id ........................... [PASS in 0.10s]"
const DBT_NODE = /^\s*(?:\d{2}:\d{2}:\d{2}(?:\.\d+)?\s+)?\d+ of \d+ (START|OK|PASS|SKIP|WARN|FAIL|ERROR)\b/;
function dbt(out) {
  const lines = out.split('\n');
  const nodes = lines.filter((l) => DBT_NODE.test(l)).length;
  if (nodes < 10) return null;
  const skipTotal = lines.filter((l) => (l.match(DBT_NODE) || [])[1] === 'SKIP').length;
  const kept = [];
  let started = 0;
  let ok = 0;
  const skipNames = [];
  for (const l of lines) {
    const m = l.match(DBT_NODE);
    if (!m) {
      kept.push(l);
      continue;
    }
    if (m[1] === 'START') started++;
    else if (m[1] === 'OK' || m[1] === 'PASS') ok++;
    else if (m[1] === 'SKIP' && skipTotal > 8) skipNames.push((l.match(/SKIP\s+(?:relation\s+)?(?:\S+\s+)*?([\w.]+)\s+\.{2,}/) || [])[1] || '?');
    else kept.push(l);
  }
  const res = [`[tokenarmy] dbt: ${ok} node${ok === 1 ? '' : 's'} OK/PASS and ${started} START line${started === 1 ? '' : 's'} hidden. WARN, FAIL, ERROR and SKIP are below.`];
  if (skipNames.length) res.push(`SKIP ×${skipNames.length} (upstream failed): ${skipNames.slice(0, 20).join(', ')}${skipNames.length > 20 ? `, … +${skipNames.length - 20}` : ''}`);
  return [...res, ...kept].join('\n');
}

module.exports = { logStream, bracketLog, dbt, foldTraces, parse, FRAME };
