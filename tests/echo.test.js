'use strict';
/* Echo AI tests: habit learning, counter-profile display, deterministic
 * adaptation and habit punishment. Run with: node --test tests/ */
const test = require('node:test');
const assert = require('node:assert/strict');
const Engine = require('../src/engine.js');
const EchoAI = require('../src/echo_ai.js');

function blank() {
  return { left: false, right: false, up: false, down: false, light: false, heavy: false, dash: false };
}
function input(over) { return Object.assign(blank(), over); }

// Fake fighter for recorder/AI tests.
function fakeFighter(x, state, y) {
  return { x, y: y || 0, state: state || Engine.STATE.IDLE, airborne: false,
    move: null, moveFrame: 0, hitConnected: false, facing: 1 };
}

// Build a recorder with a scripted 600-frame round:
// - light attack every 30 frames at range 60 (20 attacks, cadence 2/s)
// - dash 10 frames before every OTHER attack (dash-jab habit, ratio 0.5)
// - jump at frame 100, airborne light at frame 105 (jump-in habit)
// - crouch held frames 200-259 (block ratio 60/600 = 0.1)
function scriptedRecorder() {
  const rec = new Engine.RoundRecorder(1);
  for (let k = 1; k <= 600; k++) {
    const inp = blank();
    if (k % 30 === 0) inp.light = true;
    if (k % 60 === 20) inp.dash = true; // precedes attacks at k%60===0
    if (k === 100) inp.up = true;
    if (k === 105) inp.light = true;
    if (k >= 200 && k < 260) inp.down = true;
    const selfState = (k >= 100 && k <= 110) ? Engine.STATE.JUMP : Engine.STATE.IDLE;
    const selfY = (k >= 100 && k <= 110) ? 50 : 0;
    rec.record(inp, fakeFighter(430, selfState, selfY), fakeFighter(490));
  }
  return rec;
}

// ------------------------------------------------------------- recorder
test('recorder counts attacks, jumps, blocks, dashes and frames', () => {
  const rec = new Engine.RoundRecorder(1);
  for (let k = 1; k <= 100; k++) {
    const inp = blank();
    if (k === 10 || k === 50) inp.light = true;
    if (k === 20) inp.up = true;
    if (k >= 30 && k < 40) inp.down = true;
    if (k === 45) inp.dash = true;
    rec.record(inp, fakeFighter(430), fakeFighter(490));
  }
  assert.equal(rec.totalFrames, 100);
  assert.equal(rec.attacks.length, 2);
  assert.equal(rec.jumps, 1);
  assert.equal(rec.blocks, 10);
  assert.equal(rec.dashes, 1);
  assert.equal(rec.attacks[0].move, 'light');
  assert.equal(rec.attacks[0].range, 60);
});

// ------------------------------------------------------------- analyzeHabits
test('analyzeHabits computes attack cadence and ratios', () => {
  const p = EchoAI.analyzeHabits(scriptedRecorder());
  assert.equal(p.attackCount, 21); // 20 periodic + 1 jump-in attack
  assert.ok(Math.abs(p.attackCadence - 21 / 10) < 1e-9, 'attacks per second');
  assert.ok(p.lightRatio > 0.95, 'almost all lights');
  assert.equal(p.heavyRatio, 0);
  assert.ok(Math.abs(p.jumpRatio - 1 / 600) < 1e-9);
  assert.ok(Math.abs(p.blockRatio - 60 / 600) < 1e-9);
});

test('analyzeHabits detects favorite strike range', () => {
  const p = EchoAI.analyzeHabits(scriptedRecorder());
  assert.ok(Math.abs(p.favoriteRange - 60) < 1e-9);
  assert.equal(p.rangeBuckets.close, p.attackCount);
});

test('analyzeHabits detects the dash-jab habit', () => {
  const p = EchoAI.analyzeHabits(scriptedRecorder());
  // dashes at k%60===20 precede attacks at k%60===0 -> 10 of 21 attacks
  assert.ok(Math.abs(p.dashJabRatio - 10 / 21) < 1e-9, 'dash-jab ratio ' + p.dashJabRatio);
});

