/*
 * Echo Bout: app.js
 * Browser bootstrap: input (keyboard + HTML5 Gamepad API + 1-button accessible
 * mode), fixed-timestep 60 Hz loop, mode director (Echo Arcade / Training Lab /
 * Guided Judge Demo), Echo training between rounds, slow-mo replay, pause,
 * procedural Web Audio SFX.
 * Simulation itself lives in engine.js / echo_ai.js (DOM-free, deterministic).
 */
(function (global) {
  'use strict';

  var Engine = global.EchoEngine;
  var EchoAI = global.EchoAI;
  var EchoRenderer = global.EchoRenderer;
  var EchoAudio = global.EchoAudio;

  var FRAME_MS = Engine.FRAME_MS;

  // ------------------------------------------------------------- error trap
  var errors = [];
  global.addEventListener('error', function (e) {
    errors.push(String(e.message || e.error || 'error'));
  });
  global.addEventListener('unhandledrejection', function (e) {
    errors.push('unhandledrejection: ' + String(e.reason));
  });

  // ------------------------------------------------------------- input map
  var KEY_MAP = {
    KeyA: 'left', ArrowLeft: 'left',
    KeyD: 'right', ArrowRight: 'right',
    KeyW: 'up', ArrowUp: 'up',
    KeyS: 'down', ArrowDown: 'down',
    KeyJ: 'light', KeyZ: 'light',
    KeyK: 'heavy', KeyX: 'heavy',
    KeyL: 'dash', KeyC: 'dash',
    KeyE: 'throw', KeyU: 'throw',
    KeyQ: 'special', KeyI: 'special'
  };
  var ONE_BUTTON_KEYS = { Space: true, KeyJ: true, KeyZ: true, Enter: true };
  var SCROLL_KEYS = { Space: true, ArrowUp: true, ArrowDown: true, ArrowLeft: true, ArrowRight: true };

  // P2-6: during active gameplay, Space and the arrow keys must not scroll
  // the page (critical inside iframes). When focus sits inside an
  // interactive control (button, input, select, summary, textarea, or a
  // link with href), native key behavior is preserved so keyboard
  // accessibility on menus and buttons stays fully intact.
  function shouldPreventScrollKey(e, gameplayActive) {
    if (!gameplayActive) return false;
    if (!SCROLL_KEYS[e.code] && e.key !== ' ') return false;
    if (typeof document !== 'undefined' && document.activeElement) {
      var el = document.activeElement;
      var tag = (el.tagName || '').toLowerCase();
      if (tag === 'button' || tag === 'input' || tag === 'select' ||
          tag === 'summary' || tag === 'textarea') return false;
      if (tag === 'a' && el.getAttribute && el.getAttribute('href')) return false;
    }
    return true;
  }

  function InputManager() {
    this.held = {};        // action -> bool (directions may be held)
    this.justPressed = {}; // action -> bool (buttons, edge-triggered)
    this.oneButton = false;
    this.touchUsed = false;
    this.onTouchUse = null;
    this.padPrev = {};
    this.enabled = true;
    this.gameplayActive = null; // set by App: () => true during live play
    this._touchResets = []; // v15: per-button reset fns so blur/visibilitychange can clear stuck activePointer state
  }

  InputManager.prototype.attach = function (target) {
    var self = this;
    target.addEventListener('keydown', function (e) {
      var active = typeof self.gameplayActive === 'function' ? self.gameplayActive() : false;
      if (shouldPreventScrollKey(e, active)) e.preventDefault();
      if (e.repeat) {
        if (KEY_MAP[e.code] || (self.oneButton && ONE_BUTTON_KEYS[e.code])) e.preventDefault();
        return;
      }
      // v11: in 1-Button Mode the aliases (J / Z / Space / Enter) route
      // through __one BEFORE the normal mapping, so J/Z no longer fall into
      // KEY_MAP's light action and leave P1 idle.
      if (self.oneButton && ONE_BUTTON_KEYS[e.code]) {
        e.preventDefault();
        if (!self.held.__one) self.justPressed.__one = true;
        self.held.__one = true;
      } else if (KEY_MAP[e.code]) {
        e.preventDefault();
        var action = KEY_MAP[e.code];
        if (!self.held[action]) self.justPressed[action] = true;
        self.held[action] = true;
      }
    });
    target.addEventListener('keyup', function (e) {
      // v11: release mirrors the press routing, including __one.
      if (self.oneButton && ONE_BUTTON_KEYS[e.code]) {
        self.held.__one = false;
      } else if (KEY_MAP[e.code]) {
        self.held[KEY_MAP[e.code]] = false;
      } else if (ONE_BUTTON_KEYS[e.code]) {
        self.held.__one = false;
      }
    });
    // v15: single reset path for focus loss. Clears held/justPressed AND
    // every touch button's activePointer closure (registered via
    // _touchResets in attachTouch). Without resetting activePointer, a
    // blur that is not followed by pointercancel (mobile app switch,
    // notification shade) leaves the button convinced a finger is still
    // down, so the next press early-returns and is silently ignored.
    // v20: padPrev is cleared too so no stale gamepad edge state survives
    // a focus-loss reset.
    function resetAllInput() {
      self.held = {}; self.justPressed = {}; self.padPrev = {};
      for (var i = 0; i < self._touchResets.length; i++) self._touchResets[i]();
    }
    target.addEventListener('blur', resetAllInput);
    // v15: visibilitychange catches mobile app-background where window.blur
    // may not fire. When the page becomes hidden, drop all input state so
    // nothing stays stuck across the background/foreground boundary.
    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('visibilitychange', function () {
        if (document.hidden) resetAllInput();
      });
    }
    // v20: controller disconnect safety. If a gamepad is unplugged mid-hold,
    // the polling loop stops seeing it and padPrev entries would stay true
    // indefinitely, leaving held actions stuck. Release everything the
    // gamepad was holding so no input survives the disconnect. Only
    // padPrev-tracked actions are released; keyboard holds are untouched.
    target.addEventListener('gamepaddisconnected', function () {
      for (var action in self.padPrev) {
        if (self.padPrev[action]) {
          self.held[action] = false;
          self.padPrev[action] = false;
        }
      }
    });
  };

  // Attach multi-touch virtual controls. Each button maps to one action and
  // tracks its own pointerId, so holding a direction while tapping attacks
  // works cleanly. Writes into the same held/justPressed maps as keyboard
  // and gamepad, so touch produces identical deterministic fighter input.
  // v11: the clearly marked 1-button control (data-action="one") always
  // routes through __one, and in 1-Button Mode every action button routes
  // through __one BEFORE the normal mapping (directions stay directions),
  // including release/cancel, so no touch button leaves P1 idle.
  InputManager.prototype.attachTouch = function (container) {
    var self = this;
    // Action buttons that become the contextual __one button in 1-Button
    // Mode. Defined inside attachTouch so source-extracting unit tests that
    // eval this method standalone keep working.
    var ONE_ROUTED = { light: true, heavy: true, dash: true, throw: true, special: true, one: true };
    var buttons = container.querySelectorAll('[data-action]');
    Array.prototype.forEach.call(buttons, function (btn) {
      var action = btn.getAttribute('data-action');
      var activePointer = null;
      var effectiveAction = action;

      function press(e) {
        e.preventDefault();
        if (activePointer !== null) return; // already tracking a pointer
        activePointer = e.pointerId;
        if (!self.touchUsed) {
          self.touchUsed = true;
          if (typeof self.onTouchUse === 'function') self.onTouchUse();
        }
        effectiveAction = (action === 'one' || (self.oneButton && ONE_ROUTED[action])) ? '__one' : action;
        if (!self.held[effectiveAction]) self.justPressed[effectiveAction] = true;
        self.held[effectiveAction] = true;
        btn.classList.add('tc-active');
      }

      function release(e) {
        if (activePointer === null || e.pointerId !== activePointer) return;
        activePointer = null;
        self.held[effectiveAction] = false;
        btn.classList.remove('tc-active');
      }

      btn.addEventListener('pointerdown', press);
      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
      btn.addEventListener('pointerleave', release);

      // v15: register a reset so blur/visibilitychange can clear this
      // button's activePointer and held state even when no pointercancel
      // or pointerup follows the focus loss.
      self._touchResets.push(function () {
        if (activePointer !== null) {
          activePointer = null;
          self.held[effectiveAction] = false;
          btn.classList.remove('tc-active');
        }
      });
    });
  };

  // Poll HTML5 Gamepad API. Standard mapping:
  // dpad 12-15 / axis 0 -> directions, 0 (A) -> light, 1 (B) -> heavy,
  // 2 (X) -> dash/parry, 3 (Y) -> jump, 4 (LB) -> throw, 5 (RB) -> special.
  // 9 (Start) -> pause toggle, 8 (Select) -> rematch on match end.
  // In 1-button mode A is the one button.
  InputManager.prototype.pollGamepad = function () {
    // P1-3: guard the API itself, then wrap the call in try/catch. A strict
    // cross-origin iframe (Permissions-Policy) can raise a SecurityError
    // from getGamepads(); polling must never crash the game loop.
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return;
    var self = this;
    var pads;
    try {
      pads = navigator.getGamepads();
    } catch (_) {
      return;
    }
    if (!pads) return;
    var anyConnected = false;
    for (var i = 0; i < pads.length; i++) {
      var pad = pads[i];
      if (!pad || !pad.connected) continue;
      anyConnected = true;
      var b = pad.buttons;
      var ax = pad.axes[0] || 0;
      var ay = pad.axes[1] || 0;
      var set = function (action, down) {
        if (down && !self.padPrev[action]) self.justPressed[action] = true;
        if (down) self.held[action] = true;
        else if (self.padPrev[action]) self.held[action] = false;
        self.padPrev[action] = down;
      };
      set('left', b[14] && b[14].pressed || ax < -0.4);
      set('right', b[15] && b[15].pressed || ax > 0.4);
      set('up', b[12] && b[12].pressed || ay < -0.6);
      set('down', b[13] && b[13].pressed || ay > 0.6);
      if (this.oneButton) {
        set('__one', b[0] && b[0].pressed);
      } else {
        set('light', b[0] && b[0].pressed);
        set('heavy', b[1] && b[1].pressed);
        set('dash', b[2] && b[2].pressed);
        set('up', (b[3] && b[3].pressed) || (b[12] && b[12].pressed) || ay < -0.6);
        set('throw', b[4] && b[4].pressed);
        set('special', b[5] && b[5].pressed);
      }
      // v20: system buttons are edge-triggered only and never enter held.
      // Start (9) requests a pause toggle; Select (8) requests a rematch.
      // The App consumes these in handleGamepadSystem after each poll.
      var pauseDown = !!(b[9] && b[9].pressed);
      if (pauseDown && !self.padPrev.__pause) self.justPressed.__pause = true;
      self.padPrev.__pause = pauseDown;
      var rematchDown = !!(b[8] && b[8].pressed);
      if (rematchDown && !self.padPrev.__rematch) self.justPressed.__rematch = true;
      self.padPrev.__rematch = rematchDown;
    }
    // v20: disconnect safety. When no pad reports connected but padPrev
    // still holds active entries, a controller was unplugged mid-hold and
    // the loop above never ran the set closure to release them. Clear every
    // gamepad-held action so no input stays stuck. Only padPrev-tracked
    // actions are released; a blanket held reset would wipe keyboard holds.
    if (!anyConnected) {
      for (var action in self.padPrev) {
        if (self.padPrev[action]) {
          self.held[action] = false;
          self.padPrev[action] = false;
        }
      }
    }
  };

  // Build this frame's input object; clears edge-triggered buttons.
  InputManager.prototype.consume = function () {
    var input = {
      left: !!this.held.left, right: !!this.held.right,
      up: !!this.held.up, down: !!this.held.down,
      light: false, heavy: false, dash: false, throw: false, special: false
    };
    if (this.oneButton) {
      // Accessible 1-button + direction scheme:
      //   button          -> Light Strike (or dash-in when far)
      //   forward+button  -> Heavy Strike
      //   down+button     -> Dash / Parry
      //   up              -> Jump, back (away) held -> guard
      if (this.justPressed.__one) {
        if (this.held.down) input.dash = true;
        else if (this.held.right || this.held.left) input.heavy = true;
        else input.light = true;
      }
      // back-held guard: holding away from opponent blocks (engine handles
      // standing guard when holding back); down already crouch-blocks.
    } else {
      input.light = !!this.justPressed.light;
      input.heavy = !!this.justPressed.heavy;
      input.dash = !!this.justPressed.dash;
      input.throw = !!this.justPressed.throw;
      input.special = !!this.justPressed.special;
    }
    this.justPressed = {};
    return input;
  };

  // ------------------------------------------------------------------- app
  function App(canvas, ui) {
    this.canvas = canvas;
    this.ui = ui || {};
    this.renderer = new EchoRenderer.Renderer(canvas);
    this.input = new InputManager();
    this.input.attach(global);
    this.mode = 'menu';          // menu | arcade | training | demo | gauntlet
    this.appState = 'menu';      // menu | playing | transition | matchEnd | replay | paused
    this.match = null;
    this.ai = null;              // opponent controller for P2
    this.recorder = null;
    this.echoProfile = null;
    this.echoDisplay = '';
    this.habitLockText = '';     // v9: compact live habit-lock HUD readout
    // v14 P0-1: live Round 1 "Echo watching..." emerging-habit indicator
    this.emergingHabitText = '';
    this.emergingHabitTimer = 0;
    // v14 P0-2: rotating Round 1 contextual control hints
    this.round1Hints = [
      'A / D move   ·   J light   ·   K heavy   ·   E throw up close',
      'Hold BACK to guard. Hold DOWN to crouch-block lows.',
      'Press THROW (E) to beat guards. Press THROW again within 6 frames to tech their throw.',
      'DASH (L) through an attack to parry it.',
      'Build Echo Meter by fighting. At 50% press Q to unleash Echo Surge.'
    ];
    this.touchRound1Hints = [
      'Arrows move · L=light · H=heavy · D=dash/parry · T=throw · S=surge',
      'Hold BACK arrow to guard. Hold DOWN arrow to crouch-block lows.',
      'Tap T (Throw) to beat guards. Tap T again within 6 frames to tech their throw.',
      'Tap D (Dash) through an attack to parry it.',
      'Build Echo Meter by fighting. At 50% tap S to unleash Echo Surge.'
    ];
    this.touchOneButtonHints = [
      'Arrows move · 1=light · forward+1=heavy · down+1=dash/parry',
      'Up arrow=jump · hold BACK arrow to guard · hold DOWN arrow to crouch-block.',
      'Tap down+1 through an attack to parry it.'
    ];
    this.hintTimer = 0;
    this.currentHint = '';
    var selfApp = this;
    this.input.onTouchUse = function () {
      var idx = selfApp.round1Hints.indexOf(selfApp.currentHint);
      if (idx !== -1) {
        var touchList = selfApp.getActiveRound1Hints();
        selfApp.currentHint = touchList[Math.min(idx, touchList.length - 1)];
        selfApp.renderer.controlHintText = selfApp.currentHint;
      }
    };
    this.echoCardLines = null;   // v6: 3-line adaptation summary
    this.echoCardVisible = false; // v6: HUD toggle state
    this.postMatchLines = null;  // v7: post-match habit breakdown lines
    this.matchSeed = 0;          // v7: current match seed for share summary
    // v10: post-match adaptation breakdown + counter-habit drill state
    this.roundProfiles = [];     // v10: per-round habit profiles (adaptation shift)
    this.adaptationLines = null; // v10: 4-line adaptation breakdown card lines
    this.counterDrill = null;    // v10: Train Counter-Habit preset (or null)
    this.drillActive = false;    // v10: true while a counter-habit drill runs
    // v11: truthful reads + scored drill state
    this.echoLevel = 1;          // v11: active EchoGhost level (drives displayed odds)
    this.readLog = [];           // v11: attempted Echo reads {kind, habit, frame, linked}
    this.drillTracker = null;    // v11: scored drill state machine (EchoAI.DrillTracker)
    this.activeDrill = null;     // v11: running drill preset (Retry relaunches it)
    // v8: Arcade Gauntlet state (3-stage ladder)
    this.gauntletStage = 0;        // 0 = not in gauntlet, 1-3 = current stage
    this.gauntletResults = [];     // per-stage results: {stage, won, roundsWon, bestCombo}
    this.gauntletHabits = null;    // accumulated habit profile for stage 3 Echo
    this.gauntletTotalRoundsWon = 0;
    this.gauntletBestCombo = 0;
    this.gauntletSummaryLines = null; // v8: end-of-gauntlet summary card lines
    this.gauntletBestRecord = null;   // v8: localStorage best gauntlet record
    this.roundIntros = {};
    this.transitionTimer = 0;
    this.replayBuffer = [];
    this.replayIndex = 0;
    this.replayTimer = 0;
    this.manual = false;         // test hook: RAF renders but does not step
    this.accumulator = 0;
    this.lastTime = 0;
    this.snap = null;
    this.frameDataLines = [];
    this.demo = null;
    this.demoRecorder = null;
    this.paused = false;
    this.prePauseState = null;   // appState to restore on resume
    // Attract mode: a live AI-vs-AI skirmish simulated behind the title
    // overlay. Zero audio (no playEventSounds on this path) until the
    // player starts a match, which pauses it; returning to the menu
    // resets it fresh.
    this.attractMatch = null;
    this.attractAI1 = null;
    this.attractAI2 = null;
    this.attractActive = false;
    this._boundFrame = this.frame.bind(this);
    // P2-6: scroll-key suppression is only armed during live gameplay.
    var self = this;
    this.input.gameplayActive = function () {
      return self.mode !== 'menu' && self.appState === 'playing' && !self.paused;
    };
  }

  App.prototype.start = function () {
    var self = this;
    global.addEventListener('resize', function () { self.renderer.resize(); });
    // v11: keep the canvas buffer synced to the ACTUAL rendered canvas box.
    // A ResizeObserver catches box changes that fire no window resize event
    // (the mobile touch row appearing, fullscreen toggles, iframe resizes).
    if (typeof global.ResizeObserver === 'function') {
      this._resizeObserver = new global.ResizeObserver(function () { self.renderer.resize(); });
      this._resizeObserver.observe(this.canvas);
    }
    this.renderer.resize();
    if (global.requestAnimationFrame) global.requestAnimationFrame(this._boundFrame);
    this.showMenu();
    // Service worker + web app manifest: progressive offline/PWA support.
    // Injected only over http(s), since Chrome blocks manifest fetches on file://.
    if (/^https?:$/.test(global.location.protocol)) {
      var link = document.createElement('link');
      link.rel = 'manifest';
      link.href = 'manifest.webmanifest';
      document.head.appendChild(link);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('sw.js').catch(function () { /* offline cache unavailable */ });
      }
    }
  };

  // ------------------------------------------------------------- screen reader
  // Visually-hidden aria-live="polite" region (#sr-status in index.html)
  // announces key game state changes. Text updates only; never touches the
  // simulation, renderer, or input state.
  App.prototype.announce = function (msg) {
    var el = document.getElementById('sr-status');
    if (el && el.textContent !== msg) el.textContent = msg;
  };

  // ------------------------------------------------------------- attract mode
  // Live AI-vs-AI skirmish on the canvas behind the title overlay: immediately
  // alive in the first second, zero audio until a user gesture, paused when a
  // match starts and reset fresh whenever the menu is shown.
  App.prototype.startAttract = function () {
    this.attractMatch = new Engine.Match({ roundsToWin: 99, seed: 90210, reducedMotion: this.renderer.reducedMotion });
    this.attractAI1 = new EchoAI.SparringAI(5150);
    this.attractAI2 = new EchoAI.SparringAI(6160);
    this.attractActive = true;
    this.renderer.mode = 'arcade';
    this.renderer.playerLabel = 'P1';
    this.renderer.setArena(1); // Neon Dojo: dark sky keeps the title readable
    this.renderer.echoProfileText = '';
    this.snap = this.attractMatch.snapshot();
  };

  App.prototype.stopAttract = function () {
    this.attractActive = false;
  };

  // Advance the attract skirmish by n frames (deterministic; also used by
  // headless tests). Handles round transitions internally.
  App.prototype.stepAttract = function (n) {
    if (!this.attractActive || !this.attractMatch) return;
    for (var i = 0; i < n; i++) {
      var m = this.attractMatch;
      if (m.phase === 'roundEnd' || m.phase === 'matchEnd') {
        if (m.phase === 'matchEnd' || m.round >= 3) {
          this.startAttract(); // fresh skirmish after a full bout
          return;
        }
        m.nextRound();
        this.renderer.setArena(m.round - 1);
        continue;
      }
      m.step(this.attractAI1.step(m.p1, m.p2), this.attractAI2.step(m.p2, m.p1));
    }
    this.snap = this.attractMatch.snapshot();
  };

  // ------------------------------------------------------------- mode setup
  App.prototype.showMenu = function () {
    this.mode = 'menu';
    this.appState = 'menu';
    this.match = null;
    this.snap = null;
    this.paused = false;
    this.prePauseState = null;
    this.echoCardLines = null;
    this.postMatchLines = null;
    this.habitLockText = '';
    this.renderer.habitLockText = '';
    this.emergingHabitText = '';
    this.emergingHabitTimer = 0;
    this.renderer.emergingHabitText = '';
    this.hintTimer = 0;
    this.currentHint = '';
    this.renderer.controlHintText = '';
    this.roundProfiles = [];
    this.adaptationLines = null;
    this.counterDrill = null;
    this.activeDrill = null;
    this.readLog = [];
    this.echoLevel = 1;
    this.setDrillActive(false);
    this.gauntletStage = 0;
    this.gauntletResults = [];
    this.gauntletHabits = null;
    this.gauntletSummaryLines = null;
    this.setEchoCardVisible(false);
    this.updateGauntletPips();
    var gcard = document.getElementById('gauntlet-summary-card');
    if (gcard) gcard.classList.add('hidden');
    var acard = document.getElementById('adaptation-card');
    if (acard) acard.classList.add('hidden');
    if (this.ui.menu) this.ui.menu.classList.remove('hidden');
    if (this.ui.hud) this.ui.hud.classList.add('hidden');
    if (this.ui.overlay) this.ui.overlay.classList.add('hidden');
    if (this.ui.pauseOverlay) this.ui.pauseOverlay.classList.add('hidden');
    if (this.ui.touchControls) this.ui.touchControls.classList.add('hidden');
    this.startAttract();
  };

  App.prototype.isTouchMode = function () {
    if (this.input && this.input.touchUsed) return true;
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  };

  App.prototype.getActiveRound1Hints = function () {
    if (this.isTouchMode()) {
      return (this.input && this.input.oneButton) ? this.touchOneButtonHints : this.touchRound1Hints;
    }
    return this.round1Hints;
  };

  App.prototype.startArcade = function () {
    this.mode = 'arcade';
    this.appState = 'playing';
    this.paused = false;
    this.gauntletStage = 0;
    this.updateGauntletPips();
    this.stopAttract();
    this.match = new Engine.Match({ roundsToWin: 99, seed: 1000, reducedMotion: this.renderer.reducedMotion });
    this.matchSeed = 1000;
    this.ai = new EchoAI.SparringAI(777);
    this.recorder = new Engine.RoundRecorder(1);
    this.echoProfile = null;
    this.echoDisplay = '';
    this.habitLockText = '';
    this.echoCardLines = null;
    this.postMatchLines = null;
    this.roundProfiles = [];
    this.adaptationLines = null;
    this.counterDrill = null;
    this.activeDrill = null;
    this.readLog = [];
    this.echoLevel = 1;
    this.setDrillActive(false);
    this.setEchoCardVisible(false);
    this.renderer.mode = 'arcade';
    this.renderer.setArena(0);
    this.renderer.echoProfileText = '';
    this.renderer.habitLockText = '';
    this.emergingHabitText = '';
    this.emergingHabitTimer = 0;
    this.renderer.emergingHabitText = '';
    this.hintTimer = 0;
    this.currentHint = this.round1Hints[0];
    if (this.isTouchMode()) this.currentHint = this.getActiveRound1Hints()[0];
    this.renderer.controlHintText = this.currentHint;
    this.renderer.setBanner('ROUND 1', 'Sunlit Courtyard: Sparring', 110);
    this.hideMenu();
    this.snap = this.match.snapshot();
    this.announce('Echo Arcade match started. Round 1 on Sunlit Courtyard.');
    if (EchoAudio) EchoAudio.bell();
  };

  App.prototype.startTraining = function () {
    this.mode = 'training';
    this.appState = 'playing';
    this.paused = false;
    this.gauntletStage = 0;
    this.updateGauntletPips();
    this.stopAttract();
    this.echoCardLines = null;
    this.postMatchLines = null;
    this.habitLockText = '';
    this.roundProfiles = [];
    this.adaptationLines = null;
    this.counterDrill = null;
    this.activeDrill = null;
    this.readLog = [];
    this.echoLevel = 1;
    this.setDrillActive(false);
    this.setEchoCardVisible(false);
    this.match = new Engine.Match({ roundsToWin: 99, seed: 2000, reducedMotion: this.renderer.reducedMotion });
    this.matchSeed = 2000;
    this.ai = new EchoAI.SparringAI(31337);
    this.renderer.mode = 'training';
    this.renderer.showBoxes = true;
    this.syncBoxesButton();
    this.renderer.setArena(1);
    this.renderer.echoProfileText = '';
    this.renderer.habitLockText = '';
    var trainingSub = this.isTouchMode() ? 'Hitboxes ON, tap Replay for slow-mo' : 'Hitboxes ON, R = slow-mo replay';
    this.renderer.setBanner('TRAINING LAB', trainingSub, 110);
    this.replayBuffer = [];
    this.hideMenu();
    this.snap = this.match.snapshot();
    this.announce('Training Lab started. Round 1.');
    if (EchoAudio) EchoAudio.bell();
  };

  App.prototype.startDemo = function () {
    this.mode = 'demo';
    this.appState = 'playing';
    this.paused = false;
    this.gauntletStage = 0;
    this.updateGauntletPips();
    this.stopAttract();
    this.match = new Engine.Match({ roundsToWin: 99, seed: 20260214, reducedMotion: this.renderer.reducedMotion });
    this.matchSeed = 20260214;
    this.demo = new EchoAI.GuidedDemo(20260214);
    this.ai = new EchoAI.SparringAI(777);
    this.recorder = new Engine.RoundRecorder(1);
    this.echoProfile = null;
    this.echoDisplay = '';
    this.habitLockText = '';
    this.echoCardLines = null;
    this.postMatchLines = null;
    this.roundProfiles = [];
    this.adaptationLines = null;
    this.counterDrill = null;
    this.activeDrill = null;
    this.readLog = [];
    this.echoLevel = 1;
    this.setDrillActive(false);
    this.setEchoCardVisible(false);
    this.renderer.mode = 'arcade';
    this.renderer.setArena(0);
    this.renderer.echoProfileText = '';
    this.renderer.habitLockText = '';
    this.emergingHabitText = '';
    this.emergingHabitTimer = 0;
    this.renderer.emergingHabitText = '';
    this.hintTimer = 0;
    this.currentHint = 'Watch Blue repeat close throws.';
    this.renderer.controlHintText = this.currentHint;
    this.renderer.setBanner('GUIDED DEMO', 'Round 1 of 3', 110);
    this.hideMenu();
    this.snap = this.match.snapshot();
    this.announce('Guided demo match started. Round 1.');
    if (EchoAudio) EchoAudio.bell();
  };

  // ------------------------------------------------------------- gauntlet (v8)
  // 3-Stage Arcade Gauntlet: a deterministic ladder of 3 distinct opponents.
  //   Stage 1: RushdownStriker (aggressive pressure)
  //   Stage 2: IronCounter (patient defender, techs throws)
  //   Stage 3: EchoGhost (adaptive mirror carrying habits from stages 1-2)
  App.prototype.startGauntlet = function () {
    this.mode = 'gauntlet';
    this.appState = 'playing';
    this.paused = false;
    this.stopAttract();
    this.gauntletStage = 0;
    this.gauntletResults = [];
    this.gauntletHabits = null;
    this.gauntletTotalRoundsWon = 0;
    this.gauntletBestCombo = 0;
    this.gauntletSummaryLines = null;
    this.gauntletBestRecord = this.loadBestGauntlet();
    this.echoCardLines = null;
    this.postMatchLines = null;
    this.roundProfiles = [];
    this.adaptationLines = null;
    this.counterDrill = null;
    this.activeDrill = null;
    this.readLog = [];
    this.echoLevel = 1;
    this.setDrillActive(false);
    this.setEchoCardVisible(false);
    this.hideMenu();
    this.startGauntletStage(1);
  };

  App.prototype.startGauntletStage = function (stage) {
    this.gauntletStage = stage;
    this.gauntletStageBestCombo = 0;
    this.appState = 'playing';
    this.paused = false;
    // Each gauntlet stage is a single-round match for quick judge pace.
    var seed = 3000 + stage * 111;
    this.match = new Engine.Match({ roundsToWin: 1, seed: seed, reducedMotion: this.renderer.reducedMotion });
    this.matchSeed = seed;
    this.recorder = new Engine.RoundRecorder(1);
    this.echoProfile = null;
    this.echoDisplay = '';
    this.habitLockText = '';
    this.echoCardLines = null;
    this.postMatchLines = null;
    this.roundProfiles = [];
    this.adaptationLines = null;
    this.counterDrill = null;
    this.activeDrill = null;
    this.readLog = [];
    this.echoLevel = 1;
    this.setDrillActive(false);
    this.setEchoCardVisible(false);
    this.renderer.habitLockText = '';

    // Select the AI opponent for this stage.
    if (stage === 1) {
      this.ai = new EchoAI.RushdownStriker(1001);
    } else if (stage === 2) {
      this.ai = new EchoAI.IronCounter(2002);
    } else {
      // Stage 3: Echo Ghost carrying forward habits from stages 1-2.
      var profile = this.gauntletHabits || {
        totalFrames: 1, attackCount: 0, attackCadence: 0,
        lightRatio: 0, heavyRatio: 0, throwRatio: 0, specialRatio: 0,
        jumpRatio: 0, blockRatio: 0, dashRatio: 0,
        favoriteRange: 100, rangeBuckets: { close: 0, mid: 0, far: 0 },
        dashJabRatio: 0, jumpInRatio: 0, punishableRatio: 0, aggression: 0
      };
      this.ai = new EchoAI.EchoGhost(profile, { level: 3, seed: 3003 });
      this.echoProfile = profile;
      this.echoLevel = 3;
      this.echoDisplay = EchoAI.profileToDisplay(profile);
    }

    this.renderer.mode = 'arcade';
    this.renderer.setArena(EchoAI.gauntletArena(stage));
    this.renderer.echoProfileText = this.echoDisplay;
    this.updateHabitLock();
    var tell = EchoAI.gauntletTell(stage);
    var arenaName = this.renderer.arena().name;
    this.renderer.setBanner('STAGE ' + stage + '/3', tell, 140);
    this.updateGauntletPips();
    this.snap = this.match.snapshot();
    this.announce('Gauntlet stage ' + stage + ' of 3 on ' + arenaName + '. ' + tell);
    if (EchoAudio) EchoAudio.bell();
  };

  // Merge this stage's recorded habits into the gauntlet habit profile so
  // the stage 3 Echo boss has learned from everything the player did.
  App.prototype.accumulateGauntletHabits = function () {
    if (!this.recorder || this.recorder.totalFrames === 0) return;
    var stageProfile = EchoAI.analyzeHabits(this.recorder);
    if (!this.gauntletHabits) {
      this.gauntletHabits = stageProfile;
      return;
    }
    // Weighted merge: combine previous accumulated profile with this stage's.
    var prev = this.gauntletHabits;
    var prevFrames = prev.totalFrames || 1;
    var newFrames = stageProfile.totalFrames || 1;
    var totalFrames = prevFrames + newFrames;
    var wPrev = prevFrames / totalFrames;
    var wNew = newFrames / totalFrames;
    this.gauntletHabits = {
      totalFrames: totalFrames,
      attackCount: prev.attackCount + stageProfile.attackCount,
      attackCadence: prev.attackCadence * wPrev + stageProfile.attackCadence * wNew,
      lightRatio: prev.lightRatio * wPrev + stageProfile.lightRatio * wNew,
      heavyRatio: prev.heavyRatio * wPrev + stageProfile.heavyRatio * wNew,
      throwRatio: prev.throwRatio * wPrev + stageProfile.throwRatio * wNew,
      specialRatio: prev.specialRatio * wPrev + stageProfile.specialRatio * wNew,
      jumpRatio: prev.jumpRatio * wPrev + stageProfile.jumpRatio * wNew,
      blockRatio: prev.blockRatio * wPrev + stageProfile.blockRatio * wNew,
      dashRatio: prev.dashRatio * wPrev + stageProfile.dashRatio * wNew,
      favoriteRange: prev.favoriteRange * wPrev + stageProfile.favoriteRange * wNew,
      rangeBuckets: {
        close: prev.rangeBuckets.close + stageProfile.rangeBuckets.close,
        mid: prev.rangeBuckets.mid + stageProfile.rangeBuckets.mid,
        far: prev.rangeBuckets.far + stageProfile.rangeBuckets.far
      },
      dashJabRatio: prev.dashJabRatio * wPrev + stageProfile.dashJabRatio * wNew,
      jumpInRatio: prev.jumpInRatio * wPrev + stageProfile.jumpInRatio * wNew,
      punishableRatio: prev.punishableRatio * wPrev + stageProfile.punishableRatio * wNew,
      aggression: prev.aggression * wPrev + stageProfile.aggression * wNew
    };
  };

  // Called when a gauntlet stage match ends. Records the result and either
  // advances to the next stage or ends the gauntlet run.
  App.prototype.onGauntletStageEnd = function () {
    var w = this.match.matchWinner;
    var won = w === 1;
    var snap = this.match.snapshot();
    var stagePeak = Math.max(this.gauntletStageBestCombo || 0, snap.p1.comboCount || 0);
    this.gauntletStageBestCombo = stagePeak;
    this.gauntletBestCombo = Math.max(this.gauntletBestCombo || 0, stagePeak);
    if (won) this.gauntletTotalRoundsWon++;

    this.gauntletResults.push({
      stage: this.gauntletStage,
      won: won,
      roundsWon: won ? 1 : 0,
      bestCombo: stagePeak
    });

    // Accumulate habits for the stage 3 Echo boss.
    this.accumulateGauntletHabits();

    if (won && this.gauntletStage < 3) {
      // Advance to the next stage after a brief transition.
      this.appState = 'transition';
      this.transitionTimer = 120;
      var nextStage = this.gauntletStage + 1;
      var nextTell = EchoAI.gauntletTell(nextStage);
      this.renderer.setBanner('STAGE ' + this.gauntletStage + ' CLEAR', 'Next: ' + nextTell, 120);
      this.announce('Stage ' + this.gauntletStage + ' cleared. Next: stage ' + nextStage + '. ' + nextTell);
    } else {
      // Gauntlet run over (won stage 3 or lost any stage).
      this.onGauntletEnd();
    }
  };

  App.prototype.advanceGauntletStage = function () {
    if (this.gauntletStage < 3) {
      this.startGauntletStage(this.gauntletStage + 1);
    } else {
      this.onGauntletEnd();
    }
  };

  App.prototype.onGauntletEnd = function () {
    this.appState = 'matchEnd';
    var stagesCleared = 0;
    for (var i = 0; i < this.gauntletResults.length; i++) {
      if (this.gauntletResults[i].won) stagesCleared++;
    }
    // Determine top adapted habit from accumulated profile.
    var topHabit = '';
    if (this.gauntletHabits) {
      var display = EchoAI.profileToDisplay(this.gauntletHabits);
      topHabit = display.replace('Adapting to: ', '');
    }
    var grade = EchoAI.gauntletGrade(stagesCleared, this.gauntletTotalRoundsWon, this.gauntletBestCombo, 0);

    // Update best record in localStorage (safe fallback when blocked).
    // Rank S > A > B > C explicitly so lexicographic order ('A' < 'S') never overwrites S with A.
    var GRADE_RANK = { S: 4, A: 3, B: 2, C: 1 };
    var curRank = GRADE_RANK[grade] || 0;
    var prevBest = this.gauntletBestRecord;
    var prevRank = prevBest ? (GRADE_RANK[prevBest.grade] || 0) : 0;
    var newBest = null;
    if (!prevBest || stagesCleared > prevBest.stagesCleared ||
        (stagesCleared === prevBest.stagesCleared && curRank > prevRank)) {
      newBest = { stagesCleared: stagesCleared, grade: grade, roundsWon: this.gauntletTotalRoundsWon };
      this.saveBestGauntlet(newBest);
      this.gauntletBestRecord = newBest;
    }

    var bestRecordStr = this.gauntletBestRecord
      ? this.gauntletBestRecord.stagesCleared + '/3 ' + this.gauntletBestRecord.grade
      : '';
    this.gauntletSummaryLines = EchoAI.gauntletSummary(
      stagesCleared, this.gauntletTotalRoundsWon, this.gauntletBestCombo,
      topHabit, grade, bestRecordStr
    );

    var title = stagesCleared >= 3 ? 'GAUNTLET CHAMPION' : 'GAUNTLET RUN OVER';
    this.renderer.setBanner(title, 'Grade ' + grade, 100000);
    this.announce('Gauntlet over. ' + title + '. Grade ' + grade + '. Stages cleared ' + stagesCleared + ' of 3.');

    // Populate the overlay with the run summary.
    if (this.ui.overlay) {
      this.ui.overlay.classList.remove('hidden');
      if (this.ui.overlayTitle) this.ui.overlayTitle.textContent = title;
      if (this.ui.overlaySub) this.ui.overlaySub.textContent = this.gauntletSummaryLines[0];
    }
    this.updateGauntletSummaryCard();
    this.updateGauntletPips();
    // v10.1: gauntlet summary overlay is open; keep the floating Echo Card
    // hidden so it cannot overlap the summary card.
    this.syncEchoCardDom();
  };

  App.prototype.updateGauntletSummaryCard = function () {
    if (!this.gauntletSummaryLines) return;
    var ids = ['gauntlet-line1', 'gauntlet-line2', 'gauntlet-line3'];
    for (var i = 0; i < ids.length; i++) {
      var el = document.getElementById(ids[i]);
      if (el) el.textContent = this.gauntletSummaryLines[i] || '';
    }
    var card = document.getElementById('gauntlet-summary-card');
    if (card) card.classList.remove('hidden');
  };

  App.prototype.updateGauntletPips = function () {
    var pips = document.getElementById('gauntlet-pips');
    if (!pips) return;
    if (this.mode !== 'gauntlet' || this.gauntletStage === 0) {
      pips.classList.add('hidden');
      return;
    }
    pips.classList.remove('hidden');
    var label = document.getElementById('gauntlet-stage-label');
    if (label) label.textContent = 'Stage ' + this.gauntletStage + '/3';
    var row = document.getElementById('gauntlet-pip-row');
    if (!row) return;
    // Build pips with DOM API (zero innerHTML) for hygiene compliance.
    while (row.firstChild) row.removeChild(row.firstChild);
    for (var i = 1; i <= 3; i++) {
      var pip = document.createElement('span');
      pip.className = 'gauntlet-pip' +
        (i < this.gauntletStage ? ' pip-done' : (i === this.gauntletStage ? ' pip-active' : ''));
      pip.textContent = String(i);
      pip.setAttribute('aria-label', 'Stage ' + i +
        (i < this.gauntletStage ? ' cleared' : (i === this.gauntletStage ? ' current' : '')));
      row.appendChild(pip);
    }
  };

  // localStorage best gauntlet record with safe fallback when storage blocked.
  App.prototype.loadBestGauntlet = function () {
    try {
      if (typeof localStorage === 'undefined') return null;
      var raw = localStorage.getItem('echoBoutBestGauntlet');
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (parsed && typeof parsed.stagesCleared === 'number' && typeof parsed.grade === 'string') {
        return parsed;
      }
      return null;
    } catch (e) {
      return null; // storage blocked or corrupted: safe fallback
    }
  };

  App.prototype.saveBestGauntlet = function (record) {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem('echoBoutBestGauntlet', JSON.stringify(record));
    } catch (e) { /* storage blocked: ignore */ }
  };

  App.prototype.hideMenu = function () {
    if (this.renderer) this.renderer.playerLabel = this.mode === 'demo' ? 'BLUE' : 'P1  YOU';
    if (this.ui.menu) this.ui.menu.classList.add('hidden');
    if (this.ui.hud) this.ui.hud.classList.remove('hidden');
    if (this.ui.overlay) this.ui.overlay.classList.add('hidden');
    if (this.ui.pauseOverlay) this.ui.pauseOverlay.classList.add('hidden');
    if (this.ui.touchControls) this.ui.touchControls.classList.remove('hidden');
    var acard = document.getElementById('adaptation-card');
    if (acard) acard.classList.add('hidden');
    // Every bout starts through here, so a stale Resume label never survives.
    this.updatePauseButton();
  };

  // ------------------------------------------------------------- pause
  App.prototype.togglePause = function () {
    if (this.mode === 'menu' || !this.match) return;
    if (this.paused) {
      this.resume();
    } else {
      this.pause();
    }
  };

  App.prototype.pause = function () {
    if (this.paused || this.mode === 'menu' || !this.match) return;
    this.prePauseState = this.appState;
    this.paused = true;
    this.appState = 'paused';
    // v15: clear edge-triggered inputs so a press that landed just before
    // the pause does not fire as a phantom attack on the resume frame.
    // stepSimulation returns early while paused, so consume() never runs
    // and justPressed would otherwise accumulate across the pause.
    this.input.justPressed = {};
    if (this.ui.pauseOverlay) this.ui.pauseOverlay.classList.remove('hidden');
    this.updatePauseButton();
    this.announce('Game paused.');
    if (EchoAudio) EchoAudio.click();
  };

  App.prototype.resume = function () {
    if (!this.paused) return;
    this.paused = false;
    this.appState = this.prePauseState || 'playing';
    this.prePauseState = null;
    // v15: clear any justPressed that accumulated while paused (keydown /
    // pointerdown handlers still fire during pause). Without this, every
    // button pressed during the pause fires at once on the resume frame.
    this.input.justPressed = {};
    if (this.ui.pauseOverlay) this.ui.pauseOverlay.classList.add('hidden');
    this.updatePauseButton();
    this.announce('Game resumed.');
    if (EchoAudio) EchoAudio.click();
  };

  App.prototype.updatePauseButton = function () {
    var btn = document.getElementById('btn-pause');
    if (btn) btn.textContent = this.paused ? 'Resume' : 'Pause';
  };

  // ------------------------------------------------------------- restart
  App.prototype.restart = function () {
    if (EchoAudio) EchoAudio.click();
    if (this.mode === 'arcade') this.startArcade();
    else if (this.mode === 'training') {
      // v10/v11: restarting inside a counter-habit drill relaunches the drill
      // preset (same exploited pattern), not the generic Training Lab.
      if (this.drillActive && this.activeDrill) this.startCounterDrill();
      else this.startTraining();
    }
    else if (this.mode === 'demo') this.startDemo();
    else if (this.mode === 'gauntlet') this.startGauntlet();
  };

  // ------------------------------------------------------------- simulation
  App.prototype.currentInputs = function () {
    // v20: pollGamepad moved to frame() so gamepad system buttons (Start,
    // Select) are polled even while paused; stepSimulation returns early
    // when paused and would never reach this call.
    var p1 = this.input.consume();
    var p2;
    if (this.mode === 'demo' && this.demo) {
      p1 = this.demo.playerInput(this.match.p1, this.match.p2, this.match.roundFrame, this.match.round);
      p2 = this.ai.step(this.match.p2, this.match.p1);
    } else if (this.ai) {
      p2 = this.ai.step(this.match.p2, this.match.p1);
    } else {
      p2 = EchoAI.blankInput();
    }
    return [p1, p2];
  };

  App.prototype.stepSimulation = function () {
    // Attract mode: live AI-vs-AI skirmish behind the title overlay.
    // Deliberately no playEventSounds on this path: zero audio until the
    // player starts a match (browser autoplay policy also gates AudioContext).
    // v11: attract-mode ticks also advance paint-independent timers so a
    // banner's lifetime is always measured in simulation ticks.
    if (this.mode === 'menu') this.renderer.tickSim();
    if (this.mode === 'menu') return this.stepAttract(1);
    if (!this.match || this.appState === 'menu' || this.paused) return;

    // v11: drive banner/callout lifetimes from simulation ticks (one tick
    // per stepSimulation), never from paint counts, so capture and
    // reduced-motion timing is deterministic.
    this.renderer.tickSim();

    if (this.appState === 'replay') {
      this.stepReplay();
      return;
    }

    if (this.appState === 'transition') {
      this.transitionTimer--;
      // keep simulating the settled round-end scene
      this.match.step(EchoAI.blankInput(), EchoAI.blankInput());
      this.snap = this.match.snapshot();
      if (this.transitionTimer <= 0) {
        if (this.mode === 'gauntlet') this.advanceGauntletStage();
        else this.advanceRound();
      }
      return;
    }

    if (this.appState === 'matchEnd') {
      this.match.step(EchoAI.blankInput(), EchoAI.blankInput());
      this.snap = this.match.snapshot();
      return;
    }

    var inputs = this.currentInputs();
    var prevPhase = this.match.phase;
    var prevP1State = this.match.p1.state;
    var prevP2State = this.match.p2.state;
    this.match.step(inputs[0], inputs[1]);
    // v9/v11: if the Echo AI started an adapted counter this frame (triggered
    // by a learned habit weight), forward it to the engine's ECHO READ! event
    // and log the attempted read. v11: consumePendingRead returns
    // { kind, habit } and is signaled ONLY when the counter action actually
    // starts (a swallowed input never produces a false read). The engine's
    // deterministic cooldown gates the ECHO READ! event itself; stats.echoReads
    // increments only when tryEchoRead actually fires.
    var pendingRead = null;
    if (this.ai && typeof this.ai.consumePendingRead === 'function') {
      pendingRead = this.ai.consumePendingRead();
    } else if (this.ai && typeof this.ai.consumePendingCounter === 'function') {
      var legacyKind = this.ai.consumePendingCounter();
      if (legacyKind) pendingRead = { kind: legacyKind, habit: null };
    }
    if (pendingRead) {
      this.match.tryEchoRead(pendingRead.kind);
      this.readLog.push({
        kind: pendingRead.kind, habit: pendingRead.habit,
        frame: this.match.frame, linked: false
      });
      if (this.readLog.length > 200) this.readLog.shift();
      if (this.drillActive && this.drillTracker) this.drillTracker.noteRead(this.match.frame);
    }
    this.snap = this.match.snapshot();

    // v11: link Echo counter events (blocks, parries, techs, clean hits by
    // P2) to the attempted reads they complete, so "exploited" in the
    // breakdown is reserved strictly for counters that actually linked.
    for (var li = 0; li < this.snap.events.length; li++) {
      this.linkReadEvent(this.snap.events[li]);
    }

    // v11: scored counter-habit drill. A point is scored only when the
    // player lands a clean hit, completed throw, or parry within the read
    // window after the Echo's most recent attempted read. Idling never
    // earns progress.
    if (this.drillActive && this.drillTracker) {
      for (var di = 0; di < this.snap.events.length; di++) {
        if (this.drillTracker.notePlayerEvent(this.snap.events[di], this.match.frame)) {
          this.renderer.drillProgress = this.drillTracker.progressText();
          if (this.drillTracker.complete) {
            this.renderer.setBanner('DRILL COMPLETE', 'You broke the mirror pattern', 120);
            this.announce('Drill complete. You landed 3 counters against the ' +
              this.drillTracker.habit + ' read.');
            if (EchoAudio) EchoAudio.bell();
          } else {
            this.announce('Drill progress ' + this.drillTracker.progressText() + '.');
          }
        }
      }
    }

    // Track peak P1 combo live during gauntlet stages (comboCount resets on drop).
    if (this.mode === 'gauntlet' && this.snap && this.snap.p1) {
      var liveCombo = this.snap.p1.comboCount || 0;
      if (liveCombo > (this.gauntletStageBestCombo || 0)) this.gauntletStageBestCombo = liveCombo;
      if (liveCombo > (this.gauntletBestCombo || 0)) this.gauntletBestCombo = liveCombo;
    }

    // audio triggers from events
    if (EchoAudio) this.playEventSounds();

    // record the human/scripted player's habits during live fight frames
    // v11: pass the engine's per-frame events so ONLY accepted moves are
    // recorded (a zero-meter Echo Surge input is swallowed and never counted).
    if (this.match.phase === 'fight' && this.recorder) {
      this.recorder.record(inputs[0], this.match.p1, this.match.p2, this.snap.events);

      // v14 P0-1: live Round 1 "Echo watching..." emerging-habit indicator.
      // When echoProfile is null (Round 1, before any training), build a live
      // partial profile from the recorder every 20 frames (3x/sec, throttled
      // to keep analyzeHabits cost negligible) and surface the top emerging
      // habit so judges see the AI learning before Round 2 counters fire.
      if (!this.echoProfile && this.match.round === 1) {
        this.emergingHabitTimer++;
        if (this.emergingHabitTimer >= 20) {
          this.emergingHabitTimer = 0;
          var liveProfile = EchoAI.analyzeHabits(this.recorder);
          var emerging = EchoAI.emergingHabitStatus(liveProfile);
          this.emergingHabitText = emerging ? emerging.text : '';
          this.renderer.emergingHabitText = this.emergingHabitText;
        }

        // v14 P0-2: rotating contextual control hints during Round 1 only.
        // Rotate every 180 frames (3 seconds) so a judge learns guard types,
        // throw tech, and parry timing without opening the controls panel.
        this.hintTimer++;
        if (this.mode === 'demo') {
          var throws = this.snap.stats.p1Throws;
          this.currentHint = 'Blue landed ' + throws + (throws === 1 ? ' throw' : ' throws');
          this.renderer.controlHintText = this.currentHint;
        } else if (this.hintTimer >= 180) {
          this.hintTimer = 0;
          var activeHints = this.getActiveRound1Hints();
          var idx = activeHints.indexOf(this.currentHint);
          this.currentHint = activeHints[(idx + 1) % activeHints.length];
          this.renderer.controlHintText = this.currentHint;
        }
      }
    }

    // Count completed throws and credited escapes, never attempts or flashes.
    if (this.mode === 'demo' && this.snap.round === 2) {
      this.renderer.echoProfileText = this.demoThrowScore(this.snap.stats);
    }

    // training replay buffer (ring of snapshots)
    if (this.mode === 'training') {
      this.replayBuffer.push(this.snap);
      if (this.replayBuffer.length > 360) this.replayBuffer.shift();
      this.updateFrameData();
      // auto-reset after KO in training
      if (this.match.phase === 'roundEnd' || this.match.phase === 'matchEnd') {
        this.transitionTimer = 90;
        this.appState = 'transition';
        this.renderer.setBanner('RESET', '', 60);
      }
    }

    // round flow (arcade / demo / gauntlet)
    // v7: KO now transitions fight -> koSlowmo -> roundEnd, so detect roundEnd
    // from any prior phase (not just 'fight').
    if (this.mode === 'arcade' || this.mode === 'demo' || this.mode === 'gauntlet') {
      if (prevPhase !== 'roundEnd' && prevPhase !== 'matchEnd' &&
          (this.match.phase === 'roundEnd' || this.match.phase === 'matchEnd')) {
        if (this.mode === 'gauntlet') {
          // Gauntlet stages are single-round matches; matchEnd fires directly.
          this.onGauntletStageEnd();
        } else if (this.match.phase === 'matchEnd') {
          this.onMatchEnd();
        } else {
          this.onRoundEnd();
        }
      }
    }

    // banner triggers from events
    for (var i = 0; i < this.snap.events.length; i++) {
      var ev = this.snap.events[i];
      if (ev.type === 'fight') this.renderer.setBanner('FIGHT', '', 50);
      else if (ev.type === 'ready') this.renderer.setBanner('READY', '', 45);
      else if (ev.type === 'ko') this.renderer.setBanner('K.O.', '', 90);
      // v11: auto-collapse the Echo Card when combat resumes so it never
      // covers the clock, round pips, or combat calls.
      if (ev.type === 'fight') this.setEchoCardVisible(false);
    }

    // on-canvas event callouts: combo milestones, COUNTER!, PARRY!,
    // THROW TECH!, ECHO SURGE! and ECHO READ!
    for (var c = 0; c < this.snap.events.length; c++) {
      var cev = this.snap.events[c];
      if (cev.type === 'combo') {
        this.renderer.addCallout(cev.count + ' HIT' + (cev.count >= 3 ? '!' : ''), '#ffd23e', 45);
        // v13: escalating combo rank callout in the arena margin.
        var rankTier = Engine.comboRankTier(cev.count);
        if (rankTier) {
          var rankColor = cev.count >= 6 ? '#39e6ff' :
            (cev.count >= 4 ? '#ff9f43' : '#ffd23e');
          this.renderer.setComboRank(rankTier + ' x' + cev.count, rankColor, 50);
        }
      } else if (cev.type === 'counter') {
        this.renderer.addCallout('COUNTER!', '#ffd23e', 50);
      } else if (cev.type === 'parry') {
        this.renderer.addCallout('PARRY!', '#ffe14d', 50);
      } else if (cev.type === 'throwTech') {
        this.renderer.addCallout('THROW TECH!', '#9fe8ff', 60);
      } else if (cev.type === 'special') {
        this.renderer.addCallout('ECHO SURGE!', '#39e6ff', 55);
      }
      // v11: the echoRead callout was removed here on purpose. The single
      // crisp screen-space read cue is drawn by the renderer above the Echo
      // Ghost (drawEchoReadCue) alongside the cyan ring, so there is exactly
      // one read cue and it stays readable CSS px on small canvases.
    }

    // screen-reader announcements for round flow events (aria-live region)
    for (var a = 0; a < this.snap.events.length; a++) {
      var aev = this.snap.events[a];
      if (aev.type === 'ready') this.announce('Ready.');
      else if (aev.type === 'fight') this.announce('Fight!');
      else if (aev.type === 'ko') this.announce('Knockout!');
      else if (aev.type === 'throwTech') this.announce('Throw tech!');
      else if (aev.type === 'special') this.announce('Echo Surge!');
      else if (aev.type === 'echoRead') this.announce('Echo read: ' + aev.kind + '.');
      else if (aev.type === 'roundEnd') {
        this.announce(aev.winner === 1 ? 'Round over. Player 1 wins the round.' :
          (aev.winner === 2 ? 'Round over. Player 2 wins the round.' : 'Round over. Draw.'));
      }
    }

    // screen shake on impact events (visual only, deterministic in renderer)
    for (var j = 0; j < this.snap.events.length; j++) {
      var sev = this.snap.events[j];
      if (sev.type === 'hit') {
        this.renderer.addShake(
          sev.move === 'heavy' ? 8 : (sev.move === 'special' ? 10 : 5),
          sev.move === 'heavy' ? 7 : (sev.move === 'special' ? 8 : 4));
        // v13: impact hit-flash + directional spark burst on clean hits.
        // Contact point: midpoint between the fighters at chest height.
        var hx = (this.snap.p1.x + this.snap.p2.x) / 2;
        var hy = Math.max(this.snap.p1.y, this.snap.p2.y) + 50;
        var hdir = sev.by === 1 ? this.snap.p1.facing : this.snap.p2.facing;
        var hcolor = sev.move === 'special' ? '#39e6ff' :
          (sev.move === 'heavy' ? '#ff9f43' : '#ffd23e');
        this.renderer.triggerHitFlash(hx, hy, '#ffffff', 3);
        this.renderer.addImpactSparks(hx, hy, hdir, hcolor,
          sev.move === 'special' ? 14 : (sev.move === 'heavy' ? 10 : 7));
      } else if (sev.type === 'block') {
        this.renderer.addShake(3, 2.5);
      } else if (sev.type === 'parry') {
        this.renderer.addShake(5, 4);
        // v13: golden hit-flash + radial spark burst on a perfect parry.
        var px = (this.snap.p1.x + this.snap.p2.x) / 2;
        var py = Math.max(this.snap.p1.y, this.snap.p2.y) + 50;
        var pdir = sev.by === 1 ? this.snap.p1.facing : this.snap.p2.facing;
        this.renderer.triggerHitFlash(px, py, '#ffe14d', 3);
        this.renderer.addImpactSparks(px, py, pdir, '#ffe14d', 12);
        this.renderer.addImpactSparks(px, py, -pdir, '#fff3d6', 6);
      } else if (sev.type === 'throw') {
        this.renderer.addShake(6, 5);
      } else if (sev.type === 'throwTech') {
        this.renderer.addShake(4, 3);
      } else if (sev.type === 'ko') {
        this.renderer.addShake(14, 10);
      }
    }
  };

  App.prototype.playEventSounds = function () {
    if (!this.snap || !this.snap.events) return;
    for (var i = 0; i < this.snap.events.length; i++) {
      var ev = this.snap.events[i];
      try {
        if (ev.type === 'hit') {
          if (ev.move === 'heavy' || ev.move === 'special') EchoAudio.heavyHit();
          else EchoAudio.hit();
        } else if (ev.type === 'block') {
          EchoAudio.block();
        } else if (ev.type === 'parry') {
          EchoAudio.parry();
          // v13: layered metallic clang on top of the base parry tone.
          if (EchoAudio.parryClang) EchoAudio.parryClang();
        } else if (ev.type === 'whiff') {
          // P1-2 fix: whiff audio plays ONLY on the dedicated whiff event
          // (attack finished active frames without connecting), never on
          // attack startup, so connected hits stay crisp with no doubling.
          EchoAudio.whiff();
        } else if (ev.type === 'throw') {
          EchoAudio.throw();
        } else if (ev.type === 'throwTech') {
          EchoAudio.tech();
        } else if (ev.type === 'special') {
          EchoAudio.special();
        } else if (ev.type === 'combo') {
          EchoAudio.combo();
          // v13: escalating combo chime pitched by rank tier.
          if (EchoAudio.comboChime) {
            var tier = ev.count >= 6 ? 3 : (ev.count >= 4 ? 2 : (ev.count >= 3 ? 1 : 0));
            EchoAudio.comboChime(tier);
          }
        } else if (ev.type === 'ko') {
          EchoAudio.ko();
        } else if (ev.type === 'fight') {
          EchoAudio.bell();
        } else if (ev.type === 'echoRead') {
          EchoAudio.echoRead();
        }
      } catch (e) { /* audio must never break the game */ }
    }
  };

  // v9: refresh the compact live Habit-Lock HUD readout from the current
  // profile. Shows the top tracked habit + counter-strength percentage when
  // the Echo Ghost has active learned counter-weights; empty otherwise.
  App.prototype.updateHabitLock = function () {
    var status = this.echoProfile ? EchoAI.habitLockStatus(this.echoProfile) : null;
    this.habitLockText = status ? status.text : '';
    this.renderer.habitLockText = this.habitLockText;
  };

  // v6: refresh the "How Echo Learned You" card from the current profile.
  // Pure DOM text update; never touches the simulation. v11: displayed
  // counter odds are computed from the ACTIVE Echo level (this.echoLevel),
  // so the card never promises odds the active level does not roll.
  App.prototype.updateEchoCard = function () {
    if (!this.echoProfile) { this.echoCardLines = null; return; }
    this.echoCardLines = EchoAI.adaptationSummary(this.echoProfile, this.echoLevel);
    if (this.mode === 'demo') this.echoCardLines[0] = this.echoCardLines[0].replace(/^You:/, 'Blue:');
    var ids = ['echo-card-line1', 'echo-card-line2', 'echo-card-line3'];
    for (var i = 0; i < ids.length; i++) {
      var el = document.getElementById(ids[i]);
      if (el) el.textContent = this.echoCardLines[i] || '';
    }
  };

  // v7: refresh the Post-Match Habit & Counter Breakdown card from the
  // engine's measured stats and the Echo profile. Pure DOM text update
  // using textContent only (zero innerHTML), zero em/en dashes.
  // v11: passes the linked-habit list so past-tense counter claims are
  // reserved strictly for counters that actually linked. Duplicate
  // breakdown lines are combined into the Adaptation Breakdown card: this
  // card keeps only the unique measured-stats line (line1); the top-habit
  // and result lines it used to repeat are cleared.
  App.prototype.updatePostMatchCard = function () {
    if (!this.match) { this.postMatchLines = null; return; }
    var snap = this.match.snapshot();
    this.postMatchLines = EchoAI.postMatchBreakdown(
      snap.stats,
      this.echoProfile,
      snap.wins,
      snap.matchWinner,
      this.exploitedHabits()
    );
    var ids = ['post-match-line1', 'post-match-line2', 'post-match-line3'];
    for (var i = 0; i < ids.length; i++) {
      var el = document.getElementById(ids[i]);
      // v11: only line1 (measured stats) is displayed; lines 2-3 duplicated
      // the Adaptation Breakdown card and the overlay title/sub.
      if (el) el.textContent = i === 0 ? (this.postMatchLines[i] || '') : '';
    }
  };

  // v10: refresh the Post-Match Adaptation Breakdown card (top exploited
  // move, ECHO READ! count, adaptation shift across rounds, drill CTA).
  // Pure DOM text update using textContent only (zero innerHTML), zero
  // em/en dashes. Shows the Train Counter-Habit button only when a drill
  // preset exists (a strong habit was actually exploited).
  App.prototype.updateAdaptationCard = function () {
    var card = document.getElementById('adaptation-card');
    if (!card) return;
    if (!this.adaptationLines) { card.classList.add('hidden'); return; }
    var ids = ['adaptation-line1', 'adaptation-line2', 'adaptation-line3', 'adaptation-line4'];
    for (var i = 0; i < ids.length; i++) {
      var el = document.getElementById(ids[i]);
      if (el) el.textContent = this.adaptationLines[i] || '';
    }
    var btn = document.getElementById('btn-train-counter');
    if (btn) btn.classList.toggle('hidden', !this.counterDrill);
    card.classList.remove('hidden');
  };

  // v10: "Train Counter-Habit" one-click drill. Launches Training Lab
  // pre-configured against the exact exploited pattern: an Echo Ghost
  // carrying the player's own top-habit profile, so the player practices
  // breaking the habit the mirror just punished. Deterministic seed, zero
  // innerHTML, screen-reader announced.
  // v11: the drill is a real scored test. Previous match history is cleared
  // on start (idling never earns progress or replays old shift percentages),
  // a persistent wrapped goal with live 0/3 -> 3/3 progress is drawn every
  // frame (READY/FIGHT banners can never overwrite it), and the HUD Retry
  // Drill button relaunches the same preset via this.activeDrill.
  App.prototype.startCounterDrill = function () {
    var drill = this.counterDrill || this.activeDrill;
    if (!drill || !drill.profile) return;
    if (EchoAudio) EchoAudio.click();
    this.activeDrill = drill;
    this.counterDrill = null;
    this.mode = 'training';
    this.appState = 'playing';
    this.paused = false;
    this.gauntletStage = 0;
    this.updateGauntletPips();
    this.stopAttract();
    this.echoCardLines = null;
    this.postMatchLines = null;
    this.habitLockText = '';
    this.setEchoCardVisible(false);
    // v11: clear previous match history so idling for rounds never earns
    // drill progress or replays old shift percentages.
    this.roundProfiles = [];
    this.adaptationLines = null;
    this.readLog = [];
    this.drillTracker = new EchoAI.DrillTracker(drill);
    this.setDrillActive(true);
    this.match = new Engine.Match({ roundsToWin: 99, seed: drill.seed, reducedMotion: this.renderer.reducedMotion });
    this.matchSeed = drill.seed;
    // The drill opponent is the mirror itself: an Echo Ghost pre-loaded with
    // the exact profile that exploited the player in the finished match.
    this.ai = new EchoAI.EchoGhost(drill.profile, { level: drill.level, seed: drill.seed });
    this.echoProfile = drill.profile;
    this.echoLevel = drill.level;
    this.echoDisplay = EchoAI.profileToDisplay(drill.profile);
    this.recorder = new Engine.RoundRecorder(1);
    this.renderer.mode = 'training';
    this.renderer.showBoxes = true;
    this.syncBoxesButton();
    this.renderer.setArena(1);
    this.renderer.echoProfileText = this.echoDisplay;
    this.updateHabitLock();
    // v11: persistent wrapped drill goal (title + goal + live progress)
    // drawn every frame in screen space; banners can never overwrite it.
    this.renderer.banner = null;
    this.renderer.callouts = [];
    this.renderer.setDrillGoal(drill.title, drill.goal);
    this.renderer.drillProgress = this.drillTracker.progressText();
    this.replayBuffer = [];
    this.hideMenu();
    this.snap = this.match.snapshot();
    this.announce('Counter-habit drill started. ' + drill.title + '. Goal: ' + drill.goal +
      '. Land 3 counters after baiting the Echo read to complete it.');
    if (EchoAudio) EchoAudio.bell();
  };

  // v7: build the share summary text (pure string, zero em/en dashes).
  // Includes match result, final score, key stats, and the match seed for
  // deterministic replay verification.
  App.prototype.buildShareSummary = function () {
    if (!this.match) return '';
    var snap = this.match.snapshot();
    var w = snap.matchWinner;
    var result = w === 1 ? (this.mode === 'demo' ? 'BLUE WINS' : 'YOU WIN') : (w === 2 ? 'ECHO GHOST WINS' : 'DRAW');
    var lines = [
      'Echo Bout Match Result: ' + result,
      'Final Score: ' + snap.wins[1] + ' - ' + snap.wins[2],
      'Match Seed: ' + snap.matchSeed
    ];
    if (this.postMatchLines) {
      for (var i = 0; i < this.postMatchLines.length; i++) {
        if (this.postMatchLines[i]) lines.push(this.postMatchLines[i]);
      }
    }
    lines.push('Reactive Echo Ghost fighting game · Forbidden Finds Jam 1 · itch.io 2026 Annual Jam · AI Browser Game Jam 6');
    return lines.join('\n');
  };

  // v7: copy the share summary to the clipboard. Uses navigator.clipboard
  // with a textContent-only fallback. Sets a .copied state on the button
  // for 1.6s (WCAG AA contrast). Zero innerHTML, zero em/en dashes.
  App.prototype.copyShareSummary = function () {
    var text = this.buildShareSummary();
    if (!text) return;
    var btn = document.getElementById('btn-copy-share');
    var self = this;
    function showCopied() {
      if (!btn) return;
      btn.textContent = 'Copied!';
      btn.classList.add('copied');
      self.announce('Match summary copied to clipboard.');
      setTimeout(function () {
        btn.textContent = 'Copy Match Seed / Share Summary';
        btn.classList.remove('copied');
      }, 1600);
    }
    if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(showCopied).catch(function () {
        // Clipboard API rejected (permissions): fall back to execCommand.
        self.fallbackCopy(text, showCopied);
      });
    } else {
      this.fallbackCopy(text, showCopied);
    }
  };

  // v7: execCommand fallback for clipboard copy (older browsers / file://).
  App.prototype.fallbackCopy = function (text, done) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'absolute';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e) { /* copy unavailable */ }
    document.body.removeChild(ta);
    if (done) done();
  };

  // v10.1: true while a full-screen overlay that the floating Echo Card must
  // never obscure is open: the main menu (#menu) or the match-end / gauntlet
  // summary overlay (#overlay). Active fighting and training keep both
  // closed, so the card keeps its normal visibility there.
  App.prototype.isScreenOverlayOpen = function () {
    var ids = ['menu', 'overlay'];
    for (var i = 0; i < ids.length; i++) {
      var el = document.getElementById(ids[i]);
      if (el && !el.classList.contains('hidden')) return true;
    }
    return false;
  };

  // v10.1: single writer for the echo card's DOM visibility. The card shows
  // only when the HUD toggle is ON, summary lines exist, and no full-screen
  // overlay is open, so it can never obscure the match-end Post-Match
  // Adaptation Breakdown card. styles.css backs this up: .screen overlays
  // stack above #echo-card (z-index 30 vs 20).
  App.prototype.syncEchoCardDom = function () {
    var card = document.getElementById('echo-card');
    if (!card) return;
    var show = this.echoCardVisible && !!this.echoCardLines && !this.isScreenOverlayOpen();
    this.renderer.echoCardOpen = show;
    card.classList.toggle('hidden', !show);
  };

  App.prototype.setEchoCardVisible = function (visible) {
    this.echoCardVisible = !!visible;
    this.syncEchoCardDom();
    var btn = document.getElementById('btn-echo-card');
    if (btn) {
      btn.textContent = 'Echo Card: ' + (this.echoCardVisible ? 'ON' : 'OFF');
      btn.setAttribute('aria-pressed', String(this.echoCardVisible));
    }
  };

  // v11: single writer for drill-active UI state. Shows/hides the HUD Retry
  // Drill button and clears the renderer's persistent drill goal when the
  // drill ends, so the goal can never linger into normal play.
  App.prototype.setDrillActive = function (on) {
    this.drillActive = !!on;
    var btn = document.getElementById('btn-drill-retry');
    if (btn) btn.classList.toggle('hidden', !this.drillActive);
    if (!this.drillActive) {
      this.drillTracker = null;
      if (this.renderer) this.renderer.clearDrillGoal();
    }
  };

  // v11: sync the Hitboxes button label with the renderer's real state so a
  // cold start reads OFF (hitboxes start off) and Training Lab reads ON.
  App.prototype.syncBoxesButton = function () {
    var b = document.getElementById('btn-boxes');
    if (b) b.textContent = 'Hitboxes: ' + (this.renderer.showBoxes ? 'ON' : 'OFF');
  };

  // v11: unique tracked-habit names whose Echo counter actually LINKED this
  // match (a hit, block, tech or parry connected within the read window).
  // "Exploited" claims in the breakdown are reserved strictly for these.
  App.prototype.exploitedHabits = function () {
    var seen = {};
    var out = [];
    for (var i = 0; i < this.readLog.length; i++) {
      var r = this.readLog[i];
      if (r.linked && r.habit && !seen[r.habit]) {
        seen[r.habit] = true;
        out.push(r.habit);
      }
    }
    return out;
  };

  // v11: mark the most recent unlinked attempted read of a matching kind as
  // linked when an Echo counter event connects (block on P2, parry by P2,
  // throw tech, or a clean hit by P2) within the link window.
  App.prototype.linkReadEvent = function (ev) {
    var kind = null;
    if (ev.type === 'block' && ev.on === 2) kind = 'GUARD';
    else if (ev.type === 'parry' && ev.by === 2) kind = 'PARRY';
    else if (ev.type === 'throwTech') kind = 'THROW TECH';
    else if (ev.type === 'hit' && ev.by === 2) kind = 'HIT';
    if (!kind) return;
    var frame = this.match ? this.match.frame : 0;
    for (var i = this.readLog.length - 1; i >= 0; i--) {
      var r = this.readLog[i];
      if (r.linked) continue;
      if (frame - r.frame > 60) break; // outside the link window
      var match = kind === 'HIT'
        ? (r.kind === 'ANTI-AIR' || r.kind === 'PUNISH')
        : r.kind === kind;
      if (match) { r.linked = true; return; }
    }
  };

  App.prototype.demoThrowScore = function (stats) {
    return 'R1  ' + this.demo.firstThrows + ' throws landed' +
      '   ·   R2  ' + (stats.p1Throws - this.demo.firstThrows) +
      ' landed, ' + (stats.p2Techs - this.demo.techBaseline) + ' escaped';
  };

  App.prototype.onRoundEnd = function () {
    // Train the Reactive Echo Ghost from this round's recorded habits.
    if (this.recorder && this.recorder.totalFrames > 0) {
      this.echoProfile = EchoAI.analyzeHabits(this.recorder);
      this.echoDisplay = EchoAI.profileToDisplay(this.echoProfile);
      // v10: record this round's profile so the match-end adaptation
      // breakdown can show the shift across rounds.
      this.roundProfiles.push(this.echoProfile);
      // v11: the next opponent's level is min(3, round just ended); the
      // card's displayed counter odds must come from that active level.
      this.echoLevel = Math.min(3, this.match.round);
      this.updateEchoCard();
      this.updateHabitLock();
      var title = document.getElementById('echo-card-title');
      if (title) title.textContent = 'ECHO ADAPTING FOR ROUND ' + (this.match.round + 1);
      // Auto-show the card on round end so judges see the adaptation.
      this.setEchoCardVisible(true);
    }
    this.appState = 'transition';
    this.transitionTimer = 150;
    var lastRound = this.match.round >= 3 || this.match.phase === 'matchEnd';
    if (lastRound) {
      this.transitionTimer = 120;
      this.renderer.setBanner('ROUND ' + this.match.round + ' END', this.echoDisplay, 120);
    } else {
      this.renderer.setBanner('ECHO ADAPTING...', this.echoDisplay, 150);
    }
  };

  App.prototype.advanceRound = function () {
    if (!this.match) { this.showMenu(); return; }
    if (this.match.phase === 'matchEnd' || this.match.round >= 3) {
      this.onMatchEnd();
      return;
    }
    if (this.mode === 'training') {
      this.match.nextRound();
      this.appState = 'playing';
      this.snap = this.match.snapshot();
      this.announce('Round ' + this.match.round + '. Training reset.');
      return;
    }
    // arcade / demo: next round is against the Echo trained on the last round
    this.setEchoCardVisible(false);
    var title = document.getElementById('echo-card-title');
    if (title) title.textContent = 'HOW ECHO LEARNED YOU';
    var nextRound = this.match.round + 1;
    this.match.nextRound();
    var level = Math.min(3, nextRound - 1);
    this.echoLevel = this.echoProfile ? level : 1;
    if (this.echoProfile) {
      this.ai = new EchoAI.EchoGhost(this.echoProfile, { level: level, seed: 4242 + nextRound * 101 });
    } else {
      this.ai = new EchoAI.SparringAI(777 + nextRound);
    }
    this.recorder = new Engine.RoundRecorder(1);
    this.renderer.setArena(nextRound - 1);
    this.renderer.echoProfileText = this.echoDisplay;
    // v14: clear Round 1 emerging-habit indicator and control hints now that
    // the Echo Ghost is active (Round 2+).
    this.emergingHabitText = '';
    this.emergingHabitTimer = 0;
    this.renderer.emergingHabitText = '';
    this.currentHint = '';
    this.hintTimer = 0;
    this.renderer.controlHintText = '';
    this.updateHabitLock();
    if (this.mode === 'demo') {
      // Keep the measured habit lock. Use the second line to explain the
      // tactic while it happens, including when a counter misses.
      if (nextRound === 2) {
        this.demo.firstThrows = this.match.stats.p1Throws;
        this.demo.techBaseline = this.match.stats.p2Techs;
        this.renderer.echoProfileText = this.demoThrowScore(this.match.stats);
      } else {
        this.demo.throwScore = this.demoThrowScore(this.match.stats);
        this.renderer.echoProfileText = 'Blue switches to strikes from farther out.';
      }
    }
    var arenaName = this.renderer.arena().name;
    var intro = this.mode === 'demo' && nextRound === 2
      ? 'Watch Echo try to break the same throws.'
      : arenaName + (this.echoProfile ? ': Echo Ghost' : '');
    this.renderer.setBanner('ROUND ' + nextRound, intro, 110);
    this.announce('Round ' + nextRound + ' on ' + arenaName + '.');
    this.appState = 'playing';
    this.snap = this.match.snapshot();
    if (EchoAudio) EchoAudio.bell();
  };

  App.prototype.onMatchEnd = function () {
    this.appState = 'matchEnd';
    // v11: append the FINAL round's profile separately. The profile that
    // trained the last opponent (this.echoProfile) is left untouched; the
    // final round's own recorded habits join roundProfiles so the adaptation
    // shift shows every round (R1 -> R2 -> R3), not only R1 and R2.
    if (this.recorder && this.recorder.totalFrames > 0 &&
        this.roundProfiles.length < this.match.round) {
      this.roundProfiles.push(EchoAI.analyzeHabits(this.recorder));
    }
    // v10.1: the floating Echo Card stays hidden while the match-end overlay
    // is open (syncEchoCardDom runs after the overlay opens below) so it can
    // never obscure the Post-Match Adaptation Breakdown card's first line.
    // v7: populate the Post-Match Habit & Counter Breakdown card.
    this.updatePostMatchCard();
    // v10: populate the Post-Match Adaptation Breakdown card + counter-habit
    // drill preset from the measured stats and per-round profiles.
    // v11: linked habits only, so "exploited" is reserved for counters that
    // actually connected (hit, block, tech or parry).
    var msnap = this.match.snapshot();
    var breakdown = EchoAI.adaptationBreakdown(
      msnap.stats,
      this.echoProfile,
      this.roundProfiles,
      msnap.wins,
      msnap.matchWinner,
      this.exploitedHabits()
    );
    this.adaptationLines = breakdown.lines;
    if (this.mode === 'demo' && this.demo.throwScore && breakdown.drill) {
      this.adaptationLines[3] = this.demo.throwScore;
    }
    this.counterDrill = breakdown.drill;
    this.updateAdaptationCard();
    var w = this.match.matchWinner;
    var text = w === 1 ? (this.mode === 'demo' ? 'BLUE WINS' : 'YOU WIN') : (w === 2 ? (this.mode === 'demo' ? 'ECHO WINS' : 'ECHO GHOST WINS') : 'DRAW');
    this.renderer.setBanner(text, this.echoDisplay, 100000);
    var spoken = w === 1 ? (this.mode === 'demo' ? 'Blue wins the match.' : 'You win the match.') :
      (w === 2 ? 'The Echo ghost wins the match.' : 'The match is a draw.');
    this.announce('Match over. ' + spoken + ' Final score ' + this.match.wins[1] + ' to ' + this.match.wins[2] + '.');
    if (this.ui.overlay) {
      this.ui.overlay.classList.remove('hidden');
      this.ui.overlay.scrollTop = 0;
      if (this.ui.overlayTitle) this.ui.overlayTitle.textContent = text;
      // v11: the sub line keeps only the final score; the profile display
      // and result it used to repeat are already on the title and cards.
      if (this.ui.overlaySub) this.ui.overlaySub.textContent =
        'Final: ' + this.match.wins[1] + ' - ' + this.match.wins[2];
    }
    // v10.1: overlay is open now; force the floating Echo Card hidden so it
    // cannot overlap the Adaptation Breakdown card.
    this.syncEchoCardDom();
  };

  // ------------------------------------------------------------- training
  App.prototype.updateFrameData = function () {
    var s = this.snap;
    if (!s) return;
    function describe(f, label) {
      var lines = [label + '  state=' + f.state + ' hp=' + f.health + ' meter=' + f.meter];
      if (f.state === Engine.STATE.ATTACK && f.move) {
        var m = Engine.MOVES[f.move];
        var phase = f.moveFrame < m.startup ? 'startup' :
          (f.moveFrame < m.startup + m.active ? 'ACTIVE' : 'recovery');
        lines.push('  ' + f.move + ' f' + f.moveFrame + ' [' + phase + '] ' +
          m.startup + '/' + m.active + '/' + m.recovery +
          ' dmg=' + m.damage + ' reach=' + m.reach);
        if (f.move === 'throw') {
          lines.push('  on-block n/a (unblockable command grab)');
          // P1-4: advertise the TRUE effective reach and tech timing.
          lines.push('  tech 6f post-grab; reach ~60px effective');
        } else {
          // P1-1 fix: true on-block advantage = defender blockstun minus the
          // attacker's remaining full move (startup + active + recovery).
          // Light shows -2f and Heavy shows -8f at their first active frame.
          var onBlock = m.blockstun - (m.startup + m.active + m.recovery - f.moveFrame);
          lines.push('  on-block ' + (onBlock >= 0 ? '+' : '') + onBlock + 'f (neg = punishable)');
          if (f.move === 'special') {
            // P1-4: the lunge drift extends the nominal 78px box reach.
            lines.push('  lunge: effective reach ~95px');
          }
        }
      } else if (f.state === Engine.STATE.HITSTUN || f.state === Engine.STATE.BLOCKSTUN) {
        lines.push('  stun ' + f.stateFrame + 'f');
      } else if (f.state === Engine.STATE.DASH) {
        // P1-5: show the live parry-active timing (a strike's startup eats
        // into the 8-frame parry stance, so dash late and it is too late).
        lines.push(f.parryActive ?
          '  parry ACTIVE (first ' + Engine.PARRY_WINDOW + ' dash frames)' :
          '  dash (parry window spent)');
      }
      lines.push('  x=' + f.x.toFixed(1) + ' y=' + f.y.toFixed(1) +
        ' dist=' + Math.abs(s.p1.x - s.p2.x).toFixed(1));
      return lines;
    }
    this.frameDataLines = describe(s.p1, 'P1').concat(describe(s.p2, 'P2'));
    this.renderer.frameData = this.frameDataLines;
  };

  // ------------------------------------------------------------- replay / restart
  // Replay button behavior per mode:
  //   training: slow-mo replay of recent frames (original behavior)
  //   arcade/demo: clean restart of the current bout
  App.prototype.handleReplayButton = function () {
    if (this.mode === 'menu' || !this.match) return;
    if (EchoAudio) EchoAudio.click();
    if (this.paused) { this.resume(); return; }
    if (this.mode === 'training') {
      if (this.appState === 'replay') {
        this.stopReplay();
      } else {
        this.startReplay();
      }
    } else {
      // arcade / demo / gauntlet: restart the current bout cleanly
      this.restart();
    }
  };

  App.prototype.startReplay = function () {
    if (this.mode !== 'training' || this.replayBuffer.length < 10) return;
    this.appState = 'replay';
    this.replayIndex = Math.max(0, this.replayBuffer.length - 240);
    this.replayTimer = 0;
    var replaySub = this.isTouchMode() ? '0.25x, tap Replay to exit' : '0.25x, any key to exit';
    this.renderer.setBanner('SLOW-MO REPLAY', replaySub, 100000);
  };

  App.prototype.stepReplay = function () {
    // play back recorded snapshots at 0.25x (15 snapshots/sec)
    this.replayTimer++;
    if (this.replayTimer % 4 === 0) {
      this.replayIndex++;
      if (this.replayIndex >= this.replayBuffer.length) {
        this.stopReplay();
        return;
      }
    }
    this.snap = this.replayBuffer[this.replayIndex];
  };

  App.prototype.stopReplay = function () {
    this.appState = 'playing';
    this.renderer.banner = null;
    this.snap = this.match.snapshot();
  };

  // ------------------------------------------------------------------ loop
  App.prototype.frame = function (now) {
    if (!this.lastTime) this.lastTime = now;
    var dt = Math.min(120, now - this.lastTime);
    this.lastTime = now;

    // v20: poll gamepad once per frame before the paused guard so system
    // buttons (Start=pause, Select=rematch) work even while paused.
    this.input.pollGamepad();
    this.handleGamepadSystem();

    if (!this.manual && !this.paused) {
      this.accumulator += dt;
      var guard = 0;
      while (this.accumulator >= FRAME_MS && guard < 8) {
        this.stepSimulation();
        this.accumulator -= FRAME_MS;
        guard++;
      }
      if (guard >= 8) this.accumulator = 0;
    }

    if (this.snap || this.mode === 'menu') {
      this.renderer.draw(this.snap, 1);
    } else {
      this.renderer.draw(null, 1);
    }
    if (global.requestAnimationFrame) global.requestAnimationFrame(this._boundFrame);
  };

  // v20: consume edge-triggered gamepad system buttons polled by frame().
  // Start (button 9) toggles pause during a match; Select (button 8) triggers
  // a rematch only on the match-end screen so it never interferes with
  // active combat. Both mirror their keyboard equivalents (P/Escape, R).
  App.prototype.handleGamepadSystem = function () {
    if (this.input.justPressed.__pause) {
      this.input.justPressed.__pause = false;
      if (this.mode !== 'menu' && this.match) this.togglePause();
    }
    if (this.input.justPressed.__rematch) {
      this.input.justPressed.__rematch = false;
      if (this.mode !== 'menu' && this.match && this.appState === 'matchEnd') {
        this.handleReplayButton();
      }
    }
  };

  // ------------------------------------------------------------- test hooks
  App.prototype.installTestHooks = function () {
    var self = this;
    global.__ECHO_BOUT__ = {
      errors: errors,
      getMode: function () { return self.mode; },
      getAppState: function () { return self.appState; },
      getSnapshot: function () { return self.snap; },
      getEchoDisplay: function () { return self.echoDisplay; },
      getProfile: function () { return self.echoProfile; },
      getEchoCardLines: function () { return self.echoCardLines; },
      isEchoCardVisible: function () { return self.echoCardVisible; },
      setEchoCardVisible: function (v) { self.setEchoCardVisible(v); },
      // v7: post-match breakdown + share hooks
      getPostMatchLines: function () { return self.postMatchLines; },
      getMatchSeed: function () { return self.matchSeed; },
      // v10: adaptation breakdown + counter-habit drill hooks
      getAdaptationLines: function () { return self.adaptationLines; },
      getCounterDrill: function () { return self.counterDrill; },
      getRoundProfiles: function () { return self.roundProfiles.slice(); },
      isDrillActive: function () { return self.drillActive; },
      startCounterDrill: function () { self.startCounterDrill(); },
      // v11: truthful reads + scored drill hooks
      getEchoLevel: function () { return self.echoLevel; },
      getReadLog: function () { return self.readLog.slice(); },
      getExploitedHabits: function () { return self.exploitedHabits(); },
      getDrillState: function () {
        var t = self.drillTracker;
        return {
          active: self.drillActive,
          scored: t ? t.scored : 0,
          needed: t ? t.needed : 0,
          complete: t ? t.complete : false,
          progress: t ? t.progressText() : '',
          habit: t ? t.habit : '',
          goal: self.renderer.drillGoal ? self.renderer.drillGoal.goal : '',
          title: self.renderer.drillGoal ? self.renderer.drillGoal.title : ''
        };
      },
      // v11: force-start a drill from an arbitrary profile (browser tests).
      debugStartDrill: function (profile) {
        self.counterDrill = EchoAI.counterHabitDrill(profile);
        self.startCounterDrill();
      },
      // v11: recorder telemetry (accepted moves only) for browser tests.
      getRecorderSummary: function () {
        if (!self.recorder) return null;
        var specials = 0;
        for (var i = 0; i < self.recorder.attacks.length; i++) {
          if (self.recorder.attacks[i].move === 'special') specials++;
        }
        return {
          totalFrames: self.recorder.totalFrames,
          attacks: self.recorder.attacks.length,
          specials: specials,
          jumps: self.recorder.jumps,
          dashes: self.recorder.dashes,
          blocks: self.recorder.blocks
        };
      },
      // v11: show the match-end overlay with arbitrary content (layout tests).
      debugShowOverlay: function (title, sub) {
        if (self.ui.overlay) self.ui.overlay.classList.remove('hidden');
        if (self.ui.overlayTitle) self.ui.overlayTitle.textContent = title || 'RESULT';
        if (self.ui.overlaySub) self.ui.overlaySub.textContent = sub || '';
      },
      debugSetBanner: function (text, sub, frames) { self.renderer.setBanner(text, sub, frames); },
      // v9: ECHO READ! hooks
      getEchoReads: function () {
        return self.match ? self.match.stats.echoReads : 0;
      },
      getHabitLockText: function () { return self.habitLockText; },
      // v14 P0-1/P0-2: emerging habit + control hint hooks
      getEmergingHabitText: function () { return self.emergingHabitText; },
      getCurrentHint: function () { return self.currentHint; },
      getRound1Hints: function () { return self.getActiveRound1Hints().slice(); },
      getEchoReadState: function () {
        if (!self.match) return null;
        return {
          cooldown: self.match.echoReadCooldown,
          flashFrames: self.match.echoReadFlashFrames,
          kind: self.match.echoReadKind,
          reads: self.match.stats.echoReads
        };
      },
      buildShareSummary: function () { return self.buildShareSummary(); },
      copyShareSummary: function () { self.copyShareSummary(); },
      updatePostMatchCard: function () { self.updatePostMatchCard(); },
      getFrameData: function () { return self.frameDataLines; },
      isManual: function () { return self.manual; },
      setManual: function (v) { self.manual = !!v; },
      isPaused: function () { return self.paused; },
      setMode: function (m) {
        if (m === 'arcade') self.startArcade();
        else if (m === 'training') self.startTraining();
        else if (m === 'demo') self.startDemo();
        else if (m === 'gauntlet') self.startGauntlet();
        else self.showMenu();
      },
      // v8: gauntlet hooks
      getGauntletStage: function () { return self.gauntletStage; },
      getGauntletResults: function () { return self.gauntletResults.slice(); },
      getGauntletHabits: function () { return self.gauntletHabits; },
      getGauntletSummaryLines: function () { return self.gauntletSummaryLines; },
      getGauntletBestRecord: function () { return self.gauntletBestRecord; },
      getGauntletTotalRoundsWon: function () { return self.gauntletTotalRoundsWon; },
      getGauntletBestCombo: function () { return self.gauntletBestCombo; },
      startGauntlet: function () { self.startGauntlet(); },
      startGauntletStage: function (n) { self.startGauntletStage(n); },
      // Deterministic stepping for headless tests.
      stepFrames: function (n, p1Input) {
        for (var i = 0; i < n; i++) {
          if (p1Input) {
            // inject scripted P1 input for deterministic combat tests
            self.injectedInput = p1Input;
          }
          self.stepSimulation();
        }
        return self.snap;
      },
      setInjectedInput: function (fn) { self.injectedInput = fn; },
      pressAction: function (action, down) {
        if (down) {
          if (!self.input.held[action]) self.input.justPressed[action] = true;
          self.input.held[action] = true;
        } else {
          self.input.held[action] = false;
        }
      },
      startReplay: function () { self.startReplay(); },
      stopReplay: function () { self.stopReplay(); },
      handleReplayButton: function () { self.handleReplayButton(); },
      pause: function () { self.pause(); },
      resume: function () { self.resume(); },
      togglePause: function () { self.togglePause(); },
      restart: function () { self.restart(); },
      renderOnce: function () { self.renderer.resize(); self.renderer.draw(self.snap, 1); },
      getReplayState: function () { return { state: self.appState, index: self.replayIndex, length: self.replayBuffer.length }; },
      getRendererInfo: function () {
        return {
          arena: self.renderer.arena().name,
          showBoxes: self.renderer.showBoxes,
          echoText: self.renderer.echoProfileText,
          banner: self.renderer.banner ? self.renderer.banner.text : null,
          bannerFrames: self.renderer.banner ? self.renderer.banner.frames : 0,
          reducedMotion: self.renderer.reducedMotion,
          shakeFrames: self.renderer.shakeFrames
        };
      },
      getSrStatus: function () {
        var el = document.getElementById('sr-status');
        return el ? el.textContent : null;
      },
      addShake: function (frames, intensity) { self.renderer.addShake(frames, intensity); },
      // Attract mode hooks (headless verification of the live menu skirmish).
      getAttractInfo: function () {
        return {
          active: self.attractActive,
          frame: self.attractMatch ? self.attractMatch.frame : 0,
          phase: self.attractMatch ? self.attractMatch.phase : null,
          round: self.attractMatch ? self.attractMatch.round : 0
        };
      },
      stepAttract: function (n) { self.stepAttract(n); return self.snap; },
      // Deterministic state injection for headless combat verification.
      debugSetPositions: function (x1, x2) {
        if (!self.match) return;
        self.match.p1.x = x1; self.match.p1.vx = 0;
        self.match.p2.x = x2; self.match.p2.vx = 0;
      },
      debugSetMeter: function (id, value) {
        if (!self.match) return;
        var f = id === 1 ? self.match.p1 : self.match.p2;
        f.meter = Math.max(0, Math.min(Engine.METER_MAX, value));
      },
      getOverflow: function () {
        var de = document.documentElement;
        return {
          scrollWidth: Math.max(de.scrollWidth, document.body ? document.body.scrollWidth : 0),
          innerWidth: global.innerWidth,
          overflowX: Math.max(de.scrollWidth, document.body ? document.body.scrollWidth : 0) > global.innerWidth
        };
      }
    };
  };

  // Inject scripted input support into currentInputs (used by stepFrames hook).
  var originalCurrentInputs = App.prototype.currentInputs;
  App.prototype.currentInputs = function () {
    if (this.injectedInput) {
      var p1 = typeof this.injectedInput === 'function'
        ? this.injectedInput(this.match.p1, this.match.p2, this.match.roundFrame)
        : this.injectedInput;
      var p2 = this.ai ? this.ai.step(this.match.p2, this.match.p1) : EchoAI.blankInput();
      return [p1, p2];
    }
    return originalCurrentInputs.call(this);
  };

  // ------------------------------------------------------------------ boot
  function boot() {
    var canvas = document.getElementById('game');
    var ui = {
      menu: document.getElementById('menu'),
      hud: document.getElementById('hud'),
      overlay: document.getElementById('overlay'),
      overlayTitle: document.getElementById('overlay-title'),
      overlaySub: document.getElementById('overlay-sub'),
      pauseOverlay: document.getElementById('pause-overlay'),
      touchControls: document.getElementById('touch-controls')
    };
    var app = new App(canvas, ui);
    app.installTestHooks();
    // v11: cold-start label sync so the Hitboxes button reads OFF (hitboxes
    // start off) instead of the stale hardcoded ON.
    app.syncBoxesButton();

    // Multi-touch virtual controls (visible only on coarse-pointer/narrow
    // viewports via CSS media query; hidden on menu screens by app state).
    if (ui.touchControls) app.input.attachTouch(ui.touchControls);

    // Initialize audio on first user gesture (browser autoplay policy).
    var audioInit = function () {
      if (EchoAudio) EchoAudio.init();
      global.removeEventListener('keydown', audioInit);
      global.removeEventListener('pointerdown', audioInit);
    };
    global.addEventListener('keydown', audioInit);
    global.addEventListener('pointerdown', audioInit);

    // UI wiring
    var byId = function (id) { return document.getElementById(id); };
    var on = function (id, fn) { var el = byId(id); if (el) el.addEventListener('click', fn); };

    // v12: touch row activation. The CSS media queries handle coarse pointers
    // (pointer: coarse) and narrow portrait screens (max-width 820px AND
    // min-height 500px). This JS catches what they miss: hybrid devices
    // (touchscreen laptops whose primary pointer is fine) and explicit user
    // taps. It adds .touch-on to #app so the dedicated touch row layout
    // applies (mirroring the media-query rules in styles.css). Desktop
    // short-landscape iframes (640x360, 960x540) with a fine pointer and no
    // touch ever get .touch-on, so the canvas keeps its FULL height.
    var appEl = byId('app');
    var activateTouchRow = function () {
      if (appEl && !appEl.classList.contains('touch-on')) {
        appEl.classList.add('touch-on');
        app.renderer.resize();
      }
    };
    try {
      if (global.navigator &&
          (global.navigator.maxTouchPoints > 0 || 'ontouchstart' in global)) {
        activateTouchRow();
      }
    } catch (e) { /* navigator unavailable: skip detection */ }
    global.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'touch') activateTouchRow();
    }, { passive: true });

    on('btn-arcade', function () { if (EchoAudio) EchoAudio.click(); app.startArcade(); });
    on('btn-gauntlet', function () { if (EchoAudio) EchoAudio.click(); app.startGauntlet(); });
    on('btn-training', function () { if (EchoAudio) EchoAudio.click(); app.startTraining(); });
    on('btn-demo', function () { if (EchoAudio) EchoAudio.click(); app.startDemo(); });
    on('btn-menu', function () { if (EchoAudio) EchoAudio.click(); app.showMenu(); });
    on('btn-menu2', function () { if (EchoAudio) EchoAudio.click(); app.showMenu(); });
    on('btn-rematch', function () {
      if (EchoAudio) EchoAudio.click();
      if (app.mode === 'arcade') app.startArcade();
      else if (app.mode === 'training') app.startTraining();
      else if (app.mode === 'demo') app.startDemo();
      else if (app.mode === 'gauntlet') app.startGauntlet();
    });
    on('btn-boxes', function () {
      app.renderer.showBoxes = !app.renderer.showBoxes;
      app.syncBoxesButton();
      if (EchoAudio) EchoAudio.click();
    });
    on('btn-replay', function () { app.handleReplayButton(); });
    on('btn-pause', function () { app.togglePause(); });
    on('btn-resume', function () { app.resume(); });
    on('btn-restart', function () { app.restart(); });
    on('btn-pause-menu', function () { if (EchoAudio) EchoAudio.click(); app.showMenu(); });
    on('btn-mute', function () {
      if (EchoAudio) {
        var m = EchoAudio.toggleMute();
        var b = byId('btn-mute');
        if (b) {
          b.textContent = 'Sound: ' + (m ? 'OFF' : 'ON');
          b.setAttribute('aria-pressed', String(m));
        }
        app.announce(m ? 'Sound off.' : 'Sound on.');
      }
    });
    on('btn-onebutton', function () {
      app.input.oneButton = !app.input.oneButton;
      var b = byId('btn-onebutton');
      if (b) {
        b.textContent = '1-Button Mode: ' + (app.input.oneButton ? 'ON' : 'OFF');
        b.setAttribute('aria-pressed', String(app.input.oneButton));
      }
      // v11: reveal the clearly marked 1-button touch control while the mode
      // is on (CSS keys off the .one-on class on #touch-controls).
      var tc = byId('touch-controls');
      if (tc) tc.classList.toggle('one-on', app.input.oneButton);
      if (app.mode === 'arcade' && app.appState === 'playing' && !app.echoProfile && app.match && app.match.round === 1 && app.isTouchMode()) {
        app.hintTimer = 0;
        app.currentHint = app.getActiveRound1Hints()[0];
        app.renderer.controlHintText = app.currentHint;
      }
      if (EchoAudio) EchoAudio.click();
    });
    // v11: Retry Drill relaunches the running counter-habit drill preset.
    on('btn-drill-retry', function () {
      if (EchoAudio) EchoAudio.click();
      app.startCounterDrill();
    });
    // v11: fullscreen toggle with vendor fallback; the renderer resizes on
    // fullscreenchange so the canvas buffer always matches the new box.
    on('btn-fullscreen', function () {
      var el = byId('app') || document.documentElement;
      var fsEl = document.fullscreenElement || document.webkitFullscreenElement;
      if (fsEl) {
        var exit = document.exitFullscreen || document.webkitExitFullscreen;
        if (exit) exit.call(document);
      } else {
        var req = el.requestFullscreen || el.webkitRequestFullscreen;
        if (req) {
          try { var p = req.call(el); if (p && p.catch) p.catch(function () {}); } catch (e) { /* denied */ }
        }
      }
      if (EchoAudio) EchoAudio.click();
    });
    document.addEventListener('fullscreenchange', function () { app.renderer.resize(); });
    document.addEventListener('webkitfullscreenchange', function () { app.renderer.resize(); });
    on('btn-echo-card', function () {
      app.setEchoCardVisible(!app.echoCardVisible);
      if (EchoAudio) EchoAudio.click();
    });
    on('btn-copy-share', function () {
      app.copyShareSummary();
      if (EchoAudio) EchoAudio.click();
    });
    on('btn-train-counter', function () { app.startCounterDrill(); });

    global.addEventListener('keydown', function (e) {
      if (e.code === 'Escape') {
        if (app.paused) { app.resume(); }
        else if (app.mode !== 'menu') { app.showMenu(); }
      }
      if (e.code === 'KeyP' && app.mode !== 'menu') {
        e.preventDefault();
        app.togglePause();
      }
      if (e.code === 'KeyR' && app.mode !== 'menu') {
        e.preventDefault();
        app.handleReplayButton();
      }
      if (e.code === 'KeyM') {
        if (EchoAudio) {
          var m = EchoAudio.toggleMute();
          var b = byId('btn-mute');
          if (b) {
            b.textContent = 'Sound: ' + (m ? 'OFF' : 'ON');
            b.setAttribute('aria-pressed', String(m));
          }
          app.announce(m ? 'Sound off.' : 'Sound on.');
        }
      }
      if (e.code === 'KeyB' && app.mode === 'training') {
        app.renderer.showBoxes = !app.renderer.showBoxes;
        app.syncBoxesButton();
      }
      if (app.appState === 'replay' && e.code !== 'KeyR') app.stopReplay();
    });

    // prefers-reduced-motion: suppress screen shake and thin out hit-spark
    // particles. Renderer-only accommodation; the deterministic simulation
    // (physics, hitboxes, hitstop, RNG) is never affected. v7: the flag also
    // propagates to the active Match so KO slow-mo is bypassed (round ends
    // immediately at full speed instead of the 18-frame slow-mo finish).
    if (global.matchMedia) {
      var motionQuery = global.matchMedia('(prefers-reduced-motion: reduce)');
      var applyMotionPref = function () {
        app.renderer.setReducedMotion(motionQuery.matches);
        // v7: propagate to active matches so KO slow-mo is bypassed.
        if (app.match) app.match.reducedMotion = motionQuery.matches;
        if (app.attractMatch) app.attractMatch.reducedMotion = motionQuery.matches;
      };
      applyMotionPref();
      if (motionQuery.addEventListener) motionQuery.addEventListener('change', applyMotionPref);
      else if (motionQuery.addListener) motionQuery.addListener(applyMotionPref);
    }

    app.start();
    global.__ECHO_BOUT_APP__ = app;
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', boot);
    } else {
      boot();
    }
  }
})(typeof self !== 'undefined' ? self : this);
