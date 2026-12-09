// Clickable links in the streamed terminal. xterm's own link addon reads one
// buffer line at a time and relies on wrap flags herdr's frames never set (see
// term-copy.js), so a URL that wraps would be two broken links. This provider
// joins the rows of a logical line the way copying does (a URL Claude Code
// split goes on without the next row's indent), finds URLs in it and maps them
// back to buffer cells. Paths are links too, opened with Cmd+click (a plain
// click and drag still selects): which are on disk and what opens them is
// main's business (paths.js).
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

  // As trimUrl, and a ] or } the path did not open goes too ("[docs/a.md]").
  const count = (s, c) => s.split(c).length - 1;
  function trimPath(p) {
    let u = trimUrl(p);
    while (/[\]}]$/.test(u) && count(u, u.at(-1) === ']' ? '[' : '{') < count(u, u.at(-1))) u = trimUrl(u.slice(0, -1));
    return u;
  }

  // What could be a path: absolute, ~/, ./ or ../; a/b; or a file name with an
  // extension. Then an optional :line or :line:col.
  const PATH_RE = /(?:~|\.{1,2})?\/[^\s'"`<>|]+|[\w.@+-]+(?:\/[\w.@+-]+)+\/?(?::\d+(?::\d+)?)?|[\w@+-][\w.@+-]*\.[A-Za-z][\w-]{0,15}(?::\d+(?::\d+)?)?/g;
  const MAX_PATHS = 32;

  // Paths in a logical line that are not part of a URL: [{ path, line, col,
  // start, end }], start..end (exclusive) covering any :line:col too.
  function findPaths(text, urls = findUrls(text)) {
    const out = [];
    for (const m of text.matchAll(PATH_RE)) {
      if (out.length >= MAX_PATHS) break;
      const found = trimPath(m[0]);
      const start = m.index, end = start + found.length;
      if (urls.some((u) => start < u.end && end > u.start)) continue;
      const at = found.match(/^(.*?):(\d+)(?::(\d+))?$/);
      const path = at ? at[1] : found;
      if (!/[\w]/.test(path) || /^\.{1,2}\/?$/.test(path)) continue;
      out.push({ path, line: at ? Number(at[2]) : null, col: at && at[3] ? Number(at[3]) : null, start, end });
    }
    return out;
  }

  // ask(paneId, texts) → [{ text, kind }] from main, each answer remembered
  // for ttl ms per pane: hovering asks for every line the mouse crosses.
  function pathChecker(ask, { ttl = 10_000, now = () => Date.now(), max = 2000 } = {}) {
    const seen = new Map();
    return async (paneId, texts) => {
      const t = now();
      const kinds = new Map();
      const missing = [];
      for (const text of new Set(texts)) {
        const hit = seen.get(`${paneId}\0${text}`);
        if (hit && t - hit.at < ttl) kinds.set(text, hit.kind); else missing.push(text);
      }
      if (missing.length) {
        if (seen.size > max) seen.clear();
        for (const { text, kind } of (await ask(paneId, missing)) || []) {
          seen.set(`${paneId}\0${text}`, { kind, at: t });
          kinds.set(text, kind);
        }
      }
      return kinds;
    };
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

  // Path links are underlined only while Cmd is down. Cmd is tracked here rather than
  // read in hover: xterm passes hover its last mouse event, which is stale when Cmd
  // changed without a move, and every frame that redraws a row hovers its link afresh.
  // Mouse events count too: a window without focus gets no key events.
  let hovered = null;
  let cmd = false;
  const showPath = (link, on) => { link.decorations.underline = on; link.decorations.pointerCursor = on; };
  function setCmd(on) {
    if (on === cmd) return;
    cmd = on;
    if (hovered) showPath(hovered, on);
  }
  if (typeof root.addEventListener === 'function') {
    for (const type of ['keydown', 'keyup', 'mousemove', 'mousedown']) root.addEventListener(type, (ev) => setCmd(!!ev.metaKey), true);
    root.addEventListener('blur', () => setCmd(false));
  }

  // xterm ILinkProvider; open(url) is called on click. With paths: { check(texts)
  // → Promise<Map text → 'file' | 'dir' | null>, open({ path, line, col }) },
  // paths on disk are links that Cmd+click opens.
  function linkProvider(term, open, paths) {
    return {
      provideLinks(bufferLineNumber, callback) {
        const { text, cells } = logicalLine(term, bufferLineNumber - 1);
        const urls = findUrls(text);
        const links = linksFor(text, cells).map(({ url, range }) => ({
          range, text: url,
          decorations: { underline: true, pointerCursor: true },
          activate: () => open(url),
        }));
        const found = paths ? findPaths(text, urls) : [];
        if (!found.length) { callback(links.length ? links : undefined); return; }
        paths.check(found.map((f) => f.path)).then((kinds) => {
          for (const f of found) {
            if (!kinds.get(f.path)) continue;
            const a = cells[f.start], b = cells[f.end - 1];
            const link = {
              range: { start: { x: a.x + 1, y: a.y + 1 }, end: { x: b.x + 1, y: b.y + 1 } },
              text: text.slice(f.start, f.end),
              decorations: { underline: cmd, pointerCursor: cmd },
              // xterm makes decorations live only after hover returns, so sync them after
              hover: () => { hovered = link; queueMicrotask(() => { if (hovered === link) showPath(link, cmd); }); },
              leave: () => { if (hovered === link) hovered = null; },
              activate: (ev) => { if (ev?.metaKey) paths.open({ path: f.path, line: f.line, col: f.col }); },
            };
            links.push(link);
          }
        }, () => {}).finally(() => callback(links.length ? links : undefined));
      },
    };
  }

  const api = { trimUrl, findUrls, findPaths, pathChecker, linksFor, logicalLine, linkProvider };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.termLinks = api;
})(typeof window !== 'undefined' ? window : globalThis);
