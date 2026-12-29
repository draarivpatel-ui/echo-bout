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
