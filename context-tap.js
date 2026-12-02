// Claude Code's status line for agents the office starts (see context.js).
// `context-tap.js status <dir>` records how full the context window is for
// the pane it runs in, then runs the user's own status line so it looks as
// before, or prints "Context NN%" when they have none.
// `context-tap.js compact <dir>` is the PostCompact hook. Nothing here may
// fail loudly: a broken tap would blank the user's status line.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const USER_COMMAND_TIMEOUT_MS = 10_000;

// herdr pane ids look like "w3C:p1"; ':' is not safe in every file name.
const paneFile = (pane) => String(pane).replace(/[^A-Za-z0-9_-]/g, (c) => `%${c.charCodeAt(0).toString(16).padStart(2, '0')}`);

function writeAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}

function parse(raw) {
  try { const v = JSON.parse(raw); return v && typeof v === 'object' ? v : null; } catch { return null; }
}

const isTap = (command) => command.includes(path.basename(__filename));

// The status line Claude Code would run without our --settings: project
// local, project, then user settings; the first one that has one wins.
function userStatusLine(projectDir, env = process.env) {
  const configDir = env.CLAUDE_CONFIG_DIR || path.join(env.HOME || os.homedir(), '.claude');
  const files = [
    ...(projectDir ? [path.join(projectDir, '.claude', 'settings.local.json'), path.join(projectDir, '.claude', 'settings.json')] : []),
    path.join(configDir, 'settings.json'),
  ];
  for (const file of files) {
    let settings;
    try { settings = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { continue; }
    const line = settings?.statusLine;
    if (line && typeof line.command === 'string' && line.command.trim() && !isTap(line.command)) return line;
  }
  return null;
}

function record(dir, input, env = process.env, now = Date.now()) {
  const pane = env.HERDR_PANE_ID;
  if (!dir || !pane || !input) return;
  const cw = input.context_window || {};
  writeAtomic(path.join(dir, `${paneFile(pane)}.json`), {
    pane,
    session_id: input.session_id || null,
    used_percentage: typeof cw.used_percentage === 'number' ? cw.used_percentage : null,
    context_window_size: typeof cw.context_window_size === 'number' ? cw.context_window_size : null,
    at: now,
  });
}

// A separate file from the status one, so the two never overwrite each other.
function recordCompact(dir, input, env = process.env, now = Date.now()) {
  const pane = env.HERDR_PANE_ID;
  if (!dir || !pane) return;
  writeAtomic(path.join(dir, `${paneFile(pane)}.compact.json`), {
    pane, session_id: input?.session_id || null, trigger: input?.trigger || null, compactedAt: now,
  });
}

// Without our own runner's ELECTRON_RUN_AS_NODE, which would turn any Electron app the user's command starts into node.
function userEnv(env = process.env) {
  const { ELECTRON_RUN_AS_NODE, ...rest } = env;
  return rest;
}

const FORWARD = ['SIGTERM', 'SIGINT', 'SIGHUP'];

// The shell and what it started. Not a process group of its own: that needs a
// new session, which takes away the terminal (stty size </dev/tty) the user's
// command may read.
function killTree(child, signal) {
  try { spawnSync('pkill', [`-${signal.replace(/^SIG/, '')}`, '-P', String(child.pid)], { stdio: 'ignore', timeout: 1000 }); } catch { /* none */ }
  try { child.kill(signal); } catch { /* gone */ }
}

function runUserCommand(line, raw, cwd) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn('/bin/sh', ['-c', line.command], { cwd, env: userEnv(), stdio: ['pipe', 'inherit', 'ignore'] });
    } catch { resolve(0); return; }
    // Claude Code kills a slow status line. On SIGTERM, SIGINT or SIGHUP the
    // user's command goes with it; SIGKILL cannot be caught.
    const forward = (signal) => { killTree(child, signal); process.exit(0); };
    for (const signal of FORWARD) process.on(signal, forward);
    const done = (code) => {
      clearTimeout(timer);
      for (const signal of FORWARD) process.off(signal, forward);
      resolve(code);
    };
    const timer = setTimeout(() => killTree(child, 'SIGKILL'), USER_COMMAND_TIMEOUT_MS);
    child.on('error', () => done(0));
    child.on('close', (code) => done(code ?? 0));
    child.stdin.on('error', () => {});
    child.stdin.end(raw);
  });
}

function readStdin() {
  return new Promise((resolve) => {
    const chunks = [];
    process.stdin.on('data', (c) => chunks.push(c));
    process.stdin.on('end', () => resolve(Buffer.concat(chunks)));
    process.stdin.on('error', () => resolve(Buffer.concat(chunks)));
  });
}

async function main([mode, dir] = process.argv.slice(2)) {
  const raw = await readStdin();
  const input = parse(raw.toString('utf8'));
  if (mode === 'compact') {
    try { recordCompact(dir, input); } catch { /* best effort */ }
    return 0;
  }
  try { record(dir, input); } catch { /* best effort */ }
  const projectDir = input?.workspace?.project_dir || input?.cwd || process.cwd();
  const line = userStatusLine(projectDir);
  if (line) return runUserCommand(line, raw, process.cwd());
  // Claude Code keeps the status line's row even when it is empty, so a user without one of their own gets this.
  const pct = input?.context_window?.used_percentage;
  if (typeof pct === 'number' && Number.isFinite(pct)) process.stdout.write(`Context ${Math.round(pct)}%`);
  return 0;
}

if (require.main === module) {
  main().then((code) => { process.exitCode = code; }, () => { process.exitCode = 0; });
}

module.exports = { paneFile, userStatusLine, userEnv, record, recordCompact, main };
