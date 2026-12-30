'use strict';
/* v14 tests: P0-1 (Round 1 emerging-habit indicator), P0-2 (rotating
 * control hints), P1-1 (input buffering), P1-2 (ECHO_READ_COOLDOWN 30),
 * P1-3 (Guided Demo recommended highlight), P2-1 (throw-tech prompt),
 * SW cache bump to echo-bout-v26.
 *
 * Run with: node --test tests/ */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Engine = require('../src/engine.js');
const EchoAI = require('../src/echo_ai.js');

const ROOT = path.join(__dirname, '..');
function read(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }

const engineSrc = read('src/engine.js');
const echoSrc = read('src/echo_ai.js');
const rendererSrc = read('src/renderer.js');
const appSrc = read('src/app.js');
const htmlSrc = read('index.html');
const cssSrc = read('styles.css');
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

// ================================================== P1-2: ECHO_READ_COOLDOWN = 30
test('v14 P1-2: ECHO_READ_COOLDOWN is exactly 30 (lowered from 45)', () => {
  assert.equal(Engine.ECHO_READ_COOLDOWN, 30,
    'cooldown lowered from 45 to 30 for punchier read chaining');
});

test('v14 P1-2: echoRead fires again after exactly 30 frames', () => {
  const m = fightMatch({ seed: 42 });
  assert.ok(m.tryEchoRead('ANTI-AIR'), 'first read fires');
  assert.equal(m.echoReadCooldown, 30, 'cooldown set to 30');
  // Step 29 frames: cooldown should still be > 0.
  for (let i = 0; i < 29; i++) m.step(blank(), blank());
  assert.ok(m.echoReadCooldown > 0, 'cooldown still active after 29 frames');
  assert.ok(!m.tryEchoRead('PARRY'), 'second read blocked during cooldown');
  // Step 1 more frame: cooldown expires.
  m.step(blank(), blank());
  assert.equal(m.echoReadCooldown, 0, 'cooldown expired after 30 frames');
  assert.ok(m.tryEchoRead('PARRY'), 'second read fires after cooldown');
});

test('v14 P1-2: engine.js source has ECHO_READ_COOLDOWN = 30', () => {
  assert.ok(/ECHO_READ_COOLDOWN = 30/.test(engineSrc),
    'engine.js declares ECHO_READ_COOLDOWN = 30');
  assert.ok(!/ECHO_READ_COOLDOWN = 45/.test(engineSrc),
    'old value 45 is gone from engine.js');
});

// ================================================== P1-1: input buffering
test('v14 P1-1: INPUT_BUFFER_FRAMES is exported and equals 8', () => {
  assert.equal(Engine.INPUT_BUFFER_FRAMES, 8,
    'input buffer window is 8 frames');
});

test('v14 P1-1: Fighter constructor initializes bufferedMove and bufferFrames', () => {
  const f = new Engine.Fighter(1, 100, 1);
  assert.equal(f.bufferedMove, null, 'bufferedMove starts null');
  assert.equal(f.bufferFrames, 0, 'bufferFrames starts 0');
});

test('v14 P1-1: Fighter.reset clears bufferedMove and bufferFrames', () => {
  const f = new Engine.Fighter(1, 100, 1);
  f.bufferedMove = 'light';
  f.bufferFrames = 5;
  f.reset(200, -1);
  assert.equal(f.bufferedMove, null, 'bufferedMove cleared on reset');
  assert.equal(f.bufferFrames, 0, 'bufferFrames cleared on reset');
});

