// New worktrees start from origin's default branch, fetched fresh, as a
// commit: the New worktree dialog through resolveBase(), the boss through the
// commands in its brief. Only temp repos (a bare origin and clones) are used.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');
const { resolveBase, baseForWorkspace, runGit, gitEnv } = require('../worktree-base');
const { OrchestratorStore } = require('../orchestrators');
const { repos, git } = require('./helpers/git-repos');

// The checkouts' origin/main is one commit behind origin, as after a night
// away. `odd` is a clone at "<tmp>/my root/<repo>": a root with a space, and a
// folder named like the brief's placeholder, so its blocks run as rendered.
function behind() {
  const r = repos({ 'a.txt': 'one\n' });
  const root = path.join(r.dir, 'my root');
  const odd = path.join(root, '<repo>');
  execFileSync('git', ['clone', '-q', r.origin, odd]);
  const fresh = r.commit({ 'a.txt': 'two\n' }, 'pushed by someone else');
  assert.notStrictEqual(git(r.checkout, 'rev-parse', 'origin/main'), fresh);
  return { ...r, fresh, root, odd };
}

test('no base: fetches, then the commit of origin/HEAD', async () => {
  const r = behind();
  assert.deepStrictEqual(await resolveBase(r.checkout), { base: r.fresh, notice: null });
  assert.strictEqual(git(r.checkout, 'rev-parse', 'origin/main'), r.fresh);
});

test('no origin/HEAD: set-head --auto finds it', async () => {
  const r = behind();
  git(r.checkout, 'remote', 'set-head', 'origin', '-d');
  assert.deepStrictEqual(await resolveBase(r.checkout), { base: r.fresh, notice: null });
  assert.strictEqual(git(r.checkout, 'symbolic-ref', 'refs/remotes/origin/HEAD'), 'refs/remotes/origin/main');
});

test('offline or no remote: no base, and a notice that says why', async () => {
  const r = behind();
  git(r.checkout, 'remote', 'set-url', 'origin', path.join(r.dir, 'gone.git'));
  const offline = await resolveBase(r.checkout);
  assert.strictEqual(offline.base, null);
  assert.match(offline.notice, /Could not fetch origin.*current HEAD/);

  const lone = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-base-'));
  execFileSync('git', ['init', '-q', '-b', 'main', lone]);
  git(lone, 'commit', '-q', '--allow-empty', '-m', 'only');
  const none = await resolveBase(lone);
  assert.strictEqual(none.base, null);
  assert.match(none.notice, /current HEAD/);
});

test('a base the user typed still resolves offline, with a notice that it may be behind', async () => {
  const r = behind();
  git(r.checkout, 'remote', 'set-url', 'origin', path.join(r.dir, 'gone.git'));
  const typed = await resolveBase(r.checkout, 'origin/main');
  assert.strictEqual(typed.base, r.first);
  assert.match(typed.notice, /^Could not fetch origin \(.+\), so origin\/main may be behind\.$/);
});

test('the fetch keeps the repo\'s core.sshCommand', async () => {
  const r = behind();
  git(r.checkout, 'config', 'core.sshCommand', 'ssh -i ~/.ssh/work');
  const calls = [];
  const spy = (cwd, args, opts) => { calls.push({ args, opts }); return runGit(cwd, args, opts); };
  await resolveBase(r.checkout, '', { git: spy });
  assert.strictEqual(calls.find((c) => c.args[0] === 'fetch').opts.sshCommand, 'ssh -i ~/.ssh/work');
});

