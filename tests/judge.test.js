'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Engine = require('../src/engine.js');
const AI = require('../src/echo_ai.js');
global.self = global;
global.EchoEngine = Engine;
require('../src/renderer.js');

test('the exhibition teaches a real throw counter, then changes approach', () => {
  const match = new Engine.Match({ roundsToWin: 99, seed: 20260214 });
  const demo = new AI.GuidedDemo(20260214);
  let opponent = new AI.SparringAI(777);
  const profiles = [];
  let linkedTech = false;
  for (let round = 1; round <= 3; round++) {
    const recorder = new Engine.RoundRecorder(1);
    for (let tick = 0; tick < 1800; tick++) {
      const input = demo.playerInput(match.p1, match.p2, match.roundFrame, round);
      const snap = match.step(input, opponent.step(match.p2, match.p1));
      const read = opponent.consumePendingRead?.();
      if (round === 2 && read?.kind === 'THROW TECH' && read.habit === 'Throw-Spam' &&
          match.tryEchoRead(read.kind) && snap.events.some(e => e.type === 'throwTech')) {
        linkedTech = true;
      }
      if (snap.phase === 'fight') recorder.record(input, match.p1, match.p2, snap.events);
      if (snap.phase === 'roundEnd' || snap.phase === 'matchEnd') break;
    }
    const profile = AI.analyzeHabits(recorder);
    profiles.push(profile);
    if (round === 1) assert.ok(match.stats.p1Throws >= 2);
    if (round < 3) {
      assert.equal(AI.habitLockStatus(profile).label, 'Throw-Spam');
      assert.ok(match.nextRound());
      opponent = new AI.EchoGhost(profile, { level: round, seed: 4242 + (round + 1) * 101 });
    }
  }
  assert.ok(linkedTech, 'a learned read and a resolved tech coincide');
  assert.equal(match.phase, 'matchEnd');
  assert.equal(profiles[2].throwRatio, 0);
  assert.ok(profiles[2].attackCount > 0);
});

test('throw counter odds on the card track the current level', () => {
  for (const [level, percent] of [[1, 70], [2, 85], [3, 100]]) {
    const card = AI.adaptationSummary({ throwRatio: 1 }, level);
    assert.ok(card[2].includes('throw-tech+' + percent + '%'));
  }
});

function scene(w, h, x1, x2, dpr = 1, reduced = false) {
  const texts = [], rects = [];
  const ctx = new Proxy({
    measureText: text => ({ width: text.length * 7 * dpr }),
    fillText: (text, x, y) => texts.push({ text, x, y }),
    roundRect: (x, y, width, height) => rects.push({ x, y, width, height })
  }, { get: (target, key) => target[key] || (() => {}) });
  const r = new global.EchoRenderer.Renderer({ width: w * dpr, height: h * dpr, getContext: () => ctx });
  r.dpr = dpr;
  r.setReducedMotion(reduced);
  const snap = new Engine.Match({ p1x: x1, p2x: x2 }).snapshot();
  const t = r.worldTransform();
  r.frameBout(snap, t);
  return { r, snap, t, texts, rects };
}

test('portrait framing fits both fighters across corners, crossovers and separation', () => {
  for (const dpr of [1, 2, 3]) {
    for (const [a, b] of [[17, 72], [943, 780], [120, 870], [17, 943], [800, 850]]) {
      const { t } = scene(390, 655, a, b, dpr);
      const reversed = scene(390, 655, b, a, dpr);
      assert.deepEqual(t, reversed.t);
      for (const x of [a, b]) {
        assert.ok((x - 17) * t.scale + t.offsetX >= -0.001);
        assert.ok((x + 17) * t.scale + t.offsetX <= t.w + 0.001);
      }
      if (Math.abs(a - b) <= 240) assert.ok(Engine.STAND_HEIGHT * t.scale / dpr > 90);
    }
  }
});

test('reduced motion and desktop keep a fixed full-stage camera', () => {
  for (const [w, h, reduced] of [[390, 655, true], [1100, 751, false], [640, 333, false]]) {
    const { t } = scene(w, h, 700, 760, 1, reduced);
    assert.equal(t.offsetX, 0);
    assert.equal(t.scale, w / Engine.STAGE_WIDTH);
  }
});

test('read and grab cues follow the portrait camera away from stage center', () => {
  const { r, snap, t, texts } = scene(390, 655, 710, 770, 2);
  snap.echoReadKind = 'THROW TECH';
  snap.echoReadFlashFrames = 20;
  snap.p1.grabbed = true;
  snap.p1.grabTimer = 3;
  r.drawEchoReadCue(snap, t);
  r.drawTechPrompt(snap, t);
  assert.equal(texts[0].x, snap.p2.x * t.scale + t.offsetX);
  assert.equal(texts[1].x, snap.p1.x * t.scale + t.offsetX);
});

test('embed hints clear the floor and chained techs stay below the HUD', () => {
  const { r, snap, t, rects, texts } = scene(640, 333, 450, 510);
  r.emergingHabitText = 'Echo watching';
  r.controlHintText = 'Hold BACK to guard. Hold DOWN to crouch-block lows.';
  r.drawHud(snap, t);
  r.drawControlHint(t);
  assert.ok(rects.at(-1).y > t.groundY + 6);
  r.addCallout('THROW TECH!');
  r.tickSim();
  r.addCallout('THROW TECH!');
  r.drawCallouts(t);
  assert.equal(r.callouts.length, 1);
  assert.equal(texts.at(-1).text, 'THROW TECH!');
  assert.ok(rects.at(-1).y > r.hudStripBottom);
});

