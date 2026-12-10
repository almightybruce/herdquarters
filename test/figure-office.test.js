// Office sprites: an idle agent must look different from a working one at a
// glance, not just by the laptop. Idle leans back with hands behind the head
// and eyes shut; working types at a glowing laptop.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load() {
  const window = {};
  const ctx = vm.createContext({ window });
  for (const f of ['figure.js', 'figure-office.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../renderer', f), 'utf8'), ctx, { filename: f });
  }
  return window;
}

// The <g> starting at `open`, up to its matching </g>.
function group(svg, open) {
  const start = svg.indexOf(open);
  if (start < 0) return null;
  const re = /<g\b|<\/g>/g;
  re.lastIndex = start;
  for (let depth = 0, m; (m = re.exec(svg));) if (!(depth += m[0] === '</g>' ? -1 : 1)) return svg.slice(start, m.index);
}
const pixels = (svg) => [...svg.matchAll(/<rect x="(-?\d+)" y="(-?\d+)" width="(\d+)" height="(\d+)" fill="([^"]+)"/g)]
  .flatMap((r) => Array.from({ length: +r[3] * +r[4] }, (_, i) => ({ x: +r[1] + (i % +r[3]), y: +r[2] + Math.floor(i / +r[3]), fill: r[5] })));
const near = (a, b) => Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1;
// What everyone wears in each Move HQ location (location-art.js), and null for the Office.
function wears() {
  const window = {};
  const document = { getElementById: () => null, createElement: () => ({}), head: { appendChild() {} }, body: { dataset: {} } };
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../renderer/location-art.js'), 'utf8'), vm.createContext({ window, document }), { filename: 'location-art.js' });
  const art = window.officeLocationArt;
  return [['office', null], ...Object.keys(art.ART).map((id) => { art.set(id); return [id, art.wear()]; })];
}

test('idle and working seated poses differ in posture, not just screen colour', () => {
  const w = load();
  const working = w.figureOfficeSVG('working', 0);
  const idle = w.figureOfficeSVG('idle', 0);
  const personOf = (svg) => svg.slice(svg.indexOf('<g class="person')).replace(/pose-\w+/, '');
  assert.notStrictEqual(personOf(working), personOf(idle));
  assert.match(idle, /class="person pose-idle"/);
});

test('a working laptop glows; an idle one does not', () => {
  const w = load();
  assert.match(w.figureOfficeSVG('working', 0), /class="glow"/);
  assert.doesNotMatch(w.figureOfficeSVG('idle', 0), /class="glow"/);
});