test('the dialog: a herdr that is busy or names no repo still creates, from HEAD, with a notice', async () => {
  const busy = { request: async () => { throw new Error('busy'); } };
  const empty = { request: async () => ({ source: {} }) };
  for (const client of [busy, empty]) {
    assert.deepStrictEqual(await baseForWorkspace(client, 'w1'), { base: null, notice: 'Could not find the repo to fetch, so the worktree starts from the current HEAD.' });
  }
  assert.deepStrictEqual(await baseForWorkspace(busy, 'w1', ' release '), { base: 'release', notice: 'Could not find the repo to fetch, so release may be behind.' });
  assert.deepStrictEqual(await baseForWorkspace(busy, 'w1', 'origin/release'), { base: 'origin/release', notice: 'Could not find the repo to fetch, so origin/release may be behind. The branch will track origin/release: push it with git push -u origin HEAD.' });
  const r = behind();
  const herdr = { request: async (method, params) => (method === 'worktree.list' && params.workspace_id === 'w1' ? { source: { repo_root: r.checkout } } : null) };
  assert.deepStrictEqual(await baseForWorkspace(herdr, 'w1'), { base: r.fresh, notice: null });
});

test('a fetch that hangs is a timeout notice, not an error', async () => {
  const hang = async (_cwd, args) => { if (args[0] === 'fetch') throw Object.assign(new Error('killed'), { timedOut: true }); return ''; };
  assert.deepStrictEqual(await resolveBase('/nowhere', '', { git: hang }), { base: null, notice: 'Could not fetch origin (timed out), so the worktree starts from the current HEAD.' });
});

test('a base the user typed becomes its commit; one git does not know goes through as typed', async () => {
  const r = behind();
  assert.deepStrictEqual(await resolveBase(r.checkout, 'origin/main'), { base: r.fresh, notice: null });
  assert.deepStrictEqual(await resolveBase(r.checkout, 'main'), { base: r.first, notice: null });
  assert.deepStrictEqual(await resolveBase(r.checkout, 'no-such-branch'), { base: 'no-such-branch', notice: null });
});

test('a branch started from the commit tracks nothing; one from origin/main tracks main', async () => {
  const r = behind();
  const { base } = await resolveBase(r.checkout);
  git(r.checkout, 'worktree', 'add', '-q', '-b', 'from-sha', path.join(r.dir, 'wt-sha'), base);
  git(r.checkout, 'worktree', 'add', '-q', '-b', 'from-ref', path.join(r.dir, 'wt-ref'), 'origin/main');
  assert.throws(() => git(r.checkout, 'config', 'branch.from-sha.merge'));
  assert.strictEqual(git(r.checkout, 'config', 'branch.from-ref.merge'), 'refs/heads/main');
});

test('git never waits on a prompt, and keeps the ssh command git would use', () => {
  const env = gitEnv({ PATH: '/bin' });
  assert.strictEqual(env.GIT_TERMINAL_PROMPT, '0');
  assert.strictEqual(env.GIT_SSH_COMMAND, 'ssh -o BatchMode=yes');
  assert.strictEqual(gitEnv({}, 'ssh -i k').GIT_SSH_COMMAND, 'ssh -i k -o BatchMode=yes');
  // git itself lets GIT_SSH_COMMAND win over core.sshCommand
  assert.strictEqual(gitEnv({ GIT_SSH_COMMAND: 'ssh -i env' }, 'ssh -i k').GIT_SSH_COMMAND, 'ssh -i env -o BatchMode=yes');
});

// ---- the boss's brief ----

const template = fs.readFileSync(path.join(__dirname, '..', 'orchestrator-brief.md'), 'utf8');
function brief(json) {
  const s = new OrchestratorStore({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'orch-')), client: null, onChange: () => {}, briefTemplate: template });
  return s.brief({ name: 'Dark mode', slug: 'dark-mode', branch: 'mia/dark', repos: [], agent: 'claude', ...json });
}

