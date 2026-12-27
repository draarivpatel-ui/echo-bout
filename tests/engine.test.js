'use strict';
/* Deterministic engine tests: hitboxes/hurtboxes, frame states, guard/parry,
 * movement, round transitions. Run with: node --test tests/ */
const test = require('node:test');
const assert = require('node:assert/strict');
const Engine = require('../src/engine.js');

function blank() {
  return { left: false, right: false, up: false, down: false, light: false, heavy: false, dash: false };
}
function input(over) { return Object.assign(blank(), over); }

// Create a match and skip the intro so phase === 'fight'.
function fightMatch(opts) {
  const m = new Engine.Match(opts);
  for (let i = 0; i < Engine.ROUND_INTRO_FRAMES; i++) m.step(blank(), blank());
  assert.equal(m.phase, 'fight', 'intro should complete');
  return m;
}

// Step until predicate(snapshot) or maxFrames; returns {snap, frames}
function stepUntil(m, in1, in2, pred, maxFrames) {
  for (let i = 0; i < maxFrames; i++) {
    const snap = m.step(typeof in1 === 'function' ? in1(i) : in1, typeof in2 === 'function' ? in2(i) : in2);
    if (pred(snap)) return { snap, frames: i + 1 };
  }
  return { snap: m.snapshot(), frames: maxFrames };
}

// ---------------------------------------------------------------- hurtboxes
test('hurtbox: standing fighter has full-height box centered on x', () => {
  const f = new Engine.Fighter(1, 100, 1);
  const hb = f.hurtbox();
  assert.deepEqual(hb, { x: 100 - 17, y: 0, w: 34, h: Engine.STAND_HEIGHT });
});

test('hurtbox: crouching fighter is shorter', () => {
  const f = new Engine.Fighter(1, 100, 1);
  f.crouching = true;
  assert.equal(f.hurtbox().h, Engine.CROUCH_HEIGHT);
});

test('hurtbox: airborne fighter uses jump height', () => {
  const f = new Engine.Fighter(1, 100, 1);
  f.airborne = true;
  assert.equal(f.hurtbox().h, Engine.STAND_HEIGHT - 8);
});

// ------------------------------------------------------------------ hitboxes
test('hitbox: null when idle', () => {
  const f = new Engine.Fighter(1, 100, 1);
  assert.equal(f.hitbox(), null);
});

test('hitbox: null during startup frames', () => {
  const m = fightMatch({ p1x: 430, p2x: 700 });
  m.step(input({ light: true }), blank()); // attack starts, moveFrame = 0
  assert.equal(m.p1.state, Engine.STATE.ATTACK);
  assert.equal(m.p1.hitbox(), null, 'frame 0 is startup');
  m.step(blank(), blank());
  m.step(blank(), blank());
  assert.equal(m.p1.moveFrame, 2);
  assert.equal(m.p1.hitbox(), null, 'still startup');
});

test('hitbox: active during active frames with correct reach', () => {
  const m = fightMatch({ p1x: 430, p2x: 700 });
  m.step(input({ light: true }), blank());
  for (let i = 0; i < 4; i++) m.step(blank(), blank());
  assert.equal(m.p1.moveFrame, 4);
  const hb = m.p1.hitbox();
  assert.ok(hb, 'hitbox exists on first active frame');
  assert.equal(hb.move, 'light');
  assert.equal(hb.w, Engine.MOVES.light.hitBoxWidth);
  // p1 faces right: box extends to the right of the body
  assert.ok(hb.x >= m.p1.x + Engine.FIGHTER_HALF_WIDTH - 0.001);
});

test('hitbox: mirrored for left-facing fighter', () => {
  const m = fightMatch({ p1x: 700, p2x: 430 });
  // p2 (id 2) at 430 faces right toward p1... force a left-facing attacker:
  const f = new Engine.Fighter(2, 500, -1);
  f.state = Engine.STATE.ATTACK;
  f.move = 'light';
  f.moveFrame = 4;
  const hb = f.hitbox();
  assert.equal(hb.x, 500 - Engine.FIGHTER_HALF_WIDTH - Engine.MOVES.light.hitBoxWidth);
});

test('hitbox: disappears once the strike has connected', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  m.step(input({ light: true }), blank());
  const { snap } = stepUntil(m, blank(), blank(), (s) => s.p2.health < 100, 20);
  assert.ok(snap.p2.health < 100, 'strike connected');
  assert.equal(m.p1.hitbox(), null, 'no multi-hit from one strike');
});

test('hitbox: rectsOverlap sanity', () => {
  assert.ok(Engine.rectsOverlap({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 5, w: 10, h: 10 }));
  assert.ok(!Engine.rectsOverlap({ x: 0, y: 0, w: 10, h: 10 }, { x: 20, y: 0, w: 10, h: 10 }));
});

// ------------------------------------------------------------- frame states
test('light strike: startup then active then recovery then idle', () => {
  const m = fightMatch({ p1x: 430, p2x: 900 });
  const L = Engine.MOVES.light;
  m.step(input({ light: true }), blank());
  assert.equal(m.p1.state, Engine.STATE.ATTACK);
  // whiff (opponent far away) and run the full move
  const seen = new Set();
  for (let i = 0; i < L.startup + L.active + L.recovery + 2; i++) {
    m.step(blank(), blank());
    seen.add(m.p1.isAttackActive() ? 'active' : (m.p1.isAttackRecovery() ? 'recovery' : 'startup'));
  }
  assert.ok(seen.has('startup') && seen.has('active') && seen.has('recovery'));
  assert.equal(m.p1.state, Engine.STATE.IDLE, 'returns to idle after recovery');
  assert.equal(m.p1.move, null);
});

test('light strike: deals 6 damage and 13f hitstun on clean hit', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  m.step(input({ light: true }), blank());
  const { snap } = stepUntil(m, blank(), blank(), (s) => s.p2.health < 100, 20);
  assert.equal(snap.p2.health, 100 - Engine.MOVES.light.damage);
  assert.equal(snap.p2.state, Engine.STATE.HITSTUN);
  assert.equal(snap.hitstopFrames, Engine.HITSTOP_LIGHT, 'hitstop armed on connect frame');
  // Count frames spent in HITSTUN state. Hitstop freezes physics for
  // HITSTOP_LIGHT frames (stun timer does not decrement), then hitstun runs.
  // Total frames showing HITSTUN = hitstop + hitstun.
  let stunFrames = 1; // connect frame already shows HITSTUN
  let s = snap;
  while (s.p2.state === Engine.STATE.HITSTUN && stunFrames < 40) {
    s = m.step(blank(), blank());
    if (s.p2.state === Engine.STATE.HITSTUN) stunFrames++;
  }
  assert.equal(stunFrames, Engine.HITSTOP_LIGHT + Engine.MOVES.light.hitstun);
});

test('heavy strike: deals 14 damage with longer hitstun', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  m.step(input({ heavy: true }), blank());
  const { snap } = stepUntil(m, blank(), blank(), (s) => s.p2.health < 100, 30);
  assert.equal(snap.p2.health, 100 - Engine.MOVES.heavy.damage);
  assert.equal(snap.p2.state, Engine.STATE.HITSTUN);
});

