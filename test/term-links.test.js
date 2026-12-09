// URLs in the terminal are links, including ones herdr wrapped over rows.
const test = require('node:test');
const assert = require('node:assert');
const { trimUrl, findUrls, findPaths, pathChecker, linksFor, logicalLine, linkProvider } = require('../renderer/term-links');

test('findUrls() finds http and https links and leaves sentence punctuation out', () => {
  const text = 'see https://example.com/a?b=1&c=2. Or http://x.y/z, then (https://w.org/p) done';
  assert.deepStrictEqual(findUrls(text).map((l) => l.url), ['https://example.com/a?b=1&c=2', 'http://x.y/z', 'https://w.org/p']);
});

test('trimUrl() keeps a paren the URL opened', () => {
  assert.strictEqual(trimUrl('https://en.wikipedia.org/wiki/Foo_(bar)'), 'https://en.wikipedia.org/wiki/Foo_(bar)');
  assert.strictEqual(trimUrl('https://en.wikipedia.org/wiki/Foo_(bar))'), 'https://en.wikipedia.org/wiki/Foo_(bar)');
  assert.strictEqual(trimUrl('https://x.y/z).'), 'https://x.y/z');
});

test('findUrls() reports offsets', () => {
  const [l] = findUrls('go to https://x.y/z now');
  assert.deepStrictEqual(l, { url: 'https://x.y/z', start: 6, end: 19 });
});

test('linksFor() maps a wrapped URL to a range across rows, 1-based and inclusive', () => {
  const cols = 10;
  const text = 'x https://a.b/cdefghijklmnop rest'.padEnd(40); // starts col 2 row 0, ends col 7 row 2
  const cells = [...text].map((_, i) => ({ x: i % cols, y: 5 + Math.floor(i / cols) }));
  const [l] = linksFor(text, cells);
  assert.strictEqual(l.url, 'https://a.b/cdefghijklmnop');
  assert.deepStrictEqual(l.range, { start: { x: 3, y: 6 }, end: { x: 8, y: 8 } });
});

test('linksFor() ignores a bare scheme', () => {
  assert.deepStrictEqual(linksFor('https:// nothing', []), []);
});

// An xterm Terminal over rows of text, one cell per character, padded to cols.
function fakeTerm(rows, cols) {
  const lines = rows.map((r) => r.padEnd(cols));
  const line = (row) => ({
    translateToString: (trim, from = 0, to = cols) => row.slice(from, to),
    getCell: (x) => ({ getChars: () => row[x] ?? '', getWidth: () => 1 }),
  });
  return { cols, buffer: { active: { length: lines.length, getLine: (y) => (lines[y] === undefined ? undefined : line(lines[y])) } } };
}
const provide = (term, y) => new Promise((res) => linkProvider(term, () => {}).provideLinks(y, (l) => res(l || [])));

test('a URL the terminal wrapped is one link, from whichever row asks', async () => {
  const term = fakeTerm(['x https:/', '/a.b/cdef', 'gh rest'], 9);
  for (const y of [1, 2, 3]) {
    const links = await provide(term, y);
    assert.deepStrictEqual(links.map((l) => [l.text, l.range]), [['https://a.b/cdefgh', { start: { x: 3, y: 1 }, end: { x: 2, y: 3 } }]], `row ${y}`);
  }
});

test('a URL Claude Code split over indented rows is one link', async () => {
  const cols = 30;
  const url = `https://example.com/${'x'.repeat(30)}/end`; // 54: 24 on the first row, 28 on the next, 2 on the last
  const term = fakeTerm([`⏺ see ${url.slice(0, 24)}`, `  ${url.slice(24, 52)}`, `  ${url.slice(52)} and more`], cols);
  assert.strictEqual(logicalLine(term, 1).text.trimEnd(), `⏺ see ${url} and more`);
  for (const y of [1, 2, 3]) {
    const links = await provide(term, y);
    assert.deepStrictEqual(links.map((l) => [l.text, l.range]), [[url, { start: { x: 7, y: 1 }, end: { x: 4, y: 3 } }]], `row ${y}`);
  }
});

test('a URL that ends a row Claude Code wrapped stops there, and the next row is not part of it', async () => {
  const cols = 30;
  const term = fakeTerm(['⏺ open https://a.b/c/d and', '  then something else here', '', '  https://x.y/z'], cols);
  const line = logicalLine(term, 0);
  assert.strictEqual(line.end, 1);
  assert.strictEqual(line.text.replace(/ +/g, ' ').trim(), '⏺ open https://a.b/c/d and then something else here');
  assert.deepStrictEqual((await provide(term, 2)).map((l) => l.text), ['https://a.b/c/d']);
  assert.deepStrictEqual((await provide(term, 4)).map((l) => [l.text, l.range]), [['https://x.y/z', { start: { x: 3, y: 4 }, end: { x: 15, y: 4 } }]]);
});

