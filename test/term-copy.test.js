// Copying a long line that herdr wrapped over several rows must give one line.
const test = require('node:test');
const assert = require('node:assert');
const { joinRows, continues } = require('../renderer/term-copy');

const pad = (s, n) => s + ' '.repeat(Math.max(0, n - s.length));

test('a row that fills every cell continues on the next row', () => {
  const cols = 20;
  const url = 'https://example.com/a/very/long/path/that/wraps';
  const rows = [url.slice(0, 20), url.slice(20, 40), pad(url.slice(40), cols)];
  assert.strictEqual(joinRows(rows, { cols }), url);
});

test('a row with room left ends the line', () => {
  const cols = 20;
  const rows = [pad('short line', cols), pad('next line', cols)];
  assert.strictEqual(joinRows(rows, { cols }), 'short line\nnext line');
});

test('a row whose last cell is a space ends the line', () => {
  const cols = 10;
  const rows = ['ends here ', pad('more', cols)];
  assert.strictEqual(joinRows(rows, { cols }), 'ends here\nmore');
});

test('start and end columns clip the first and last rows', () => {
  const cols = 10;
  const rows = ['0123456789', 'abcdefghij', pad('klm', cols)];
  assert.strictEqual(joinRows(rows, { cols, startCol: 3, endCol: 2 }), '3456789abcdefghijkl');
});

test('a single row is clipped and trimmed', () => {
  assert.strictEqual(joinRows([pad('hello world', 20)], { cols: 20, startCol: 6, endCol: 20 }), 'world');
});

test('continues() needs a real character in the last cell', () => {
  assert.strictEqual(continues('x'), true);
  assert.strictEqual(continues(' '), false);
  assert.strictEqual(continues(''), false);
  assert.strictEqual(continues(undefined), false);
});

// Rows the way Claude Code draws an answer: '⏺ ' and the text wrapped at
// spaces to the rest of the width, later rows indented two. A word longer than
// a row is split, and starts on the current row when that costs no extra row
// (wrap-ansi's hard mode, which ink uses).
function claudeRows(text, cols) {
  const width = cols - 2;
  const lines = [''];
  let flush = false; // a split word ended exactly at the end of a row
  const put = (s) => {
    for (const ch of s) { if (lines.at(-1).length === width) lines.push(''); lines[lines.length - 1] += ch; }
    if (s.length > width && lines.at(-1).length === width) flush = true;
  };
  for (const word of text.split(' ')) {
    const cur = lines.at(-1);
    if (!cur) { put(word); continue; }
    if (cur.length + 1 + word.length <= width) { lines[lines.length - 1] += ` ${word}`; continue; }
    const room = width - cur.length - 1;
    if (word.length > width && room > 0 && 1 + Math.floor((word.length - room - 1) / width) <= Math.floor((word.length - 1) / width)) {
      lines[lines.length - 1] += ' ';
      put(word);
      continue;
    }
    lines.push('');
    put(word);
  }
  const rows = lines.map((l, i) => pad((i ? '  ' : '⏺ ') + l, cols));
  rows.flush = flush;
  return rows;
}

const PARAGRAPHS = [
  "If you'd rather I find it myself, I can open a throwaway pane next to this one in herdr and capture real frames from it. That pane would show up briefly as a desk in the office.",
  `See https://example.com/${'a'.repeat(90)}/end for the details, then come back here and tell me what you found.`,
  'Short words and a few considerably longer ones, mixed together so the rows end in different places at every width.',
];

// A split word whose last piece fills its row exactly looks the same as one
// that goes on; the copy takes it to go on (see the test after this one).

test('a paragraph Claude Code wrapped copies as one line, at any width', () => {
  let checked = 0;
  for (const text of PARAGRAPHS) {
    for (let cols = 40; cols <= 100; cols++) {
      const rows = claudeRows(text, cols);
      if (rows.flush) continue;
      assert.strictEqual(joinRows(rows, { cols, startCol: 2 }), text, `${cols} cols:\n${rows.join('|\n')}|`);
      checked++;
    }
  }
  assert.ok(checked > 170, `${checked} widths checked`);
});

test('a long word that ends exactly at the end of a row is taken to go on', () => {
  const cols = 12;
  assert.strictEqual(joinRows(['⏺ see', '  0123456789', '  next word'].map((r) => pad(r, cols)), { cols, startCol: 2 }), 'see 0123456789next word');
});

test('the rows from the bug report copy as one line each', () => {
  const cols = 142;
  assert.strictEqual(joinRows([
    pad("  If you'd rather I find it myself, I can open a throwaway pane next to this one in herdr and capture real frames from it. That pane would", cols),
    pad('  show up briefly as a desk in the office.', cols),
  ], { cols, startCol: 2 }), "If you'd rather I find it myself, I can open a throwaway pane next to this one in herdr and capture real frames from it. That pane would show up briefly as a desk in the office.");
  assert.strictEqual(joinRows([
    pad("  character in its last column, so it's joined to the next row and its padding comes along. Box and table borders (│), full-width rules, and", cols),
    pad('  any text that fills the row exactly all do this.', cols),
  ], { cols, startCol: 2 }),
    "character in its last column, so it's joined to the next row and its padding comes along. Box and table borders (│), full-width rules, and any text that fills the row exactly all do this.");
});

test('a selection that starts mid-row still sees the whole row', () => {
  const cols = 40;
  const rows = claudeRows('one two three four five six seven eight nine ten eleven twelve', cols);
  assert.strictEqual(joinRows(rows, { cols, startCol: 10 }), 'three four five six seven eight nine ten eleven twelve');
});

test('real line breaks stay: short lines, list items, code, tables and box rules', () => {
  const cols = 40;
  const join = (rows) => joinRows(rows.map((r) => pad(r, cols)), { cols });
  assert.strictEqual(join(['  Short line one', '  short line two']), '  Short line one\n  short line two');
  assert.strictEqual(join(['  - a list item long enough to wrap onto', '    the next row', '  - the next item']),
    '  - a list item long enough to wrap onto the next row\n  - the next item');
  assert.strictEqual(join(['  1. a numbered item long enough to wrap', '  onto the next row', '  2. the next one']),
    '  1. a numbered item long enough to wrap onto the next row\n  2. the next one');
  assert.strictEqual(join(['  if (ready) {', '    start();', '  }']), '  if (ready) {\n    start();\n  }');
  assert.strictEqual(join(['  │ name         │ value               │', '  │ second       │ row                 │']),
    '  │ name         │ value               │\n  │ second       │ row                 │');
  assert.strictEqual(join(['─'.repeat(cols), '❯ the prompt']), `${'─'.repeat(cols)}\n❯ the prompt`);
  assert.strictEqual(join(['⏺ a sentence that ends the paragraph.', '', '  The next paragraph.']), '⏺ a sentence that ends the paragraph.\n\n  The next paragraph.');
});

test('a shell line the terminal wrapped at a space keeps its spaces', () => {
  const cols = 10;
  assert.strictEqual(joinRows(['echo some1', ' words  he', pad('re', cols)], { cols }), 'echo some1 words  here');
});
