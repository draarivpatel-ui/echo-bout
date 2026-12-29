'use strict';
/* v7 tests: deterministic KO slow-motion finish (18f, 1/3 speed, reduced-motion
 * bypass, clean reset), post-match habit breakdown math parity, match stats
 * tracking, SW cache scope (v15), and copy share summary hygiene.
 * Run with: node --test tests/ */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Engine = require('../src/engine.js');
const EchoAI = require('../src/echo_ai.js');

const ROOT = path.join(__dirname, '..');
function read(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }

function blank() {
  return { left: false, right: false, up: false, down: false, light: false, heavy: false, dash: false, throw: false, special: false };
}
function input(over) { return Object.assign(blank(), over); }

function fightMatch(opts) {
  const m = new Engine.Match(opts);
  for (let i = 0; i < Engine.ROUND_INTRO_FRAMES; i++) m.step(blank(), blank());
  assert.equal(m.phase, 'fight', 'intro should complete');
  return m;
}

function stepUntil(m, in1, in2, pred, maxFrames) {
  for (let i = 0; i < maxFrames; i++) {
    const snap = m.step(typeof in1 === 'function' ? in1(i) : in1, typeof in2 === 'function' ? in2(i) : in2);
    if (pred(snap)) return { snap, frames: i + 1 };
  }
  return { snap: m.snapshot(), frames: maxFrames };
}

// ================================================ v7: KO slow-mo constants
test('v7: KO_SLOWMO_FRAMES is 18 (0.3s at 60fps) and KO_SLOWMO_SCALE is 3', () => {
  assert.equal(Engine.KO_SLOWMO_FRAMES, 18, 'KO slow-mo lasts 18 frames');
  assert.equal(Engine.KO_SLOWMO_SCALE, 3, 'physics runs at 1/3 speed');
});

test('v7: engine exports KO_SLOWMO_FRAMES and KO_SLOWMO_SCALE', () => {
  assert.ok(typeof Engine.KO_SLOWMO_FRAMES === 'number', 'KO_SLOWMO_FRAMES exported');
  assert.ok(typeof Engine.KO_SLOWMO_SCALE === 'number', 'KO_SLOWMO_SCALE exported');
});

// =========================================== v7: KO slow-mo trigger + duration
test('v7: round-winning KO triggers koSlowmo phase instead of immediate roundEnd', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  m.p2.health = 6;
  m.step(input({ light: true }), blank());
  // Step until the KO lands and phase transitions.
  const { snap } = stepUntil(m, blank(), blank(), (s) => s.phase !== 'fight', 30);
  assert.equal(snap.phase, 'koSlowmo', 'phase is koSlowmo after KO (not roundEnd)');
  assert.equal(snap.koSlowmoActive, true, 'koSlowmoActive is true');
  assert.ok(snap.koSlowmoFrames > 0, 'koSlowmoFrames remaining > 0');
  assert.ok(snap.koFlashFrames > 0, 'koFlashFrames remaining > 0');
});

test('v7: koSlowmo phase lasts exactly KO_SLOWMO_FRAMES (18) frames before roundEnd', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  m.p2.health = 6;
  m.step(input({ light: true }), blank());
  // Advance to koSlowmo phase.
  stepUntil(m, blank(), blank(), (s) => s.phase === 'koSlowmo', 30);
  assert.equal(m.phase, 'koSlowmo');
  const startFrames = m.koSlowmoFrames;
  assert.equal(startFrames, Engine.KO_SLOWMO_FRAMES, 'starts at 18 frames');
  // Step through the slow-mo and count frames until roundEnd.
  let slowmoFrameCount = 0;
  let snap = m.snapshot();
  while (snap.phase === 'koSlowmo' && slowmoFrameCount < 30) {
    snap = m.step(blank(), blank());
    slowmoFrameCount++;
  }
  assert.equal(snap.phase, 'roundEnd', 'transitions to roundEnd after slow-mo');
  assert.equal(slowmoFrameCount, Engine.KO_SLOWMO_FRAMES, 'exactly 18 slow-mo frames elapsed');
});

test('v7: koSlowmoFrames decrements by exactly 1 per frame during slow-mo', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  m.p2.health = 6;
  m.step(input({ light: true }), blank());
  stepUntil(m, blank(), blank(), (s) => s.phase === 'koSlowmo', 30);
  let prev = m.koSlowmoFrames;
  for (let i = 0; i < Engine.KO_SLOWMO_FRAMES; i++) {
    const s = m.step(blank(), blank());
    if (s.phase === 'koSlowmo') {
      assert.equal(s.koSlowmoFrames, prev - 1, 'decrements by 1 on frame ' + i);
      prev = s.koSlowmoFrames;
    }
  }
});