test('v14 P1-1: attack pressed during recovery is buffered and fires on recovery end', () => {
  const m = fightMatch({ seed: 42 });
  // Position fighters far apart so attacks whiff (no hitstop interference).
  m.p1.x = 200; m.p2.x = 800;

  // P1 starts a light attack (startup 4, active 3, recovery 8 = 15 total).
  m.step(input({ light: true }), blank());
  assert.equal(m.p1.state, Engine.STATE.ATTACK, 'P1 is attacking');
  assert.equal(m.p1.move, 'light', 'P1 is doing a light');

  // Step through startup + active (7 frames) to reach recovery.
  for (let i = 0; i < 7; i++) m.step(blank(), blank());
  assert.equal(m.p1.state, Engine.STATE.ATTACK, 'P1 still attacking');
  assert.ok(m.p1.moveFrame >= 7, 'P1 is in recovery frames');

  // Press heavy during recovery: should be buffered, not dropped.
  m.step(input({ heavy: true }), blank());
  assert.equal(m.p1.bufferedMove, 'heavy', 'heavy buffered during recovery');
  assert.ok(m.p1.bufferFrames > 0, 'buffer frames remaining');
  assert.equal(m.p1.state, Engine.STATE.ATTACK, 'P1 still in first attack');

  // Step until the first attack completes. The buffered heavy should fire.
  let heavyFired = false;
  for (let i = 0; i < 20; i++) {
    m.step(blank(), blank());
    if (m.p1.state === Engine.STATE.ATTACK && m.p1.move === 'heavy') {
      heavyFired = true;
      break;
    }
  }
  assert.ok(heavyFired, 'buffered heavy fired after light recovery ended');
});

test('v14 P1-1: buffered input expires after INPUT_BUFFER_FRAMES frames', () => {
  const m = fightMatch({ seed: 42 });
  m.p1.x = 200; m.p2.x = 800; // far apart, attacks whiff

  // Start a heavy attack (startup 10, active 4, recovery 17 = 31 total).
  m.step(input({ heavy: true }), blank());
  assert.equal(m.p1.move, 'heavy', 'P1 doing heavy');

  // Step to early recovery (frame 14 = startup+active).
  for (let i = 0; i < 14; i++) m.step(blank(), blank());

  // Buffer a light on the first recovery frame.
  m.step(input({ light: true }), blank());
  assert.equal(m.p1.bufferedMove, 'light', 'light buffered');
  assert.equal(m.p1.bufferFrames, Engine.INPUT_BUFFER_FRAMES, 'buffer at max');

  // Step INPUT_BUFFER_FRAMES frames: buffer should expire.
  for (let i = 0; i < Engine.INPUT_BUFFER_FRAMES; i++) m.step(blank(), blank());
  assert.equal(m.p1.bufferedMove, null, 'buffer expired after window');
  assert.equal(m.p1.bufferFrames, 0, 'buffer frames depleted');
});

test('v14 P1-1: attack pressed during hitstun is buffered and fires on stun end', () => {
  // Directly test via state manipulation for determinism. Use stunFrames=5
  // so the stun ends within the 8-frame buffer window.
  const m2 = fightMatch({ seed: 42 });
  m2.p1.state = Engine.STATE.HITSTUN;
  m2.p1.stunFrames = 5;
  m2.p1.stateFrame = 0;
  m2.step(input({ light: true }), blank());
  assert.equal(m2.p1.bufferedMove, 'light', 'light buffered during hitstun');
  assert.ok(m2.p1.bufferFrames > 0, 'buffer frames set');

  // Step through the remaining stun frames. The buffered light should fire.
  let fired = false;
  for (let i = 0; i < 15; i++) {
    m2.step(blank(), blank());
    if (m2.p1.state === Engine.STATE.ATTACK && m2.p1.move === 'light') {
      fired = true;
      break;
    }
  }
  assert.ok(fired, 'buffered light fired when hitstun ended');
});

test('v14 P1-1: no buffering during actionable states (idle/walk/crouch/jump)', () => {
  const m = fightMatch({ seed: 42 });
  // P1 is idle. Press light: should start attack immediately, not buffer.
  m.step(input({ light: true }), blank());
  assert.equal(m.p1.state, Engine.STATE.ATTACK, 'attack started immediately');
  assert.equal(m.p1.bufferedMove, null, 'nothing buffered during idle');
});

