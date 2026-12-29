'use strict';
/* v13.1 tests: review-fix round (P1 vendor-name purge + truthful AI
 * disclosure, P2-1 combo rank callout vs drill goal box overlap, P2-2
 * reduced-motion moving-spark suppression).
 *
 * The renderer is browser-only, so these tests load it behind a minimal
 * global shim (self + EchoEngine) and drive it with a recording mock 2D
 * context. All geometry assertions use the rects the renderer actually
 * paints, not re-derived math.
 * Run with: node --test tests/ */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
function read(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }

// Load the browser-only renderer behind a minimal global shim.
global.self = global;
global.EchoEngine = require('../src/engine.js');
require('../src/renderer.js');
const Renderer = global.EchoRenderer.Renderer;
const Engine = global.EchoEngine;

// Recording mock 2D context: measureText is deterministic (7px per char),
// roundRect/fillText/stroke calls are captured for geometry assertions.
function makeCtx(calls) {
  const target = {
    measureText: (s) => ({ width: String(s).length * 7 }),
    roundRect: (x, y, w, h) => { calls.roundRects.push({ x: x, y: y, w: w, h: h }); },
    fillText: (t, x, y) => { calls.texts.push({ t: t, x: x, y: y }); },
    stroke: () => { calls.strokes++; }
  };
  return new Proxy(target, {
    get(t, p) { if (p in t) return t[p]; return function () {}; },
    set(t, p, v) { t[p] = v; return true; }
  });
}

function makeRenderer(w, h, hudStripBottom, dpr) {
  const calls = { roundRects: [], texts: [], strokes: 0 };
  const ctx = makeCtx(calls);
  const canvas = { width: w, height: h, getContext: () => ctx };
  const r = new Renderer(canvas);
  r.dpr = dpr || 1;
  r.hudStripBottom = hudStripBottom;
  return { r: r, calls: calls };
}

const DRILL_TITLE = 'COUNTER-HABIT DRILL';
const DRILL_GOAL = 'Vary your dash timing so the parry read whiffs, then punish the recovery with a heavy strike.';

function rectsOverlap(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w &&
         a.y < b.y + b.h && b.y < a.y + a.h;
}

// Paint the drill goal box and return the rect actually drawn.
function paintedDrillRect(r, calls, t) {
  calls.roundRects.length = 0;
  r.drawDrillGoal(t);
  assert.equal(calls.roundRects.length, 1, 'drawDrillGoal paints exactly one box');
  return calls.roundRects[0];
}

// Paint the combo rank pill and return the rect actually drawn.
function paintedComboRect(r, calls, t) {
  calls.roundRects.length = 0;
  r.drawComboRank(t);
  assert.equal(calls.roundRects.length, 1, 'drawComboRank paints exactly one pill');
  return calls.roundRects[0];
}

// ================================================== P2-1: drill goal geometry
test('v13.1: drillGoalRect returns null when no drill goal is active', () => {
  const { r } = makeRenderer(960, 540, 103);
  assert.equal(r.drillGoalRect({ w: 960, h: 540 }), null);
});

test('v13.1: drillGoalRect matches the box drawDrillGoal actually paints', () => {
  const sizes = [
    { w: 960, h: 540, hud: 103, dpr: 1 },
    { w: 640, h: 360, hud: 96, dpr: 1 },
    { w: 480, h: 300, hud: 94, dpr: 1 },
    { w: 390, h: 700, hud: 121, dpr: 1 },
    { w: 960, h: 540, hud: 206, dpr: 2 }
  ];
  for (const s of sizes) {
    const { r, calls } = makeRenderer(s.w, s.h, s.hud, s.dpr);
    r.setDrillGoal(DRILL_TITLE, DRILL_GOAL);
    r.drillProgress = '1/3';
    const t = { w: s.w, h: s.h };
    const helper = r.drillGoalRect(t);
    const painted = paintedDrillRect(r, calls, t);
    assert.ok(helper, 'helper rect present at ' + s.w + 'x' + s.h);
    assert.deepEqual(
      { x: painted.x, y: painted.y, w: painted.w, h: painted.h },
      { x: helper.x, y: helper.y, w: helper.w, h: helper.h },
      'helper mirrors the painted box at ' + s.w + 'x' + s.h + ' dpr=' + s.dpr);
  }
});

