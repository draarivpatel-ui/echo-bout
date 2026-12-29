'use strict';
/* v13 tests: Combat-Feel & Visual-Spectacle Upgrade.
 * Covers: strike telegraph info purity (startup-frame detection, progress
 * curve, direction), parry stance indicator (frame countdown, null when
 * inactive), combo rank tier mapping (CLEAN/SHARP/PHANTOM/UNTOUCHABLE
 * thresholds), reduced-motion guards in renderer and engine helpers,
 * renderer method presence, audio export presence, app wiring, SW cache
 * bump to echo-bout-v17, and zero em/en dashes in changed files.
 * Run with: node --test tests/ */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Engine = require('../src/engine.js');

const ROOT = path.join(__dirname, '..');
function read(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }

const engineSrc = read('src/engine.js');
const rendererSrc = read('src/renderer.js');
const audioSrc = read('src/audio.js');
const appSrc = read('src/app.js');
const swSrc = read('sw.js');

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

// ================================================== combo rank tier mapping
test('v13: comboRankTier returns empty below 2 hits', () => {
  assert.equal(Engine.comboRankTier(0), '');
  assert.equal(Engine.comboRankTier(1), '');
  assert.equal(Engine.comboRankTier(undefined), '');
  assert.equal(Engine.comboRankTier(null), '');
});

test('v13: comboRankTier maps 2 hits to CLEAN', () => {
  assert.equal(Engine.comboRankTier(2), 'CLEAN');
});

test('v13: comboRankTier maps 3 hits to SHARP', () => {
  assert.equal(Engine.comboRankTier(3), 'SHARP');
});

test('v13: comboRankTier maps 4 and 5 hits to PHANTOM', () => {
  assert.equal(Engine.comboRankTier(4), 'PHANTOM');
  assert.equal(Engine.comboRankTier(5), 'PHANTOM');
});

test('v13: comboRankTier maps 6+ hits to UNTOUCHABLE', () => {
  assert.equal(Engine.comboRankTier(6), 'UNTOUCHABLE');
  assert.equal(Engine.comboRankTier(10), 'UNTOUCHABLE');
  assert.equal(Engine.comboRankTier(100), 'UNTOUCHABLE');
});

test('v13: comboRankTier is a pure function (same input, same output)', () => {
  for (let n = 0; n < 20; n++) {
    assert.equal(Engine.comboRankTier(n), Engine.comboRankTier(n));
  }
});

test('v13: COMBO_RANK_TIERS is exported with expected thresholds', () => {
  const tiers = Engine.COMBO_RANK_TIERS;
  assert.ok(Array.isArray(tiers));
  assert.equal(tiers.length, 4);
  assert.equal(tiers[0].min, 2);
  assert.equal(tiers[0].rank, 'CLEAN');
  assert.equal(tiers[1].min, 3);
  assert.equal(tiers[1].rank, 'SHARP');
  assert.equal(tiers[2].min, 4);
  assert.equal(tiers[2].rank, 'PHANTOM');
  assert.equal(tiers[3].min, 6);
  assert.equal(tiers[3].rank, 'UNTOUCHABLE');
});

// ================================================== strike telegraph info
test('v13: strikeTelegraphInfo returns null for non-attacking fighter', () => {
  const m = fightMatch({ seed: 1 });
  const snap = m.snapshot();
  assert.equal(Engine.strikeTelegraphInfo(snap.p1), null);
  assert.equal(Engine.strikeTelegraphInfo(snap.p2), null);
  assert.equal(Engine.strikeTelegraphInfo(null), null);
  assert.equal(Engine.strikeTelegraphInfo(undefined), null);
});

test('v13: strikeTelegraphInfo detects light attack startup frames', () => {
  const m = fightMatch({ seed: 1, p1x: 400, p2x: 560 });
  // P1 starts a light attack (4f startup).
  m.step(input({ light: true }), blank());
  const snap = m.snapshot();
  const tg = Engine.strikeTelegraphInfo(snap.p1);
  assert.ok(tg, 'telegraph present during startup');
  assert.equal(tg.move, 'light');
  assert.equal(tg.totalStartup, 4);
  assert.ok(tg.framesUntilActive >= 1 && tg.framesUntilActive <= 4,
    'framesUntilActive in [1,4], got ' + tg.framesUntilActive);
  assert.equal(tg.direction, snap.p1.facing);
  assert.ok(tg.progress >= 0 && tg.progress < 1, 'progress in [0,1)');
});

