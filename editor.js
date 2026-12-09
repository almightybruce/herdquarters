// "Open in editor": run the user's editor command with a checkout folder as
// its only argument. The command comes from settings ("code", "cursor -n",
// "/usr/local/bin/zed"); the folder is one herdr told us about. Nothing goes
// through a shell. Electron launched from the Dock has a bare PATH, so the
// usual CLI locations are added before searching it.
const path = require('node:path');

const EXTRA_PATH = ['/opt/homebrew/bin', '/usr/local/bin', path.join(process.env.HOME || '', '.local/bin')];

// Splits the setting into command and flags. Tokens are plain words, flags or
// an absolute path; anything shell-like is refused so it cannot be smuggled in.
function parseEditor(setting) {
  const tokens = String(setting || '').trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) throw new Error('No editor set. Put its command in settings, for example "code".');
  for (const t of tokens) {
    if (!/^(\/[^\0]+|[\w.+-]+|--?[\w.=-]+)$/.test(t)) throw new Error(`Editor command has a part I will not run: ${t}`);
  }
  return { cmd: tokens[0], args: tokens.slice(1) };
}

function envWithPath(env = process.env) {
  const have = (env.PATH || '').split(':');
  const extra = EXTRA_PATH.filter((p) => !have.includes(p));
  return { ...env, PATH: [...have, ...extra].filter(Boolean).join(':') };
}

// macOS: an editor CLI hands the folder to the running app, which focuses the
// folder's window but leaves it in the Dock when it is minimized. Known
// editors by bundle id, so the window can be brought back afterwards.
const MAC_APPS = {
  code: 'com.microsoft.VSCode',
  'code-insiders': 'com.microsoft.VSCodeInsiders',
  cursor: 'com.todesktop.230313mzl4w4u92',
  windsurf: 'com.exafunction.windsurf',
  zed: 'dev.zed.Zed',
  subl: 'com.sublimetext.4',
  idea: 'com.jetbrains.intellij',
};
function macAppFor(cmd) { return MAC_APPS[path.basename(cmd)] || null; }

// Un-minimizes the editor windows titled with the folder's name, then brings
// the app to the front. Unminimizing goes through System Events, which needs
// the Accessibility permission; without it the app is still activated.
const RAISE_SCRIPT = `on run argv
  set appId to item 1 of argv
  set folderName to item 2 of argv
  try
    tell application "System Events"
      tell (first process whose bundle identifier is appId)
        repeat with w in windows
          if name of w contains folderName and value of attribute "AXMinimized" of w then set value of attribute "AXMinimized" of w to false
        end repeat
      end tell
    end tell
  end try
  tell application id appId to activate
end run`;

function raiseEditor({ cmd, folder }, { execFile = require('node:child_process').execFile, platform = process.platform } = {}) {
  const appId = macAppFor(cmd);
  if (platform !== 'darwin' || !appId) return Promise.resolve(false);
  return new Promise((resolve) => {
    execFile('osascript', ['-e', RAISE_SCRIPT, appId, path.basename(folder)], { timeout: 10000 }, (err) => resolve(!err));
  });
}

// Starts the editor detached, with no shell. Resolves once it has started;
// raises its window once the CLI has handed over the target and exited.
function launch(cmd, args, target, { spawn, env, raise }) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore', env: envWithPath(env) });
    child.once('error', (err) => reject(new Error(err.code === 'ENOENT' ? `Editor command not found: ${cmd}` : err.message)));
    child.once('spawn', () => { child.unref(); resolve(); });
    child.once('exit', () => { raise({ cmd, folder: target }).catch(() => {}); });
  });
}

// Resolves once the editor is launched; rejects when the setting is bad, the
// folder is missing or the command cannot start (unknown command, not executable).
async function openInEditor({ editor, folder }, { spawn = require('node:child_process').spawn, fs = require('node:fs'), env = process.env, raise = raiseEditor } = {}) {
  const { cmd, args } = parseEditor(editor);
  if (!folder || !path.isAbsolute(folder)) throw new Error('No folder to open.');
  let stat;
  try { stat = fs.statSync(folder); } catch { throw new Error(`Folder is gone: ${folder}`); }
  if (!stat.isDirectory()) throw new Error(`Not a folder: ${folder}`);
  return launch(cmd, [...args, folder], folder, { spawn, env, raise });
}

// The arguments that open file at a line (and column), for editors whose flag
// is known; any other editor gets just the file.
const GOTO_FLAG = new Set(['code', 'code-insiders', 'cursor', 'windsurf']);
const COLON_LINE = new Set(['zed', 'subl']);
const JETBRAINS = new Set(['idea', 'webstorm', 'pycharm', 'goland', 'rubymine', 'phpstorm', 'clion', 'rider']);
function fileArgs(cmd, file, line, col) {
  const name = path.basename(cmd);
  if (!(line > 0)) return [file];
  const at = `${file}:${line}${col > 0 ? `:${col}` : ''}`;
  if (GOTO_FLAG.has(name)) return ['-g', at];
  if (COLON_LINE.has(name)) return [at];
  if (JETBRAINS.has(name)) return ['--line', String(line), ...(col > 0 ? ['--column', String(col)] : []), file];
  return [file];
}

// Opens a file in the editor from settings, at line and col when given.
async function openFileInEditor({ editor, file, line, col }, { spawn = require('node:child_process').spawn, fs = require('node:fs'), env = process.env, raise = raiseEditor } = {}) {
  const { cmd, args } = parseEditor(editor);
  if (!file || !path.isAbsolute(file)) throw new Error('No file to open.');
  let stat;
  try { stat = fs.statSync(file); } catch { throw new Error(`File is gone: ${file}`); }
  if (!stat.isFile()) throw new Error(`Not a file: ${file}`);
  return launch(cmd, [...args, ...fileArgs(cmd, file, line, col)], file, { spawn, env, raise });
}

module.exports = { parseEditor, openInEditor, openFileInEditor, fileArgs, envWithPath, raiseEditor, macAppFor, EXTRA_PATH };
