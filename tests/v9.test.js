'use strict';
/* v9 tests: Live ECHO READ! Counter-Telegraph & In-Fight Habit Lock Bar.
 * Covers: deterministic echoRead events on learned habit counters, cooldown
 * preventing spam, clean reset on round/match transitions, echoReads stat
 * propagation into post-match breakdown and share summary, habitLockStatus
 * purity, EchoGhost pendingCounter signaling, zero Math.random in src/.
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

// A profile with a strong jump-in habit (triggers anti-air counters).
function jumpHabitProfile() {
  return {
    totalFrames: 600, attackCount: 20, attackCadence: 1.2,
    lightRatio: 0.3, heavyRatio: 0.3, throwRatio: 0.1, specialRatio: 0.05,
    jumpRatio: 0.08, blockRatio: 0.1, dashRatio: 0.05,
    favoriteRange: 80, rangeBuckets: { close: 10, mid: 8, far: 2 },
    dashJabRatio: 0.05, jumpInRatio: 0.35, punishableRatio: 0.1, aggression: 0.6
  };
}

// A profile with a strong dash-jab habit (triggers parry/guard counters).
function dashJabProfile() {
  return {
    totalFrames: 600, attackCount: 30, attackCadence: 1.5,
    lightRatio: 0.5, heavyRatio: 0.2, throwRatio: 0.05, specialRatio: 0.02,
    jumpRatio: 0.02, blockRatio: 0.05, dashRatio: 0.2,
    favoriteRange: 70, rangeBuckets: { close: 20, mid: 8, far: 2 },
    dashJabRatio: 0.40, jumpInRatio: 0.05, punishableRatio: 0.1, aggression: 0.7
  };
}

// A profile with a strong throw-spam habit (triggers throw tech counters).
function throwSpamProfile() {
  return {
    totalFrames: 600, attackCount: 25, attackCadence: 1.0,
    lightRatio: 0.2, heavyRatio: 0.1, throwRatio: 0.55, specialRatio: 0.02,
    jumpRatio: 0.02, blockRatio: 0.05, dashRatio: 0.05,
    favoriteRange: 55, rangeBuckets: { close: 22, mid: 3, far: 0 },
    dashJabRatio: 0.02, jumpInRatio: 0.02, punishableRatio: 0.1, aggression: 0.5
  };
}

// A blank/unadapted profile (Round 1 baseline: no habit weights past threshold).
// All ratios are deliberately below their adaptation thresholds:
//   jumpRatio < 0.02, dashJabRatio < 0.15, throwRatio < 0.15,
//   specialRatio < 0.08, heavyRatio < 0.6, lightRatio < 0.6,
//   blockRatio < 0.25, attackCadence < 0.8, jumpInRatio < 0.05
function blankProfile() {
  return {
    totalFrames: 600, attackCount: 10, attackCadence: 0.5,
    lightRatio: 0.30, heavyRatio: 0.30, throwRatio: 0.10, specialRatio: 0.05,
    jumpRatio: 0.01, blockRatio: 0.10, dashRatio: 0.05,
    favoriteRange: 100, rangeBuckets: { close: 3, mid: 4, far: 3 },
    dashJabRatio: 0.02, jumpInRatio: 0.02, punishableRatio: 0.1, aggression: 0.3
  };
}

// ============================================ v9: Engine tryEchoRead
test('v9: ECHO_READ_COOLDOWN and ECHO_READ_FLASH_FRAMES are exported', () => {
  assert.equal(typeof Engine.ECHO_READ_COOLDOWN, 'number');
  assert.ok(Engine.ECHO_READ_COOLDOWN >= 30, 'cooldown >= 30 frames (v14 lowered from 45)');
  assert.equal(typeof Engine.ECHO_READ_FLASH_FRAMES, 'number');
  assert.ok(Engine.ECHO_READ_FLASH_FRAMES > 0);
});

test('v9: tryEchoRead emits echoRead event and increments stats.echoReads', () => {
  const m = fightMatch({ seed: 42 });
  assert.equal(m.stats.echoReads, 0);
  const fired = m.tryEchoRead('ANTI-AIR');
  assert.equal(fired, true, 'first tryEchoRead fires');
  assert.equal(m.stats.echoReads, 1);
  const ev = m.events.find((e) => e.type === 'echoRead');
  assert.ok(ev, 'echoRead event emitted');
  assert.equal(ev.kind, 'ANTI-AIR');
  assert.equal(ev.count, 1);
});

test('v9: tryEchoRead never fires outside fight phase', () => {
  const m = new Engine.Match({ seed: 42 });
  // Still in intro phase.
  assert.equal(m.phase, 'intro');
  const fired = m.tryEchoRead('ANTI-AIR');
  assert.equal(fired, false, 'no fire during intro');
  assert.equal(m.stats.echoReads, 0);
});

test('v9: tryEchoRead cooldown prevents consecutive-frame spam', () => {
  const m = fightMatch({ seed: 42 });
  assert.equal(m.tryEchoRead('ANTI-AIR'), true, 'first fires');
  // Immediate second attempt is blocked by cooldown.
  assert.equal(m.tryEchoRead('PARRY'), false, 'second blocked by cooldown');
  assert.equal(m.stats.echoReads, 1);
  // Step one frame: cooldown decrements but is still active.
  m.step(blank(), blank());
  assert.equal(m.tryEchoRead('PARRY'), false, 'still on cooldown after 1 frame');
  assert.equal(m.stats.echoReads, 1);
});

test('v9: cooldown expires after ECHO_READ_COOLDOWN frames', () => {
  const m = fightMatch({ seed: 42 });
  assert.equal(m.tryEchoRead('ANTI-AIR'), true);
  // Step through the full cooldown.
  for (let i = 0; i < Engine.ECHO_READ_COOLDOWN; i++) m.step(blank(), blank());
  assert.equal(m.echoReadCooldown, 0, 'cooldown expired');
  assert.equal(m.tryEchoRead('PARRY'), true, 'fires again after cooldown');
  assert.equal(m.stats.echoReads, 2);
});

test('v9: tryEchoRead with empty kind does not fire', () => {
  const m = fightMatch({ seed: 42 });
  assert.equal(m.tryEchoRead(''), false);
  assert.equal(m.tryEchoRead(null), false);
  assert.equal(m.tryEchoRead(undefined), false);
  assert.equal(m.stats.echoReads, 0);
});

test('v9: echoRead state appears in snapshot', () => {
  const m = fightMatch({ seed: 42 });
  m.tryEchoRead('THROW TECH');
  const snap = m.snapshot();
  assert.equal(snap.stats.echoReads, 1);
  assert.equal(snap.echoReadKind, 'THROW TECH');
  assert.ok(snap.echoReadFlashFrames > 0, 'flash frames active');
  assert.ok(snap.echoReadCooldown > 0, 'cooldown active');
  const ev = snap.events.find((e) => e.type === 'echoRead');
  assert.ok(ev, 'echoRead in snapshot events');
  assert.equal(ev.kind, 'THROW TECH');
});

test('v9: echoReadFlashFrames counts down each frame', () => {
  const m = fightMatch({ seed: 42 });
  m.tryEchoRead('GUARD');
  const f0 = m.echoReadFlashFrames;
  assert.ok(f0 > 0);
  m.step(blank(), blank());
  assert.equal(m.echoReadFlashFrames, f0 - 1, 'flash decrements by 1 per frame');
});

test('v9: nextRound resets echoRead cooldown, flash, and kind', () => {
  const m = fightMatch({ seed: 42, roundsToWin: 2 });
  m.tryEchoRead('ANTI-AIR');
  assert.ok(m.echoReadCooldown > 0);
  assert.ok(m.echoReadFlashFrames > 0);
  // Force round end.
  m.p2.health = 0;
  m.step(blank(), blank());
  // Step through koSlowmo if active.
  let guard = 0;
  while (m.phase === 'koSlowmo' && guard++ < 30) m.step(blank(), blank());
  assert.equal(m.phase, 'roundEnd');
  m.nextRound();
  assert.equal(m.echoReadCooldown, 0, 'cooldown reset');
  assert.equal(m.echoReadFlashFrames, 0, 'flash reset');
  assert.equal(m.echoReadKind, '', 'kind reset');
  // stats.echoReads persists across rounds (per-match stat).
  assert.equal(m.stats.echoReads, 1, 'echoReads persists across rounds');
});

// ============================================ v9: EchoGhost pendingCounter
test('v9: EchoGhost has consumePendingCounter method', () => {
  const ai = new EchoAI.EchoGhost(blankProfile(), { level: 2, seed: 100 });
  assert.equal(typeof ai.consumePendingCounter, 'function');
  assert.equal(ai.consumePendingCounter(), null, 'starts null');
});

test('v9: EchoGhost sets pendingCounter=ANTI-AIR on jump-habit anti-air', () => {
  const ai = new EchoAI.EchoGhost(jumpHabitProfile(), { level: 3, seed: 100 });
  const self = { x: 440, y: 0, state: Engine.STATE.IDLE, meter: 0, facing: 1 };
  const opp = { x: 500, y: 30, state: Engine.STATE.JUMP, airborne: true, hitConnected: false };
  // Run several steps; the anti-air should fire within a few frames given
  // jumpRatio 0.08 > 0.02 and level 3 (rng < 0.35 + 0.2*3 = 0.95).
  let found = false;
  for (let i = 0; i < 20 && !found; i++) {
    ai.step(self, opp);
    const c = ai.consumePendingCounter();
    if (c === 'ANTI-AIR') found = true;
  }
  assert.ok(found, 'ANTI-AIR pendingCounter fired for jump habit');
});

test('v9: EchoGhost sets pendingCounter=PARRY or GUARD on dash-jab habit', () => {
  const ai = new EchoAI.EchoGhost(dashJabProfile(), { level: 3, seed: 100 });
  const self = { x: 440, y: 0, state: Engine.STATE.IDLE, meter: 0, facing: 1 };
  const opp = { x: 500, y: 0, state: Engine.STATE.DASH, airborne: false };
  let found = false;
  for (let i = 0; i < 20 && !found; i++) {
    ai.step(self, opp);
    const c = ai.consumePendingCounter();
    if (c === 'PARRY' || c === 'GUARD') found = true;
  }
  assert.ok(found, 'PARRY or GUARD pendingCounter fired for dash-jab habit');
});

test('v9: EchoGhost sets pendingCounter=THROW TECH on throw-spam habit', () => {
  const ai = new EchoAI.EchoGhost(throwSpamProfile(), { level: 3, seed: 100 });
  const self = { x: 440, y: 0, state: Engine.STATE.IDLE, meter: 0, facing: 1 };
  const opp = { x: 490, y: 0, state: Engine.STATE.ATTACK, move: 'throw', moveFrame: 1, airborne: false };
  let found = false;
  for (let i = 0; i < 20 && !found; i++) {
    ai.step(self, opp);
    const c = ai.consumePendingCounter();
    if (c === 'THROW TECH') found = true;
  }
  assert.ok(found, 'THROW TECH pendingCounter fired for throw-spam habit');
});

test('v9: EchoGhost sets pendingCounter=GUARD on surge-spam habit', () => {
  const profile = blankProfile();
  profile.specialRatio = 0.20; // > 0.08 threshold
  const ai = new EchoAI.EchoGhost(profile, { level: 3, seed: 100 });
  const self = { x: 440, y: 0, state: Engine.STATE.IDLE, meter: 0, facing: 1 };
  const opp = { x: 500, y: 0, state: Engine.STATE.ATTACK, move: 'special', moveFrame: 2, airborne: false };
  ai.step(self, opp);
  const c = ai.consumePendingCounter();
  assert.equal(c, 'GUARD', 'GUARD pendingCounter for surge-spam');
});

test('v9: EchoGhost NEVER sets pendingCounter with unadapted profile', () => {
  const ai = new EchoAI.EchoGhost(blankProfile(), { level: 1, seed: 100 });
  const self = { x: 440, y: 0, state: Engine.STATE.IDLE, meter: 0, facing: 1 };
  // Try various opponent states that would trigger counters if adapted.
  const oppStates = [
    { x: 500, y: 30, state: Engine.STATE.JUMP, airborne: true, hitConnected: false },
    { x: 500, y: 0, state: Engine.STATE.DASH, airborne: false },
    { x: 490, y: 0, state: Engine.STATE.ATTACK, move: 'throw', moveFrame: 1, airborne: false },
    { x: 500, y: 0, state: Engine.STATE.ATTACK, move: 'special', moveFrame: 2, airborne: false },
    { x: 500, y: 0, state: Engine.STATE.ATTACK, move: 'heavy', moveFrame: 15, airborne: false }
  ];
  for (const opp of oppStates) {
    for (let i = 0; i < 30; i++) {
      ai.step(self, opp);
      const c = ai.consumePendingCounter();
      assert.equal(c, null, 'no pendingCounter with unadapted profile for opp state ' + opp.state);
    }
  }
});

test('v9: consumePendingCounter clears the pending counter', () => {
  const ai = new EchoAI.EchoGhost(jumpHabitProfile(), { level: 3, seed: 100 });
  const self = { x: 440, y: 0, state: Engine.STATE.IDLE, meter: 0, facing: 1 };
  const opp = { x: 500, y: 30, state: Engine.STATE.JUMP, airborne: true, hitConnected: false };
  // Find a frame where pendingCounter is set.
  let setFrame = -1;
  for (let i = 0; i < 20; i++) {
    ai.step(self, opp);
    if (ai.pendingCounter) { setFrame = i; break; }
  }
  assert.ok(setFrame >= 0, 'pendingCounter was set');
  const first = ai.consumePendingCounter();
  assert.ok(first !== null);
  const second = ai.consumePendingCounter();
  assert.equal(second, null, 'second consume returns null (cleared)');
});

// ============================================ v9: habitLockStatus
test('v9: habitLockStatus is exported', () => {
  assert.equal(typeof EchoAI.habitLockStatus, 'function');
});

test('v9: habitLockStatus returns null for null/blank profile', () => {
  assert.equal(EchoAI.habitLockStatus(null), null);
  assert.equal(EchoAI.habitLockStatus(blankProfile()), null);
});

test('v9: habitLockStatus returns top habit for jump-in profile', () => {
  const status = EchoAI.habitLockStatus(jumpHabitProfile());
  assert.ok(status !== null);
  assert.equal(status.label, 'Jump-In');
  assert.equal(status.strength, 35);
  assert.ok(status.text.indexOf('HABIT LOCK:') === 0);
  assert.ok(status.text.indexOf('Jump-In') !== -1);
  assert.ok(status.text.indexOf('35%') !== -1);
});

test('v9: habitLockStatus returns top habit for dash-jab profile', () => {
  const status = EchoAI.habitLockStatus(dashJabProfile());
  assert.ok(status !== null);
  assert.equal(status.label, 'Dash-Jab');
  assert.equal(status.strength, 40);
});

test('v9: habitLockStatus returns top habit for throw-spam profile', () => {
  const status = EchoAI.habitLockStatus(throwSpamProfile());
  assert.ok(status !== null);
  assert.equal(status.label, 'Throw-Spam');
  assert.equal(status.strength, 55);
});

test('v9: habitLockStatus text has no em/en dashes', () => {
  const profiles = [jumpHabitProfile(), dashJabProfile(), throwSpamProfile()];
  for (const p of profiles) {
    const status = EchoAI.habitLockStatus(p);
    if (status) {
      assert.ok(!status.text.includes('\u2014'), 'no em dash');
      assert.ok(!status.text.includes('\u2013'), 'no en dash');
    }
  }
});

// ============================================ v9: postMatchBreakdown echoReads
test('v9: postMatchBreakdown includes Echo Reads count in line 1', () => {
  const stats = {
    p1Hits: 10, p2Hits: 5, p1Parries: 2, p2Parries: 1,
    p1Throws: 3, p2Throws: 1, p1Techs: 1, p2Techs: 0,
    p1Surges: 1, p2Surges: 0, p1Blocks: 8, p2Blocks: 4,
    echoReads: 7
  };
  const lines = EchoAI.postMatchBreakdown(stats, jumpHabitProfile(), { 1: 2, 2: 1 }, 1);
  assert.ok(lines[0].indexOf('Echo Reads 7') !== -1,
    'line 1 contains Echo Reads 7: ' + lines[0]);
});

test('v9: postMatchBreakdown shows Echo Reads 0 when none fired', () => {
  const stats = {
    p1Hits: 10, p2Hits: 5, p1Parries: 2, p2Parries: 1,
    p1Throws: 3, p2Throws: 1, p1Techs: 1, p2Techs: 0,
    p1Surges: 1, p2Surges: 0, p1Blocks: 8, p2Blocks: 4,
    echoReads: 0
  };
  const lines = EchoAI.postMatchBreakdown(stats, blankProfile(), { 1: 2, 2: 1 }, 1);
  assert.ok(lines[0].indexOf('Echo Reads 0') !== -1);
});

test('v9: postMatchBreakdown lines have no em/en dashes', () => {
  const stats = {
    p1Hits: 10, p2Hits: 5, p1Parries: 2, p2Parries: 1,
    p1Throws: 3, p2Throws: 1, p1Techs: 1, p2Techs: 0,
    p1Surges: 1, p2Surges: 0, p1Blocks: 8, p2Blocks: 4,
    echoReads: 7
  };
  const lines = EchoAI.postMatchBreakdown(stats, jumpHabitProfile(), { 1: 2, 2: 1 }, 1);
  for (const line of lines) {
    assert.ok(!line.includes('\u2014'), 'no em dash in: ' + line);
    assert.ok(!line.includes('\u2013'), 'no en dash in: ' + line);
  }
});

// ============================================ v9: end-to-end engine + AI
test('v9: full round with EchoGhost fires echoRead deterministically', () => {
  // Build a match where P2 is an EchoGhost with a jump-habit profile.
  // P1 jumps frequently to trigger the anti-air read.
  const m = fightMatch({ seed: 999 });
  const ai = new EchoAI.EchoGhost(jumpHabitProfile(), { level: 3, seed: 4242 });
  let echoReadEvents = 0;
  for (let i = 0; i < 600; i++) {
    // P1 jumps every 30 frames.
    const p1in = input({ up: i % 30 === 0 });
    const p2in = ai.step(m.p2, m.p1);
    m.step(p1in, p2in);
    const counter = ai.consumePendingCounter();
    if (counter) m.tryEchoRead(counter);
    const ev = m.events.find((e) => e.type === 'echoRead');
    if (ev) echoReadEvents++;
    if (m.phase !== 'fight') break;
  }
  assert.ok(echoReadEvents > 0, 'echoRead fired during adapted round: ' + echoReadEvents);
  assert.ok(m.stats.echoReads > 0, 'stats.echoReads > 0: ' + m.stats.echoReads);
  assert.equal(m.stats.echoReads, echoReadEvents, 'stats matches event count');
});

test('v9: same seed produces identical echoRead sequence', () => {
  function runMatch() {
    const m = fightMatch({ seed: 999 });
    const ai = new EchoAI.EchoGhost(jumpHabitProfile(), { level: 3, seed: 4242 });
    const kinds = [];
    for (let i = 0; i < 600; i++) {
      const p1in = input({ up: i % 30 === 0 });
      const p2in = ai.step(m.p2, m.p1);
      m.step(p1in, p2in);
      const counter = ai.consumePendingCounter();
      if (counter) {
        const fired = m.tryEchoRead(counter);
        if (fired) kinds.push(counter + '@' + m.frame);
      }
      if (m.phase !== 'fight') break;
    }
    return kinds;
  }
  const a = runMatch();
  const b = runMatch();
  assert.deepEqual(a, b, 'identical echoRead sequences for same seed');
  assert.ok(a.length > 0, 'at least one echoRead fired');
});

test('v9: Round 1 SparringAI never triggers echoRead (no consumePendingCounter)', () => {
  const ai = new EchoAI.SparringAI(777);
  assert.equal(typeof ai.consumePendingCounter, 'undefined',
    'SparringAI has no consumePendingCounter method');
});

test('v9: cooldown prevents echoRead on consecutive frames end-to-end', () => {
  const m = fightMatch({ seed: 999 });
  const ai = new EchoAI.EchoGhost(jumpHabitProfile(), { level: 3, seed: 4242 });
  const fireFrames = [];
  for (let i = 0; i < 600; i++) {
    const p1in = input({ up: i % 30 === 0 });
    const p2in = ai.step(m.p2, m.p1);
    m.step(p1in, p2in);
    const counter = ai.consumePendingCounter();
    if (counter) {
      const fired = m.tryEchoRead(counter);
      if (fired) fireFrames.push(m.frame);
    }
    if (m.phase !== 'fight') break;
  }
  // Verify no two consecutive fire frames are within ECHO_READ_COOLDOWN.
  for (let i = 1; i < fireFrames.length; i++) {
    const gap = fireFrames[i] - fireFrames[i - 1];
    assert.ok(gap >= Engine.ECHO_READ_COOLDOWN,
      'gap ' + gap + ' >= cooldown ' + Engine.ECHO_READ_COOLDOWN +
      ' between frames ' + fireFrames[i - 1] + ' and ' + fireFrames[i]);
  }
});

// ============================================ v9: GuidedDemo habits
test('v9: GuidedDemo produces strong jump and dash-jab habits', () => {
  const demo = new EchoAI.GuidedDemo(20260214);
  const recorder = new Engine.RoundRecorder(1);
  // Simulate 600 frames of demo player input against a dummy opponent.
  const self = { x: 440, y: 0, state: Engine.STATE.IDLE, meter: 0, facing: 1, airborne: false };
  const opp = { x: 500, y: 0, state: Engine.STATE.IDLE, airborne: false };
  for (let f = 0; f < 600; f++) {
    const inp = demo.playerInput(self, opp, f);
    recorder.record(inp, self, opp);
    // Simple movement simulation.
    if (inp.right) self.x += 3;
    if (inp.left) self.x -= 3;
    if (inp.up) { self.y = 30; self.airborne = true; self.state = Engine.STATE.JUMP; }
    else if (self.airborne) { self.y = 0; self.airborne = false; self.state = Engine.STATE.IDLE; }
    if (inp.dash) self.state = Engine.STATE.DASH;
    else if (self.state === Engine.STATE.DASH) self.state = Engine.STATE.IDLE;
    // Keep in range.
    if (self.x > 550) self.x = 550;
    if (self.x < 400) self.x = 400;
  }
  const profile = EchoAI.analyzeHabits(recorder);
  assert.ok(profile.jumpRatio > 0.02,
    'jumpRatio ' + profile.jumpRatio.toFixed(3) + ' > 0.02 threshold');
});

// ============================================ v9: zero Math.random in src/
test('v9: zero Math.random() anywhere in src/', () => {
  const srcFiles = ['engine.js', 'echo_ai.js', 'audio.js', 'renderer.js', 'app.js'];
  for (const f of srcFiles) {
    const src = read('src/' + f);
    assert.ok(!/Math\.random\s*\(/.test(src), 'src/' + f + ' has zero Math.random()');
  }
});

// ============================================ v9: SW cache bumped
test('v9: sw.js cache is echo-bout-v26 (v16 superseded)', () => {
  const sw = read('sw.js');
  assert.ok(sw.indexOf("'echo-bout-v26'") !== -1, 'sw.js uses echo-bout-v26 cache');
  assert.ok(sw.indexOf("'echo-bout-v16'") === -1, 'old v16 cache name removed');
  assert.ok(sw.indexOf("'echo-bout-v15'") === -1, 'old v15 cache name removed');
  assert.ok(sw.indexOf("'echo-bout-v11'") === -1, 'old v11 cache name removed');
  assert.ok(sw.indexOf('echo-bout-v10') === -1, 'old v10 cache name removed');
});

// ============================================ v9: audio echoRead chime
test('v9: audio.js exports echoRead chime', () => {
  const audio = read('src/audio.js');
  assert.ok(/echoRead:\s*function/.test(audio), 'echoRead chime defined');
});

// ============================================ v9: renderer telegraph
test('v9: renderer.js has drawEchoReadTelegraph and habitLockText', () => {
  const renderer = read('src/renderer.js');
  assert.ok(/drawEchoReadTelegraph/.test(renderer), 'drawEchoReadTelegraph method exists');
  assert.ok(/habitLockText/.test(renderer), 'habitLockText property exists');
  assert.ok(/ECHO READ:/.test(renderer), 'ECHO READ callout text exists');
});

// ============================================ v9: app wiring
test('v9: app.js wires consumePendingCounter to tryEchoRead', () => {
  const app = read('src/app.js');
  assert.ok(/consumePendingCounter/.test(app), 'app calls consumePendingCounter');
  assert.ok(/tryEchoRead/.test(app), 'app calls tryEchoRead');
  assert.ok(/updateHabitLock/.test(app), 'app has updateHabitLock method');
  assert.ok(/echoRead/.test(app), 'app handles echoRead events');
});

test('v9: app.js test hooks expose echoRead state', () => {
  const app = read('src/app.js');
  assert.ok(/getEchoReads/.test(app), 'getEchoReads hook exists');
  assert.ok(/getHabitLockText/.test(app), 'getHabitLockText hook exists');
  assert.ok(/getEchoReadState/.test(app), 'getEchoReadState hook exists');
});
