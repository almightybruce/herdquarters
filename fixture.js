// Fake herdr snapshot for developing the scene without a live session. Run
// with OFFICE_FIXTURE=1. Mirrors a plausible session (four repos, two of them
// with linked worktrees, one closed worktree per repo that has any) but gives
// the agents one of every state. Every path and name here is invented.
const { workday } = require('./assistant');
const HOME = '/Users/dev';
const REPOS = `${HOME}/code`;
const WT = `${HOME}/.herdr/worktrees`;

const repo = (name) => ({ key: `${REPOS}/${name}/.git`, name, root: `${REPOS}/${name}` });
const R = {
  office: repo('herdquarters'),
  api: repo('api'),
  web: repo('web'),
  infra: repo('infra'),
};

const wt = (r, checkout, linked) => ({
  checkout_path: checkout, is_linked_worktree: linked, repo_key: r.key, repo_name: r.name, repo_root: r.root,
});
const ws = (id, label, worktree, focused = false) => ({
  workspace_id: id, number: 1, label, focused, pane_count: 1, tab_count: 1,
  active_tab_id: `${id}:t1`, agent_status: 'idle', worktree,
});
const pane = (id, wsId, cwd, label) => ({
  pane_id: id, workspace_id: wsId, tab_id: `${wsId}:t1`, cwd, foreground_cwd: cwd,
  focused: false, revision: 1, terminal_id: `term_${id}`, agent_status: 'unknown', ...(label ? { label } : {}),
});
const agent = (paneId, wsId, cwd, status, title, seq) => ({
  ...pane(paneId, wsId, cwd), agent: 'claude', agent_status: status,
  terminal_title: title, terminal_title_stripped: title, state_change_seq: seq,
});
const entry = (path, branch, linked, open) => ({
  path, branch, is_linked_worktree: linked, is_bare: false, is_detached: false, is_prunable: false,
  label: path.split('/').pop(), open_workspace_id: open,
});

// How full each agent's context window is (context.js): every paper pile shows
// on some desk. The office builder fills up and compacts 4 s into every 20 s,
// so the sweep plays whenever someone looks.
const ctx = (pct, compactedAt = null) => ({ context: { pct, windowSize: 1_000_000, compactedAt } });
const CYCLE_MS = 20_000;
const STARTED = Date.now();
function compacting(now) {
  const n = Math.floor((now - STARTED) / CYCLE_MS);
  const at = STARTED + n * CYCLE_MS + 4000;
  return now < at ? ctx(76, n ? at - CYCLE_MS : null) : ctx(9, at);
}

// The "Dark mode" orchestrator (fixture/orchestrators) works on this branch.
const ORCH_BRANCH = 'mia/dark-mode';

const P = {
  officeMain: R.office.root,
  officeSprites: `${WT}/herdquarters/pixel-sprites`,
  officeTest: `${WT}/herdquarters/test`,
  apiMain: R.api.root,
  apiDark: `${WT}/api/mia-dark-mode`,
  // A second checkout of the same repo for the orchestrator: an alternative implementation.
  apiDarkB: `${WT}/api/mia-dark-mode--b`,
  apiClosed: `${WT}/api/dev-theme-tokens-use-real-names`,
  webMain: R.web.root,
  webClosed: `${R.web.root}/.claude/worktrees/cancelled-experiment`,
  infraMain: R.infra.root,
  boss: `${__dirname}/fixture/orchestrators/dark-mode`,
};

exports.worktrees = function worktrees() {
  const source = (r, checkout, wsId) => ({ repo_key: r.key, repo_name: r.name, repo_root: r.root, source_checkout_path: checkout, source_workspace_id: wsId });
  return {
    [R.office.key]: {
      source: source(R.office, P.officeMain, 'w1'),
      worktrees: [
        entry(P.officeMain, 'main', false, 'w1'),
        entry(P.officeTest, 'test', true, 'w11'),
        entry(P.officeSprites, 'pixel-sprites', true, 'wP'),
      ],
    },
    [R.api.key]: {
      source: source(R.api, P.apiMain, 'wC'),
      worktrees: [
        entry(P.apiMain, 'main', false, 'wC'),
        entry(P.apiClosed, 'dev/theme-tokens-use-real-names', true, null),
        entry(P.apiDark, ORCH_BRANCH, true, 'wZ'),
        entry(P.apiDarkB, `${ORCH_BRANCH}--b`, true, 'wY'),
      ],
    },
    [R.web.key]: {
      source: source(R.web, P.webMain, 'wF'),
      worktrees: [
        entry(P.webMain, ORCH_BRANCH, false, 'wF'),
        entry(P.webClosed, 'cancelled-experiment', true, null),
      ],
    },
    [R.infra.key]: {
      source: source(R.infra, P.infraMain, 'wR'),
      worktrees: [entry(P.infraMain, ORCH_BRANCH, false, 'wR')],
    },
  };
};

