'use strict';
// Query results from SQL clients: psql, mysql/mariadb, snowsql, bq, beeline, sqlplus, sqlcmd,
// duckdb, sqlite3, trino/presto, clickhouse, spark-sql and hive. A 5,000-row result is mostly rows
// the agent will never read one by one. Kept: the header, the first rows, every row with a NULL or
// an error in it (up to a cap), the last rows, the footer ("(5000 rows)"), and a line that says
// how many rows were hidden and which columns had NULLs.
const { SIGNAL } = require('./squeeze-signal');

const MIN_ROWS = +(process.env.TOKENARMY_TABLE_ROWS || 60);
const HEAD = 20;
const TAIL = 3;
const MAX_FLAGGED = 20;
const NULLISH = /(^|[|│\t ])(NULL|null|None|NaN|nan|<null>|\\N)(?=$|[|│\t ])/;

const BORDER = /^\s*[+┌├└╞╘╔╠╚╭╰][-─═+┬┼┴╤╪╧━]+[+┐┤┘╡╛╗╣╝╮╯]\s*$/;
const DASHES = /^\s*[-=─]{3,}([ +|┼][-=─]{3,})*\s*[-=─+]*\s*$/;
const FOOTER = /^\s*(\(\d[\d,]* rows?( affected)?\)|\d[\d,]* rows? (in set|selected|affected|returned|fetched)|Time taken:|Fetched \d|Query (complete|returned)|\(\d+ rows?\))/i;

function cells(row) {
  const t = row.trim().replace(/^[|│]|[|│]$/g, '');
  if (/[|│]/.test(t)) return t.split(/[|│]/).map((c) => c.trim());
  if (t.includes('\t')) return t.split('\t').map((c) => c.trim());
  return null;
}

// Rows -> the kept rows plus a marker line in place of the hidden ones.
function shrink(header, rows) {
  if (rows.length < MIN_ROWS) return null;
  const keep = new Set();
  for (let i = 0; i < Math.min(HEAD, rows.length); i++) keep.add(i);
  for (let i = Math.max(0, rows.length - TAIL); i < rows.length; i++) keep.add(i);
  const flagged = [];
  rows.forEach((r, i) => {
    if (i >= HEAD && i < rows.length - TAIL && (NULLISH.test(r) || SIGNAL.test(r))) flagged.push(i);
  });
  for (const i of flagged.slice(0, MAX_FLAGGED)) keep.add(i);

  // NULLs per column, over every row (shown or not).
  const names = header ? cells(header) : null;
  const nulls = new Map();
  for (const r of rows) {
    const c = cells(r);
    if (!c) continue;
    c.forEach((v, k) => {
      if (/^(NULL|null|None|NaN|nan|<null>|\\N)$/.test(v)) {
        const name = (names && names[k]) || `col${k + 1}`;
        nulls.set(name, (nulls.get(name) || 0) + 1);
      }
    });
  }
  const hidden = rows.length - keep.size;
  const why = [];
  if (nulls.size) why.push(`NULLs: ${[...nulls].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, n]) => `${k}×${n}`).join(', ')}`);
  if (flagged.length > MAX_FLAGGED) why.push(`${flagged.length - MAX_FLAGGED} more rows with NULL/error not shown`);
  const indent = (rows[0].match(/^\s*/) || [''])[0];
  const out = [];
  let marked = false;
  rows.forEach((r, i) => {
    if (keep.has(i)) out.push(r);
    else if (keep.has(i - 1) || i === 0) {
      // One full marker at the first gap, a short one at each later gap.
      out.push(marked ? `${indent}…` : `${indent}… [tokenarmy] ${hidden} of ${rows.length} rows hidden${why.length ? `; ${why.join('; ')}` : ''}. Rows with NULLs or errors are shown; filter or aggregate in SQL to see others.`);
      marked = true;
    }
  });
  return out;
}

function queryTable(out) {
  const lines = out.split('\n');
  const res = [];
  let changed = false;
  let i = 0;
  while (i < lines.length) {
    // Box tables: border, header, border, rows…, border.
    if (BORDER.test(lines[i]) && i + 2 < lines.length && BORDER.test(lines[i + 2])) {
      let j = i + 3;
      while (j < lines.length && !BORDER.test(lines[j]) && /^\s*[|│]/.test(lines[j])) j++;
      const shrunk = shrink(lines[i + 1], lines.slice(i + 3, j));
      if (shrunk) {
        res.push(lines[i], lines[i + 1], lines[i + 2], ...shrunk);
        changed = true;
        i = j;
        continue;
      }
    }
    // Header over a line of dashes (psql, sqlplus, sqlcmd, trino): rows until a blank line or footer.
    if (i > 0 && DASHES.test(lines[i]) && lines[i - 1].trim() && !DASHES.test(lines[i - 1])) {
      let j = i + 1;
      while (j < lines.length && lines[j].trim() && !FOOTER.test(lines[j]) && !DASHES.test(lines[j])) j++;
      const shrunk = shrink(lines[i - 1], lines.slice(i + 1, j));
      if (shrunk) {
        res.push(lines[i], ...shrunk);
        changed = true;
        i = j;
        continue;
      }
    }
    // Tab-separated rows with no header (spark-sql, hive): one run of lines with the same column count.
    if (lines[i].includes('\t')) {
      const n = lines[i].split('\t').length;
      let j = i;
      while (j < lines.length && lines[j].includes('\t') && lines[j].split('\t').length === n) j++;
      const shrunk = shrink(null, lines.slice(i, j));
      if (shrunk) {
        res.push(...shrunk);
        changed = true;
        i = j;
        continue;
      }
    }
    res.push(lines[i]);
    i++;
  }
  return changed ? res.join('\n') : null;
}

module.exports = { queryTable };