test('v14 P1-1: snapshot exposes bufferedMove and bufferFrames', () => {
  const m = fightMatch({ seed: 42 });
  m.p1.state = Engine.STATE.HITSTUN;
  m.p1.stunFrames = 10;
  m.step(input({ heavy: true }), blank());
  const snap = m.snapshot();
  assert.equal(snap.p1.bufferedMove, 'heavy', 'snapshot exposes bufferedMove');
  assert.ok(snap.p1.bufferFrames > 0, 'snapshot exposes bufferFrames');
});

test('v14 P1-1: buffering is deterministic (same inputs, same outcome)', () => {
  function run() {
    const m = fightMatch({ seed: 42 });
    m.p1.x = 200; m.p2.x = 800; // far apart, attacks whiff
    m.step(input({ light: true }), blank());
    for (let i = 0; i < 7; i++) m.step(blank(), blank());
    m.step(input({ heavy: true }), blank());
    const frames = [];
    for (let i = 0; i < 20; i++) {
      m.step(blank(), blank());
      frames.push(m.p1.state + ':' + m.p1.move + ':' + m.p1.moveFrame);
    }
    return frames.join('|');
  }
  assert.equal(run(), run(), 'buffering is bit-identical across runs');
});

test('v14 P1-1: zero Math.random in engine.js', () => {
  assert.ok(!/Math\.random\s*\(/.test(engineSrc),
    'zero Math.random() calls in engine.js');
});

// ================================================== P0-1: emergingHabitStatus
test('v14 P0-1: emergingHabitStatus is exported from echo_ai.js', () => {
  assert.equal(typeof EchoAI.emergingHabitStatus, 'function',
    'emergingHabitStatus is exported');
});

test('v14 P0-1: emergingHabitStatus returns null for null profile', () => {
  assert.equal(EchoAI.emergingHabitStatus(null), null);
  assert.equal(EchoAI.emergingHabitStatus(undefined), null);
});

test('v14 P0-1: emergingHabitStatus returns null for minimal data (< 30 frames)', () => {
  const profile = { totalFrames: 10, jumpInRatio: 0.5, dashJabRatio: 0 };
  assert.equal(EchoAI.emergingHabitStatus(profile), null,
    'too little data returns null');
});

test('v14 P0-1: emergingHabitStatus returns "reading your style" for balanced profile', () => {
  const profile = {
    totalFrames: 100,
    jumpInRatio: 0, dashJabRatio: 0, heavyRatio: 0.01, throwRatio: 0,
    specialRatio: 0, lightRatio: 0.01, blockRatio: 0
  };
  const result = EchoAI.emergingHabitStatus(profile);
  assert.ok(result, 'returns a result');
  assert.equal(result.label, 'Balanced', 'label is Balanced');
  assert.ok(result.text.indexOf('Echo watching') === 0, 'text starts with Echo watching');
  assert.ok(result.text.indexOf('reading your style') !== -1, 'says reading your style');
});

test('v14 P0-1: emergingHabitStatus detects top habit below threshold', () => {
  // jumpInRatio 0.03 is below the 0.05 habitLockStatus threshold but should
  // still be surfaced by emergingHabitStatus.
  const profile = {
    totalFrames: 200,
    jumpInRatio: 0.03, dashJabRatio: 0.01, heavyRatio: 0.1, throwRatio: 0,
    specialRatio: 0, lightRatio: 0.2, blockRatio: 0.05
  };
  const result = EchoAI.emergingHabitStatus(profile);
  assert.ok(result, 'returns a result');
  assert.equal(result.label, 'Light-Spam', 'top habit is Light-Spam (0.2 ratio)');
  assert.ok(result.text.indexOf('Echo watching') === 0, 'text starts with Echo watching');
  assert.ok(result.text.indexOf('forming') !== -1, 'text says forming');
});

test('v14 P0-1: emergingHabitStatus picks the highest-ratio habit', () => {
  const profile = {
    totalFrames: 500,
    jumpInRatio: 0.01, dashJabRatio: 0.20, heavyRatio: 0.05, throwRatio: 0.02,
    specialRatio: 0, lightRatio: 0.10, blockRatio: 0.30
  };
  const result = EchoAI.emergingHabitStatus(profile);
  assert.ok(result, 'returns a result');
  assert.equal(result.label, 'Turtle', 'Turtle has highest ratio (0.30)');
  assert.equal(result.strength, 30, 'strength is 30%');
});

test('v14 P0-1: emergingHabitStatus text has no em/en dashes', () => {
  const profile = {
    totalFrames: 200,
    jumpInRatio: 0.1, dashJabRatio: 0.2, heavyRatio: 0.1, throwRatio: 0.1,
    specialRatio: 0.1, lightRatio: 0.1, blockRatio: 0.1
  };
  const result = EchoAI.emergingHabitStatus(profile);
  assert.ok(result, 'returns a result');
  assert.ok(!/[\u2013\u2014]/.test(result.text), 'no em/en dashes in text');
});

test('v14 P0-1: emergingHabitStatus works with analyzeHabits output', () => {
  // Build a real recorder with jump-heavy data and verify the full pipeline.
  const rec = new Engine.RoundRecorder(1);
  const self = { x: 440, y: 0, state: Engine.STATE.IDLE };
  const opp = { x: 500, y: 0, state: Engine.STATE.IDLE };
  for (let i = 0; i < 60; i++) {
    const inp = input({ up: i % 10 === 0, light: i % 5 === 0 });
    rec.record(inp, self, opp, null);
  }
  const profile = EchoAI.analyzeHabits(rec);
  const result = EchoAI.emergingHabitStatus(profile);
  assert.ok(result, 'returns a result from real analyzer output');
  assert.ok(result.text.length > 0, 'text is non-empty');
  assert.ok(!/[\u2013\u2014]/.test(result.text), 'no em/en dashes');
});

test('v14 P0-1: app.js wires emergingHabitStatus into stepSimulation', () => {
  assert.ok(appSrc.indexOf('emergingHabitStatus') !== -1,
    'app.js references emergingHabitStatus');
  assert.ok(appSrc.indexOf('emergingHabitText') !== -1,
    'app.js has emergingHabitText state');
  assert.ok(appSrc.indexOf('renderer.emergingHabitText') !== -1,
    'app.js forwards to renderer');
});

test('v14 P0-1: renderer.js draws emergingHabitText', () => {
  assert.ok(rendererSrc.indexOf('emergingHabitText') !== -1,
    'renderer.js references emergingHabitText');
});

test('v14 P0-1: app.js test hooks expose emerging habit state', () => {
  assert.ok(appSrc.indexOf('getEmergingHabitText') !== -1,
    'getEmergingHabitText hook exists');
});

// ================================================== P0-2: rotating control hints
test('v14 P0-2: app.js defines round1Hints array with contextual cues', () => {
  assert.ok(appSrc.indexOf('round1Hints') !== -1, 'round1Hints exists in app.js');
  // Verify key hint content is present.
  assert.ok(appSrc.indexOf('Hold BACK to guard') !== -1, 'guard hint present');
  assert.ok(appSrc.indexOf('crouch-block') !== -1, 'crouch-block hint present');
  assert.ok(appSrc.indexOf('THROW') !== -1, 'throw hint present');
  assert.ok(appSrc.indexOf('tech') !== -1, 'tech hint present');
  assert.ok(appSrc.indexOf('DASH') !== -1, 'dash/parry hint present');
  assert.ok(appSrc.indexOf('parry') !== -1, 'parry hint present');
});

test('v14 P0-2: app.js rotates hints on a timer during Round 1', () => {
  assert.ok(appSrc.indexOf('hintTimer') !== -1, 'hintTimer exists');
  assert.ok(appSrc.indexOf('currentHint') !== -1, 'currentHint exists');
  // Rotation logic: hintTimer >= 180 triggers rotation.
  assert.ok(/hintTimer >= 180/.test(appSrc), 'hints rotate every 180 frames');
});

test('v14 P0-2: app.js initializes hints in startArcade and startDemo', () => {
  // Both startArcade and startDemo should set currentHint.
  const arcadeMatch = appSrc.match(/startArcade[\s\S]*?currentHint = this\.round1Hints\[0\]/);
  assert.ok(arcadeMatch, 'startArcade initializes currentHint');
  const demoMatch = appSrc.match(/startDemo[\s\S]*?currentHint = 'Watch Blue repeat close throws\.'/);
  assert.ok(demoMatch, 'startDemo initializes currentHint');
});

test('v14 P0-2: app.js clears hints when advancing to Round 2+', () => {
  const advanceMatch = appSrc.match(/advanceRound[\s\S]*?controlHintText = ''/);
  assert.ok(advanceMatch, 'advanceRound clears controlHintText');
});

test('v14 P0-2: renderer.js has drawControlHint method', () => {
  assert.ok(rendererSrc.indexOf('drawControlHint') !== -1,
    'drawControlHint method exists');
  assert.ok(rendererSrc.indexOf('controlHintText') !== -1,
    'controlHintText field exists');
});

test('v14 P0-2: renderer.js calls drawControlHint from draw()', () => {
  assert.ok(/this\.drawControlHint\(t\)/.test(rendererSrc),
    'draw() calls drawControlHint');
});

test('v14 P0-2: app.js test hooks expose hint state', () => {
  assert.ok(appSrc.indexOf('getCurrentHint') !== -1, 'getCurrentHint hook exists');
  assert.ok(appSrc.indexOf('getRound1Hints') !== -1, 'getRound1Hints hook exists');
});

test('v14 P0-2: hint text has no em/en dashes', () => {
  // Extract the round1Hints array from app.js source and check each string.
  const match = appSrc.match(/round1Hints = \[([\s\S]*?)\];/);
  assert.ok(match, 'round1Hints array found');
  assert.ok(!/[\u2013\u2014]/.test(match[1]), 'no em/en dashes in hints array');
});

// ================================================== P1-3: Guided Demo highlight
test('v14 P1-3: index.html has recommended class on btn-demo', () => {
  assert.ok(/id="btn-demo"[^>]*class="[^"]*recommended/.test(htmlSrc) ||
            /class="[^"]*recommended[^"]*"[^>]*id="btn-demo"/.test(htmlSrc),
    'btn-demo has the recommended class');
});

