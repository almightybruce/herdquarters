// The base for a new worktree: origin's default branch, fetched fresh, as a
// commit SHA. herdr branches from the repo's checked-out HEAD when no base is
// given. A SHA rather than a ref like origin/main, because git sets a
// remote-tracking start point as the new branch's upstream, and a plain
// `git push` could then target main.

const { execFile } = require('node:child_process');

const FETCH_TIMEOUT_MS = 20_000;
const GIT_TIMEOUT_MS = 10_000;

// There is no terminal to type a password or passphrase into. GIT_SSH_COMMAND
// beats core.sshCommand, so a configured one is carried over, not dropped.
function gitEnv(env = process.env, sshCommand = '') {
  const ssh = env.GIT_SSH_COMMAND || sshCommand || 'ssh';
  return { ...env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_SSH_COMMAND: `${ssh} -o BatchMode=yes` };
}

function runGit(cwd, args, { timeout = GIT_TIMEOUT_MS, sshCommand = '' } = {}) {
  return new Promise((resolve, reject) => {
    execFile('git', ['-C', cwd, ...args], { timeout, env: gitEnv(process.env, sshCommand), maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(Object.assign(new Error(String(stderr || err.message).trim().split('\n').pop()), { timedOut: !!err.killed }));
      else resolve(String(stdout).trim());
    });
  });
}

const fetchError = (err) => (err.timedOut ? 'timed out' : err.message || 'failed');

// repo: any checkout of the repo. base: what the user typed, or empty for the
// default. Resolves { base: sha | null, notice: string | null }; base null
// means create without --base (from HEAD), and notice says why.
async function resolveBase(repo, base = '', { git = runGit } = {}) {
  const sha = (ref) => git(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).catch(() => '');
  const sshCommand = await git(repo, ['config', '--get', 'core.sshCommand']).catch(() => '');
  const network = { timeout: FETCH_TIMEOUT_MS, sshCommand };
  let fetchFailed = null;
  try { await git(repo, ['fetch', '--quiet', 'origin'], network); } catch (err) { fetchFailed = fetchError(err); }
  if (base) {
    // A base the user typed may be local, so it goes ahead without the fetch.
    // Unknown to git: hand it to herdr as typed, which reports the error.
    return { base: (await sha(base)) || base, notice: fetchFailed ? `Could not fetch origin (${fetchFailed}), so ${base} may be behind.` : null };
  }
  if (fetchFailed) return { base: null, notice: `Could not fetch origin (${fetchFailed}), so the worktree starts from the current HEAD.` };
  let commit = await sha('origin/HEAD');
  if (!commit) {
    await git(repo, ['remote', 'set-head', 'origin', '--auto'], network).catch(() => {});
    commit = await sha('origin/HEAD');
  }
  if (!commit) return { base: null, notice: 'origin has no default branch (origin/HEAD), so the worktree starts from the current HEAD.' };
  return { base: commit, notice: null };
}

// The New worktree dialog: the base for a workspace's repo, found through
// herdr. client: HerdrClient. A busy or slow herdr is normal (see
// worktrees.js), so the create still goes ahead, from HEAD, with a notice.
async function baseForWorkspace(client, workspace_id, base = '', opts = {}) {
  const typed = String(base || '').trim();
  const list = await client.request('worktree.list', { workspace_id }).catch(() => null);
  const repo = list?.source?.repo_root || list?.source?.source_checkout_path;
  if (repo) return resolveBase(repo, typed, opts);
  if (!typed) return { base: null, notice: 'Could not find the repo to fetch, so the worktree starts from the current HEAD.' };
  // Unresolved, a remote ref goes to herdr as is, and git makes it the new branch's upstream.
  const tracks = typed.startsWith('origin/') ? ` The branch will track ${typed}: push it with git push -u origin HEAD.` : '';
  return { base: typed, notice: `Could not find the repo to fetch, so ${typed} may be behind.${tracks}` };
}

module.exports = { resolveBase, baseForWorkspace, runGit, gitEnv, FETCH_TIMEOUT_MS };