test('whiffed heavy is punishable: long recovery where defender can act', () => {
  const m = fightMatch({ p1x: 430, p2x: 900 });
  m.step(input({ heavy: true }), blank());
  const H = Engine.MOVES.heavy;
  // run through startup+active, confirm still in recovery and unable to act
  for (let i = 0; i < H.startup + H.active; i++) m.step(blank(), blank());
  assert.equal(m.p1.state, Engine.STATE.ATTACK);
  assert.ok(m.p1.isAttackRecovery());
  assert.ok(!m.p1.canAct(), 'attacker cannot act during recovery');
});

test('no damage during startup frames even in range', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  m.step(input({ light: true }), blank());
  m.step(blank(), blank());
  m.step(blank(), blank());
  assert.equal(m.p2.health, 100, 'startup frames deal no damage');
});

// ------------------------------------------------------------- guard & parry
test('crouch-block stops a light strike with zero chip', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  m.step(input({ light: true }), input({ down: true }));
  const { snap } = stepUntil(m, blank(), input({ down: true }), (s) =>
    s.events.some((e) => e.type === 'block') || s.p2.health < 100, 20);
  assert.ok(snap.events.some((e) => e.type === 'block'), 'block event fired');
  assert.equal(snap.p2.health, 100, 'light has 0 chip');
  assert.equal(snap.p2.state, Engine.STATE.BLOCKSTUN);
});

test('crouch-block stops a heavy but takes 2 chip damage', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  m.step(input({ heavy: true }), input({ down: true }));
  const { snap } = stepUntil(m, blank(), input({ down: true }), (s) =>
    s.events.some((e) => e.type === 'block') || s.p2.health < 100, 30);
  assert.ok(snap.events.some((e) => e.type === 'block'));
  assert.equal(snap.p2.health, 100 - Engine.MOVES.heavy.chip);
});

test('standing back-guard stops lights but loses to heavies (low)', () => {
  // p2 at 480 faces left; holding RIGHT walks away = standing guard.
  const mLight = fightMatch({ p1x: 430, p2x: 480 });
  mLight.step(input({ light: true }), input({ right: true }));
  const r1 = stepUntil(mLight, blank(), input({ right: true }), (s) =>
    s.events.some((e) => e.type === 'block' || e.type === 'hit'), 20);
  assert.ok(r1.snap.events.some((e) => e.type === 'block'), 'light blocked by standing guard');
  assert.equal(r1.snap.p2.health, 100);

  const mHeavy = fightMatch({ p1x: 430, p2x: 480 });
  mHeavy.step(input({ heavy: true }), input({ right: true }));
  const r2 = stepUntil(mHeavy, blank(), input({ right: true }), (s) =>
    s.events.some((e) => e.type === 'block' || e.type === 'hit'), 30);
  assert.ok(r2.snap.events.some((e) => e.type === 'hit'), 'heavy blows through standing guard');
  assert.equal(r2.snap.p2.health, 100 - Engine.MOVES.heavy.damage);
});

test('blockstun lasts exactly the move blockstun frames', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  m.step(input({ light: true }), input({ down: true }));
  const { snap } = stepUntil(m, blank(), input({ down: true }), (s) =>
    s.p2.state === Engine.STATE.BLOCKSTUN, 20);
  assert.equal(snap.hitstopFrames, Engine.HITSTOP_BLOCK, 'block hitstop armed on connect');
  // Total frames showing BLOCKSTUN = block hitstop + blockstun.
  let count = 1;
  let s = snap;
  while (s.p2.state === Engine.STATE.BLOCKSTUN && count < 40) {
    s = m.step(blank(), input({ down: true }));
    if (s.p2.state === Engine.STATE.BLOCKSTUN) count++;
  }
  assert.equal(count, Engine.HITSTOP_BLOCK + Engine.MOVES.light.blockstun);
});

test('parry: dash parry-window negates damage and punishes attacker', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  // p2 dashes (parry stance) on the same frame p1 starts a light.
  m.step(input({ light: true }), input({ dash: true }));
  const { snap } = stepUntil(m, blank(), blank(), (s) =>
    s.events.some((e) => e.type === 'parry' || e.type === 'hit'), 20);
  assert.ok(snap.events.some((e) => e.type === 'parry'), 'parry event fired');
  assert.equal(snap.p2.health, 100, 'parried strike deals no damage');
  assert.equal(snap.p1.state, Engine.STATE.BLOCKSTUN, 'attacker is punished');
  assert.equal(m.p1.stunFrames, Engine.PARRY_PUNISH_FRAMES);
});

test('parry window expires: late strike hits the dashing defender', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  m.step(blank(), input({ dash: true })); // p2 dashes on frame 0
  for (let i = 0; i < 6; i++) m.step(blank(), blank()); // dash frame ~7
  m.step(input({ light: true }), blank()); // attack starts late
  const { snap } = stepUntil(m, blank(), blank(), (s) =>
    s.events.some((e) => e.type === 'parry' || e.type === 'hit'), 20);
  assert.ok(!snap.events.some((e) => e.type === 'parry'), 'no parry outside window');
  assert.ok(snap.events.some((e) => e.type === 'hit'), 'strike connects');
  assert.equal(snap.p2.health, 100 - Engine.MOVES.light.damage);
});

// ---------------------------------------------------------------- movement
test('walk forward moves at WALK_SPEED per frame', () => {
  const m = fightMatch({ p1x: 430, p2x: 900 });
  const x0 = m.p1.x;
  for (let i = 0; i < 10; i++) m.step(input({ right: true }), blank());
  assert.ok(Math.abs((m.p1.x - x0) - Engine.WALK_SPEED * 10) < 1e-9);
});

test('walk backward is slower than forward', () => {
  const m = fightMatch({ p1x: 430, p2x: 900 });
  const x0 = m.p1.x;
  for (let i = 0; i < 10; i++) m.step(input({ left: true }), blank());
  const moved = x0 - m.p1.x;
  assert.ok(moved > 0 && moved < Engine.WALK_SPEED * 10, 'backward walk is slower');
});

test('jump: leaves ground, follows gravity arc, lands', () => {
  const m = fightMatch({ p1x: 430, p2x: 900 });
  m.step(input({ up: true }), blank());
  assert.ok(m.p1.airborne, 'airborne after jump input');
  m.step(blank(), blank());
  assert.ok(m.p1.y > 0, 'gains height');
  let maxY = 0;
  let landed = false;
  for (let i = 0; i < 90; i++) {
    m.step(blank(), blank());
    maxY = Math.max(maxY, m.p1.y);
    if (!m.p1.airborne) { landed = true; break; }
  }
  assert.ok(landed, 'lands within 90 frames');
  assert.equal(m.p1.y, 0);
  assert.ok(maxY > 80, 'jump reaches meaningful height');
});

test('fighters are clamped inside the stage', () => {
  const m = fightMatch({ p1x: 430, p2x: 900 });
  for (let i = 0; i < 200; i++) m.step(input({ left: true }), blank());
  assert.equal(m.p1.x, Engine.FIGHTER_HALF_WIDTH);
});