test('analyzeHabits detects the jump-in habit', () => {
  const p = EchoAI.analyzeHabits(scriptedRecorder());
  assert.ok(p.jumpInRatio > 0, 'jump-in detected: ' + p.jumpInRatio);
});

test('analyzeHabits handles an empty round gracefully', () => {
  const p = EchoAI.analyzeHabits(new Engine.RoundRecorder(1));
  assert.equal(p.attackCount, 0);
  assert.equal(p.attackCadence, 0);
  assert.equal(p.favoriteRange, 100); // default
  assert.equal(p.dashJabRatio, 0);
});

// ---------------------------------------------------------- profile display
test('profileToDisplay shows top two habits with percentages', () => {
  const text = EchoAI.profileToDisplay({
    dashJabRatio: 0.42, jumpInRatio: 0.28, heavyRatio: 0.10,
    blockRatio: 0.05, aggression: 0.5
  });
  assert.equal(text, 'Adapting to: Dash-Jab 42% · Jump-In 28%');
});

test('profileToDisplay falls back to Balanced for featureless profiles', () => {
  const text = EchoAI.profileToDisplay({
    dashJabRatio: 0, jumpInRatio: 0, heavyRatio: 0, blockRatio: 0, aggression: 0.5
  });
  assert.equal(text, 'Adapting to: Balanced 50%');
});

test('profileToDisplay ignores negligible habits', () => {
  const text = EchoAI.profileToDisplay({
    dashJabRatio: 0.01, jumpInRatio: 0.02, heavyRatio: 0.5,
    blockRatio: 0.3, aggression: 0.2
  });
  assert.equal(text, 'Adapting to: Heavy-Spam 50% · Turtle 30%');
});

// ------------------------------------------------------------- EchoGhost
test('EchoGhost is deterministic for identical state sequences', () => {
  const profile = EchoAI.analyzeHabits(scriptedRecorder());
  function run() {
    const g = new EchoAI.EchoGhost(profile, { level: 2, seed: 4242 });
    const out = [];
    for (let i = 0; i < 200; i++) {
      const self = fakeFighter(430 + (i % 10), Engine.STATE.IDLE);
      const opp = fakeFighter(490, i % 7 === 0 ? Engine.STATE.ATTACK : Engine.STATE.IDLE);
      if (opp.state === Engine.STATE.ATTACK) { opp.move = 'light'; opp.moveFrame = 2; }
      out.push(JSON.stringify(g.step(self, opp)));
    }
    return out.join('|');
  }
  assert.equal(run(), run());
});

test('EchoGhost anti-airs jump-heavy players far more than balanced ones', () => {
  function countAntiAirs(jumpRatio) {
    const profile = {
      jumpRatio, dashJabRatio: 0, heavyRatio: 0.5, lightRatio: 0.5,
      blockRatio: 0, attackCadence: 1, favoriteRange: 100, aggression: 0.5,
      jumpInRatio: 0, punishableRatio: 0, rangeBuckets: { close: 0, mid: 0, far: 0 }
    };
    const g = new EchoAI.EchoGhost(profile, { level: 3, seed: 4242 });
    let heavies = 0;
    for (let i = 0; i < 120; i++) {
      const self = fakeFighter(430);
      const opp = fakeFighter(530, Engine.STATE.JUMP, 60);
      opp.airborne = true;
      const inp = g.step(self, opp);
      if (inp.heavy) heavies++;
    }
    return heavies;
  }
  const jumpy = countAntiAirs(0.5);
  const balanced = countAntiAirs(0.0);
  assert.ok(jumpy > balanced, `jump-heavy profile anti-airs more (${jumpy} vs ${balanced})`);
  assert.ok(jumpy > 0);
});

