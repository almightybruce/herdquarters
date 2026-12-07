// The context pile: context-tap.js runs as Claude Code's status line and
// PostCompact hook, context.js writes its settings and reads what it wrote.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync, execFileSync } = require('node:child_process');
const { paneFile, userStatusLine } = require('../context-tap');
const ctx = require('../context');

const TAP = path.join(__dirname, '..', 'context-tap.js');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hq-context-'));

// A HOME whose ~/.claude/settings.json has the given statusLine (none when null).
function home(statusLine) {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, '.claude'));
  fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), JSON.stringify({ theme: 'dark', ...(statusLine ? { statusLine } : {}) }));
  return dir;
}

function tap(mode, dir, input, { env = {}, cwd } = {}) {
  const base = { ...process.env };
  delete base.HERDR_PANE_ID;
  delete base.CLAUDE_CONFIG_DIR;
  return spawnSync(process.execPath, [TAP, mode, dir], { input, env: { ...base, ...env }, cwd: cwd || tmp(), encoding: 'utf8', timeout: 15_000 });
}

const STATUS = {
  session_id: 'sess-1', cwd: '/x', model: { id: 'claude-opus-5-5' },
  context_window: { used_percentage: 57.4, remaining_percentage: 42.6, context_window_size: 1_000_000, total_input_tokens: 574_000 },
};

test('the tap writes the pane’s file and passes the user’s status line through unchanged', () => {
  // The user's command echoes its stdin's session id and prints odd bytes, exit code included.
  const h = home({ type: 'command', command: `node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{process.stdout.write("\\u001b[32m✔ "+JSON.parse(s).session_id+"  \\n");process.exit(3)})'`, padding: 0 });
  const dir = path.join(tmp(), 'Application Support', 'context');
  const r = tap('status', dir, JSON.stringify(STATUS), { env: { HOME: h, HERDR_PANE_ID: 'w3C:p1' } });
  assert.strictEqual(r.stdout, '\u001b[32m✔ sess-1  \n');
  assert.strictEqual(r.status, 3);
  const file = path.join(dir, `${paneFile('w3C:p1')}.json`);
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepStrictEqual({ ...data, at: 0 }, { pane: 'w3C:p1', session_id: 'sess-1', used_percentage: 57.4, context_window_size: 1_000_000, at: 0 });
  assert.ok(Math.abs(data.at - Date.now()) < 15_000);
  assert.deepStrictEqual(fs.readdirSync(dir), [path.basename(file)], 'no temporary file is left behind');
  assert.doesNotMatch(path.basename(file), /:/);
});

test('without HERDR_PANE_ID the tap only passes through', () => {
  const h = home({ type: 'command', command: 'cat >/dev/null; printf "plain line"' });
  const dir = path.join(tmp(), 'context');
  const r = tap('status', dir, JSON.stringify(STATUS), { env: { HOME: h } });
  assert.strictEqual(r.stdout, 'plain line');
  assert.strictEqual(r.status, 0);
  assert.ok(!fs.existsSync(dir));
});

test('bad or empty stdin writes nothing and still runs the user’s status line', () => {
  const h = home({ type: 'command', command: 'cat' });
  const dir = tmp();
  for (const input of ['not json {', '', '"a string"', 'null']) {
    const r = tap('status', dir, input, { env: { HOME: h, HERDR_PANE_ID: 'w1:p1' } });
    assert.strictEqual(r.stdout, input, `passes ${JSON.stringify(input)} through`);
    assert.strictEqual(r.status, 0);
    assert.strictEqual(r.stderr, '');
  }
  assert.deepStrictEqual(fs.readdirSync(dir), []);
});

test('with no status line of their own the user sees how full the context is', () => {
  const r = tap('status', tmp(), JSON.stringify(STATUS), { env: { HOME: home(null), HERDR_PANE_ID: 'w1:p3' } });
  assert.strictEqual(r.stdout, 'Context 57%');
  assert.strictEqual(r.status, 0);
  assert.strictEqual(tap('status', tmp(), JSON.stringify(STATUS), { env: { HOME: home(null) } }).stdout, 'Context 57%', 'outside herdr too');
  assert.strictEqual(tap('status', tmp(), 'not json', { env: { HOME: home(null) } }).stdout, '');
});