test('bodies push apart instead of overlapping', () => {
  const m = fightMatch({ p1x: 480, p2x: 490 });
  m.step(blank(), blank());
  const dist = Math.abs(m.p2.x - m.p1.x);
  assert.ok(dist >= Engine.FIGHTER_HALF_WIDTH * 2 - 1e-9, 'minimum separation enforced');
});

test('fighters auto-face each other', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  assert.equal(m.p1.facing, 1);
  assert.equal(m.p2.facing, -1);
  // cross them over
  m.p1.x = 500; m.p2.x = 440;
  m.step(blank(), blank());
  assert.equal(m.p1.facing, -1);
  assert.equal(m.p2.facing, 1);
});

// ------------------------------------------------------------ round flow
test('intro phase lasts ROUND_INTRO_FRAMES then FIGHT', () => {
  const m = new Engine.Match({});
  assert.equal(m.phase, 'intro');
  for (let i = 0; i < Engine.ROUND_INTRO_FRAMES - 1; i++) m.step(blank(), blank());
  assert.equal(m.phase, 'intro');
  const snap = m.step(blank(), blank());
  assert.equal(snap.phase, 'fight');
  assert.ok(snap.events.some((e) => e.type === 'fight'));
});

test('KO ends the round with the attacker as winner', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  m.p2.health = 6;
  m.step(input({ light: true }), blank());
  // v7: KO triggers an 18-frame slow-mo finish before roundEnd.
  // Step through koSlowmo to reach roundEnd.
  const { snap } = stepUntil(m, blank(), blank(), (s) => s.phase === 'roundEnd', 60);
  assert.equal(snap.phase, 'roundEnd');
  assert.equal(snap.winner, 1);
  assert.deepEqual(snap.wins, { 1: 1, 2: 0 });
  assert.equal(snap.p2.state, Engine.STATE.KO);
});

test('nextRound resets health, positions and phase', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  m.p2.health = 6;
  m.step(input({ light: true }), blank());
  stepUntil(m, blank(), blank(), (s) => s.phase === 'roundEnd', 60);
  assert.ok(m.nextRound());
  assert.equal(m.round, 2);
  assert.equal(m.phase, 'intro');
  assert.equal(m.p1.health, 100);
  assert.equal(m.p2.health, 100);
  assert.equal(m.p1.x, Engine.STAGE_WIDTH / 2 - 120);
});

test('match ends after 3 rounds (arcade format)', () => {
  const m = new Engine.Match({ roundsToWin: 99 });
  for (let round = 1; round <= 3; round++) {
    for (let i = 0; i < Engine.ROUND_INTRO_FRAMES; i++) m.step(blank(), blank());
    m.p1.x = 430; m.p2.x = 490; m.p2.health = 6;
    m.step(input({ light: true }), blank());
    // v7: step through koSlowmo (18f) to reach roundEnd/matchEnd
    stepUntil(m, blank(), blank(), (s) => s.phase === 'roundEnd' || s.phase === 'matchEnd', 60);
    if (round < 3) {
      assert.equal(m.phase, 'roundEnd');
      m.nextRound();
    }
  }
  assert.equal(m.phase, 'matchEnd');
  assert.equal(m.matchWinner, 1);
  assert.deepEqual(m.wins, { 1: 3, 2: 0 });
});

test('timeout: higher health wins the round', () => {
  const m = fightMatch({});
  m.p1.health = 40; // p2 at 100
  const { snap } = stepUntil(m, blank(), blank(), (s) => s.phase === 'roundEnd', Engine.ROUND_TIME_FRAMES + 10);
  assert.equal(snap.phase, 'roundEnd');
  assert.equal(snap.winner, 2);
});

test('timeout with equal health is a draw', () => {
  const m = fightMatch({});
  const { snap } = stepUntil(m, blank(), blank(), (s) => s.phase === 'roundEnd', Engine.ROUND_TIME_FRAMES + 10);
  assert.equal(snap.winner, 0);
});

// ------------------------------------------------------------ determinism
test('same seed + same inputs => identical simulation (determinism)', () => {
  function run() {
    const m = new Engine.Match({ seed: 99 });
    const log = [];
    for (let i = 0; i < 600; i++) {
      const in1 = input({ right: i % 40 < 20, light: i % 25 === 0, down: i % 70 < 10 });
      const in2 = input({ left: i % 30 < 15, heavy: i % 33 === 0 });
      const snap = m.step(in1, in2);
      log.push(JSON.stringify(snap));
    }
    return log.join('|');
  }
  assert.equal(run(), run());
});

test('seeded RNG is reproducible and seed-sensitive', () => {
  const a = Engine.makeRng(42);
  const b = Engine.makeRng(42);
  const c = Engine.makeRng(43);
  const seqA = [a(), a(), a()];
  const seqB = [b(), b(), b()];
  assert.deepEqual(seqA, seqB);
  assert.notDeepEqual(seqA, [c(), c(), c()]);
  for (const v of seqA) assert.ok(v >= 0 && v < 1);
});

test('fixed timestep constants: 60 Hz simulation', () => {
  assert.equal(Engine.FPS, 60);
  assert.ok(Math.abs(Engine.FRAME_MS - 1000 / 60) < 1e-9);
});

test('full AI-vs-AI bout completes without NaN and reaches matchEnd', () => {
  const EchoAI = require('../src/echo_ai.js');
  const m = new Engine.Match({ roundsToWin: 2, seed: 5 });
  const ai1 = new EchoAI.SparringAI(111);
  const ai2 = new EchoAI.SparringAI(222);
  let guard = 0;
  while (m.phase !== 'matchEnd' && guard < 30000) {
    if (m.phase === 'roundEnd') { m.nextRound(); continue; }
    const snap = m.step(ai1.step(m.p1, m.p2), ai2.step(m.p2, m.p1));
    for (const f of [snap.p1, snap.p2]) {
      assert.ok(Number.isFinite(f.x) && Number.isFinite(f.y), 'positions stay finite');
    }
    guard++;
  }
  assert.equal(m.phase, 'matchEnd', 'bout reaches a conclusion');
  assert.ok(guard < 30000);
});

// ------------------------------------------------------------------ hitstop
test('hitstop: light hit freezes exactly HITSTOP_LIGHT frames', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  m.step(input({ light: true }), blank());
  const { snap } = stepUntil(m, blank(), blank(), (s) => s.p2.health < 100, 20);
  assert.equal(snap.hitstopFrames, Engine.HITSTOP_LIGHT);
  // Each subsequent step decrements hitstop by exactly 1 and freezes physics.
  let s = snap;
  const frozenX1 = s.p1.x;
  const frozenX2 = s.p2.x;
  for (let i = Engine.HITSTOP_LIGHT; i > 0; i--) {
    s = m.step(blank(), blank());
    assert.equal(s.hitstopFrames, i - 1, 'hitstop decrements by 1 per frame');
    assert.equal(s.p1.x, frozenX1, 'p1 position frozen during hitstop');
    assert.equal(s.p2.x, frozenX2, 'p2 position frozen during hitstop');
  }
  // Next frame resumes normal simulation.
  s = m.step(blank(), blank());
  assert.equal(s.hitstopFrames, 0);
});