test('EchoGhost whiff-punishes recovering attacks', () => {
  const profile = {
    jumpRatio: 0, dashJabRatio: 0, heavyRatio: 0.2, lightRatio: 0.8,
    blockRatio: 0, attackCadence: 1, favoriteRange: 60, aggression: 0.5,
    jumpInRatio: 0, punishableRatio: 0, rangeBuckets: { close: 1, mid: 0, far: 0 }
  };
  const g = new EchoAI.EchoGhost(profile, { level: 1, seed: 7 });
  const self = fakeFighter(430);
  const opp = fakeFighter(490, Engine.STATE.ATTACK);
  opp.move = 'heavy';
  opp.moveFrame = Engine.MOVES.heavy.startup + Engine.MOVES.heavy.active; // recovering
  const inp = g.step(self, opp);
  assert.ok(inp.light || inp.heavy, 'punish strike thrown');
  // light-heavy player => echo punishes with the heavy
  assert.equal(inp.heavy, true);
});

test('EchoGhost respects predictable offense with blocks', () => {
  const profile = {
    jumpRatio: 0, dashJabRatio: 0, heavyRatio: 0.5, lightRatio: 0.5,
    blockRatio: 0, attackCadence: 2.5, favoriteRange: 60, aggression: 0.9,
    jumpInRatio: 0, punishableRatio: 0, rangeBuckets: { close: 1, mid: 0, far: 0 }
  };
  const g = new EchoAI.EchoGhost(profile, { level: 3, seed: 4242 });
  let blocks = 0;
  for (let i = 0; i < 20; i++) {
    const self = fakeFighter(430);
    const opp = fakeFighter(480, Engine.STATE.ATTACK);
    opp.move = 'light';
    opp.moveFrame = 2; // startup, in range
    const inp = g.step(self, opp);
    if (inp.down) blocks++;
  }
  assert.ok(blocks >= 15, 'high-cadence offense is blocked most of the time: ' + blocks + '/20');
});

test('EchoGhost reads dash-jab habits with parry stances or blocks', () => {
  const profile = {
    jumpRatio: 0, dashJabRatio: 0.6, heavyRatio: 0.5, lightRatio: 0.5,
    blockRatio: 0, attackCadence: 1.5, favoriteRange: 80, aggression: 0.7,
    jumpInRatio: 0, punishableRatio: 0, rangeBuckets: { close: 0, mid: 1, far: 0 }
  };
  const g = new EchoAI.EchoGhost(profile, { level: 3, seed: 99 });
  let reads = 0;
  for (let i = 0; i < 30; i++) {
    const self = fakeFighter(430);
    const opp = fakeFighter(520, Engine.STATE.DASH);
    const inp = g.step(self, opp);
    if (inp.down || inp.dash) reads++;
  }
  assert.ok(reads > 10, 'dash habit is read frequently: ' + reads + '/30');
});

test('EchoGhost returns well-formed inputs every frame', () => {
  const profile = EchoAI.analyzeHabits(scriptedRecorder());
  const g = new EchoAI.EchoGhost(profile, { level: 1, seed: 1 });
  for (let i = 0; i < 500; i++) {
    const inp = g.step(fakeFighter(430), fakeFighter(490 + (i % 50)));
    for (const k of ['left', 'right', 'up', 'down', 'light', 'heavy', 'dash', 'throw', 'special']) {
      assert.equal(typeof inp[k], 'boolean', k + ' is boolean');
    }
  }
});

// ------------------------------------------------------------- SparringAI
test('SparringAI produces valid deterministic inputs', () => {
  function run() {
    const ai = new EchoAI.SparringAI(777);
    const out = [];
    for (let i = 0; i < 300; i++) {
      out.push(JSON.stringify(ai.step(fakeFighter(700), fakeFighter(430 + (i % 80)))));
    }
    return out.join('|');
  }
  assert.equal(run(), run(), 'same seed => same behavior');
});