test('v7: KO slow-mo physics runs at 1/3 speed (velocity scaled by KO_SLOWMO_SCALE)', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  m.p2.health = 6;
  m.step(input({ light: true }), blank());
  stepUntil(m, blank(), blank(), (s) => s.phase === 'koSlowmo', 30);
  // The KO'd fighter has vx and vy from the knockback. During slow-mo,
  // position deltas should be ~1/3 of what full-speed physics would produce.
  const snap1 = m.snapshot();
  const p2xBefore = snap1.p2.x;
  const p2yBefore = snap1.p2.y;
  const snap2 = m.step(blank(), blank());
  const dxSlow = Math.abs(snap2.p2.x - p2xBefore);
  const dySlow = Math.abs(snap2.p2.y - p2yBefore);
  // Compare against a non-slowmo match at the same state for reference.
  // The KO knockback sets vx = facing * 5, vy = 6. At full speed, dx would
  // be ~5 and dy would be ~6 - 0.9 = ~5.1. At 1/3 speed: dx ~1.67, dy ~1.7.
  assert.ok(dxSlow < 2.5, 'x movement is slowed (dx=' + dxSlow.toFixed(3) + ', expected ~1.67)');
  assert.ok(dxSlow > 0.5, 'x movement is non-zero (dx=' + dxSlow.toFixed(3) + ')');
});

test('v7: KO slow-mo is deterministic across identical runs (zero Math.random)', () => {
  function run() {
    const m = fightMatch({ p1x: 430, p2x: 490, seed: 42 });
    m.p2.health = 6;
    m.step(input({ light: true }), blank());
    stepUntil(m, blank(), blank(), (s) => s.phase === 'koSlowmo', 30);
    const log = [];
    for (let i = 0; i < Engine.KO_SLOWMO_FRAMES + 2; i++) {
      const s = m.step(blank(), blank());
      log.push(s.phase + ':' + s.koSlowmoFrames + ':' + s.p2.x.toFixed(4) + ':' + s.p2.y.toFixed(4));
    }
    return log.join('|');
  }
  assert.equal(run(), run(), 'KO slow-mo sequence is bit-identical across runs');
});

// ================================== v7: KO slow-mo reduced-motion bypass
test('v7: reducedMotion bypasses KO slow-mo (round ends immediately)', () => {
  const m = fightMatch({ p1x: 430, p2x: 490, reducedMotion: true });
  m.p2.health = 6;
  m.step(input({ light: true }), blank());
  const { snap } = stepUntil(m, blank(), blank(), (s) => s.phase !== 'fight', 30);
  assert.equal(snap.phase, 'roundEnd', 'goes directly to roundEnd (no koSlowmo)');
  assert.equal(snap.koSlowmoActive, false, 'koSlowmoActive is false');
  assert.equal(snap.koSlowmoFrames, 0, 'koSlowmoFrames is 0');
  assert.equal(snap.winner, 1, 'winner is still correct');
});

test('v7: reducedMotion match still emits ko event and sets KO state', () => {
  const m = fightMatch({ p1x: 430, p2x: 490, reducedMotion: true });
  m.p2.health = 6;
  m.step(input({ light: true }), blank());
  let koEventSeen = false;
  for (let i = 0; i < 30; i++) {
    const s = m.step(blank(), blank());
    if (s.events.some((e) => e.type === 'ko')) koEventSeen = true;
    if (s.phase === 'roundEnd') break;
  }
  assert.ok(koEventSeen, 'ko event fired even with reducedMotion');
  assert.equal(m.p2.state, Engine.STATE.KO, 'KO state still set');
});

test('v7: reducedMotion can be toggled on an active match', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  assert.equal(m.reducedMotion, false, 'starts with reducedMotion false');
  m.reducedMotion = true;
  m.p2.health = 6;
  m.step(input({ light: true }), blank());
  const { snap } = stepUntil(m, blank(), blank(), (s) => s.phase !== 'fight', 30);
  assert.equal(snap.phase, 'roundEnd', 'bypasses slow-mo after toggle');
});

// ================================== v7: KO slow-mo clean reset on nextRound
test('v7: nextRound cleanly resets all KO slow-mo state', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  m.p2.health = 6;
  m.step(input({ light: true }), blank());
  // Step through slow-mo to roundEnd.
  stepUntil(m, blank(), blank(), (s) => s.phase === 'roundEnd', 60);
  assert.equal(m.phase, 'roundEnd');
  // Verify slow-mo state is present before reset.
  assert.ok(m.koSlowmoFrames === 0, 'koSlowmoFrames already 0 after slow-mo completes');
  // Now advance to next round.
  assert.ok(m.nextRound(), 'nextRound succeeds');
  assert.equal(m.koSlowmoFrames, 0, 'koSlowmoFrames reset to 0');
  assert.equal(m.koFlashFrames, 0, 'koFlashFrames reset to 0');
  assert.equal(m.pendingRoundEnd, null, 'pendingRoundEnd reset to null');
  assert.equal(m.phase, 'intro', 'phase reset to intro');
});