test('hitstop: heavy hit freezes exactly HITSTOP_HEAVY frames', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  m.step(input({ heavy: true }), blank());
  const { snap } = stepUntil(m, blank(), blank(), (s) => s.p2.health < 100, 30);
  assert.equal(snap.hitstopFrames, Engine.HITSTOP_HEAVY);
  let s = snap;
  for (let i = Engine.HITSTOP_HEAVY; i > 0; i--) {
    s = m.step(blank(), blank());
    assert.equal(s.hitstopFrames, i - 1);
  }
});

test('hitstop: blocked strike freezes exactly HITSTOP_BLOCK frames', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  m.step(input({ light: true }), input({ down: true }));
  const { snap } = stepUntil(m, blank(), input({ down: true }), (s) =>
    s.events.some((e) => e.type === 'block'), 20);
  assert.equal(snap.hitstopFrames, Engine.HITSTOP_BLOCK);
  let s = snap;
  for (let i = Engine.HITSTOP_BLOCK; i > 0; i--) {
    s = m.step(blank(), input({ down: true }));
    assert.equal(s.hitstopFrames, i - 1);
  }
});

test('hitstop: deterministic across identical runs (zero Math.random)', () => {
  function run() {
    const m = fightMatch({ p1x: 430, p2x: 490, seed: 42 });
    const log = [];
    m.step(input({ light: true }), blank());
    for (let i = 0; i < 30; i++) {
      const s = m.step(blank(), blank());
      log.push(s.hitstopFrames + ':' + s.p1.x.toFixed(4) + ':' + s.p2.x.toFixed(4) + ':' + s.p2.state);
    }
    return log.join('|');
  }
  assert.equal(run(), run(), 'hitstop pattern is bit-identical across runs');
});

test('hitstop: engine source contains zero Math.random calls', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'engine.js'), 'utf8');
  // Strip comments before checking so the phrase "zero Math.random" in a
  // comment does not false-positive.
  const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*/g, '');
  assert.ok(!/Math\.random\s*\(/.test(codeOnly), 'engine.js never calls Math.random()');
});

// ------------------------------------------------------------- intro & timer
test('intro: roundFrame stays pinned at 0 until FIGHT (timer holds at 60)', () => {
  const m = new Engine.Match({});
  // First ROUND_INTRO_FRAMES - 1 steps: still in intro, roundFrame pinned at 0.
  for (let i = 0; i < Engine.ROUND_INTRO_FRAMES - 1; i++) {
    const s = m.step(blank(), blank());
    assert.equal(s.roundFrame, 0, 'roundFrame stays 0 during intro frame ' + (i + 1));
    assert.equal(s.phase, 'intro');
  }
  // The ROUND_INTRO_FRAMES-th step transitions to fight with roundFrame reset.
  const transition = m.step(blank(), blank());
  assert.equal(transition.phase, 'fight');
  assert.equal(transition.roundFrame, 0, 'roundFrame reset to 0 on fight transition');
  // First full fight frame: roundFrame becomes 1.
  const s = m.step(blank(), blank());
  assert.equal(s.phase, 'fight');
  assert.equal(s.roundFrame, 1);
});

test('intro: READY event fires at READY_FRAME before FIGHT', () => {
  const m = new Engine.Match({});
  let readyFrame = -1;
  let fightFrame = -1;
  for (let i = 0; i < Engine.ROUND_INTRO_FRAMES + 2; i++) {
    const s = m.step(blank(), blank());
    if (s.events.some((e) => e.type === 'ready') && readyFrame === -1) readyFrame = i + 1;
    if (s.events.some((e) => e.type === 'fight') && fightFrame === -1) fightFrame = i + 1;
  }
  assert.equal(readyFrame, Engine.READY_FRAME, 'READY fires at frame ' + Engine.READY_FRAME);
  assert.equal(fightFrame, Engine.ROUND_INTRO_FRAMES, 'FIGHT fires at frame ' + Engine.ROUND_INTRO_FRAMES);
  assert.ok(readyFrame < fightFrame, 'READY precedes FIGHT');
});

// ---------------------------------------------------------- hit-spark particles
test('particles: clean hit spawns a deterministic radial burst', () => {
  const m = fightMatch({ p1x: 430, p2x: 490, seed: 7 });
  m.step(input({ light: true }), blank());
  const { snap } = stepUntil(m, blank(), blank(), (s) => s.p2.health < 100, 20);
  assert.ok(snap.particles.length > 0, 'particles spawned on hit');
  assert.ok(snap.particles.length <= Engine.MAX_PARTICLES, 'particle count capped');
  for (const p of snap.particles) {
    assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y), 'particle position finite');
    assert.ok(p.life > 0 && p.life <= p.maxLife, 'particle life valid');
    assert.ok(typeof p.color === 'string' && p.color.length > 0, 'particle has color');
  }
});

test('particles: block spawns cool cyan guard sparks', () => {
  const m = fightMatch({ p1x: 430, p2x: 490, seed: 7 });
  m.step(input({ light: true }), input({ down: true }));
  const { snap } = stepUntil(m, blank(), input({ down: true }), (s) =>
    s.events.some((e) => e.type === 'block'), 20);
  assert.ok(snap.particles.length > 0, 'particles spawned on block');
  const colors = snap.particles.map((p) => p.color);
  assert.ok(colors.some((c) => c === '#39e6ff' || c === '#9fe8ff'),
    'block sparks use cyan/blue palette: ' + colors.join(','));
});

test('particles: deterministic across identical runs', () => {
  function run() {
    const m = fightMatch({ p1x: 430, p2x: 490, seed: 99 });
    m.step(input({ heavy: true }), blank());
    const log = [];
    for (let i = 0; i < 40; i++) {
      const s = m.step(blank(), blank());
      log.push(JSON.stringify(s.particles));
    }
    return log.join('|');
  }
  assert.equal(run(), run(), 'particle trajectories are bit-identical');
});

test('particles: animate during hitstop (stay alive while fighters frozen)', () => {
  const m = fightMatch({ p1x: 430, p2x: 490, seed: 7 });
  m.step(input({ light: true }), blank());
  const { snap } = stepUntil(m, blank(), blank(), (s) => s.p2.health < 100, 20);
  assert.ok(snap.particles.length > 0);
  const firstParticle = snap.particles[0];
  const x0 = firstParticle.x;
  // Step one hitstop frame: fighters frozen but particles should move.
  const s2 = m.step(blank(), blank());
  assert.ok(s2.hitstopFrames < snap.hitstopFrames, 'hitstop decrementing');
  if (s2.particles.length > 0) {
    const moved = s2.particles.some((p, i) =>
      snap.particles[i] && (p.x !== snap.particles[i].x || p.y !== snap.particles[i].y));
    assert.ok(moved || s2.particles.length < snap.particles.length,
      'particles animate during hitstop');
  }
});