test('v14 P1-3: styles.css has .recommended style with gold accent', () => {
  assert.ok(/button\.big\.recommended/.test(cssSrc),
    '.recommended style exists');
  assert.ok(/recommended[\s\S]*?--accent2|recommended[\s\S]*?#ffd23e|recommended[\s\S]*?255, 210, 62/.test(cssSrc),
    'recommended uses gold accent color');
});

test('v14 P1-3: recommended style uses box-shadow (zero layout impact)', () => {
  const match = cssSrc.match(/button\.big\.recommended\s*\{([\s\S]*?)\}/);
  assert.ok(match, 'recommended rule found');
  assert.ok(match[1].indexOf('box-shadow') !== -1,
    'uses box-shadow for the ring (no layout impact)');
  // Must NOT change border-width (would affect layout at 640x360).
  assert.ok(!/border-width/.test(match[1]),
    'does not change border-width (preserves 640x360 fit)');
});

test('v14 P1-3: recommended pulse animation exists', () => {
  assert.ok(/@keyframes recommendedPulse/.test(cssSrc),
    'recommendedPulse keyframes exist');
});

test('v14 P1-3: recommended respects prefers-reduced-motion', () => {
  assert.ok(/prefers-reduced-motion[\s\S]*?recommended/.test(cssSrc),
    'reduced-motion override for recommended exists');
});