test('findPaths() finds absolute, home, relative and bare file paths with their line and column', () => {
  const found = (t) => findPaths(t).map((p) => [p.path, p.line, p.col]);
  assert.deepStrictEqual(found('e.g /Users/me/.herdr/worktrees/x/apple/build/print-863/pr'), [['e.g', null, null], ['/Users/me/.herdr/worktrees/x/apple/build/print-863/pr', null, null]]);
  assert.deepStrictEqual(found('Update(renderer/term-copy.js) and main.js:42:7. Also (~/notes/todo.md), ./x.sh, ../up/a.txt:3'),
    [['renderer/term-copy.js', null, null], ['main.js', 42, 7], ['~/notes/todo.md', null, null], ['./x.sh', null, null], ['../up/a.txt', 3, null]]);
  assert.deepStrictEqual(found('see [docs/GUIDE.md] and {a/b}'), [['docs/GUIDE.md', null, null], ['a/b', null, null]]);
});

test('findPaths() leaves URLs to findUrls and covers :line:col in the link', () => {
  const text = 'open https://example.com/a/b.html or /tmp/x.png, then src/a.js:12:3.';
  assert.deepStrictEqual(findPaths(text).map((p) => text.slice(p.start, p.end)), ['/tmp/x.png', 'src/a.js:12:3']);
});

test('pathChecker() asks main once per pane and path, then again after a while', async () => {
  let t = 0;
  const asked = [];
  const check = pathChecker(async (paneId, texts) => { asked.push([paneId, texts]); return texts.map((text) => ({ text, kind: text.endsWith('.js') ? 'file' : null })); }, { ttl: 100, now: () => t });
  assert.deepStrictEqual([...(await check('w1:p1', ['a.js', 'e.g', 'a.js']))], [['a.js', 'file'], ['e.g', null]]);
  await check('w1:p1', ['a.js', 'e.g']);
  await check('w2:p1', ['a.js']);
  t = 150;
  await check('w1:p1', ['a.js']);
  assert.deepStrictEqual(asked, [['w1:p1', ['a.js', 'e.g']], ['w2:p1', ['a.js']], ['w1:p1', ['a.js']]]);
});

test('a path on disk is a link that only Cmd+click opens, underlined only while Cmd is down', async () => {
  const term = fakeTerm(['⏺ Screenshots are in /w/build/pr and src/a.js:12 (e.g.)'], 60);
  const opened = [];
  const asked = [];
  const paths = {
    check: async (texts) => { asked.push(...texts); return new Map(texts.map((t) => [t, ['/w/build/pr', 'src/a.js'].includes(t) ? 'dir' : null])); },
    open: (p) => opened.push(p),
  };
  const links = await new Promise((res) => linkProvider(term, () => {}, paths).provideLinks(1, (l) => res(l || [])));
  assert.deepStrictEqual(asked, ['/w/build/pr', 'src/a.js', 'e.g']);
  assert.deepStrictEqual(links.map((l) => [l.text, l.range]), [
    ['/w/build/pr', { start: { x: 22, y: 1 }, end: { x: 32, y: 1 } }],
    ['src/a.js:12', { start: { x: 38, y: 1 }, end: { x: 48, y: 1 } }],
  ]);
  const [dir, file] = links;
  assert.deepStrictEqual(dir.decorations, { underline: false, pointerCursor: false });
  dir.hover({ metaKey: true });
  assert.deepStrictEqual(dir.decorations, { underline: true, pointerCursor: true });
  dir.leave();
  assert.deepStrictEqual(dir.decorations, { underline: false, pointerCursor: false });
  dir.activate({ metaKey: false });
  assert.deepStrictEqual(opened, [], 'a plain click selects, it does not open');
  dir.activate({ metaKey: true });
  file.activate({ metaKey: true });
  assert.deepStrictEqual(opened, [{ path: '/w/build/pr', line: null, col: null }, { path: 'src/a.js', line: 12, col: null }]);
});

test('without a path checker, or when it fails, URLs are still links', async () => {
  const term = fakeTerm(['see https://x.y/z and /w/a.txt'], 40);
  const get = (paths) => new Promise((res) => linkProvider(term, () => {}, paths).provideLinks(1, (l) => res((l || []).map((x) => x.text))));
  assert.deepStrictEqual(await get(undefined), ['https://x.y/z']);
  assert.deepStrictEqual(await get({ check: async () => { throw new Error('ipc gone'); }, open: () => {} }), ['https://x.y/z']);
});
