'use strict';
/* App source tests: verify app.js wire-up for pause, replay, audio, and
 * event listener patterns. These are static checks since app.js is
 * browser-only (DOM-dependent). Functional tests live in scripts/smoke.js.
 * Run with: node --test tests/ */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
function read(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }

const appSrc = read('src/app.js');
const htmlSrc = read('index.html');

// ------------------------------------------------------------- pause
test('app.js defines pause() method', () => {
  assert.ok(/App\.prototype\.pause\s*=\s*function/.test(appSrc), 'pause() defined');
});

test('app.js defines resume() method', () => {
  assert.ok(/App\.prototype\.resume\s*=\s*function/.test(appSrc), 'resume() defined');
});

test('app.js defines togglePause() method', () => {
  assert.ok(/App\.prototype\.togglePause\s*=\s*function/.test(appSrc), 'togglePause() defined');
});

test('app.js pause() sets this.paused = true', () => {
  const m = appSrc.match(/App\.prototype\.pause\s*=\s*function\s*\([^)]*\)\s*\{([^}]*)\}/s);
  assert.ok(m, 'pause method body found');
  assert.ok(/this\.paused\s*=\s*true/.test(m[1]), 'pause sets paused=true');
});

test('app.js resume() sets this.paused = false', () => {
  const m = appSrc.match(/App\.prototype\.resume\s*=\s*function\s*\([^)]*\)\s*\{([^}]*)\}/s);
  assert.ok(m, 'resume method body found');
  assert.ok(/this\.paused\s*=\s*false/.test(m[1]), 'resume sets paused=false');
});

test('app.js stepSimulation returns early when paused', () => {
  const m = appSrc.match(/App\.prototype\.stepSimulation\s*=\s*function\s*\([^)]*\)\s*\{([^}]*)\}/s);
  assert.ok(m, 'stepSimulation body found');
  assert.ok(/this\.paused/.test(m[1]), 'stepSimulation checks this.paused');
});

test('app.js frame loop skips simulation when paused', () => {
  const m = appSrc.match(/App\.prototype\.frame\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'frame method body found');
  assert.ok(/!this\.paused/.test(m[1]), 'frame loop respects paused flag');
});

test('index.html has pause overlay section', () => {
  assert.ok(/id="pause-overlay"/.test(htmlSrc), 'pause-overlay element exists');
});

test('index.html has pause/resume/restart/menu buttons in pause overlay', () => {
  assert.ok(/id="btn-resume"/.test(htmlSrc), 'btn-resume exists');
  assert.ok(/id="btn-restart"/.test(htmlSrc), 'btn-restart exists');
  assert.ok(/id="btn-pause-menu"/.test(htmlSrc), 'btn-pause-menu exists');
});

test('index.html has Pause button in HUD', () => {
  assert.ok(/id="btn-pause"/.test(htmlSrc), 'btn-pause exists in HUD');
});