test('before the first reply the percentage is null; with no status line of their own the tap prints nothing', () => {
  const dir = tmp();
  const input = { ...STATUS, context_window: { used_percentage: null, context_window_size: 1_000_000 } };
  const r = tap('status', dir, JSON.stringify(input), { env: { HOME: home(null), HERDR_PANE_ID: 'w1:p2' } });
  assert.strictEqual(r.stdout, '');
  assert.strictEqual(r.status, 0);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, `${paneFile('w1:p2')}.json`), 'utf8')).used_percentage, null);
});

test('a folder it cannot write to does not break the status line', () => {
  const h = home({ type: 'command', command: 'cat >/dev/null; echo ok' });
  const blocker = path.join(tmp(), 'file');
  fs.writeFileSync(blocker, '');
  const r = tap('status', path.join(blocker, 'context'), JSON.stringify(STATUS), { env: { HOME: h, HERDR_PANE_ID: 'w1:p1' } });
  assert.strictEqual(r.stdout, 'ok\n');
  assert.strictEqual(r.stderr, '');
});

// Runs argv with a fresh pty as its controlling terminal, the way Claude Code's status line runs.
const WITH_TTY = `import os, sys, subprocess, fcntl, termios
master, slave = os.openpty()
def ctty():
    os.setsid()
    fcntl.ioctl(slave, termios.TIOCSCTTY, 0)
r = subprocess.run(sys.argv[1:], preexec_fn=ctty, capture_output=True, stdin=sys.stdin)
sys.stdout.write(r.stdout.decode())`;
const hasPython = spawnSync('python3', ['-c', 'import termios'], { stdio: 'ignore' }).status === 0;

test('the user’s status line can still read the terminal', { skip: !hasPython && 'needs python3 for a pty' }, () => {
  const h = home({ type: 'command', command: 'cat >/dev/null; stty size </dev/tty >/dev/null && echo tty-ok || echo tty-broken' });
  const env = { ...process.env, HOME: h };
  delete env.HERDR_PANE_ID;
  delete env.CLAUDE_CONFIG_DIR;
  const r = spawnSync('python3', ['-c', WITH_TTY, process.execPath, TAP, 'status', tmp()], { input: JSON.stringify(STATUS), env, cwd: tmp(), encoding: 'utf8', timeout: 15_000 });
  assert.strictEqual(r.stdout, 'tty-ok\n');
});

test('the user’s status line is found the way Claude Code finds it: project local, project, then user', () => {
  const h = home({ type: 'command', command: 'user' });
  const project = tmp();
  const env = { HOME: h };
  assert.strictEqual(userStatusLine(project, env).command, 'user');
  fs.mkdirSync(path.join(project, '.claude'));
  fs.writeFileSync(path.join(project, '.claude', 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: 'project' } }));
  assert.strictEqual(userStatusLine(project, env).command, 'project');
  fs.writeFileSync(path.join(project, '.claude', 'settings.local.json'), '{ broken');
  assert.strictEqual(userStatusLine(project, env).command, 'project', 'a file it cannot parse is skipped');
  fs.writeFileSync(path.join(project, '.claude', 'settings.local.json'), JSON.stringify({ statusLine: { type: 'command', command: 'local' } }));
  assert.strictEqual(userStatusLine(project, env).command, 'local');
  const config = tmp();
  fs.writeFileSync(path.join(config, 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: 'config dir' } }));
  assert.strictEqual(userStatusLine(null, { HOME: h, CLAUDE_CONFIG_DIR: config }).command, 'config dir');
  // never itself, or it would run forever
  fs.writeFileSync(path.join(config, 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: `node ${TAP} status /x` } }));
  assert.strictEqual(userStatusLine(null, { HOME: h, CLAUDE_CONFIG_DIR: config }), null);
});

test('the user’s status line runs in the folder Claude runs the tap in', () => {
  const h = home({ type: 'command', command: 'cat >/dev/null; pwd -P' });
  const cwd = fs.realpathSync(tmp());
  const r = tap('status', tmp(), JSON.stringify({ ...STATUS, cwd }), { env: { HOME: h }, cwd });
  assert.strictEqual(r.stdout.trim(), cwd);
});