test('v13: strikeTelegraphInfo returns null once attack is active', () => {
  const m = fightMatch({ seed: 1, p1x: 400, p2x: 900 }); // far apart: whiff
  m.step(input({ light: true }), blank());
  // Step through the 4 startup frames + into active frames.
  for (let i = 0; i < 6; i++) m.step(blank(), blank());
  const snap = m.snapshot();
  // By now the light attack (4 startup + 3 active = 7 frames) may be in
  // active or recovery; telegraph must be null in either case.
  const tg = Engine.strikeTelegraphInfo(snap.p1);
  if (snap.p1.state === Engine.STATE.ATTACK && snap.p1.moveFrame >= 4) {
    assert.equal(tg, null, 'no telegraph during active/recovery frames');
  }
});

test('v13: strikeTelegraphInfo returns null after hit connects', () => {
  const m = fightMatch({ seed: 1, p1x: 520, p2x: 580 }); // close range
  m.step(input({ light: true }), blank());
  // Step until the hit connects.
  for (let i = 0; i < 12; i++) {
    m.step(blank(), blank());
    const s = m.snapshot();
    if (s.p1.hitConnected) {
      assert.equal(Engine.strikeTelegraphInfo(s.p1), null,
        'no telegraph after hit connects');
      return;
    }
  }
  // If we get here the hit never connected (unexpected for close-range light).
  assert.ok(false, 'expected light hit to connect at this range');
});

test('v13: strikeTelegraphInfo progress advances monotonically during startup', () => {
  const m = fightMatch({ seed: 1, p1x: 400, p2x: 900 });
  m.step(input({ heavy: true }), blank()); // heavy has 10f startup
  const progressions = [];
  for (let i = 0; i < 10; i++) {
    const s = m.snapshot();
    const tg = Engine.strikeTelegraphInfo(s.p1);
    if (tg) progressions.push(tg.progress);
    m.step(blank(), blank());
  }
  assert.ok(progressions.length >= 2, 'captured multiple startup frames');
  for (let i = 1; i < progressions.length; i++) {
    assert.ok(progressions[i] >= progressions[i - 1],
      'progress is monotonically non-decreasing');
  }
});

// ================================================== parry stance indicator
test('v13: parryWindowInfo returns null when not dashing', () => {
  const m = fightMatch({ seed: 1 });
  const snap = m.snapshot();
  assert.equal(Engine.parryWindowInfo(snap.p1), null);
  assert.equal(Engine.parryWindowInfo(null), null);
});

test('v13: parryWindowInfo returns active stance during early dash frames', () => {
  const m = fightMatch({ seed: 1 });
  m.step(input({ dash: true }), blank());
  const snap = m.snapshot();
  assert.equal(snap.p1.state, Engine.STATE.DASH);
  assert.ok(snap.p1.parryActive, 'parryActive during early dash');
  const pw = Engine.parryWindowInfo(snap.p1);
  assert.ok(pw, 'parry stance info present');
  assert.equal(pw.active, true);
  assert.equal(pw.totalFrames, Engine.PARRY_WINDOW);
  assert.ok(pw.framesLeft >= 1 && pw.framesLeft <= Engine.PARRY_WINDOW,
    'framesLeft in [1,' + Engine.PARRY_WINDOW + '], got ' + pw.framesLeft);
});

test('v13: parryWindowInfo framesLeft decreases across dash frames', () => {
  const m = fightMatch({ seed: 1 });
  m.step(input({ dash: true }), blank());
  const leftValues = [];
  for (let i = 0; i < Engine.PARRY_WINDOW + 2; i++) {
    const s = m.snapshot();
    const pw = Engine.parryWindowInfo(s.p1);
    if (pw) leftValues.push(pw.framesLeft);
    m.step(blank(), blank());
  }
  assert.ok(leftValues.length >= 2, 'captured multiple parry frames');
  for (let i = 1; i < leftValues.length; i++) {
    assert.ok(leftValues[i] < leftValues[i - 1],
      'framesLeft strictly decreases across the stance');
  }
});

test('v13: parryWindowInfo returns null after parry stance expires', () => {
  const m = fightMatch({ seed: 1 });
  m.step(input({ dash: true }), blank());
  // Step past the parry stance (PARRY_WINDOW frames) but still in dash.
  for (let i = 0; i < Engine.PARRY_WINDOW + 1; i++) m.step(blank(), blank());
  const snap = m.snapshot();
  if (snap.p1.state === Engine.STATE.DASH) {
    assert.equal(Engine.parryWindowInfo(snap.p1), null,
      'no parry stance info after the stance frames expire');
  }
});

