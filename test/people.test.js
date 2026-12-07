// PEOPLE.md remembers who left and who took over an agent name, so a boss
// holding an old name can find out (people.js, OrchestratorStore.setPeople).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { diffPeople, formatTime, parseRoster, KEEP_CHANGES, FLAP_MS, HISTORY_FILE } = require('../people');
const { OrchestratorStore, peopleMarkdown } = require('../orchestrators');

const MIN = 60 * 1000;
const T0 = Date.UTC(2026, 11, 7, 10, 20); // 11:20 CET
const boss = { name: 'Anna', agent: 'hq', role: 'boss', repo: '' };
const mikael = { name: 'Mikael', agent: 'hq-nametest', role: 'worker', repo: 'web' };
const tove = { name: 'Tove', agent: 'hq-nametest', role: 'worker', repo: 'web' };

test('an agent that is gone from the roster left', () => {
  const changes = diffPeople([boss, mikael], [boss], [], T0);
  assert.deepStrictEqual(changes, [{ at: T0, type: 'left', agent: 'hq-nametest', name: 'Mikael', role: 'worker' }]);
});

test('a new name on the same agent name took over, in one snapshot or after a leave', () => {
  assert.deepStrictEqual(diffPeople([boss, mikael], [boss, tove], [], T0),
    [{ at: T0, type: 'took-over', agent: 'hq-nametest', name: 'Tove', from: 'Mikael', role: 'worker' }]);

  const left = diffPeople([boss, mikael], [boss], [], T0);
  const later = diffPeople([boss], [boss, tove], left, T0 + 5 * MIN);
  assert.deepStrictEqual(later.map((c) => [c.type, c.name, c.from]), [['took-over', 'Tove', 'Mikael'], ['left', 'Mikael', undefined]]);
});

test('a leave and a rejoin within the same minute make one line', () => {
  const left = diffPeople([boss, mikael], [boss], [], T0);
  const back = diffPeople([boss], [boss, tove], left, T0 + 20 * 1000);
  assert.deepStrictEqual(back.map((c) => [c.type, c.name, c.from]), [['took-over', 'Tove', 'Mikael']]);
});

test('a desk missing from one snapshot and back with the same name leaves no trace', () => {
  const gap = diffPeople([boss, mikael], [boss], [], T0);
  assert.deepStrictEqual(diffPeople([boss], [boss, mikael], gap, T0 + 3 * 1000), []);
  assert.deepStrictEqual(diffPeople([boss], [boss, mikael], gap, T0 + FLAP_MS - 1), []);
  // Gone for longer than a snapshot gap: it says so.
  assert.deepStrictEqual(diffPeople([boss], [boss, mikael], gap, T0 + FLAP_MS + MIN).map((c) => c.type), ['back', 'left']);
});

test("the boss's own row never makes a change line", () => {
  const bob = { ...boss, name: 'Bob' };
  assert.deepStrictEqual(diffPeople([boss, mikael], [bob, mikael], [], T0), []);
  assert.deepStrictEqual(diffPeople([boss, mikael], [mikael], [], T0), []);
});

test('a new agent and an unchanged roster add nothing; rows without an agent name are ignored', () => {
  assert.deepStrictEqual(diffPeople([boss], [boss, mikael], [], T0), []);
  assert.deepStrictEqual(diffPeople([boss, mikael], [boss, mikael], [], T0), []);
  assert.deepStrictEqual(diffPeople([boss, { name: 'Erik', agent: '', role: 'worker' }], [boss], [], T0), []);
});

test('history keeps the newest changes, and none older than 7 days', () => {
  let roster = [boss];
  let changes = [];
  for (let i = 0; i < KEEP_CHANGES + 5; i++) {
    const p = { name: `P${i}`, agent: `hq-${i}`, role: 'worker', repo: '' };
    changes = diffPeople(roster, [boss, p], changes, T0 + i * 2 * FLAP_MS);
    roster = [boss, p];
  }
  assert.strictEqual(changes.length, KEEP_CHANGES);
  assert.strictEqual(changes[0].name, `P${KEEP_CHANGES + 3}`);
  const week = diffPeople(roster, roster, changes, changes[0].at + 7 * 24 * 60 * MIN + 1);
  assert.deepStrictEqual(week, []);
});

test('times are local with the zone abbreviation', () => {
  assert.strictEqual(formatTime(T0, 'Europe/Stockholm'), '2026-12-07 11:20 CET');
  assert.strictEqual(formatTime(Date.UTC(2026, 6, 1, 9, 5), 'Europe/Stockholm'), '2026-07-01 11:05 CEST');
});

test('parseRoster() reads back the rows peopleMarkdown() wrote', () => {
  const md = peopleMarkdown([boss, mikael, { name: 'Erik', agent: '', role: 'qa' }]);
  assert.deepStrictEqual(parseRoster(md), [boss, mikael]);
});

function store() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'people-'));
  fs.mkdirSync(path.join(dir, 'hq'));
  const s = new OrchestratorStore({ dir, client: null, onChange: () => {}, briefTemplate: '', timeZone: 'Europe/Stockholm' });
  return { s, file: path.join(dir, 'hq', 'PEOPLE.md'), dir };
}

test('setPeople() writes "Recent changes" below the table', () => {
  const { s, file } = store();
  s.setPeople({ hq: [boss, mikael] }, T0 - MIN);
  assert.ok(!fs.readFileSync(file, 'utf8').includes('Recent changes'));
  s.setPeople({ hq: [boss] }, T0);
  s.setPeople({ hq: [boss, tove] }, T0 + 5 * MIN);
  const text = fs.readFileSync(file, 'utf8');
  const recent = text.slice(text.indexOf('## Recent changes'));
  assert.ok(text.indexOf('| Tove |') < text.indexOf('## Recent changes'));
  assert.deepStrictEqual(recent.split('\n').filter((l) => l.startsWith('- ')), [
    '- 2026-12-07 11:25 CET: Tove took over `hq-nametest` from Mikael.',
    '- 2026-12-07 11:20 CET: Mikael (`hq-nametest`, worker) left.',
  ]);
});

test('setPeople() keeps the history across a restart', () => {
  const { s, dir } = store();
  s.setPeople({ hq: [boss, mikael] }, T0 - MIN);
  s.setPeople({ hq: [boss] }, T0);
  const again = new OrchestratorStore({ dir, client: null, onChange: () => {}, briefTemplate: '', timeZone: 'Europe/Stockholm' });
  again.setPeople({ hq: [boss, tove] }, T0 + 5 * MIN);
  const { changes } = JSON.parse(fs.readFileSync(path.join(dir, 'hq', HISTORY_FILE), 'utf8'));
  assert.deepStrictEqual(changes.map((c) => c.type), ['took-over', 'left']);
});

test('setPeople() without a history file diffs against the PEOPLE.md already there', () => {
  const { s, file } = store();
  fs.writeFileSync(file, peopleMarkdown([boss, mikael]));
  s.setPeople({ hq: [boss, tove] }, T0);
  assert.match(fs.readFileSync(file, 'utf8'), /Tove took over `hq-nametest` from Mikael\./);
});