test('the compact hook stamps compactedAt in its own file and prints nothing', () => {
  const dir = tmp();
  const r = tap('compact', dir, JSON.stringify({ session_id: 'sess-1', hook_event_name: 'PostCompact', trigger: 'auto' }), { env: { HOME: home(null), HERDR_PANE_ID: 'w3C:p1' } });
  assert.strictEqual(r.stdout, '');
  assert.strictEqual(r.status, 0);
  const data = JSON.parse(fs.readFileSync(path.join(dir, `${paneFile('w3C:p1')}.compact.json`), 'utf8'));
  assert.strictEqual(data.pane, 'w3C:p1');
  assert.strictEqual(data.trigger, 'auto');
  assert.ok(Math.abs(data.compactedAt - Date.now()) < 15_000);
  assert.strictEqual(tap('compact', dir, 'garbage', { env: { HOME: home(null) } }).status, 0);
});

test('pane ids become distinct, safe file names', () => {
  assert.strictEqual(paneFile('w3C:p1'), 'w3C%3ap1');
  assert.notStrictEqual(paneFile('a:b'), paneFile('a_b'));
  assert.match(paneFile('../x/y'), /^[A-Za-z0-9_%-]+$/);
});

// ---- the settings and the snapshot ----

test('the settings point the status line and PostCompact hook at the tap, quoted for spaces', () => {
  const userData = path.join(tmp(), "Application Support", "o'ffice");
  const h = home({ type: 'command', command: 'mine', padding: 2 });
  const orchDir = path.join(userData, 'orchestrators');
  const file = ctx.writeTapSettings({ userData, orchDir, electron: '/Apps/Herd quarters.app/Electron', env: { HOME: h, PATH: '' } });
  assert.strictEqual(file, ctx.settingsFile(userData));
  const settings = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.strictEqual(settings.statusLine.type, 'command');
  assert.strictEqual(settings.statusLine.padding, 2, 'the user’s own options carry over');
  const argv = (command) => execFileSync('/bin/sh', ['-c', `set -- ${command.replace(/^ELECTRON_RUN_AS_NODE=1 /, '')}; printf '%s\\0' "$@"`], { encoding: 'utf8' }).split('\0').slice(0, -1);
  assert.match(settings.statusLine.command, /^ELECTRON_RUN_AS_NODE=1 /, 'no node on PATH: Electron runs it as node');
  assert.deepStrictEqual(argv(settings.statusLine.command), ['/Apps/Herd quarters.app/Electron', ctx.TAP, 'status', ctx.contextDir(userData)]);
  const hook = settings.hooks.PostCompact[0].hooks[0];
  assert.deepStrictEqual(argv(hook.command), ['/Apps/Herd quarters.app/Electron', ctx.TAP, 'compact', ctx.contextDir(userData)]);
  for (const event of ['UserPromptSubmit', 'SessionStart']) {
    const people = settings.hooks[event][0].hooks[0];
    assert.deepStrictEqual(argv(people.command), ['/Apps/Herd quarters.app/Electron', ctx.PEOPLE_HOOK, ctx.peopleSeenDir(userData), orchDir], event);
    assert.ok(people.timeout > 0 && people.timeout <= 10, `${event} cannot hold up a prompt for long`);
  }
  assert.ok(fs.statSync(ctx.contextDir(userData)).isDirectory());

  const bin = tmp();
  fs.writeFileSync(path.join(bin, 'node'), '#!/bin/sh\n', { mode: 0o755 });
  ctx.writeTapSettings({ userData, electron: '/E', env: { HOME: h, PATH: `/nowhere:${bin}` } });
  const again = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.ok(again.statusLine.command.startsWith(`${ctx.nodeRunner({ node: path.join(bin, 'node'), electron: '/E' })} `), 'a node on PATH goes first');
});

// ---- which node runs the tap ----

const exe = (file, target) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (target) fs.symlinkSync(target, file); else fs.writeFileSync(file, '#!/bin/sh\n', { mode: 0o755 });
  return file;
};