test('SparringAI approaches a distant opponent', () => {
  const ai = new EchoAI.SparringAI(777);
  let approached = false;
  for (let i = 0; i < 60; i++) {
    const inp = ai.step(fakeFighter(700), fakeFighter(300));
    if (inp.left) { approached = true; break; }
  }
  assert.ok(approached, 'walks toward distant opponent');
});

// ------------------------------------------------------------- GuidedDemo
test('GuidedDemo is deterministic across instances', () => {
  function run() {
    const d = new EchoAI.GuidedDemo(20260214);
    const out = [];
    for (let f = 0; f < 400; f++) {
      out.push(JSON.stringify(d.playerInput(fakeFighter(430), fakeFighter(490), f)));
    }
    return out.join('|');
  }
  assert.equal(run(), run());
});

test('GuidedDemo scripted player throws strikes at close range', () => {
  const d = new EchoAI.GuidedDemo(20260214);
  let attacks = 0;
  for (let f = 0; f < 400; f++) {
    const inp = d.playerInput(fakeFighter(430), fakeFighter(470), f);
    if (inp.light || inp.heavy) attacks++;
  }
  assert.ok(attacks > 10, 'exhibition script is active: ' + attacks);
});

// -------------------------------------------------- full echo bout integration
test('echo trained on round 1 fights deterministically in round 2', () => {
  function runBout() {
    const m = new Engine.Match({ roundsToWin: 99, seed: 1000 });
    const rec = new Engine.RoundRecorder(1);
    const spar = new EchoAI.SparringAI(777);
    // round 1: scripted habit-heavy player (dash-jab spam) vs sparring AI
    for (let i = 0; i < Engine.ROUND_INTRO_FRAMES; i++) m.step(blank(), blank());
    let guard = 0;
    while (m.phase === 'fight' && guard < 4000) {
      const dist = Math.abs(m.p2.x - m.p1.x);
      const inp = blank();
      if (dist > 70) inp.right = true;
      else if (guard % 40 === 20) inp.dash = true;       // dash-in…
      else if (guard % 40 === 34) inp.light = true;      // …jab 14f later
      else if (dist > 50) inp.right = true;
      const ai = spar.step(m.p2, m.p1);
      m.step(inp, ai);
      if (m.phase === 'fight') rec.record(inp, m.p1, m.p2);
      guard++;
    }
    const profile = EchoAI.analyzeHabits(rec);
    const display = EchoAI.profileToDisplay(profile);
    // round 2 vs the echo
    m.nextRound();
    for (let i = 0; i < Engine.ROUND_INTRO_FRAMES; i++) m.step(blank(), blank());
    const echo = new EchoAI.EchoGhost(profile, { level: 1, seed: 143 });
    const log = [];
    guard = 0;
    while (m.phase === 'fight' && guard < 4000) {
      const inp = blank();
      if (guard % 24 === 0) inp.light = true;
      const ai = echo.step(m.p2, m.p1);
      const snap = m.step(inp, ai);
      log.push(JSON.stringify([snap.p1.x, snap.p1.health, snap.p2.x, snap.p2.health, snap.p1.state, snap.p2.state]));
      guard++;
    }
    return { display, log: log.join('|'), profile };
  }
  const a = runBout();
  const b = runBout();
  assert.equal(a.log, b.log, 'echo bout is fully deterministic');
  assert.ok(a.display.startsWith('Adapting to:'), 'counter-profile displayed: ' + a.display);
  assert.ok(a.profile.dashJabRatio > 0.2, 'dash-jab habit learned: ' + a.profile.dashJabRatio);
});

