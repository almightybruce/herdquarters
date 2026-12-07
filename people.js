// PEOPLE.md's "Recent changes": who left a desk and who took over an agent
// name, so a boss that remembers "Mikael" can find out that person left. The
// office diffs each new roster against the last one, keyed by herdr agent name
// (not the boss's own row: "X took over the boss" would read as someone else). The
// last roster and the changes live in people-history.json next to PEOPLE.md,
// so they survive an app restart. Pure functions, no Electron.
const HISTORY_FILE = 'people-history.json';
const KEEP_CHANGES = 20;
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
// A leave and a different person on the same agent name this close together make one line.
const SAME_MINUTE_MS = 60 * 1000;
// The same person back this soon was a snapshot gap: the "left" line goes. Later
// the boss may already have been told, so a "back" line says so instead.
const FLAP_MS = 60 * 1000;

const cell = (v) => String(v || '').replace(/[|`\r\n]/g, ' ').trim(); // values come from the renderer
const capName = (n) => cell(n).charAt(0).toUpperCase() + cell(n).slice(1).toLowerCase();

function normalizePeople(people) {
  return (Array.isArray(people) ? people : []).map((p) => ({
    name: capName(p?.name), agent: cell(p?.agent), role: cell(p?.role), repo: cell(p?.repo),
  }));
}

// The rows of a PEOPLE.md the office wrote, for a folder that has no history file yet.
function parseRoster(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const m = line.match(/^\| ([^|]+) \| `([^`|]+)` \| ([^|]+) \| ([^|]+) \|$/);
    if (!m) continue;
    const role = m[3].trim() === 'boss (you)' ? 'boss' : m[3].trim();
    out.push({ name: m[1].trim(), agent: m[2].trim(), role, repo: m[4].trim() === '–' ? '' : m[4].trim() });
  }
  return out;
}

// changes: newest first, [{ at, type: 'left' | 'took-over' | 'back', agent, name, from?, role }].
function diffPeople(prev, next, changes = [], now = Date.now()) {
  const byAgent = (list) => new Map(list.filter((p) => p.agent && p.role !== 'boss').map((p) => [p.agent, p]));
  const before = byAgent(prev || []);
  const after = byAgent(next || []);
  const out = (changes || []).filter((c) => c && Number.isFinite(c.at) && c.agent);
  for (const [agent, p] of before) {
    if (!after.has(agent)) out.unshift({ at: now, type: 'left', agent, name: p.name, role: p.role });
  }
  for (const [agent, p] of after) {
    const was = before.get(agent);
    if (was) {
      if (was.name !== p.name) out.unshift({ at: now, type: 'took-over', agent, name: p.name, from: was.name, role: p.role });
      continue;
    }
    const i = out.findIndex((c) => c.agent === agent);
    const last = out[i];
    if (!last || last.type !== 'left') continue; // someone new: the table shows them
    if (last.name === p.name) {
      if (now - last.at <= FLAP_MS) out.splice(i, 1);
      else out.unshift({ at: now, type: 'back', agent, name: p.name, role: p.role });
    } else {
      const line = { at: now, type: 'took-over', agent, name: p.name, from: last.name, role: p.role };
      if (now - last.at <= SAME_MINUTE_MS) out.splice(i, 1);
      out.unshift(line);
    }
  }
  return out.filter((c) => now - c.at <= KEEP_MS).sort((a, b) => b.at - a.at).slice(0, KEEP_CHANGES);
}

// "2026-12-07 11:20 CET" in the office's zone (or the machine's).
function formatTime(ms, timeZone) {
  let parts;
  try {
    parts = new Intl.DateTimeFormat('en-GB', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short',
    }).formatToParts(new Date(ms));
  } catch { return new Date(ms).toISOString(); }
  const get = (t) => parts.find((p) => p.type === t)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')} ${get('timeZoneName')}`.trim();
}

function changeLine(c, timeZone) {
  const at = formatTime(c.at, timeZone);
  if (c.type === 'took-over') return `- ${at}: ${c.name} took over \`${c.agent}\` from ${c.from}.`;
  if (c.type === 'back') return `- ${at}: ${c.name} is back at \`${c.agent}\`.`;
  return `- ${at}: ${c.name} (\`${c.agent}\`, ${c.role || 'agent'}) left.`;
}

function changesMarkdown(changes, timeZone) {
  if (!changes?.length) return [];
  return [
    '## Recent changes',
    '',
    'Newest first. A name the user uses may belong to someone who left.',
    '',
    ...changes.map((c) => changeLine(c, timeZone)),
    '',
  ];
}

module.exports = { HISTORY_FILE, KEEP_CHANGES, KEEP_MS, FLAP_MS, SAME_MINUTE_MS, cell, capName, normalizePeople, parseRoster, diffPeople, formatTime, changeLine, changesMarkdown };