exports.snapshot = function snapshot(now = Date.now()) {
  // One of each state: working, blocked (needs you), done, idle, plus a
  // second working agent so the focused one is not the only one typing.
  const agents = [
    { ...agent('wR:p1', 'wR', P.infraMain, 'working', 'Terraform plan for cluster upgrade', 955), ...ctx(12) },
    // web and the api worktree are the
    // "dark-mode" orchestrator's workers (fixture/orchestrators).
    { ...agent('wF:p2', 'wF', P.webMain, 'idle', 'Dark palette and the toggle', 1025), ...ctx(38) },
    { ...agent('wZ:p1', 'wZ', P.apiDark, 'working', 'Dark theme tokens behind a feature flag', 1005), ...ctx(57) },
    { ...agent('wY:p1', 'wY', P.apiDarkB, 'working', 'Dark theme, variant b: CSS variables', 1006), ...ctx(81) },
    { ...agent('wB:p1', 'wB', P.boss, 'working', 'Dark mode boss', 1040), ...ctx(72) },
    // The boss's ops agent, watching a deploy; the fixture has an open alert for it.
    { ...agent('wB:p2', 'wB', `${P.boss}/ops`, 'working', 'Watching web deploy', 1041), name: 'dark-mode-ops', ...ctx(68) },
    // Its Slack watcher, between checks; the fixture has two messages waiting on the user.
    { ...agent('wB:p3', 'wB', `${P.boss}/slack`, 'idle', 'Slack watcher', 1042), name: 'dark-mode-slack', ...ctx(52) },
    { ...agent('wP:p1', 'wP', P.officeSprites, 'working', '20 different characters agent office', 1031), label: 'Office builder', ...compacting(now) },
    // No context data: no pile.
    agent('w11:p1', 'w11', P.officeTest, 'idle', 'Claude Code', 1026),
    // A pi agent next to it, so the office shows a non-Claude kind.
    { ...agent('w11:p2', 'w11', P.officeTest, 'idle', 'π - office-test', 1027), agent: 'pi' },
  ];
  const MODELS = {
    'wR:p1': ['claude-sonnet-5-5', 'medium'], 'wF:p2': ['claude-opus-5-5', 'high'], 'wZ:p1': ['claude-opus-5-5', 'xhigh'],
    'wY:p1': ['claude-haiku-5-5', 'low'], 'wB:p1': ['claude-fable-5-1', 'max'], 'wB:p2': ['claude-sonnet-5-5', 'low'],
    'wB:p3': ['claude-haiku-5-5', null], 'wP:p1': ['claude-opus-5-5', 'high'], 'w11:p1': ['claude-sonnet-5-5', 'medium'],
  };
  for (const a of agents) if (MODELS[a.pane_id]) [a.model, a.effort] = MODELS[a.pane_id];
  const panes = [
    ...agents,
    pane('w1:p4', 'w1', P.officeMain),
    pane('wC:p4', 'wC', P.apiMain),
    pane('wF:p3', 'wF', P.webMain),
    pane('wP:p2', 'wP', P.officeSprites, 'npm start'),
    pane('wR:p2', 'wR', P.infraMain),
  ];
  return {
    version: 'fixture', protocol: 20,
    focused_pane_id: 'wP:p1', focused_tab_id: 'wP:t1', focused_workspace_id: 'wP',
    workspaces: [
      ws('w1', 'herdquarters', wt(R.office, P.officeMain, false)),
      ws('wC', 'api', wt(R.api, P.apiMain, false)),
      ws('wF', 'web', wt(R.web, P.webMain, false)),
      ws('wP', 'pixel-sprites', wt(R.office, P.officeSprites, true), true),
      ws('wR', 'infra', wt(R.infra, P.infraMain, false)),
      ws('wZ', 'mia-dark-mode', wt(R.api, P.apiDark, true)),
      ws('wY', 'mia-dark-mode--b', wt(R.api, P.apiDarkB, true)),
      ws('w11', 'test', wt(R.office, P.officeTest, true)),
      ws('wB', 'boss: Dark mode', undefined),
    ],
    tabs: [], layouts: [], agents, panes,
  };
};