// Boot the real app with just the canvas and card nodes. No clock or RAF.
function bootBout() {
  const elements = {
    game: { getContext: () => ({}), getBoundingClientRect: () => ({ width: 640, height: 333 }) },
    'echo-card': { classList: { toggle(name, hidden) { this.hidden = hidden; } } },
    'echo-card-title': {}
  };
  const env = {
    EchoEngine: Engine, EchoAI: AI, EchoRenderer: global.EchoRenderer,
    addEventListener() {}, location: { protocol: 'file:' },
    document: { addEventListener() {}, getElementById: id => elements[id] || null }
  };
  require('node:vm').runInNewContext(
    require('node:fs').readFileSync(require.resolve('../src/app.js'), 'utf8'), env);
  return { B: env.__ECHO_BOUT__, app: env.__ECHO_BOUT_APP__, elements };
}

test('Arcade teaches movement and attacks before the first exchange, then guard', () => {
  const { B } = bootBout();
  B.setMode('arcade');
  assert.match(B.getCurrentHint(), /A .*D move.*J light.*K heavy.*E throw/);
  B.stepFrames(285);
  assert.match(B.getCurrentHint(), /guard/);
  B.setMode('demo');
  assert.match(B.getCurrentHint(), /Blue/);
});

test('the adaptation card owns the transition and clears for the next intro', () => {
  const { B, app, elements } = bootBout();
  B.setMode('demo');
  B.stepFrames(600);
  assert.equal(B.getAppState(), 'transition');
  assert.match(elements['echo-card-title'].textContent, /ADAPTING FOR ROUND 2/);
  assert.equal(elements['echo-card'].classList.hidden, false);
  assert.equal(app.renderer.echoCardOpen, true);
  B.stepFrames(150);
  assert.equal(B.getSnapshot().phase, 'intro');
  assert.equal(app.renderer.echoCardOpen, false);
  assert.equal(elements['echo-card'].classList.hidden, true);
  assert.equal(B.getRendererInfo().banner, 'ROUND 2');
});

test('the demo compares actual landed throws and credits only round two escapes', () => {
  const { B, app } = bootBout();
  B.setMode('demo');
  B.stepFrames(600);
  const first = B.getSnapshot().stats;
  B.stepFrames(150);
  assert.match(B.getRendererInfo().echoText, /R1 +7.*R2 +0 landed, 0 escaped$/);
  assert.equal(app.demoThrowScore({ p1Throws: first.p1Throws + 3, p2Techs: first.p2Techs + 4 }),
    'R1  7 throws landed   ·   R2  3 landed, 4 escaped');
  B.stepFrames(150);
  assert.match(B.getRendererInfo().echoText, /1 escaped$/);
  B.stepFrames(1500);
  assert.equal(B.getAppState(), 'matchEnd');
  assert.match(B.getAdaptationLines()[3], /R1 +7.*R2 +0 landed, 10 escaped$/);
  assert.equal(B.getCounterDrill().habit, 'Throw-Spam');
  B.startCounterDrill();
  assert.equal(B.getRendererInfo().banner, null);
  assert.equal(B.getDrillState().progress, '0/3');
});

test('drill goal replaces the frame panel without removing it from ordinary training', () => {
  const { r, snap, t, texts } = scene(640, 333, 420, 500);
  r.mode = 'training';
  r.frameData = ['FRAME DATA'];
  r.drawHud(snap, t);
  assert.ok(texts.some(x => x.text === 'FRAME DATA'));
  texts.length = 0;
  r.setDrillGoal('BREAK THE MIRROR', 'Delay a throw');
  r.drawHud(snap, t);
  r.drawDrillGoal(t);
  assert.ok(!texts.some(x => x.text === 'FRAME DATA'));
  assert.ok(texts.some(x => x.text === 'Progress: 0/3'));
});

test('drill status keeps urgent input, reads and results in a single row', () => {
  const { r, snap } = scene(640, 333, 420, 500);
  r.echoProfileText = 'profile';
  assert.equal(r.drillStatus(snap), 'profile');
  r.addCallout('COUNTER!');
  assert.equal(r.drillStatus(snap), 'COUNTER!');
  r.setComboRank('SHARP x3');
  assert.equal(r.drillStatus(snap), 'SHARP x3');
  r.setBanner('FIGHT');
  assert.equal(r.drillStatus(snap), 'FIGHT');
  r.setBanner('DRILL COMPLETE');
  assert.match(r.drillStatus(snap), /Retry Drill/);
  snap.echoReadKind = 'GUARD';
  snap.echoReadFlashFrames = 10;
  assert.equal(r.drillStatus(snap), 'ECHO READ: GUARD');
  snap.p1.grabbed = true;
  snap.p1.grabTimer = 3;
  assert.equal(r.drillStatus(snap), 'TECH! Press THROW');
});

test('portrait banner title and subtitle leave a safe margin at every pixel ratio', () => {
  for (const dpr of [1, 2, 3]) {
    const { r, t } = scene(390, 655, 420, 500, dpr);
    const widths = [];
    r.ctx.fillText = (text, x, y, maxWidth) => widths.push(maxWidth);
    r.setBanner('ECHO ADAPTING...', 'Adapting to a repeated throw');
    r.drawBanner(t);
    assert.deepEqual(widths, [366 * dpr, 366 * dpr]);
  }
});

test('the offline pack matches the complete local game shell', () => {
  const sw = require('node:fs').readFileSync(require.resolve('../sw.js'), 'utf8');
  const assets = sw.match(/var ASSETS = \[([\s\S]*?)\];/)[1];
  assert.deepEqual([...assets.matchAll(/'([^']+)'/g)].map(m => m[1]), [
    './', './index.html', './styles.css', './manifest.webmanifest',
    './src/engine.js', './src/echo_ai.js', './src/audio.js', './src/renderer.js', './src/app.js'
  ]);
});
