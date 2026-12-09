// URLs in the terminal are links, including ones herdr wrapped over rows.
const test = require('node:test');
const assert = require('node:assert');
const { trimUrl, findUrls, linksFor, logicalLine, linkProvider } = require('../renderer/term-links');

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
