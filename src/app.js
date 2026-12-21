/*
 * Echo Bout — app.js
 * Browser bootstrap: input (keyboard + HTML5 Gamepad API + 1-button accessible
 * mode), fixed-timestep 60 Hz loop, mode director (Echo Arcade / Training Lab /
 * Guided Judge Demo), Echo training between rounds, slow-mo replay.
 * Simulation itself lives in engine.js / echo_ai.js (DOM-free, deterministic).
 */
(function (global) {
  'use strict';

  var Engine = global.EchoEngine;
  var EchoAI = global.EchoAI;
  var EchoRenderer = global.EchoRenderer;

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
    KeyL: 'dash', KeyC: 'dash'
  };
  var ONE_BUTTON_KEYS = { Space: true, KeyJ: true, KeyZ: true, Enter: true };

  function InputManager() {
    this.held = {};        // action -> bool (directions may be held)
    this.justPressed = {}; // action -> bool (buttons, edge-triggered)
    this.oneButton = false;
    this.padPrev = {};
    this.enabled = true;
  }

  InputManager.prototype.attach = function (target) {
    var self = this;
    target.addEventListener('keydown', function (e) {
      if (e.repeat) { if (KEY_MAP[e.code]) e.preventDefault(); return; }
      if (KEY_MAP[e.code]) {
        e.preventDefault();
        var action = KEY_MAP[e.code];
        if (!self.held[action]) self.justPressed[action] = true;
        self.held[action] = true;
      } else if (self.oneButton && ONE_BUTTON_KEYS[e.code]) {
        e.preventDefault();
        if (!self.held.__one) self.justPressed.__one = true;
        self.held.__one = true;
      }
    });
    target.addEventListener('keyup', function (e) {
      if (KEY_MAP[e.code]) {
        self.held[KEY_MAP[e.code]] = false;
      } else if (ONE_BUTTON_KEYS[e.code]) {
        self.held.__one = false;
      }
    });
    target.addEventListener('blur', function () {
      self.held = {}; self.justPressed = {};
    });
  };

  // Poll HTML5 Gamepad API. Standard mapping:
  // dpad 12-15 / axis 0 -> directions, 0 (A) -> light, 1 (B) -> heavy,
  // 2 (X) -> dash/parry, 3 (Y) -> jump. In 1-button mode A is the one button.
  InputManager.prototype.pollGamepad = function () {
    if (!global.navigator || !navigator.getGamepads) return;
    var pads = navigator.getGamepads();
    for (var i = 0; i < pads.length; i++) {
      var pad = pads[i];
      if (!pad || !pad.connected) continue;
      var b = pad.buttons;
      var ax = pad.axes[0] || 0;
      var ay = pad.axes[1] || 0;
      var set = function (action, down) {
        if (down && !self.padPrev[action]) self.justPressed[action] = true;
        if (down) self.held[action] = true;
        else if (self.padPrev[action]) self.held[action] = false;
        self.padPrev[action] = down;
      };
      var self = this;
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
      }
    }
  };

  // Build this frame's input object; clears edge-triggered buttons.
  InputManager.prototype.consume = function () {
    var input = {
      left: !!this.held.left, right: !!this.held.right,
      up: !!this.held.up, down: !!this.held.down,
      light: false, heavy: false, dash: false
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
    this.mode = 'menu';          // menu | arcade | training | demo
    this.appState = 'menu';      // menu | playing | transition | matchEnd | replay
    this.match = null;
    this.ai = null;              // opponent controller for P2
    this.recorder = null;
    this.echoProfile = null;
    this.echoDisplay = '';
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
    this._boundFrame = this.frame.bind(this);
  }

  App.prototype.start = function () {
    var self = this;
    global.addEventListener('resize', function () { self.renderer.resize(); });
    this.renderer.resize();
    if (global.requestAnimationFrame) global.requestAnimationFrame(this._boundFrame);
    this.showMenu();
    // Service worker + web app manifest: progressive offline/PWA support.
    // Injected only over http(s) — Chrome blocks manifest fetches on file://.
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

  // ------------------------------------------------------------- mode setup
  App.prototype.showMenu = function () {
    this.mode = 'menu';
    this.appState = 'menu';
    this.match = null;
    this.snap = null;
    if (this.ui.menu) this.ui.menu.classList.remove('hidden');
    if (this.ui.hud) this.ui.hud.classList.add('hidden');
    if (this.ui.overlay) this.ui.overlay.classList.add('hidden');
  };

  App.prototype.startArcade = function () {
    this.mode = 'arcade';
    this.appState = 'playing';
    this.match = new Engine.Match({ roundsToWin: 99, seed: 1000 });
    this.ai = new EchoAI.SparringAI(777);
    this.recorder = new Engine.RoundRecorder(1);
    this.echoProfile = null;
    this.echoDisplay = '';
    this.renderer.mode = 'arcade';
    this.renderer.setArena(0);
    this.renderer.echoProfileText = '';
    this.renderer.setBanner('ROUND 1', 'Sunlit Courtyard — Sparring', 110);
    this.hideMenu();
    this.snap = this.match.snapshot();
  };

  App.prototype.startTraining = function () {
    this.mode = 'training';
    this.appState = 'playing';
    this.match = new Engine.Match({ roundsToWin: 99, seed: 2000 });
    this.ai = new EchoAI.SparringAI(31337);
    this.renderer.mode = 'training';
    this.renderer.showBoxes = true;
    this.renderer.setArena(1);
    this.renderer.echoProfileText = '';
    this.renderer.setBanner('TRAINING LAB', 'Hitboxes ON · R = slow-mo replay', 110);
    this.replayBuffer = [];
    this.hideMenu();
    this.snap = this.match.snapshot();
  };

  App.prototype.startDemo = function () {
    this.mode = 'demo';
    this.appState = 'playing';
    this.match = new Engine.Match({ roundsToWin: 99, seed: 20260214 });
    this.demo = new EchoAI.GuidedDemo(20260214);
    this.ai = new EchoAI.SparringAI(777);
    this.recorder = new Engine.RoundRecorder(1);
    this.echoProfile = null;
    this.echoDisplay = '';
    this.renderer.mode = 'arcade';
    this.renderer.setArena(0);
    this.renderer.setBanner('GUIDED DEMO', 'Deterministic AI vs Echo exhibition', 110);
    this.hideMenu();
    this.snap = this.match.snapshot();
  };

  App.prototype.hideMenu = function () {
    if (this.ui.menu) this.ui.menu.classList.add('hidden');
    if (this.ui.hud) this.ui.hud.classList.remove('hidden');
    if (this.ui.overlay) this.ui.overlay.classList.add('hidden');
  };

  // ------------------------------------------------------------- simulation
  App.prototype.currentInputs = function () {
    this.input.pollGamepad();
    var p1 = this.input.consume();
    var p2;
    if (this.mode === 'demo' && this.demo) {
      p1 = this.demo.playerInput(this.match.p1, this.match.p2, this.match.roundFrame);
      p2 = this.ai.step(this.match.p2, this.match.p1);
    } else if (this.ai) {
      p2 = this.ai.step(this.match.p2, this.match.p1);
    } else {
      p2 = EchoAI.blankInput();
    }
    return [p1, p2];
  };

  App.prototype.stepSimulation = function () {
    if (!this.match || this.appState === 'menu' || this.paused) return;

    if (this.appState === 'replay') {
      this.stepReplay();
      return;
    }

    if (this.appState === 'transition') {
      this.transitionTimer--;
      // keep simulating the settled round-end scene
      this.match.step(EchoAI.blankInput(), EchoAI.blankInput());
      this.snap = this.match.snapshot();
      if (this.transitionTimer <= 0) this.advanceRound();
      return;
    }

    if (this.appState === 'matchEnd') {
      this.match.step(EchoAI.blankInput(), EchoAI.blankInput());
      this.snap = this.match.snapshot();
      return;
    }

    var inputs = this.currentInputs();
    var prevPhase = this.match.phase;
    this.match.step(inputs[0], inputs[1]);
    this.snap = this.match.snapshot();

    // record the human/scripted player's habits during live fight frames
    if (this.match.phase === 'fight' && this.recorder) {
      this.recorder.record(inputs[0], this.match.p1, this.match.p2);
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

    // round flow (arcade / demo)
    if (this.mode === 'arcade' || this.mode === 'demo') {
      if (prevPhase === 'fight' && this.match.phase === 'roundEnd') {
        this.onRoundEnd();
      } else if (this.match.phase === 'matchEnd' && this.appState === 'playing') {
        this.onMatchEnd();
      }
    }

    // banner triggers from events
    for (var i = 0; i < this.snap.events.length; i++) {
      var ev = this.snap.events[i];
      if (ev.type === 'fight') this.renderer.setBanner('FIGHT', '', 50);
      else if (ev.type === 'ko') this.renderer.setBanner('K.O.', '', 90);
      else if (ev.type === 'parry') this.renderer.setBanner('PARRY!', '', 45);
    }
  };

  App.prototype.onRoundEnd = function () {
    // Train the Reactive Echo Ghost from this round's recorded habits.
    if (this.recorder && this.recorder.totalFrames > 0) {
      this.echoProfile = EchoAI.analyzeHabits(this.recorder);
      this.echoDisplay = EchoAI.profileToDisplay(this.echoProfile);
    }
    this.appState = 'transition';
    this.transitionTimer = 150;
    var lastRound = this.match.round >= 3 || this.match.phase === 'matchEnd';
    if (lastRound) {
      this.transitionTimer = 120;
      this.renderer.setBanner('ROUND ' + this.match.round + ' END', this.echoDisplay, 120);
    } else {
      this.renderer.setBanner('ECHO ADAPTING…', this.echoDisplay, 150);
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
      return;
    }
    // arcade / demo: next round is against the Echo trained on the last round
    var nextRound = this.match.round + 1;
    this.match.nextRound();
    var level = Math.min(3, nextRound - 1);
    if (this.echoProfile) {
      this.ai = new EchoAI.EchoGhost(this.echoProfile, { level: level, seed: 4242 + nextRound * 101 });
    } else {
      this.ai = new EchoAI.SparringAI(777 + nextRound);
    }
    this.recorder = new Engine.RoundRecorder(1);
    this.renderer.setArena(nextRound - 1);
    this.renderer.echoProfileText = this.echoDisplay;
    var arenaName = this.renderer.arena().name;
    this.renderer.setBanner('ROUND ' + nextRound, arenaName + (this.echoProfile ? ' — Echo Ghost' : ''), 110);
    this.appState = 'playing';
    this.snap = this.match.snapshot();
  };

  App.prototype.onMatchEnd = function () {
    this.appState = 'matchEnd';
    var w = this.match.matchWinner;
    var text = w === 1 ? 'YOU WIN' : (w === 2 ? (this.mode === 'demo' ? 'ECHO WINS' : 'ECHO GHOST WINS') : 'DRAW');
    this.renderer.setBanner(text, this.echoDisplay, 100000);
    if (this.ui.overlay) {
      this.ui.overlay.classList.remove('hidden');
      if (this.ui.overlayTitle) this.ui.overlayTitle.textContent = text;
      if (this.ui.overlaySub) this.ui.overlaySub.textContent =
        (this.echoDisplay ? this.echoDisplay + ' — ' : '') + 'Final: ' + this.match.wins[1] + ' – ' + this.match.wins[2];
    }
  };

  // ------------------------------------------------------------- training
  App.prototype.updateFrameData = function () {
    var s = this.snap;
    if (!s) return;
    function describe(f, label) {
      var lines = [label + '  state=' + f.state + ' hp=' + f.health];
      if (f.state === Engine.STATE.ATTACK && f.move) {
        var m = Engine.MOVES[f.move];
        var phase = f.moveFrame < m.startup ? 'startup' :
          (f.moveFrame < m.startup + m.active ? 'ACTIVE' : 'recovery');
        lines.push('  ' + f.move + ' f' + f.moveFrame + ' [' + phase + '] ' +
          m.startup + '/' + m.active + '/' + m.recovery +
          ' dmg=' + m.damage + ' reach=' + m.reach);
        var onBlock = m.startup + m.active - f.moveFrame - m.blockstun;
        lines.push('  on-block ' + (onBlock >= 0 ? '+' : '') + (-onBlock) + 'f (neg = punishable)');
      } else if (f.state === Engine.STATE.HITSTUN || f.state === Engine.STATE.BLOCKSTUN) {
        lines.push('  stun ' + f.stateFrame + 'f');
      }
      lines.push('  x=' + f.x.toFixed(1) + ' y=' + f.y.toFixed(1) +
        ' dist=' + Math.abs(s.p1.x - s.p2.x).toFixed(1));
      return lines;
    }
    this.frameDataLines = describe(s.p1, 'P1').concat(describe(s.p2, 'P2'));
    this.renderer.frameData = this.frameDataLines;
  };

  App.prototype.startReplay = function () {
    if (this.mode !== 'training' || this.replayBuffer.length < 10) return;
    this.appState = 'replay';
    this.replayIndex = Math.max(0, this.replayBuffer.length - 240);
    this.replayTimer = 0;
    this.renderer.setBanner('SLOW-MO REPLAY', '0.25x — any key to exit', 100000);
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
    var self = this;
    if (!this.lastTime) this.lastTime = now;
    var dt = Math.min(120, now - this.lastTime);
    this.lastTime = now;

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

    // global keys: R replay (training), Escape menu, M toggle 1-button
    if (this.input.justPressed && this.input.justPressed.__meta) { /* reserved */ }

    if (this.snap || this.mode === 'menu') {
      this.renderer.draw(this.snap, 1);
    } else {
      this.renderer.draw(null, 1);
    }
    if (global.requestAnimationFrame) global.requestAnimationFrame(this._boundFrame);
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
      getFrameData: function () { return self.frameDataLines; },
      isManual: function () { return self.manual; },
      setManual: function (v) { self.manual = !!v; },
      setMode: function (m) {
        if (m === 'arcade') self.startArcade();
        else if (m === 'training') self.startTraining();
        else if (m === 'demo') self.startDemo();
        else self.showMenu();
      },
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
      renderOnce: function () { self.renderer.resize(); self.renderer.draw(self.snap, 1); },
      getReplayState: function () { return { state: self.appState, index: self.replayIndex, length: self.replayBuffer.length }; },
      getRendererInfo: function () {
        return {
          arena: self.renderer.arena().name,
          showBoxes: self.renderer.showBoxes,
          echoText: self.renderer.echoProfileText,
          banner: self.renderer.banner ? self.renderer.banner.text : null
        };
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
      overlaySub: document.getElementById('overlay-sub')
    };
    var app = new App(canvas, ui);
    app.installTestHooks();

    // UI wiring
    var byId = function (id) { return document.getElementById(id); };
    var on = function (id, fn) { var el = byId(id); if (el) el.addEventListener('click', fn); };
    on('btn-arcade', function () { app.startArcade(); });
    on('btn-training', function () { app.startTraining(); });
    on('btn-demo', function () { app.startDemo(); });
    on('btn-menu', function () { app.showMenu(); });
    on('btn-rematch', function () {
      if (app.mode === 'arcade') app.startArcade();
      else if (app.mode === 'training') app.startTraining();
      else if (app.mode === 'demo') app.startDemo();
    });
    on('btn-boxes', function () {
      app.renderer.showBoxes = !app.renderer.showBoxes;
      var b = byId('btn-boxes');
      if (b) b.textContent = 'Hitboxes: ' + (app.renderer.showBoxes ? 'ON' : 'OFF');
    });
    on('btn-replay', function () { app.startReplay(); });
    on('btn-onebutton', function () {
      app.input.oneButton = !app.input.oneButton;
      var b = byId('btn-onebutton');
      if (b) {
        b.textContent = '1-Button Mode: ' + (app.input.oneButton ? 'ON' : 'OFF');
        b.setAttribute('aria-pressed', String(app.input.oneButton));
      }
    });

    global.addEventListener('keydown', function (e) {
      if (e.code === 'Escape') app.showMenu();
      if (e.code === 'KeyR' && app.mode === 'training') {
        if (app.appState === 'replay') app.stopReplay(); else app.startReplay();
      }
      if (e.code === 'KeyB' && app.mode === 'training') {
        app.renderer.showBoxes = !app.renderer.showBoxes;
      }
      if (app.appState === 'replay') app.stopReplay();
    });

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
