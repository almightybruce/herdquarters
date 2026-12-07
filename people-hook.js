// Claude Code hook (UserPromptSubmit and SessionStart) for every Claude agent
// the office starts: `people-hook.js <seen dir> <orchestrators dir>`. Only for a
// session started in a boss folder (a direct child of the orchestrators dir with
// a PEOPLE.md) does it speak: when someone left or took over an agent name since
// the session last saw PEOPLE.md, it adds those lines and the current table, so
// the boss does not act on a name it remembers from before. One marker per
// session in the seen dir. It never blocks the prompt: it always exits 0 and
// says nothing when anything goes wrong.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MARK_KEEP_MS = 14 * 24 * 60 * 60 * 1000;

const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
const safeId = (id) => String(id).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 120);

// Where the session started (the hooks' CLAUDE_PROJECT_DIR), so a boss that cd'd into inbox/ still hears.
function bossFolder(dir, orchestratorsDir) {
  if (typeof dir !== 'string' || !dir || !orchestratorsDir) return null;
  const folder = real(dir);
  if (path.dirname(folder) !== real(orchestratorsDir)) return null;
  return fs.existsSync(path.join(folder, 'PEOPLE.md')) ? folder : null;
}

// The table (or the "nobody" line) and the change lines of a PEOPLE.md.
function parsePeopleFile(text) {
  const [top, recent = ''] = String(text).split(/^## Recent changes\s*$/m);
  const table = top.split('\n').filter((l) => l.startsWith('|') || l.startsWith('_Nobody'));
  const changes = recent.split('\n').filter((l) => l.startsWith('- '));
  return { table, changes };
}

function readMark(file) {
  try {
    const m = JSON.parse(fs.readFileSync(file, 'utf8'));
    return m && typeof m.hash === 'string' && Array.isArray(m.seen) ? m : null;
  } catch { return null; }
}

function writeMark(dir, file, mark, now) {
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(mark));
  fs.renameSync(tmp, file);
  for (const name of fs.readdirSync(dir)) {
    const f = path.join(dir, name);
    try { if (now - fs.statSync(f).mtimeMs > MARK_KEEP_MS) fs.unlinkSync(f); } catch { /* gone */ }
  }
}

// Facts only: the brief's People rule says what to do about a name that left.
function note(file, changes, table, sinceLastSeen) {
  return [
    sinceLastSeen
      ? `Herdquarters: PEOPLE.md (${file}) changed since this session last read it.`
      : `Herdquarters: PEOPLE.md (${file}) lists recent changes to who sits at which desk.`,
    'Changes, newest first:',
    ...changes,
    'Names in your earlier context may be out of date; the People rule in your brief says how to handle a name that left.',
    'Current people:',
    ...table,
  ].join('\n');
}

// A "left" line this session saw that the office withdrew because the person
// came back within the minute. A line that aged out or fell off the cap is not
// one: its agent has a newer line, or the line is days old.
const FLAP_LINE_MAX_AGE_MS = 6 * 24 * 60 * 60 * 1000;
function backAgain(seen, changes, table, now) {
  const out = [];
  for (const line of seen) {
    if (changes.includes(line)) continue;
    const m = String(line).match(/^- (\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d)\b.*?: (.+?) \(`([^`]+)`, [^)]*\) left\.$/);
    if (!m) continue;
    const [, y, mo, d, h, mi, name, agent] = m;
    // Read as UTC: the zone is only an abbreviation, and hours do not matter against days.
    if (now - Date.UTC(+y, +mo - 1, +d, +h, +mi) > FLAP_LINE_MAX_AGE_MS) continue;
    if (changes.some((c) => c.includes(`\`${agent}\``) && c.slice(2, 18) > line.slice(2, 18))) continue;
    if (!table.some((row) => row.startsWith(`| ${name} | \`${agent}\` |`))) continue;
    out.push(`- ${name} is at \`${agent}\` again; the earlier "left" line for ${name} was a short gap.`);
  }
  return out;
}

// The additionalContext for this hook input, or null to stay silent. Updates the session's marker.
function peopleNote(input, { seenDir, orchestratorsDir, env = process.env, now = Date.now() } = {}) {
  if (!input || typeof input !== 'object' || !input.session_id || !seenDir) return null;
  const event = input.hook_event_name;
  if (event !== 'UserPromptSubmit' && event !== 'SessionStart') return null;
  const folder = bossFolder(env.CLAUDE_PROJECT_DIR || input.cwd, orchestratorsDir);
  if (!folder) return null;
  const file = path.join(folder, 'PEOPLE.md');
  const text = fs.readFileSync(file, 'utf8');
  const { table, changes } = parsePeopleFile(text);
  const hash = crypto.createHash('sha1').update(text).digest('hex');
  const markFile = path.join(seenDir, `${safeId(input.session_id)}.json`);
  const mark = readMark(markFile);
  try { writeMark(seenDir, markFile, { hash, seen: changes }, now); } catch { /* says it again next time */ }

  // A new or cleared session reads PEOPLE.md from its brief. A compacted or
  // forked one may carry old names in a summary or copy, so it hears them all;
  // a resumed one replays what it was told before, so it goes by its marker.
  const source = event === 'SessionStart' ? input.source : null;
  if (source === 'startup' || source === 'clear') return null;
  if (!mark || source === 'compact' || source === 'fork') return changes.length ? note(file, changes, table, false) : null;
  if (mark.hash === hash) return null;
  const fresh = [...backAgain(mark.seen, changes, table, now), ...changes.filter((c) => !mark.seen.includes(c))];
  return fresh.length ? note(file, fresh, table, true) : null; // someone only joined: the boss started them
}

function readStdin() {
  return new Promise((resolve) => {
    const chunks = [];
    process.stdin.on('data', (c) => chunks.push(c));
    process.stdin.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    process.stdin.on('error', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}

async function main([seenDir, orchestratorsDir] = process.argv.slice(2)) {
  let input = null;
  try { input = JSON.parse(await readStdin()); } catch { return; }
  let context = null;
  try { context = peopleNote(input, { seenDir, orchestratorsDir }); } catch { return; }
  if (context) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: input.hook_event_name, additionalContext: context } }));
}

if (require.main === module) {
  main().then(() => { process.exitCode = 0; }, () => { process.exitCode = 0; });
}

module.exports = { bossFolder, parsePeopleFile, peopleNote, main };