test('v7: second round KO also triggers slow-mo (state fully reset between rounds)', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  // Round 1 KO.
  m.p2.health = 6;
  m.step(input({ light: true }), blank());
  stepUntil(m, blank(), blank(), (s) => s.phase === 'roundEnd', 60);
  m.nextRound();
  // Skip intro for round 2.
  for (let i = 0; i < Engine.ROUND_INTRO_FRAMES; i++) m.step(blank(), blank());
  assert.equal(m.phase, 'fight');
  // Round 2 KO.
  m.p1.x = 430; m.p2.x = 490; m.p2.health = 6;
  m.step(input({ light: true }), blank());
  const { snap } = stepUntil(m, blank(), blank(), (s) => s.phase !== 'fight', 30);
  assert.equal(snap.phase, 'koSlowmo', 'round 2 KO also triggers slow-mo');
  assert.equal(snap.koSlowmoFrames, Engine.KO_SLOWMO_FRAMES, 'full 18 frames again');
});

// ================================== v7: timeout does NOT trigger slow-mo
test('v7: timeout round end does NOT trigger KO slow-mo', () => {
  const m = fightMatch({});
  m.p1.health = 40;
  const { snap } = stepUntil(m, blank(), blank(), (s) => s.phase !== 'fight', Engine.ROUND_TIME_FRAMES + 10);
  assert.equal(snap.phase, 'roundEnd', 'timeout goes directly to roundEnd');
  assert.equal(snap.koSlowmoActive, false, 'no slow-mo on timeout');
});

// ================================== v7: match stats tracking
test('v7: stats track clean hits landed by each fighter', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  m.step(input({ light: true }), blank());
  stepUntil(m, blank(), blank(), (s) => s.p2.health < 100, 20);
  const snap = m.snapshot();
  assert.equal(snap.stats.p1Hits, 1, 'P1 landed 1 hit');
  assert.equal(snap.stats.p2Hits, 0, 'P2 landed 0 hits');
});

test('v7: stats track parries', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  m.step(input({ light: true }), input({ dash: true }));
  stepUntil(m, blank(), blank(), (s) => s.events.some((e) => e.type === 'parry'), 20);
  const snap = m.snapshot();
  assert.equal(snap.stats.p2Parries, 1, 'P2 parried once');
  assert.equal(snap.stats.p1Parries, 0, 'P1 did not parry');
});

test('v7: stats track blocks', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  m.step(input({ light: true }), input({ down: true }));
  stepUntil(m, blank(), input({ down: true }), (s) => s.events.some((e) => e.type === 'block'), 20);
  const snap = m.snapshot();
  assert.equal(snap.stats.p2Blocks, 1, 'P2 blocked once');
});

test('v7: stats track Echo Surges landed', () => {
  const m = fightMatch({ p1x: 430, p2x: 500 });
  m.p1.meter = 100;
  m.step(input({ special: true }), blank());
  stepUntil(m, blank(), blank(), (s) => s.p2.health < 100, 30);
  const snap = m.snapshot();
  assert.equal(snap.stats.p1Surges, 1, 'P1 landed 1 Echo Surge');
  assert.equal(snap.stats.p1Hits, 1, 'P1 landed 1 hit (the surge)');
});

test('v7: stats track completed throws', () => {
  const m = fightMatch({ p1x: 430, p2x: 470 });
  m.step(input({ throw: true }), blank());
  // Step through the grab lock (6 frames) + throw completion.
  stepUntil(m, blank(), blank(), (s) => s.p2.health < 100, 30);
  const snap = m.snapshot();
  assert.equal(snap.stats.p1Throws, 1, 'P1 completed 1 throw');
});

test('v7: stats accumulate across rounds within a match', () => {
  const m = new Engine.Match({ roundsToWin: 99, seed: 1000 });
  // Round 1: P1 lands a hit.
  for (let i = 0; i < Engine.ROUND_INTRO_FRAMES; i++) m.step(blank(), blank());
  m.p1.x = 430; m.p2.x = 490;
  m.step(input({ light: true }), blank());
  stepUntil(m, blank(), blank(), (s) => s.p2.health < 100, 20);
  assert.equal(m.stats.p1Hits, 1, 'round 1: 1 hit');
  // Wait for P1 to return to idle, then force KO.
  stepUntil(m, blank(), blank(), (s) => s.p1.state === 'idle', 30);
  m.p1.x = 430; m.p2.x = 490; m.p2.health = 1;
  m.step(input({ light: true }), blank());
  stepUntil(m, blank(), blank(), (s) => s.phase === 'roundEnd', 60);
  assert.equal(m.phase, 'roundEnd', 'round 1 ended');
  m.nextRound();
  // Round 2: P1 lands another hit.
  for (let i = 0; i < Engine.ROUND_INTRO_FRAMES; i++) m.step(blank(), blank());
  assert.equal(m.phase, 'fight', 'round 2 fight phase');
  m.p1.x = 430; m.p2.x = 490;
  m.step(input({ light: true }), blank());
  stepUntil(m, blank(), blank(), (s) => s.p2.health < 100, 20);
  assert.equal(m.stats.p1Hits, 3, 'round 2: 3 total hits (R1: 2 including KO blow, R2: 1)');
});

