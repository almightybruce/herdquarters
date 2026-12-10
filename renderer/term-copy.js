// Copying from the streamed terminal. herdr redraws every row with an explicit
// cursor move (see stream-protocol.js), so xterm never learns that two rows are
// one wrapped line and puts a newline at every row boundary when copying — a
// long URL comes out broken. Rebuild the text from the buffer instead.
//
// Two kinds of wrapping reach the buffer. The terminal wraps a long line at the
// last cell and goes on at the start of the next row. Claude Code wraps its
// answers itself: it breaks a paragraph at a space, before the word that would
// not fit, and indents the rest under the text. Copied, a wrapped paragraph is
// one line again; a real line break (a list item, code, a table row) stays.
(function (root) {
  // Does a row whose last cell shows `lastChar` continue on the next row?
  function continues(lastChar) { return !!lastChar && !/\s/.test(lastChar); }

  // A row that starts something of its own: a bullet or number, Claude Code's
  // ⏺ ⎿ ❯ marks, a quote, or a table or box edge.
  const BULLET = /^(?:[-*+•●◦▪⏺⎿❯>]|\d+[.)])(?:\s+|$)/;
  const BOX = /^[\u2500-\u257f]/;
  const RULE = /^[\s\u2500-\u257f]+$/;
  const indentOf = (s) => s.length - s.trimStart().length;

  // Where a row's text starts: after its indent and a bullet or number, if any.
  function textStart(row) {
    const indent = indentOf(row);
    const bullet = row.slice(indent).match(BULLET);
    return indent + (bullet ? bullet[0].length : 0);
  }

  const firstWord = (s) => s.trimStart().split(/\s/, 1)[0];
  const lastWord = (s) => s.trimEnd().split(/\s/).pop();

  // How row a meets row b in copied text:
  //   'wrap'    the terminal wrapped the line: b goes on exactly as it is
  //   'split'   Claude Code split a word too long for a row: b goes on without its indent
  //   'space'   Claude Code wrapped a paragraph: one space, b without its indent
  //   'newline' a real line break
  // Rows are { full, fills, used }: the whole row as text, whether its last
  // cell holds a character, and how many cells it uses.
  function rowBreak(a, b, cols) {
    if (!a.full.trim() || !b.full.trim() || RULE.test(a.full)) return 'newline';
    const indent = indentOf(b.full);
    const rest = b.full.slice(indent);
    const ownStart = BULLET.test(rest) || BOX.test(rest);
    const underText = indent > 0 && indent <= textStart(a.full);
    if (a.fills) {
      if (!indent) return 'wrap';
      if (ownStart) return 'newline';
      // Indented deeper than a's text: the terminal wrapped where spaces were.
      if (!underText) return 'wrap';
      // Two words that together fit a row were wrapped at the space between them.
      return lastWord(a.full).length + firstWord(rest).length > cols - indent ? 'split' : 'space';
    }
    if (!underText || ownStart) return 'newline';
    // Claude Code broke the row before a word that did not fit on it.
    return a.used + 1 + firstWord(rest).length > cols ? 'space' : 'newline';
  }

  // segments: [{ text, brk }] in selection order, brk being how each meets the
  // next (rowBreak) → the copied text.
  function joinSegments(segments) {
    let out = '';
    segments.forEach((s, i) => {
      const last = i === segments.length - 1;
      const prev = i > 0 ? segments[i - 1].brk : null;
      let text = s.text;
      if (prev === 'space' || prev === 'split') text = text.replace(/^\s+/, '');
      if (last || s.brk === 'newline' || s.brk === 'space') text = text.replace(/\s+$/, '');
      out += text;
      if (!last) out += s.brk === 'newline' ? '\n' : s.brk === 'space' ? ' ' : '';
    });
    return out.replace(/\s+$/, '');
  }

  // A row given as a full-width string (padded, as xterm stores it).
  const rowInfo = (row, cols) => ({ full: row, fills: continues(row[cols - 1]), used: row.trimEnd().length });

  // rows: full-width row strings. The selection runs from startCol on the
  // first row to endCol (exclusive) on the last.
  function joinRows(rows, { cols, startCol = 0, endCol = cols }) {
    const info = rows.map((row) => rowInfo(row, cols));
    return joinSegments(rows.map((row, i) => {
      const first = i === 0, last = i === rows.length - 1;
      return { text: row.slice(first ? startCol : 0, last ? endCol : cols), brk: last ? null : rowBreak(info[i], info[i + 1], cols) };
    }));
  }

  // Cells a buffer line uses, up to its last character (wide ones count two).
  function usedCells(line, cols) {
    for (let x = cols - 1; x >= 0; x--) {
      const cell = line.getCell(x);
      const chars = cell?.getChars();
      if (chars && !/^\s+$/.test(chars)) return x + Math.max(1, cell.getWidth());
    }
    return 0;
  }

  // An xterm buffer line as rowBreak takes it.
  function bufferRow(line, cols) {
    if (!line) return { full: '', fills: false, used: 0 };
    return { full: line.translateToString(false), fills: continues(line.getCell(cols - 1)?.getChars()), used: usedCells(line, cols) };
  }

  // The current selection of an xterm Terminal as text, wrapped rows joined.
  function selectionText(term) {
    const pos = term.getSelectionPosition();
    if (!pos) return '';
    const buf = term.buffer.active;
    const cols = term.cols;
    const rows = [];
    for (let y = pos.start.y; y <= pos.end.y; y++) {
      const line = buf.getLine(y);
      const from = y === pos.start.y ? pos.start.x : 0, to = y === pos.end.y ? pos.end.x : cols;
      rows.push({ ...bufferRow(line, cols), text: line ? line.translateToString(false, from, to) : '' });
    }
    return joinSegments(rows.map((r, i) => ({ text: r.text, brk: i < rows.length - 1 ? rowBreak(r, rows[i + 1], cols) : null })));
  }

  const api = { continues, indentOf, rowBreak, bufferRow, joinSegments, joinRows, selectionText };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.termCopy = api;
})(typeof window !== 'undefined' ? window : globalThis);