test('particles: cleared on nextRound', () => {
  const m = fightMatch({ p1x: 430, p2x: 490, seed: 7 });
  m.p2.health = 6;
  m.step(input({ light: true }), blank());
  stepUntil(m, blank(), blank(), (s) => s.phase === 'roundEnd', 30);
  assert.ok(m.nextRound());
  const s = m.snapshot();
  assert.equal(s.particles.length, 0, 'particles cleared for new round');
  assert.equal(s.hitstopFrames, 0, 'hitstop cleared for new round');
});

// ---------------------------------------------------------- reset stat leak
test('Fighter.reset() clears totalDamageDealt and attacksThrown (no stat leak)', () => {
  const f = new Engine.Fighter(1, 100, 1);
  f.totalDamageDealt = 42;
  f.attacksThrown = 7;
  f.comboCount = 3;
  f.reset(200, -1);
  assert.equal(f.totalDamageDealt, 0, 'totalDamageDealt cleared by reset()');
  assert.equal(f.attacksThrown, 0, 'attacksThrown cleared by reset()');
  assert.equal(f.comboCount, 0, 'comboCount cleared by reset()');
  assert.equal(f.health, Engine.MAX_HEALTH);
  assert.equal(f.x, 200);
  assert.equal(f.facing, -1);
});

test('nextRound resets per-round fighter stats between rounds', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  m.p2.health = 6;
  m.step(input({ light: true }), blank());
  const { snap } = stepUntil(m, blank(), blank(), (s) => s.phase === 'roundEnd', 30);
  assert.equal(snap.phase, 'roundEnd');
  assert.ok(m.p1.attacksThrown > 0, 'p1 threw at least one attack this round');
  assert.ok(m.p1.totalDamageDealt > 0, 'p1 dealt damage this round');
  assert.ok(m.nextRound());
  assert.equal(m.round, 2);
  assert.equal(m.p1.attacksThrown, 0, 'p1 attacksThrown cleared for the new round');
  assert.equal(m.p1.totalDamageDealt, 0, 'p1 totalDamageDealt cleared for the new round');
  assert.equal(m.p2.attacksThrown, 0, 'p2 attacksThrown cleared for the new round');
  assert.equal(m.p2.totalDamageDealt, 0, 'p2 totalDamageDealt cleared for the new round');
});

// ===================================================== v4: whiff events (P1-2)
function collectEvents(m, in1, in2, frames) {
  const out = [];
  for (let i = 0; i < frames; i++) {
    const s = m.step(typeof in1 === 'function' ? in1(i) : in1, typeof in2 === 'function' ? in2(i) : in2);
    for (const e of s.events) out.push(e);
  }
  return out;
}

test('whiff: a missed light strike emits exactly one whiff event at the active->recovery transition (P2-3)', () => {
  const m = fightMatch({ p1x: 430, p2x: 900 });
  m.step(input({ light: true }), blank());
  const startFrame = m.frame;
  const events = collectEvents(m, blank(), blank(), 30);
  const whiffs = events.filter((e) => e.type === 'whiff');
  assert.equal(whiffs.length, 1, 'exactly one whiff event');
  assert.equal(whiffs[0].move, 'light');
  assert.equal(whiffs[0].id, 1);
  // P2-3: whiff fires on the FIRST recovery frame (moveFrame === startup + active),
  // not when the move fully ends. This makes whiff audio snappy.
  const L = Engine.MOVES.light;
  assert.equal(whiffs[0].frame, startFrame + L.startup + L.active,
    'whiff fires exactly on the first recovery frame (active->recovery transition)');
  assert.ok(!events.some((e) => e.type === 'hit' || e.type === 'block'), 'no contact events');
});

test('whiff: a connected light hit emits hit and ZERO whiff events', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  m.step(input({ light: true }), blank());
  const events = collectEvents(m, blank(), blank(), 40);
  assert.ok(events.some((e) => e.type === 'hit'), 'hit event fired');
  assert.equal(events.filter((e) => e.type === 'whiff').length, 0, 'zero whiff events on a clean hit');
});

test('whiff: a blocked strike emits block and ZERO whiff events', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  m.step(input({ light: true }), input({ down: true }));
  const events = collectEvents(m, blank(), input({ down: true }), 40);
  assert.ok(events.some((e) => e.type === 'block'), 'block event fired');
  assert.equal(events.filter((e) => e.type === 'whiff').length, 0, 'zero whiff events on a block');
});

test('whiff: a parried strike emits parry and ZERO whiff events', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  m.step(input({ light: true }), input({ dash: true }));
  const events = collectEvents(m, blank(), blank(), 40);
  assert.ok(events.some((e) => e.type === 'parry'), 'parry event fired');
  assert.equal(events.filter((e) => e.type === 'whiff').length, 0, 'zero whiff events on a parry');
});

test('whiff: a missed heavy emits one whiff; whiff builds a little meter', () => {
  const m = fightMatch({ p1x: 430, p2x: 900 });
  m.step(input({ heavy: true }), blank());
  const events = collectEvents(m, blank(), blank(), 45);
  assert.equal(events.filter((e) => e.type === 'whiff').length, 1);
  assert.ok(m.p1.meter > 0, 'whiffed attack built meter: ' + m.p1.meter);
});

test('whiff: P2-3 fires on the exact first recovery frame when missed', () => {
  const m = fightMatch({ p1x: 430, p2x: 900 });
  m.step(input({ heavy: true }), blank());
  const H = Engine.MOVES.heavy;
  // Step through startup + active frames. No whiff yet.
  for (let i = 0; i < H.startup + H.active - 1; i++) {
    const s = m.step(blank(), blank());
    assert.ok(!s.events.some((e) => e.type === 'whiff'),
      'no whiff during startup/active frame ' + (i + 1));
  }
  // The next step lands on moveFrame === startup + active (first recovery frame).
  const s = m.step(blank(), blank());
  assert.ok(m.p1.isAttackRecovery(), 'attacker is in recovery on this frame');
  assert.equal(m.p1.moveFrame, H.startup + H.active, 'moveFrame at active->recovery boundary');
  const whiffs = s.events.filter((e) => e.type === 'whiff');
  assert.equal(whiffs.length, 1, 'exactly one whiff on the first recovery frame');
  assert.equal(whiffs[0].move, 'heavy');
});

test('whiff: a connected throw emits throw and ZERO whiff events', () => {
  const m = fightMatch({ p1x: 430, p2x: 470 });
  m.step(input({ throw: true }), blank());
  const events = collectEvents(m, blank(), blank(), 30);
  assert.ok(events.some((e) => e.type === 'throw'), 'throw event fired');
  assert.equal(events.filter((e) => e.type === 'whiff').length, 0, 'zero whiff events on a connected throw');
});

test('whiff: a throw tech emits throwTech and ZERO whiff events', () => {
  const m = fightMatch({ p1x: 430, p2x: 470 });
  const s0 = m.step(input({ throw: true }), input({ throw: true }));
  const events = s0.events.concat(collectEvents(m, blank(), blank(), 30));
  assert.ok(events.some((e) => e.type === 'throwTech'), 'throwTech event fired');
  assert.equal(events.filter((e) => e.type === 'whiff').length, 0, 'zero whiff events on a throw tech');
});