test('only a working desk streams code, a pixel clear of hair and hats as the head sways', () => {
  const w = load();
  for (const pose of ['idle', 'unknown', 'blocked', 'alert', 'done', 'away', 'empty']) assert.doesNotMatch(w.figureOfficeSVG(pose, 0), /class="code-line/);
  for (let c = 0; c < w.CHARACTERS.length; c++) {
    const svg = w.figureOfficeSVG('working', c);
    const code = pixels(svg.slice(svg.indexOf('<g class="code-line')));
    const left = Math.min(...code.map((p) => p.x));
    // office.css lifts the code up to 9 rows, dips the body a row and sways the head a column
    const top = Math.min(...code.map((p) => p.y)) - 9 - 1, bottom = Math.max(...code.map((p) => p.y));
    const reach = Math.max(...pixels(group(svg, '<g class="person')).filter((p) => p.y >= top && p.y <= bottom).map((p) => p.x)) + 1;
    assert.ok(reach < left - 1, `${w.CHARACTER_NAMES[c]} reaches x ${reach}, code starts at ${left}`);
  }
});

test('every pose of every character draws, with the name on the desk', () => {
  const w = load();
  for (let c = 0; c < w.CHARACTERS.length; c++) {
    for (const pose of ['working', 'idle', 'unknown', 'blocked', 'alert', 'done', 'away']) {
      const svg = w.figureOfficeSVG(pose, c);
      const name = w.CHARACTER_NAMES[c];
      assert.ok(svg.includes(`>${name[0]}${name.slice(1).toLowerCase()}</text>`), `${name} ${pose}`);
      assert.doesNotMatch(svg, /undefined|NaN/, `${name} ${pose}`);
    }
    assert.doesNotMatch(w.figureOfficeVisitorSVG(c, '#f2c531'), /undefined|NaN/);
  }
  assert.doesNotMatch(w.figureOfficeSVG('empty', 0), /<text/);
});

test('idle desk has steam rising from the mug', () => {
  const w = load();
  assert.match(w.figureOfficeSVG('idle', 3), /class="steam"/);
  assert.doesNotMatch(w.figureOfficeSVG('working', 3), /class="steam"/);
});

test('Aida is the 21st character and wears the same shirt as Emma', () => {
  const w = load();
  const aida = w.CHARACTER_NAMES.indexOf('AIDA');
  assert.ok(aida >= 0);
  assert.strictEqual(w.CHARACTER_NAMES.length, w.CHARACTERS.length);
  assert.deepStrictEqual(w.CHARACTERS[aida].top, w.CHARACTERS[w.CHARACTER_NAMES.indexOf('EMMA')].top);
});

test('moving arms swap whole frames around a still shoulder; only the first shows without animation', () => {
  const w = load();
  const armGroup = (svg, cls) => {
    const start = svg.indexOf(`class="${cls}"`);
    const end = svg.slice(start + 1).search(/class="(arm |head)/);
    return svg.slice(start, end < 0 ? svg.length : start + 1 + end);
  };
  const frames = (group) => [...group.matchAll(/<g class="frame f\d"( visibility="hidden")?>/g)].map((m) => (m[1] ? 'hidden' : 'shown'));
  const cases = [['done', 'arm arm-r wave', 3], ['alert', 'arm arm-r raise', 2], ['blocked', 'arm arm-r raise', 2], ['working', 'arm arm-l', 2], ['working', 'arm arm-r', 2]];
  for (const [pose, cls, n] of cases) {
    const group = armGroup(w.figureOfficeSVG(pose, 0), cls);
    assert.deepStrictEqual(frames(group), ['shown', ...Array(n - 1).fill('hidden')], `${pose} ${cls}`);
    assert.ok(group.indexOf('<rect') < group.indexOf('class="frame'), `${pose} ${cls} keeps its shoulder outside the frames`);
  }
});

test('every arm frame hangs off the still arm, and hands keep a gap from the head and stay off the bubble', () => {
  const w = load();
  const stillPart = (arm) => pixels(arm.slice(0, arm.indexOf('<g class="frame')));
  for (let c = 0; c < w.CHARACTERS.length; c++) {
    const skin = w.CHARACTERS[c].skin;
    const figures = [['working', 'arm arm-l'], ['working', 'arm arm-r'], ['done', 'arm arm-r wave'], ['alert', 'arm arm-r raise'], ['blocked', 'arm arm-r raise']]
      .map(([pose, cls]) => [`${pose} ${cls}`, w.figureOfficeSVG(pose, c), cls, 3]);
    // Nothing animates the visitor, so only its first frame ever shows.
    figures.push(['visitor', w.figureOfficeVisitorSVG(c), 'arm arm-r raise', 1]);
    for (const [label, svg, cls, shown] of figures) {
      const arm = group(svg, `<g class="${cls}`);
      const head = pixels(group(svg, '<g class="head">'));
      const headRight = Math.max(...head.filter((p) => p.fill === skin).map((p) => p.x));
      const headOnly = head.filter((p) => p.x <= headRight);
      const bubble = pixels(group(svg, '<g class="bubble">') || '');
      const headOnTop = svg.indexOf('<g class="head">') > svg.indexOf(`<g class="${cls}`);
      const visible = (ps) => (headOnTop ? ps.filter((p) => !head.some((h) => h.x === p.x && h.y === p.y)) : ps);
      for (let f = 1; f <= shown && group(arm, `<g class="frame f${f}"`); f++) {
        const frame = visible(pixels(group(arm, `<g class="frame f${f}"`)));
        const reached = visible(stillPart(arm));
        for (let grew = true; grew;) {
          grew = false;
          for (const p of frame) if (!reached.includes(p) && reached.some((q) => near(p, q))) { reached.push(p); grew = true; }
        }
        assert.ok(frame.every((p) => reached.includes(p)), `${label} f${f} of character ${c} has pixels off the arm`);
        if (!label.startsWith('working')) {
          const hand = frame.filter((p) => p.fill === skin);
          assert.ok(!hand.some((h) => headOnly.some((p) => near(h, p))), `${label} f${f} of character ${c} has its hand on the head`);
          assert.ok(!frame.some((h) => bubble.some((p) => p.x === h.x && p.y === h.y)), `${label} f${f} of character ${c} overlaps its bubble`);
        }
      }
    }
  }
});

test('the waving arm swings from the shoulder, not just at the wrist', () => {
  const w = load();
  const svg = w.figureOfficeSVG('done', 0);
  const arm = group(svg, '<g class="arm arm-r wave">');
  const cells = (s) => new Set([...s.matchAll(/<rect x="(-?\d+)" y="(-?\d+)" width="(\d+)" height="1"/g)]
    .flatMap((r) => Array.from({ length: +r[3] }, (_, i) => `${+r[1] + i},${r[2]}`)));
  assert.ok(cells(arm.slice(0, arm.indexOf('<g class="frame'))).size <= 2, 'only the shoulder stays still');
  const frames = arm.split('<g class="frame').slice(1).map(cells);
  const shared = [...frames[0]].filter((p) => frames.every((f) => f.has(p)));
  assert.ok(shared.length <= 1, `pixels in every frame: ${shared}`);
});

// The Slack watcher's desk: a red rotary phone in place of the mug and item.
const HANDSET = '#a8323f';
const POSES = ['empty', 'idle', 'unknown', 'working', 'blocked', 'alert', 'done'];

test('the Slack desk always has its phone, and no other desk does', () => {
  const w = load();
  for (const pose of POSES) {
    assert.ok(pixels(w.figureOfficeSVG(pose, 3, { phone: true })).some((p) => p.fill === HANDSET), `${pose}: no phone`);
    assert.ok(!pixels(w.figureOfficeSVG(pose, 3, {})).some((p) => p.fill === HANDSET), `${pose}: phone on a plain desk`);
  }
});

test('a check is a call: picked up once, then the handset at the ear and a "…" bubble, no code', () => {
  const w = load();
  const call = w.figureOfficeSVG('working', 3, { phone: true });
  assert.match(call, /<g class="frame f1" visibility="hidden">/);
  assert.match(call, /<g class="frame f2" visibility="hidden">/);
  const ear = group(call, '<g class="frame at-ear">');
  assert.ok(ear && !/visibility="hidden"><rect/.test(ear.slice(0, 40)), 'still pose: at the ear');
  assert.ok(pixels(ear).some((p) => p.fill === HANDSET && p.y < 27), 'handset up by the head');
  assert.ok(group(call, '<g class="call-bubble">'));
  assert.doesNotMatch(call, /code-line|class="glow"/);
  assert.doesNotMatch(call, /class="person pose-working/, 'the typing bob and sway would pull the face from under the handset');
});

test('the hang-up plays only after a call, and the ring only when asked', () => {
  const w = load();
  assert.match(w.figureOfficeSVG('idle', 3, { phone: true, hangUp: true }), /class="hung-up"/);
  assert.doesNotMatch(w.figureOfficeSVG('idle', 3, { phone: true }), /hung-up|hang-up/);
  const ringing = w.figureOfficeSVG('idle', 3, { phone: true, ring: true });
  assert.ok(group(ringing, '<g class="ring-marks">'));
  assert.doesNotMatch(w.figureOfficeSVG('idle', 3, { phone: true }), /class="phone ring"|ring-marks/);
  assert.doesNotMatch(w.figureOfficeSVG('working', 3, { phone: true, ring: true }), /class="phone ring"/);
});

test('the phone, its handset and bubble leave room for the role sign above the chair', () => {
  const w = load();
  // Guards the space the role sign takes above the chair on an occupied Slack
  // desk: 2..44 x 36..51 screen px, units x 0-14, y 12-17.
  const inSign = (p) => p.x <= 14 && p.y >= 12 && p.y <= 17;
  for (const svg of [w.figureOfficeSVG('working', 3, { phone: true }), w.figureOfficeSVG('idle', 3, { phone: true, ring: true, hangUp: true })]) {
    for (const open of ['<g class="pick-up">', '<g class="phone ring">', '<g class="hang-up" visibility="hidden">', '<g class="call-bubble">']) {
      const g = group(svg, open);
      if (g) assert.deepStrictEqual(pixels(g).filter(inSign), [], open);
    }
  }
});

const PAPER = '#fffdf5';
const ctx = (extra) => ({ ctx: { pile: 'none', ...extra } });
test('a desk shows a bigger paper pile for each context step, and none without one', () => {
  const w = load();
  const paper = (opts) => pixels(w.figureOfficeSVG('working', 2, opts)).filter((p) => p.fill === PAPER);
  assert.strictEqual(paper({}).length, 0);
  assert.strictEqual(paper(ctx({ pile: 'none' })).length, 0);
  const counts = ['small', 'tall', 'spill'].map((pile) => paper(ctx({ pile })).length);
  assert.ok(counts[0] > 0 && counts[0] < counts[1] && counts[1] < counts[2], counts.join(' < '));
  assert.ok(paper(ctx({ pile: 'spill' })).some((p) => p.y > 34), 'a full pile spills off the desk');
  assert.ok(paper(ctx({ pile: 'tall' })).every((p) => p.y <= 32), 'a tall one stays on the desktop');
  for (const pose of ['idle', 'blocked', 'done', 'away']) assert.ok(pixels(w.figureOfficeSVG(pose, 2, ctx({ pile: 'small' }))).some((p) => p.fill === PAPER), pose);
});

test('the pile keeps clear of the laptop, the status light and the mug', () => {
  const w = load();
  const bare = pixels(w.figureOfficeSVG('working', 2, {}));
  const px = pixels(w.figureOfficeSVG('working', 2, ctx({ pile: 'spill' })));
  const at = (list, x, y) => list.filter((p) => p.x === x && p.y === y).pop()?.fill;
  for (const [x, y] of [[34, 31], [35, 32], [20, 30], [10, 31]]) assert.strictEqual(at(px, x, y), at(bare, x, y), `${x},${y}`);
});

test('a sweep draws the old pile and a bin once, outside the desk scene', () => {
  const w = load();
  assert.doesNotMatch(w.figureOfficeSVG('working', 2, ctx({ pile: 'tall' })), /pile-sweep/);
  const svg = w.figureOfficeSVG('working', 2, ctx({ from: 'spill' }));
  const g = group(svg, '<g class="pile-sweep">');
  assert.ok(g && group(g, '<g class="swept">'));
  assert.ok(pixels(group(g, '<g class="swept">')).some((p) => p.fill === PAPER));
  assert.strictEqual(pixels(svg.replace(g, '')).filter((p) => p.fill === PAPER).length, 0, 'the desk itself is tidy');
});

test('the "compact?" note sits on the desk front, below everything on the desktop', () => {
  const w = load();
  assert.doesNotMatch(w.figureOfficeSVG('working', 2, ctx({ pile: 'spill' })), /compact-note/);
  for (const opts of [{ tag: '#ff7ab6' }, { boss: true }, { phone: true }, { phone: true, ring: true }]) {
    for (const pose of ['working', 'idle', 'blocked', 'done']) {
      const svg = w.figureOfficeSVG(pose, 2, { ...opts, ...ctx({ pile: 'spill', full: true }) });
      const note = group(svg, '<g class="compact-note">');
      assert.ok(note && /compact\?/.test(note), `${JSON.stringify(opts)} ${pose}`);
      const px = pixels(note);
      // The desktop and all on it (pile, flag, lamp, phone) end at y 34 and the
      // nameplate at 43; the legs are at x 8-9 and 34-35, the battery at x 0-4,
      // the spilled sheet on the floor from x 38.
      assert.ok(px.every((p) => p.y >= 44 && p.x >= 10 && p.x <= 33), 'clear of the desktop, nameplate, legs, battery and floor sheet');
      assert.match(note, /textLength="18"/, 'the word fits the note');
    }
  }
});

test('the energy battery has one segment per quarter of charge in the level’s colour, and recharges in four frames', () => {
  const w = load();
  assert.doesNotMatch(w.figureOfficeSVG('working', 2, ctx({})), /bat-seg/);
  const svg = w.figureOfficeSVG('working', 2, ctx({ battery: { segments: 2, level: 2 } }));
  assert.strictEqual(svg.match(/class="bat-seg bat-l2"/g).length, 2);
  const recharge = w.figureOfficeSVG('working', 2, ctx({ battery: { segments: 4, level: 0 }, batteryFrom: { segments: 1, level: 3 } }));
  const frames = group(recharge, '<g class="ctx-change">');
  assert.deepStrictEqual([1, 2, 3, 4].map((i) => (group(frames, `<g class="cf cf${i}"`).match(/bat-seg/g) || []).length), [1, 2, 3, 4]);
  assert.ok(group(recharge, '<g class="ctx-after">'));
});

const INKC = '#2b2d42';
test('too much work: a working agent gets spinning eyes and circling chicks and stars, one asking for help only the eyes, the rest nothing', () => {
  const w = load();
  assert.doesNotMatch(w.figureOfficeSVG('working', 2, ctx({ pile: 'spill' })), /dizzy/, 'only when full');
  for (const opts of [{ tag: '#ff7ab6' }, { boss: true }, { phone: true }]) {
    const svg = w.figureOfficeSVG('working', 2, { ...opts, ...ctx({ full: true }) });
    const eyes = group(svg, '<g class="dizzy-eyes">');
    assert.ok(eyes && group(svg, '<g class="head">').includes('dizzy-eyes'), `${JSON.stringify(opts)}: the eyes sway with the head`);
    const turns = [1, 2, 3, 4].map((i) => pixels(group(eyes, `<g class="spin s${i}"`)));
    assert.ok(turns.every((t) => t.length === 12 && t.every((p) => p.fill === INKC)), 'two rings of six');
    assert.strictEqual(new Set(turns.map((t) => JSON.stringify(t))).size, 4, 'each quarter turn is different');
    const birds = group(svg, '<g class="dizzy-birds">');
    assert.strictEqual((birds.match(/class="orbit o/g) || []).length, 8);
    assert.match(birds, /<g class="orbit o2" visibility="hidden">/, 'without CSS one still step shows');
    for (let f = 1; f <= 8; f++) {
      const step = pixels(group(birds, `<g class="orbit o${f}"`));
      assert.strictEqual(step.length, 24, `step ${f}: two chicks of seven pixels and two stars of five, none on another`);
      assert.strictEqual(step.filter((p) => p.fill === '#ffd23f').length, 6, `step ${f}: two chicks`);
    }
    // the chicks flap: a wing pixel above the body in one step, below it in the next
    const wing = (f) => pixels(group(birds, `<g class="orbit o${f}"`)).filter((p) => p.fill === '#e8a317').map((p) => p.y).sort().join();
    assert.notStrictEqual(wing(1), wing(2));
  }
  for (const pose of ['blocked', 'alert']) {
    const svg = w.figureOfficeSVG(pose, 2, ctx({ full: true }));
    assert.ok(group(svg, '<g class="dizzy-eyes">') && !/dizzy-birds/.test(svg), pose);
  }
  for (const pose of ['idle', 'unknown', 'done', 'away', 'empty']) assert.doesNotMatch(w.figureOfficeSVG(pose, 2, ctx({ full: true })), /dizzy/, pose);
});

test('dizzy eyes replace the usual ones, inside the face', () => {
  const w = load();
  for (let c = 0; c < w.CHARACTERS.length; c++) {
    const svg = w.figureOfficeSVG('working', c, ctx({ full: true }));
    const head = group(svg, '<g class="head">');
    const still = pixels(head.replace(group(head, '<g class="dizzy-eyes">'), ''));
    const eyes = pixels(group(head, '<g class="dizzy-eyes">'));
    const plain = pixels(group(w.figureOfficeSVG('working', c, {}), '<g class="head">'));
    // the usual eyes are 1x2 at x 19 and 24, y 22-23 (seated at x 16, y 17)
    const at = (list, x, y) => list.filter((p) => p.x === x && p.y === y).pop()?.fill;
    if (at(plain, 19, 22) === INKC) assert.notStrictEqual(at(still, 19, 22), INKC, `${w.CHARACTER_NAMES[c]}: no usual eye under the spiral`);
    assert.ok(eyes.every((p) => p.x >= 18 && p.x <= 26 && p.y >= 21 && p.y <= 23), `${w.CHARACTER_NAMES[c]} eyes on the face`);
  }
});

test('dizzy eyes draw over what a Move HQ location gives everyone to wear', () => {
  const w = load();
  for (const [id, wear] of wears().slice(1)) {
    const head = group(w.figureOfficeSVG('working', 0, { wear, ...ctx({ full: true }) }), '<g class="head">');
    assert.ok(head.indexOf(wear(16, 17)) >= 0 && head.indexOf(wear(16, 17)) < head.indexOf('<g class="dizzy-eyes">'), id);
  }
});

test('the chicks and stars circle clear of the head, hair, hats, code, lamp, flag, handset, call bubble and role sign, for every character in every location', () => {
  const w = load();
  const key = (p) => `${p.x},${p.y}`;
  for (const [id, wear] of wears()) for (const opts of [{ tag: '#ff7ab6' }, { boss: true }, { phone: true }]) {
    for (let c = 0; c < w.CHARACTERS.length; c++) {
      const svg = w.figureOfficeSVG('working', c, { ...opts, wear, ...ctx({ full: true }) });
      const birds = group(svg, '<g class="dizzy-birds">');
      const rest = svg.replace(birds, '');
      const taken = new Set();
      // office.css sways the head a column, dips the body a row and lifts the code up to 9 rows; keep a pixel clear of it all
      const person = group(rest, '<g class="person');
      for (const p of pixels(person)) for (const dx of [-2, -1, 0, 1, 2]) for (const dy of [-1, 0, 1, 2]) taken.add(key({ x: p.x + dx, y: p.y + dy }));
      const codeStart = rest.indexOf('<g class="code-line');
      for (const p of pixels(codeStart < 0 ? '' : rest.slice(codeStart))) for (let dy = -1; dy <= 10; dy++) for (const dx of [-1, 0, 1]) taken.add(key({ x: p.x + dx, y: p.y - dy }));
      for (const p of pixels(rest.replace(person, ''))) for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) taken.add(key({ x: p.x + dx, y: p.y + dy }));
      const px = pixels(birds);
      assert.deepStrictEqual(px.filter((p) => taken.has(key(p))), [], `${id} ${JSON.stringify(opts)} ${w.CHARACTER_NAMES[c]}`);
      assert.ok(px.every((p) => p.y >= 0 && !(p.x <= 14 && p.y >= 12 && p.y <= 17)), 'inside the picture and clear of the role sign');
    }
  }
});

test('reduced motion stops the eyes turning and the chicks and stars circling, and shows them still', () => {
  const css = fs.readFileSync(path.join(__dirname, '../renderer/office.css'), 'utf8');
  const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
  assert.match(reduced.slice(0, reduced.indexOf('\n}')), /:is\(\.dizzy-eyes \.spin, \.dizzy-birds \.orbit\) \{ animation: none; \}/);
  assert.doesNotMatch(css, /sweat|puff/);
});

test('a desk with a model has a sign under it naming the model and effort', () => {
  const w = load();
  const plain = w.figureOfficeSVG('working', 0);
  const signed = w.figureOfficeSVG('working', 0, { model: 'claude-opus-5-5', effort: 'high' });
  assert.match(plain, /viewBox="0 0 44 54"/);
  assert.match(signed, /viewBox="0 0 44 60" width="132" height="180"/);
  const sign = group(signed, '<g class="model-sign">');
  assert.match(sign, />Opus<\/tspan>/);
  assert.match(sign, /> · high<\/tspan>/);
  assert.match(group(w.figureOfficeSVG('idle', 1, { model: 'claude-sonnet-5-5', effort: 'medium' }), '<g class="model-sign">'), /Sonnet.* · med</);
  assert.doesNotMatch(group(w.figureOfficeSVG('idle', 1, { model: 'claude-haiku-5-5' }), '<g class="model-sign">'), / · /);
});

test('no sign at an empty desk or without a model', () => {
  const w = load();
  assert.doesNotMatch(w.figureOfficeSVG('empty', 0, { model: 'claude-opus-5-5', effort: 'high' }), /model-sign/);
  assert.doesNotMatch(w.figureOfficeSVG('working', 0, { model: null, effort: 'high' }), /model-sign/);
});

test('an unknown model shows its id, shortened and escaped', () => {
  const w = load();
  const sign = group(w.figureOfficeSVG('working', 0, { model: 'claude-<b>mystery-model', effort: 'ultra-deep' }), '<g class="model-sign">');
  assert.match(sign, />&lt;b&gt;myst…<\/tspan>/);
  assert.match(sign, /> · ultr…<\/tspan>/);
  assert.doesNotMatch(sign, /<b>/);
});