// fnm's layout: node-versions/<v>/installation, a per-shell multishell link to one, and the default alias.
function fakeFnm({ alias = true, node } = {}) {
  const root = fs.realpathSync(tmp());
  const installation = (v) => path.join(root, 'fnm', 'node-versions', v, 'installation');
  exe(path.join(installation('v24.1.0'), 'bin', 'node'), node);
  exe(path.join(installation('v24.2.0'), 'bin', 'node'), node);
  fs.mkdirSync(path.join(root, 'fnm', 'aliases'), { recursive: true });
  if (alias) fs.symlinkSync(installation('v24.2.0'), path.join(root, 'fnm', 'aliases', 'default'));
  const shell = path.join(root, 'state', 'fnm_multishells', '5861_1796631151387');
  fs.mkdirSync(path.dirname(shell), { recursive: true });
  fs.symlinkSync(installation('v24.1.0'), shell);
  return { root, installation, shell, alias: path.join(root, 'fnm', 'aliases', 'default', 'bin', 'node') };
}

test('a node from an fnm multishell becomes fnm’s default alias, which outlives the shell', () => {
  const fnm = fakeFnm();
  assert.strictEqual(ctx.findNode({ PATH: `${path.join(fnm.shell, 'bin')}:/usr/bin` }), fnm.alias);
});

test('without a default alias, the fnm version the multishell points at is used', () => {
  const fnm = fakeFnm({ alias: false });
  assert.strictEqual(ctx.findNode({ PATH: path.join(fnm.shell, 'bin') }), path.join(fnm.installation('v24.1.0'), 'bin', 'node'));
});

test('a multishell that is already gone is skipped for the next node on PATH', () => {
  const fnm = fakeFnm();
  fs.unlinkSync(fnm.shell);
  const bin = path.join(tmp(), 'bin');
  exe(path.join(bin, 'node'));
  assert.strictEqual(ctx.findNode({ PATH: `${path.join(fnm.shell, 'bin')}:${bin}` }), path.join(bin, 'node'));
  assert.strictEqual(ctx.findNode({ PATH: path.join(fnm.shell, 'bin') }), null);
});

test('shims and links of other version managers and Homebrew are kept as given', () => {
  const root = tmp();
  // mise and Volta dispatch on the name they were run by, so resolving them breaks node.
  const mise = exe(path.join(root, 'mise', 'shims', 'node'), exe(path.join(root, 'bin', 'mise')));
  const volta = exe(path.join(root, '.volta', 'bin', 'node'), exe(path.join(root, '.volta', 'bin', 'volta-shim')));
  // brew cleanup removes old Cellar versions; bin/node always follows the current one.
  const brew = exe(path.join(root, 'homebrew', 'bin', 'node'), exe(path.join(root, 'homebrew', 'Cellar', 'node', '25.0.0', 'bin', 'node')));
  const nvm = exe(path.join(root, '.nvm', 'versions', 'node', 'v22.12.0', 'bin', 'node'));
  for (const node of [mise, volta, brew, nvm]) {
    assert.strictEqual(ctx.findNode({ PATH: path.dirname(node) }), node);
  }
});

const runTap = (command, input, env) => {
  const clean = { ...process.env, ...env };
  delete clean.ELECTRON_RUN_AS_NODE;
  delete clean.CLAUDE_CONFIG_DIR;
  return execFileSync('/bin/sh', ['-c', command], { input, env: clean, encoding: 'utf8', timeout: 15_000 });
};

