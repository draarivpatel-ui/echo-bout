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

  // menu layout overflow (desktop)
  let ov = B.getOverflow();
  check('layout: menu no h-overflow @1280x800', ov.overflowX === false, JSON.stringify(ov));

  // --- Echo Arcade boot + arena rendering ---
  B.setMode('arcade');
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

  check('mobile: no page errors', B.errors.length === 0, B.errors.slice(0, 3).join('; '));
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
