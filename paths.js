// Paths in the terminal panel that Cmd+click opens (renderer/term-links.js).
// The renderer sends what looks like a path; this side resolves it against the
// pane's folder, checks the disk and decides what opens it. Nothing here runs
// what it opens: an app bundle is shown in Finder, a script goes to the editor.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const MAX_PATHS = 64;
const MAX_LEN = 1024;

// The text as an absolute path: ~ is the home folder, a relative path is taken
// from cwd. null when it cannot be one.
function resolvePath(text, cwd, home = os.homedir()) {
  if (typeof text !== 'string' || !text || text.length > MAX_LEN || text.includes('\0')) return null;
  if (text === '~' || text.startsWith('~/')) return path.join(home, text.slice(1));
  if (path.isAbsolute(text)) return path.normalize(text);
  return typeof cwd === 'string' && path.isAbsolute(cwd) ? path.resolve(cwd, text) : null;
}

// [{ text, kind }] for each candidate: kind 'file', 'dir' or null when it is not on disk.
async function pathKinds(paths, cwd, { stat = fs.promises.stat, home } = {}) {
  const list = Array.isArray(paths) ? paths.slice(0, MAX_PATHS) : [];
  return Promise.all(list.map(async (text) => {
    const abs = resolvePath(text, cwd, home);
    if (!abs) return { text, kind: null };
    try {
      const s = await stat(abs);
      return { text, kind: s.isDirectory() ? 'dir' : s.isFile() ? 'file' : null };
    } catch { return { text, kind: null }; }
  }));
}

// Opened in the system's default app: pictures, PDFs, sound and video.
const VIEWABLE = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'heif', 'tif', 'tiff', 'bmp', 'ico', 'pdf',
  'mov', 'mp4', 'm4v', 'webm', 'mp3', 'm4a', 'wav', 'aif', 'aiff']);
// Folders macOS runs or installs as one thing: shown in Finder, never opened.
const BUNDLES = new Set(['app', 'bundle', 'framework', 'plugin', 'appex', 'kext', 'prefpane', 'pkg', 'mpkg',
  'workflow', 'action', 'saver', 'xpc', 'qlgenerator', 'mdimporter']);

// What a Cmd+click on the real path does: 'finder' (open the folder), 'reveal'
// (select it in Finder), 'app' (the default app) or 'editor'.
function openWith(real, isDir) {
  const ext = path.extname(real).slice(1).toLowerCase();
  if (isDir) return BUNDLES.has(ext) ? 'reveal' : 'finder';
  return VIEWABLE.has(ext) ? 'app' : 'editor';
}

// Opens text (as the renderer found it, without :line:col) from the pane's
// folder cwd. shell: Electron's; openFile({ file, line, col }): the editor.
async function openFoundPath({ text, line, col }, cwd, { shell, openFile, fsp = fs.promises, home } = {}) {
  const abs = resolvePath(text, cwd, home);
  if (!abs) throw new Error(`Not a path: ${text}`);
  let real, stat;
  try { real = await fsp.realpath(abs); stat = await fsp.stat(real); } catch { throw new Error(`Not on disk: ${abs}`); }
  const how = openWith(real, stat.isDirectory());
  if (how === 'reveal') shell.showItemInFolder(real);
  else if (how === 'editor') await openFile({ file: real, line, col });
  else {
    const err = await shell.openPath(real);
    if (err) throw new Error(err);
  }
  return how;
}

module.exports = { resolvePath, pathKinds, openWith, openFoundPath, VIEWABLE, BUNDLES, MAX_PATHS };