// ================================================== snapshot additive field
test('v13: fighter snapshot includes dashFrame field', () => {
  const m = fightMatch({ seed: 1 });
  m.step(input({ dash: true }), blank());
  const snap = m.snapshot();
  assert.ok(typeof snap.p1.dashFrame === 'number',
    'dashFrame is a number in the snapshot');
});

// ================================================== reduced-motion guards
test('v13: renderer addImpactSparks has a reduced-motion guard', () => {
  const m = rendererSrc.match(/Renderer\.prototype\.addImpactSparks\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'addImpactSparks method found');
  assert.ok(/if \(this\.reducedMotion\) return;/.test(m[1]),
    'early-returns under reducedMotion (moving sparks fully suppressed since v13.1)');
});

test('v13: renderer triggerHitFlash refuses under reduced motion', () => {
  const m = rendererSrc.match(/Renderer\.prototype\.triggerHitFlash\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'triggerHitFlash method found');
  assert.ok(/if \(this\.reducedMotion\) return;/.test(m[1]),
    'early-returns under reducedMotion');
});

test('v13: renderer drawStrikeTelegraphs has a reduced-motion static path', () => {
  const m = rendererSrc.match(/Renderer\.prototype\.drawStrikeTelegraphs\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'drawStrikeTelegraphs method found');
  assert.ok(/reducedMotion/.test(m[1]), 'respects reducedMotion');
});

test('v13: renderer drawDashTrail has a reduced-motion static path', () => {
  const m = rendererSrc.match(/Renderer\.prototype\.drawDashTrail\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'drawDashTrail method found');
  assert.ok(/reducedMotion/.test(m[1]), 'respects reducedMotion');
});

test('v13: renderer drawComboRank has a reduced-motion static rise', () => {
  const m = rendererSrc.match(/Renderer\.prototype\.drawComboRank\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'drawComboRank method found');
  assert.ok(/reducedMotion/.test(m[1]), 'respects reducedMotion');
});

test('v13: renderer parry ring uses Engine.parryWindowInfo', () => {
  assert.ok(/Engine\.parryWindowInfo\(f\)/.test(rendererSrc),
    'drawFighter calls Engine.parryWindowInfo');
});

test('v13: renderer telegraph uses Engine.strikeTelegraphInfo', () => {
  assert.ok(/Engine\.strikeTelegraphInfo\(f\)/.test(rendererSrc),
    'drawStrikeTelegraphs calls Engine.strikeTelegraphInfo');
});

// ================================================== renderer method presence
test('v13: renderer defines all new v13 methods', () => {
  for (const name of ['addImpactSparks', 'triggerHitFlash', 'setComboRank',
    'drawImpactSparks', 'drawStrikeTelegraphs', 'drawDashTrail',
    'drawHitFlash', 'drawComboRank']) {
    assert.ok(
      new RegExp('Renderer\\.prototype\\.' + name + '\\s*=').test(rendererSrc),
      'renderer defines ' + name);
  }
});