test('the settings from an fnm PATH run the tap through the shell, and still do once that node is uninstalled', () => {
  const fnm = fakeFnm({ node: process.execPath });
  const userData = path.join(tmp(), "Application Support", "o'ffice");
  const h = home(null);
  const env = { HOME: h, PATH: `${path.join(fnm.shell, 'bin')}:/usr/bin:/bin` };
  const settings = JSON.parse(fs.readFileSync(ctx.writeTapSettings({ userData, electron: '/no/Electron', env }), 'utf8'));
  assert.ok(settings.statusLine.command.includes(fnm.alias), 'the default alias is baked in, not the multishell');
  assert.ok(!settings.statusLine.command.includes('fnm_multishells'));

  const dir = ctx.contextDir(userData);
  fs.unlinkSync(fnm.shell);
  assert.strictEqual(runTap(settings.statusLine.command, JSON.stringify(STATUS), { HOME: h, HERDR_PANE_ID: 'w1:p1' }), 'Context 57%');
  runTap(settings.hooks.PostCompact[0].hooks[0].command, JSON.stringify({ session_id: 's', trigger: 'auto' }), { HOME: h, HERDR_PANE_ID: 'w1:p1' });
  const entry = ctx.readContexts(dir).get('w1:p1');
  assert.strictEqual(entry.status.used_percentage, 57.4);
  assert.strictEqual(entry.compact.trigger, 'auto');

  // Uninstalled while agents run: the same command falls back to Electron as node (here the test's node).
  const fallback = JSON.parse(fs.readFileSync(ctx.writeTapSettings({ userData, electron: process.execPath, env }), 'utf8'));
  fs.rmSync(path.join(fnm.root, 'fnm'), { recursive: true });
  const out = runTap(fallback.statusLine.command, JSON.stringify({ ...STATUS, context_window: { used_percentage: 12 } }), { HOME: h, HERDR_PANE_ID: 'w1:p2' });
  assert.strictEqual(out, 'Context 12%');
  runTap(fallback.hooks.PostCompact[0].hooks[0].command, '{}', { HOME: h, HERDR_PANE_ID: 'w1:p2' });
  assert.strictEqual(ctx.readContexts(dir).get('w1:p2').status.used_percentage, 12);
  assert.ok(ctx.readContexts(dir).get('w1:p2').compact.compactedAt > 0);
});

