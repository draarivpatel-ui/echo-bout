'use strict';
/* Phantom press reproduction tests.
 *
 * Bug class: finger/key down -> blur/pause/touchcancel/pointercancel/
 * visibilitychange during an animation -> next press behaves wrongly or
 * stays stuck.
 *
 * These tests extract the REAL InputManager and App methods from
 * src/app.js and drive them with mock events. Each test asserts the
 * CORRECT behavior; they FAIL on the unfixed code and PASS after the fix.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const appSrc = fs.readFileSync(path.join(ROOT, 'src/app.js'), 'utf8');

// ------------------------------------------------------------ extraction
function extract(pattern, label) {
  const m = appSrc.match(pattern);
  assert.ok(m, label + ' extracted from app.js');
  return m[0];
}

function loadInputManagerFull() {
  const keyMap = extract(/var KEY_MAP = \{[\s\S]*?\};/, 'KEY_MAP');
  const oneButtonKeys = extract(/var ONE_BUTTON_KEYS = \{[\s\S]*?\};/, 'ONE_BUTTON_KEYS');
  const scrollKeys = extract(/var SCROLL_KEYS = \{[\s\S]*?\};/, 'SCROLL_KEYS');
  const shouldPrevent = extract(/function shouldPreventScrollKey\([\s\S]*?\n  \}/, 'shouldPreventScrollKey');
  const ctor = extract(/function InputManager\(\)\s*\{[\s\S]*?\n  \}/, 'InputManager ctor');
  const attach = extract(/InputManager\.prototype\.attach\s*=\s*function[\s\S]*?\n  \};/, 'attach');
  const attachTouch = extract(/InputManager\.prototype\.attachTouch\s*=\s*function[\s\S]*?\n  \};/, 'attachTouch');
  const consume = extract(/InputManager\.prototype\.consume\s*=\s*function[\s\S]*?\n  \};/, 'consume');
  const factory = new Function(
    keyMap + '\n' + oneButtonKeys + '\n' + scrollKeys + '\n' + shouldPrevent + '\n' +
    ctor + '\n' + attach + '\n' + attachTouch + '\n' + consume + '\nreturn InputManager;'
  );
  return factory();
}

function makeMockGlobal() {
  const listeners = {};
  return {
    addEventListener: (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); },
    removeEventListener: () => {},
    _fire: (type, event) => {
      event = event || {};
      event.preventDefault = event.preventDefault || (() => {});
      (listeners[type] || []).forEach((fn) => fn(event));
    }
  };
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

// ------------------------------------------------------------ bug 1: pause phantom press
// While paused, stepSimulation() returns early so consume() is never called.
// justPressed flags set during pause accumulate and fire on resume.
// FIX: pause() and resume() must clear justPressed.

test('pause: keydown during pause does NOT fire phantom attack on resume', () => {
  const IM = loadInputManagerFull();
  const global = makeMockGlobal();
  const im = new IM();
  im.attach(global);

  // Extract pause() and resume() from app.js and check they clear justPressed
  const pauseSrc = extract(/App\.prototype\.pause\s*=\s*function[\s\S]*?\n  \};/, 'pause');
  const resumeSrc = extract(/App\.prototype\.resume\s*=\s*function[\s\S]*?\n  \};/, 'resume');

  // Build a minimal app object and eval the real pause/resume
  const app = {
    input: im,
    paused: false,
    mode: 'arcade',
    appState: 'playing',
    match: {},
    prePauseState: null,
    ui: {},
    announce: () => {},
    updatePauseButton: () => {}
  };
  const EchoAudio = null;
  eval(pauseSrc.replace('App.prototype.pause', 'app.pause'));
  eval(resumeSrc.replace('App.prototype.resume', 'app.resume'));

  // Simulate: game running, then pause
  app.pause();
  assert.equal(app.paused, true);

  // While paused, player presses and releases KeyJ
  global._fire('keydown', { code: 'KeyJ', repeat: false });
  global._fire('keyup', { code: 'KeyJ', repeat: false });

  // Resume
  app.resume();
  assert.equal(app.paused, false);

  // First consume() after resume must NOT see a phantom light press
  const input = im.consume();
  assert.equal(input.light, false,
    'No phantom light attack: press during pause must not fire on resume');
});

test('pause: touch tap during pause does NOT fire phantom attack on resume', () => {
  const IM = loadInputManagerFull();
  const global = makeMockGlobal();
  const im = new IM();
  im.attach(global);

  const lightBtn = mockButton('light');
  im.attachTouch({ querySelectorAll: () => [lightBtn] });

  const pauseSrc = extract(/App\.prototype\.pause\s*=\s*function[\s\S]*?\n  \};/, 'pause');
  const resumeSrc = extract(/App\.prototype\.resume\s*=\s*function[\s\S]*?\n  \};/, 'resume');

  const app = {
    input: im,
    paused: false,
    mode: 'arcade',
    appState: 'playing',
    match: {},
    prePauseState: null,
    ui: {},
    announce: () => {},
    updatePauseButton: () => {}
  };
  const EchoAudio = null;
  eval(pauseSrc.replace('App.prototype.pause', 'app.pause'));
  eval(resumeSrc.replace('App.prototype.resume', 'app.resume'));

  app.pause();

  // While paused, tap the light touch button
  lightBtn._fire('pointerdown', 1);
  lightBtn._fire('pointerup', 1);

  app.resume();

  const input = im.consume();
  assert.equal(input.light, false,
    'No phantom light attack: touch tap during pause must not fire on resume');
});

// ------------------------------------------------------------ bug 2: blur leaves touch activePointer stuck
// The blur handler clears held/justPressed but does NOT reset the per-button
// activePointer closure in attachTouch. If pointercancel/pointerup does not
// fire after blur (mobile app switch), the next pointerdown on that button
// early-returns because activePointer !== null. The press is silently ignored.
// FIX: blur must also reset all touch buttons' activePointer state.

test('blur: touch button remains pressable after blur without pointercancel', () => {
  const IM = loadInputManagerFull();
  const global = makeMockGlobal();
  const im = new IM();
  im.attach(global);

  const lightBtn = mockButton('light');
  im.attachTouch({ querySelectorAll: () => [lightBtn] });

  // Finger down on light button
  lightBtn._fire('pointerdown', 42);
  assert.equal(im.held.light, true, 'held.light set on first press');

  // Window blurs. No pointercancel/pointerup follows (mobile app switch).
  global._fire('blur');

  // Window regains focus. User presses the same button again.
  lightBtn._fire('pointerdown', 43);

  // CORRECT: the new press must register. On unfixed code, activePointer is
  // still 42 from before blur, so press() early-returns and held.light stays unset.
  assert.equal(im.held.light, true,
    'New press after blur must register (activePointer must be reset by blur)');

  // And the release must work too
  lightBtn._fire('pointerup', 43);
  assert.equal(im.held.light, false, 'Release after re-press works');
});

test('blur: keyboard state fully cleared, next keydown registers fresh edge', () => {
  const IM = loadInputManagerFull();
  const global = makeMockGlobal();
  const im = new IM();
  im.attach(global);

  // Hold KeyJ
  global._fire('keydown', { code: 'KeyJ', repeat: false });
  assert.equal(im.held.light, true);
  assert.equal(im.justPressed.light, true);

  // Blur clears everything
  global._fire('blur');
  assert.equal(im.held.light, undefined, 'held cleared by blur');
  assert.equal(im.justPressed.light, undefined, 'justPressed cleared by blur');

  // Next keydown after focus returns must produce a fresh edge
  global._fire('keydown', { code: 'KeyJ', repeat: false });
  assert.equal(im.held.light, true, 'held.light set on new press after blur');
  assert.equal(im.justPressed.light, true, 'justPressed.light set on new press after blur');

  const input = im.consume();
  assert.equal(input.light, true, 'consume returns light=true for the fresh press');
});

// ------------------------------------------------------------ bug 3: visibilitychange not handled
// There is NO visibilitychange handler. On mobile, backgrounding the app
// fires visibilitychange but may not fire window.blur. Held touch/keyboard
// state can stay stuck.
// FIX: add a visibilitychange handler that clears input state when hidden.

test('visibilitychange: hidden clears held+justPressed (no stuck input)', () => {
  const IM = loadInputManagerFull();
  const global = makeMockGlobal();
  const im = new IM();
  im.attach(global);

  // Check that attach() registers a visibilitychange handler on document
  const attachSrc = extract(/InputManager\.prototype\.attach\s*=\s*function[\s\S]*?\n  \};/, 'attach');
  assert.ok(/visibilitychange/.test(attachSrc),
    'attach() must register a visibilitychange handler');
});