test('v7: snapshot exposes stats object with all fields', () => {
  const m = fightMatch({});
  const snap = m.snapshot();
  assert.ok(snap.stats, 'stats present in snapshot');
  for (const key of ['p1Hits', 'p2Hits', 'p1Parries', 'p2Parries',
    'p1Throws', 'p2Throws', 'p1Techs', 'p2Techs',
    'p1Surges', 'p2Surges', 'p1Blocks', 'p2Blocks']) {
    assert.ok(typeof snap.stats[key] === 'number', 'stats.' + key + ' is a number');
  }
});

test('v7: snapshot exposes matchSeed', () => {
  const m = new Engine.Match({ seed: 12345 });
  const snap = m.snapshot();
  assert.equal(snap.matchSeed, 12345, 'matchSeed exposed in snapshot');
});

// ================================== v7: post-match breakdown math parity
test('v7: postMatchBreakdown returns exactly 3 non-empty lines', () => {
  const stats = { p1Hits: 10, p2Hits: 5, p1Parries: 2, p2Parries: 1,
    p1Throws: 3, p2Throws: 1, p1Techs: 1, p2Techs: 0,
    p1Surges: 2, p2Surges: 0, p1Blocks: 4, p2Blocks: 6 };
  const profile = { lightRatio: 0.5, heavyRatio: 0.3, throwRatio: 0.1, specialRatio: 0.1,
    jumpRatio: 0.05, blockRatio: 0.1, dashJabRatio: 0.4, jumpInRatio: 0.2,
    attackCadence: 1.5, aggression: 0.7, favoriteRange: 60 };
  const lines = EchoAI.postMatchBreakdown(stats, profile, { 1: 2, 2: 1 }, 1);
  assert.equal(lines.length, 3, 'exactly 3 lines');
  for (const line of lines) {
    assert.equal(typeof line, 'string', 'each line is a string');
    assert.ok(line.length > 0, 'each line is non-empty');
  }
});

test('v7: postMatchBreakdown line 1 shows exact measured stats', () => {
  const stats = { p1Hits: 12, p2Hits: 3, p1Parries: 2, p2Parries: 0,
    p1Throws: 4, p2Throws: 1, p1Techs: 2, p2Techs: 1,
    p1Surges: 3, p2Surges: 0, p1Blocks: 5, p2Blocks: 8 };
  const lines = EchoAI.postMatchBreakdown(stats, null, { 1: 2, 2: 0 }, 1);
  assert.ok(lines[0].indexOf('Strikes 12') !== -1, 'shows Strikes 12: ' + lines[0]);
  assert.ok(lines[0].indexOf('Parries 2') !== -1, 'shows Parries 2: ' + lines[0]);
  assert.ok(lines[0].indexOf('Throws 4') !== -1, 'shows Throws 4: ' + lines[0]);
  assert.ok(lines[0].indexOf('2 tech') !== -1, 'shows 2 tech: ' + lines[0]);
  assert.ok(lines[0].indexOf('Surges 3') !== -1, 'shows Surges 3: ' + lines[0]);
  assert.ok(lines[0].indexOf('Blocks 5') !== -1, 'shows Blocks 5: ' + lines[0]);
});

test('v7: postMatchBreakdown line 2 names top habit and Echo counter', () => {
  const stats = { p1Hits: 5, p2Hits: 5, p1Parries: 0, p2Parries: 0,
    p1Throws: 0, p2Throws: 0, p1Techs: 0, p2Techs: 0,
    p1Surges: 0, p2Surges: 0, p1Blocks: 0, p2Blocks: 0 };
  const profile = { lightRatio: 0.2, heavyRatio: 0.2, throwRatio: 0.1, specialRatio: 0,
    jumpRatio: 0, blockRatio: 0, dashJabRatio: 0.6, jumpInRatio: 0.1,
    attackCadence: 1, aggression: 0.5, favoriteRange: 60 };
  const lines = EchoAI.postMatchBreakdown(stats, profile, { 1: 1, 2: 1 }, 0);
  assert.ok(lines[1].indexOf('Dash-Jab') !== -1, 'names Dash-Jab: ' + lines[1]);
  assert.ok(lines[1].indexOf('60%') !== -1, 'shows 60%: ' + lines[1]);
  assert.ok(lines[1].indexOf('parry') !== -1 || lines[1].indexOf('Parry') !== -1,
    'mentions parry counter: ' + lines[1]);
});

