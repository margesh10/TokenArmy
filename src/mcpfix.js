'use strict';
// `tokenarmy audit --fix`: switch off, for this project only, the MCP servers none of its recent
// Claude Code sessions used. Each connected server's tool definitions are sent with every request,
// so an unused one costs tokens on every turn and buys nothing.
//
// It writes the same settings Claude Code's own /mcp toggle writes, so the servers show as
// "disabled for this project" there and can be turned back on with one click:
//   servers from the project's .mcp.json  -> "disabledMcpjsonServers" in .claude/settings.local.json
//   user, local and plugin servers         -> projects[<path>].disabledMcpServers in ~/.claude.json
// What it switched off is remembered in ~/.tokenarmy/mcp-fix.json, so `--undo` puts back only that.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { mcpUsage } = require('./audit');
const stats = require('./stats');

const MIN_SESSIONS = 5;

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file)) fs.copyFileSync(file, file + '.tokenarmy.bak');
  const tmp = `${file}.tokenarmy-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  fs.renameSync(tmp, file); // atomic: Claude Code reads this file often
}
const ledgerFile = () => path.join(path.dirname(stats.FILE), 'mcp-fix.json');

// Every MCP server this project gets, and where it is configured.
function servers(root, home) {
  const out = new Map();
  const mcpJson = readJson(path.join(root, '.mcp.json'));
  for (const k of Object.keys((mcpJson && mcpJson.mcpServers) || {})) out.set(k, 'mcpjson');
  const cj = readJson(path.join(home, '.claude.json')) || {};
  for (const k of Object.keys(cj.mcpServers || {})) if (!out.has(k)) out.set(k, 'user');
  const proj = (cj.projects || {})[root] || {};
  for (const k of Object.keys(proj.mcpServers || {})) if (!out.has(k)) out.set(k, 'user');
  return out;
}

const toolKey = (name) => name.replace(/[^A-Za-z0-9_-]/g, '_');

// What would be switched off, and why. Never anything when there's too little history to tell.
function plan(root = process.cwd(), home = os.homedir()) {
  root = path.resolve(root);
  const all = servers(root, home);
  const usage = mcpUsage(root, home);
  if (!usage || usage.sessions < MIN_SESSIONS) return { root, sessions: usage ? usage.sessions : 0, unused: [], enough: false, all: [...all.keys()] };
  const cj = readJson(path.join(home, '.claude.json')) || {};
  const already = new Set([...(((cj.projects || {})[root] || {}).disabledMcpServers || []), ...((readJson(path.join(root, '.claude', 'settings.local.json')) || {}).disabledMcpjsonServers || [])]);
  const unused = [...all].filter(([name]) => !usage.used.has(toolKey(name)) && !already.has(name)).map(([name, kind]) => ({ name, kind }));
  return { root, sessions: usage.sessions, unused, enough: true, all: [...all.keys()] };
}

function apply(p, home = os.homedir()) {
  if (!p.unused.length) return { changed: [] };
  const local = path.join(p.root, '.claude', 'settings.local.json');
  const cjFile = path.join(home, '.claude.json');
  const json = p.unused.filter((s) => s.kind === 'mcpjson').map((s) => s.name);
  const user = p.unused.filter((s) => s.kind !== 'mcpjson').map((s) => s.name);
  if (json.length) {
    const s = readJson(local) || {};
    s.disabledMcpjsonServers = [...new Set([...(s.disabledMcpjsonServers || []), ...json])];
    writeJson(local, s);
  }
  if (user.length) {
    const cj = readJson(cjFile) || {};
    cj.projects = cj.projects || {};
    const proj = (cj.projects[p.root] = cj.projects[p.root] || {});
    proj.disabledMcpServers = [...new Set([...(proj.disabledMcpServers || []), ...user])];
    writeJson(cjFile, cj);
  }
  const ledger = readJson(ledgerFile()) || {};
  const prev = ledger[p.root] || { mcpjson: [], user: [] };
  ledger[p.root] = { mcpjson: [...new Set([...prev.mcpjson, ...json])], user: [...new Set([...prev.user, ...user])], at: new Date().toISOString() };
  writeJson(ledgerFile(), ledger);
  return { changed: p.unused, files: [json.length ? local : null, user.length ? cjFile : null].filter(Boolean) };
}

// Turn back on exactly what --fix turned off here (servers switched off by hand stay off).
function undo(root = process.cwd(), home = os.homedir()) {
  root = path.resolve(root);
  const ledger = readJson(ledgerFile()) || {};
  const mine = ledger[root];
  if (!mine) return { restored: [] };
  const restored = [];
  if (mine.mcpjson.length) {
    const local = path.join(root, '.claude', 'settings.local.json');
    const s = readJson(local);
    if (s && Array.isArray(s.disabledMcpjsonServers)) {
      s.disabledMcpjsonServers = s.disabledMcpjsonServers.filter((n) => !mine.mcpjson.includes(n) || !restored.push(n));
      if (!s.disabledMcpjsonServers.length) delete s.disabledMcpjsonServers;
      writeJson(local, s);
    }
  }
  if (mine.user.length) {
    const cjFile = path.join(home, '.claude.json');
    const cj = readJson(cjFile);
    const proj = cj && cj.projects && cj.projects[root];
    if (proj && Array.isArray(proj.disabledMcpServers)) {
      proj.disabledMcpServers = proj.disabledMcpServers.filter((n) => !mine.user.includes(n) || !restored.push(n));
      writeJson(cjFile, cj);
    }
  }
  delete ledger[root];
  writeJson(ledgerFile(), ledger);
  return { restored };
}

module.exports = { plan, apply, undo, servers };
