// How full each Claude agent's context window is. Agents the office starts get
// `--settings <settingsFile>`, whose status line (context-tap.js) writes one
// file per herdr pane into the context folder and whose PostCompact hook
// stamps when the agent compacted. The office reads them into the snapshot.
// The same settings carry people-hook.js, which tells a boss when PEOPLE.md changed.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { paneFile } = require('./context-tap');
const { shellQuote } = require('./orchestrators');

const TAP = path.join(__dirname, 'context-tap.js');
const PEOPLE_HOOK = path.join(__dirname, 'people-hook.js');

const contextDir = (userData) => path.join(userData, 'context');
const settingsFile = (userData) => path.join(userData, 'claude-context-settings.json');
const peopleSeenDir = (userData) => path.join(userData, 'people-seen');

const isExecutableFile = (file) => {
  try { fs.accessSync(file, fs.constants.X_OK); return fs.statSync(file).isFile(); } catch { return false; }
};

// fnm puts each shell's node under a fnm_multishells/<id> link that goes away
// later; its default alias, or else the version that link points at, stays.
// Other paths stay as given: mise and Volta shims need their own name to work.
function lastingNode(file) {
  const multishell = /^(.*\/fnm_multishells\/[^/]+)\/bin\/node$/.exec(file)?.[1];
  if (!multishell) return file;
  let installation;
  try { installation = fs.realpathSync(multishell); } catch { return file; }
  const fnmDir = /^(.*)\/node-versions\/[^/]+\/installation$/.exec(installation)?.[1];
  const alias = fnmDir && path.join(fnmDir, 'aliases', 'default', 'bin', 'node');
  if (alias && isExecutableFile(alias)) return alias;
  const pinned = path.join(installation, 'bin', 'node');
  return isExecutableFile(pinned) ? pinned : file;
}