test('v7: postMatchBreakdown line 2 falls back to Balanced for featureless profiles', () => {
  const stats = { p1Hits: 1, p2Hits: 1, p1Parries: 0, p2Parries: 0,
    p1Throws: 0, p2Throws: 0, p1Techs: 0, p2Techs: 0,
    p1Surges: 0, p2Surges: 0, p1Blocks: 0, p2Blocks: 0 };
  const profile = { lightRatio: 0.01, heavyRatio: 0.01, throwRatio: 0, specialRatio: 0,
    jumpRatio: 0, blockRatio: 0.01, dashJabRatio: 0, jumpInRatio: 0,
    attackCadence: 0.1, aggression: 0.3, favoriteRange: 100 };
  const lines = EchoAI.postMatchBreakdown(stats, profile, { 1: 0, 2: 0 }, 0);
  assert.ok(lines[1].indexOf('Balanced') !== -1, 'shows Balanced: ' + lines[1]);
});

test('v7: postMatchBreakdown line 3 shows match result and score', () => {
  const stats = { p1Hits: 5, p2Hits: 3, p1Parries: 0, p2Parries: 0,
    p1Throws: 0, p2Throws: 0, p1Techs: 0, p2Techs: 0,
    p1Surges: 0, p2Surges: 0, p1Blocks: 0, p2Blocks: 0 };
  // Player wins.
  let lines = EchoAI.postMatchBreakdown(stats, null, { 1: 2, 2: 1 }, 1);
  assert.ok(lines[2].indexOf('You won') !== -1, 'shows You won: ' + lines[2]);
  assert.ok(lines[2].indexOf('2-1') !== -1, 'shows score 2-1: ' + lines[2]);
  // Echo wins.
  lines = EchoAI.postMatchBreakdown(stats, null, { 1: 0, 2: 2 }, 2);
  assert.ok(lines[2].indexOf('Echo won') !== -1, 'shows Echo won: ' + lines[2]);
  // Draw.
  lines = EchoAI.postMatchBreakdown(stats, null, { 1: 1, 2: 1 }, 0);
  assert.ok(lines[2].indexOf('Draw') !== -1, 'shows Draw: ' + lines[2]);
});

test('v7: postMatchBreakdown handles null stats gracefully', () => {
  const lines = EchoAI.postMatchBreakdown(null, null, null, null);
  assert.equal(lines.length, 3, 'still returns 3 lines');
  assert.ok(lines[0].length > 0, 'line 1 non-empty');
});

test('v7: postMatchBreakdown is deterministic for identical inputs', () => {
  const stats = { p1Hits: 8, p2Hits: 4, p1Parries: 1, p2Parries: 2,
    p1Throws: 2, p2Throws: 1, p1Techs: 0, p2Techs: 1,
    p1Surges: 1, p2Surges: 0, p1Blocks: 3, p2Blocks: 5 };
  const profile = { lightRatio: 0.4, heavyRatio: 0.3, throwRatio: 0.2, specialRatio: 0.1,
    jumpRatio: 0.06, blockRatio: 0.15, dashJabRatio: 0.35, jumpInRatio: 0.15,
    attackCadence: 1.2, aggression: 0.6, favoriteRange: 70 };
  const a = EchoAI.postMatchBreakdown(stats, profile, { 1: 2, 2: 0 }, 1);
  const b = EchoAI.postMatchBreakdown(stats, profile, { 1: 2, 2: 0 }, 1);
  assert.deepEqual(a, b, 'same inputs produce identical breakdown lines');
});

test('v7: postMatchBreakdown contains zero em/en dashes', () => {
  const stats = { p1Hits: 10, p2Hits: 5, p1Parries: 2, p2Parries: 1,
    p1Throws: 3, p2Throws: 1, p1Techs: 1, p2Techs: 0,
    p1Surges: 2, p2Surges: 0, p1Blocks: 4, p2Blocks: 6 };
  const profile = { lightRatio: 0.5, heavyRatio: 0.3, throwRatio: 0.1, specialRatio: 0.1,
    jumpRatio: 0.05, blockRatio: 0.1, dashJabRatio: 0.4, jumpInRatio: 0.2,
    attackCadence: 1.5, aggression: 0.7, favoriteRange: 60 };
  const lines = EchoAI.postMatchBreakdown(stats, profile, { 1: 2, 2: 1 }, 1);
  for (const line of lines) {
    assert.ok(!line.includes('\u2014'), 'no em dash in: ' + line);
    assert.ok(!line.includes('\u2013'), 'no en dash in: ' + line);
  }
});

test('v7: echo_ai.js exports postMatchBreakdown', () => {
  assert.ok(typeof EchoAI.postMatchBreakdown === 'function', 'postMatchBreakdown exported');
});

// ================================== v7: post-match breakdown matches live engine stats
test('v7: postMatchBreakdown math parity with live engine stats from a real bout', () => {
  // Run a real deterministic bout and verify the breakdown reflects the
  // actual engine stats.
  const m = new Engine.Match({ roundsToWin: 99, seed: 1000 });
  const ai1 = new EchoAI.SparringAI(111);
  const ai2 = new EchoAI.SparringAI(222);
  let steps = 0;
  while (m.phase !== 'matchEnd' && steps < 30000) {
    if (m.phase === 'roundEnd') { m.nextRound(); continue; }
    m.step(ai1.step(m.p1, m.p2), ai2.step(m.p2, m.p1));
    steps++;
  }
  assert.equal(m.phase, 'matchEnd', 'bout reached matchEnd');
  const snap = m.snapshot();
  const lines = EchoAI.postMatchBreakdown(snap.stats, null, snap.wins, snap.matchWinner);
  assert.equal(lines.length, 3);
  // Line 1 must contain the actual hit count from the engine.
  const hitsStr = 'Strikes ' + snap.stats.p1Hits;
  assert.ok(lines[0].indexOf(hitsStr) !== -1,
    'line 1 reflects engine stats: expected "' + hitsStr + '" in "' + lines[0] + '"');
});