test('v14 P1-3: max-height 440px breakpoint still exists (640x360 fit preserved)', () => {
  assert.ok(/@media \(max-height: 440px\)/.test(cssSrc),
    '640x360 compact breakpoint intact');
});

// ================================================== P2-1: throw-tech prompt
test('v14 P2-1: renderer.js has drawTechPrompt method', () => {
  assert.ok(rendererSrc.indexOf('drawTechPrompt') !== -1,
    'drawTechPrompt method exists');
});

test('v14 P2-1: renderer.js calls drawTechPrompt when a fighter is grabbed', () => {
  assert.ok(/snap\.p1\.grabbed \|\| snap\.p2\.grabbed/.test(rendererSrc),
    'draw() checks grabbed state before calling drawTechPrompt');
});

test('v14 P2-1: drawTechPrompt draws TECH label', () => {
  const match = rendererSrc.match(/drawTechPrompt = function[\s\S]*?TECH!/);
  assert.ok(match, 'drawTechPrompt draws a TECH! label');
});

// ================================================== SW cache bump
test('v14: SW cache is echo-bout-v26', () => {
  assert.ok(swSrc.indexOf("'echo-bout-v26'") !== -1,
    'cache is echo-bout-v26');
  assert.ok(swSrc.indexOf("'echo-bout-v20'") === -1,
    'v20 cache name removed');
});