function findNode(env = process.env) {
  for (const dir of String(env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    const file = path.join(dir, 'node');
    if (isExecutableFile(file)) return lastingNode(file);
  }
  return null;
}

// A real node starts in a fraction of Electron's time, so it goes first; the
// shell falls back to Electron as node if that node is gone by the time it runs.
function nodeRunner({ node, electron }) {
  if (!node) return `ELECTRON_RUN_AS_NODE=1 ${shellQuote(electron)}`;
  return `n=${shellQuote(node)}; [ -x "$n" ] || n=${shellQuote(electron)}; ELECTRON_RUN_AS_NODE=1 "$n"`;
}

function tapCommand({ node, electron, mode, dir }) {
  return `${nodeRunner({ node, electron })} ${shellQuote(TAP)} ${mode} ${shellQuote(dir)}`;
}

// Runs before every prompt of every Claude agent, so a node that has since gone
// away must not show a hook error each time: no stderr, always exit 0.
function peopleHookCommand({ node, electron, seenDir, orchDir }) {
  return `${nodeRunner({ node, electron })} ${shellQuote(PEOPLE_HOOK)} ${shellQuote(seenDir)} ${shellQuote(orchDir)} 2>/dev/null || true`;
}

// Only the user settings' options (padding and the like): a project's statusLine options are not carried over.
function userStatusLineOptions(env = process.env) {
  const file = path.join(env.CLAUDE_CONFIG_DIR || path.join(env.HOME || os.homedir(), '.claude'), 'settings.json');
  try {
    const { type, command, ...rest } = JSON.parse(fs.readFileSync(file, 'utf8')).statusLine || {};
    return rest;
  } catch { return {}; }
}

// The people hook runs before every prompt, so it gets a short timeout; Claude Code goes on without it.
function tapSettings({ dir, seenDir, orchDir, node, electron, env = process.env }) {
  const people = seenDir && orchDir ? [{ hooks: [{ type: 'command', command: peopleHookCommand({ node, electron, seenDir, orchDir }), timeout: 5 }] }] : null;
  return {
    statusLine: { ...userStatusLineOptions(env), type: 'command', command: tapCommand({ node, electron, mode: 'status', dir }) },
    hooks: {
      PostCompact: [{ hooks: [{ type: 'command', command: tapCommand({ node, electron, mode: 'compact', dir }) }] }],
      ...(people ? { UserPromptSubmit: people, SessionStart: people } : {}),
    },
  };
}

// Written at app start and again every hour, so a node that went away is replaced. Returns its path.
// orchDir: the store's orchestrators folder; without it there is no people hook.
function writeTapSettings({ userData, orchDir, electron = process.execPath, env = process.env }) {
  const dir = contextDir(userData);
  fs.mkdirSync(dir, { recursive: true });
  const file = settingsFile(userData);
  const text = JSON.stringify(tapSettings({ dir, seenDir: peopleSeenDir(userData), orchDir, node: findNode(env), electron, env }), null, 2) + '\n';
  let old = null;
  try { old = fs.readFileSync(file, 'utf8'); } catch { /* new */ }
  if (old !== text) { fs.writeFileSync(`${file}.tmp`, text); fs.renameSync(`${file}.tmp`, file); }
  return file;
}

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

function contextFiles(dir) {
  try { return fs.readdirSync(dir); } catch { return []; }
}

// pane id -> { status, compact }, each the parsed file or undefined.
function readContexts(dir, names = contextFiles(dir)) {
  const out = new Map();
  for (const name of names) {
    const compact = name.endsWith('.compact.json');
    if (!compact && !name.endsWith('.json')) continue;
    const data = readJson(path.join(dir, name));
    if (!data || typeof data.pane !== 'string') continue;
    const entry = out.get(data.pane) || {};
    entry[compact ? 'compact' : 'status'] = data;
    out.set(data.pane, entry);
  }
  return out;
}

// When each pane's agent first showed up while the app was running. The first
// snapshot after start gives 0: those agents may have written their files earlier.
function trackAgents(since, agents, now = Date.now()) {
  const next = new Map();
  for (const a of agents || []) {
    const key = a.pane_id;
    const prev = since?.get(key);
    next.set(key, prev && prev.agent === a.agent ? prev : { agent: a.agent, at: since ? now : 0 });
  }
  return next;
}

// What the renderer gets for one pane, or null. A reading taken before the
// last compaction is stale: the next status line run brings the new one.
function contextFor(entry, since = 0) {
  if (!entry) return null;
  const status = entry.status && entry.status.at >= since ? entry.status : null;
  const compactedAt = entry.compact && entry.compact.compactedAt >= since ? entry.compact.compactedAt : null;
  if (!status && !compactedAt) return null;
  const fresh = status && !(compactedAt && compactedAt > status.at);
  const pct = fresh && typeof status.used_percentage === 'number' ? Math.round(status.used_percentage) : null;
  return { pct, windowSize: status?.context_window_size ?? null, compactedAt };
}

function attachContext(snapshot, contexts, since = new Map()) {
  if (!snapshot?.agents) return snapshot;
  const agents = snapshot.agents.map((a) => {
    const context = a.agent === 'claude' ? contextFor(contexts.get(a.pane_id), since.get(a.pane_id)?.at || 0) : null;
    return context ? { ...a, context } : a;
  });
  return { ...snapshot, agents };
}

// What a status-line write sends the renderer: the last herdr snapshot with
// fresh readings and nothing else, so the renderer only redraws the desks.
function contextPayload(raw, contexts, since = new Map(), now = Date.now()) {
  return { ok: true, contextOnly: true, snapshot: attachContext(raw, contexts, since), at: now };
}

// Files of panes herdr no longer has, and temporary files a killed tap left.
// Only ones written before the snapshot was asked for: a brand-new pane may not
// be in it yet, and a tap may be writing. Returns the names that are left.
const STALE_TMP_MS = 60_000;
function pruneContexts(dir, names, snapshot, askedAt) {
  const live = new Set((snapshot?.panes || []).map((p) => paneFile(p.pane_id)));
  return names.filter((name) => {
    const tmp = name.endsWith('.tmp');
    if (!tmp && !name.endsWith('.json')) return true;
    if (!tmp && live.has(name.split('.')[0])) return true;
    const file = path.join(dir, name);
    try {
      if (fs.statSync(file).mtimeMs >= (tmp ? askedAt - STALE_TMP_MS : askedAt)) return true;
      fs.unlinkSync(file);
      return false;
    } catch { return false; }
  });
}

module.exports = { TAP, PEOPLE_HOOK, contextDir, settingsFile, peopleSeenDir, findNode, lastingNode, nodeRunner, tapCommand, peopleHookCommand, tapSettings, writeTapSettings, contextFiles, readContexts, trackAgents, contextFor, attachContext, contextPayload, pruneContexts };
