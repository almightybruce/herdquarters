// A Claude agent's model and effort come from the newest reply in its transcript.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAgentModels, lastReply, projectFolder } = require('../agent-models');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-models-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

const reply = (model, effort, extra = {}) => JSON.stringify({ type: 'assistant', message: { model, content: [] }, ...(effort ? { effort } : {}), ...extra });
const user = (text = 'hi') => JSON.stringify({ type: 'user', message: { content: text } });
const claude = (id, cwd = '/work/app') => ({ agent: 'claude', pane_id: `p-${id}`, cwd, agent_session: { kind: 'id', value: id } });

let n = 0;
function transcript(lines, { cwd = '/work/app', folder } = {}) {
  const dir = path.join(root, `claude-${++n}`);
  const id = `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
  const project = path.join(dir, 'projects', folder || projectFolder(cwd));
  fs.mkdirSync(project, { recursive: true });
  const file = path.join(project, `${id}.jsonl`);
  fs.writeFileSync(file, lines.join('\n') + '\n');
  return { models: createAgentModels({ claudeDir: dir }), id, file, dir };
}

test('the newest reply wins', () => {
  assert.deepStrictEqual(lastReply([reply('claude-sonnet-5-5', 'low'), user(), reply('claude-opus-5-5', 'high'), user()].join('\n')), { model: 'claude-opus-5-5', effort: 'high' });
});

test('side chains, synthetic replies and broken lines are skipped', () => {
  const text = [reply('claude-opus-5-5', 'max'), reply('claude-haiku-5-5', 'low', { isSidechain: true }), reply('<synthetic>'), '{"type":"assistant","mess'].join('\n');
  assert.deepStrictEqual(lastReply(text), { model: 'claude-opus-5-5', effort: 'max' });
});

test('a reply without effort has none', () => {
  assert.deepStrictEqual(lastReply(reply('claude-haiku-5-5')), { model: 'claude-haiku-5-5', effort: null });
  assert.strictEqual(lastReply(user()), null);
});

test('a Claude agent gets the model and effort from its transcript', async () => {
  const { models, id } = transcript([user(), reply('claude-opus-5-5', 'xhigh')]);
  const snapshot = { agents: [claude(id), { agent: 'pi', pane_id: 'p-pi', agent_session: { value: id } }] };
  await models.annotate(snapshot);
  assert.strictEqual(snapshot.agents[0].model, 'claude-opus-5-5');
  assert.strictEqual(snapshot.agents[0].effort, 'xhigh');
  assert.strictEqual(snapshot.agents[1].model, undefined);
});

test('the transcript is found when the agent has moved to another folder', async () => {
  const { models, id } = transcript([reply('claude-sonnet-5-5', 'medium')], { folder: '-somewhere-else' });
  const [a] = (await models.annotate({ agents: [claude(id, '/work/app/sub')] })).agents;
  assert.strictEqual(a.model, 'claude-sonnet-5-5');
});

test('a long line after the last reply does not hide it', async () => {
  const { models, id } = transcript([reply('claude-fable-5-1', 'max'), user('x'.repeat(600 * 1024))]);
  const [a] = (await models.annotate({ agents: [claude(id)] })).agents;
  assert.strictEqual(a.model, 'claude-fable-5-1');
});

test('a switched model shows once the transcript grows', async () => {
  const { models, id, file } = transcript([reply('claude-opus-5-5', 'high')]);
  assert.strictEqual((await models.annotate({ agents: [claude(id)] })).agents[0].model, 'claude-opus-5-5');
  fs.appendFileSync(file, reply('claude-sonnet-5-5', 'low') + '\n');
  const [a] = (await models.annotate({ agents: [claude(id)] })).agents;
  assert.deepStrictEqual([a.model, a.effort], ['claude-sonnet-5-5', 'low']);
});

test('a missing transcript is looked for again later, not on every refresh', async () => {
  const { models, dir } = transcript([]);
  const id = 'aaaaaaaa-0000-0000-0000-000000000001';
  assert.strictEqual((await models.annotate({ agents: [claude(id)] }, 1000)).agents[0].model, undefined);
  const file = path.join(dir, 'projects', projectFolder('/work/app'), `${id}.jsonl`);
  fs.writeFileSync(file, reply('claude-opus-5-5', 'high') + '\n');
  assert.strictEqual((await models.annotate({ agents: [claude(id)] }, 2000)).agents[0].model, undefined);
  assert.strictEqual((await models.annotate({ agents: [claude(id)] }, 20000)).agents[0].model, 'claude-opus-5-5');
});

test('a session id that is not a plain id is ignored', async () => {
  const { models } = transcript([reply('claude-opus-5-5', 'high')]);
  const [a] = (await models.annotate({ agents: [claude('../../etc/passwd')] })).agents;
  assert.strictEqual(a.model, undefined);
});