// ============================================================= v4: throw
test('throw: beats crouch-block (unblockable command grab)', () => {
  const m = fightMatch({ p1x: 430, p2x: 470 });
  m.step(input({ throw: true }), input({ down: true }));
  const events = collectEvents(m, blank(), input({ down: true }), 25);
  assert.ok(events.some((e) => e.type === 'throw'), 'throw event fired');
  assert.ok(!events.some((e) => e.type === 'block'), 'no block event vs a throw');
  assert.equal(m.p2.health, 100 - Engine.MOVES.throw.damage);
});

test('throw: beats standing back-guard', () => {
  const m = fightMatch({ p1x: 430, p2x: 480 });
  m.step(input({ throw: true }), input({ right: true })); // p2 holds away = guard
  const events = collectEvents(m, blank(), input({ right: true }), 25);
  assert.ok(events.some((e) => e.type === 'throw'), 'throw connected through standing guard');
  assert.equal(m.p2.health, 100 - Engine.MOVES.throw.damage);
});

test('throw: beats parry stance (parry punish never triggers vs a throw)', () => {
  const m = fightMatch({ p1x: 430, p2x: 470 });
  m.step(input({ throw: true }), input({ dash: true })); // p2 parry-dashes
  const events = collectEvents(m, blank(), blank(), 25);
  assert.ok(!events.some((e) => e.type === 'parry'), 'no parry event against a throw');
  assert.ok(events.some((e) => e.type === 'throw'), 'parry-active dasher gets grabbed');
  assert.equal(m.p2.health, 100 - Engine.MOVES.throw.damage);
});

test('throw: whiffs on airborne opponents', () => {
  const m = fightMatch({ p1x: 430, p2x: 470 });
  m.p2.airborne = true; m.p2.y = 40; m.p2.state = Engine.STATE.JUMP;
  m.step(input({ throw: true }), blank());
  const events = collectEvents(m, blank(), blank(), 25);
  assert.ok(!events.some((e) => e.type === 'throw'), 'no throw contact vs airborne');
  assert.equal(m.p2.health, 100, 'no damage');
  assert.ok(events.some((e) => e.type === 'whiff' && e.move === 'throw'), 'throw whiff event fired');
});

test('throw: whiffs on late (post-parry) dash frames', () => {
  const m = fightMatch({ p1x: 430, p2x: 470 });
  m.step(blank(), input({ dash: true })); // p2 dashes on frame 0
  for (let i = 0; i < 6; i++) m.step(blank(), blank()); // dash frame 6
  m.step(input({ throw: true }), blank()); // p1 throws; p2 dash frame 7
  // p1's active frames (moveFrame 3-4) land on p2's dash frames 10-11,
  // past the 8-frame parry window: the late dash carries p2 out of the grab.
  const events = collectEvents(m, blank(), blank(), 25);
  assert.ok(!events.some((e) => e.type === 'throw'), 'late dash evades the grab');
  assert.equal(m.p2.health, 100);
  assert.ok(events.some((e) => e.type === 'whiff' && e.move === 'throw'), 'throw whiff event fired');
});

test('throw: both fighters throwing on the same frame tech cleanly', () => {
  const m = fightMatch({ p1x: 430, p2x: 470 });
  const s0 = m.step(input({ throw: true }), input({ throw: true }));
  const events = s0.events.concat(collectEvents(m, blank(), blank(), 25));
  assert.ok(events.some((e) => e.type === 'throwTech'), 'throwTech event fired');
  assert.ok(!events.some((e) => e.type === 'throw'), 'no throw damage on a tech');
  assert.equal(m.p1.health, 100);
  assert.equal(m.p2.health, 100);
  assert.notEqual(m.p1.state, Engine.STATE.ATTACK, 'both throws cancelled');
  assert.notEqual(m.p2.state, Engine.STATE.ATTACK, 'both throws cancelled');
});

// ============================================ v5: P0-1 true 6-frame tech window
// Adversarial probe: p1 (or p2) throws at close range; pass 1 discovers the
// exact grab-contact frame, pass 2 replays with the defender pressing Throw
// exactly `gap` frames AFTER contact. Returns the outcome plus live fighters.
function throwTechProbe(gap, opts) {
  opts = opts || {};
  const p1x = opts.p1x != null ? opts.p1x : 430;
  const p2x = opts.p2x != null ? opts.p2x : 470;
  const attackerIsP1 = opts.attackerIsP1 !== false;
  const startIn1 = attackerIsP1 ? input({ throw: true }) : blank();
  const startIn2 = attackerIsP1 ? blank() : input({ throw: true });
  // Pass 1: find the connect frame offset (frames after throw start).
  const m0 = fightMatch({ p1x, p2x });
  m0.step(startIn1, startIn2);
  let connectAt = -1;
  for (let i = 1; i <= 12; i++) {
    m0.step(blank(), blank());
    const holder = attackerIsP1 ? m0.p1 : m0.p2;
    if (holder.grabHold > 0) { connectAt = i; break; }
  }
  assert.ok(connectAt > 0, 'throw connected at close range');
  // Pass 2: replay with the defender pressing Throw at connectAt + gap.
  const m = fightMatch({ p1x, p2x });
  m.step(startIn1, startIn2);
  const atk = attackerIsP1 ? m.p1 : m.p2;
  const def = attackerIsP1 ? m.p2 : m.p1;
  const hp0 = def.health;
  let result = 'none';
  for (let i = 1; i <= connectAt + gap + 40; i++) {
    const press = i === connectAt + gap;
    const dIn = press ? input({ throw: true }) : blank();
    const s = attackerIsP1 ? m.step(blank(), dIn) : m.step(dIn, blank());
    if (s.events.some((e) => e.type === 'throwTech')) { result = 'tech'; break; }
    if (s.events.some((e) => e.type === 'throw')) { result = 'thrown'; break; }
  }
  return { result, m, atk, def, hp0, connectAt };
}

test('P0-1: defender pressing Throw at gaps 0,1,2,3,4,5 frames AFTER grab contact ALL tech', () => {
  for (let gap = 0; gap <= 5; gap++) {
    const r = throwTechProbe(gap);
    assert.equal(r.result, 'tech', 'gap ' + gap + ' frames after grab contact must tech');
    assert.equal(r.def.health, r.hp0, 'tech deals zero damage at gap ' + gap);
    assert.equal(r.atk.health, 100, 'attacker unharmed at gap ' + gap);
  }
});

test('P0-1: gap 6 and 7+ frames after contact is too late: the throw completes cleanly', () => {
  for (const gap of [6, 7, 9]) {
    const r = throwTechProbe(gap);
    assert.equal(r.result, 'thrown', 'gap ' + gap + ' frames after contact must NOT tech');
    assert.equal(r.def.health, r.hp0 - Engine.MOVES.throw.damage,
      'full throw damage when the window expires (gap ' + gap + ')');
  }
});