test('app.js wires btn-pause via addEventListener', () => {
  assert.ok(/on\('btn-pause'/.test(appSrc), 'btn-pause wired via addEventListener');
});

test('app.js wires btn-resume via addEventListener', () => {
  assert.ok(/on\('btn-resume'/.test(appSrc), 'btn-resume wired via addEventListener');
});

test('app.js wires btn-restart via addEventListener', () => {
  assert.ok(/on\('btn-restart'/.test(appSrc), 'btn-restart wired via addEventListener');
});

test('app.js wires KeyP for pause toggle', () => {
  assert.ok(/KeyP/.test(appSrc), 'KeyP handler present');
});

test('starting a bout resets the HUD Pause label after Pause then Restart or Main Menu', () => {
  const btn = { textContent: 'Resume' };
  const doc = { getElementById: (id) => (id === 'btn-pause' ? btn : null) };
  const body = (name) => {
    const m = appSrc.match(new RegExp('App\\.prototype\\.' + name + '\\s*=\\s*function\\s*\\(\\)\\s*\\{([\\s\\S]*?)\\n  \\};'));
    assert.ok(m, name + ' body found');
    return m[1];
  };
  const app = { ui: {}, paused: false };
  for (const name of ['hideMenu', 'updatePauseButton']) app[name] = new Function('document', body(name)).bind(app, doc);
  app.hideMenu();
  assert.equal(btn.textContent, 'Pause', 'a running bout never offers Resume');
  for (const name of ['startArcade', 'startTraining', 'startDemo', 'startGauntlet', 'startCounterDrill']) {
    const src = body(name);
    assert.ok(src.indexOf('this.paused = false;') !== -1 && src.indexOf('this.paused = false;') < src.indexOf('this.hideMenu();'),
      name + ' clears pause before hideMenu()');
  }
});

// ------------------------------------------------------------- replay
test('app.js defines handleReplayButton() method', () => {
  assert.ok(/App\.prototype\.handleReplayButton\s*=\s*function/.test(appSrc), 'handleReplayButton() defined');
});

test('app.js handleReplayButton works in training mode (slow-mo replay)', () => {
  const m = appSrc.match(/App\.prototype\.handleReplayButton\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'handleReplayButton body found');
  assert.ok(/training/.test(m[1]), 'handles training mode');
  assert.ok(/startReplay|stopReplay/.test(m[1]), 'calls startReplay/stopReplay for training');
});

test('app.js handleReplayButton restarts in arcade/demo modes', () => {
  const m = appSrc.match(/App\.prototype\.handleReplayButton\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'handleReplayButton body found');
  assert.ok(/restart/.test(m[1]), 'calls restart() for non-training modes');
});

test('app.js defines restart() method', () => {
  assert.ok(/App\.prototype\.restart\s*=\s*function/.test(appSrc), 'restart() defined');
});

test('app.js restart() handles all three modes', () => {
  const m = appSrc.match(/App\.prototype\.restart\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'restart body found');
  assert.ok(/arcade/.test(m[1]), 'handles arcade');
  assert.ok(/training/.test(m[1]), 'handles training');
  assert.ok(/demo/.test(m[1]), 'handles demo');
});

test('app.js wires btn-replay to handleReplayButton', () => {
  assert.ok(/on\('btn-replay',\s*function\s*\(\)\s*\{\s*app\.handleReplayButton\(\)/.test(appSrc),
    'btn-replay calls handleReplayButton');
});

test('app.js wires KeyR to handleReplayButton', () => {
  assert.ok(/KeyR/.test(appSrc), 'KeyR handler present');
});

// ------------------------------------------------------------- audio
test('app.js references EchoAudio', () => {
  assert.ok(/EchoAudio/.test(appSrc), 'EchoAudio referenced');
});

test('app.js has playEventSounds method', () => {
  assert.ok(/App\.prototype\.playEventSounds\s*=\s*function/.test(appSrc), 'playEventSounds defined');
});

test('index.html has Mute button in HUD', () => {
  assert.ok(/id="btn-mute"/.test(htmlSrc), 'btn-mute exists in HUD');
});

test('app.js wires btn-mute via addEventListener', () => {
  assert.ok(/on\('btn-mute'/.test(appSrc), 'btn-mute wired');
});

test('app.js wires KeyM for mute toggle', () => {
  assert.ok(/KeyM/.test(appSrc), 'KeyM handler present');
});

test('src/audio.js exists and defines EchoAudio global', () => {
  const audioSrc = read('src/audio.js');
  assert.ok(/global\.EchoAudio/.test(audioSrc), 'EchoAudio global exported');
});

test('src/audio.js defines all required SFX methods', () => {
  const audioSrc = read('src/audio.js');
  for (const method of ['hit', 'heavyHit', 'block', 'whiff', 'ko', 'bell', 'click', 'parry', 'throw', 'tech', 'special', 'combo']) {
    assert.ok(new RegExp(method + '\\s*:').test(audioSrc), 'audio.js defines ' + method);
  }
});

test('src/audio.js uses a deterministic seeded PRNG (zero Math.random)', () => {
  const audioSrc = read('src/audio.js');
  assert.ok(/mulberry32/.test(audioSrc), 'mulberry32 PRNG present');
  const codeOnly = audioSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*/g, '');
  assert.ok(!/Math\.random\s*\(/.test(codeOnly), 'audio.js never calls Math.random()');
});

test('src/audio.js wraps init in try/catch', () => {
  const audioSrc = read('src/audio.js');
  assert.ok(/try\s*\{/.test(audioSrc), 'has try block');
  assert.ok(/catch\s*\(/.test(audioSrc), 'has catch block');
});

// ------------------------------------------------------------- inline handlers
test('app.js wires btn-menu2 via addEventListener (no inline onclick)', () => {
  assert.ok(/on\('btn-menu2'/.test(appSrc), 'btn-menu2 wired via addEventListener');
});

test('index.html has no inline onclick attributes', () => {
  assert.ok(!/onclick\s*=/i.test(htmlSrc), 'zero inline onclick in HTML');
});

// ------------------------------------------------------------- gamepad self fix
test('app.js pollGamepad declares var self = this before set closure', () => {
  const m = appSrc.match(/InputManager\.prototype\.pollGamepad\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'pollGamepad body found');
  const body = m[1];
  const selfIdx = body.indexOf('var self = this');
  const setIdx = body.indexOf('var set = function');
  assert.ok(selfIdx !== -1, 'var self = this present');
  assert.ok(setIdx !== -1, 'var set = function present');
  assert.ok(selfIdx < setIdx, 'self declared before set closure');
});

// ------------------------------------------------------------- touch controls
test('app.js defines InputManager.prototype.attachTouch', () => {
  assert.ok(/InputManager\.prototype\.attachTouch\s*=\s*function/.test(appSrc),
    'attachTouch method defined');
});

test('app.js attachTouch uses pointerdown/pointerup/pointercancel/pointerleave', () => {
  const m = appSrc.match(/InputManager\.prototype\.attachTouch\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'attachTouch body found');
  const body = m[1];
  assert.ok(/pointerdown/.test(body), 'pointerdown listener present');
  assert.ok(/pointerup/.test(body), 'pointerup listener present');
  assert.ok(/pointercancel/.test(body), 'pointercancel listener present');
  assert.ok(/pointerleave/.test(body), 'pointerleave listener present');
});

test('app.js attachTouch writes into held/justPressed (same maps as keyboard)', () => {
  const m = appSrc.match(/InputManager\.prototype\.attachTouch\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'attachTouch body found');
  const body = m[1];
  // v11: presses route through effectiveAction (the action itself, or __one
  // in 1-Button Mode); both write into the same held/justPressed maps.
  assert.ok(/self\.held\[effectiveAction\]\s*=\s*true/.test(body), 'sets held[effectiveAction] = true on press');
  assert.ok(/self\.justPressed\[effectiveAction\]\s*=\s*true/.test(body), 'sets justPressed on edge');
  assert.ok(/self\.held\[effectiveAction\]\s*=\s*false/.test(body), 'clears held[effectiveAction] on release');
});

test('app.js attachTouch tracks per-button pointerId for multi-touch', () => {
  const m = appSrc.match(/InputManager\.prototype\.attachTouch\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'attachTouch body found');
  assert.ok(/activePointer/.test(m[1]), 'tracks activePointer per button');
  assert.ok(/e\.pointerId/.test(m[1]), 'uses pointerId to distinguish touches');
});

test('app.js boot wires touch controls via attachTouch', () => {
  assert.ok(/attachTouch\(ui\.touchControls\)/.test(appSrc), 'boot calls attachTouch');
  assert.ok(/touchControls:\s*document\.getElementById\('touch-controls'\)/.test(appSrc),
    'ui.touchControls references #touch-controls');
});

test('app.js showMenu hides touch controls, hideMenu shows them', () => {
  const show = appSrc.match(/App\.prototype\.showMenu\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(show && /touchControls.*classList\.add\('hidden'\)/.test(show[1]),
    'showMenu adds hidden to touchControls');
  const hide = appSrc.match(/App\.prototype\.hideMenu\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(hide && /touchControls.*classList\.remove\('hidden'\)/.test(hide[1]),
    'hideMenu removes hidden from touchControls');
});

test('index.html has #touch-controls with data-action buttons', () => {
  assert.ok(/id="touch-controls"/.test(htmlSrc), '#touch-controls exists');
  for (const action of ['left', 'right', 'up', 'down', 'light', 'heavy', 'dash', 'throw', 'special']) {
    assert.ok(new RegExp('data-action="' + action + '"').test(htmlSrc),
      'touch button for action: ' + action);
  }
});

test('styles.css shows touch controls only on coarse pointer or narrow portrait viewport', () => {
  const css = read('styles.css');
  assert.ok(/@media\s*\(pointer:\s*coarse\),\s*\(max-width:\s*820px\)\s*and\s*\(min-height:\s*500px\)/.test(css),
    'media query (pointer: coarse), (max-width: 820px) and (min-height: 500px) present');
  assert.ok(/#touch-controls\s*\{[^}]*display:\s*none/.test(css),
    'touch controls hidden by default (desktop)');
  assert.ok(/touch-action:\s*none/.test(css), 'touch-action: none on touch buttons');
  assert.ok(/user-select:\s*none/.test(css), 'user-select: none present');
});

// ------------------------------------------------------------- round pips
test('renderer.js drawHud separates P1 and P2 pip x coordinates (no overlap)', () => {
  const rendererSrc = read('src/renderer.js');
  const m = rendererSrc.match(/Renderer\.prototype\.drawHud\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'drawHud body found');
  const body = m[1];
  // P1 pips must use w / 2 - <offset> and P2 pips must use w / 2 + <offset>.
  const p1Match = body.match(/w\s*\/\s*2\s*-\s*(\d+)/g);
  const p2Match = body.match(/w\s*\/\s*2\s*\+\s*(\d+)/g);
  assert.ok(p1Match && p1Match.length >= 1, 'P1 pips offset left of center: ' + p1Match);
  assert.ok(p2Match && p2Match.length >= 1, 'P2 pips offset right of center: ' + p2Match);
  // Extract the pip arc calls specifically and verify P1 uses minus, P2 uses plus.
  const pipSection = body.match(/for\s*\(var i = 0; i < 2; i\+\+\)\s*\{([\s\S]*?)\n    \}/);
  assert.ok(pipSection, 'pip loop found');
  const pipBody = pipSection[1];
  const arcs = [...pipBody.matchAll(/ctx\.arc\(([^,]+),/g)].map((a) => a[1].trim());
  assert.ok(arcs.length >= 2, 'at least 2 pip arc calls found: ' + arcs.join(' | '));
  const hasLeft = arcs.some((a) => /w\s*\/\s*2\s*-/.test(a));
  const hasRight = arcs.some((a) => /w\s*\/\s*2\s*\+/.test(a));
  assert.ok(hasLeft, 'P1 pip arcs use w/2 - offset (left of center)');
  assert.ok(hasRight, 'P2 pip arcs use w/2 + offset (right of center)');
});

// ------------------------------------------------------------- service worker
test('sw.js fallback serves index.html only for navigation requests', () => {
  const sw = read('sw.js');
  assert.ok(/event\.request\.mode\s*===\s*'navigate'/.test(sw),
    'checks event.request.mode === navigate before HTML fallback');
  assert.ok(/Response\.error\(\)/.test(sw),
    'returns Response.error() for non-navigation misses');
});

test('sw.js cache pruning is scoped to echo-bout-* caches only', () => {
  const sw = read('sw.js');
  assert.ok(/k\.indexOf\('echo-bout-'\)\s*===\s*0/.test(sw),
    'only deletes caches prefixed with echo-bout-');
});

test('sw.js cache version is bumped to v17', () => {
  const sw = read('sw.js');
  assert.ok(/'echo-bout-v18'/.test(sw), 'cache name is echo-bout-v18');
  assert.ok(!/'echo-bout-v16'/.test(sw), 'old v16 cache name gone');
  assert.ok(!/'echo-bout-v15'/.test(sw), 'old v15 cache name gone');
  assert.ok(!/'echo-bout-v11'/.test(sw), 'old v11 cache name gone');
  assert.ok(!/'echo-bout-v9'/.test(sw), 'old v9 cache name gone');
  assert.ok(!/'echo-bout-v8'/.test(sw), 'old v8 cache name gone');
});

test('sw.js calls event.waitUntil synchronously during fetch dispatch (P2-1)', () => {
  const sw = read('sw.js');
  const fetchHandler = sw.match(/self\.addEventListener\('fetch',\s*function\s*\(event\)\s*\{([\s\S]*?)\n\}\);/);
  assert.ok(fetchHandler, 'fetch handler found');
  const body = fetchHandler[1];
  const waitUntilIdx = body.indexOf('event.waitUntil(');
  const respondWithIdx = body.indexOf('event.respondWith(');
  assert.ok(waitUntilIdx !== -1, 'event.waitUntil called in fetch handler');
  assert.ok(respondWithIdx !== -1, 'event.respondWith called in fetch handler');
  // Both are top-level statements in the handler body (synchronous dispatch),
  // not nested inside a .then( callback.
  const waitUntilLine = body.slice(0, waitUntilIdx).split('\n').pop();
  assert.ok(!/\.then\(/.test(waitUntilLine), 'waitUntil is not inside a .then callback');
  assert.ok(/cache\.put/.test(body), 'runtime cache put still present');
});

test('sw.js never calls origin-wide caches.match( (P2-1 scoped cache reads)', () => {
  const sw = read('sw.js');
  // Strip comments so the phrase "caches.match" in a comment does not false-positive.
  const codeOnly = sw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*/g, '');
  // Origin-wide caches.match( would appear as a top-level call not preceded by
  // "cache." (the scoped per-cache object). After the P2-1 fix every match
  // goes through caches.open(CACHE).then(function (cache) { return cache.match(...); }).
  assert.ok(!/(?<!cache\.)caches\.match\s*\(/.test(codeOnly),
    'sw.js never calls origin-wide caches.match( directly');
  // Both read sites must go through caches.open(CACHE) first.
  const openCount = (codeOnly.match(/caches\.open\(CACHE\)/g) || []).length;
  assert.ok(openCount >= 3, 'caches.open(CACHE) used for install, fetch read, and navigation fallback: ' + openCount);
});

// ------------------------------------------------------------- READY banner
test('app.js wires the ready event to a READY banner', () => {
  assert.ok(/'ready'/.test(appSrc), 'ready event type referenced');
  assert.ok(/ev\.type\s*===\s*'ready'\)\s*this\.renderer\.setBanner\('READY'/.test(appSrc),
    'ready event triggers READY banner');
});

// ------------------------------------------------------------- screen shake
test('app.js triggers renderer.addShake on hit/block/parry/ko events', () => {
  assert.ok(/addShake/.test(appSrc), 'addShake called from app.js');
  const rendererSrc = read('src/renderer.js');
  assert.ok(/Renderer\.prototype\.addShake\s*=\s*function/.test(rendererSrc),
    'renderer defines addShake method');
});


// Functional: verify camera shake actually shifts the world transform.
// Bug fixed in v3.1: ctx.translate(sx, sy) was called BEFORE worldTransform()
// which calls ctx.setTransform() and erased the shake offset entirely.
test('renderer.draw applies shake translate AFTER worldTransform (v3.1 fix)', () => {
  const rendererSrc = read('src/renderer.js');
  const drawBody = rendererSrc.match(/Renderer\.prototype\.draw\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(drawBody, 'draw body found');
  const body = drawBody[1];
  const worldTxIdx = body.indexOf('this.worldTransform()');
  const translateIdx = body.indexOf('ctx.translate(sx, sy)');
  assert.ok(worldTxIdx !== -1, 'worldTransform() called in draw');
  assert.ok(translateIdx !== -1, 'ctx.translate(sx, sy) called in draw');
  assert.ok(translateIdx > worldTxIdx,
    'ctx.translate(sx, sy) comes AFTER this.worldTransform() so setTransform cannot erase it');
});

test('renderer.draw gates shake on !reducedMotion and skips zero-offset translate', () => {
  const rendererSrc = read('src/renderer.js');
  const drawBody = rendererSrc.match(/Renderer\.prototype\.draw\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(drawBody, 'draw body found');
  const body = drawBody[1];
  assert.ok(/!this\.reducedMotion/.test(body), 'shake block gated on !reducedMotion');
  assert.ok(/if \(sx !== 0 \|\| sy !== 0\) ctx\.translate/.test(body),
    'translate only called when offset is nonzero');
});

test('renderer.setReducedMotion clears active shake state', () => {
  const rendererSrc = read('src/renderer.js');
  const m = rendererSrc.match(/Renderer\.prototype\.setReducedMotion\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'setReducedMotion body found');
  assert.ok(/shakeFrames = 0/.test(m[1]), 'setReducedMotion clears shakeFrames');
  assert.ok(/shakeIntensity = 0/.test(m[1]), 'setReducedMotion clears shakeIntensity');
});

test('renderer.addShake early-returns under reducedMotion', () => {
  const rendererSrc = read('src/renderer.js');
  const m = rendererSrc.match(/Renderer\.prototype\.addShake\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'addShake body found');
  assert.ok(/if \(this\.reducedMotion\) return/.test(m[1]), 'addShake returns early when reducedMotion');
});

// ------------------------------------------- touch input injection (functional)
// Extract the real InputManager from app.js and drive it with mock pointer
// events to prove touch produces the same deterministic input state as keys.
function loadInputManager() {
  // Pull the InputManager constructor + attachTouch + consume from app.js.
  const ctor = appSrc.match(/function InputManager\(\)\s*\{[\s\S]*?\n  \}/);
  const attachTouch = appSrc.match(/InputManager\.prototype\.attachTouch\s*=\s*function[\s\S]*?\n  \};/);
  const consume = appSrc.match(/InputManager\.prototype\.consume\s*=\s*function[\s\S]*?\n  \};/);
  assert.ok(ctor && attachTouch && consume, 'InputManager parts extracted from app.js');
  const factory = new Function(
    ctor[0] + '\n' + attachTouch[0] + '\n' + consume[0] + '\nreturn InputManager;'
  );
  return factory();
}

function mockButton(action) {
  const listeners = {};
  const classes = new Set();
  return {
    getAttribute: (name) => name === 'data-action' ? action : null,
    addEventListener: (type, fn) => { listeners[type] = fn; },
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c)
    },
    _fire: (type, pointerId) => {
      if (listeners[type]) listeners[type]({ pointerId, preventDefault: () => {} });
    }
  };
}

function mockContainer(buttons) {
  return { querySelectorAll: () => buttons };
}

test('touch: pointerdown on light button sets held+justPressed, consume returns light', () => {
  const IM = loadInputManager();
  const im = new IM();
  const lightBtn = mockButton('light');
  im.attachTouch(mockContainer([lightBtn]));

  lightBtn._fire('pointerdown', 1);
  assert.equal(im.held.light, true, 'held.light set on pointerdown');
  assert.equal(im.justPressed.light, true, 'justPressed.light set on edge');

  const input = im.consume();
  assert.equal(input.light, true, 'consume() returns light=true on press frame');
  assert.equal(im.justPressed.light, undefined, 'justPressed cleared after consume');

  // Next frame with button still held: light is NOT re-triggered (edge only).
  const input2 = im.consume();
  assert.equal(input2.light, false, 'held button does not re-trigger edge');

  lightBtn._fire('pointerup', 1);
  assert.equal(im.held.light, false, 'held.light cleared on pointerup');
});

test('touch: multi-touch holds direction + attack simultaneously', () => {
  const IM = loadInputManager();
  const im = new IM();
  const leftBtn = mockButton('left');
  const heavyBtn = mockButton('heavy');
  im.attachTouch(mockContainer([leftBtn, heavyBtn]));

  // Finger 1 holds left, finger 2 taps heavy. Both must coexist.
  leftBtn._fire('pointerdown', 1);
  heavyBtn._fire('pointerdown', 2);
  assert.equal(im.held.left, true, 'left held by pointer 1');
  assert.equal(im.held.heavy, true, 'heavy held by pointer 2');

  const input = im.consume();
  assert.equal(input.left, true, 'consume returns left=true');
  assert.equal(input.heavy, true, 'consume returns heavy=true (multi-touch edge)');

  // Releasing one finger must not affect the other.
  heavyBtn._fire('pointerup', 2);
  assert.equal(im.held.heavy, false, 'heavy released');
  assert.equal(im.held.left, true, 'left still held by pointer 1');

  leftBtn._fire('pointerup', 1);
  assert.equal(im.held.left, false, 'left released');
});

test('touch: pointercancel and pointerleave both release the action', () => {
  const IM = loadInputManager();
  const im = new IM();
  const dashBtn = mockButton('dash');
  im.attachTouch(mockContainer([dashBtn]));

  dashBtn._fire('pointerdown', 1);
  assert.equal(im.held.dash, true);
  dashBtn._fire('pointercancel', 1);
  assert.equal(im.held.dash, false, 'pointercancel releases');

  dashBtn._fire('pointerdown', 2);
  assert.equal(im.held.dash, true);
  dashBtn._fire('pointerleave', 2);
  assert.equal(im.held.dash, false, 'pointerleave releases');
});

test('touch: wrong pointerId cannot release another finger\'s action', () => {
  const IM = loadInputManager();
  const im = new IM();
  const upBtn = mockButton('up');
  im.attachTouch(mockContainer([upBtn]));

  upBtn._fire('pointerdown', 1);
  assert.equal(im.held.up, true);
  // A different pointer's pointerup must not release pointer 1's hold.
  upBtn._fire('pointerup', 99);
  assert.equal(im.held.up, true, 'pointer 99 cannot release pointer 1');
  upBtn._fire('pointerup', 1);
  assert.equal(im.held.up, false, 'pointer 1 releases its own action');
});

test('touch: consume produces identical input shape as keyboard path', () => {
  const IM = loadInputManager();
  const im = new IM();
  const rightBtn = mockButton('right');
  const downBtn = mockButton('down');
  im.attachTouch(mockContainer([rightBtn, downBtn]));

  rightBtn._fire('pointerdown', 1);
  downBtn._fire('pointerdown', 2);
  const input = im.consume();
  // Same shape the engine expects: all 9 keys present as booleans.
  for (const k of ['left', 'right', 'up', 'down', 'light', 'heavy', 'dash', 'throw', 'special']) {
    assert.equal(typeof input[k], 'boolean', k + ' is boolean');
  }
  assert.equal(input.right, true);
  assert.equal(input.down, true);
  assert.equal(input.left, false);
  assert.equal(input.light, false);
});

test('touch: throw and special buttons feed the same input maps as keyboard', () => {
  const IM = loadInputManager();
  const im = new IM();
  const throwBtn = mockButton('throw');
  const specialBtn = mockButton('special');
  im.attachTouch(mockContainer([throwBtn, specialBtn]));

  throwBtn._fire('pointerdown', 1);
  specialBtn._fire('pointerdown', 2);
  const input = im.consume();
  assert.equal(input.throw, true, 'consume returns throw=true on press frame');
  assert.equal(input.special, true, 'consume returns special=true on press frame');

  // Edge-triggered: held buttons do not re-trigger.
  const input2 = im.consume();
  assert.equal(input2.throw, false);
  assert.equal(input2.special, false);

  throwBtn._fire('pointerup', 1);
  specialBtn._fire('pointerup', 2);
  assert.equal(im.held.throw, false);
  assert.equal(im.held.special, false);
});

// ------------------------------------------------------------- v4: input map
test('app.js maps Throw (E/U) and Echo Surge (Q/I) keys', () => {
  assert.ok(/KeyE:\s*'throw'/.test(appSrc), 'KeyE maps to throw');
  assert.ok(/KeyU:\s*'throw'/.test(appSrc), 'KeyU maps to throw');
  assert.ok(/KeyQ:\s*'special'/.test(appSrc), 'KeyQ maps to special');
  assert.ok(/KeyI:\s*'special'/.test(appSrc), 'KeyI maps to special');
});

test('app.js gamepad maps button 4 to throw and button 5 to special', () => {
  assert.ok(/set\('throw',\s*b\[4\]/.test(appSrc), 'gamepad button 4 -> throw');
  assert.ok(/set\('special',\s*b\[5\]/.test(appSrc), 'gamepad button 5 -> special');
});

// ------------------------------------------- v4: P1-1 on-block frame data
// Extract the real onBlock expression from app.js and evaluate it against
// the real MOVES frame data, pinning the exact formula and values.
test('P1-1: on-block formula is blockstun - (startup + active + recovery - moveFrame)', () => {
  const m = appSrc.match(/var onBlock = ([^;]+);/);
  assert.ok(m, 'onBlock expression found in app.js');
  assert.equal(m[1].trim(),
    'm.blockstun - (m.startup + m.active + m.recovery - f.moveFrame)',
    'exact corrected formula');
});

test('P1-1: Light shows -2f, Heavy -8f, Special -4f at first active frame (P2-2 hardcoded)', () => {
  const Engine = require('../src/engine.js');
  const expr = appSrc.match(/var onBlock = ([^;]+);/)[1];
  const onBlock = new Function('m', 'f', 'return ' + expr);
  // First active frame: moveFrame === startup. Hardcoded exact literals so the
  // test cannot silently recompute the same formula and pass tautologically.
  // Light (4/3/8, blockstun 9):   9 - (4+3+8 - 4)  = 9 - 11 = -2
  // Heavy (10/4/17, blockstun 13): 13 - (10+4+17 - 10) = 13 - 21 = -8
  // Special (8/4/16, blockstun 16): 16 - (8+4+16 - 8) = 16 - 20 = -4
  assert.equal(onBlock(Engine.MOVES.light, { moveFrame: Engine.MOVES.light.startup }), -2,
    'Light (4/3/8, blockstun 9) is -2f at first active frame');
  assert.equal(onBlock(Engine.MOVES.heavy, { moveFrame: Engine.MOVES.heavy.startup }), -8,
    'Heavy (10/4/17, blockstun 13) is -8f at first active frame');
  assert.equal(onBlock(Engine.MOVES.special, { moveFrame: Engine.MOVES.special.startup }), -4,
    'Echo Surge (8/4/16, blockstun 16) is -4f at first active frame');
  // Deep into recovery the advantage improves frame by frame.
  const lateLight = onBlock(Engine.MOVES.light, { moveFrame: Engine.MOVES.light.startup + Engine.MOVES.light.active + Engine.MOVES.light.recovery - 1 });
  assert.equal(lateLight, Engine.MOVES.light.blockstun - 1, 'last recovery frame: blockstun - 1');
});

test('P1-1: sign display prefixes + only for non-negative values', () => {
  assert.ok(/'  on-block ' \+ \(onBlock >= 0 \? '\+' : ''\) \+ onBlock \+ 'f \(neg = punishable\)'/.test(appSrc),
    'sign display uses (onBlock >= 0 ? + : ) + onBlock (no negation)');
  assert.ok(!/\-onBlock/.test(appSrc), 'old sign-inverting -onBlock display is gone');
});

test('P1-1: throw frame data is labeled unblockable instead of a fake number', () => {
  assert.ok(/on-block n\/a \(unblockable command grab\)/.test(appSrc),
    'throw shows the unblockable label');
});

// --------------------------------------------- v4: P1-2 whiff audio wiring
test('P1-2: whiff sound plays on the dedicated whiff event only', () => {
  const body = appSrc.match(/App\.prototype\.playEventSounds\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(body, 'playEventSounds body found');
  assert.ok(/ev\.type === 'whiff'/.test(body[1]), 'whiff event branch exists');
  assert.ok(/ev\.type === 'whiff'[\s\S]{0,400}EchoAudio\.whiff\(\)/.test(body[1]),
    'whiff event plays EchoAudio.whiff()');
  assert.ok(!/ev\.type === 'attack'/.test(body[1]),
    'no audio on attack startup (old doubling bug removed)');
});

test('P1-2: new event sounds wired (throw, tech, special, combo)', () => {
  const body = appSrc.match(/App\.prototype\.playEventSounds\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(body, 'playEventSounds body found');
  assert.ok(/'throw'\)[\s\S]{0,80}EchoAudio\.throw\(\)/.test(body[1]), 'throw event sound');
  assert.ok(/'throwTech'\)[\s\S]{0,80}EchoAudio\.tech\(\)/.test(body[1]), 'tech event sound');
  assert.ok(/'special'\)[\s\S]{0,80}EchoAudio\.special\(\)/.test(body[1]), 'special event sound');
  assert.ok(/'combo'\)[\s\S]{0,80}EchoAudio\.combo\(\)/.test(body[1]), 'combo event sound');
});

// -------------------------------------------- v4: callouts and attract mode
test('app.js pushes on-canvas callouts for combo, counter, parry, tech, surge', () => {
  assert.ok(/addCallout\(cev\.count \+ ' HIT'/.test(appSrc), 'combo count callout');
  assert.ok(/'COUNTER!'/.test(appSrc), 'COUNTER! callout');
  assert.ok(/'PARRY!'/.test(appSrc), 'PARRY! callout');
  assert.ok(/'THROW TECH!'/.test(appSrc), 'THROW TECH! callout');
  assert.ok(/'ECHO SURGE!'/.test(appSrc), 'ECHO SURGE! callout');
});

test('app.js runs a live attract-mode skirmish behind the title overlay', () => {
  assert.ok(/App\.prototype\.startAttract\s*=\s*function/.test(appSrc), 'startAttract defined');
  assert.ok(/App\.prototype\.stepAttract\s*=\s*function/.test(appSrc), 'stepAttract defined');
  assert.ok(/App\.prototype\.stopAttract\s*=\s*function/.test(appSrc), 'stopAttract defined');
  // menu show starts it, match starts stop it
  const show = appSrc.match(/App\.prototype\.showMenu\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(show && /startAttract\(\)/.test(show[1]), 'showMenu starts attract mode');
  for (const mode of ['startArcade', 'startTraining', 'startDemo']) {
    const m = appSrc.match(new RegExp('App\\.prototype\\.' + mode + '\\s*=\\s*function\\s*\\([^)]*\\)\\s*\\{([\\s\\S]*?)\\n  \\};'));
    assert.ok(m && /stopAttract\(\)/.test(m[1]), mode + ' stops attract mode');
  }
  // attract path never plays event sounds
  const step = appSrc.match(/App\.prototype\.stepSimulation\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(step && /mode === 'menu'\) return this\.stepAttract/.test(step[1]),
    'menu stepping goes through stepAttract (no playEventSounds on that path)');
});

test('app.js exposes attract + debug test hooks for headless verification', () => {
  assert.ok(/getAttractInfo/.test(appSrc), 'getAttractInfo hook');
  assert.ok(/stepAttract:\s*function/.test(appSrc), 'stepAttract hook');
  assert.ok(/debugSetPositions/.test(appSrc), 'debugSetPositions hook');
  assert.ok(/debugSetMeter/.test(appSrc), 'debugSetMeter hook');
});

// ------------------------------- v5: P1-3 iframe-safe gamepad polling
// Extract the real InputManager + pollGamepad from app.js and drive them
// with a mock navigator whose getGamepads() throws a SecurityError, the
// way a strict cross-origin iframe (Permissions-Policy) can behave.
function loadInputManagerWithPoll(nav) {
  const ctor = appSrc.match(/function InputManager\(\)\s*\{[\s\S]*?\n  \}/);
  const poll = appSrc.match(/InputManager\.prototype\.pollGamepad\s*=\s*function[\s\S]*?\n  \};/);
  assert.ok(ctor && poll, 'InputManager + pollGamepad extracted from app.js');
  const factory = new Function('navigator', ctor[0] + '\n' + poll[0] + '\nreturn InputManager;');
  return factory(nav);
}

test('P1-3: pollGamepad survives a throwing getGamepads() without crashing', () => {
  const throwingNav = {
    getGamepads: () => { throw new Error('SecurityError: Permissions-Policy gamepad'); }
  };
  const IM = loadInputManagerWithPoll(throwingNav);
  const im = new IM();
  assert.doesNotThrow(() => im.pollGamepad(), 'SecurityError must not escape pollGamepad');
  assert.doesNotThrow(() => im.pollGamepad(), 'repeated polls stay safe');
  assert.deepEqual(im.held, {}, 'no input state written on failure');
  assert.deepEqual(im.justPressed, {}, 'no edge state written on failure');
});

test('P1-3: pollGamepad returns early when the Gamepad API is missing', () => {
  const IM = loadInputManagerWithPoll({}); // no getGamepads at all
  const im = new IM();
  assert.doesNotThrow(() => im.pollGamepad(), 'missing API is a no-op');
});

test('P1-3: pollGamepad still reads a working pad (no regression)', () => {
  const buttons = [];
  for (let i = 0; i < 16; i++) buttons.push({ pressed: false });
  buttons[0] = { pressed: true }; // A -> light
  buttons[4] = { pressed: true }; // LB -> throw
  const workingNav = { getGamepads: () => [{ connected: true, buttons, axes: [0, 0] }] };
  const IM = loadInputManagerWithPoll(workingNav);
  const im = new IM();
  im.pollGamepad();
  assert.equal(im.justPressed.light, true, 'button 0 still maps to light');
  assert.equal(im.justPressed.throw, true, 'button 4 still maps to throw');
  assert.equal(im.held.light, true, 'held state written');
});

// ------------------------------- v5: P2-6 iframe scroll-key suppression
// Extract the real input chunk (KEY_MAP, scroll guard, InputManager,
// attach) from app.js and fire synthetic key events through it.
function loadInputManagerWithAttach(activeElement) {
  const chunk = appSrc.match(
    /var KEY_MAP = \{[\s\S]*?InputManager\.prototype\.attach = function \(target\) \{[\s\S]*?\n  \};/);
  assert.ok(chunk, 'input chunk extracted from app.js');
  const doc = { activeElement: activeElement || null };
  const factory = new Function('document', chunk[0] + '\nreturn InputManager;');
  return factory(doc);
}

function mockKeyTarget() {
  const listeners = {};
  return {
    addEventListener: (type, fn) => { listeners[type] = fn; },
    fire: (type, ev) => { if (listeners[type]) listeners[type](ev); }
  };
}

function keyEvent(code, key) {
  return {
    code, key: key || '', repeat: false, prevented: false,
    preventDefault: function () { this.prevented = true; }
  };
}

test('P2-6: Space is preventDefault-ed during active gameplay (no page scroll)', () => {
  const IM = loadInputManagerWithAttach(null);
  const im = new IM();
  im.gameplayActive = () => true;
  const t = mockKeyTarget();
  im.attach(t);
  const ev = keyEvent('Space', ' ');
  t.fire('keydown', ev);
  assert.equal(ev.prevented, true, 'Space cannot scroll during a live match');
});

test('P2-6: arrow keys are prevented during active gameplay', () => {
  const IM = loadInputManagerWithAttach(null);
  const im = new IM();
  im.gameplayActive = () => true;
  const t = mockKeyTarget();
  im.attach(t);
  for (const code of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) {
    const ev = keyEvent(code);
    t.fire('keydown', ev);
    assert.equal(ev.prevented, true, code + ' cannot scroll during a live match');
  }
});

test('P2-6: Space keeps native activation on a focused button (accessibility intact)', () => {
  const IM = loadInputManagerWithAttach({ tagName: 'BUTTON' });
  const im = new IM();
  im.gameplayActive = () => true;
  const t = mockKeyTarget();
  im.attach(t);
  const ev = keyEvent('Space', ' ');
  t.fire('keydown', ev);
  assert.equal(ev.prevented, false, 'focused button must still receive Space');
});

test('P2-6: focus inside input, select, summary, textarea or link keeps native keys', () => {
  const els = [
    { tagName: 'INPUT' },
    { tagName: 'SELECT' },
    { tagName: 'SUMMARY' },
    { tagName: 'TEXTAREA' },
    { tagName: 'A', getAttribute: (n) => (n === 'href' ? './x' : null) }
  ];
  for (const el of els) {
    const IM = loadInputManagerWithAttach(el);
    const im = new IM();
    im.gameplayActive = () => true;
    const t = mockKeyTarget();
    im.attach(t);
    const ev = keyEvent('Space', ' ');
    t.fire('keydown', ev);
    assert.equal(ev.prevented, false, el.tagName + ' keeps native Space behavior');
  }
});

test('P2-6: no scroll suppression outside gameplay (menus behave natively)', () => {
  const IM = loadInputManagerWithAttach(null);
  const im = new IM();
  im.gameplayActive = () => false; // menu / paused
  const t = mockKeyTarget();
  im.attach(t);
  const ev = keyEvent('Space', ' ');
  t.fire('keydown', ev);
  assert.equal(ev.prevented, false, 'Space scrolls natively when not playing');
});

test('P2-6: app.js arms the scroll guard only during live play', () => {
  assert.ok(/this\.input\.gameplayActive = function/.test(appSrc), 'gameplayActive wired');
  const m = appSrc.match(/this\.input\.gameplayActive = function \(\) \{([\s\S]*?)\};/);
  assert.ok(m, 'gameplayActive body found');
  assert.ok(/mode !== 'menu'/.test(m[1]), 'guard requires a non-menu mode');
  assert.ok(/appState === 'playing'/.test(m[1]), 'guard requires the playing state');
  assert.ok(/!self\.paused|!\.paused/.test(m[1]), 'guard respects pause');
});