// The assistant in fixture runs: a due reminder and the morning brief, so
// the bird has something to say. OFFICE_ASSISTANT=talk|dream|idle|wave|unread
// picks its mood (unread: an answer the user has not seen); OFFICE_CHAT=1
// opens the chat window.
// config: what Settings sent; a day off has no brief. due: the fixture
// notes that are due (notes.js dueNotes).
exports.assistant = function assistant(config = {}, due = []) {
  const now = Date.now();
  const mood = process.env.OFFICE_ASSISTANT || 'wave';
  const work = workday(config, now);
  return {
    enabled: true, workday: work, running: true, busy: mood === 'talk', dreaming: mood === 'dream', morning: mood === 'wave' && work, fixtureMood: mood,
    due: mood === 'wave' ? due.map((n) => ({ file: n.file, due: n.due, text: n.title, color: n.color })) : [],
    upcoming: [{ file: 'demo.md', due: now + 3 * 3600_000, text: 'Prep the demo for Friday' }],
    fixtureUnread: mood === 'unread' ? { text: 'Klara is stuck on the coverage check: it needs the prod VPN.', count: 2 } : null,
  };
};
exports.assistantChat = function assistantChat() {
  const t = Date.now() - 600_000;
  return [
    { role: 'note', text: '☀️ Morning brief', at: t },
    { role: 'assistant', text: 'Good morning Mia! Three things need you before lunch:\n\n1. **Dark mode**: [Maja](hq://desk/wB:p1) asks where the dark mode toggle should go.\n2. [Jonas on Slack](hq://slack/dark-mode) wants an answer about the flag.\n3. The deploy alert on **web** is still open ([board](hq://tab/dark-mode)).\n\nYou have standup at 09:30 and a reminder to talk to Noor at 10.', at: t + 5000 },
    { role: 'user', text: 'Remind me to prep the demo at 15', at: t + 60_000 },
    { role: 'assistant', text: 'Done. I will nudge you at **15:00** today.', at: t + 65_000 },
  ];
};

// The corkboard in fixture runs: every color, an overdue note, a due one, one
// later today, a few later ones, and some with details. store: NotesStore.
exports.seedNotes = function seedNotes(store) {
  const now = Date.now();
  const at = (days, h, m = 0) => { const d = new Date(now); d.setDate(d.getDate() + days); d.setHours(h, m, 0, 0); return d.getTime(); };
  const notes = [
    { title: 'Answer Jonas about the dark mode flag', due: now - 3 * 3600_000, color: 'orange', details: 'He asked in #web-team whether the flag should be on in stage.' },
    { title: 'Talk to Noor about the dark palette', due: now - 60_000, color: 'pink', details: 'About the contrast on the muted text.\n\n- Does it pass AA on the panel color?\n- Ask about the warn yellow' },
    { title: 'Merge the web PR', color: 'mint', details: 'After QA is green.' },
    { title: 'Prep the demo for Friday', due: now + 3 * 3600_000, color: 'yellow' },
    { title: 'Try zed again', color: 'lilac' },
    { title: 'Book the dentist', due: at(2, 9), color: 'sky' },
    { title: 'Write the retro notes', due: at(1, 16), color: 'teal' },
    { title: 'Order a new keyboard', color: 'lime' },
    { title: 'Read the herdr changelog', color: 'paper' },
    { title: 'Renew the domain', due: at(5, 10), color: 'red' },
  ];
  notes.forEach((n, i) => store.create(n, now - (notes.length - i) * 60_000));
};

// Plan limits in fixture runs: Claude busy this session, Codex near its cap.
exports.usage = function usage(now = Date.now()) {
  const h = 3600_000;
  return {
    claude: {
      status: 'ok',
      windows: [
        { id: 'session', label: 'Session', short: '5h', usedPercent: 42, resetsAt: now + 2 * h + 5 * 60_000 },
        { id: 'week', label: 'Week', short: 'wk', usedPercent: 18, resetsAt: now + 5 * 24 * h + 18 * h },
        { id: 'week:opus', label: 'Week Opus', short: 'wk Opus', usedPercent: 7, resetsAt: now + 5 * 24 * h + 18 * h },
      ],
      signInEndsAt: now + 3 * 24 * h,
    },
    codex: {
      status: 'ok', plan: 'Plus',
      windows: [
        { id: 'primary', label: '5 hours', short: '5h', usedPercent: 91, resetsAt: now + 47 * 60_000 },
        { id: 'secondary', label: 'Week', short: 'wk', usedPercent: 63, resetsAt: now + 2 * 24 * h + 4 * h },
      ],
    },
  };
};
