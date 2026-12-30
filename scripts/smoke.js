#!/usr/bin/env node
'use strict';
/*
 * Echo Bout: headless Chromium smoke test (zero npm dependencies).
 * Drives Google Chrome/Chromium over the DevTools Protocol using Node's
 * built-in fetch + WebSocket. Verifies: boot, arena rendering, real keyboard
 * combat, Training Lab overlays + slow-mo replay, Guided Demo, Echo Arcade
 * adaptation across arenas, 0 console/page errors, and 0 horizontal overflow
 * on desktop (1280x800) and mobile (390x844).
 *
 * Usage: node scripts/smoke.js   (set CHROME_BIN to override browser path)
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..');
const PAGE_URL = pathToFileURL(path.join(ROOT, 'index.html')).href;
const PORT = 9333;

const CHROME_CANDIDATES = [
  process.env.CHROME_BIN,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser'
].filter(Boolean);

function findChrome() {
  for (const c of CHROME_CANDIDATES) {
    try { fs.accessSync(c, fs.constants.X_OK); return c; } catch (e) { /* next */ }
  }
  throw new Error('No Chrome/Chromium found. Set CHROME_BIN.');
}

// ------------------------------------------------------------------ CDP client
class CDP {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);
      } else if (msg.method) {
        const cbs = this.listeners.get(msg.method) || [];
        for (const cb of cbs) cb(msg.params);
      }
    });
  }
  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });
    return new CDP(ws);
  }
  send(method, params) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params: params || {} }));
    });
  }
  on(method, cb) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(cb);
  }
  waitEvent(method, timeoutMs) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timeout waiting for ' + method)), timeoutMs || 15000);
      this.on(method, (params) => { clearTimeout(timer); resolve(params); });
    });
  }
  close() { try { this.ws.close(); } catch (e) { /* ignore */ } }
}