test('P0-1: tech window is symmetric when P2 is the attacker', () => {
  for (let gap = 0; gap <= 5; gap++) {
    const r = throwTechProbe(gap, { attackerIsP1: false });
    assert.equal(r.result, 'tech', 'mirrored gap ' + gap + ' must tech');
    assert.equal(r.def.health, r.hp0, 'mirrored tech deals zero damage at gap ' + gap);
  }
  assert.equal(throwTechProbe(7, { attackerIsP1: false }).result, 'thrown',
    'mirrored gap 7 must be thrown');
});

test('P0-1: grab lock freezes both fighters and deals no damage during the window', () => {
  const m = fightMatch({ p1x: 430, p2x: 470 });
  m.step(input({ throw: true }), blank());
  let guard = 0;
  while (m.p1.grabHold === 0 && guard++ < 10) m.step(blank(), blank());
  assert.ok(m.p1.grabHold > 0, 'grab lock armed on contact');
  assert.ok(m.p2.grabbed, 'defender flagged as grabbed');
  const x1 = m.p1.x, x2 = m.p2.x, hp2 = m.p2.health;
  for (let i = 0; i < 3; i++) m.step(blank(), blank());
  assert.equal(m.p2.health, hp2, 'no damage during the tech window');
  assert.equal(m.p1.x, x1, 'attacker frozen during grab lock');
  assert.equal(m.p2.x, x2, 'defender frozen during grab lock');
});

test('P0-1: a tech resets both to neutral, pushes them apart and rewards meter', () => {
  const r = throwTechProbe(3);
  assert.equal(r.result, 'tech');
  assert.equal(r.m.p1.state, Engine.STATE.IDLE, 'attacker reset to neutral');
  assert.equal(r.m.p2.state, Engine.STATE.IDLE, 'defender reset to neutral');
  assert.ok(r.m.p1.meter > 0 && r.m.p2.meter > 0, 'both fighters gain tech meter');
  const dist = Math.abs(r.m.p2.x - r.m.p1.x);
  assert.ok(dist >= Engine.FIGHTER_HALF_WIDTH * 2, 'mutual pushback separates fighters: ' + dist);
});

test('P0-1: an unteched throw completes with damage, hitstun, hitstop and Echo Meter', () => {
  const r = throwTechProbe(8);
  assert.equal(r.result, 'thrown');
  assert.equal(r.def.health, r.hp0 - Engine.MOVES.throw.damage);
  assert.equal(r.def.state, Engine.STATE.HITSTUN, 'defender in hitstun after completion');
  assert.ok(r.m.hitstopFrames > 0, 'impact hitstop armed on completion');
  assert.ok(r.atk.meter > 0, 'attacker gained Echo Meter');
  assert.ok(r.atk.totalDamageDealt >= Engine.MOVES.throw.damage, 'damage tracked');
});

test('P0-1: pre-contact tech still works (defender throws during attacker startup)', () => {
  const m = fightMatch({ p1x: 430, p2x: 470 });
  m.step(input({ throw: true }), blank()); // p1 throw starts
  m.step(blank(), blank());                 // startup frame 1
  const s2 = m.step(blank(), input({ throw: true })); // p2 throws during startup
  const events = s2.events.concat(collectEvents(m, blank(), blank(), 25));
  assert.ok(events.some((e) => e.type === 'throwTech'), 'startup tech still fires');
  assert.equal(m.p1.health, 100);
  assert.equal(m.p2.health, 100);
});

test('throw: tech within the window when the second throw starts', () => {
  const m = fightMatch({ p1x: 430, p2x: 470 });
  m.step(input({ throw: true }), blank()); // p1 throws on frame 0
  m.step(blank(), blank());                 // frame 1
  const s2 = m.step(blank(), input({ throw: true })); // p2 throws 2 frames later
  const events = s2.events.concat(collectEvents(m, blank(), blank(), 25));
  assert.ok(events.some((e) => e.type === 'throwTech'), 'tech fired inside the window');
  assert.equal(m.p1.health, 100);
  assert.equal(m.p2.health, 100);
});

// ======================================================= v4: Echo Surge special
test('special: costs exactly 50 meter and emits attack + special events', () => {
  const m = fightMatch({ p1x: 430, p2x: 900 });
  m.p1.meter = 60;
  const s = m.step(input({ special: true }), blank());
  assert.equal(m.p1.meter, 10, '50 meter deducted');
  assert.equal(m.p1.state, Engine.STATE.ATTACK);
  assert.equal(m.p1.move, 'special');
  assert.ok(s.events.some((e) => e.type === 'attack' && e.move === 'special'));
  assert.ok(s.events.some((e) => e.type === 'special'), 'special event fired');
});

test('special: cannot fire without 50 meter', () => {
  const m = fightMatch({ p1x: 430, p2x: 900 });
  m.p1.meter = 49;
  const s = m.step(input({ special: true }), blank());
  assert.equal(m.p1.state, Engine.STATE.IDLE, 'no attack without meter');
  assert.equal(m.p1.meter, 49, 'meter untouched');
  assert.ok(!s.events.some((e) => e.type === 'attack'));
});

test('special: clean hit deals 18 with big hitstop and a hit event', () => {
  const m = fightMatch({ p1x: 430, p2x: 500 });
  m.p1.meter = 100;
  m.step(input({ special: true }), blank());
  const { snap } = stepUntil(m, blank(), blank(), (s) => s.p2.health < 100, 30);
  assert.equal(snap.p2.health, 100 - Engine.MOVES.special.damage);
  assert.equal(snap.hitstopFrames, Engine.HITSTOP_SPECIAL, 'big impact hitstop');
  assert.ok(snap.events.some((e) => e.type === 'hit' && e.move === 'special'));
});

test('special: low strike beats standing guard but crouch-block stops it (chip 4)', () => {
  // standing guard loses
  const m1 = fightMatch({ p1x: 430, p2x: 480 });
  m1.p1.meter = 100;
  m1.step(input({ special: true }), input({ right: true }));
  const r1 = stepUntil(m1, blank(), input({ right: true }), (s) =>
    s.events.some((e) => e.type === 'hit' || e.type === 'block'), 30);
  assert.ok(r1.snap.events.some((e) => e.type === 'hit'), 'special blows through standing guard');

  // crouch-block stops it with chip
  const m2 = fightMatch({ p1x: 430, p2x: 480 });
  m2.p1.meter = 100;
  m2.step(input({ special: true }), input({ down: true }));
  const r2 = stepUntil(m2, blank(), input({ down: true }), (s) =>
    s.events.some((e) => e.type === 'hit' || e.type === 'block'), 30);
  assert.ok(r2.snap.events.some((e) => e.type === 'block'), 'crouch-block stops the special');
  assert.equal(r2.snap.p2.health, 100 - Engine.MOVES.special.chip);
});

test('special: lunges forward during startup (moveForward drift)', () => {
  const m = fightMatch({ p1x: 430, p2x: 900 });
  m.p1.meter = 100;
  const x0 = m.p1.x;
  m.step(input({ special: true }), blank());
  for (let i = 0; i < Engine.MOVES.special.startup; i++) m.step(blank(), blank());
  assert.ok(m.p1.x - x0 > Engine.MOVES.light.moveForward * Engine.MOVES.light.startup,
    'special lunges farther than a light strike: ' + (m.p1.x - x0).toFixed(1));
});