// ================================================== P2-1: combo rank vs drill
test('v13.1: combo rank pill never overlaps the drill goal box at 960x540', () => {
  const { r, calls } = makeRenderer(960, 540, 103);
  r.setDrillGoal(DRILL_TITLE, DRILL_GOAL);
  r.drillProgress = '0/3';
  r.setComboRank('SHARP x3', '#ffd23e', 40);
  const t = { w: 960, h: 540 };
  const drill = paintedDrillRect(r, calls, t);
  const pill = paintedComboRect(r, calls, t);
  assert.ok(!rectsOverlap(pill, drill),
    'pill ' + JSON.stringify(pill) + ' vs drill ' + JSON.stringify(drill));
});

test('v13.1: combo rank pill never overlaps the drill goal box at 640x360', () => {
  const { r, calls } = makeRenderer(640, 360, 96);
  r.setDrillGoal(DRILL_TITLE, DRILL_GOAL);
  r.drillProgress = '2/3';
  r.setComboRank('UNTOUCHABLE x6', '#39e6ff', 40);
  const t = { w: 640, h: 360 };
  const drill = paintedDrillRect(r, calls, t);
  const pill = paintedComboRect(r, calls, t);
  assert.ok(!rectsOverlap(pill, drill),
    'pill ' + JSON.stringify(pill) + ' vs drill ' + JSON.stringify(drill));
});

test('v13.1: combo rank pill never overlaps the drill goal box on short, tall, and dpr-2 canvases', () => {
  const sizes = [
    { w: 480, h: 300, hud: 94, dpr: 1 },
    { w: 390, h: 700, hud: 121, dpr: 1 },
    { w: 960, h: 540, hud: 206, dpr: 2 },
    { w: 1280, h: 720, hud: 138, dpr: 1 }
  ];
  for (const s of sizes) {
    const { r, calls } = makeRenderer(s.w, s.h, s.hud, s.dpr);
    r.setDrillGoal(DRILL_TITLE, DRILL_GOAL);
    r.drillProgress = '1/3';
    r.setComboRank('PHANTOM x4', '#ff9f43', 40);
    const t = { w: s.w, h: s.h };
    const drill = paintedDrillRect(r, calls, t);
    const pill = paintedComboRect(r, calls, t);
    assert.ok(!rectsOverlap(pill, drill),
      'overlap at ' + s.w + 'x' + s.h + ' dpr=' + s.dpr +
      ': pill ' + JSON.stringify(pill) + ' drill ' + JSON.stringify(drill));
  }
});

test('v13.1: combo rank pill stays fully on-canvas while a drill goal is active', () => {
  const sizes = [
    { w: 960, h: 540, hud: 103, dpr: 1 },
    { w: 640, h: 360, hud: 96, dpr: 1 },
    { w: 480, h: 300, hud: 94, dpr: 1 },
    { w: 390, h: 700, hud: 121, dpr: 1 }
  ];
  for (const s of sizes) {
    const { r, calls } = makeRenderer(s.w, s.h, s.hud, s.dpr);
    r.setDrillGoal(DRILL_TITLE, DRILL_GOAL);
    r.setComboRank('CLEAN x2', '#ffd23e', 40);
    const pill = paintedComboRect(r, calls, { w: s.w, h: s.h });
    assert.ok(pill.x >= 0 && pill.y >= 0 &&
      pill.x + pill.w <= s.w && pill.y + pill.h <= s.h,
      'pill on-canvas at ' + s.w + 'x' + s.h + ': ' + JSON.stringify(pill));
  }
});

test('v13.1: combo rank non-overlap holds across the whole callout lifetime', () => {
  const { r, calls } = makeRenderer(640, 360, 96);
  r.setDrillGoal(DRILL_TITLE, DRILL_GOAL);
  const t = { w: 640, h: 360 };
  const drill = paintedDrillRect(r, calls, t);
  for (let frames = 40; frames >= 1; frames--) {
    r.setComboRank('SHARP x3', '#ffd23e', frames);
    const pill = paintedComboRect(r, calls, t);
    assert.ok(!rectsOverlap(pill, drill),
      'overlap at frames=' + frames + ': ' + JSON.stringify(pill));
    assert.ok(pill.y + pill.h <= t.h, 'pill on-canvas at frames=' + frames);
  }
});

test('v13.1: combo rank default slot below the HUD strip is preserved with no drill', () => {
  const { r, calls } = makeRenderer(960, 540, 103);
  r.setComboRank('CLEAN x2', '#ffd23e', 40);
  const pill = paintedComboRect(r, calls, { w: 960, h: 540 });
  assert.ok(pill.y >= 103, 'pill sits below the HUD strip: ' + JSON.stringify(pill));
  assert.ok(pill.y + pill.h <= 540, 'pill on-canvas: ' + JSON.stringify(pill));
});