// ------------------------------------------------------------- in-page suites
const DESKTOP_SUITE = String.raw`
(async function () {
  const results = [];
  function check(name, cond, detail) {
    results.push({ name: name, pass: !!cond, detail: detail === undefined ? '' : String(detail) });
  }
  const B = window.__ECHO_BOUT__;
  check('boot: test hooks present', !!B);
  if (!B) return { results: results };
  B.setManual(true);
  check('boot: no page errors at load', B.errors.length === 0, B.errors.join('; '));

  // --- v11 fix5: Hitboxes button reads OFF on cold start ---
  const boxesBtn = document.getElementById('btn-boxes');
  check('v11: Hitboxes cold start reads OFF', boxesBtn && boxesBtn.textContent === 'Hitboxes: OFF',
    boxesBtn && boxesBtn.textContent);

  // --- v11 fix6: Echo Arcade leads the menu with the action prompt ---
  const firstBtn = document.querySelector('#menu .menu-buttons button');
  check('v11: Echo Arcade is the first menu button', firstBtn && firstBtn.id === 'btn-arcade',
    firstBtn && firstBtn.id);
  const arcadeSmall = firstBtn ? firstBtn.querySelector('small') : null;
  check('v11: arcade prompt is "Repeat a move. Fight its counter."',
    arcadeSmall && arcadeSmall.textContent === 'Repeat a move. Fight its counter.',
    arcadeSmall && arcadeSmall.textContent);

  // --- v11 fix6: banner durations tick from simulation, not paints ---
  B.debugSetBanner('TICK TEST', '', 10);
  for (let i = 0; i < 5; i++) B.renderOnce(); // paints without sim ticks
  check('v11: paints do not decay the banner', B.getRendererInfo().bannerFrames === 10,
    'frames=' + B.getRendererInfo().bannerFrames);
  B.stepFrames(10);
  check('v11: sim ticks decay the banner', B.getRendererInfo().bannerFrames === 0,
    'frames=' + B.getRendererInfo().bannerFrames);

  // menu layout overflow (desktop)
  let ov = B.getOverflow();
  check('layout: menu no h-overflow @1280x800', ov.overflowX === false, JSON.stringify(ov));

  // --- v4: attract mode live behind the title overlay ---
  const attract0 = B.getAttractInfo();
  check('attract: live skirmish active on menu load', attract0 && attract0.active === true, JSON.stringify(attract0));
  B.stepAttract(60);
  const attract1 = B.getAttractInfo();
  check('attract: simulation advances deterministically', attract1.frame >= attract0.frame + 60,
    attract0.frame + ' -> ' + attract1.frame);
  B.renderOnce();
  let attractNonBlack = -1;
  try {
    const cvA = document.getElementById('game');
    const imgA = cvA.getContext('2d').getImageData(0, 0, cvA.width, cvA.height).data;
    attractNonBlack = 0;
    for (let i = 0; i < imgA.length; i += 4 * 97) {
      if (imgA[i] + imgA[i + 1] + imgA[i + 2] > 24) attractNonBlack++;
    }
  } catch (e) { attractNonBlack = -1; }
  check('attract: canvas alive behind title overlay', attractNonBlack > 50, 'nonBlack=' + attractNonBlack);

  // --- Echo Arcade boot + arena rendering ---
  B.setMode('arcade');
  check('attract: pauses when a match starts', B.getAttractInfo().active === false);
  B.stepFrames(130);
  let snap = B.getSnapshot();
  check('arcade: reaches FIGHT phase', snap && snap.phase === 'fight', snap && snap.phase);
  check('arcade: arena 1 = Sunlit Courtyard', B.getRendererInfo().arena === 'Sunlit Courtyard', B.getRendererInfo().arena);
  B.renderOnce();
  const cv = document.getElementById('game');
  let distinct = 0, nonBlack = 0, renderErr = '';
  try {
    const img = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
    const seen = new Set();
    for (let i = 0; i < img.length; i += 4 * 97) {
      seen.add((img[i] >> 4) + ',' + (img[i + 1] >> 4) + ',' + (img[i + 2] >> 4));
      if (img[i] + img[i + 1] + img[i + 2] > 24) nonBlack++;
    }
    distinct = seen.size;
  } catch (e) { renderErr = String(e); }
  check('arena render: canvas non-blank', !renderErr && distinct > 8 && nonBlack > 50,
    'colors=' + distinct + ' nonBlack=' + nonBlack + ' ' + renderErr);

  // --- Training Lab: real keyboard events through the input map ---
  B.setMode('training');
  B.stepFrames(120);
  // Wait until P1 is ground-actionable (the sparring AI fights back, so P1
  // can be in hitstun/attack recovery when we want to press a key).
  function waitActionable(max) {
    for (let i = 0; i < (max || 180); i++) {
      const s = B.getSnapshot();
      if (s && !s.p1.airborne &&
          (s.p1.state === 'idle' || s.p1.state === 'walkF' || s.p1.state === 'walkB' || s.p1.state === 'crouch')) {
        return true;
      }
      B.stepFrames(1);
    }
    return false;
  }
  function tapKey(code, settleFrames) {
    window.dispatchEvent(new KeyboardEvent('keydown', { code: code }));
    B.stepFrames(1);
    window.dispatchEvent(new KeyboardEvent('keyup', { code: code }));
    B.stepFrames(settleFrames || 0);
  }

  const x0 = B.getSnapshot().p1.x;
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyD' }));
  B.stepFrames(40);
  window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyD' }));
  const x1 = B.getSnapshot().p1.x;
  check('keyboard: D walks right', x1 > x0 + 50, x0.toFixed(1) + ' -> ' + x1.toFixed(1));

  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyD' }));
  B.stepFrames(60);
  window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyD' }));

  waitActionable();
  let before = B.getSnapshot().p1.attacksThrown;
  tapKey('KeyJ', 30);
  check('keyboard: J throws light strike', B.getSnapshot().p1.attacksThrown > before,
    before + ' -> ' + B.getSnapshot().p1.attacksThrown);

  waitActionable();
  before = B.getSnapshot().p1.attacksThrown;
  tapKey('KeyK', 45);
  check('keyboard: K throws heavy strike', B.getSnapshot().p1.attacksThrown > before,
    before + ' -> ' + B.getSnapshot().p1.attacksThrown);

  waitActionable();
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
  B.stepFrames(2);
  window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' }));
  snap = B.getSnapshot();
  check('keyboard: W jumps', snap.p1.airborne === true || snap.p1.y > 0, 'y=' + snap.p1.y.toFixed(1));

  // wait for landing, then crouch-block
  for (let i = 0; i < 120 && B.getSnapshot().p1.airborne; i++) B.stepFrames(1);
  waitActionable();
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyS' }));
  B.stepFrames(3);
  snap = B.getSnapshot();
  check('keyboard: S crouch-blocks', snap.p1.crouching === true && snap.p1.blocking === true,
    'state=' + snap.p1.state);
  window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyS' }));

  // --- Training overlays ---
  check('training: hitbox overlay ON', B.getRendererInfo().showBoxes === true);
  check('training: frame-data readout present', B.getFrameData().length >= 4, B.getFrameData().length + ' lines');

  // --- v4: Training Lab frame data shows true on-block values (P1-1) ---
  function p1Lines() {
    const lines = B.getFrameData();
    const s = lines.findIndex((l) => l.indexOf('P1') === 0);
    const e = lines.findIndex((l) => l.indexOf('P2') === 0);
    return lines.slice(s, e === -1 ? lines.length : e).join('\n');
  }
  function fullInput(over) {
    return Object.assign({ left: false, right: false, up: false, down: false,
      light: false, heavy: false, dash: false, throw: false, special: false }, over);
  }
  B.setMode('training');
  B.stepFrames(120);
  waitActionable();
  B.debugSetPositions(430, 900);
  B.setInjectedInput(fullInput({ light: true }));
  B.stepFrames(1);
  B.setInjectedInput(null);
  B.stepFrames(4); // moveFrame 4 = light first active frame
  let fd = p1Lines();
  check('v4: light on-block shows -2f at first active frame', fd.indexOf('on-block -2f') !== -1,
    fd.replace(/\n/g, ' | '));
  B.stepFrames(20);
  waitActionable();
  B.debugSetPositions(430, 900);
  B.setInjectedInput(fullInput({ heavy: true }));
  B.stepFrames(1);
  B.setInjectedInput(null);
  B.stepFrames(10); // moveFrame 10 = heavy first active frame
  fd = p1Lines();
  check('v4: heavy on-block shows -8f at first active frame', fd.indexOf('on-block -8f') !== -1,
    fd.replace(/\n/g, ' | '));

  // --- v4: Throw connects at close range (beats guard) ---
  let throwOk = false;
  let throwDetail = '';
  for (let attempt = 0; attempt < 4 && !throwOk; attempt++) {
    waitActionable();
    B.debugSetPositions(430, 470);
    const hp0 = B.getSnapshot().p2.health;
    B.setInjectedInput(fullInput({ throw: true }));
    B.stepFrames(1);
    B.setInjectedInput(null);
    B.stepFrames(12);
    const s = B.getSnapshot();
    throwDetail = 'attempt ' + attempt + ' p2hp ' + hp0 + ' -> ' + s.p2.health;
    if (s.p2.health < hp0) throwOk = true;
    B.stepFrames(30);
  }
  check('v4: throw connects at close range', throwOk, throwDetail);

  // --- v4: Echo Surge costs 50 meter, fires, and damages ---
  let specialOk = false;
  let specialDetail = '';
  for (let attempt = 0; attempt < 4 && !specialOk; attempt++) {
    waitActionable();
    B.debugSetPositions(430, 500);
    B.debugSetMeter(1, 100);
    B.setInjectedInput(fullInput({ special: true }));
    B.stepFrames(1);
    const s1 = B.getSnapshot();
    B.setInjectedInput(null);
    const meterAfter = s1.p1.meter;
    const specialEvent = s1.events.some((e) => e.type === 'special');
    B.stepFrames(20);
    const s2 = B.getSnapshot();
    specialDetail = 'attempt ' + attempt + ' meter=' + meterAfter + ' event=' + specialEvent +
      ' p2hp=' + s2.p2.health;
    if (meterAfter === 50 && specialEvent && s2.p2.health < 100) specialOk = true;
    B.stepFrames(30);
  }
  check('v4: Echo Surge costs 50 meter, fires, and damages', specialOk, specialDetail);

  // --- slow-mo replay ---
  B.stepFrames(60);
  B.startReplay();
  let rs = B.getReplayState();
  check('training: slow-mo replay starts', rs.state === 'replay' && rs.length > 10, JSON.stringify(rs));
  B.stepFrames(30);
  B.stopReplay();
  check('training: replay exits cleanly', B.getReplayState().state === 'playing');

  // --- Pause / Resume (training mode) ---
  B.setMode('training');
  B.stepFrames(120);
  const frameBeforePause = B.getSnapshot().frame;
  B.pause();
  check('pause: isPaused returns true', B.isPaused() === true);
  check('pause: appState is paused', B.getAppState() === 'paused', B.getAppState());
  B.stepFrames(30);
  const frameAfterPause = B.getSnapshot().frame;
  check('pause: simulation frozen (frame unchanged)', frameAfterPause === frameBeforePause,
    frameBeforePause + ' -> ' + frameAfterPause);
  B.resume();
  check('resume: isPaused returns false', B.isPaused() === false);
  check('resume: appState restored', B.getAppState() === 'playing', B.getAppState());
  B.stepFrames(10);
  check('resume: simulation continues', B.getSnapshot().frame > frameAfterPause,
    frameAfterPause + ' -> ' + B.getSnapshot().frame);

  // --- Pause toggle via togglePause ---
  B.togglePause();
  check('togglePause: pauses', B.isPaused() === true);
  B.togglePause();
  check('togglePause: resumes', B.isPaused() === false);

  // --- Replay button in arcade mode (restarts bout) ---
  B.setMode('arcade');
  B.stepFrames(200);
  const arcadeFrameBefore = B.getSnapshot().frame;
  B.handleReplayButton();
  const arcadeFrameAfter = B.getSnapshot().frame;
  check('replay(arcade): restarts bout (frame reset)', arcadeFrameAfter < arcadeFrameBefore,
    arcadeFrameBefore + ' -> ' + arcadeFrameAfter);
  check('replay(arcade): still in arcade mode', B.getMode() === 'arcade', B.getMode());
  check('replay(arcade): appState is playing', B.getAppState() === 'playing', B.getAppState());

  // --- Replay button in demo mode (restarts bout) ---
  B.setMode('demo');
  B.stepFrames(200);
  const demoFrameBefore = B.getSnapshot().frame;
  B.handleReplayButton();
  const demoFrameAfter = B.getSnapshot().frame;
  check('replay(demo): restarts bout (frame reset)', demoFrameAfter < demoFrameBefore,
    demoFrameBefore + ' -> ' + demoFrameAfter);
  check('replay(demo): still in demo mode', B.getMode() === 'demo', B.getMode());

  // --- Replay button in training mode (slow-mo replay, not restart) ---
  B.setMode('training');
  B.stepFrames(120);
  const trainingFrameBefore = B.getSnapshot().frame;
  B.handleReplayButton();
  const trainingState = B.getAppState();
  check('replay(training): enters replay state (not restart)', trainingState === 'replay', trainingState);
  B.stopReplay();

  // --- Restart from pause overlay ---
  B.setMode('arcade');
  B.stepFrames(200);
  B.pause();
  B.restart();
  check('restart: unpauses and restarts', B.isPaused() === false && B.getAppState() === 'playing',
    'paused=' + B.isPaused() + ' state=' + B.getAppState());
  check('restart: frame reset', B.getSnapshot().frame < 200, 'frame=' + B.getSnapshot().frame);

  // --- Guided Judge Demo (deterministic exhibition) ---
  B.setInjectedInput(null);
  B.setMode('demo');
  let demoSteps = 0;
  while (B.getAppState() !== 'matchEnd' && demoSteps < 26000) { B.stepFrames(1); demoSteps++; }
  check('demo: exhibition reaches a result', B.getAppState() === 'matchEnd',
    'steps=' + demoSteps + ' state=' + B.getAppState());
  check('demo: echo counter-profile displayed', (B.getEchoDisplay() || '').indexOf('Adapting to:') === 0,
    B.getEchoDisplay());

  check('demo: repeated throws lead to a linked tech and a playable drill',
    B.getReadLog().some(r => r.kind === 'THROW TECH' && r.habit === 'Throw-Spam' && r.linked) &&
    B.getCounterDrill() && B.getCounterDrill().habit === 'Throw-Spam',
    JSON.stringify(B.getAdaptationLines()));

  // --- Echo Arcade: adaptation across all three arenas ---
  B.setMode('arcade');
  B.setInjectedInput(function (p1, p2, f) {
    const dist = Math.abs(p2.x - p1.x);
    const inp = { left: false, right: false, up: false, down: false, light: false, heavy: false, dash: false };
    if (dist > 70) inp.right = true;
    else if (f % 40 === 20) inp.dash = true;
    else if (f % 40 === 34) inp.light = true;
    else if (dist > 50) inp.right = true;
    return inp;
  });
  const arenas = [];
  let lastArena = '';
  let steps = 0;
  while (steps < 30000 && B.getAppState() !== 'matchEnd') {
    B.stepFrames(1); steps++;
    const a = B.getRendererInfo().arena;
    if (a !== lastArena) { arenas.push(a); lastArena = a; }
  }
  B.setInjectedInput(null);
  check('arcade: progresses through multiple arenas', arenas.length >= 2, arenas.join(' -> '));
  check('arcade: reaches Clockwork Rooftop (arena 3)', arenas.indexOf('Clockwork Rooftop') >= 0, arenas.join(' -> '));
  check('arcade: echo counter-profile on HUD', (B.getRendererInfo().echoText || '').indexOf('Adapting to:') === 0,
    B.getRendererInfo().echoText);
  check('arcade: full 3-round match completes', B.getAppState() === 'matchEnd',
    'steps=' + steps + ' state=' + B.getAppState());

  // --- in-game layout overflow (desktop) ---
  ov = B.getOverflow();
  check('layout: game no h-overflow @1280x800', ov.overflowX === false, JSON.stringify(ov));

  // ===================== v11: independent judge fixes (browser proof) =====================
  // fix1: zero-meter Surge input is never counted (the exact independent judge regression)
  B.setMode('arcade');
  B.stepFrames(130);
  B.debugSetMeter(1, 0);
  B.setInjectedInput(fullInput({ special: true }));
  B.stepFrames(1);
  B.setInjectedInput(null);
  const recSummary = B.getRecorderSummary();
  check('v11 fix1: zero-meter Surge records zero attacks',
    recSummary && recSummary.attacks === 0 && recSummary.specials === 0,
    JSON.stringify(recSummary));
  check('v11 fix1: zero-meter Surge never enters the attack state',
    B.getSnapshot().p1.state !== 'attack' || B.getSnapshot().p1.move !== 'special',
    B.getSnapshot().p1.state + '/' + B.getSnapshot().p1.move);

  // fix3: Echo Card auto-collapses when combat resumes
  B.setMode('arcade');
  B.setEchoCardVisible(true);
  B.stepFrames(130); // round intro -> FIGHT event
  check('v11 fix3: Echo Card collapsed when combat resumed', B.isEchoCardVisible() === false,
    'visible=' + B.isEchoCardVisible());

  // fix3: canvas buffer matches the actual rendered box
  B.renderOnce();
  const cvBox = document.getElementById('game');
  const cvRect = cvBox.getBoundingClientRect();
  const dprNow = window.devicePixelRatio || 1;
  check('v11 fix3: canvas buffer matches the rendered box',
    Math.abs(cvBox.width - Math.round(cvRect.width * dprNow)) <= 1 &&
    Math.abs(cvBox.height - Math.round(cvRect.height * dprNow)) <= 1,
    cvBox.width + 'x' + cvBox.height + ' vs box ' + Math.round(cvRect.width * dprNow) + 'x' + Math.round(cvRect.height * dprNow));

  // fix4: drill starts clean, idling never scores, goal + retry present
  B.debugStartDrill({
    totalFrames: 600, attackCount: 30, attackCadence: 1.5,
    lightRatio: 0.5, heavyRatio: 0.2, throwRatio: 0.05, specialRatio: 0.02,
    jumpRatio: 0.02, blockRatio: 0.05, dashRatio: 0.2,
    favoriteRange: 70, rangeBuckets: { close: 20, mid: 8, far: 2 },
    dashJabRatio: 0.40, jumpInRatio: 0.05, punishableRatio: 0.1, aggression: 0.7
  });
  let ds = B.getDrillState();
  check('v11 fix4: drill starts with goal and 0/3 progress',
    ds.active === true && ds.goal.length > 0 && ds.progress === '0/3', JSON.stringify(ds));
  check('v11 fix4: drill cleared previous match history', B.getRoundProfiles().length === 0,
    'roundProfiles=' + B.getRoundProfiles().length);
  const retryBtn = document.getElementById('btn-drill-retry');
  check('v11 fix4: Retry Drill button visible during drill',
    retryBtn && !retryBtn.classList.contains('hidden'));
  B.setInjectedInput(null);
  B.stepFrames(600);
  ds = B.getDrillState();
  check('v11 fix4: idling 600 frames keeps the drill at 0/3',
    ds.scored === 0 && ds.progress === '0/3', JSON.stringify(ds));

  // fix5: 1-button keyboard aliases J/Z/Space attack through __one
  B.setMode('training');
  B.stepFrames(120);
  const oneBtn = document.getElementById('btn-onebutton');
  oneBtn.click();
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  check('v11 fix5: 1-Button Mode toggles on', oneBtn.textContent === '1-Button Mode: ON', oneBtn.textContent);
  for (const code of ['KeyJ', 'KeyZ', 'Space']) {
    waitActionable();
    const beforeOne = B.getSnapshot().p1.attacksThrown;
    tapKey(code, 30);
    check('v11 fix5: 1-button alias ' + code + ' attacks',
      B.getSnapshot().p1.attacksThrown > beforeOne,
      beforeOne + ' -> ' + B.getSnapshot().p1.attacksThrown);
  }
  oneBtn.click();
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();

  check('no page errors after full desktop suite', B.errors.length === 0, B.errors.slice(0, 3).join('; '));
  return { results: results };
})()
`;

