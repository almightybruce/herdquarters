// The terminal panel with real xterm in a hidden Electron window: pasting an
// image sends Ctrl+V to the agent (it reads the clipboard itself), pasting a
// copied file or dropping files types their paths, pasting text sends the
// text, copying a line herdr wrapped over rows gives one line (and so does a
// paragraph Claude Code wrapped and indented itself), and the columns
// fit inside the host's padding.
// Skipped where Electron cannot start.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const electron = path.join(__dirname, '..', 'node_modules', '.bin', 'electron');

function run() {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const r = spawnSync(electron, [path.join(__dirname, 'fixtures', 'term-panel', 'main.js')], { encoding: 'utf8', env, timeout: 30000 });
  if (r.status !== 0) throw new Error(`electron exited ${r.status}: ${r.stderr}`);
  const line = r.stdout.trim().split('\n').filter((l) => l.startsWith('{')).pop();
  return JSON.parse(line);
}

test('terminal panel paste and copy', { skip: !fs.existsSync(electron) && 'electron not installed' }, () => {
  const { fit, image, text, filePaste, drop, pasteFailed, copyWrapped, copyPlain, copyClaude, link, linkSplit, cmdLink, hold, doubleOpen, statusAfterExit, reopen, errors } = run();
  assert.deepStrictEqual(errors, [], 'renderer errors');
  // the last column is fully visible with a gutter on the right, and the pane was resized to match
  assert.ok(fit.textWidth <= fit.contentWidth, `text ${fit.textWidth}px is wider than the host's ${fit.contentWidth}px`);
  assert.ok(fit.paddingRight >= 8);
  assert.deepStrictEqual(fit.resized, fit.size);
  // an image on the clipboard (even with text beside it) becomes Ctrl+V for the agent
  assert.deepStrictEqual(image, ['\x16']);
  // text only is pasted as text
  assert.deepStrictEqual(text, ['hello']);
  // a copied file pastes as its escaped path, even with Finder's icon on the clipboard, and
  // always as a bracketed paste: herdr's frames never turn the mode on in xterm
  assert.deepStrictEqual(filePaste, ['\x1b[200~/Users/me/Desktop/Screenshot\\ 1.png\x1b[201~']);
  // dropped files type their paths as one bracketed paste, with a highlight while dragging over
  assert.strictEqual(drop.overAccepted, true);
  assert.strictEqual(drop.highlighted, true);
  assert.deepStrictEqual(drop.files, ['\x1b[200~/Users/me/Desktop/Screenshot\\ 1.png /Users/me/Desktop/a\\ \\(b\\).png\x1b[201~']);
  assert.strictEqual(drop.prevented, true);
  assert.strictEqual(drop.highlightedAfter, false);
  // a dropped file with no path behind it (an image dragged out of a browser) types nothing,
  // says why in the status, and the next key clears it like a paste error
  assert.deepStrictEqual(drop.noPath, []);
  assert.strictEqual(drop.noPathStatus, 'That file has no path on disk: save it first, or copy the image and paste with Cmd+V');
  assert.strictEqual(drop.noPathClearedByKey, true);
  // a text drag is left alone: multi-line text would run line by line in a shell
  assert.strictEqual(drop.textAccepted, false);
  assert.deepStrictEqual(drop.text, []);
  // a link drag (no files, no text) is left alone too
  assert.strictEqual(drop.otherAccepted, false);
  assert.deepStrictEqual(drop.other, []);
  // a failed clipboard read shows in the status instead of doing nothing, and the next paste clears it
  assert.deepStrictEqual(pasteFailed.inputs, []);
  assert.strictEqual(pasteFailed.status, 'Paste failed: clipboard busy');
  assert.strictEqual(pasteFailed.shown, true);
  assert.deepStrictEqual(pasteFailed.after, ['again']);
  assert.strictEqual(pasteFailed.hiddenAfter, true);
  assert.strictEqual(pasteFailed.shownAgain, true);
  assert.strictEqual(pasteFailed.hiddenByKey, true);
  assert.strictEqual(pasteFailed.otherKept, true);
  assert.deepStrictEqual(pasteFailed.typed, ['x', 'y']);
  // one logical line that herdr drew over two rows copies without a line break
  assert.strictEqual(copyWrapped.text, copyWrapped.expected);
  // two separate lines keep their line break
  assert.strictEqual(copyPlain.text, 'first\nsecond');
  // a paragraph Claude Code wrapped and indented copies as one line
  assert.strictEqual(copyClaude.text, copyClaude.expected);
  // the wrapped URL is one clickable link spanning rows 1-2, and clicking opens it
  assert.strictEqual(link.count, 1);
  assert.strictEqual(link.text, copyWrapped.expected);
  assert.strictEqual(link.range.start.y, 1);
  assert.strictEqual(link.range.end.y, 2);
  assert.deepStrictEqual(link.opened, [copyWrapped.expected]);
  // a URL Claude Code split over indented rows is one link too
  assert.deepStrictEqual(linkSplit.found, linkSplit.expected);
  // a path is underlined with a pointer only while Cmd is down, and a frame redrawing
  // its row keeps that; Cmd+click opens it
  assert.deepStrictEqual(cmdLink, { plain: false, cmd: true, afterFrame: true, opened: ['/w/build/pr'], released: false, cmdWhileMoving: true });
  // a frame arriving during a selection is held, then applied when the selection clears
  assert.strictEqual(hold.during, 'second');
  assert.strictEqual(hold.selection, 'first');
  assert.match(hold.status, /paused/);
  assert.strictEqual(hold.after, 'REPLACED');
  assert.strictEqual(hold.statusAfter, true);
  // two clicks in flight at once attach once; a dead stream can be reopened by clicking the desk
  assert.strictEqual(doubleOpen, 1);
  assert.match(statusAfterExit, /Terminal gone \(attach failed\)/);
  assert.strictEqual(reopen, 2);
});