test('the brief: fetch and origin/HEAD by default, the orchestrator base when it has one', () => {
  const plain = brief({ root: '/code', base: null });
  assert.match(plain, /Base for new worktrees: origin's default branch, fetched fresh/);
  assert.match(plain, /fetch --quiet origin &&/);
  assert.match(plain, /remote set-head origin --auto/);
  assert.match(plain, /--branch mia\/dark --base "\$base"/);
  assert.match(plain, /--branch mia\/dark--<variant> --base "\$base"/);
  assert.match(plain, /run the create without `--base`/);
  assert.match(plain, /git push -u origin HEAD/);
  assert.ok(!/\{\{/.test(plain), 'no placeholder left');

  const based = brief({ root: '/code', base: 'origin/release' });
  assert.match(based, /Base for new worktrees: `origin\/release`, after a fetch/);
  assert.match(based, /rev-parse --verify --quiet 'origin\/release\^\{commit\}'/);
  assert.ok(!/set-head/.test(based), 'set-head is only for origin/HEAD');
  assert.match(based, /does not resolve in a repo, ask the user/);
  assert.match(based, /If the fetch failed \(the create still runs\), tell the user\n\s+the base may be behind origin/);
  assert.match(based, /worktree open --cwd "\/code\/<repo>"/);
  assert.ok(!/\{\{/.test(based), 'no placeholder left');
});

// The bash blocks of step 1 in "Opening a worker" (create, then open), as
// rendered: each runs whole, as the boss would paste it, with a herdr on PATH
// that logs every call.
function stepOneBlocks(text) {
  const step = text.slice(text.indexOf('1. Create the worktree'), text.indexOf('2. Find its single pane'));
  return [...step.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]);
}
function run(block, shell) {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-bin-'));
  const log = path.join(bin, 'calls');
  fs.writeFileSync(path.join(bin, 'herdr'), `#!/bin/sh\nfor a in "$@"; do printf '%s\\t' "$a"; done >> '${log}'\necho >> '${log}'\n`, { mode: 0o755 });
  const r = spawnSync(shell, ['-c', block], { cwd: bin, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
  const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => l.replace(/\t$/, '').split('\t')) : [];
  return { status: r.status, calls };
}

for (const shell of ['/bin/bash', '/bin/zsh'].filter((s) => fs.existsSync(s))) {
  test(`step 1 in ${path.basename(shell)}: the create block alone, fresh base, set-head, offline; open on its own`, () => {
    const r = behind();
    const blocks = stepOneBlocks(brief({ root: r.root, base: null }));
    assert.strictEqual(blocks.length, 2, 'a create block and an open block');
    assert.ok(!/worktree open/.test(blocks[0]), 'the create block does not also open');
    assert.deepStrictEqual(run(blocks[0], shell), { status: 0, calls: [['worktree', 'create', '--cwd', r.odd, '--branch', 'mia/dark', '--base', r.fresh, '--no-focus']] });
    assert.deepStrictEqual(run(blocks[1], shell).calls, [['worktree', 'open', '--cwd', r.odd, '--branch', 'mia/dark', '--no-focus']]);

    const r2 = behind();
    git(r2.odd, 'remote', 'set-head', 'origin', '-d');
    assert.deepStrictEqual(run(stepOneBlocks(brief({ root: r2.root, base: null }))[0], shell).calls, [['worktree', 'create', '--cwd', r2.odd, '--branch', 'mia/dark', '--base', r2.fresh, '--no-focus']]);

    const r3 = behind();
    git(r3.odd, 'remote', 'set-url', 'origin', path.join(r3.dir, 'gone.git'));
    const offline = run(stepOneBlocks(brief({ root: r3.root, base: null }))[0], shell);
    assert.notStrictEqual(offline.status, 0, 'the block fails, so the boss sees it stopped');
    assert.deepStrictEqual(offline.calls, [], 'herdr is not called at all');

    const r4 = behind();
    const based = stepOneBlocks(brief({ root: r4.root, base: 'origin/main' }))[0];
    assert.deepStrictEqual(run(based, shell).calls, [['worktree', 'create', '--cwd', r4.odd, '--branch', 'mia/dark', '--base', r4.fresh, '--no-focus']]);
    git(r4.odd, 'remote', 'set-url', 'origin', path.join(r4.dir, 'gone.git'));
    r4.commit({ 'a.txt': 'three\n' }, 'not fetched');
    assert.deepStrictEqual(run(based, shell).calls, [['worktree', 'create', '--cwd', r4.odd, '--branch', 'mia/dark', '--base', r4.fresh, '--no-focus']], 'offline, a given base still resolves, as of the last fetch');
  });
}