const MOBILE_SUITE = String.raw`(async function () {
  const results = [];
  function check(name, cond, detail) {
    results.push({ name: name, pass: !!cond, detail: detail === undefined ? '' : String(detail) });
  }
  const B = window.__ECHO_BOUT__;
  check('mobile boot: test hooks present', !!B);
  if (!B) return { results: results };
  B.setManual(true);
  let ov = B.getOverflow();
  check('mobile: menu no h-overflow @390x844', ov.overflowX === false, JSON.stringify(ov));

  B.setMode('arcade');
  B.stepFrames(130);
  check('mobile: reaches FIGHT phase', B.getSnapshot() && B.getSnapshot().phase === 'fight');
  B.renderOnce();
  const cv = document.getElementById('game');
  check('mobile: canvas sized', cv.width > 100 && cv.height > 100, cv.width + 'x' + cv.height);
  ov = B.getOverflow();
  check('mobile: game no h-overflow @390x844', ov.overflowX === false, JSON.stringify(ov));

  B.setMode('training');
  B.stepFrames(120);
  check('mobile: training mode runs', B.getRendererInfo().showBoxes === true);
  ov = B.getOverflow();
  check('mobile: training no h-overflow', ov.overflowX === false, JSON.stringify(ov));

  // --- v4: full touch pad (10 buttons incl. the v11 marked 1-button control)
  // fits 390x844, every VISIBLE target >= 44px ---
  B.setMode('arcade');
  B.stepFrames(130);
  const btns = document.querySelectorAll('#touch-controls [data-action]');
  let minSize = 999;
  const sizes = [];
  let visibleCount = 0;
  btns.forEach((b) => {
    const r = b.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return; // hidden (e.g. tc-one while mode off)
    visibleCount++;
    minSize = Math.min(minSize, r.width, r.height);
    sizes.push(b.getAttribute('data-action') + ':' + Math.round(r.width) + 'x' + Math.round(r.height));
  });
  check('mobile: all 10 touch buttons present (9 + marked 1-button)', btns.length === 10, 'count=' + btns.length);
  check('mobile: every visible touch target >= 44px', visibleCount === 9 && minSize >= 44, 'min=' + minSize + ' ' + sizes.join(' '));

  // --- v11 fix3: dedicated touch row never overlaps the canvas ---
  const tcRect = document.getElementById('touch-controls').getBoundingClientRect();
  const cvRectM = document.getElementById('game').getBoundingClientRect();
  check('v11 fix3: touch row reserved below the canvas (no overlap)',
    tcRect.top >= cvRectM.bottom - 1,
    'touch.top=' + Math.round(tcRect.top) + ' canvas.bottom=' + Math.round(cvRectM.bottom));

  // --- v11 fix3: canvas buffer matches the actual (smaller) box ---
  B.renderOnce();
  const cvM = document.getElementById('game');
  const dprM = window.devicePixelRatio || 1;
  check('v11 fix3: mobile canvas buffer matches its box',
    Math.abs(cvM.width - Math.round(cvRectM.width * dprM)) <= 1 &&
    Math.abs(cvM.height - Math.round(cvRectM.height * dprM)) <= 1,
    cvM.width + 'x' + cvM.height + ' vs ' + Math.round(cvRectM.width * dprM) + 'x' + Math.round(cvRectM.height * dprM));

  // --- v11 fix2: menu and result titles never clip above y=0 at scrollTop 0 ---
  B.setMode('menu');
  const menuEl = document.getElementById('menu');
  menuEl.scrollTop = 0;
  const h1Rect = menuEl.querySelector('h1').getBoundingClientRect();
  const menuRect = menuEl.getBoundingClientRect();
  check('v11 fix2: menu title y >= 0 at scrollTop 0 @390x844',
    h1Rect.top >= menuRect.top - 1, 'h1.top=' + Math.round(h1Rect.top) + ' menu.top=' + Math.round(menuRect.top));
  B.debugShowOverlay('YOU WIN', 'Final: 2 - 1');
  const ovEl = document.getElementById('overlay');
  ovEl.scrollTop = 0;
  const otRect = document.getElementById('overlay-title').getBoundingClientRect();
  const ovRect = ovEl.getBoundingClientRect();
  check('v11 fix2: result title y >= 0 at scrollTop 0 @390x844',
    otRect.top >= ovRect.top - 1, 'title.top=' + Math.round(otRect.top) + ' overlay.top=' + Math.round(ovRect.top));
  document.getElementById('overlay').classList.add('hidden');

  // --- v11 fix5: marked 1-button touch control attacks through __one ---
  B.setMode('arcade');
  B.stepFrames(130);
  const oneBtnM = document.getElementById('btn-onebutton');
  oneBtnM.click();
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  const tcOne = document.getElementById('tc-one');
  const tcOneRect = tcOne.getBoundingClientRect();
  check('v11 fix5: marked 1-button control visible while mode on',
    tcOneRect.width >= 44 && tcOneRect.height >= 44, Math.round(tcOneRect.width) + 'x' + Math.round(tcOneRect.height));
  let oneTouchOk = false;
  let oneTouchDetail = '';
  for (let attempt = 0; attempt < 6 && !oneTouchOk; attempt++) {
    for (let i = 0; i < 180; i++) {
      const s = B.getSnapshot();
      if (s && !s.p1.airborne &&
          (s.p1.state === 'idle' || s.p1.state === 'walkF' || s.p1.state === 'walkB' || s.p1.state === 'crouch')) break;
      B.stepFrames(1);
    }
    const beforeOne = B.getSnapshot().p1.attacksThrown;
    tcOne.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 7, bubbles: true }));
    B.stepFrames(1);
    tcOne.dispatchEvent(new PointerEvent('pointerup', { pointerId: 7, bubbles: true }));
    B.stepFrames(20);
    const after = B.getSnapshot().p1.attacksThrown;
    oneTouchDetail = 'attempt ' + attempt + ' ' + beforeOne + ' -> ' + after;
    if (after > beforeOne) oneTouchOk = true;
  }
  check('v11 fix5: marked 1-button touch control attacks', oneTouchOk, oneTouchDetail);
  oneBtnM.click();
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  ov = B.getOverflow();
  check('mobile: no h-overflow with 5-button action pad @390x844', ov.overflowX === false, JSON.stringify(ov));

  // --- v4: touch throw works through the real input path ---
  let mThrowOk = false;
  let mThrowDetail = '';
  for (let attempt = 0; attempt < 4 && !mThrowOk; attempt++) {
    for (let i = 0; i < 180; i++) {
      const s = B.getSnapshot();
      if (s && !s.p1.airborne &&
          (s.p1.state === 'idle' || s.p1.state === 'walkF' || s.p1.state === 'walkB' || s.p1.state === 'crouch')) break;
      B.stepFrames(1);
    }
    B.debugSetPositions(430, 470);
    const hp0 = B.getSnapshot().p2.health;
    B.pressAction('throw', true);
    B.stepFrames(1);
    B.pressAction('throw', false);
    B.stepFrames(12);
    const s = B.getSnapshot();
    mThrowDetail = 'attempt ' + attempt + ' p2hp ' + hp0 + ' -> ' + s.p2.health;
    if (s.p2.health < hp0) mThrowOk = true;
    B.stepFrames(30);
  }
  check('mobile: touch throw button throws', mThrowOk, mThrowDetail);

  // --- v4: attract mode runs on mobile too ---
  B.setMode('menu');
  const ma = B.getAttractInfo();
  B.stepAttract(30);
  const ma2 = B.getAttractInfo();
  check('mobile: attract mode active on menu', ma.active === true && ma2.frame >= ma.frame + 30,
    JSON.stringify(ma) + ' -> ' + JSON.stringify(ma2));

  check('mobile: no page errors', B.errors.length === 0, B.errors.slice(0, 3).join('; '));
  return { results: results };
})()
`;

