// Clickable links in the streamed terminal. xterm's own link addon reads one
// buffer line at a time and relies on wrap flags herdr's frames never set (see
// term-copy.js), so a URL that wraps would be two broken links. This provider
// joins the rows of a logical line the way copying does (a URL Claude Code
// split goes on without the next row's indent), finds URLs in it and maps them
// back to buffer cells.
(function (root) {
  const { indentOf, rowBreak, bufferRow } = root.termCopy || (typeof require !== 'undefined' && require('./term-copy'));
  const URL_RE = /https?:\/\/[^\s<>"'`{}|\\^\[\]]+/g;

  // Trailing punctuation belongs to the sentence, not the link; a closing
  // paren does too unless the URL opened it (Wikipedia-style links).
  function trimUrl(url) {
    let u = url;
    for (;;) {
      const m = u.match(/[.,;:!?'"]+$/);
      if (m) { u = u.slice(0, -m[0].length); continue; }
      if (u.endsWith(')') && (u.split('(').length - 1) < (u.split(')').length - 1)) { u = u.slice(0, -1); continue; }
      return u;
    }
  }

  // URLs in a logical line: [{ url, start, end }] with end exclusive.
  function findUrls(text) {
    const out = [];
    for (const m of text.matchAll(URL_RE)) {
      const url = trimUrl(m[0]);
      if (url.length > 'https://'.length) out.push({ url, start: m.index, end: m.index + url.length });
    }
    return out;
  }

  // Links of a logical line as xterm ILink ranges (1-based, end inclusive).
  // cells[i]: the buffer cell { x, y } (0-based) the line's i-th character is in.
  function linksFor(text, cells) {
    return findUrls(text).map(({ url, start, end }) => {
      const a = cells[start], b = cells[end - 1];
      return { url, range: { start: { x: a.x + 1, y: a.y + 1 }, end: { x: b.x + 1, y: b.y + 1 } } };
    });
  }

  // The logical line holding buffer row y0: its first and last rows, its text,
  // and the cell each character of the text is in. Rows meet as they do when
  // copied (term-copy.js rowBreak); a space put in where Claude Code wrapped
  // has the cell before it.
  function logicalLine(term, y0) {
    const buf = term.buffer.active, cols = term.cols;
    const seen = new Map();
    const row = (y) => { if (!seen.has(y)) seen.set(y, bufferRow(buf.getLine(y), cols)); return seen.get(y); };
    const joins = (y) => rowBreak(row(y), row(y + 1), cols) !== 'newline';
    let start = y0;
    while (start > 0 && joins(start - 1)) start--;
    let end = y0;
    while (end < buf.length - 1 && joins(end)) end++;
    let text = '';
    const cells = [];
    for (let y = start; y <= end; y++) {
      const brk = y > start ? rowBreak(row(y - 1), row(y), cols) : null;
      if (brk === 'space') { text += ' '; cells.push(cells.at(-1) ?? { x: 0, y }); }
      const line = buf.getLine(y);
      const from = brk === 'space' || brk === 'split' ? indentOf(row(y).full) : 0;
      for (let x = from; x < cols; x++) {
        const cell = line?.getCell(x);
        if (cell && cell.getWidth() === 0) continue; // the second half of a wide character
        const chars = cell?.getChars() || ' ';
        text += chars;
        for (let k = 0; k < chars.length; k++) cells.push({ x, y });
      }
    }
    return { start, end, text, cells };
  }

  // xterm ILinkProvider; open(url) is called on click.
  function linkProvider(term, open) {
    return {
      provideLinks(bufferLineNumber, callback) {
        const { text, cells } = logicalLine(term, bufferLineNumber - 1);
        const links = linksFor(text, cells).map(({ url, range }) => ({
          range, text: url,
          decorations: { underline: true, pointerCursor: true },
          activate: () => open(url),
        }));
        callback(links.length ? links : undefined);
      },
    };
  }

  const api = { trimUrl, findUrls, linksFor, logicalLine, linkProvider };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.termLinks = api;
})(typeof window !== 'undefined' ? window : globalThis);
