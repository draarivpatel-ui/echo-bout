'use strict';
/* v13.4 regression tests:
 * P1: anti-air heavy counter truly reachable (jumpRatio threshold lowered
 *     from unreachable 0.04 to reachable 0.02; physical max is ~0.029
 *     because jump airtime is 34 frames).
 * P2: throw-spam cheese closed (EchoGhost now techs from the post-grab
 *     lock even in HITSTUN, and the pre-emptive tech chance is raised).
 *
 * Behavioral probes simulate full rounds against a real EchoGhost trained
 * on a scripted Round 1, then verify Round 2 counters actually fire.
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

// ---------------------------------------------------------------------------
// Helper: simulate a full arcade match where P1 follows a scripted strategy
// and P2 is SparringAI in Round 1 then EchoGhost (trained on the recorded
// Round 1 profile) in Rounds 2+. Returns per-round stats.
// ---------------------------------------------------------------------------
function simulateArcadeMatch(p1Strategy, echoSeed) {
  const m = new Engine.Match({ roundsToWin: 2, seed: 12345 });
  let recorder = new Engine.RoundRecorder(1);
  let ai = new EchoAI.SparringAI(777);
  let echoProfile = null;
  const roundStats = [];

  for (let round = 1; round <= 3; round++) {
    // Step through intro frames.
    for (let i = 0; i < Engine.ROUND_INTRO_FRAMES; i++) m.step(blank(), blank());

    let echoReadsThisRound = 0;
    let guard = 0;
    const statsBefore = { p1Throws: m.stats.p1Throws, p2Techs: m.stats.p2Techs };

    while (m.phase === 'fight' && guard < 5000) {
      const p1in = p1Strategy(m, guard);
      const p2in = ai.step(m.p2, m.p1);
      m.step(p1in, p2in);

      // Forward pending Echo reads to the engine (mirrors app.js wiring).
      if (ai && typeof ai.consumePendingRead === 'function') {
        const read = ai.consumePendingRead();
        if (read) {
          const fired = m.tryEchoRead(read.kind);
          if (fired) echoReadsThisRound++;
        }
      }
      if (m.phase === 'fight') recorder.record(p1in, m.p1, m.p2, m.events);
      guard++;
    }

    // Step through koSlowmo and roundEnd phases so nextRound() succeeds.
    let postGuard = 0;
    while (m.phase !== 'roundEnd' && m.phase !== 'matchEnd' && postGuard < 200) {
      m.step(blank(), blank());
      postGuard++;
    }

    const snap = m.snapshot();
    roundStats.push({
      round: round,
      winner: snap.winner,
      echoReads: echoReadsThisRound,
      roundThrows: snap.stats.p1Throws - statsBefore.p1Throws,
      roundTechs: snap.stats.p2Techs - statsBefore.p2Techs,
      p1Health: snap.p1.health,
      p2Health: snap.p2.health,
      phase: m.phase
    });

    // Train the Echo on this round's recorded habits for the next round.
    if (recorder.totalFrames > 0) {
      echoProfile = EchoAI.analyzeHabits(recorder);
    }

    if (m.phase === 'matchEnd') break;

    m.nextRound();
    const nextRound = m.round;
    const level = Math.min(3, nextRound - 1);
    if (echoProfile) {
      ai = new EchoAI.EchoGhost(echoProfile, { level: level, seed: (echoSeed || 4242) + nextRound * 101 });
    } else {
      ai = new EchoAI.SparringAI(777 + nextRound);
    }
    recorder = new Engine.RoundRecorder(1);
  }

  return { roundStats: roundStats, profile: echoProfile, match: m };
}

// ---------------------------------------------------------------------------
// P1: Jump-spam Round 1 -> Round 2 EchoGhost fires Heavy anti-air ECHO READs
// ---------------------------------------------------------------------------

// Scripted jump-spam: jump whenever grounded, block to survive, rare air attacks.
function jumpSpamStrategy(m, frame) {
  const inp = blank();
  const dist = Math.abs(m.p2.x - m.p1.x);
  const dir = m.p2.x >= m.p1.x ? 1 : -1;
  if (!m.p1.airborne && m.p1.canAct()) inp.up = true;
  if (dist > 70) { if (dir === 1) inp.right = true; else inp.left = true; }
  // Block incoming strikes to survive Round 1 long enough to build jumpRatio.
  if (m.p2.state === Engine.STATE.ATTACK && dist < 100) inp.down = true;
  // Rare airborne attack to build jumpInRatio.
  if (m.p1.airborne && dist < 80 && m.p1.canAct() && frame % 90 === 0) inp.light = true;
  return inp;
}

test('v13.4 P1: jump-spam Round 1 produces a reachable jumpRatio above 0.02', () => {
  const result = simulateArcadeMatch(jumpSpamStrategy, 4242);
  const profile = result.profile;
  assert.ok(profile, 'profile was trained from Round 1');
  assert.ok(profile.jumpRatio > 0.02,
    'jumpRatio ' + profile.jumpRatio.toFixed(4) + ' exceeds the new 0.02 threshold');
});

test('v13.4 P1: Round 2 EchoGhost fires ANTI-AIR ECHO READs against jump-spam', () => {
  const result = simulateArcadeMatch(jumpSpamStrategy, 4242);
  const round2 = result.roundStats.find((r) => r.round === 2);
  assert.ok(round2, 'Round 2 was played');
  assert.ok(round2.echoReads > 0,
    'Round 2 fired ' + round2.echoReads + ' ECHO READ events (anti-air counters)');
});

test('v13.4 P1: anti-air threshold 0.02 is reachable but 0.04 was not', () => {
  // Direct unit check: a profile with jumpRatio=0.025 (realistic jump-spam,
  // below the old unreachable 0.04 threshold) triggers the anti-air branch.
  const profile = {
    jumpRatio: 0.025, dashJabRatio: 0, heavyRatio: 0.3, lightRatio: 0.3,
    throwRatio: 0.1, specialRatio: 0, blockRatio: 0.1, attackCadence: 1.0,
    favoriteRange: 80, aggression: 0.5, jumpInRatio: 0.1, punishableRatio: 0,
    rangeBuckets: { close: 0, mid: 1, far: 0 }
  };
  const g = new EchoAI.EchoGhost(profile, { level: 3, seed: 100 });
  const self = { x: 440, y: 0, state: Engine.STATE.IDLE, meter: 0, facing: 1, airborne: false, grabbed: false, grabTimer: 0 };
  const opp = { x: 500, y: 30, state: Engine.STATE.JUMP, airborne: true, hitConnected: false };
  let antiAirFired = false;
  for (let i = 0; i < 30 && !antiAirFired; i++) {
    g.step(self, opp);
    const read = g.consumePendingRead();
    if (read && read.kind === 'ANTI-AIR') antiAirFired = true;
  }
  assert.ok(antiAirFired,
    'ANTI-AIR fired with jumpRatio=0.025 (would be blocked by old 0.04 threshold)');
});

// ---------------------------------------------------------------------------
// P2: Throw-spam Round 1 -> Round 2 EchoGhost techs throws reliably
// ---------------------------------------------------------------------------

// Scripted throw-spam: walk into grab range, throw constantly, block strikes.
function throwSpamStrategy(m, frame) {
  const inp = blank();
  const dist = Math.abs(m.p2.x - m.p1.x);
  const dir = m.p2.x >= m.p1.x ? 1 : -1;
  // Block incoming strikes to survive Round 1.
  if (m.p2.state === Engine.STATE.ATTACK && m.p2.move !== 'throw' && dist < 100) {
    inp.down = true;
    return inp;
  }
  if (dist > 50) {
    if (dir === 1) inp.right = true; else inp.left = true;
  } else if (m.p1.canAct()) {
    inp.throw = true;
  }
  return inp;
}

test('v13.4 P2: throw-spam Round 1 produces a throwRatio above 0.15', () => {
  const result = simulateArcadeMatch(throwSpamStrategy, 4242);
  const profile = result.profile;
  assert.ok(profile, 'profile was trained from Round 1');
  assert.ok(profile.throwRatio > 0.15,
    'throwRatio ' + profile.throwRatio.toFixed(4) + ' exceeds the 0.15 threshold');
});

test('v13.4 P2: Round 2 EchoGhost techs throws (roundTechs > 0) against throw-spam', () => {
  const result = simulateArcadeMatch(throwSpamStrategy, 4242);
  const round2 = result.roundStats.find((r) => r.round === 2);
  assert.ok(round2, 'Round 2 was played');
  assert.ok(round2.roundTechs > 0,
    'Round 2 Echo teched ' + round2.roundTechs + ' throws (was 0 before the fix)');
});

test('v13.4 P2: Round 2 EchoGhost fires THROW TECH ECHO READs against throw-spam', () => {
  const result = simulateArcadeMatch(throwSpamStrategy, 4242);
  const round2 = result.roundStats.find((r) => r.round === 2);
  assert.ok(round2, 'Round 2 was played');
  assert.ok(round2.echoReads > 0,
    'Round 2 fired ' + round2.echoReads + ' ECHO READ events (throw-tech counters)');
});

test('v13.4 P2: pure throw-spam no longer sweeps with zero techs', () => {
  const result = simulateArcadeMatch(throwSpamStrategy, 4242);
  // After the fix, the Echo techs throws in Round 2+. The player must not
  // sweep the match with zero techs against them.
  const totalTechs = result.roundStats.reduce((sum, r) => sum + r.roundTechs, 0);
  const round2 = result.roundStats.find((r) => r.round === 2);
  assert.ok(totalTechs > 0,
    'Echo teched at least once across the match: ' + totalTechs);
  if (round2) {
    assert.ok(round2.roundTechs > 0,
      'Round 2 Echo teched ' + round2.roundTechs + ' throws');
  }
});

test('v13.4 P2: EchoGhost techs from post-grab lock (HITSTUN) when throwRatio > 0.15', () => {
  // Direct unit check: when the Echo is grabbed (in HITSTUN with grabTimer),
  // it presses throw to tech even though canActState would return false.
  const profile = {
    jumpRatio: 0, dashJabRatio: 0, heavyRatio: 0.1, lightRatio: 0.1,
    throwRatio: 0.5, specialRatio: 0, blockRatio: 0, attackCadence: 1.0,
    favoriteRange: 50, aggression: 0.5, jumpInRatio: 0, punishableRatio: 0,
    rangeBuckets: { close: 1, mid: 0, far: 0 }
  };
  const g = new EchoAI.EchoGhost(profile, { level: 1, seed: 42 });
  // Simulate the Echo being inside a grab lock: HITSTUN state, grabbed=true.
  const self = {
    x: 440, y: 0, state: Engine.STATE.HITSTUN, meter: 0, facing: 1,
    airborne: false, grabbed: true, grabTimer: 3
  };
  const opp = {
    x: 480, y: 0, state: Engine.STATE.ATTACK, move: 'throw', moveFrame: 4,
    airborne: false, hitConnected: true
  };
  const inp = g.step(self, opp);
  assert.equal(inp.throw, true,
    'Echo presses throw to tech from the post-grab lock (HITSTUN)');
  const read = g.consumePendingRead();
  assert.ok(read, 'pending read signaled');
  assert.equal(read.kind, 'THROW TECH', 'read kind is THROW TECH');
  assert.equal(read.habit, 'Throw-Spam', 'read habit is Throw-Spam');
});

// ---------------------------------------------------------------------------
// Guided Demo determinism: bit-identical across two 300-frame runs
// ---------------------------------------------------------------------------
test('v13.4: Guided Demo determinism remains bit-identical across two 300-frame runs', () => {
  function runDemo() {
    const demo = new EchoAI.GuidedDemo(20260214);
    const m = new Engine.Match({ roundsToWin: 99, seed: 20260214 });
    const frames = [];
    for (let i = 0; i < Engine.ROUND_INTRO_FRAMES; i++) m.step(blank(), blank());
    const demoProfile = {
      jumpRatio: 0.03, dashJabRatio: 0.3, heavyRatio: 0.2, lightRatio: 0.5,
      throwRatio: 0.05, specialRatio: 0.05, blockRatio: 0.05, attackCadence: 1.5,
      favoriteRange: 70, aggression: 0.7, jumpInRatio: 0.2, punishableRatio: 0.1,
      rangeBuckets: { close: 5, mid: 3, far: 0 }
    };
    const echo = new EchoAI.EchoGhost(demoProfile, { level: 2, seed: 4242 });
    for (let f = 0; f < 300; f++) {
      const p1in = demo.playerInput(m.p1, m.p2, f);
      const p2in = echo.step(m.p2, m.p1);
      m.step(p1in, p2in);
      const read = echo.consumePendingRead();
      if (read) m.tryEchoRead(read.kind);
      const s = m.snapshot();
      frames.push(JSON.stringify([
        s.p1.x, s.p1.y, s.p1.health, s.p1.state, s.p1.meter,
        s.p2.x, s.p2.y, s.p2.health, s.p2.state, s.p2.meter,
        s.hitstopFrames, s.phase, s.stats.echoReads
      ]));
      if (m.phase !== 'fight') break;
    }
    return frames.join('|');
  }
  const a = runDemo();
  const b = runDemo();
  assert.equal(a, b, 'Guided Demo 300-frame runs are bit-identical');
});

// ---------------------------------------------------------------------------
// SW cache bump verification
// ---------------------------------------------------------------------------
test('v13.4: SW cache is echo-bout-v27 and v19 is gone', () => {
  const sw = read('sw.js');
  assert.ok(sw.indexOf("'echo-bout-v27'") !== -1, 'cache is echo-bout-v27');
  assert.ok(sw.indexOf("'echo-bout-v19'") === -1, 'v19 cache name removed');
  assert.ok(sw.indexOf("'echo-bout-v18'") === -1, 'v18 cache name removed');
});