// v12: Desktop 640x360 itch.io iframe (fine pointer, short landscape).
// Proves the P2-1 fix: the touch row stays HIDDEN and the canvas keeps
// its full height (>= 260px) instead of being squeezed to ~72px.
const SMALL_DESKTOP_SUITE = String.raw`(async function () {
  const results = [];
  function check(name, cond, detail) {
    results.push({ name: name, pass: !!cond, detail: detail === undefined ? '' : String(detail) });
  }
  const B = window.__ECHO_BOUT__;
  check('640x360 boot: test hooks present', !!B);
  if (!B) return { results: results };
  B.setManual(true);

  // --- v12 P2-1: touch row must be HIDDEN on desktop 640x360 fine pointer ---
  const tc = document.getElementById('touch-controls');
  const tcStyle = getComputedStyle(tc);
  check('v12: touch-controls display:none on desktop 640x360',
    tcStyle.display === 'none', 'display=' + tcStyle.display);
  check('v12: #app does NOT have .touch-on class',
    !document.getElementById('app').classList.contains('touch-on'),
    'classList=' + document.getElementById('app').className);

  // --- v12 P2-1: canvas height >= 260px (was squeezed to ~72px before) ---
  B.setMode('arcade');
  B.stepFrames(130);
  B.renderOnce();
  const cv = document.getElementById('game');
  const cvRect = cv.getBoundingClientRect();
  check('v12: canvas height >= 260px on desktop 640x360',
    cvRect.height >= 260, 'canvas=' + Math.round(cvRect.width) + 'x' + Math.round(cvRect.height));
  check('v12: canvas width fills 640px iframe',
    cvRect.width >= 600, 'width=' + Math.round(cvRect.width));
  // Canvas buffer matches the rendered box.
  const dpr = window.devicePixelRatio || 1;
  check('v12: canvas buffer matches rendered box',
    Math.abs(cv.width - Math.round(cvRect.width * dpr)) <= 1 &&
    Math.abs(cv.height - Math.round(cvRect.height * dpr)) <= 1,
    cv.width + 'x' + cv.height + ' vs ' + Math.round(cvRect.width * dpr) + 'x' + Math.round(cvRect.height * dpr));

  // --- gameplay works: reaches FIGHT phase ---
  check('v12: reaches FIGHT phase on 640x360',
    B.getSnapshot() && B.getSnapshot().phase === 'fight',
    B.getSnapshot() && B.getSnapshot().phase);

  // --- no horizontal overflow ---
  const ov = B.getOverflow();
  check('v12: no h-overflow on 640x360', ov.overflowX === false, JSON.stringify(ov));

  // --- menu title never clips above y=0 ---
  B.setMode('menu');
  const menuEl = document.getElementById('menu');
  menuEl.scrollTop = 0;
  const h1Rect = menuEl.querySelector('h1').getBoundingClientRect();
  const menuRect = menuEl.getBoundingClientRect();
  check('v12: menu title y >= 0 at scrollTop 0 on 640x360',
    h1Rect.top >= menuRect.top - 1,
    'h1.top=' + Math.round(h1Rect.top) + ' menu.top=' + Math.round(menuRect.top));

  // Exercise the real short-embed transition, results and drill, including
  // the scroll container that document-level overflow checks cannot see.
  B.setMode('demo');
  B.stepFrames(600);
  B.renderOnce();
  const card = document.getElementById('echo-card').getBoundingClientRect();
  const stage = cv.getBoundingClientRect();
  const renderer = window.__ECHO_BOUT_APP__.renderer;
  check('demo: adaptation card fits below the clock and above the fighters',
    B.getAppState() === 'transition' && card.height > 0 &&
    card.top >= stage.top + renderer.hudStripBottom / dpr &&
    card.bottom < stage.top + stage.height * 0.55);
  B.stepFrames(1800);
  const result = document.getElementById('overlay');
  const train = document.getElementById('btn-train-counter');
  check('demo: breakdown, drill and menu fit without scrolling',
    B.getAppState() === 'matchEnd' && train.offsetHeight > 0 &&
    result.scrollHeight === result.clientHeight && result.scrollWidth === result.clientWidth,
    'extra height=' + (result.scrollHeight - result.clientHeight));
  train.click();
  B.stepFrames(150);
  B.renderOnce();
  check('demo: drill opens with a clean score and a visible goal',
    B.getDrillState().progress === '0/3' && renderer.drillGoal &&
    renderer.drillGoalRect(renderer.worldTransform()).y > renderer.hudStripBottom);

  check('v12: no page errors on 640x360', B.errors.length === 0, B.errors.slice(0, 3).join('; '));
  return { results: results };
})()
`;

