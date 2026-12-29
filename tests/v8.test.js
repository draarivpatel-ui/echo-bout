'use strict';
/* v8 tests: 3-Stage Arcade Gauntlet mode. Covers RushdownStriker and
 * IronCounter AI behavior, cross-stage habit carryover to the stage 3 Echo
 * boss, deterministic S/A/B/C grading, gauntlet summary lines, stage tell
 * lines, arena mapping, SW echo-bout-v23, and static HTML/CSS/app wire-up.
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

// ============================================ v8: RushdownStriker AI
test('v8: RushdownStriker is exported from EchoAI', () => {
  assert.equal(typeof EchoAI.RushdownStriker, 'function', 'RushdownStriker exported');
});

test('v8: RushdownStriker closes distance aggressively from far range', () => {
  const ai = new EchoAI.RushdownStriker(1001);
  const self = { x: 200, y: 0, state: Engine.STATE.IDLE, meter: 0, facing: 1 };
  const opp = { x: 600, y: 0, state: Engine.STATE.IDLE, airborne: false };
  // From far range, should move toward opponent or dash.
  let movedCloser = false;
  for (let i = 0; i < 20; i++) {
    const inp = ai.step(self, opp);
    if (inp.right || inp.dash) { movedCloser = true; break; }
  }
  assert.ok(movedCloser, 'RushdownStriker closes distance from far range');
});

test('v8: RushdownStriker pressures at close range with attacks', () => {
  const ai = new EchoAI.RushdownStriker(1001);
  const self = { x: 440, y: 0, state: Engine.STATE.IDLE, meter: 0, facing: 1 };
  const opp = { x: 490, y: 0, state: Engine.STATE.IDLE, airborne: false };
  let attacked = false;
  for (let i = 0; i < 30; i++) {
    const inp = ai.step(self, opp);
    if (inp.light || inp.heavy || inp.throw || inp.special) { attacked = true; break; }
  }
  assert.ok(attacked, 'RushdownStriker attacks at close range');
});

test('v8: RushdownStriker is deterministic with same seed', () => {
  const ai1 = new EchoAI.RushdownStriker(1001);
  const ai2 = new EchoAI.RushdownStriker(1001);
  const self = { x: 440, y: 0, state: Engine.STATE.IDLE, meter: 0, facing: 1 };
  const opp = { x: 490, y: 0, state: Engine.STATE.IDLE, airborne: false };
  for (let i = 0; i < 50; i++) {
    const a = ai1.step(self, opp);
    const b = ai2.step(self, opp);
    assert.deepEqual(a, b, 'frame ' + i + ' inputs match');
  }
});

test('v8: RushdownStriker different seeds produce different behavior', () => {
  const ai1 = new EchoAI.RushdownStriker(1001);
  const ai2 = new EchoAI.RushdownStriker(9999);
  const self = { x: 440, y: 0, state: Engine.STATE.IDLE, meter: 0, facing: 1 };
  const opp = { x: 490, y: 0, state: Engine.STATE.IDLE, airborne: false };
  let differ = false;
  for (let i = 0; i < 50; i++) {
    const a = ai1.step(self, opp);
    const b = ai2.step(self, opp);
    if (JSON.stringify(a) !== JSON.stringify(b)) { differ = true; break; }
  }
  assert.ok(differ, 'different seeds produce different input sequences');
});

// ============================================ v8: IronCounter AI
test('v8: IronCounter is exported from EchoAI', () => {
  assert.equal(typeof EchoAI.IronCounter, 'function', 'IronCounter exported');
});

test('v8: IronCounter blocks incoming strikes', () => {
  const ai = new EchoAI.IronCounter(2002);
  const self = { x: 440, y: 0, state: Engine.STATE.IDLE, meter: 0, facing: 1 };
  const opp = { x: 490, y: 0, state: Engine.STATE.ATTACK, move: 'light', moveFrame: 2, airborne: false };
  let blocked = false;
  for (let i = 0; i < 10; i++) {
    const inp = ai.step(self, opp);
    if (inp.down) { blocked = true; break; }
  }
  assert.ok(blocked, 'IronCounter blocks incoming strikes');
});

test('v8: IronCounter techs throws', () => {
  const ai = new EchoAI.IronCounter(2002);
  const self = { x: 440, y: 0, state: Engine.STATE.IDLE, meter: 0, facing: 1 };
  const opp = { x: 480, y: 0, state: Engine.STATE.ATTACK, move: 'throw', moveFrame: 1, airborne: false };
  let teched = false;
  for (let i = 0; i < 10; i++) {
    const inp = ai.step(self, opp);
    if (inp.throw || inp.dash) { teched = true; break; }
  }
  assert.ok(teched, 'IronCounter techs or dashes out of throws');
});

test('v8: IronCounter punishes whiffed attacks', () => {
  const ai = new EchoAI.IronCounter(2002);
  const self = { x: 440, y: 0, state: Engine.STATE.IDLE, meter: 0, facing: 1 };
  // Opponent in recovery frames of a heavy (startup 10 + active 4 = 14, recovery starts at 14)
  const opp = { x: 490, y: 0, state: Engine.STATE.ATTACK, move: 'heavy', moveFrame: 16, airborne: false };
  let punished = false;
  for (let i = 0; i < 10; i++) {
    const inp = ai.step(self, opp);
    if (inp.light || inp.heavy) { punished = true; break; }
  }
  assert.ok(punished, 'IronCounter whiff-punishes recovering attacks');
});

test('v8: IronCounter is deterministic with same seed', () => {
  const ai1 = new EchoAI.IronCounter(2002);
  const ai2 = new EchoAI.IronCounter(2002);
  const self = { x: 440, y: 0, state: Engine.STATE.IDLE, meter: 0, facing: 1 };
  const opp = { x: 490, y: 0, state: Engine.STATE.IDLE, airborne: false };
  for (let i = 0; i < 50; i++) {
    const a = ai1.step(self, opp);
    const b = ai2.step(self, opp);
    assert.deepEqual(a, b, 'frame ' + i + ' inputs match');
  }
});

// ============================================ v8: gauntlet grading
test('v8: gauntletGrade is exported from EchoAI', () => {
  assert.equal(typeof EchoAI.gauntletGrade, 'function', 'gauntletGrade exported');
});

test('v8: gauntletGrade returns S for clearing all 3 stages with strong performance', () => {
  assert.equal(EchoAI.gauntletGrade(3, 3, 3, 0), 'S', 'S grade for 3 stages, 3 rounds, combo 3+');
  assert.equal(EchoAI.gauntletGrade(3, 5, 5, 0), 'S', 'S grade for 3 stages, 5 rounds, combo 5');
});

test('v8: gauntletGrade returns A for clearing all 3 stages without S criteria', () => {
  assert.equal(EchoAI.gauntletGrade(3, 3, 2, 0), 'A', 'A grade for 3 stages but combo < 3');
  assert.equal(EchoAI.gauntletGrade(3, 2, 5, 0), 'A', 'A grade for 3 stages but rounds < 3');
});

test('v8: gauntletGrade returns B for clearing 2 stages', () => {
  assert.equal(EchoAI.gauntletGrade(2, 2, 3, 0), 'B', 'B grade for 2 stages');
  assert.equal(EchoAI.gauntletGrade(2, 5, 5, 0), 'B', 'B grade for 2 stages regardless of other stats');
});

test('v8: gauntletGrade returns C for clearing 0-1 stages', () => {
  assert.equal(EchoAI.gauntletGrade(0, 0, 0, 0), 'C', 'C grade for 0 stages');
  assert.equal(EchoAI.gauntletGrade(1, 1, 2, 0), 'C', 'C grade for 1 stage');
});

test('v8: gauntletGrade is deterministic (same inputs, same output)', () => {
  for (let i = 0; i < 10; i++) {
    assert.equal(EchoAI.gauntletGrade(3, 3, 3, 0), EchoAI.gauntletGrade(3, 3, 3, 0));
    assert.equal(EchoAI.gauntletGrade(2, 1, 1, 0), EchoAI.gauntletGrade(2, 1, 1, 0));
  }
});

// ============================================ v8: gauntlet summary
test('v8: gauntletSummary is exported from EchoAI', () => {
  assert.equal(typeof EchoAI.gauntletSummary, 'function', 'gauntletSummary exported');
});

test('v8: gauntletSummary returns 3 lines', () => {
  const lines = EchoAI.gauntletSummary(3, 3, 5, 'Dash-Jab 42%', 'S', '3/3 S');
  assert.equal(lines.length, 3, 'returns exactly 3 lines');
  assert.ok(typeof lines[0] === 'string' && lines[0].length > 0, 'line 1 non-empty');
  assert.ok(typeof lines[1] === 'string' && lines[1].length > 0, 'line 2 non-empty');
  assert.ok(typeof lines[2] === 'string' && lines[2].length > 0, 'line 3 non-empty');
});

test('v8: gauntletSummary line 1 contains stages, rounds, combo', () => {
  const lines = EchoAI.gauntletSummary(2, 2, 4, 'Light-Spam 60%', 'B', '');
  assert.ok(lines[0].includes('2/3'), 'line 1 has stages cleared');
  assert.ok(lines[0].includes('2'), 'line 1 has rounds won');
  assert.ok(lines[0].includes('4'), 'line 1 has best combo');
});

test('v8: gauntletSummary line 2 contains top habit', () => {
  const lines = EchoAI.gauntletSummary(3, 3, 3, 'Jump-In 35%', 'A', '');
  assert.ok(lines[1].includes('Jump-In'), 'line 2 has habit name');
  assert.ok(lines[1].includes('35%'), 'line 2 has habit percentage');
});

test('v8: gauntletSummary line 2 handles empty habit', () => {
  const lines = EchoAI.gauntletSummary(1, 0, 0, '', 'C', '');
  assert.ok(lines[1].includes('no strong habit'), 'line 2 handles empty habit');
});

test('v8: gauntletSummary line 3 contains grade and best record', () => {
  const lines = EchoAI.gauntletSummary(3, 3, 3, 'Turtle 50%', 'S', '3/3 S');
  assert.ok(lines[2].includes('S'), 'line 3 has grade');
  assert.ok(lines[2].includes('3/3'), 'line 3 has best record');
});

test('v8: gauntletSummary has zero em/en dashes', () => {
  const lines = EchoAI.gauntletSummary(3, 3, 5, 'Dash-Jab 42%', 'S', '3/3 S');
  for (const line of lines) {
    assert.ok(!line.includes('\u2014'), 'no em dash in: ' + line);
    assert.ok(!line.includes('\u2013'), 'no en dash in: ' + line);
  }
});

// ============================================ v8: gauntlet tells
test('v8: gauntletTell is exported from EchoAI', () => {
  assert.equal(typeof EchoAI.gauntletTell, 'function', 'gauntletTell exported');
});

test('v8: gauntletTell returns distinct tells for stages 1-3', () => {
  const t1 = EchoAI.gauntletTell(1);
  const t2 = EchoAI.gauntletTell(2);
  const t3 = EchoAI.gauntletTell(3);
  assert.notEqual(t1, t2, 'stage 1 and 2 tells differ');
  assert.notEqual(t2, t3, 'stage 2 and 3 tells differ');
  assert.notEqual(t1, t3, 'stage 1 and 3 tells differ');
});

test('v8: gauntletTell stage 1 mentions Rushdown', () => {
  assert.ok(EchoAI.gauntletTell(1).toLowerCase().includes('rushdown'), 'stage 1 tell mentions Rushdown');
});

test('v8: gauntletTell stage 2 mentions Iron Counter', () => {
  assert.ok(EchoAI.gauntletTell(2).toLowerCase().includes('iron'), 'stage 2 tell mentions Iron');
});

test('v8: gauntletTell stage 3 mentions Echo', () => {
  assert.ok(EchoAI.gauntletTell(3).toLowerCase().includes('echo'), 'stage 3 tell mentions Echo');
});

test('v8: gauntletTell clamps out-of-range stage numbers', () => {
  assert.equal(EchoAI.gauntletTell(0), EchoAI.gauntletTell(1), 'stage 0 clamps to 1');
  assert.equal(EchoAI.gauntletTell(99), EchoAI.gauntletTell(3), 'stage 99 clamps to 3');
  assert.equal(EchoAI.gauntletTell(-5), EchoAI.gauntletTell(1), 'negative clamps to 1');
});

test('v8: gauntletTell has zero em/en dashes', () => {
  for (let s = 1; s <= 3; s++) {
    const tell = EchoAI.gauntletTell(s);
    assert.ok(!tell.includes('\u2014'), 'no em dash in stage ' + s + ' tell');
    assert.ok(!tell.includes('\u2013'), 'no en dash in stage ' + s + ' tell');
  }
});

// ============================================ v8: gauntlet arenas
test('v8: gauntletArena is exported from EchoAI', () => {
  assert.equal(typeof EchoAI.gauntletArena, 'function', 'gauntletArena exported');
});

test('v8: gauntletArena returns valid arena indices for stages 1-3', () => {
  for (let s = 1; s <= 3; s++) {
    const arena = EchoAI.gauntletArena(s);
    assert.ok(typeof arena === 'number', 'stage ' + s + ' arena is a number');
    assert.ok(arena >= 0 && arena <= 2, 'stage ' + s + ' arena in range [0,2]');
  }
});

test('v8: gauntletArena returns distinct arenas for each stage', () => {
  const a1 = EchoAI.gauntletArena(1);
  const a2 = EchoAI.gauntletArena(2);
  const a3 = EchoAI.gauntletArena(3);
  const unique = new Set([a1, a2, a3]);
  assert.equal(unique.size, 3, 'all 3 stages use distinct arenas');
});

test('v8: gauntletArena clamps out-of-range stage numbers', () => {
  assert.equal(EchoAI.gauntletArena(0), EchoAI.gauntletArena(1), 'stage 0 clamps to 1');
  assert.equal(EchoAI.gauntletArena(99), EchoAI.gauntletArena(3), 'stage 99 clamps to 3');
});

// ============================================ v8: GAUNTLET_TELLS / GAUNTLET_ARENAS exports
test('v8: GAUNTLET_TELLS array is exported with 3 entries', () => {
  assert.ok(Array.isArray(EchoAI.GAUNTLET_TELLS), 'GAUNTLET_TELLS is an array');
  assert.equal(EchoAI.GAUNTLET_TELLS.length, 3, 'GAUNTLET_TELLS has 3 entries');
});

test('v8: GAUNTLET_ARENAS array is exported with 3 entries', () => {
  assert.ok(Array.isArray(EchoAI.GAUNTLET_ARENAS), 'GAUNTLET_ARENAS is an array');
  assert.equal(EchoAI.GAUNTLET_ARENAS.length, 3, 'GAUNTLET_ARENAS has 3 entries');
});

// ============================================ v8: cross-stage habit carryover
test('v8: analyzeHabits produces a profile usable by EchoGhost', () => {
  const recorder = new Engine.RoundRecorder(1);
  // Simulate some player behavior: lights and dashes.
  const self = { x: 440, y: 0, state: Engine.STATE.IDLE };
  const opp = { x: 490, y: 0, state: Engine.STATE.IDLE };
  for (let i = 0; i < 60; i++) {
    const inp = input({ light: i % 10 === 0, dash: i % 20 === 0, right: i % 5 === 0 });
    recorder.record(inp, self, opp);
  }
  const profile = EchoAI.analyzeHabits(recorder);
  assert.ok(profile.totalFrames > 0, 'profile has totalFrames');
  assert.ok(profile.attackCount > 0, 'profile has attackCount');
  assert.ok(typeof profile.lightRatio === 'number', 'profile has lightRatio');
  assert.ok(typeof profile.dashJabRatio === 'number', 'profile has dashJabRatio');
  // EchoGhost should accept this profile.
  const ghost = new EchoAI.EchoGhost(profile, { level: 3, seed: 3003 });
  const inp = ghost.step({ x: 440, y: 0, state: Engine.STATE.IDLE, meter: 0 }, { x: 490, y: 0, state: Engine.STATE.IDLE, airborne: false });
  assert.ok(typeof inp === 'object', 'EchoGhost steps with carried-over profile');
});

test('v8: EchoGhost with carried-over habits punishes dash-jab players', () => {
  const recorder = new Engine.RoundRecorder(1);
  const self = { x: 440, y: 0, state: Engine.STATE.IDLE, y: 0 };
  const opp = { x: 490, y: 0, state: Engine.STATE.IDLE };
  // Heavy dash-jab pattern.
  for (let i = 0; i < 120; i++) {
    const inp = input({ dash: i % 15 === 0, light: i % 15 === 2, right: true });
    recorder.record(inp, self, opp);
  }
  const profile = EchoAI.analyzeHabits(recorder);
  assert.ok(profile.dashJabRatio > 0.1, 'dash-jab ratio detected: ' + profile.dashJabRatio);
  const ghost = new EchoAI.EchoGhost(profile, { level: 3, seed: 3003 });
  // When opponent is dashing, Echo should respond with dash (parry) or block.
  const dashOpp = { x: 490, y: 0, state: Engine.STATE.DASH, airborne: false };
  let responded = false;
  for (let i = 0; i < 20; i++) {
    const inp = ghost.step({ x: 440, y: 0, state: Engine.STATE.IDLE, meter: 0 }, dashOpp);
    if (inp.dash || inp.down) { responded = true; break; }
  }
  assert.ok(responded, 'Echo responds to dash with parry or block');
});

// ============================================ v8: SW cache version
test('v8: sw.js cache name is echo-bout-v23', () => {
  const sw = read('sw.js');
  assert.ok(sw.includes("'echo-bout-v23'"), 'SW cache is echo-bout-v23');
  assert.ok(!sw.includes("'echo-bout-v16'"), 'SW no longer references v16');
  assert.ok(!sw.includes("'echo-bout-v15'"), 'SW no longer references v15');
  assert.ok(!sw.includes("'echo-bout-v11'"), 'SW no longer references v11');
  assert.ok(!sw.includes("'echo-bout-v9'"), 'SW no longer references v9');
});

test('v8: sw.js precache list includes all runtime files', () => {
  const sw = read('sw.js');
  const assets = [...sw.matchAll(/'\.\/([^']*)'/g)].map((m) => m[1]);
  assert.ok(assets.includes('index.html'), 'precaches index.html');
  assert.ok(assets.includes('styles.css'), 'precaches styles.css');
  assert.ok(assets.includes('src/engine.js'), 'precaches engine.js');
  assert.ok(assets.includes('src/echo_ai.js'), 'precaches echo_ai.js');
  assert.ok(assets.includes('src/app.js'), 'precaches app.js');
  assert.ok(assets.includes('src/renderer.js'), 'precaches renderer.js');
  assert.ok(assets.includes('src/audio.js'), 'precaches audio.js');
});

// ============================================ v8: index.html static checks
test('v8: index.html has gauntlet menu button', () => {
  const html = read('index.html');
  assert.ok(/id="btn-gauntlet"/.test(html), 'btn-gauntlet exists');
});

test('v8: index.html gauntlet button has descriptive text', () => {
  const html = read('index.html');
  const m = html.match(/id="btn-gauntlet"[^>]*>([^<]+)</);
  assert.ok(m, 'gauntlet button text found');
  assert.ok(/gauntlet/i.test(m[1]), 'button text mentions gauntlet');
});

test('v8: index.html has gauntlet pips container in HUD', () => {
  const html = read('index.html');
  assert.ok(/id="gauntlet-pips"/.test(html), 'gauntlet-pips exists');
  assert.ok(/id="gauntlet-stage-label"/.test(html), 'gauntlet-stage-label exists');
});

test('v8: index.html has gauntlet summary card in overlay', () => {
  const html = read('index.html');
  assert.ok(/id="gauntlet-summary-card"/.test(html), 'gauntlet-summary-card exists');
  assert.ok(/id="gauntlet-line1"/.test(html), 'gauntlet-line1 exists');
  assert.ok(/id="gauntlet-line2"/.test(html), 'gauntlet-line2 exists');
  assert.ok(/id="gauntlet-line3"/.test(html), 'gauntlet-line3 exists');
});

test('v8: index.html gauntlet summary card starts hidden', () => {
  const html = read('index.html');
  const m = html.match(/id="gauntlet-summary-card"[^>]*class="([^"]*)"/);
  assert.ok(m, 'gauntlet-summary-card class attribute found');
  assert.ok(m[1].includes('hidden'), 'gauntlet-summary-card starts hidden');
});

// ============================================ v8: styles.css static checks
test('v8: styles.css defines gauntlet pip styles', () => {
  const css = read('styles.css');
  assert.ok(/\.gauntlet-pip/.test(css), '.gauntlet-pip rule exists');
  assert.ok(/\.gauntlet-pip\.pip-done/.test(css), '.gauntlet-pip.pip-done rule exists');
  assert.ok(/\.gauntlet-pip\.pip-active/.test(css), '.gauntlet-pip.pip-active rule exists');
});

test('v8: styles.css defines gauntlet summary card styles', () => {
  const css = read('styles.css');
  assert.ok(/#gauntlet-summary-card/.test(css), '#gauntlet-summary-card rule exists');
  assert.ok(/\.gauntlet-line/.test(css), '.gauntlet-line rule exists');
});

test('v8: styles.css gauntlet pips have >= 44px touch targets on coarse pointers', () => {
  const css = read('styles.css');
  const m = css.match(/@media[^{]*\(pointer:\s*coarse\)[^{]*\{[^}]*\.gauntlet-pip\s*\{[^}]*width:\s*(\d+)px[^}]*height:\s*(\d+)px/s);
  assert.ok(m, 'coarse-pointer gauntlet-pip rule found');
  assert.ok(parseInt(m[1], 10) >= 44, 'pip width >= 44px');
  assert.ok(parseInt(m[2], 10) >= 44, 'pip height >= 44px');
});

// ============================================ v8: app.js static checks
test('v8: app.js defines startGauntlet method', () => {
  const src = read('src/app.js');
  assert.ok(/App\.prototype\.startGauntlet\s*=\s*function/.test(src), 'startGauntlet defined');
});

test('v8: app.js defines startGauntletStage method', () => {
  const src = read('src/app.js');
  assert.ok(/App\.prototype\.startGauntletStage\s*=\s*function/.test(src), 'startGauntletStage defined');
});

test('v8: app.js defines onGauntletStageEnd method', () => {
  const src = read('src/app.js');
  assert.ok(/App\.prototype\.onGauntletStageEnd\s*=\s*function/.test(src), 'onGauntletStageEnd defined');
});

test('v8: app.js defines onGauntletEnd method', () => {
  const src = read('src/app.js');
  assert.ok(/App\.prototype\.onGauntletEnd\s*=\s*function/.test(src), 'onGauntletEnd defined');
});

test('v8: app.js defines accumulateGauntletHabits method', () => {
  const src = read('src/app.js');
  assert.ok(/App\.prototype\.accumulateGauntletHabits\s*=\s*function/.test(src), 'accumulateGauntletHabits defined');
});

test('v8: app.js defines advanceGauntletStage method', () => {
  const src = read('src/app.js');
  assert.ok(/App\.prototype\.advanceGauntletStage\s*=\s*function/.test(src), 'advanceGauntletStage defined');
});

test('v8: app.js defines updateGauntletPips method', () => {
  const src = read('src/app.js');
  assert.ok(/App\.prototype\.updateGauntletPips\s*=\s*function/.test(src), 'updateGauntletPips defined');
});

test('v8: app.js defines loadBestGauntlet and saveBestGauntlet methods', () => {
  const src = read('src/app.js');
  assert.ok(/App\.prototype\.loadBestGauntlet\s*=\s*function/.test(src), 'loadBestGauntlet defined');
  assert.ok(/App\.prototype\.saveBestGauntlet\s*=\s*function/.test(src), 'saveBestGauntlet defined');
});

test('v8: app.js restart handles gauntlet mode', () => {
  const src = read('src/app.js');
  const m = src.match(/App\.prototype\.restart\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'restart method body found');
  assert.ok(/gauntlet/.test(m[1]), 'restart handles gauntlet mode');
});

test('v8: app.js stepSimulation handles gauntlet round flow', () => {
  const src = read('src/app.js');
  assert.ok(/mode\s*===\s*'gauntlet'/.test(src), 'stepSimulation references gauntlet mode');
  assert.ok(/onGauntletStageEnd/.test(src), 'stepSimulation calls onGauntletStageEnd');
});

test('v8: app.js boot wires btn-gauntlet', () => {
  const src = read('src/app.js');
  assert.ok(/on\('btn-gauntlet'/.test(src), 'boot wires btn-gauntlet click');
});

test('v8: app.js boot wires btn-rematch for gauntlet', () => {
  const src = read('src/app.js');
  const m = src.match(/on\('btn-rematch'[\s\S]*?\}\);/);
  assert.ok(m, 'btn-rematch handler found');
  assert.ok(/gauntlet/.test(m[0]), 'btn-rematch handles gauntlet mode');
});

test('v8: app.js test hooks expose gauntlet state', () => {
  const src = read('src/app.js');
  assert.ok(/getGauntletStage/.test(src), 'getGauntletStage hook exists');
  assert.ok(/getGauntletResults/.test(src), 'getGauntletResults hook exists');
  assert.ok(/getGauntletHabits/.test(src), 'getGauntletHabits hook exists');
  assert.ok(/getGauntletSummaryLines/.test(src), 'getGauntletSummaryLines hook exists');
  assert.ok(/startGauntlet/.test(src), 'startGauntlet hook exists');
});

test('v8: app.js showMenu resets gauntlet state', () => {
  const src = read('src/app.js');
  const m = src.match(/App\.prototype\.showMenu\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'showMenu method body found');
  assert.ok(/gauntletStage\s*=\s*0/.test(m[1]), 'showMenu resets gauntletStage');
  assert.ok(/gauntletResults\s*=\s*\[\]/.test(m[1]), 'showMenu resets gauntletResults');
});

test('v8: app.js gauntlet mode uses roundsToWin 1 for quick stages', () => {
  const src = read('src/app.js');
  const m = src.match(/App\.prototype\.startGauntletStage\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'startGauntletStage method body found');
  assert.ok(/roundsToWin:\s*1/.test(m[1]), 'gauntlet stages use roundsToWin: 1');
});

test('v8: app.js startGauntletStage selects correct AI per stage', () => {
  const src = read('src/app.js');
  const m = src.match(/App\.prototype\.startGauntletStage\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'startGauntletStage method body found');
  assert.ok(/RushdownStriker/.test(m[1]), 'stage 1 uses RushdownStriker');
  assert.ok(/IronCounter/.test(m[1]), 'stage 2 uses IronCounter');
  assert.ok(/EchoGhost/.test(m[1]), 'stage 3 uses EchoGhost');
});

test('v8: app.js loadBestGauntlet has safe fallback for blocked storage', () => {
  const src = read('src/app.js');
  const m = src.match(/App\.prototype\.loadBestGauntlet\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'loadBestGauntlet method body found');
  assert.ok(/try\s*\{/.test(m[1]), 'loadBestGauntlet wraps in try/catch');
  assert.ok(/catch/.test(m[1]), 'loadBestGauntlet has catch block');
});

// ============================================ v8: echo_ai.js DOM-free check
test('v8: echo_ai.js remains DOM-free after v8 additions', () => {
  const src = read('src/echo_ai.js');
  assert.ok(!/\bdocument\b/.test(src), 'echo_ai.js never references document');
  assert.ok(!/\bwindow\b/.test(src), 'echo_ai.js never references window');
  assert.ok(!/requestAnimationFrame|canvas|getContext|localStorage|navigator\./.test(src),
    'echo_ai.js has no browser API usage');
});

// ============================================ v8: zero em/en dashes in new code
test('v8: echo_ai.js v8 additions have zero em/en dashes', () => {
  const src = read('src/echo_ai.js');
  assert.ok(!src.includes('\u2014'), 'echo_ai.js has no em dash');
  assert.ok(!src.includes('\u2013'), 'echo_ai.js has no en dash');
});

test('v8: app.js v8 additions have zero em/en dashes', () => {
  const src = read('src/app.js');
  assert.ok(!src.includes('\u2014'), 'app.js has no em dash');
  assert.ok(!src.includes('\u2013'), 'app.js has no en dash');
});

// ============================================ v8: gauntlet match simulation
test('v8: gauntlet stage match ends after one round (roundsToWin 1)', () => {
  const m = new Engine.Match({ roundsToWin: 1, seed: 3111, p1x: 430, p2x: 490 });
  for (let i = 0; i < Engine.ROUND_INTRO_FRAMES; i++) m.step(blank(), blank());
  assert.equal(m.phase, 'fight');
  // Force a KO: set P2 health low and land a light hit.
  m.p2.health = 1;
  m.step(input({ light: true }), blank());
  // Step through hitstop, KO slow-mo, and round end.
  for (let i = 0; i < 120; i++) {
    m.step(blank(), blank());
    if (m.phase === 'matchEnd') break;
  }
  assert.equal(m.phase, 'matchEnd', 'single-round match reaches matchEnd');
  assert.equal(m.matchWinner, 1, 'P1 wins the stage');
});

test('v8: RushdownStriker can play a full deterministic stage match', () => {
  const m = fightMatch({ roundsToWin: 1, seed: 3111, p1x: 360, p2x: 600 });
  const ai = new EchoAI.RushdownStriker(1001);
  let frames = 0;
  while (m.phase === 'fight' && frames < 3600) {
    const p2Input = ai.step(m.p2, m.p1);
    m.step(blank(), p2Input);
    frames++;
  }
  assert.ok(frames > 0, 'match ran for at least 1 frame');
  assert.ok(frames < 3600, 'match completed within 60 seconds');
});

test('v8: IronCounter can play a full deterministic stage match', () => {
  const m = fightMatch({ roundsToWin: 1, seed: 3222, p1x: 360, p2x: 600 });
  const ai = new EchoAI.IronCounter(2002);
  let frames = 0;
  while (m.phase === 'fight' && frames < 3600) {
    const p2Input = ai.step(m.p2, m.p1);
    m.step(blank(), p2Input);
    frames++;
  }
  assert.ok(frames > 0, 'match ran for at least 1 frame');
  assert.ok(frames < 3600, 'match completed within 60 seconds');
});

test('v8: EchoGhost boss can play a full deterministic stage match', () => {
  const m = fightMatch({ roundsToWin: 1, seed: 3333, p1x: 360, p2x: 600 });
  // Build a habit profile from simulated player behavior.
  const recorder = new Engine.RoundRecorder(1);
  for (let i = 0; i < 120; i++) {
    recorder.record(input({ light: i % 8 === 0, right: true }), m.p1, m.p2);
  }
  const profile = EchoAI.analyzeHabits(recorder);
  const ai = new EchoAI.EchoGhost(profile, { level: 3, seed: 3003 });
  let frames = 0;
  while (m.phase === 'fight' && frames < 3600) {
    const p2Input = ai.step(m.p2, m.p1);
    m.step(blank(), p2Input);
    frames++;
  }
  assert.ok(frames > 0, 'match ran for at least 1 frame');
  assert.ok(frames < 3600, 'match completed within 60 seconds');
});

// ============================================ v8: check.js includes v8.test.js
test('v8: scripts/check.js includes tests/v8.test.js in JS_FILES', () => {
  const check = read('scripts/check.js');
  assert.ok(/v8\.test\.js/.test(check), 'check.js references v8.test.js');
});

// ============================================ v8 R2: P1/P2 regressions
test('v8 R2: gauntlet best-record grade uses explicit rank S > A > B > C (never string compare)', () => {
  const app = read('src/app.js');
  assert.ok(/GRADE_RANK\s*=\s*\{\s*S:\s*4,\s*A:\s*3,\s*B:\s*2,\s*C:\s*1\s*\}/.test(app), 'GRADE_RANK map missing');
  assert.ok(/curRank\s*>\s*prevRank/.test(app), 'grade comparison does not use numeric rank');
  assert.ok(!/grade\s*<\s*prevBest\.grade/.test(app), 'inverted lexicographic grade comparison still present');
});

test('v8 R2: gauntlet tracks peak P1 combo live per frame in stepSimulation', () => {
  const app = read('src/app.js');
  assert.ok(/this\.gauntletStageBestCombo\s*=\s*0/.test(app), 'gauntletStageBestCombo not initialized per stage');
  assert.ok(/liveCombo\s*=\s*this\.snap\.p1\.comboCount/.test(app), 'stepSimulation does not poll live comboCount');
  assert.ok(/stagePeak\s*=\s*Math\.max\(this\.gauntletStageBestCombo/.test(app), 'onGauntletStageEnd does not record stagePeak');
});

test('v8 R2: active gauntlet pip uses distinct high-contrast border token', () => {
  const css = read('styles.css');
  const rule = css.match(/\.gauntlet-pip\.pip-active\s*\{[^}]*\}/);
  assert.ok(rule, 'pip-active rule missing');
  assert.ok(/border-color:\s*var\(--ink\)/.test(rule[0]), 'pip-active border-color does not use var(--ink)');
});

test('v8 R2: non-gauntlet mode entry resets gauntletStage and hides pips', () => {
  const app = read('src/app.js');
  for (const fn of ['startArcade', 'startTraining', 'startDemo']) {
    const start = app.indexOf(`App.prototype.${fn}`);
    const body = app.slice(start, start + 350);
    assert.ok(/this\.gauntletStage\s*=\s*0/.test(body), `${fn} does not reset gauntletStage`);
    assert.ok(/this\.updateGauntletPips\(\)/.test(body), `${fn} does not update gauntlet pips`);
  }
});