// ================================== v7: SW cache scope (version bumped each release)
test('v7: SW cache name is echo-bout-v21', () => {
  const sw = read('sw.js');
  assert.ok(/'echo-bout-v21'/.test(sw), 'cache name is echo-bout-v21');
  assert.ok(!/'echo-bout-v16'/.test(sw), 'old v16 cache name gone');
  assert.ok(!/'echo-bout-v15'/.test(sw), 'old v15 cache name gone');
  assert.ok(!/'echo-bout-v11'/.test(sw), 'old v11 cache name gone');
  assert.ok(!/'echo-bout-v9'/.test(sw), 'old v9 cache name gone');
  assert.ok(!/'echo-bout-v8'/.test(sw), 'old v8 cache name gone');
  assert.ok(!/'echo-bout-v7'/.test(sw), 'old v7 cache name gone');
});

test('v7: SW cache pruning is strictly prefix-scoped to echo-bout-', () => {
  const sw = read('sw.js');
  assert.ok(/k\.indexOf\('echo-bout-'\)\s*===\s*0/.test(sw),
    'pruning checks echo-bout- prefix');
  assert.ok(/k\s*!==\s*CACHE/.test(sw), 'pruning skips current cache');
});

test('v7: SW fetch uses ignoreSearch: true', () => {
  const sw = read('sw.js');
  assert.ok(/ignoreSearch:\s*true/.test(sw), 'ignoreSearch: true present');
});

