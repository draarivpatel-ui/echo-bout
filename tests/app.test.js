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
  for (const method of ['hit', 'heavyHit', 'block', 'whiff', 'ko', 'bell', 'click', 'parry']) {
    assert.ok(new RegExp(method + '\\s*:').test(audioSrc), 'audio.js defines ' + method);
  }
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
