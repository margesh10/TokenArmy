'use strict';
// Views on a saved raw log, so an agent (or you) can take back only the part a compression hid
// instead of reloading the whole output: matching lines with context, a line range, or just the
// error/failure lines. Every line keeps its number in the raw log, so views can be combined.
const fs = require('fs');
const path = require('path');
const { SIGNAL } = require('./squeeze-signal');
const { estimateTokens } = require('./tokens');
const learn = require('./learn');

const MAX_LINES = 200; // a view that returns more than this stops and says how to narrow it

function numbered(lines, idx) {
  const w = String(lines.length).length;
  return `${String(idx + 1).padStart(w)}: ${lines[idx]}`;
}

// Lines whose index passes `keep`, each with `context` lines around it; gaps marked with "--".
function view(lines, keep, context) {
  const want = new Set();
  let hits = 0;
  for (let i = 0; i < lines.length; i++) {
    if (!keep(lines[i], i)) continue;
    hits++;
    for (let j = Math.max(0, i - context); j <= Math.min(lines.length - 1, i + context); j++) want.add(j);
  }
  const idx = [...want].sort((a, b) => a - b);
  const out = [];
  let prev = -2;
  for (const i of idx) {
    if (out.length >= MAX_LINES) break;
    if (prev >= 0 && i > prev + 1) out.push('--');
    out.push(numbered(lines, i));
    prev = i;
  }
  return { out, hits, total: idx.length };
}

// opts: { grep, errors, lines: "A-B", context }
function expand(file, opts = {}) {
  const text = fs.readFileSync(file, 'utf8');
  if (!opts.grep && !opts.errors && !opts.lines) return text;
  const lines = text.split('\n');
  const context = Number.isFinite(+opts.context) && opts.context !== true ? Math.max(0, +opts.context) : 2;
  let keep;
  let what;
  if (opts.lines) {
    const m = String(opts.lines).match(/^(\d+)(?:\s*[-:,]\s*(\d+))?$/);
    if (!m) throw new Error('--lines takes a range like 120-180 (or a single line number)');
    const a = +m[1];
    const b = m[2] ? +m[2] : a;
    keep = (_, i) => i + 1 >= Math.min(a, b) && i + 1 <= Math.max(a, b);
    what = `lines ${Math.min(a, b)}-${Math.max(a, b)}`;
  } else if (opts.grep) {
    let re;
    try {
      re = new RegExp(String(opts.grep), 'i');
    } catch (e) {
      throw new Error(`bad --grep pattern: ${e.message}`);
    }
    keep = (l) => re.test(l);
    what = `/${opts.grep}/i`;
  } else {
    keep = (l) => SIGNAL.test(l);
    what = 'error and failure lines';
  }
  const v = view(lines, keep, opts.lines ? 0 : context);
  const head = `[tokenarmy expand ${path.basename(file)}: ${what}: ${v.hits} matching line${v.hits === 1 ? '' : 's'} of ${lines.length}]`;
  const more = v.total > v.out.filter((l) => l !== '--').length ? `\n[…stopped at ${MAX_LINES} lines; narrow with --grep or --lines]` : '';
  return v.hits ? `${head}\n${v.out.join('\n')}${more}` : `${head}\n(no match)`;
}

// Recent raw logs, newest first: id, age, size, command.
function list({ limit = 20, now = Date.now() } = {}) {
  let files = [];
  try {
    files = fs.readdirSync(learn.RAW_DIR).filter((f) => f.endsWith('.log')).sort().reverse().slice(0, limit);
  } catch {
    return [];
  }
  return files.map((f) => {
    const p = path.join(learn.RAW_DIR, f);
    const st = fs.statSync(p);
    const body = fs.readFileSync(p, 'utf8');
    return { id: f.replace(/\.log$/, ''), file: p, age: now - st.mtimeMs, lines: body.split('\n').length, tokens: estimateTokens(body), cmd: learn.rawLogCommand(p) || '?' };
  });
}

module.exports = { expand, list, MAX_LINES };