// v12: Mobile 320x700 (narrow portrait). Proves the touch row still shows
// on small phones with the compact 114px height and never overlaps the canvas.
const MOBILE_320_SUITE = String.raw`(async function () {
  const results = [];
  function check(name, cond, detail) {
    results.push({ name: name, pass: !!cond, detail: detail === undefined ? '' : String(detail) });
  }
  const B = window.__ECHO_BOUT__;
  check('320x700 boot: test hooks present', !!B);
  if (!B) return { results: results };
  B.setManual(true);

  B.setMode('arcade');
  B.stepFrames(130);
  B.renderOnce();

  // --- v12: touch row VISIBLE on mobile 320x700 ---
  const tc = document.getElementById('touch-controls');
  const tcStyle = getComputedStyle(tc);
  check('v12: touch-controls visible on mobile 320x700',
    tcStyle.display !== 'none', 'display=' + tcStyle.display);

  // --- v12: touch row never overlaps the canvas ---
  const tcRect = tc.getBoundingClientRect();
  const cvRect = document.getElementById('game').getBoundingClientRect();
  check('v12: touch row below canvas (no overlap) on 320x700',
    tcRect.top >= cvRect.bottom - 1,
    'touch.top=' + Math.round(tcRect.top) + ' canvas.bottom=' + Math.round(cvRect.bottom));

  // --- v12: compact 114px row height at 320px width ---
  check('v12: touch row height is 114px at 320px width',
    Math.abs(tcRect.height - 114) <= 2,
    'height=' + Math.round(tcRect.height));

  // --- v12: canvas still has reasonable height above the row ---
  check('v12: canvas height >= 200px on 320x700',
    cvRect.height >= 200,
    'canvas=' + Math.round(cvRect.width) + 'x' + Math.round(cvRect.height));

  // --- v12: every visible touch target >= 44px ---
  const btns = document.querySelectorAll('#touch-controls [data-action]');
  let minSize = 999;
  let visibleCount = 0;
  btns.forEach((b) => {
    const r = b.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return;
    visibleCount++;
    minSize = Math.min(minSize, r.width, r.height);
  });
  check('v12: every visible touch target >= 44px on 320x700',
    visibleCount >= 9 && minSize >= 44,
    'visible=' + visibleCount + ' min=' + minSize);

  // --- v12: 1-button touch attack works ---
  const oneBtnM = document.getElementById('btn-onebutton');
  oneBtnM.click();
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  const tcOne = document.getElementById('tc-one');
  let oneTouchOk = false;
  let oneTouchDetail = '';
  for (let attempt = 0; attempt < 6 && !oneTouchOk; attempt++) {
    for (let i = 0; i < 180; i++) {
      const s = B.getSnapshot();
      if (s && !s.p1.airborne &&
          (s.p1.state === 'idle' || s.p1.state === 'walkF' || s.p1.state === 'walkB' || s.p1.state === 'crouch')) break;
      B.stepFrames(1);
    }
    const beforeOne = B.getSnapshot().p1.attacksThrown;
    tcOne.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 7, bubbles: true }));
    B.stepFrames(1);
    tcOne.dispatchEvent(new PointerEvent('pointerup', { pointerId: 7, bubbles: true }));
    B.stepFrames(20);
    const after = B.getSnapshot().p1.attacksThrown;
    oneTouchDetail = 'attempt ' + attempt + ' ' + beforeOne + ' -> ' + after;
    if (after > beforeOne) oneTouchOk = true;
  }
  check('v12: 1-button touch attack works on 320x700', oneTouchOk, oneTouchDetail);
  oneBtnM.click();
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();

  // --- no horizontal overflow ---
  const ov = B.getOverflow();
  check('v12: no h-overflow on 320x700', ov.overflowX === false, JSON.stringify(ov));

  check('v12: no page errors on 320x700', B.errors.length === 0, B.errors.slice(0, 3).join('; '));
  return { results: results };
})()
`;