test('the runner quotes node and Electron paths with spaces and quotes', () => {
  const root = path.join(fs.realpathSync(tmp()), "it's here");
  const node = exe(path.join(root, 'n o', 'node'), process.execPath);
  const runner = ctx.nodeRunner({ node, electron: '/gone/E' });
  assert.strictEqual(execFileSync('/bin/sh', ['-c', `${runner} -p 1+1`], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin' } }).trim(), '2');
  const echo = (r) => execFileSync('/bin/sh', ['-c', r.replace('ELECTRON_RUN_AS_NODE=1 "$n"', 'printf %s "$n"')], { encoding: 'utf8' });
  assert.strictEqual(echo(runner), node);
  assert.strictEqual(echo(ctx.nodeRunner({ node: path.join(root, 'gone'), electron: "/Apps/Herd'quarters.app/E" })), "/Apps/Herd'quarters.app/E");
});

test('the people hook says nothing and exits 0 when its node is gone', () => {
  const userData = path.join(tmp(), 'Application Support');
  const orchDir = path.join(userData, 'orchestrators');
  fs.mkdirSync(path.join(orchDir, 'hq'), { recursive: true });
  fs.writeFileSync(path.join(orchDir, 'hq', 'PEOPLE.md'), '# People\n');
  const bin = tmp();
  fs.writeFileSync(path.join(bin, 'node'), `#!/bin/sh\nexec '${process.execPath}' "$@"\n`, { mode: 0o755 });
  const viaNode = JSON.parse(fs.readFileSync(ctx.writeTapSettings({ userData, orchDir, env: { HOME: home(null), PATH: bin } }), 'utf8'));
  const viaElectron = JSON.parse(fs.readFileSync(ctx.writeTapSettings({ userData, orchDir, electron: path.join(tmp(), 'gone', 'Electron'), env: { HOME: home(null), PATH: '' } }), 'utf8'));
  fs.rmSync(bin, { recursive: true });
  const input = JSON.stringify({ session_id: 's', cwd: path.join(orchDir, 'hq'), hook_event_name: 'UserPromptSubmit', prompt: 'hi' });
  for (const settings of [viaNode, viaElectron]) {
    for (const event of ['UserPromptSubmit', 'SessionStart']) {
      const r = spawnSync('/bin/sh', ['-c', settings.hooks[event][0].hooks[0].command], { input, encoding: 'utf8' });
      assert.strictEqual(r.status, 0, event);
      assert.strictEqual(r.stderr, '', event);
      assert.strictEqual(r.stdout, '', event);
    }
  }
});

test('the people hook runs through the same lasting node, and Electron once that node is gone', () => {
  const fnm = fakeFnm({ node: process.execPath });
  const userData = path.join(tmp(), 'Application Support');
  const orchDir = path.join(userData, 'orchestrators');
  fs.mkdirSync(path.join(orchDir, 'hq'), { recursive: true });
  fs.writeFileSync(path.join(orchDir, 'hq', 'PEOPLE.md'), '# People\n');
  const env = { HOME: home(null), PATH: `${path.join(fnm.shell, 'bin')}:/usr/bin:/bin` };
  const electron = path.join(fs.realpathSync(tmp()), 'Electron');
  fs.writeFileSync(electron, `#!/bin/sh\necho "$ELECTRON_RUN_AS_NODE" > '${electron}.ran'\nexec '${process.execPath}' "$@"\n`, { mode: 0o755 });
  const settings = JSON.parse(fs.readFileSync(ctx.writeTapSettings({ userData, orchDir, electron, env }), 'utf8'));
  const expected = ctx.peopleHookCommand({ node: fnm.alias, electron, seenDir: ctx.peopleSeenDir(userData), orchDir });
  const input = JSON.stringify({ session_id: 's', cwd: path.join(orchDir, 'hq'), hook_event_name: 'SessionStart', source: 'startup' });
  for (const event of ['UserPromptSubmit', 'SessionStart']) {
    const command = settings.hooks[event][0].hooks[0].command;
    assert.strictEqual(command, expected, event);
    assert.ok(!command.includes('fnm_multishells'), event);
  }
  const run = () => spawnSync('/bin/sh', ['-c', settings.hooks.SessionStart[0].hooks[0].command], { input, encoding: 'utf8' });
  fs.unlinkSync(fnm.shell);
  assert.strictEqual(run().status, 0);
  assert.ok(!fs.existsSync(`${electron}.ran`), 'the fnm alias ran it');
  fs.rmSync(path.join(fnm.root, 'fnm'), { recursive: true });
  assert.strictEqual(run().status, 0);
  assert.strictEqual(fs.readFileSync(`${electron}.ran`, 'utf8').trim(), '1', 'Electron ran it as node');
});

test('the tap works as the settings run it, through the shell', () => {
  const userData = path.join(tmp(), 'Application Support');
  const h = home({ type: 'command', command: 'cat >/dev/null; printf "hi"' });
  const settings = JSON.parse(fs.readFileSync(ctx.writeTapSettings({ userData, env: { HOME: h, PATH: process.env.PATH } }), 'utf8'));
  const out = execFileSync('/bin/sh', ['-c', settings.statusLine.command], { input: JSON.stringify(STATUS), env: { ...process.env, HOME: h, HERDR_PANE_ID: 'w9:p9' }, encoding: 'utf8' });
  assert.strictEqual(out, 'hi');
  assert.strictEqual(ctx.readContexts(ctx.contextDir(userData)).get('w9:p9').status.used_percentage, 57.4);

  // Launched from Finder there is no node on PATH and Electron runs the tap; the user's command must not inherit that.
  const h2 = home({ type: 'command', command: 'cat >/dev/null; printf "%s" "${ELECTRON_RUN_AS_NODE-unset}"' });
  const electron = JSON.parse(fs.readFileSync(ctx.writeTapSettings({ userData, electron: process.execPath, env: { HOME: h2, PATH: '' } }), 'utf8'));
  assert.match(electron.statusLine.command, /^ELECTRON_RUN_AS_NODE=1 /);
  const env = { ...process.env, HOME: h2, HERDR_PANE_ID: 'w9:p8' };
  delete env.ELECTRON_RUN_AS_NODE;
  assert.strictEqual(execFileSync('/bin/sh', ['-c', electron.statusLine.command], { input: JSON.stringify(STATUS), env, encoding: 'utf8' }), 'unset');
  assert.strictEqual(ctx.readContexts(ctx.contextDir(userData)).get('w9:p8').status.used_percentage, 57.4);
});

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('when Claude Code kills the tap, the user’s status line goes with it', async () => {
  const pidFile = path.join(tmp(), 'pid');
  // A compound command: the shell stays the parent of sleep.
  const h = home({ type: 'command', command: `cat >/dev/null; sleep 30 & echo $! > '${pidFile}'; wait` });
  const env = { ...process.env, HOME: h };
  delete env.HERDR_PANE_ID;
  const child = spawn(process.execPath, [TAP, 'status', tmp()], { env, stdio: ['pipe', 'ignore', 'ignore'] });
  child.stdin.end(JSON.stringify(STATUS));
  let pid = 0;
  for (let i = 0; i < 100 && !pid; i++) {
    await new Promise((r) => setTimeout(r, 50));
    try { pid = Number(fs.readFileSync(pidFile, 'utf8')); } catch { /* not yet */ }
  }
  assert.ok(pid && alive(pid), 'the user’s command is running');
  const exited = new Promise((r) => child.on('exit', r));
  child.kill('SIGTERM');
  await exited;
  for (let i = 0; i < 40 && alive(pid); i++) await new Promise((r) => setTimeout(r, 50));
  assert.ok(!alive(pid), 'and is gone once the tap is');
});

function contextFolder(files) {
  const dir = tmp();
  for (const [name, data] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), typeof data === 'string' ? data : JSON.stringify(data));
  return dir;
}

test('the snapshot’s Claude agents get { pct, windowSize, compactedAt }', () => {
  const dir = contextFolder({
    [`${paneFile('w1:p1')}.json`]: { pane: 'w1:p1', used_percentage: 57.4, context_window_size: 1_000_000, at: 100 },
    [`${paneFile('w1:p2')}.json`]: { pane: 'w1:p2', used_percentage: 80, context_window_size: 200_000, at: 100 },
    [`${paneFile('w1:p2')}.compact.json`]: { pane: 'w1:p2', compactedAt: 50 },
    [`${paneFile('w1:p3')}.json`]: { pane: 'w1:p3', used_percentage: 90, at: 100 },
    'junk.json': 'not json',
    'notes.txt': 'x',
  });
  const snapshot = { panes: [], agents: [
    { pane_id: 'w1:p1', agent: 'claude' }, { pane_id: 'w1:p2', agent: 'claude' }, { pane_id: 'w1:p3', agent: 'pi' }, { pane_id: 'w1:p4', agent: 'claude' },
  ] };
  const out = ctx.attachContext(snapshot, ctx.readContexts(dir));
  assert.deepStrictEqual(out.agents.map((a) => a.context), [
    { pct: 57, windowSize: 1_000_000, compactedAt: null },
    { pct: 80, windowSize: 200_000, compactedAt: 50 },
    undefined, // not Claude
    undefined, // no file
  ]);
  assert.strictEqual(snapshot.agents[0].context, undefined, 'the snapshot herdr sent is left alone');
});

test('a status-line write sends only the snapshot with fresh readings, so the renderer only redraws desks', () => {
  const dir = contextFolder({ [`${paneFile('w1:p1')}.json`]: { pane: 'w1:p1', used_percentage: 70, context_window_size: 1, at: 100 } });
  const raw = { version: '1', panes: [], agents: [{ pane_id: 'w1:p1', agent: 'claude' }] };
  const payload = ctx.contextPayload(raw, ctx.readContexts(dir), new Map(), 5);
  assert.deepStrictEqual(Object.keys(payload).sort(), ['at', 'contextOnly', 'ok', 'snapshot'], 'no orchestrators, worktrees or archived to go stale');
  assert.strictEqual(payload.contextOnly, true);
  assert.strictEqual(payload.at, 5);
  assert.deepStrictEqual(payload.snapshot.agents[0].context, { pct: 70, windowSize: 1, compactedAt: null });
  assert.strictEqual(raw.agents[0].context, undefined);
});

test('a reading from before the last compaction, or before the agent started, is not shown', () => {
  const status = { pane: 'p', used_percentage: 77, context_window_size: 1, at: 100 };
  assert.deepStrictEqual(ctx.contextFor({ status, compact: { compactedAt: 150 } }), { pct: null, windowSize: 1, compactedAt: 150 });
  assert.deepStrictEqual(ctx.contextFor({ status: { ...status, at: 200 }, compact: { compactedAt: 150 } }), { pct: 77, windowSize: 1, compactedAt: 150 });
  assert.strictEqual(ctx.contextFor({ status, compact: { compactedAt: 50 } }, 120), null, 'both older than the agent');
  assert.deepStrictEqual(ctx.contextFor({ status: { ...status, at: 200 }, compact: { compactedAt: 50 } }, 120), { pct: 77, windowSize: 1, compactedAt: null });
  assert.strictEqual(ctx.contextFor(undefined), null);
});

test('agents seen at app start accept older files; ones that start later only newer ones', () => {
  let since = ctx.trackAgents(null, [{ pane_id: 'a', agent: 'claude' }], 1000);
  assert.strictEqual(since.get('a').at, 0);
  since = ctx.trackAgents(since, [{ pane_id: 'a', agent: 'claude' }, { pane_id: 'b', agent: 'claude' }], 2000);
  assert.strictEqual(since.get('a').at, 0);
  assert.strictEqual(since.get('b').at, 2000);
  since = ctx.trackAgents(since, [{ pane_id: 'a', agent: 'pi' }], 3000);
  assert.strictEqual(since.get('a').at, 3000, 'another agent in the same pane starts over');
  assert.ok(!since.has('b'));
});

test('files of panes herdr no longer has are removed, unless written after the snapshot was asked for', () => {
  const dir = contextFolder({
    [`${paneFile('gone:p1')}.json`]: { pane: 'gone:p1', at: 1 },
    [`${paneFile('gone:p1')}.compact.json`]: { pane: 'gone:p1', compactedAt: 1 },
    [`${paneFile('live:p1')}.json`]: { pane: 'live:p1', at: 1 },
    [`${paneFile('new:p1')}.json`]: { pane: 'new:p1', at: 1 },
  });
  const old = new Date(Date.now() - 60_000);
  for (const n of fs.readdirSync(dir)) if (!n.startsWith('new')) fs.utimesSync(path.join(dir, n), old, old);
  const left = ctx.pruneContexts(dir, fs.readdirSync(dir), { panes: [{ pane_id: 'live:p1' }] }, Date.now() - 30_000);
  const want = [`${paneFile('live:p1')}.json`, `${paneFile('new:p1')}.json`];
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), want);
  assert.deepStrictEqual(left.sort(), want, 'and says which are left, so the folder is read once');
});