// ============================================================ v4: Echo Meter
test('meter: builds from hits, blocks and parries; capped at 100', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  assert.equal(m.p1.meter, 0);
  m.step(input({ light: true }), blank());
  stepUntil(m, blank(), blank(), (s) => s.p2.health < 100, 20);
  assert.ok(m.p1.meter >= 6, 'attacker gained meter on hit: ' + m.p1.meter);
  assert.ok(m.p2.meter >= 3, 'defender gained meter when hit: ' + m.p2.meter);

  const m2 = fightMatch({ p1x: 430, p2x: 490 });
  m2.step(input({ light: true }), input({ down: true }));
  stepUntil(m2, blank(), input({ down: true }), (s) => s.events.some((e) => e.type === 'block'), 20);
  assert.ok(m2.p2.meter >= 5, 'blocker gained meter: ' + m2.p2.meter);

  const m3 = fightMatch({ p1x: 430, p2x: 490 });
  m3.step(input({ light: true }), input({ dash: true }));
  stepUntil(m3, blank(), blank(), (s) => s.events.some((e) => e.type === 'parry'), 20);
  assert.ok(m3.p2.meter >= 15, 'parry reward: ' + m3.p2.meter);

  m3.p2.meter = 99;
  m3.step(input({ light: true }), input({ dash: true }));
  stepUntil(m3, blank(), blank(), (s) => s.events.some((e) => e.type === 'parry'), 20);
  assert.ok(m3.p2.meter <= 100, 'meter capped at 100: ' + m3.p2.meter);
});

test('meter: resets between rounds', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  m.p1.meter = 80;
  m.p2.health = 6;
  m.step(input({ light: true }), blank());
  stepUntil(m, blank(), blank(), (s) => s.phase === 'roundEnd', 30);
  assert.ok(m.nextRound());
  assert.equal(m.p1.meter, 0, 'meter reset for the new round');
});

test('meter: snapshot exposes meter for the HUD', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  m.p1.meter = 42;
  const s = m.snapshot();
  assert.equal(s.p1.meter, 42);
  assert.equal(s.p2.meter, 0);
});

// ===================================================== v4: combo damage scaling
test('combo scaling: exact curve 1.0, 0.85, 0.72, 0.60, min 0.50', () => {
  assert.deepEqual(Engine.COMBO_SCALING, [1.0, 0.85, 0.72, 0.60, 0.50]);
  const m = fightMatch({ p1x: 430, p2x: 490 });
  const scales = [];
  for (let n = 0; n < 7; n++) {
    m.p1.comboCount = n;
    scales.push(m.comboScale(m.p1));
  }
  assert.deepEqual(scales, [1.0, 0.85, 0.72, 0.60, 0.50, 0.50, 0.50], 'min 0.50 beyond the 5th hit');
});

test('combo scaling: second consecutive hit deals scaled damage and emits combo event', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  m.step(input({ light: true }), blank());
  stepUntil(m, blank(), blank(), (s) => s.p2.health < 100, 20);
  const afterFirst = m.p2.health;
  assert.equal(afterFirst, 94, 'first hit full damage (6)');
  assert.equal(m.p1.comboCount, 1);
  // Set up a true combo: defender still stunned and in range, no hitstop.
  m.hitstopFrames = 0;
  m.p2.state = Engine.STATE.HITSTUN;
  m.p2.stunFrames = 60;
  m.p2.vx = 0;
  m.p2.x = m.p1.x + 50;
  m.p1.state = Engine.STATE.IDLE;
  m.p1.move = null; m.p1.moveFrame = 0;
  m.step(input({ light: true }), blank());
  const events = collectEvents(m, blank(), blank(), 20);
  assert.ok(events.some((e) => e.type === 'hit'), 'second hit landed');
  assert.ok(events.some((e) => e.type === 'combo' && e.count === 2), 'combo event with count 2');
  const secondDmg = afterFirst - m.p2.health;
  assert.equal(secondDmg, Math.round(Engine.MOVES.light.damage * 0.85), 'second hit scaled 0.85: ' + secondDmg);
});

test('combo scaling: combo drops when the defender recovers or blocks', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  m.step(input({ light: true }), blank());
  stepUntil(m, blank(), blank(), (s) => s.p2.health < 100, 20);
  assert.equal(m.p1.comboCount, 1);
  // run out the hitstun: defender recovers -> attacker combo resets
  collectEvents(m, blank(), blank(), 40);
  assert.equal(m.p1.comboCount, 0, 'combo dropped after defender recovered');

  const m2 = fightMatch({ p1x: 430, p2x: 490 });
  m2.p1.comboCount = 3;
  m2.step(input({ light: true }), input({ down: true }));
  stepUntil(m2, blank(), input({ down: true }), (s) => s.events.some((e) => e.type === 'block'), 20);
  assert.equal(m2.p1.comboCount, 0, 'blocked strike drops the combo');
});

// ======================================================== v4: counter hits
test('counter: hitting an attacking opponent emits a counter event', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  // p2 starts a heavy (long startup); p1 lights into the startup
  m.step(blank(), input({ heavy: true }));
  m.step(input({ light: true }), blank());
  const events = collectEvents(m, blank(), blank(), 20);
  assert.ok(events.some((e) => e.type === 'hit'), 'counter hit landed');
  assert.ok(events.some((e) => e.type === 'counter'), 'counter event fired');
  const hit = events.find((e) => e.type === 'hit');
  assert.equal(hit.counter, true, 'hit event flagged as counter');
});

test('counter: hitting a non-attacking opponent is not a counter', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  m.step(input({ light: true }), blank());
  const events = collectEvents(m, blank(), blank(), 20);
  assert.ok(events.some((e) => e.type === 'hit'));
  assert.ok(!events.some((e) => e.type === 'counter'), 'no counter event vs idle opponent');
});

// ===================================================== v4: determinism with new moves
test('determinism: throw/special/meter/combo sequences are bit-identical across runs', () => {
  function run() {
    const m = fightMatch({ p1x: 430, p2x: 490, seed: 42 });
    m.p1.meter = 100; m.p2.meter = 100;
    const log = [];
    const script = [
      input({ special: true }), input({ throw: true }), input({ light: true }),
      input({ heavy: true }), input({ light: true }), input({ throw: true })
    ];
    for (let i = 0; i < 120; i++) {
      const in1 = script[i % script.length];
      const in2 = i % 17 === 0 ? input({ down: true }) : (i % 23 === 0 ? input({ throw: true }) : blank());
      const s = m.step(in1, in2);
      log.push(JSON.stringify([s.p1.x, s.p1.health, s.p1.meter, s.p1.comboCount,
        s.p2.x, s.p2.health, s.p2.meter, s.p2.state, s.hitstopFrames]));
    }
    return log.join('|');
  }
  assert.equal(run(), run(), 'full v4 move set is deterministic');
});