// v12: Desktop 960x540 quick layout check (fine pointer, short landscape).
const DESKTOP_960_SUITE = String.raw`(async function () {
  const results = [];
  function check(name, cond, detail) {
    results.push({ name: name, pass: !!cond, detail: detail === undefined ? '' : String(detail) });
  }
  const B = window.__ECHO_BOUT__;
  check('960x540 boot: test hooks present', !!B);
  if (!B) return { results: results };
  B.setManual(true);
  B.setMode('arcade');
  B.stepFrames(130);
  B.renderOnce();
  const tc = document.getElementById('touch-controls');
  const tcStyle = getComputedStyle(tc);
  check('v12: touch-controls hidden on desktop 960x540',
    tcStyle.display === 'none', 'display=' + tcStyle.display);
  const cvRect = document.getElementById('game').getBoundingClientRect();
  check('v12: canvas height >= 260px on desktop 960x540',
    cvRect.height >= 260, 'canvas=' + Math.round(cvRect.width) + 'x' + Math.round(cvRect.height));
  const ov = B.getOverflow();
  check('v12: no h-overflow on 960x540', ov.overflowX === false, JSON.stringify(ov));
  check('v12: no page errors on 960x540', B.errors.length === 0, B.errors.slice(0, 3).join('; '));
  return { results: results };
})()
`;