test('pruning goes by file name: unreadable files and stale temporary files go too', () => {
  const dir = contextFolder({
    [`${paneFile('gone:p1')}.json`]: 'not json',
    [`${paneFile('live:p1')}.json`]: { pane: 'live:p1', at: 1 },
    [`${paneFile('live:p1')}.json.123.tmp`]: '{"pane":',
    [`${paneFile('live:p1')}.json.456.tmp`]: '{"pane":',
    'README': 'kept',
  });
  const now = Date.now();
  const ago = (ms) => new Date(now - ms);
  for (const [n, t] of [[`${paneFile('gone:p1')}.json`, 10_000], [`${paneFile('live:p1')}.json`, 10_000], [`${paneFile('live:p1')}.json.123.tmp`, 120_000], [`${paneFile('live:p1')}.json.456.tmp`, 10_000]]) {
    fs.utimesSync(path.join(dir, n), ago(t), ago(t));
  }
  ctx.pruneContexts(dir, fs.readdirSync(dir), { panes: [{ pane_id: 'live:p1' }] }, now);
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['README', `${paneFile('live:p1')}.json`, `${paneFile('live:p1')}.json.456.tmp`].sort(), 'a temporary file still being written stays');
});

test('the fixture office has a desk at every context step and one that keeps compacting', () => {
  const fixture = require('../fixture');
  const { contextLevel } = require('../renderer/view');
  const agents = fixture.snapshot().agents;
  const levels = new Set(agents.map((a) => contextLevel(a.context?.pct)));
  assert.deepStrictEqual([0, 1, 2, 3].filter((l) => levels.has(l)), [0, 1, 2, 3]);
  assert.ok(agents.some((a) => a.agent === 'claude' && !a.context), 'and one with no reading');
  const builder = (now) => fixture.snapshot(now).agents.find((a) => a.pane_id === 'wP:p1').context;
  const t = Date.now();
  const before = builder(t + 1000), after = builder(t + 6000), next = builder(t + 26_000);
  assert.ok(before.pct >= 65 && after.pct < 30);
  assert.ok(after.compactedAt > (before.compactedAt || 0) && next.compactedAt > after.compactedAt);
});
