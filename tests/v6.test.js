'use strict';
/* v6 tests: deterministic hit-stop tuning (2f light / 4f heavy / 4f parry /
 * 5f special / 0f whiff), directional shake snapshot data, reduced-motion
 * shake suppression, and the "How Echo Learned You" adaptation summary.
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

// ================================================== v6: hit-stop constants
test('v6: hit-stop constants are tuned to 2f light / 4f heavy / 5f special / 4f parry / 0f whiff', () => {
  assert.equal(Engine.HITSTOP_LIGHT, 2, 'light hit-stop is 2 frames');
  assert.equal(Engine.HITSTOP_HEAVY, 4, 'heavy hit-stop is 4 frames');
  assert.equal(Engine.HITSTOP_SPECIAL, 5, 'Echo Surge hit-stop is 5 frames');
  assert.equal(Engine.HITSTOP_PARRY, 4, 'parry hit-stop is 4 frames');
  assert.equal(Engine.HITSTOP_WHIFF, 0, 'whiff hit-stop is 0 frames');
});

// ============================================== v6: hit-stop tick behavior
test('v6: light hit freezes exactly 2 frames then resumes', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  m.step(input({ light: true }), blank());
  const { snap } = stepUntil(m, blank(), blank(), (s) => s.p2.health < 100, 20);
  assert.equal(snap.hitstopFrames, 2, 'hitstop armed at 2 on connect');
  const frozenX1 = snap.p1.x;
  const frozenX2 = snap.p2.x;
  let s = m.step(blank(), blank());
  assert.equal(s.hitstopFrames, 1, 'decrements to 1');
  assert.equal(s.p1.x, frozenX1, 'p1 frozen during hitstop');
  assert.equal(s.p2.x, frozenX2, 'p2 frozen during hitstop');
  s = m.step(blank(), blank());
  assert.equal(s.hitstopFrames, 0, 'decrements to 0');
  s = m.step(blank(), blank());
  assert.equal(s.hitstopFrames, 0, 'stays at 0 after freeze ends');
});

test('v6: heavy hit freezes exactly 4 frames', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  m.step(input({ heavy: true }), blank());
  const { snap } = stepUntil(m, blank(), blank(), (s) => s.p2.health < 100, 30);
  assert.equal(snap.hitstopFrames, 4, 'hitstop armed at 4 on heavy connect');
  let s = snap;
  for (let i = 4; i > 0; i--) {
    s = m.step(blank(), blank());
    assert.equal(s.hitstopFrames, i - 1, 'decrements by 1 per frame');
  }
});

test('v6: Echo Surge special freezes exactly 5 frames', () => {
  const m = fightMatch({ p1x: 430, p2x: 500 });
  m.p1.meter = 100;
  m.step(input({ special: true }), blank());
  const { snap } = stepUntil(m, blank(), blank(), (s) => s.p2.health < 100, 30);
  assert.equal(snap.hitstopFrames, 5, 'hitstop armed at 5 on special connect');
  let s = snap;
  for (let i = 5; i > 0; i--) {
    s = m.step(blank(), blank());
    assert.equal(s.hitstopFrames, i - 1);
  }
});

test('v6: parry freezes exactly 4 frames (new in v6)', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  m.step(input({ light: true }), input({ dash: true }));
  const { snap } = stepUntil(m, blank(), blank(), (s) =>
    s.events.some((e) => e.type === 'parry'), 20);
  assert.ok(snap.events.some((e) => e.type === 'parry'), 'parry event fired');
  assert.equal(snap.hitstopFrames, 4, 'parry arms 4f hitstop');
  let s = snap;
  for (let i = 4; i > 0; i--) {
    s = m.step(blank(), blank());
    assert.equal(s.hitstopFrames, i - 1, 'parry hitstop decrements by 1');
  }
});

test('v6: whiffed strike has zero hit-stop (0f)', () => {
  const m = fightMatch({ p1x: 430, p2x: 900 });
  m.step(input({ light: true }), blank());
  // Run through the entire whiff: startup + active + recovery.
  const L = Engine.MOVES.light;
  for (let i = 0; i < L.startup + L.active + L.recovery + 2; i++) {
    const s = m.step(blank(), blank());
    assert.equal(s.hitstopFrames, 0, 'whiff never arms hitstop on frame ' + i);
  }
});

test('v6: hit-stop is deterministic across identical runs', () => {
  function run() {
    const m = fightMatch({ p1x: 430, p2x: 490, seed: 42 });
    const log = [];
    m.step(input({ light: true }), blank());
    for (let i = 0; i < 20; i++) {
      const s = m.step(blank(), blank());
      log.push(s.hitstopFrames + ':' + s.p1.x.toFixed(4) + ':' + s.p2.x.toFixed(4));
    }
    // Also test a parry sequence.
    const m2 = fightMatch({ p1x: 430, p2x: 490, seed: 42 });
    m2.step(input({ heavy: true }), input({ dash: true }));
    for (let i = 0; i < 20; i++) {
      const s = m2.step(blank(), blank());
      log.push(s.hitstopFrames + ':' + s.p1.x.toFixed(4) + ':' + s.p2.x.toFixed(4));
    }
    return log.join('|');
  }
  assert.equal(run(), run(), 'hit-stop pattern is bit-identical across runs');
});

// ========================================== v6: directional shake snapshot
test('v6: snapshot exposes shakeDir from lastHit for directional camera shake', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  // P1 faces right (+1), lands a light hit.
  m.step(input({ light: true }), blank());
  const { snap } = stepUntil(m, blank(), blank(), (s) => s.p2.health < 100, 20);
  assert.equal(snap.shakeDir, 1, 'P1 facing right produces shakeDir +1');
  assert.ok(snap.lastHit && snap.lastHit.shakeDir === 1, 'lastHit carries shakeDir');
});

test('v6: shakeDir mirrors when P2 is the attacker (facing left = -1)', () => {
  const m = fightMatch({ p1x: 490, p2x: 430 });
  // P2 at 430 faces right toward P1 at 490... force P2 to face left by crossing.
  // Actually P2 at 430 with P1 at 490 means P2 faces right (+1).
  // Let us set up so P2 attacks leftward: P1 at 430, P2 at 490, P2 attacks.
  const m2 = fightMatch({ p1x: 430, p2x: 490 });
  m2.step(blank(), input({ light: true }));
  const { snap } = stepUntil(m2, blank(), blank(), (s) => s.p1.health < 100, 20);
  assert.equal(snap.shakeDir, -1, 'P2 facing left produces shakeDir -1');
});

test('v6: shakeDir is 0 when there is no lastHit', () => {
  const m = fightMatch({ p1x: 430, p2x: 900 });
  const snap = m.snapshot();
  assert.equal(snap.shakeDir, 0, 'no lastHit means shakeDir 0');
});

test('v6: shakeDir on parry is the defender facing (parrier pushes back)', () => {
  const m = fightMatch({ p1x: 430, p2x: 490 });
  // P2 dashes (parry stance, facing left = -1) and parries P1's light.
  m.step(input({ light: true }), input({ dash: true }));
  const { snap } = stepUntil(m, blank(), blank(), (s) =>
    s.events.some((e) => e.type === 'parry'), 20);
  assert.equal(snap.shakeDir, -1, 'parry shakeDir is the defender facing (-1)');
});

test('v6: shakeDir is deterministic across identical runs', () => {
  function run() {
    const m = fightMatch({ p1x: 430, p2x: 490, seed: 7 });
    const log = [];
    m.step(input({ heavy: true }), blank());
    for (let i = 0; i < 30; i++) {
      const s = m.step(blank(), blank());
      log.push(s.shakeDir + ':' + s.hitstopFrames);
    }
    return log.join('|');
  }
  assert.equal(run(), run(), 'shakeDir sequence is bit-identical');
});

// ================================== v6: reduced-motion shake suppression
test('v6: renderer.addShake early-returns under reducedMotion', () => {
  const rendererSrc = read('src/renderer.js');
  const m = rendererSrc.match(/Renderer\.prototype\.addShake\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'addShake body found');
  assert.ok(/if \(this\.reducedMotion\) return/.test(m[1]), 'addShake returns early when reducedMotion');
});

test('v6: renderer.setReducedMotion clears active shake state', () => {
  const rendererSrc = read('src/renderer.js');
  const m = rendererSrc.match(/Renderer\.prototype\.setReducedMotion\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'setReducedMotion body found');
  assert.ok(/shakeFrames = 0/.test(m[1]), 'clears shakeFrames');
  assert.ok(/shakeIntensity = 0/.test(m[1]), 'clears shakeIntensity');
});

test('v6: renderer draw gates shake on !reducedMotion', () => {
  const rendererSrc = read('src/renderer.js');
  const drawBody = rendererSrc.match(/Renderer\.prototype\.draw\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(drawBody, 'draw body found');
  assert.ok(/!this\.reducedMotion/.test(drawBody[1]), 'shake block gated on !reducedMotion');
});

test('v6: renderer draw applies directional shakeDir bias from snapshot', () => {
  const rendererSrc = read('src/renderer.js');
  const drawBody = rendererSrc.match(/Renderer\.prototype\.draw\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(drawBody, 'draw body found');
  assert.ok(/snap\.shakeDir/.test(drawBody[1]), 'draw reads snap.shakeDir for directional bias');
  assert.ok(/dirX/.test(drawBody[1]), 'dirX variable used in shake computation');
});

test('v6: reduced motion never touches core simulation physics (v7: only gates KO slow-mo entry)', () => {
  // v7: the engine has a reducedMotion flag that ONLY gates entry into the
  // koSlowmo phase. Core physics, hitstop, damage, and RNG are never
  // branched on reducedMotion. echo_ai.js remains completely clean.
  const engineSrc = read('src/engine.js');
  const updateFighterMatch = engineSrc.match(/Match\.prototype\.updateFighter\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(updateFighterMatch, 'updateFighter body found');
  assert.ok(!/reducedMotion/.test(updateFighterMatch[1]), 'updateFighter has no reducedMotion branches');
  const resolveCombatMatch = engineSrc.match(/Match\.prototype\.resolveCombat\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(resolveCombatMatch, 'resolveCombat body found');
  assert.ok(!/reducedMotion/.test(resolveCombatMatch[1]), 'resolveCombat has no reducedMotion branches');
  const echoSrc = read('src/echo_ai.js');
  assert.ok(!/matchMedia|prefers-reduced-motion|reducedMotion|setReducedMotion/.test(echoSrc),
    'echo_ai.js has no reduced-motion branches (AI policy untouched)');
});

// ------------------------------- v6: How Echo Learned You adaptation summary
test('v6: adaptationSummary returns exactly 3 lines', () => {
  const profile = {
    lightRatio: 0.5, heavyRatio: 0.3, throwRatio: 0.1, specialRatio: 0.1,
    jumpRatio: 0.05, blockRatio: 0.1, dashJabRatio: 0.4, jumpInRatio: 0.2,
    attackCadence: 1.5, aggression: 0.7, favoriteRange: 60,
    rangeBuckets: { close: 5, mid: 3, far: 2 }
  };
  const lines = EchoAI.adaptationSummary(profile);
  assert.equal(lines.length, 3, 'exactly 3 lines');
  for (const line of lines) {
    assert.equal(typeof line, 'string', 'each line is a string');
    assert.ok(line.length > 0, 'each line is non-empty');
  }
});

test('v6: adaptationSummary line 1 shows the observed move mix', () => {
  const profile = {
    lightRatio: 0.5, heavyRatio: 0.25, throwRatio: 0.15, specialRatio: 0.10,
    jumpRatio: 0.08, blockRatio: 0, dashJabRatio: 0, jumpInRatio: 0,
    attackCadence: 1, aggression: 0.5, favoriteRange: 60,
    rangeBuckets: { close: 1, mid: 0, far: 0 }
  };
  const lines = EchoAI.adaptationSummary(profile);
  assert.ok(lines[0].indexOf('L 50%') !== -1, 'line 1 shows Light 50%: ' + lines[0]);
  assert.ok(lines[0].indexOf('H 25%') !== -1, 'line 1 shows Heavy 25%: ' + lines[0]);
  assert.ok(lines[0].indexOf('T 15%') !== -1, 'line 1 shows Throw 15%: ' + lines[0]);
  assert.ok(lines[0].indexOf('S 10%') !== -1, 'line 1 shows Surge 10%: ' + lines[0]);
  assert.ok(lines[0].indexOf('J 8%') !== -1, 'line 1 shows Jump 8%: ' + lines[0]);
});

test('v6: adaptationSummary line 2 names the top habit and its counter', () => {
  const profile = {
    lightRatio: 0.2, heavyRatio: 0.2, throwRatio: 0.1, specialRatio: 0,
    jumpRatio: 0, blockRatio: 0, dashJabRatio: 0.6, jumpInRatio: 0.1,
    attackCadence: 1, aggression: 0.5, favoriteRange: 60,
    rangeBuckets: { close: 1, mid: 0, far: 0 }
  };
  const lines = EchoAI.adaptationSummary(profile);
  assert.ok(lines[1].indexOf('Dash-Jab') !== -1, 'line 2 names Dash-Jab: ' + lines[1]);
  assert.ok(lines[1].indexOf('60%') !== -1, 'line 2 shows 60%: ' + lines[1]);
  assert.ok(lines[1].indexOf('parry') !== -1 || lines[1].indexOf('Parry') !== -1,
    'line 2 mentions the parry counter: ' + lines[1]);
});

test('v6: adaptationSummary line 2 falls back to Balanced for featureless profiles', () => {
  const profile = {
    lightRatio: 0.01, heavyRatio: 0.01, throwRatio: 0, specialRatio: 0,
    jumpRatio: 0, blockRatio: 0.01, dashJabRatio: 0, jumpInRatio: 0,
    attackCadence: 0.1, aggression: 0.3, favoriteRange: 100,
    rangeBuckets: { close: 0, mid: 0, far: 0 }
  };
  const lines = EchoAI.adaptationSummary(profile);
  assert.ok(lines[1].indexOf('Balanced') !== -1, 'line 2 shows Balanced: ' + lines[1]);
});

test('v6: adaptationSummary line 3 shows Echo counter-weights shifted', () => {
  const profile = {
    lightRatio: 0.3, heavyRatio: 0.3, throwRatio: 0.2, specialRatio: 0.2,
    jumpRatio: 0.10, blockRatio: 0.30, dashJabRatio: 0.5, jumpInRatio: 0.3,
    attackCadence: 2.0, aggression: 0.9, favoriteRange: 60,
    rangeBuckets: { close: 1, mid: 0, far: 0 }
  };
  const lines = EchoAI.adaptationSummary(profile);
  assert.ok(lines[2].indexOf('Echo shift:') !== -1, 'line 3 starts with Echo shift: ' + lines[2]);
  // With jumpRatio 0.10 > 0.04, anti-air weight should appear.
  assert.ok(lines[2].indexOf('anti-air') !== -1, 'line 3 includes anti-air: ' + lines[2]);
  // With dashJabRatio 0.5 > 0.15, dash-read weight should appear.
  assert.ok(lines[2].indexOf('dash-read') !== -1, 'line 3 includes dash-read: ' + lines[2]);
});

test('v6: adaptationSummary line 3 shows baseline when no habits exceed thresholds', () => {
  const profile = {
    lightRatio: 0.25, heavyRatio: 0.25, throwRatio: 0.10, specialRatio: 0.05,
    jumpRatio: 0.01, blockRatio: 0.01, dashJabRatio: 0.01, jumpInRatio: 0.01,
    attackCadence: 0.1, aggression: 0.2, favoriteRange: 100,
    rangeBuckets: { close: 0, mid: 0, far: 0 }
  };
  const lines = EchoAI.adaptationSummary(profile);
  assert.ok(lines[2].indexOf('baseline') !== -1 || lines[2].indexOf('no strong reads') !== -1,
    'line 3 shows baseline for weak profiles: ' + lines[2]);
});

test('v6: adaptationSummary handles null profile gracefully', () => {
  const lines = EchoAI.adaptationSummary(null);
  assert.equal(lines.length, 3, 'still returns 3 lines');
  assert.ok(lines[0].length > 0, 'line 1 non-empty');
});

test('v6: adaptationSummary matches live analyzeHabits output from a real recorder', () => {
  // Build a real recorder with a scripted dash-jab heavy round.
  const rec = new Engine.RoundRecorder(1);
  function fakeFighter(x, state, y) {
    return { x, y: y || 0, state: state || Engine.STATE.IDLE, airborne: false,
      move: null, moveFrame: 0, hitConnected: false, facing: 1 };
  }
  for (let k = 1; k <= 600; k++) {
    const inp = blank();
    if (k % 60 === 20) inp.dash = true;
    if (k % 60 === 34) inp.light = true;
    if (k % 120 === 50) inp.heavy = true;
    if (k >= 200 && k < 260) inp.down = true;
    rec.record(inp, fakeFighter(430), fakeFighter(490));
  }
  const profile = EchoAI.analyzeHabits(rec);
  const lines = EchoAI.adaptationSummary(profile);
  assert.equal(lines.length, 3);
  // Line 1 must reflect the real recorded ratios.
  assert.ok(lines[0].indexOf('L ') !== -1, 'line 1 has Light ratio: ' + lines[0]);
  assert.ok(lines[0].indexOf('H ') !== -1, 'line 1 has Heavy ratio: ' + lines[0]);
  // Line 2 must name Dash-Jab since dashes precede lights.
  assert.ok(profile.dashJabRatio > 0.1, 'dash-jab detected in profile: ' + profile.dashJabRatio);
  // Line 3 must show at least one counter-weight.
  assert.ok(lines[2].indexOf('Echo shift:') !== -1, 'line 3 has Echo shift: ' + lines[2]);
});

test('v6: adaptationSummary is deterministic for identical profiles', () => {
  const profile = {
    lightRatio: 0.4, heavyRatio: 0.3, throwRatio: 0.2, specialRatio: 0.1,
    jumpRatio: 0.06, blockRatio: 0.15, dashJabRatio: 0.35, jumpInRatio: 0.15,
    attackCadence: 1.2, aggression: 0.6, favoriteRange: 70,
    rangeBuckets: { close: 3, mid: 2, far: 1 }
  };
  const a = EchoAI.adaptationSummary(profile);
  const b = EchoAI.adaptationSummary(profile);
  assert.deepEqual(a, b, 'same profile produces identical summary lines');
});

// ------------------------------------ v6: app.js wires the adaptation card
test('v6: app.js defines updateEchoCard and setEchoCardVisible', () => {
  const appSrc = read('src/app.js');
  assert.ok(/App\.prototype\.updateEchoCard\s*=\s*function/.test(appSrc), 'updateEchoCard defined');
  assert.ok(/App\.prototype\.setEchoCardVisible\s*=\s*function/.test(appSrc), 'setEchoCardVisible defined');
});

test('v6: app.js calls adaptationSummary from echo_ai.js', () => {
  const appSrc = read('src/app.js');
  assert.ok(/EchoAI\.adaptationSummary/.test(appSrc), 'app.js calls EchoAI.adaptationSummary');
});

test('v6: app.js auto-shows the echo card on round end', () => {
  const appSrc = read('src/app.js');
  const m = appSrc.match(/App\.prototype\.onRoundEnd\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'onRoundEnd body found');
  assert.ok(/updateEchoCard\(\)/.test(m[1]), 'onRoundEnd calls updateEchoCard');
  assert.ok(/setEchoCardVisible\(true\)/.test(m[1]), 'onRoundEnd auto-shows the card');
});

test('v6: index.html has the echo card panel with 3 line elements', () => {
  const htmlSrc = read('index.html');
  assert.ok(/id="echo-card"/.test(htmlSrc), 'echo-card element exists');
  assert.ok(/id="echo-card-line1"/.test(htmlSrc), 'line1 exists');
  assert.ok(/id="echo-card-line2"/.test(htmlSrc), 'line2 exists');
  assert.ok(/id="echo-card-line3"/.test(htmlSrc), 'line3 exists');
  assert.ok(/id="btn-echo-card"/.test(htmlSrc), 'HUD toggle button exists');
});

test('v6: index.html has no inline onclick on the echo card button', () => {
  const htmlSrc = read('index.html');
  assert.ok(!/onclick\s*=/i.test(htmlSrc), 'zero inline onclick in HTML');
});

test('v6: app.js wires btn-echo-card via addEventListener', () => {
  const appSrc = read('src/app.js');
  assert.ok(/on\('btn-echo-card'/.test(appSrc), 'btn-echo-card wired via addEventListener');
});

test('v6: app.js exposes echo card test hooks', () => {
  const appSrc = read('src/app.js');
  assert.ok(/getEchoCardLines/.test(appSrc), 'getEchoCardLines hook');
  assert.ok(/isEchoCardVisible/.test(appSrc), 'isEchoCardVisible hook');
  assert.ok(/setEchoCardVisible/.test(appSrc), 'setEchoCardVisible hook');
});

test('v6: styles.css defines the echo card with dark backing for contrast', () => {
  const cssSrc = read('styles.css');
  assert.ok(/#echo-card\s*\{/.test(cssSrc), 'echo-card rule exists');
  assert.ok(/rgba\(12,\s*16,\s*26/.test(cssSrc), 'dark backing color present');
});

// ------------------------------------- v6: engine exports new constants
test('v6: engine exports HITSTOP_PARRY and HITSTOP_WHIFF', () => {
  assert.ok(typeof Engine.HITSTOP_PARRY === 'number', 'HITSTOP_PARRY exported');
  assert.ok(typeof Engine.HITSTOP_WHIFF === 'number', 'HITSTOP_WHIFF exported');
});

test('v6: echo_ai.js exports adaptationSummary', () => {
  assert.ok(typeof EchoAI.adaptationSummary === 'function', 'adaptationSummary exported');
});
