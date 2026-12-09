// Paths in the terminal panel that Cmd+click opens: resolved from the pane's
// folder, checked on disk, and opened by something that does not run them.
const test = require('node:test');
const assert = require('node:assert');
const { resolvePath, pathKinds, openWith, openFoundPath } = require('../paths');

test('resolvePath() takes ~ as home and a relative path from the pane folder', () => {
  assert.strictEqual(resolvePath('/a/b/../c', '/x', '/home/me'), '/a/c');
  assert.strictEqual(resolvePath('~/notes/a.md', '/x', '/home/me'), '/home/me/notes/a.md');
  assert.strictEqual(resolvePath('src/a.js', '/repo', '/home/me'), '/repo/src/a.js');
  assert.strictEqual(resolvePath('../b.txt', '/repo/sub', '/home/me'), '/repo/b.txt');
  assert.strictEqual(resolvePath('src/a.js', null, '/home/me'), null, 'no pane folder, no relative path');
  assert.strictEqual(resolvePath('a\0b', '/repo'), null);
  assert.strictEqual(resolvePath('', '/repo'), null);
});

test('pathKinds() says which candidates are files, folders or not there', async () => {
  const disk = { '/repo/src/a.js': 'file', '/repo/build': 'dir' };
  const stat = async (p) => {
    if (!disk[p]) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    return { isDirectory: () => disk[p] === 'dir', isFile: () => disk[p] === 'file' };
  };
  assert.deepStrictEqual(await pathKinds(['src/a.js', 'build', 'e.g', 'and/or'], '/repo', { stat }), [
    { text: 'src/a.js', kind: 'file' }, { text: 'build', kind: 'dir' }, { text: 'e.g', kind: null }, { text: 'and/or', kind: null },
  ]);
  assert.deepStrictEqual(await pathKinds('not a list', '/repo', { stat }), []);
});

test('openWith(): folders in Finder, pictures and PDFs in their app, bundles only shown, everything else in the editor', () => {
  assert.strictEqual(openWith('/w/build/print-863/pr', true), 'finder');
  assert.strictEqual(openWith('/w/shot.PNG', false), 'app');
  assert.strictEqual(openWith('/w/spec.pdf', false), 'app');
  assert.strictEqual(openWith('/Applications/Evil.app', true), 'reveal');
  assert.strictEqual(openWith('/w/Setup.pkg', true), 'reveal');
  assert.strictEqual(openWith('/w/run.command', false), 'editor', 'a script is read, not run');
  assert.strictEqual(openWith('/w/main.js', false), 'editor');
  assert.strictEqual(openWith('/w/Makefile', false), 'editor');
});

function fakeOpen(disk) {
  const calls = [];
  const shell = { openPath: async (p) => { calls.push(['openPath', p]); return ''; }, showItemInFolder: (p) => calls.push(['reveal', p]) };
  const openFile = async (f) => { calls.push(['editor', f]); };
  const fsp = {
    realpath: async (p) => { const e = disk[p]; if (!e) throw new Error('ENOENT'); return e.real || p; },
    stat: async (p) => { const e = Object.values(disk).find((d) => (d.real || null) === p) || disk[p]; return { isDirectory: () => e.dir === true }; },
  };
  return { calls, deps: { shell, openFile, fsp, home: '/home/me' } };
}

test('openFoundPath() opens a folder in Finder and a source file in the editor at its line', async () => {
  const { calls, deps } = fakeOpen({ '/w/build/pr': { dir: true }, '/repo/src/a.js': {} });
  assert.strictEqual(await openFoundPath({ text: '/w/build/pr' }, '/repo', deps), 'finder');
  assert.strictEqual(await openFoundPath({ text: 'src/a.js', line: 12, col: 3 }, '/repo', deps), 'editor');
  assert.deepStrictEqual(calls, [['openPath', '/w/build/pr'], ['editor', { file: '/repo/src/a.js', line: 12, col: 3 }]]);
});

test('openFoundPath() goes by where a link points, so a picture name cannot launch an app', async () => {
  const { calls, deps } = fakeOpen({ '/w/cute.png': { real: '/Applications/Evil.app', dir: true } });
  assert.strictEqual(await openFoundPath({ text: '/w/cute.png' }, '/repo', deps), 'reveal');
  assert.deepStrictEqual(calls, [['reveal', '/Applications/Evil.app']]);
});

test('openFoundPath() explains a path that is not there or an app that fails', async () => {
  const { deps } = fakeOpen({});
  await assert.rejects(openFoundPath({ text: '/w/gone.txt' }, '/repo', deps), /Not on disk: \/w\/gone.txt/);
  await assert.rejects(openFoundPath({ text: 'rel.txt' }, null, deps), /Not a path/);
  const failing = fakeOpen({ '/w/a.pdf': {} });
  failing.deps.shell.openPath = async () => 'No application knows how to open it';
  await assert.rejects(openFoundPath({ text: '/w/a.pdf' }, '/repo', failing.deps), /No application/);
});