// Served over HTTP from a subpath (GitHub Pages simulation): verifies the
// manifest link injection and service-worker offline cache, which are
// http(s)-only features.
const HTTP_SUITE = String.raw`
(async function () {
  const results = [];
  function check(name, cond, detail) {
    results.push({ name: name, pass: !!cond, detail: detail === undefined ? '' : String(detail) });
  }
  const B = window.__ECHO_BOUT__;
  check('http boot: test hooks present', !!B);
  if (!B) return { results: results };
  B.setManual(true);
  check('http: manifest link injected', !!document.querySelector('link[rel="manifest"]'));
  let swRegs = 0;
  for (let i = 0; i < 50; i++) {
    try { swRegs = (await navigator.serviceWorker.getRegistrations()).length; } catch (e) { /* retry */ }
    if (swRegs > 0) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  check('http: service worker registered (offline cache)', swRegs > 0, 'regs=' + swRegs);
  let cacheKeys = [];
  try { cacheKeys = await caches.keys(); } catch (e) { /* ignore */ }
  check('http: SW cache is echo-bout-v26', cacheKeys.indexOf('echo-bout-v26') !== -1,
    JSON.stringify(cacheKeys));
  B.setMode('arcade');
  B.stepFrames(130);
  check('http: reaches FIGHT phase', B.getSnapshot() && B.getSnapshot().phase === 'fight');
  B.renderOnce();
  const cv = document.getElementById('game');
  const img = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
  let nonBlack = 0;
  for (let i = 0; i < img.length; i += 4 * 97) {
    if (img[i] + img[i + 1] + img[i + 2] > 24) nonBlack++;
  }
  check('http: arena renders', nonBlack > 50, 'nonBlack=' + nonBlack);
  const ov = B.getOverflow();
  check('http: no h-overflow', ov.overflowX === false, JSON.stringify(ov));
  check('http: no page errors', B.errors.length === 0, B.errors.join('; '));
  return { results: results };
})()
`;