// ================================================== P2-2: reduced-motion sparks
test('v13.1: addImpactSparks spawns the requested count when reduced motion is off', () => {
  const { r } = makeRenderer(960, 540, 103);
  r.setReducedMotion(false);
  r.addImpactSparks(100, 100, 1, '#ffd23e', 8);
  assert.equal(r.impactSparks.length, 8);
  r.addImpactSparks(100, 100, -1, '#39e6ff', 12);
  assert.equal(r.impactSparks.length, 20);
});

test('v13.1: addImpactSparks spawns ZERO sparks under reduced motion', () => {
  const { r } = makeRenderer(960, 540, 103);
  r.setReducedMotion(true);
  r.addImpactSparks(100, 100, 1, '#ffd23e', 8);
  r.addImpactSparks(100, 100, -1, '#39e6ff', 12);
  r.addImpactSparks(100, 100, 1, '#ff9f43');
  assert.equal(r.impactSparks.length, 0, 'no moving sparks spawn under reduced motion');
});

test('v13.1: drawImpactSparks draws nothing under reduced motion even with live sparks', () => {
  const { r, calls } = makeRenderer(960, 540, 103);
  r.setReducedMotion(false);
  r.addImpactSparks(100, 100, 1, '#ffd23e', 8);
  assert.ok(r.impactSparks.length > 0, 'sparks in flight before the toggle');
  r.setReducedMotion(true); // preference toggles mid-bout
  r.drawImpactSparks();
  assert.equal(calls.strokes, 0, 'in-flight sparks are not drawn under reduced motion');
});

test('v13.1: drawImpactSparks draws streaks when reduced motion is off', () => {
  const { r, calls } = makeRenderer(960, 540, 103);
  r.setReducedMotion(false);
  r.addImpactSparks(100, 100, 1, '#ffd23e', 8);
  r.drawImpactSparks();
  assert.equal(calls.strokes, 8, 'one streak per spark');
});

test('v13.1: renderer spark suppression never touches the simulation', () => {
  function runBout(withRendererFx) {
    const m = new Engine.Match({ roundsToWin: 99, seed: 42, reducedMotion: true });
    const blank = { left: false, right: false, up: false, down: false, light: false, heavy: false, dash: false, throw: false, special: false };
    for (let i = 0; i < Engine.ROUND_INTRO_FRAMES; i++) m.step(blank, blank);
    const { r } = makeRenderer(960, 540, 103);
    r.setReducedMotion(true);
    const frames = [];
    for (let i = 0; i < 90; i++) {
      const inp = Object.assign({}, blank, { light: i % 30 === 0 });
      m.step(inp, blank);
      if (withRendererFx) {
        // Renderer-side FX calls interleaved between sim steps must not
        // perturb the deterministic snapshot sequence.
        r.addImpactSparks(100, 100, 1, '#ffd23e', 8);
        r.drawImpactSparks();
        r.tickSim();
      }
      const s = m.snapshot();
      frames.push([s.p1.x, s.p1.health, s.p1.state, s.p2.x, s.p2.health, s.p2.state, s.hitstopFrames, s.phase]);
    }
    return frames;
  }
  assert.deepEqual(runBout(true), runBout(false),
    'identical snapshot sequences with and without renderer FX calls');
});

// ================================================== P1: vendor-name purge
test('v13.1: repo-wide scan finds zero AI vendor or model names', () => {
  // Built from split fragments so this test file itself stays clean.
  const pattern = new RegExp([
    'mis' + 'tral', 'ast' + 'ra', 'cla' + 'ude', 'open' + 'ai',
    'gem' + 'ini', 'anthro' + 'pic', 'chat' + 'gpt', 'co' + 'dex', 'vi' + 'be'
  ].join('|'), 'i');
  function walkDir(dir, out) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walkDir(full, out);
      else out.push(full);
    }
    return out;
  }
  const files = walkDir(ROOT, []);
  assert.ok(files.length > 10, 'repo files found');
  for (const fp of files) {
    let content;
    try { content = fs.readFileSync(fp, 'utf8'); } catch (e) { continue; }
    const rel = path.relative(ROOT, fp);
    assert.ok(!pattern.test(content), rel + ' contains an AI vendor or model name');
  }
});

test('v13.1: index.html and README carry the unified truthful AI disclosure', () => {
  const sentence = 'AI coding tools wrote most of the code and tests under solo human direction.';
  const html = read('index.html');
  const readme = read('README.md');
  assert.ok(html.indexOf(sentence) !== -1, 'index.html disclosure uses the unified wording');
  assert.ok(readme.indexOf(sentence) !== -1, 'README disclosure uses the unified wording');
  assert.ok(/class="disclosure"/.test(html), 'disclosure element still present in the menu');
});