// ------------------------------------------- v4: throw & special habit tracking
test('analyzeHabits tracks throw and special ratios', () => {
  const rec = new Engine.RoundRecorder(1);
  for (let k = 1; k <= 100; k++) {
    const inp = blank();
    if (k % 10 === 0) inp.light = true;       // 10 lights
    if (k % 25 === 0) inp.throw = true;       // 4 throws
    if (k === 50) inp.special = true;         // 1 special
    rec.record(inp, fakeFighter(430), fakeFighter(490));
  }
  const p = EchoAI.analyzeHabits(rec);
  assert.equal(p.attackCount, 15);
  assert.ok(Math.abs(p.throwRatio - 4 / 15) < 1e-9, 'throwRatio ' + p.throwRatio);
  assert.ok(Math.abs(p.specialRatio - 1 / 15) < 1e-9, 'specialRatio ' + p.specialRatio);
  assert.ok(Math.abs(p.lightRatio - 10 / 15) < 1e-9, 'lightRatio ' + p.lightRatio);
});

test('profileToDisplay surfaces Throw-Spam and Surge-Spam habits', () => {
  const text = EchoAI.profileToDisplay({
    dashJabRatio: 0, jumpInRatio: 0, heavyRatio: 0.1, blockRatio: 0.05,
    throwRatio: 0.4, specialRatio: 0.3, aggression: 0.5
  });
  assert.equal(text, 'Adapting to: Throw-Spam 40% · Surge-Spam 30%');
});

// ------------------------------------- v5: P0-2 every dominant habit displays
test('P0-2: Light-spam profile displays Light-Spam, not Balanced', () => {
  const text = EchoAI.profileToDisplay({
    dashJabRatio: 0, jumpInRatio: 0, lightRatio: 1.0, heavyRatio: 0,
    blockRatio: 0, throwRatio: 0, specialRatio: 0, aggression: 0.9
  });
  assert.equal(text, 'Adapting to: Light-Spam 100%');
});

test('P0-2: Heavy-spam profile displays Heavy-Spam', () => {
  const text = EchoAI.profileToDisplay({
    dashJabRatio: 0, jumpInRatio: 0, lightRatio: 0, heavyRatio: 1.0,
    blockRatio: 0, throwRatio: 0, specialRatio: 0, aggression: 0.9
  });
  assert.equal(text, 'Adapting to: Heavy-Spam 100%');
});

test('P0-2: Guard-heavy profile displays Turtle as the dominant label', () => {
  const text = EchoAI.profileToDisplay({
    dashJabRatio: 0, jumpInRatio: 0, lightRatio: 0.1, heavyRatio: 0,
    blockRatio: 0.9, throwRatio: 0, specialRatio: 0, aggression: 0.2
  });
  assert.equal(text, 'Adapting to: Turtle 90% · Light-Spam 10%');
});

test('P0-2: Throw-spam profile displays Throw-Spam', () => {
  const text = EchoAI.profileToDisplay({
    dashJabRatio: 0, jumpInRatio: 0, lightRatio: 0, heavyRatio: 0,
    blockRatio: 0, throwRatio: 1.0, specialRatio: 0, aggression: 0.9
  });
  assert.equal(text, 'Adapting to: Throw-Spam 100%');
});

test('P0-2: Balanced profile still falls back to Balanced', () => {
  // No habit above the 0.05 display threshold: a passive, mixed round.
  const text = EchoAI.profileToDisplay({
    dashJabRatio: 0.02, jumpInRatio: 0.01, lightRatio: 0.04, heavyRatio: 0.03,
    blockRatio: 0.02, throwRatio: 0.01, specialRatio: 0, aggression: 0.5
  });
  assert.equal(text, 'Adapting to: Balanced 50%');
});

test('P0-2: lightRatio is tracked from a real light-spam round and displayed', () => {
  const rec = new Engine.RoundRecorder(1);
  for (let k = 1; k <= 300; k++) {
    const inp = blank();
    if (k % 10 === 0) inp.light = true; // pure light spam
    rec.record(inp, fakeFighter(430), fakeFighter(490));
  }
  const p = EchoAI.analyzeHabits(rec);
  assert.equal(p.lightRatio, 1.0, 'all attacks are lights');
  const text = EchoAI.profileToDisplay(p);
  assert.ok(text.indexOf('Light-Spam') !== -1, 'display names Light-Spam: ' + text);
  assert.ok(text.indexOf('Balanced') === -1, 'no misleading Balanced label: ' + text);
});