test('v7: SW calls event.waitUntil synchronously during fetch dispatch', () => {
  const sw = read('sw.js');
  const fetchHandler = sw.match(/self\.addEventListener\('fetch',\s*function\s*\(event\)\s*\{([\s\S]*?)\n\}\);/);
  assert.ok(fetchHandler, 'fetch handler found');
  const body = fetchHandler[1];
  // event.waitUntil must appear as a direct top-level statement in the
  // handler body (synchronous during fetch dispatch), not nested inside
  // a .then() callback. Verify it exists and is called with responsePromise.
  assert.ok(/event\.waitUntil\(/.test(body), 'event.waitUntil called in fetch handler');
  assert.ok(/event\.waitUntil\(responsePromise/.test(body),
    'waitUntil called synchronously with responsePromise (not inside .then)');
  assert.ok(/event\.respondWith\(responsePromise\)/.test(body),
    'respondWith called with responsePromise');
});

// ================================== v7: app.js wiring
test('v7: app.js defines updatePostMatchCard and copyShareSummary', () => {
  const appSrc = read('src/app.js');
  assert.ok(/App\.prototype\.updatePostMatchCard\s*=\s*function/.test(appSrc), 'updatePostMatchCard defined');
  assert.ok(/App\.prototype\.copyShareSummary\s*=\s*function/.test(appSrc), 'copyShareSummary defined');
  assert.ok(/App\.prototype\.buildShareSummary\s*=\s*function/.test(appSrc), 'buildShareSummary defined');
});

test('v7: app.js calls EchoAI.postMatchBreakdown', () => {
  const appSrc = read('src/app.js');
  assert.ok(/EchoAI\.postMatchBreakdown/.test(appSrc), 'app.js calls EchoAI.postMatchBreakdown');
});

test('v7: app.js onMatchEnd calls updatePostMatchCard', () => {
  const appSrc = read('src/app.js');
  const m = appSrc.match(/App\.prototype\.onMatchEnd\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'onMatchEnd body found');
  assert.ok(/updatePostMatchCard\(\)/.test(m[1]), 'onMatchEnd calls updatePostMatchCard');
});

test('v7: app.js passes reducedMotion to Match constructor', () => {
  const appSrc = read('src/app.js');
  assert.ok(/reducedMotion:\s*this\.renderer\.reducedMotion/.test(appSrc),
    'Match constructor receives reducedMotion flag');
});

test('v7: app.js propagates reduced-motion changes to active match', () => {
  const appSrc = read('src/app.js');
  assert.ok(/app\.match\.reducedMotion\s*=/.test(appSrc),
    'applyMotionPref sets app.match.reducedMotion');
});

test('v7: app.js exposes post-match test hooks', () => {
  const appSrc = read('src/app.js');
  assert.ok(/getPostMatchLines/.test(appSrc), 'getPostMatchLines hook');
  assert.ok(/getMatchSeed/.test(appSrc), 'getMatchSeed hook');
  assert.ok(/buildShareSummary/.test(appSrc), 'buildShareSummary hook');
  assert.ok(/copyShareSummary/.test(appSrc), 'copyShareSummary hook');
});

test('v7: app.js wires btn-copy-share via addEventListener', () => {
  const appSrc = read('src/app.js');
  assert.ok(/on\('btn-copy-share'/.test(appSrc), 'btn-copy-share wired via addEventListener');
});

test('v7: copyShareSummary uses textContent (zero innerHTML)', () => {
  const appSrc = read('src/app.js');
  const m = appSrc.match(/App\.prototype\.copyShareSummary\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'copyShareSummary body found');
  assert.ok(!/innerHTML/.test(m[1]), 'copyShareSummary uses zero innerHTML');
  assert.ok(/textContent/.test(m[1]), 'copyShareSummary uses textContent');
});

test('v7: updatePostMatchCard uses textContent (zero innerHTML)', () => {
  const appSrc = read('src/app.js');
  const m = appSrc.match(/App\.prototype\.updatePostMatchCard\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'updatePostMatchCard body found');
  assert.ok(!/innerHTML/.test(m[1]), 'updatePostMatchCard uses zero innerHTML');
  assert.ok(/textContent/.test(m[1]), 'updatePostMatchCard uses textContent');
});

// ================================== v7: index.html structure
test('v7: index.html has post-match card with 3 line elements', () => {
  const htmlSrc = read('index.html');
  assert.ok(/id="post-match-card"/.test(htmlSrc), 'post-match-card element exists');
  assert.ok(/id="post-match-line1"/.test(htmlSrc), 'line1 exists');
  assert.ok(/id="post-match-line2"/.test(htmlSrc), 'line2 exists');
  assert.ok(/id="post-match-line3"/.test(htmlSrc), 'line3 exists');
  assert.ok(/id="btn-copy-share"/.test(htmlSrc), 'copy share button exists');
});

test('v7: index.html has no inline onclick on the copy button', () => {
  const htmlSrc = read('index.html');
  assert.ok(!/onclick\s*=/i.test(htmlSrc), 'zero inline onclick in HTML');
});

// ================================== v7: styles.css
test('v7: styles.css defines the post-match card with dark backing', () => {
  const cssSrc = read('styles.css');
  assert.ok(/#post-match-card\s*\{/.test(cssSrc), 'post-match-card rule exists');
  assert.ok(/rgba\(12,\s*16,\s*26/.test(cssSrc), 'dark backing color present');
});

test('v7: styles.css defines .copied state with WCAG AA contrast', () => {
  const cssSrc = read('styles.css');
  const m = cssSrc.match(/#btn-copy-share\.copied\s*\{([^}]*)\}/);
  assert.ok(m, '.copied rule found');
  // #0b1026 text on #39e6ff background = ~10.4:1 (well above 4.5:1 AA).
  assert.ok(/#0b1026/.test(m[1]), 'copied state uses dark text #0b1026');
  assert.ok(/#39e6ff/.test(m[1]), 'copied state uses cyan background #39e6ff');
});

// ================================== v7: renderer KO flash
test('v7: renderer defines drawKoFlash method', () => {
  const rendererSrc = read('src/renderer.js');
  assert.ok(/Renderer\.prototype\.drawKoFlash\s*=\s*function/.test(rendererSrc),
    'drawKoFlash defined');
});

test('v7: renderer draw gates KO flash on koFlashFrames and !reducedMotion', () => {
  const rendererSrc = read('src/renderer.js');
  const drawBody = rendererSrc.match(/Renderer\.prototype\.draw\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(drawBody, 'draw body found');
  assert.ok(/koFlashFrames/.test(drawBody[1]), 'draw reads snap.koFlashFrames');
  assert.ok(/!this\.reducedMotion/.test(drawBody[1]), 'KO flash gated on !reducedMotion');
});

test('v7: renderer drawKoFlash uses Engine.KO_SLOWMO_FRAMES for progress', () => {
  const rendererSrc = read('src/renderer.js');
  const m = rendererSrc.match(/Renderer\.prototype\.drawKoFlash\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'drawKoFlash body found');
  assert.ok(/Engine\.KO_SLOWMO_FRAMES/.test(m[1]), 'uses Engine.KO_SLOWMO_FRAMES');
});

// ================================== v7: snapshot exposes KO slow-mo state
test('v7: snapshot exposes koSlowmoFrames, koFlashFrames, koSlowmoActive', () => {
  const m = fightMatch({});
  const snap = m.snapshot();
  assert.ok(typeof snap.koSlowmoFrames === 'number', 'koSlowmoFrames is a number');
  assert.ok(typeof snap.koFlashFrames === 'number', 'koFlashFrames is a number');
  assert.ok(typeof snap.koSlowmoActive === 'boolean', 'koSlowmoActive is a boolean');
  assert.equal(snap.koSlowmoFrames, 0, 'starts at 0 during fight');
  assert.equal(snap.koSlowmoActive, false, 'starts inactive during fight');
});

// ================================== v7: P2 review fixes (fresh review of v7)
test('v7: P2-1 KO slow-mo does not double-age hit-spark particles', () => {
  const m = fightMatch({ p1x: 430, p2x: 490, seed: 7 });
  m.p2.health = 6;
  m.step(input({ light: true }), blank());
  stepUntil(m, blank(), blank(), (s) => s.phase === 'koSlowmo', 30);
  assert.equal(m.phase, 'koSlowmo', 'KO triggered slow-mo');
  const burst = m.snapshot().particles;
  assert.ok(burst.length > 0, 'KO hit-spark burst alive at slow-mo start');
  const lives0 = burst.map((p) => p.life);
  // One slow-mo frame: no particle may age by more than 1 frame. The old
  // bug updated particles in step() AND again in stepKoSlowmo() (2 frames
  // of aging per tick instead of slow-mo).
  const s1 = m.step(blank(), blank());
  assert.equal(s1.phase, 'koSlowmo');
  assert.equal(s1.particles.length, burst.length, 'no particle expired on frame 1');
  for (let i = 0; i < s1.particles.length; i++) {
    const aged = lives0[i] - s1.particles[i].life;
    assert.ok(aged <= 1, 'particle ' + i + ' aged ' + aged + ' frames in one tick (max 1)');
  }
  // Full slow-mo: particles advance only on slow-mo sub-ticks (every
  // KO_SLOWMO_SCALE frames), so 18 frames age them exactly 18/3 = 6.
  let snap = s1;
  for (let i = 1; i < Engine.KO_SLOWMO_FRAMES; i++) snap = m.step(blank(), blank());
  assert.equal(snap.phase, 'roundEnd', 'slow-mo completed after 18 frames');
  const expectedAged = Engine.KO_SLOWMO_FRAMES / Engine.KO_SLOWMO_SCALE;
  assert.equal(snap.particles.length, burst.length, 'sub-tick throttle keeps the burst alive');
  for (let i = 0; i < snap.particles.length; i++) {
    assert.equal(lives0[i] - snap.particles[i].life, expectedAged,
      'particle ' + i + ' aged exactly ' + expectedAged + ' frames over the slow-mo');
  }
});

test('v7: P2-2 post-grab throw tech credits only the defender who teched', () => {
  // Pass 1: discover the grab-contact frame for a close-range P1 throw.
  const probe = fightMatch({ p1x: 430, p2x: 470 });
  probe.step(input({ throw: true }), blank());
  let connectAt = -1;
  for (let i = 1; i <= 12; i++) {
    probe.step(blank(), blank());
    if (probe.p1.grabHold > 0) { connectAt = i; break; }
  }
  assert.ok(connectAt > 0, 'throw connected and grab lock armed');
  // Pass 2: replay with P2 pressing Throw 3 frames after contact (inside
  // the post-grab tech lock, so the tech runs through stepGrabLock).
  const m = fightMatch({ p1x: 430, p2x: 470 });
  m.step(input({ throw: true }), blank());
  let teched = false;
  for (let i = 1; i <= connectAt + 3 + 10; i++) {
    const s = m.step(blank(), i === connectAt + 3 ? input({ throw: true }) : blank());
    if (s.events.some((e) => e.type === 'throwTech')) { teched = true; break; }
  }
  assert.ok(teched, 'P2 teched the post-grab throw');
  assert.equal(m.stats.p2Techs, 1, 'defender credited with exactly 1 tech');
  assert.equal(m.stats.p1Techs, 0, 'throw initiator NOT credited with a tech');
});

test('v7: P2-2 pre-contact throw tech credits only the responder', () => {
  const m = fightMatch({ p1x: 430, p2x: 470 });
  m.step(input({ throw: true }), blank()); // P1 initiates the throw
  let teched = false;
  for (let i = 1; i <= 10; i++) {
    // P2 answers with Throw on frame 2, inside P1's startup (tech gap).
    const s = m.step(blank(), i === 2 ? input({ throw: true }) : blank());
    if (s.events.some((e) => e.type === 'throwTech')) { teched = true; break; }
  }
  assert.ok(teched, 'P2 teched P1 throw during startup');
  assert.equal(m.stats.p2Techs, 1, 'responder credited with the tech');
  assert.equal(m.stats.p1Techs, 0, 'throw initiator NOT credited with a tech');
});

test('v7: P2-2 same-frame throw clash credits both fighters', () => {
  const m = fightMatch({ p1x: 430, p2x: 470 });
  // Both press Throw on the exact same frame: a true simultaneous clash.
  const s0 = m.step(input({ throw: true }), input({ throw: true }));
  assert.ok(s0.events.some((e) => e.type === 'throwTech'), 'same-frame clash teched');
  assert.equal(m.stats.p1Techs, 1, 'P1 credited on the simultaneous clash');
  assert.equal(m.stats.p2Techs, 1, 'P2 credited on the simultaneous clash');
});
