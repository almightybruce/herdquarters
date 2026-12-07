// people-hook.js runs before every prompt of every Claude agent the office
// starts. It speaks only in a boss folder whose PEOPLE.md changed since the
// session last saw it, and never fails the prompt.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { OrchestratorStore } = require('../orchestrators');

const HOOK = path.join(__dirname, '..', 'people-hook.js');
const T0 = Date.UTC(2026, 11, 7, 10, 20);
const boss = { name: 'Anna', agent: 'hq', role: 'boss', repo: '' };
const mikael = { name: 'Mikael', agent: 'hq-nametest', role: 'worker', repo: 'web' };
const tove = { name: 'Tove', agent: 'hq-nametest', role: 'worker', repo: 'web' };

function office() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'people-hook-'));
  const orch = path.join(root, 'orchestrators');
  fs.mkdirSync(path.join(orch, 'hq'), { recursive: true });
  const s = new OrchestratorStore({ dir: orch, client: null, onChange: () => {}, briefTemplate: '', timeZone: 'Europe/Stockholm' });
  return { root, orch, seen: path.join(root, 'people-seen'), boss: path.join(orch, 'hq'), s };
}

// Without the CLAUDE_PROJECT_DIR of the session running these tests.
function run(o, input, extraEnv = {}) {
  const env = { ...process.env, ...extraEnv };
  if (!('CLAUDE_PROJECT_DIR' in extraEnv)) delete env.CLAUDE_PROJECT_DIR;
  const r = spawnSync(process.execPath, [HOOK, o.seen, o.orch], { input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8', timeout: 10_000, env });
  return { status: r.status, out: r.stdout, context: r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.additionalContext : null, event: r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.hookEventName : null };
}
const prompt = (cwd, session = 's1') => ({ session_id: session, cwd, hook_event_name: 'UserPromptSubmit', prompt: 'ask Mikael' });

test('silent outside a boss folder, even next to a PEOPLE.md', () => {
  const o = office();
  o.s.setPeople({ hq: [boss, mikael] }, T0);
  o.s.setPeople({ hq: [boss] }, T0 + 60_000);
  const worker = fs.mkdtempSync(path.join(os.tmpdir(), 'worktree-'));
  fs.copyFileSync(path.join(o.boss, 'PEOPLE.md'), path.join(worker, 'PEOPLE.md'));
  fs.mkdirSync(path.join(o.boss, 'qa'));
  for (const cwd of [worker, path.join(o.boss, 'qa'), o.orch]) {
    const r = run(o, prompt(cwd));
    assert.strictEqual(r.status, 0);
    assert.strictEqual(r.out, '', cwd);
  }
});

test('silent when nothing changed; the note when someone left and who took over', () => {
  const o = office();
  o.s.setPeople({ hq: [boss, mikael] }, T0);
  assert.strictEqual(run(o, prompt(o.boss)).out, ''); // no changes yet
  assert.strictEqual(run(o, prompt(o.boss)).out, '');

  o.s.setPeople({ hq: [boss] }, T0 + 5 * 60_000);
  o.s.setPeople({ hq: [boss, tove] }, T0 + 10 * 60_000);
  const r = run(o, prompt(o.boss));
  assert.strictEqual(r.status, 0);
  assert.strictEqual(r.event, 'UserPromptSubmit');
  assert.match(r.context, /Tove took over `hq-nametest` from Mikael\./);
  assert.match(r.context, /Mikael \(`hq-nametest`, worker\) left\./);
  assert.match(r.context, /\| Tove \| `hq-nametest` \| worker \| web \|/);
  assert.match(r.context, /People rule in your brief/);
  assert.doesNotMatch(r.context, /\bask before\b|\bcheck it\b/i, 'facts, not orders');

  assert.strictEqual(run(o, prompt(o.boss)).out, '', 'said once');
  assert.match(run(o, prompt(o.boss, 's2')).context, /Tove took over/, 'another session has not seen it');
});

test('a later change shows only what is new', () => {
  const o = office();
  o.s.setPeople({ hq: [boss, mikael] }, T0);
  o.s.setPeople({ hq: [boss] }, T0 + 60_000);
  assert.match(run(o, prompt(o.boss)).context, /Mikael/);
  o.s.setPeople({ hq: [boss, tove] }, T0 + 30 * 60_000);
  const { context } = run(o, prompt(o.boss));
  const lines = context.split('\n').filter((l) => l.startsWith('- '));
  assert.deepStrictEqual(lines, ['- 2026-12-07 11:50 CET: Tove took over `hq-nametest` from Mikael.']);
});

const start = (cwd, source, session = 'n') => ({ session_id: session, cwd, hook_event_name: 'SessionStart', source });

test('a compaction or fork hears all recent changes; a fresh session hears nothing', () => {
  const o = office();
  o.s.setPeople({ hq: [boss, mikael] }, T0);
  o.s.setPeople({ hq: [boss, tove] }, T0 + 60_000);
  assert.strictEqual(run(o, start(o.boss, 'startup')).out, '');
  assert.strictEqual(run(o, prompt(o.boss, 'n')).out, '', 'the startup marked it seen');
  for (const source of ['compact', 'fork']) {
    const r = run(o, start(o.boss, source));
    assert.strictEqual(r.event, 'SessionStart');
    assert.match(r.context, /Tove took over/, source);
  }
});

test('a resume goes by what the session already heard', () => {
  const o = office();
  o.s.setPeople({ hq: [boss, mikael] }, T0);
  o.s.setPeople({ hq: [boss] }, T0 + 60_000);
  assert.match(run(o, prompt(o.boss, 'r')).context, /Mikael/);
  assert.strictEqual(run(o, start(o.boss, 'resume', 'r')).out, '', 'its transcript already holds the note');
  o.s.setPeople({ hq: [boss, tove] }, T0 + 30 * 60_000);
  const lines = run(o, start(o.boss, 'resume', 'r')).context.split('\n').filter((l) => l.startsWith('- '));
  assert.deepStrictEqual(lines, ['- 2026-12-07 11:50 CET: Tove took over `hq-nametest` from Mikael.']);
  assert.match(run(o, start(o.boss, 'resume', 'unknown')).context, /Mikael \(`hq-nametest`, worker\) left\./, 'no marker: all of it');
});

test('someone back after the boss heard they left is reported, never "nothing changed"', () => {
  const o = office();
  o.s.setPeople({ hq: [boss, mikael] }, T0);
  o.s.setPeople({ hq: [boss] }, T0 + 60_000);
  assert.match(run(o, prompt(o.boss)).context, /Mikael .* left\./);
  o.s.setPeople({ hq: [boss, mikael] }, T0 + 160_000);
  const { context } = run(o, prompt(o.boss));
  assert.match(context, /Mikael is back at `hq-nametest`\./);

  // Back within the minute: the "left" line is withdrawn, and a session that saw it hears so.
  // Times near now: the hook only calls lines under six days old a short gap.
  const t = Date.now() - 10 * 60_000;
  const q = office();
  q.s.setPeople({ hq: [boss, mikael] }, t);
  q.s.setPeople({ hq: [boss] }, t + 60_000);
  assert.match(run(q, prompt(q.boss)).context, /left\./);
  q.s.setPeople({ hq: [boss, mikael] }, t + 90_000);
  q.s.setPeople({ hq: [boss, mikael, { name: 'Erik', agent: 'hq-api', role: 'worker', repo: 'api' }] }, t + 120_000);
  q.s.setPeople({ hq: [boss, mikael] }, t + 200_000);
  const lines = run(q, prompt(q.boss)).context.split('\n').filter((l) => l.startsWith('- '));
  assert.strictEqual(lines[0], '- Mikael is at `hq-nametest` again; the earlier "left" line for Mikael was a short gap.', 'newest news first');
});

test('a short gap is reported even when older lines for that agent are still listed', () => {
  // Tove took over, then had a short gap.
  const t = Date.now() - 30 * 60_000;
  const o = office();
  o.s.setPeople({ hq: [boss, mikael] }, t);
  o.s.setPeople({ hq: [boss, tove] }, t + 5 * 60_000);
  assert.match(run(o, prompt(o.boss)).context, /Tove took over/);
  o.s.setPeople({ hq: [boss] }, t + 10 * 60_000);
  assert.match(run(o, prompt(o.boss)).context, /Tove \(`hq-nametest`, worker\) left\./);
  o.s.setPeople({ hq: [boss, tove] }, t + 10 * 60_000 + 30_000);
  assert.match(run(o, prompt(o.boss)).context, /^- Tove is at `hq-nametest` again;/m);

  // A week-old "back" line is still listed, then a short gap.
  const DAY = 24 * 60 * 60_000;
  const old = Date.now() - 7 * DAY + 60_000;
  const p = office();
  p.s.setPeople({ hq: [boss, mikael] }, old - 60_000);
  p.s.setPeople({ hq: [boss] }, old);
  p.s.setPeople({ hq: [boss, mikael] }, old + 2 * 60_000);
  assert.match(run(p, prompt(p.boss)).context, /Mikael is back/);
  p.s.setPeople({ hq: [boss] }, Date.now() - 60_000);
  assert.match(run(p, prompt(p.boss)).context, /Mikael \(`hq-nametest`, worker\) left\./);
  p.s.setPeople({ hq: [boss, mikael] }, Date.now() - 30_000);
  assert.match(run(p, prompt(p.boss)).context, /^- Mikael is at `hq-nametest` again;/m);
});

test('a "left" line that aged out is not called a short gap', () => {
  const DAY = 24 * 60 * 60_000;
  const erik = { name: 'Erik', agent: 'hq-api', role: 'worker', repo: 'api' };
  for (const ago of [7 * DAY + 60_000, 8 * DAY]) {
    const o = office();
    const t = Date.now() - ago;
    o.s.setPeople({ hq: [boss, mikael] }, t - 60_000);
    o.s.setPeople({ hq: [boss] }, t);
    o.s.setPeople({ hq: [boss, mikael] }, t + 2 * 60_000);
    const seen = run(o, prompt(o.boss)).context;
    assert.match(seen, /Mikael is back at `hq-nametest`\./);
    o.s.setPeople({ hq: [boss, mikael, erik] }); // a week on: the "left" line (and maybe the "back" one) aged out
    assert.strictEqual(run(o, prompt(o.boss)).out, '', `${ago / DAY} days`);
  }
});

test('silent when someone only joined', () => {
  const o = office();
  o.s.setPeople({ hq: [boss, mikael] }, T0);
  o.s.setPeople({ hq: [boss] }, T0 + 60_000);
  assert.match(run(o, prompt(o.boss)).context, /left/);
  o.s.setPeople({ hq: [boss, { name: 'Erik', agent: 'hq-api', role: 'worker', repo: 'api' }] }, T0 + 5 * 60_000);
  assert.strictEqual(run(o, prompt(o.boss)).out, '');
});

test("the session's project folder counts, not where it cd'd to", () => {
  const o = office();
  o.s.setPeople({ hq: [boss, mikael] }, T0);
  o.s.setPeople({ hq: [boss] }, T0 + 60_000);
  fs.mkdirSync(path.join(o.boss, 'inbox'));
  assert.strictEqual(run(o, prompt(path.join(o.boss, 'inbox'), 'a')).out, '', 'cwd alone: not the boss folder');
  assert.match(run(o, prompt(path.join(o.boss, 'inbox'), 'b'), { CLAUDE_PROJECT_DIR: o.boss }).context, /left/);
  const worker = fs.mkdtempSync(path.join(os.tmpdir(), 'worktree-'));
  assert.strictEqual(run(o, prompt(o.boss, 'c'), { CLAUDE_PROJECT_DIR: worker }).out, '', "a worker that cd'd into the boss folder");
});

test('never a non-zero exit or output on bad input', () => {
  const o = office();
  fs.writeFileSync(path.join(o.boss, 'PEOPLE.md'), '# People\n');
  for (const input of ['', 'not json', 'null', '[]', '{}', JSON.stringify({ session_id: 's', hook_event_name: 'UserPromptSubmit', cwd: 42 }),
    JSON.stringify({ session_id: '../../x', hook_event_name: 'UserPromptSubmit', cwd: '/nonexistent' })]) {
    const r = run(o, input);
    assert.strictEqual(r.status, 0, input);
    assert.strictEqual(r.out, '', input);
  }
  const noArgs = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(prompt(o.boss)), encoding: 'utf8' });
  assert.strictEqual(noArgs.status, 0);
  assert.strictEqual(noArgs.stdout, '');
  fs.writeFileSync(o.seen, 'a file where the folder should be');
  const r = run(o, prompt(o.boss));
  assert.strictEqual(r.status, 0);
});