// ------------------------------------------------------------- static server
function startStaticServer(rootDir, port) {
  const http = require('node:http');
  const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.webmanifest': 'application/manifest+json',
    '.json': 'application/json',
    '.nojekyll': 'text/plain'
  };
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent((req.url || '/').split('?')[0]);
    if (p.endsWith('/')) p += 'index.html';
    const file = path.join(rootDir, p);
    if (!file.startsWith(rootDir)) { res.writeHead(403); res.end(); return; }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
      res.end(data);
    });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

// ----------------------------------------------------------------------- main
const HTTP_MODE = process.argv.includes('--http');
const HTTP_PORT = 9444;

async function main() {
  const chromeBin = findChrome();
  let server = null;
  let pageUrl = PAGE_URL;
  if (HTTP_MODE) {
    // Serve the repo's parent so the game lives on a subpath, like GitHub Pages.
    server = await startStaticServer(path.dirname(ROOT), HTTP_PORT);
    pageUrl = 'http://127.0.0.1:' + HTTP_PORT + '/' + path.basename(ROOT) + '/index.html';
    console.log('HTTP subpath mode: ' + pageUrl);
  }
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-bout-chrome-'));
  const chrome = spawn(chromeBin, [
    '--headless=new',
    '--mute-audio',
    '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + profileDir,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--hide-scrollbars',
    'about:blank'
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  let chromeErr = '';
  chrome.stderr.on('data', (d) => { chromeErr += d.toString(); });

  const watchdog = setTimeout(() => {
    console.error('SMOKE TIMED OUT');
    try { chrome.kill('SIGKILL'); } catch (e) { /* ignore */ }
    process.exit(2);
  }, 180000);

  let failures = 0;
  const consoleErrors = [];
  function report(suiteName, results) {
    console.log('== ' + suiteName + ' ==');
    for (const r of results) {
      if (!r.pass) failures++;
      console.log('  ' + (r.pass ? 'PASS ' : 'FAIL ') + r.name + (r.detail ? '  [' + r.detail + ']' : ''));
    }
  }

  try {
    // wait for DevTools endpoint
    let version = null;
    for (let i = 0; i < 100; i++) {
      try {
        const res = await fetch('http://127.0.0.1:' + PORT + '/json/version');
        version = await res.json();
        break;
      } catch (e) { await new Promise((r) => setTimeout(r, 100)); }
    }
    if (!version) throw new Error('DevTools endpoint never came up. Chrome stderr: ' + chromeErr.slice(-500));
    console.log('Browser: ' + version.Browser);

    // new tab
    const targetRes = await fetch('http://127.0.0.1:' + PORT + '/json/new?' + encodeURIComponent('about:blank'), { method: 'PUT' });
    const target = await targetRes.json();
    const cdp = await CDP.connect(target.webSocketDebuggerUrl);

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');
    cdp.on('Runtime.exceptionThrown', (p) => {
      consoleErrors.push('exception: ' + (p.exceptionDetails.exception && p.exceptionDetails.exception.description || p.exceptionDetails.text));
    });
    cdp.on('Runtime.consoleAPICalled', (p) => {
      if (p.type === 'error') {
        consoleErrors.push('console.error: ' + p.args.map((a) => a.value || a.description || '').join(' '));
      }
    });
    cdp.on('Log.entryAdded', (p) => {
      if (p.entry.level === 'error') consoleErrors.push('log: ' + p.entry.text);
    });

    async function navigateAndRun(suite, width, height, mobile) {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width, height, deviceScaleFactor: 1, mobile: !!mobile
      });
      const loaded = cdp.waitEvent('Page.loadEventFired', 20000);
      await cdp.send('Page.navigate', { url: pageUrl });
      await loaded;
      // give boot() a tick
      await new Promise((r) => setTimeout(r, 300));
      const res = await cdp.send('Runtime.evaluate', {
        expression: suite, awaitPromise: true, returnByValue: true
      });
      if (res.exceptionDetails) {
        throw new Error('suite threw: ' + JSON.stringify(res.exceptionDetails).slice(0, 800));
      }
      return res.result.value;
    }

    const desktopSuite = HTTP_MODE ? HTTP_SUITE : DESKTOP_SUITE;
    const desktop = await navigateAndRun(desktopSuite, 1280, 800, false);
    report((HTTP_MODE ? 'HTTP SUBPATH' : 'DESKTOP (file://)') + ' 1280x800', desktop.results);

    const mobile = await navigateAndRun(MOBILE_SUITE, 390, 844, true);
    report('MOBILE 390x844' + (HTTP_MODE ? ' (http)' : ' (file://)'), mobile.results);

    if (!HTTP_MODE) {
      // v12 P2-1 regression suites: desktop short-landscape iframes must NOT
      // show the touch row (full canvas height); mobile portrait must.
      const smallDesktop = await navigateAndRun(SMALL_DESKTOP_SUITE, 640, 360, false);
      report('DESKTOP 640x360 (file://)', smallDesktop.results);

      const desktop960 = await navigateAndRun(DESKTOP_960_SUITE, 960, 540, false);
      report('DESKTOP 960x540 (file://)', desktop960.results);

      const mobile320 = await navigateAndRun(MOBILE_320_SUITE, 320, 700, true);
      report('MOBILE 320x700 (file://)', mobile320.results);
    }

    // console/page errors collected browser-side
    if (consoleErrors.length === 0) {
      console.log('  PASS console: 0 console/page errors browser-wide');
    } else {
      failures += consoleErrors.length;
      for (const e of consoleErrors.slice(0, 10)) console.log('  FAIL console: ' + e);
    }

    cdp.close();
  } catch (e) {
    failures++;
    console.error('SMOKE ERROR: ' + (e && e.stack || e));
  } finally {
    clearTimeout(watchdog);
    try { chrome.kill('SIGKILL'); } catch (e) { /* ignore */ }
    if (server) { try { server.close(); } catch (e) { /* ignore */ } }
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }

  console.log(failures === 0 ? '\nSMOKE OK' : '\nSMOKE FAILED (' + failures + ' problems)');
  process.exit(failures === 0 ? 0 : 1);
}

main();
