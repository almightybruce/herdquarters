// A Claude agent's model and effort, from the newest reply in its session transcript.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const TAILS = [256 * 1024, 4 * 1024 * 1024];
const RETRY_MS = 15_000;

const projectFolder = (cwd) => cwd.replace(/[^a-zA-Z0-9]/g, '-');

function lastReply(text) {
  const lines = text.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"type":"assistant"')) continue;
    let j;
    try { j = JSON.parse(lines[i]); } catch { continue; }
    const model = j.message?.model;
    if (j.type !== 'assistant' || j.isSidechain || typeof model !== 'string' || !model || model.startsWith('<')) continue;
    return { model, effort: typeof j.effort === 'string' && j.effort ? j.effort : null };
  }
  return null;
}

async function readTail(file, size) {
  const fh = await fs.promises.open(file, 'r');
  try {
    for (const want of TAILS) {
      const start = Math.max(0, size - want);
      const buf = Buffer.alloc(size - start);
      await fh.read(buf, 0, buf.length, start);
      let text = buf.toString('utf8');
      if (start > 0) text = text.slice(text.indexOf('\n') + 1);
      const found = lastReply(text);
      if (found || start === 0) return found;
    }
    return null;
  } finally {
    await fh.close();
  }
}

function createAgentModels({ claudeDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude') } = {}) {
  const projects = path.join(claudeDir, 'projects');
  const files = new Map();
  const missedAt = new Map();
  const read = new Map();

  const exists = (file) => fs.promises.stat(file).then((s) => s.isFile(), () => false);

  async function findTranscript(id, cwd) {
    const name = `${id}.jsonl`;
    if (cwd) {
      const guess = path.join(projects, projectFolder(cwd), name);
      if (await exists(guess)) return guess;
    }
    const dirs = await fs.promises.readdir(projects).catch(() => []);
    for (const d of dirs) {
      const file = path.join(projects, d, name);
      if (await exists(file)) return file;
    }
    return null;
  }

  async function forAgent(a, now) {
    const id = a.agent_session?.value;
    if (a.agent !== 'claude' || typeof id !== 'string' || !/^[\w-]+$/.test(id)) return null;
    let file = files.get(id);
    if (!file) {
      if (now - (missedAt.get(id) ?? -Infinity) < RETRY_MS) return null;
      file = await findTranscript(id, a.cwd);
      if (!file) { missedAt.set(id, now); return null; }
      files.set(id, file);
      missedAt.delete(id);
    }
    const stat = await fs.promises.stat(file).catch(() => null);
    if (!stat) { files.delete(id); read.delete(file); return null; }
    const seen = read.get(file);
    if (seen?.size === stat.size) return seen.value;
    const value = (await readTail(file, stat.size)) ?? seen?.value ?? null;
    read.set(file, { size: stat.size, value });
    return value;
  }

  async function annotate(snapshot, now = Date.now()) {
    await Promise.all((snapshot?.agents || []).map(async (a) => {
      const found = await forAgent(a, now).catch(() => null);
      if (found) Object.assign(a, found);
    }));
    return snapshot;
  }

  return { annotate };
}

module.exports = { createAgentModels, lastReply, projectFolder };