test('blankInput includes throw and special keys', () => {
  const inp = EchoAI.blankInput();
  assert.equal(inp.throw, false);
  assert.equal(inp.special, false);
  assert.equal(Object.keys(inp).length, 9);
});

// ------------------------------------- v4: Echo Ghost adapts to throw habits
test('EchoGhost techs or dashes away against throw-spam players', () => {
  const profile = {
    jumpRatio: 0, dashJabRatio: 0, heavyRatio: 0.3, lightRatio: 0.3,
    throwRatio: 0.4, specialRatio: 0, blockRatio: 0, attackCadence: 1.5,
    favoriteRange: 50, aggression: 0.7, jumpInRatio: 0, punishableRatio: 0,
    rangeBuckets: { close: 1, mid: 0, far: 0 }
  };
  const g = new EchoAI.EchoGhost(profile, { level: 3, seed: 99 });
  let responses = 0;
  for (let i = 0; i < 30; i++) {
    const self = fakeFighter(430);
    const opp = fakeFighter(470, Engine.STATE.ATTACK);
    opp.move = 'throw';
    opp.moveFrame = 1;
    const inp = g.step(self, opp);
    if (inp.throw || inp.dash) responses++;
  }
  assert.ok(responses > 15, 'throw habit is answered with techs/dashes: ' + responses + '/30');
});

test('EchoGhost crouch-blocks against surge-spam players', () => {
  const profile = {
    jumpRatio: 0, dashJabRatio: 0, heavyRatio: 0.3, lightRatio: 0.3,
    throwRatio: 0, specialRatio: 0.3, blockRatio: 0, attackCadence: 1.5,
    favoriteRange: 90, aggression: 0.7, jumpInRatio: 0, punishableRatio: 0,
    rangeBuckets: { close: 0, mid: 1, far: 0 }
  };
  const g = new EchoAI.EchoGhost(profile, { level: 3, seed: 7 });
  let blocks = 0;
  for (let i = 0; i < 20; i++) {
    const self = fakeFighter(430);
    const opp = fakeFighter(510, Engine.STATE.ATTACK);
    opp.move = 'special';
    opp.moveFrame = 2;
    const inp = g.step(self, opp);
    if (inp.down) blocks++;
  }
  assert.ok(blocks >= 15, 'surge habit is crouch-blocked: ' + blocks + '/20');
});

test('EchoGhost fires its own Echo Surge when meter is full', () => {
  const profile = {
    jumpRatio: 0, dashJabRatio: 0, heavyRatio: 0.5, lightRatio: 0.5,
    throwRatio: 0, specialRatio: 0, blockRatio: 0, attackCadence: 0.5,
    favoriteRange: 40, aggression: 0.5, jumpInRatio: 0, punishableRatio: 0,
    rangeBuckets: { close: 1, mid: 0, far: 0 }
  };
  function countSpecials(meter) {
    const g = new EchoAI.EchoGhost(profile, { level: 2, seed: 4242 });
    let specials = 0;
    for (let i = 0; i < 200; i++) {
      const self = fakeFighter(430);
      self.meter = meter;
      const opp = fakeFighter(530); // mid range
      const inp = g.step(self, opp);
      if (inp.special) specials++;
    }
    return specials;
  }
  const withMeter = countSpecials(100);
  const withoutMeter = countSpecials(0);
  assert.ok(withMeter > 0, 'full meter produces Echo Surge attempts: ' + withMeter);
  assert.equal(withoutMeter, 0, 'no surge without meter');
});

test('SparringAI mixes in throws at close range', () => {
  const ai = new EchoAI.SparringAI(777);
  let throws = 0;
  for (let i = 0; i < 300; i++) {
    const inp = ai.step(fakeFighter(430), fakeFighter(470));
    if (inp.throw) throws++;
  }
  assert.ok(throws > 0, 'sparring partner throws at close range: ' + throws);
});