test('v14: SW precache list matches the 9 runtime files', () => {
  const assets = ['./', './index.html', './styles.css', './manifest.webmanifest',
    './src/engine.js', './src/echo_ai.js', './src/audio.js',
    './src/renderer.js', './src/app.js'];
  for (const a of assets) {
    assert.ok(swSrc.indexOf("'" + a + "'") !== -1,
      'precache includes ' + a);
  }
});

// ================================================== hygiene
test('v14: zero em/en dashes in changed runtime files', () => {
  const files = [engineSrc, echoSrc, rendererSrc, appSrc, htmlSrc, cssSrc, swSrc];
  const names = ['engine.js', 'echo_ai.js', 'renderer.js', 'app.js',
    'index.html', 'styles.css', 'sw.js'];
  for (let i = 0; i < files.length; i++) {
    assert.ok(!/[\u2013\u2014]/.test(files[i]),
      'no em/en dashes in ' + names[i]);
  }
});

test('v14: zero Math.random in all src files', () => {
  assert.ok(!/Math\.random\s*\(/.test(engineSrc), 'engine.js clean');
  assert.ok(!/Math\.random\s*\(/.test(echoSrc), 'echo_ai.js clean');
  assert.ok(!/Math\.random\s*\(/.test(rendererSrc), 'renderer.js clean');
  assert.ok(!/Math\.random\s*\(/.test(appSrc), 'app.js clean');
});

test('v14: zero external URLs in runtime files', () => {
  const files = [engineSrc, echoSrc, rendererSrc, appSrc, htmlSrc, cssSrc, swSrc];
  const names = ['engine.js', 'echo_ai.js', 'renderer.js', 'app.js',
    'index.html', 'styles.css', 'sw.js'];
  for (let i = 0; i < files.length; i++) {
    const stripped = files[i].replace(/data:[^"')\s]*/g, 'DATA_URI');
    assert.ok(!/https?:\/\//i.test(stripped),
      'no external URL in ' + names[i]);
  }
});

test('v14: engine.js exports INPUT_BUFFER_FRAMES', () => {
  assert.ok(/INPUT_BUFFER_FRAMES: INPUT_BUFFER_FRAMES/.test(engineSrc),
    'INPUT_BUFFER_FRAMES is exported');
});

test('v14: echo_ai.js exports emergingHabitStatus', () => {
  assert.ok(/emergingHabitStatus: emergingHabitStatus/.test(echoSrc),
    'emergingHabitStatus is exported');
});