test('v13: renderer draw() calls the new v13 draw methods', () => {
  const drawBody = rendererSrc.match(/Renderer\.prototype\.draw\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(drawBody, 'draw method found');
  assert.ok(/drawStrikeTelegraphs\(snap\)/.test(drawBody[1]),
    'draw calls drawStrikeTelegraphs');
  assert.ok(/drawImpactSparks\(\)/.test(drawBody[1]),
    'draw calls drawImpactSparks');
  assert.ok(/drawDashTrail\(/.test(drawBody[1]),
    'draw calls drawDashTrail');
  assert.ok(/drawHitFlash\(t\)/.test(drawBody[1]),
    'draw calls drawHitFlash');
  assert.ok(/drawComboRank\(t\)/.test(drawBody[1]),
    'draw calls drawComboRank');
});

test('v13: renderer tickSim advances v13 timers', () => {
  const m = rendererSrc.match(/Renderer\.prototype\.tickSim\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'tickSim method found');
  assert.ok(/hitFlashFrames/.test(m[1]), 'tickSim decrements hitFlashFrames');
  assert.ok(/comboRankFrames/.test(m[1]), 'tickSim decrements comboRankFrames');
});

// ================================================== audio exports
test('v13: audio.js exports parryClang and comboChime', () => {
  assert.ok(/parryClang:\s*function/.test(audioSrc), 'parryClang exported');
  assert.ok(/comboChime:\s*function/.test(audioSrc), 'comboChime exported');
});

test('v13: comboChime escalates across tiers (more tones at higher tiers)', () => {
  const m = audioSrc.match(/comboChime:\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n    \}/);
  assert.ok(m, 'comboChime body found');
  // Tier gates: t >= 1, t >= 2, t >= 3 each add a tone.
  assert.ok(/t >= 1/.test(m[1]), 'tier 1 gate present');
  assert.ok(/t >= 2/.test(m[1]), 'tier 2 gate present');
  assert.ok(/t >= 3/.test(m[1]), 'tier 3 gate present');
});

// ================================================== app wiring
test('v13: app.js wires parryClang on parry events', () => {
  assert.ok(/EchoAudio\.parryClang\(\)/.test(appSrc),
    'playEventSounds calls EchoAudio.parryClang on parry');
});

test('v13: app.js wires comboChime on combo events', () => {
  assert.ok(/EchoAudio\.comboChime\(/.test(appSrc),
    'playEventSounds calls EchoAudio.comboChime on combo');
});

test('v13: app.js triggers hit flash and impact sparks on hit events', () => {
  assert.ok(/triggerHitFlash\(/.test(appSrc), 'app calls triggerHitFlash');
  assert.ok(/addImpactSparks\(/.test(appSrc), 'app calls addImpactSparks');
});

test('v13: app.js sets combo rank callout on combo events', () => {
  assert.ok(/setComboRank\(/.test(appSrc), 'app calls setComboRank');
  assert.ok(/Engine\.comboRankTier\(/.test(appSrc),
    'app uses Engine.comboRankTier for the callout');
});

// ================================================== SW cache bump
test('v13: SW cache is echo-bout-v18', () => {
  assert.ok(swSrc.indexOf("'echo-bout-v18'") !== -1, 'SW cache is echo-bout-v18');
  assert.ok(swSrc.indexOf("'echo-bout-v16'") === -1, 'old v16 cache name gone');
  assert.ok(swSrc.indexOf("'echo-bout-v15'") === -1, 'old v15 cache name gone');
});

// ================================================== hygiene
test('v13: zero em/en dashes in changed files', () => {
  for (const [name, src] of [
    ['engine.js', engineSrc], ['renderer.js', rendererSrc],
    ['audio.js', audioSrc], ['app.js', appSrc], ['sw.js', swSrc]
  ]) {
    assert.ok(src.indexOf('\u2014') === -1 && src.indexOf('\u2013') === -1,
      name + ' has zero em/en dashes');
  }
});

test('v13: engine helpers are DOM-free (no document/window/canvas refs)', () => {
  // The v13 helper functions must not introduce DOM references into engine.js.
  const helperSection = engineSrc.match(/v13 presentation helpers[\s\S]*?return \{/);
  assert.ok(helperSection, 'v13 helper section found');
  assert.ok(!/\bdocument\b/.test(helperSection[0]), 'no document in helpers');
  assert.ok(!/\bwindow\b/.test(helperSection[0]), 'no window in helpers');
  assert.ok(!/getContext|requestAnimationFrame/.test(helperSection[0]),
    'no canvas/RAF in helpers');
});

test('v13: engine helpers do not use Math.random', () => {
  const helperSection = engineSrc.match(/v13 presentation helpers[\s\S]*?return \{/);
  assert.ok(helperSection, 'v13 helper section found');
  assert.ok(!/Math\.random/.test(helperSection[0]),
    'zero Math.random in v13 helpers');
});

test('v13: simulation determinism preserved (same seed, same snapshot sequence)', () => {
  function runBout() {
    const m = fightMatch({ seed: 42, p1x: 480, p2x: 560 });
    const frames = [];
    for (let i = 0; i < 120; i++) {
      const inp = i % 30 === 0 ? input({ light: true }) :
        (i % 45 === 0 ? input({ dash: true }) : blank());
      m.step(inp, blank());
      const s = m.snapshot();
      frames.push({
        p1x: s.p1.x, p1health: s.p1.health, p1state: s.p1.state,
        p2x: s.p2.x, p2health: s.p2.health, p2state: s.p2.state,
        hitstop: s.hitstopFrames, phase: s.phase
      });
    }
    return frames;
  }
  const a = runBout();
  const b = runBout();
  assert.deepEqual(a, b, 'identical snapshot sequences for same seed');
});
