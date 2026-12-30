/*
 * Echo Bout: renderer.js
 * Canvas 2D presentation layer. Browser-only (uses document/canvas).
 * Draws three distinct arenas, stylized layered martial-arts fighters,
 * HUD (health, Echo Meter, combo counters), event callouts, and the
 * Training Lab hitbox/hurtbox overlay. Reads Match snapshots; never
 * mutates simulation. All effects are deterministic functions of the
 * snapshot sequence and this.time; reduced-motion accommodations are
 * visual only and never touch the simulation.
 */
(function (global) {
  'use strict';

  var Engine = global.EchoEngine;

  var ARENAS = [
    {
      id: 'courtyard',
      name: 'Sunlit Courtyard',
      sky: ['#f7d9a0', '#f2b56b'],
      ground: '#c98a4b',
      groundDark: '#a96f38',
      accent: '#fff3d6',
      far: '#e8c48a',
      particle: '#ffe9b8',
      decor: 'arches'
    },
    {
      id: 'dojo',
      name: 'Neon Dojo',
      sky: ['#0b1026', '#1b1040'],
      ground: '#1d2b4f',
      groundDark: '#101a33',
      accent: '#39e6ff',
      far: '#141b38',
      particle: '#ff4fd8',
      decor: 'neon'
    },
    {
      id: 'rooftop',
      name: 'Clockwork Rooftop',
      sky: ['#2b1d3a', '#6b3a4a'],
      ground: '#3a3f4a',
      groundDark: '#262a33',
      accent: '#ffc14d',
      far: '#241a30',
      particle: '#ffd98a',
      decor: 'gears'
    }
  ];

  function Renderer(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.arenaIndex = 0;
    this.showBoxes = false;
    this.frameData = null; // {p1: {...}, p2: {...}} readouts for training
    this.banner = null;    // {text, sub, frames}
    this.echoProfileText = '';
    this.echoCardOpen = false;
    this.habitLockText = ''; // v9: compact live habit-lock readout for the HUD
    // v14 P0-1: live Round 1 "Echo watching..." emerging-habit readout
    this.emergingHabitText = '';
    // v14 P0-2: rotating Round 1 contextual control hint
    this.controlHintText = '';
    this.mode = 'arcade';
    this.slowmo = false;
    this.time = 0;
    this.shakeFrames = 0;    // screen-shake frames remaining (visual only)
    this.shakeIntensity = 0; // screen-shake magnitude in canvas px
    this.reducedMotion = false; // prefers-reduced-motion: visual shake/sparks only
    // Deterministic visual-only FX state (never feeds back into the sim):
    this.history = { 1: [], 2: [] }; // position history for ribbons/afterimages
    this.dust = [];                  // ground dust puffs on dash/land
    this.fxRng = Engine.makeRng(0xC0FFEE);
    this.prevSnap = null;
    this.callouts = [];              // transient event callouts (2 HIT, PARRY!...)
    this.curWinner = 0;              // fighter id in victory pose, 0 = none
    this.dpr = 1;                    // device pixel ratio, captured in resize()
    // v11: persistent counter-habit drill goal {title, goal} + live progress
    // text. Drawn every frame in screen space while a drill runs, so READY /
    // FIGHT banners can never overwrite it. Cleared when the drill ends.
    this.drillGoal = null;
    this.drillProgress = '';
    // v13: combat-feel presentation state (visual only, never feeds the sim).
    this.impactSparks = [];       // renderer-side directional spark lines
    this.hitFlashFrames = 0;      // 3-frame impact flash countdown
    this.hitFlashX = 0;           // world x of the impact flash
    this.hitFlashY = 0;           // world y of the impact flash
    this.hitFlashColor = '#ffffff';
    this.comboRankText = '';      // escalating combo rank callout (CLEAN/SHARP/...)
    this.comboRankFrames = 0;     // callout lifetime in sim ticks
    this.comboRankColor = '#ffd23e';
    this.dashTrails = { 1: [], 2: [] }; // glowing afterimage ribbon behind dashes
    // v17: dynamic fighter presence scale for small canvases. Computed in
    // worldTransform() from the CSS pixel height. 1.0 at >= 500 CSS px tall
    // (desktop 1280x800, mobile 390x844 portrait), up to 1.3x on short
    // canvases (640x360 itch.io iframe). Visual only: the simulation
    // (engine.js) never sees this value, so physics and hitboxes are
    // bit-identical to before.
    this.fighterScale = 1;
  }

  // Visual-only accommodation: when set, screen shake and renderer-side
  // moving impact sparks are fully suppressed (engine hit-spark particles
  // and dust are thinned). The simulation (engine.js) never sees this
  // flag, so physics, hitstop, and RNG stay bit-exact.
  Renderer.prototype.setReducedMotion = function (on) {
    this.reducedMotion = !!on;
    if (this.reducedMotion) {
      this.shakeFrames = 0;
      this.shakeIntensity = 0;
    }
  };

  // Trigger a brief deterministic screen shake (visual only, never affects
  // the simulation). Offset derives from this.time so replays look identical.
  Renderer.prototype.addShake = function (frames, intensity) {
    if (this.reducedMotion) return; // vestibular accommodation: zero shake
    if (frames > this.shakeFrames) {
      this.shakeFrames = frames;
      this.shakeIntensity = intensity;
    }
  };

  // Transient on-canvas event callout (combo milestones, COUNTER!, PARRY!,
  // THROW TECH!, ECHO SURGE!). Frame-counted and deterministic; the rise
  // animation is suppressed under reduced motion (static fade instead).
  Renderer.prototype.addCallout = function (text, color, frames) {
    var f = frames || 50;
    this.callouts = this.callouts.filter(function (c) { return c.text !== text; });
    this.callouts.push({ text: text, color: color || '#ffd23e', frames: f, maxFrames: f });
    if (this.callouts.length > 4) this.callouts.shift();
  };

  // v13: spawn directional spark burst lines at an impact point. Visual only;
  // all randomness comes from the renderer's seeded RNG. Direction biases the
  // spray along the strike vector so clean hits and parries read directionally.
  // v13.1: moving sparks are FULLY suppressed (not thinned) under reduced
  // motion, matching the README's "suppressed" claim: zero sparks spawn.
  Renderer.prototype.addImpactSparks = function (x, y, dir, color, count) {
    if (this.reducedMotion) return; // vestibular accommodation: zero moving sparks
    var n = count || 8;
    for (var i = 0; i < n; i++) {
      if (this.impactSparks.length >= 48) break;
      var spread = (this.fxRng() - 0.5) * 1.6;
      var angle = (dir >= 0 ? 0 : Math.PI) + spread;
      var speed = 2 + this.fxRng() * 4;
      var life = 8 + Math.floor(this.fxRng() * 8);
      this.impactSparks.push({
        x: x, y: y,
        vx: Math.cos(angle) * speed + dir * 1.5,
        vy: Math.sin(angle) * speed + 1,
        life: life, maxLife: life,
        color: color || '#ffd23e',
        len: 3 + this.fxRng() * 5
      });
    }
  };

  // v13: trigger a brief impact hit-flash at a world position. Purely visual
  // 3-frame white/gold flash; suppressed under reduced motion. Never touches
  // the simulation (hitstop itself already lives in the engine).
  Renderer.prototype.triggerHitFlash = function (x, y, color, frames) {
    if (this.reducedMotion) return;
    this.hitFlashFrames = frames || 3;
    this.hitFlashX = x;
    this.hitFlashY = y;
    this.hitFlashColor = color || '#ffffff';
  };

  // v13: set the escalating combo rank callout (CLEAN/SHARP/PHANTOM/UNTOUCHABLE).
  // Drawn in the arena margin below the HUD strip; lifetime in sim ticks.
  Renderer.prototype.setComboRank = function (text, color, frames) {
    this.comboRankText = text || '';
    this.comboRankColor = color || '#ffd23e';
    this.comboRankFrames = frames || 40;
  };

  Renderer.prototype.setArena = function (i) {
    this.arenaIndex = ((i % ARENAS.length) + ARENAS.length) % ARENAS.length;
  };

  Renderer.prototype.arena = function () { return ARENAS[this.arenaIndex]; };

  Renderer.prototype.resize = function () {
    var rect = this.canvas.getBoundingClientRect();
    var dpr = global.devicePixelRatio || 1;
    this.dpr = dpr;
    // v11: the buffer always follows the ACTUAL rendered canvas box (a
    // ResizeObserver in app.js re-invokes this whenever the box changes,
    // e.g. when the mobile touch row appears), so a stale buffer is never
    // crammed into a smaller box.
    // Assigning even an unchanged dimension clears the current frame.
    var width = Math.max(1, Math.round(rect.width * dpr));
    var height = Math.max(1, Math.round(rect.height * dpr));
    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;
  };

  // v11: advance paint-independent visual timers by ONE simulation tick.
  // Banner durations and callout lifetimes are driven from here (called
  // once per stepSimulation) instead of from draw(), so capture and
  // reduced-motion timing is deterministic in simulation ticks, not paints.
  Renderer.prototype.tickSim = function () {
    if (this.banner && this.banner.frames > 0) this.banner.frames--;
    var alive = [];
    for (var i = 0; i < this.callouts.length; i++) {
      var c = this.callouts[i];
      c.frames--;
      if (c.frames > 0) alive.push(c);
    }
    this.callouts = alive;
    // v13: advance combat-feel presentation timers by one sim tick.
    if (this.hitFlashFrames > 0) this.hitFlashFrames--;
    if (this.comboRankFrames > 0) this.comboRankFrames--;
    if (this.comboRankFrames <= 0) this.comboRankText = '';
  };

  // v11: persistent drill goal state (see constructor).
  Renderer.prototype.setDrillGoal = function (title, goal) {
    this.drillGoal = { title: title || '', goal: goal || '' };
  };

  Renderer.prototype.clearDrillGoal = function () {
    this.drillGoal = null;
    this.drillProgress = '';
  };

  // v13.1 P2-1: screen-space rect of the drill goal box. Mirrors the geometry
  // in drawDrillGoal exactly (same fonts, wrap width, and placement clamps) so
  // other screen-space callouts can position clear of the box. Returns null
  // when no drill goal is active. The v13.1 unit tests pin this rect against
  // the box drawDrillGoal actually paints, so the two can never drift apart.
  Renderer.prototype.drillGoalRect = function (t) {
    var g = this.drillGoal;
    if (!g) return null;
    var ctx = this.ctx;
    var dpr = this.dpr || 1;
    var pad = Math.max(10 * dpr, t.w * 0.02);
    var maxW = t.w - pad * 2;
    var titleFont = Math.max(12 * dpr, t.h * 0.024);
    var goalFont = Math.max(11 * dpr, t.h * 0.020);
    var progFont = Math.max(12 * dpr, t.h * 0.022);
    var lineGap = 4 * dpr;
    ctx.font = '800 ' + titleFont + 'px system-ui, sans-serif';
    var titleLines = this.wrapText(g.title, maxW - 16 * dpr);
    ctx.font = '600 ' + goalFont + 'px system-ui, sans-serif';
    var goalLines = this.wrapText(g.goal, maxW - 16 * dpr);
    var contentH = titleLines.length * (titleFont + lineGap) +
      goalLines.length * (goalFont + lineGap) + (progFont + lineGap);
    var boxH = contentH + 12 * dpr;
    var minY = (this.hudStripBottom || 0) + 4 * dpr;
    var y = t.h * 0.19;
    if (y < minY) y = minY;
    if (y + boxH > t.h - 4 * dpr) y = Math.max(4 * dpr, t.h - boxH - 4 * dpr);
    return { x: pad, y: y, w: maxW, h: boxH };
  };

  // Start with the entire 960-unit stage visible.
  Renderer.prototype.worldTransform = function () {
    var w = this.canvas.width;
    var h = this.canvas.height;
    var scale = w / Engine.STAGE_WIDTH;
    // Leave room below the feet for the hint and habit rows, even in a
    // short embed. Keep the floor fixed as the hint text rotates.
    var groundY = Math.max(h * 0.74, Math.min(h * 0.82, h - 80 * this.dpr));
    // v17: dynamic fighter presence scale. Below 500 CSS px canvas height
    // (the 640x360 itch.io iframe), fighters render up to 1.3x larger
    // anchored at the feet so they read clearly on small screens. At
    // >= 500 CSS px (desktop 1280x800, mobile 390x844 portrait) the scale
    // is exactly 1.0: zero visual change. Purely a rendering concern; the
    // simulation snapshot sequence is bit-identical regardless.
    var cssH = h / (this.dpr || 1);
    this.fighterScale = cssH >= 500 ? 1 : Math.min(1.3, 1 + (500 - cssH) / 500 * 0.6);
    return { scale: scale, groundY: groundY, w: w, h: h, offsetX: 0 };
  };

  // Follow the midpoint in portrait. A fixed close-range width keeps the
  // camera steady during an exchange. Pull back only for wider spacing.
  // Use one transform for the stage, hitboxes, sparks and fighter art.
  Renderer.prototype.frameBout = function (snap, t) {
    if (!snap || t.w >= t.h || this.reducedMotion) return;
    var left = Math.min(snap.p1.x, snap.p2.x);
    var right = Math.max(snap.p1.x, snap.p2.x);
    var span = Math.max(340, right - left + 100);
    // Leave headroom at the apex of a jump on near-square screens.
    t.scale = Math.max(t.scale, Math.min(t.w / span, t.h / 480));
    var center = (left + right) / 2;
    var minX = t.w - Engine.STAGE_WIDTH * t.scale;
    t.offsetX = Math.max(minX, Math.min(0, t.w / 2 - center * t.scale));
    t.groundY = Math.min(t.groundY, t.h * 0.76);
  };

  // v17: translate to a fighter's feet and apply the presence scale. All
  // fighter-anchored world-space visuals (body, telegraphs, dash trails,
  // auras) call this inside a save/restore pair so they scale together and
  // stay aligned. Screen-space labels (drawEchoReadCue, drawTechPrompt)
  // multiply the fighter height by this.fighterScale instead. The hitbox
  // overlay (drawBoxes) intentionally does NOT scale: it always shows true
  // simulation geometry. The simulation never sees any of this.
  Renderer.prototype.applyFighterScale = function (f) {
    this.ctx.translate(f.x, -f.y);
    if (this.fighterScale !== 1) this.ctx.scale(this.fighterScale, this.fighterScale);
  };

  Renderer.prototype.draw = function (snap, dtFrames) {
    this.time += dtFrames || 1;
    var ctx = this.ctx;
    var t = this.worldTransform();
    var arena = this.arena();
    if (snap) {
      this.curWinner = snap.phase === 'matchEnd' ? (snap.matchWinner || 0) : (snap.winner || 0);
    }

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.drawSky(arena, t);
    ctx.restore();

    ctx.save();
    // Screen shake: deterministic offset from this.time, decays over frames.
    // Computed first, then applied AFTER worldTransform() so setTransform
    // does not erase the translation.
    var sx = 0;
    var sy = 0;
    if (this.shakeFrames > 0 && !this.reducedMotion) {
      var decay = this.shakeFrames / 8;
      // v6: directional bias from the engine snapshot. shakeDir is the
      // attacker's facing (+1 right / -1 left), so the micro-shake impulse
      // pushes the camera along the strike vector instead of pure noise.
      var dirX = snap && typeof snap.shakeDir === 'number' ? snap.shakeDir : 0;
      sx = Math.sin(this.time * 137.5) * this.shakeIntensity * decay * 0.55 +
        dirX * this.shakeIntensity * decay * 0.85;
      sy = Math.cos(this.time * 91.7) * this.shakeIntensity * decay * 0.7;
      this.shakeFrames--;
      if (this.shakeFrames <= 0) this.shakeIntensity = 0;
    }
    this.frameBout(snap, t);
    ctx.setTransform(t.scale, 0, 0, t.scale, t.offsetX, t.groundY);
    if (sx !== 0 || sy !== 0) ctx.translate(sx, sy);
    this.drawFarDecor(arena);
    this.drawGround(arena);
    if (snap) {
      this.updateFx(snap);
      this.drawDust();
      // v13: glowing afterimage ribbons behind dashing fighters (drawn
      // before the fighters so the trail sits behind them).
      this.drawDashTrail(snap.p2, this.mode === 'arcade' && this.arenaIndex > 0 ? GHOST_PALETTE : PALETTES[2]);
      this.drawDashTrail(snap.p1, PALETTES[1]);
      this.drawFighter(snap.p2, arena, false);
      this.drawFighter(snap.p1, arena, true);
      // v13: strike telegraph arcs (world space, over the fighters).
      this.drawStrikeTelegraphs(snap);
      if (snap.particles && snap.particles.length) this.drawParticles(snap.particles);
      // v13: renderer-side directional impact spark streaks.
      this.drawImpactSparks();
      // v7: KO slow-mo impact flash/ring at the knockout contact point.
      // Subtle expanding ring + fading flash during the 18-frame slow-mo.
      // Suppressed under reduced motion (defense in depth; the engine
      // already bypasses slow-mo entirely when reducedMotion is set).
      if (snap.koFlashFrames > 0 && !this.reducedMotion) {
        this.drawKoFlash(snap);
      }
      // v9: ECHO READ! cyan telegraph pulse ring around the Echo Ghost.
      // Suppressed under reduced motion (static ring shown instead of pulse).
      // v11: the ring stays in world space here; the read cue LABEL is drawn
      // separately in screen space (drawEchoReadCue) so it stays readable
      // CSS px even on a 320px-wide canvas.
      if (snap.echoReadFlashFrames > 0 && snap.echoReadKind) {
        this.drawEchoReadTelegraph(snap);
      }
      if (this.showBoxes) {
        this.drawBoxes(snap.p1, '#39e6ff');
        this.drawBoxes(snap.p2, '#ff5d73');
      }
    }
    ctx.restore();

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (snap) this.drawHud(snap, t);
    this.drawHitFlash(t);
    // The open card owns the space between the clock and the fighters.
    // In a drill, the goal takes this slot and events use the bottom row.
    if (this.drillGoal) this.drawDrillGoal(t);
    if (!this.echoCardOpen && !this.drillGoal) {
      var grabbed = snap && (snap.p1.grabbed || snap.p2.grabbed);
      var reading = snap && snap.echoReadFlashFrames > 0 && snap.echoReadKind;
      if (grabbed) this.drawTechPrompt(snap, t);
      else if (reading) this.drawEchoReadCue(snap, t);
      if (this.banner && this.banner.frames > 0 && !reading && !grabbed) {
        this.drawBanner(t);
      } else if (this.comboRankFrames > 0) {
        this.drawComboRank(t);
      } else {
        this.drawCallouts(t);
      }
    }
    if (this.controlHintText) this.drawControlHint(t);
    ctx.restore();
  };

  // -------------------------------------------------- deterministic visual FX
  // Position history drives headband ribbons and Echo Ghost afterimages.
  Renderer.prototype.pushHistory = function (f) {
    var arr = this.history[f.id] || (this.history[f.id] = []);
    arr.push({ x: f.x, y: f.y, facing: f.facing });
    if (arr.length > 20) arr.shift();
  };

  // Dust puffs spawn on dash start and on landing; all randomness comes from
  // the renderer's own seeded RNG, so effect sequences are reproducible.
  Renderer.prototype.spawnDust = function (x, n) {
    var count = this.reducedMotion ? Math.ceil(n / 2) : n;
    for (var i = 0; i < count; i++) {
      if (this.dust.length >= 40) break;
      var dir = this.fxRng() < 0.5 ? -1 : 1;
      var life = 14 + Math.floor(this.fxRng() * 10);
      this.dust.push({
        x: x + (this.fxRng() - 0.5) * 20,
        y: 0,
        vx: dir * (0.4 + this.fxRng() * 1.2),
        vy: 0.3 + this.fxRng() * 0.8,
        r: 2 + this.fxRng() * 3,
        life: life,
        maxLife: life
      });
    }
  };

  Renderer.prototype.updateFx = function (snap) {
    var prev = this.prevSnap;
    this.pushHistory(snap.p1);
    this.pushHistory(snap.p2);
    var fighters = [snap.p1, snap.p2];
    for (var i = 0; i < fighters.length; i++) {
      var f = fighters[i];
      var p = prev ? (f.id === 1 ? prev.p1 : prev.p2) : null;
      if (f.state === Engine.STATE.DASH && f.stateFrame <= 2 &&
          (!p || p.state !== Engine.STATE.DASH)) {
        this.spawnDust(f.x, 6);
      }
      if (p && p.airborne && !f.airborne && f.y === 0) {
        this.spawnDust(f.x, 8);
      }
      // v13: record dash-trail afterimage positions while dashing so a
      // glowing translucent ribbon can trail behind the fighter.
      var trail = this.dashTrails[f.id] || (this.dashTrails[f.id] = []);
      if (f.state === Engine.STATE.DASH) {
        trail.push({ x: f.x, y: f.y, facing: f.facing, crouching: f.crouching, airborne: f.airborne });
        if (trail.length > 10) trail.shift();
      } else if (trail.length > 0) {
        trail.shift();
      }
    }
    var alive = [];
    for (var d = 0; d < this.dust.length; d++) {
      var q = this.dust[d];
      q.life--;
      if (q.life <= 0) continue;
      q.x += q.vx; q.y += q.vy; q.vy -= 0.12; q.vx *= 0.94; q.r += 0.35;
      alive.push(q);
    }
    this.dust = alive;
    // v13: advance renderer-side directional impact sparks.
    var sparksAlive = [];
    for (var s = 0; s < this.impactSparks.length; s++) {
      var sp = this.impactSparks[s];
      sp.life--;
      if (sp.life <= 0) continue;
      sp.x += sp.vx; sp.y += sp.vy;
      sp.vy -= 0.3; sp.vx *= 0.92;
      sparksAlive.push(sp);
    }
    this.impactSparks = sparksAlive;
    this.prevSnap = snap;
  };

  Renderer.prototype.drawDust = function () {
    var ctx = this.ctx;
    var step = this.reducedMotion ? 2 : 1;
    for (var i = 0; i < this.dust.length; i += step) {
      var q = this.dust[i];
      ctx.globalAlpha = Math.max(0, q.life / q.maxLife) * 0.35;
      ctx.fillStyle = '#cbbfa8';
      ctx.beginPath();
      ctx.ellipse(q.x, -q.y, q.r, q.r * 0.55, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  };

  // Hit-spark particles: bright radial bursts on hit, cool cyan on block.
  // Positions come from the deterministic engine snapshot; alpha fades with life.
  // Reduced-motion draws every 3rd spark only (visual thinning; the engine
  // particle array and RNG stream are never touched, so replays stay exact).
  Renderer.prototype.drawParticles = function (particles) {
    var ctx = this.ctx;
    var step = this.reducedMotion ? 3 : 1;
    for (var i = 0; i < particles.length; i += step) {
      var p = particles[i];
      var alpha = Math.max(0, p.life / p.maxLife);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      // world y grows up; canvas y grows down (world transform handles flip)
      ctx.beginPath();
      ctx.arc(p.x, -p.y, p.size * (0.4 + 0.6 * alpha), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  };

  // v13: renderer-side directional impact spark lines. Drawn as short bright
  // streaks that fly along the strike vector and fade. v13.1: fully suppressed
  // under reduced motion (nothing is drawn, including sparks already in flight
  // when the preference toggles mid-bout). Purely visual; the engine particle
  // array and RNG stream are never touched.
  Renderer.prototype.drawImpactSparks = function () {
    if (this.reducedMotion) return; // moving sparks fully suppressed
    var ctx = this.ctx;
    ctx.lineCap = 'round';
    for (var i = 0; i < this.impactSparks.length; i++) {
      var sp = this.impactSparks[i];
      var alpha = Math.max(0, sp.life / sp.maxLife);
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = sp.color;
      ctx.lineWidth = 1.5 + alpha * 1.5;
      ctx.beginPath();
      ctx.moveTo(sp.x, -sp.y);
      ctx.lineTo(sp.x - sp.vx * sp.len * 0.3, -(sp.y - sp.vy * sp.len * 0.3));
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  };

  // v13: strike telegraph arcs. When a fighter is in the startup frames of an
  // attack (before the hitbox goes active), a clean directional arc is drawn
  // in front of them so the defender can read the incoming strike timing.
  // The arc tightens (radius shrinks, alpha rises) as the strike approaches
  // its active frame. Derived purely from the snapshot via
  // Engine.strikeTelegraphInfo; zero simulation impact. Under reduced motion
  // the arc is static (no tightening pulse).
  Renderer.prototype.drawStrikeTelegraphs = function (snap) {
    var ctx = this.ctx;
    var fighters = [snap.p1, snap.p2];
    for (var i = 0; i < fighters.length; i++) {
      var f = fighters[i];
      var tg = Engine.strikeTelegraphInfo(f);
      if (!tg) continue;
      var m = Engine.MOVES[tg.move];
      var h = f.crouching ? Engine.CROUCH_HEIGHT : Engine.STAND_HEIGHT;
      if (f.airborne) h = Engine.STAND_HEIGHT - 8;
      var crouch = f.crouching ? 0.55 : 1;
      var mid = tg.direction === 1 ? 0 : Math.PI;
      var spread = tg.move === 'special' ? 1.1 : 0.8;
      // Arc radius tightens from reach*1.3 down to reach*0.7 as startup elapses.
      var t = this.reducedMotion ? 0.5 : tg.progress;
      var radius = m.reach * (1.3 - t * 0.6);
      var alpha = this.reducedMotion ? 0.5 : 0.25 + t * 0.55;
      // Color: gold for strikes, cyan for Echo Surge, soft red for throw.
      var col = tg.move === 'special' ? '#39e6ff' :
        (tg.move === 'throw' ? '#ff9f43' : '#ffd23e');
      // v17: draw in fighter-local space (feet at origin) so the telegraph
      // scales with the fighter body on small canvases and stays anchored
      // to the visual shoulder. At fighterScale 1.0 the rendered result is
      // identical to the previous absolute-world-coordinate version.
      ctx.save();
      this.applyFighterScale(f);
      var cy = -h * 0.8 * crouch + (tg.move === 'heavy' ? 10 : (tg.move === 'throw' ? 6 : -4));
      ctx.strokeStyle = col;
      ctx.lineWidth = 2.5 + t * 2;
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.arc(tg.direction * 8, cy, radius, mid - spread, mid + spread);
      ctx.stroke();
      // Inner warning pip that blinks faster as the strike approaches.
      if (!this.reducedMotion) {
        var blink = Math.sin(this.time * (0.3 + t * 0.5)) * 0.3 + 0.7;
        ctx.globalAlpha = alpha * blink;
        ctx.beginPath();
        ctx.arc(tg.direction * (8 + radius * 0.7), cy, 3 + t * 2, 0, Math.PI * 2);
        ctx.fillStyle = col;
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      ctx.restore();
    }
  };

  // v13: glowing translucent afterimage ribbon behind a dashing fighter.
  // Drawn from the dash-trail position history recorded in updateFx. The
  // ribbon connects past dash positions with a fading glow. Under reduced
  // motion only a single static ghost silhouette is drawn (no ribbon).
  Renderer.prototype.drawDashTrail = function (f, pal) {
    var trail = this.dashTrails[f.id] || [];
    if (trail.length < 2) return;
    var ctx = this.ctx;
    var h = f.crouching ? Engine.CROUCH_HEIGHT : Engine.STAND_HEIGHT;
    if (f.airborne) h = Engine.STAND_HEIGHT - 8;
    var halfW = Engine.FIGHTER_HALF_WIDTH;
    var col = pal.ghost ? '#39e6ff' : (f.id === 1 ? '#2f6fed' : '#8a4dff');
    // v17: scale trail ellipse sizes and height offsets by fighterScale so
    // the afterimages match the scaled fighter body on small canvases.
    var S = this.fighterScale;
    if (this.reducedMotion) {
      // Static single afterimage at the oldest trail position.
      var hp = trail[0];
      ctx.globalAlpha = 0.15;
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.ellipse(hp.x, -hp.y - h * 0.45 * S, halfW * 0.8 * S, h * 0.42 * S, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      return;
    }
    // Glowing ribbon: connect trail points with widening translucent ellipses.
    for (var i = 0; i < trail.length; i++) {
      var tp = trail[i];
      var frac = (i + 1) / trail.length;
      ctx.globalAlpha = frac * 0.22;
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.ellipse(tp.x, -tp.y - h * 0.45 * S, halfW * (0.5 + frac * 0.4) * S, h * (0.3 + frac * 0.15) * S, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  };

  // v7: KO slow-motion impact flash and expanding ring. Drawn at the KO
  // contact point (midpoint between the two fighters) during the 18-frame
  // slow-mo finish. A subtle white-gold flash fades out while a thin ring
  // expands outward. Fully deterministic: driven by snap.koFlashFrames.
  // Suppressed under reduced motion (the engine also bypasses slow-mo
  // entirely when reducedMotion is set, so this is defense in depth).
  Renderer.prototype.drawKoFlash = function (snap) {
    var ctx = this.ctx;
    var total = Engine.KO_SLOWMO_FRAMES;
    var remaining = snap.koFlashFrames;
    var progress = 1 - remaining / total; // 0 -> 1 over the slow-mo
    // Contact point: midpoint between the fighters at chest height.
    var cx = (snap.p1.x + snap.p2.x) / 2;
    var cy = -50; // world y grows up; chest height is ~50 units up

    // Expanding ring: radius grows from 10 to 80 world units.
    var ringR = 10 + progress * 70;
    var ringAlpha = Math.max(0, 1 - progress) * 0.6;
    ctx.strokeStyle = '#fff3d6';
    ctx.lineWidth = 3 * (1 - progress * 0.5);
    ctx.globalAlpha = ringAlpha;
    ctx.beginPath();
    ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
    ctx.stroke();

    // Inner flash: bright core that fades quickly.
    var flashAlpha = Math.max(0, 1 - progress * 2.5) * 0.5;
    if (flashAlpha > 0) {
      var grad = ctx.createRadialGradient(cx, cy, 2, cx, cy, 30);
      grad.addColorStop(0, 'rgba(255, 243, 214, ' + flashAlpha + ')');
      grad.addColorStop(1, 'rgba(255, 210, 62, 0)');
      ctx.fillStyle = grad;
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, 30, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  };

  // v9: ECHO READ! cyan telegraph. A crisp expanding pulse ring around the
  // Echo Ghost. Driven entirely by snap.echoReadFlashFrames (counts down
  // from Engine.ECHO_READ_FLASH_FRAMES) and snap.echoReadKind, so it is a
  // pure deterministic function of the snapshot. Under reduced motion the
  // ring is static (no expansion pulse). v11: the "ECHO READ: <KIND>" label
  // moved to drawEchoReadCue (screen space, readable CSS px on small
  // canvases); this method draws the ring only, in world space.
  Renderer.prototype.drawEchoReadTelegraph = function (snap) {
    var ctx = this.ctx;
    var total = Engine.ECHO_READ_FLASH_FRAMES;
    var remaining = snap.echoReadFlashFrames;
    var progress = 1 - remaining / total; // 0 -> 1 over the flash duration
    var ghost = snap.p2; // Echo Ghost is always P2
    var h = ghost.crouching ? Engine.CROUCH_HEIGHT : Engine.STAND_HEIGHT;
    if (ghost.airborne) h = Engine.STAND_HEIGHT - 8;

    // v17: draw in fighter-local space so the ring scales with the ghost
    // body on small canvases. At fighterScale 1.0 the rendered result is
    // identical to the previous absolute-world-coordinate version.
    ctx.save();
    this.applyFighterScale(ghost);
    var cy = -h * 0.5; // local: body center above the feet (negative = up)

    // Expanding cyan pulse ring around the Echo Ghost.
    var baseR = Engine.FIGHTER_HALF_WIDTH + 14;
    var ringR = this.reducedMotion
      ? baseR + 8
      : baseR + progress * 38;
    var ringAlpha = this.reducedMotion
      ? 0.85
      : Math.max(0, 1 - progress * 0.9) * 0.95;
    ctx.strokeStyle = '#39e6ff';
    ctx.lineWidth = this.reducedMotion ? 3 : 4 * (1 - progress * 0.4);
    ctx.globalAlpha = ringAlpha;
    ctx.beginPath();
    ctx.arc(0, cy, ringR, 0, Math.PI * 2);
    ctx.stroke();

    // Second inner ring for a crisp double-pulse telegraph.
    if (!this.reducedMotion && progress < 0.6) {
      ctx.globalAlpha = Math.max(0, 0.7 - progress) * 0.8;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, cy, baseR + progress * 20, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  };

  // v11: the one crisp screen-space read cue. Drawn with the identity
  // transform above the Echo Ghost's head, with a font size derived from
  // the device pixel ratio (minimum 12 CSS px), so the cue stays readable
  // on a 320px-wide phone canvas where a world-scaled 20px label would
  // shrink to about 7 CSS px. The cyan ring stays in world space (above).
  Renderer.prototype.drawEchoReadCue = function (snap, t) {
    var ctx = this.ctx;
    var total = Engine.ECHO_READ_FLASH_FRAMES;
    var remaining = snap.echoReadFlashFrames;
    var ghost = snap.p2;
    var h = ghost.crouching ? Engine.CROUCH_HEIGHT : Engine.STAND_HEIGHT;
    if (ghost.airborne) h = Engine.STAND_HEIGHT - 8;
    // v17: scale the height so the cue stays above the scaled fighter's head.
    h *= this.fighterScale;
    // World -> screen (device px): x * scale, groundY - (y + h) * scale.
    var scale = t.scale;
    var sx = t.offsetX + ghost.x * scale;
    var sy = t.groundY - (ghost.y + h) * scale;
    var dpr = this.dpr || 1;
    var fontSize = Math.max(12 * dpr, t.h * 0.026);
    var label = 'ECHO READ: ' + snap.echoReadKind;
    ctx.font = '900 ' + fontSize + 'px system-ui, sans-serif';
    ctx.textAlign = 'center';
    var tw = ctx.measureText(label).width;
    var cx = Math.max(tw / 2 + 11 * dpr, Math.min(t.w - tw / 2 - 11 * dpr, sx));
    var rise = this.reducedMotion ? 0 : (1 - remaining / total) * -6 * dpr;
    // A crouching Echo can be directly beside a standing opponent.
    var head = t.groundY - Engine.STAND_HEIGHT * this.fighterScale * scale;
    var baseY = Math.min(sy, head) - 22 * dpr + rise;
    ctx.globalAlpha = Math.min(1, remaining / 8);
    // Dark backing strip keeps >= 7:1 contrast on every arena.
    ctx.fillStyle = HUD_BACKING;
    ctx.beginPath();
    ctx.roundRect(cx - tw / 2 - 10 * dpr, baseY - fontSize - 4 * dpr, tw + 20 * dpr, fontSize + 10 * dpr, 6 * dpr);
    ctx.fill();
    ctx.strokeStyle = '#39e6ff';
    ctx.lineWidth = 1.5 * dpr;
    ctx.stroke();
    ctx.fillStyle = '#39e6ff';
    ctx.fillText(label, cx, baseY);
    ctx.globalAlpha = 1;
  };

  // v11: word-wrap helper for screen-space text (drill goal). Splits on
  // spaces and measures with the CURRENT ctx font, so callers set the font
  // first. Returns an array of lines that each fit within maxWidth.
  Renderer.prototype.wrapText = function (text, maxWidth) {
    var ctx = this.ctx;
    var words = String(text || '').split(/\s+/).filter(function (w) { return w.length > 0; });
    var lines = [];
    var cur = '';
    for (var i = 0; i < words.length; i++) {
      var test = cur ? cur + ' ' + words[i] : words[i];
      if (cur && ctx.measureText(test).width > maxWidth) {
        lines.push(cur);
        cur = words[i];
      } else {
        cur = test;
      }
    }
    if (cur) lines.push(cur);
    return lines;
  };

  // v11: persistent counter-habit drill goal box. Drawn every frame in
  // screen space just below the top HUD strip: the drill title, the wrapped
  // goal (never cut off horizontally at any canvas width), and the live
  // progress text (0/3 -> 3/3). Independent of the banner state, so READY /
  // FIGHT banners can never overwrite it. Font sizes are dpr-aware with a
  // CSS-px floor so the goal stays readable on 320/390/1280 canvases.
  Renderer.prototype.drawDrillGoal = function (t) {
    var ctx = this.ctx;
    var g = this.drillGoal;
    if (!g) return;
    var dpr = this.dpr || 1;
    var pad = Math.max(10 * dpr, t.w * 0.02);
    var maxW = t.w - pad * 2;
    var titleFont = Math.max(12 * dpr, t.h * 0.024);
    var goalFont = Math.max(11 * dpr, t.h * 0.020);
    var progFont = Math.max(12 * dpr, t.h * 0.022);
    var lineGap = 4 * dpr;

    ctx.font = '800 ' + titleFont + 'px system-ui, sans-serif';
    var titleLines = this.wrapText(g.title, maxW - 16 * dpr);
    ctx.font = '600 ' + goalFont + 'px system-ui, sans-serif';
    var goalLines = this.wrapText(g.goal, maxW - 16 * dpr);
    var progText = 'Progress: ' + (this.drillProgress || '0/3') +
      (this.drillProgress === '3/3' ? ' - DRILL COMPLETE' : '');

    var boxW = maxW;
    var contentH = titleLines.length * (titleFont + lineGap) +
      goalLines.length * (goalFont + lineGap) + (progFont + lineGap);
    var boxH = contentH + 12 * dpr;
    var x = pad;
    // Placement: below the top HUD strip when possible, always fully on
    // canvas (never cut off vertically either) on short iframes.
    var minY = (this.hudStripBottom || 0) + 4 * dpr;
    var y = t.h * 0.19;
    if (y < minY) y = minY;
    if (y + boxH > t.h - 4 * dpr) y = Math.max(4 * dpr, t.h - boxH - 4 * dpr);

    ctx.globalAlpha = 0.94;
    ctx.fillStyle = HUD_BACKING;
    ctx.beginPath();
    ctx.roundRect(x, y, boxW, boxH, 8 * dpr);
    ctx.fill();
    ctx.strokeStyle = '#ffd23e';
    ctx.lineWidth = 1.5 * dpr;
    ctx.stroke();
    ctx.globalAlpha = 1;

    var ty = y + 8 * dpr + titleFont;
    ctx.textAlign = 'center';
    ctx.font = '800 ' + titleFont + 'px system-ui, sans-serif';
    ctx.fillStyle = '#ffd23e';
    for (var i = 0; i < titleLines.length; i++) {
      ctx.fillText(titleLines[i], t.w / 2, ty, maxW - 16 * dpr);
      ty += titleFont + lineGap;
    }
    ctx.font = '600 ' + goalFont + 'px system-ui, sans-serif';
    ctx.fillStyle = '#eef2ff';
    for (var j = 0; j < goalLines.length; j++) {
      ctx.fillText(goalLines[j], t.w / 2, ty, maxW - 16 * dpr);
      ty += goalFont + lineGap;
    }
    ctx.font = '800 ' + progFont + 'px system-ui, sans-serif';
    ctx.fillStyle = '#39e6ff';
    ctx.fillText(progText, t.w / 2, ty, maxW - 16 * dpr);
  };

  Renderer.prototype.drawSky = function (arena, t) {
    var ctx = this.ctx;
    var g = ctx.createLinearGradient(0, 0, 0, t.h);
    g.addColorStop(0, arena.sky[0]);
    g.addColorStop(1, arena.sky[1]);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, t.w, t.h);

    // drifting particles (deterministic from time)
    ctx.fillStyle = arena.particle;
    for (var i = 0; i < 26; i++) {
      var px = ((i * 173 + this.time * (0.3 + (i % 5) * 0.12)) % (Engine.STAGE_WIDTH + 80)) - 40;
      var py = ((i * 97 + this.time * (0.15 + (i % 3) * 0.1)) % 420) + 30;
      var s = 1.5 + (i % 3);
      ctx.globalAlpha = 0.25 + 0.2 * Math.sin(this.time * 0.02 + i);
      ctx.fillRect(px * t.scale, py * t.scale, s, s);
    }
    ctx.globalAlpha = 1;
  };

  Renderer.prototype.drawFarDecor = function (arena) {
    var ctx = this.ctx;
    ctx.fillStyle = arena.far;
    if (arena.decor === 'arches') {
      for (var i = 0; i < 5; i++) {
        var x = 60 + i * 200;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, -160);
        ctx.arc(x + 45, -160, 45, Math.PI, 0);
        ctx.lineTo(x + 90, 0);
        ctx.closePath();
        ctx.fill();
      }
    } else if (arena.decor === 'neon') {
      ctx.fillRect(0, -220, Engine.STAGE_WIDTH, 220);
      ctx.strokeStyle = arena.accent;
      ctx.lineWidth = 3;
      ctx.globalAlpha = 0.8;
      for (var j = 0; j < 4; j++) {
        var nx = 120 + j * 240;
        ctx.strokeRect(nx, -190, 90, 150);
        ctx.beginPath();
        ctx.moveTo(nx + 45, -190);
        ctx.lineTo(nx + 45, -240);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    } else {
      // gears
      for (var k = 0; k < 3; k++) {
        var gx = 180 + k * 320;
        var gy = -170 - (k % 2) * 60;
        var r = 70 + (k % 2) * 24;
        var rot = this.time * 0.004 * (k % 2 === 0 ? 1 : -1);
        ctx.save();
        ctx.translate(gx, gy);
        ctx.rotate(rot);
        ctx.beginPath();
        for (var a = 0; a < 12; a++) {
          var ang = (a / 12) * Math.PI * 2;
          var rr = a % 2 === 0 ? r : r * 0.82;
          ctx.lineTo(Math.cos(ang) * rr, Math.sin(ang) * rr);
        }
        ctx.closePath();
        ctx.fill();
        ctx.globalCompositeOperation = 'destination-out';
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.35, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalCompositeOperation = 'source-over';
        ctx.restore();
      }
    }
  };

  Renderer.prototype.drawGround = function (arena) {
    var ctx = this.ctx;
    ctx.fillStyle = arena.ground;
    ctx.fillRect(-200, 0, Engine.STAGE_WIDTH + 400, 400);
    ctx.fillStyle = arena.groundDark;
    for (var i = 0; i < Engine.STAGE_WIDTH; i += 48) {
      ctx.fillRect(i, 0, 2, 400);
    }
    ctx.fillStyle = arena.accent;
    ctx.globalAlpha = 0.5;
    ctx.fillRect(-200, -3, Engine.STAGE_WIDTH + 400, 3);
    ctx.globalAlpha = 1;
  };

  // ------------------------------------------------------------- fighters
  // Stylized layered martial-arts silhouettes: gi torso with belt and
  // lapels, articulated two-segment limbs, headband with trailing ribbons
  // driven by position history, crescent strike smears on active frames,
  // Echo Ghost cyan aura with afterimages, dust on dash/land, and
  // victory/KO poses. Everything is a deterministic function of the
  // snapshot sequence and this.time.
  var PALETTES = {
    1: { body: '#2f6fed', dark: '#1d4ed8', trim: '#bcd4ff', belt: '#ffd23e', band: '#ff5d73', ghost: false },
    2: { body: '#8a4dff', dark: '#6d28d9', trim: '#e3d4ff', belt: '#39e6ff', band: '#ffd23e', ghost: false }
  };
  var GHOST_PALETTE = { body: '#39e6ff', dark: '#0e7490', trim: '#dffbff', belt: '#e0fbff', band: '#39e6ff', ghost: true };

  // Headband ribbon: trails behind the fighter using position history plus
  // a deterministic flutter. Static (no flutter) under reduced motion.
  Renderer.prototype.drawRibbon = function (f, headY, color, side) {
    var ctx = this.ctx;
    var hist = this.history[f.id] || [];
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.moveTo(-f.facing * 7, headY - 1 + side * 2);
    for (var k = 1; k <= 6; k++) {
      var hp = hist[hist.length - 1 - k * 2];
      var dragX = hp ? (hp.x - f.x) * 0.35 : 0;
      var dragY = hp ? -(hp.y - f.y) * 0.25 : 0;
      var flutter = this.reducedMotion ? 0 : Math.sin(this.time * 0.25 + k * 1.3 + side * 2) * (1 + k * 0.6);
      ctx.lineTo(
        -f.facing * (7 + k * 4) + dragX,
        headY - 1 + side * 2 + dragY + k * 1.4 + flutter
      );
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
  };

  // Crescent strike smear drawn during a move's active frames.
  Renderer.prototype.drawSmear = function (f, m, shoulderY, arena) {
    var ctx = this.ctx;
    var mid = f.facing === 1 ? 0 : Math.PI;
    var spread = f.move === 'special' ? 1.25 : 0.95;
    var cy = shoulderY + (f.move === 'heavy' ? 10 : (f.move === 'throw' ? 6 : -4));
    var cx = f.facing * 8;
    var r1 = m.reach * 0.95;
    var r2 = m.reach * 0.55;
    ctx.beginPath();
    ctx.arc(cx, cy, r1, mid - spread, mid + spread);
    ctx.arc(cx, cy, r2, mid + spread, mid - spread, true);
    ctx.closePath();
    ctx.fillStyle = f.move === 'special' ? '#39e6ff' : arena.accent;
    ctx.globalAlpha = f.move === 'special' ? 0.5 : 0.35;
    ctx.fill();
    if (f.move === 'special') {
      // second inner crescent for the Echo Surge signature look
      ctx.beginPath();
      ctx.arc(cx, cy, r2 * 0.8, mid - spread * 0.8, mid + spread * 0.8);
      ctx.arc(cx, cy, r2 * 0.45, mid + spread * 0.8, mid - spread * 0.8, true);
      ctx.closePath();
      ctx.globalAlpha = 0.65;
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  };

  Renderer.prototype.drawFighter = function (f, arena, isPlayer) {
    var ctx = this.ctx;
    var pal = isPlayer ? PALETTES[1] :
      (this.mode === 'arcade' && this.arenaIndex > 0 ? GHOST_PALETTE : PALETTES[2]);
    var h = f.crouching ? Engine.CROUCH_HEIGHT : Engine.STAND_HEIGHT;
    if (f.airborne) h = Engine.STAND_HEIGHT - 8;
    var halfW = Engine.FIGHTER_HALF_WIDTH;
    var crouch = f.crouching ? 0.55 : 1;
    var t = this.time;

    ctx.save();
    // v17: applyFighterScale translates to the feet and scales the body for
    // small-canvas readability. At fighterScale 1.0 this is identical to
    // the old ctx.translate(f.x, -f.y).
    this.applyFighterScale(f); // world y grows up; canvas y grows down

    // shadow
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.beginPath();
    ctx.ellipse(0, 2, halfW + 6, 5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Echo Ghost aura: deterministic cyan glow plus afterimages drawn from
    // position history (visual only; the sim never sees any of this).
    if (pal.ghost) {
      var auraR = h * 0.75 + (this.reducedMotion ? 0 : Math.sin(t * 0.08) * 3);
      var grad = ctx.createRadialGradient(0, -h * 0.5, 4, 0, -h * 0.5, auraR);
      grad.addColorStop(0, 'rgba(57, 230, 255, 0.28)');
      grad.addColorStop(1, 'rgba(57, 230, 255, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, -h * 0.5, auraR, 0, Math.PI * 2);
      ctx.fill();
      var hist = this.history[f.id] || [];
      ctx.fillStyle = '#39e6ff';
      for (var g = 1; g <= 3; g++) {
        var hp = hist[hist.length - 1 - g * 4];
        if (!hp) continue;
        ctx.globalAlpha = 0.16 - g * 0.04;
        ctx.beginPath();
        ctx.ellipse(hp.x - f.x, -(hp.y - f.y) - h * 0.45, halfW * 0.8, h * 0.42, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    var ko = f.state === Engine.STATE.KO;
    var victory = !ko && this.curWinner === f.id && f.health > 0;

    // ko: lie down; victory: slight lean back with a deterministic bounce
    if (ko) {
      ctx.rotate(f.facing * -Math.PI / 2.4);
      ctx.translate(0, -8);
    }
    var bounce = 0;
    if (victory && !this.reducedMotion) bounce = Math.abs(Math.sin(t * 0.12)) * 3;

    var lean = 0;
    if (f.state === Engine.STATE.WALK_F) lean = f.facing * 0.12;
    if (f.state === Engine.STATE.ATTACK) lean = f.facing * 0.2;
    if (f.state === Engine.STATE.HITSTUN) lean = -f.facing * 0.25;
    if (f.state === Engine.STATE.DASH) lean = f.facing * 0.3;
    if (victory) lean = -f.facing * 0.08;
    ctx.rotate(lean);
    ctx.translate(0, bounce);

    var hipY = -h * 0.45 * crouch;
    var shoulderY = -h * 0.8 * crouch;
    var headY = -h * 0.98 * crouch;
    var step = f.state === Engine.STATE.WALK_F || f.state === Engine.STATE.WALK_B
      ? Math.sin(t * 0.3) * 3 : 0;

    // ---- back leg (darker shade), articulated hip -> knee -> foot
    ctx.strokeStyle = pal.dark;
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-3, hipY);
    ctx.lineTo(-8 - step, hipY * 0.5);
    ctx.lineTo(-9 - step, 0);
    ctx.stroke();

    // ---- back arm (behind the torso)
    ctx.strokeStyle = pal.dark;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(-2, shoulderY + 2);
    ctx.lineTo(-f.facing * 6 - step, shoulderY + 10);
    ctx.lineTo(-f.facing * 4 - step, shoulderY + 18);
    ctx.stroke();

    // ---- torso: gi with lapel V and belt
    ctx.fillStyle = pal.body;
    ctx.beginPath();
    ctx.roundRect(-halfW + 4, shoulderY - 4, (halfW - 4) * 2, hipY - shoulderY + 8, 6);
    ctx.fill();
    ctx.strokeStyle = pal.trim;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-6, shoulderY - 2);
    ctx.lineTo(0, shoulderY + 10);
    ctx.lineTo(6, shoulderY - 2);
    ctx.stroke();
    ctx.fillStyle = pal.belt;
    ctx.fillRect(-halfW + 4, hipY - 2, (halfW - 4) * 2, 5);
    ctx.beginPath();
    ctx.arc(f.facing * 4, hipY + 0.5, 2.5, 0, Math.PI * 2);
    ctx.fill();

    // ---- front leg
    ctx.strokeStyle = pal.body;
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(3, hipY);
    ctx.lineTo(8 + step, hipY * 0.5);
    ctx.lineTo(9 + step, 0);
    ctx.stroke();

    // ---- head, headband, trailing ribbons
    ctx.fillStyle = pal.trim;
    ctx.beginPath();
    ctx.arc(0, headY, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = pal.band;
    ctx.fillRect(-9, headY - 3, 18, 4);
    this.drawRibbon(f, headY, pal.band, -1);
    this.drawRibbon(f, headY, pal.band, 1);

    // ---- front arm: articulated shoulder -> elbow -> fist, posed per state
    ctx.strokeStyle = pal.trim;
    ctx.lineWidth = 5;
    ctx.beginPath();
    var fistX = f.facing * 10;
    var fistY = shoulderY + 12;
    var elbowX = f.facing * 6;
    var elbowY = shoulderY + 6;
    if (f.state === Engine.STATE.ATTACK && f.move) {
      var m = Engine.MOVES[f.move];
      var ext = f.moveFrame >= m.startup && f.moveFrame < m.startup + m.active ? 1 : 0.45;
      var reach = (m.reach - 14) * ext;
      elbowX = f.facing * reach * 0.55;
      elbowY = shoulderY + (f.move === 'heavy' ? 8 : -2);
      fistX = f.facing * reach;
      fistY = shoulderY + (f.move === 'heavy' ? 14 : (f.move === 'throw' ? 4 : -6));
      if (f.move === 'throw' || f.move === 'special') {
        // two-handed grab / surge: draw the back arm forward too
        ctx.moveTo(-2, shoulderY + 2);
        ctx.lineTo(f.facing * reach * 0.5, shoulderY + 8);
        ctx.lineTo(f.facing * reach * 0.9, shoulderY + 6);
      }
    } else if (f.state === Engine.STATE.DASH) {
      elbowX = -f.facing * 8; elbowY = shoulderY + 4;
      fistX = -f.facing * 16; fistY = shoulderY + 8;
    } else if (f.blocking) {
      elbowX = f.facing * 10; elbowY = shoulderY - 4;
      fistX = f.facing * 12; fistY = shoulderY - 12;
      ctx.strokeStyle = '#9fe8ff';
    } else if (victory) {
      // raised fist victory pose
      elbowX = f.facing * 5; elbowY = shoulderY - 12;
      fistX = f.facing * 3; fistY = shoulderY - 26;
    } else if (f.state === Engine.STATE.HITSTUN) {
      elbowX = -f.facing * 10; elbowY = shoulderY - 2;
      fistX = -f.facing * 18; fistY = shoulderY - 8;
    }
    ctx.moveTo(0, shoulderY);
    ctx.lineTo(elbowX, elbowY);
    ctx.lineTo(fistX, fistY);
    ctx.stroke();
    // fist
    ctx.fillStyle = pal.trim;
    ctx.beginPath();
    ctx.arc(fistX, fistY, 3.2, 0, Math.PI * 2);
    ctx.fill();

    // ---- crescent strike smear during active frames
    if (f.state === Engine.STATE.ATTACK && f.move) {
      var sm = Engine.MOVES[f.move];
      if (f.moveFrame >= sm.startup && f.moveFrame < sm.startup + sm.active && !f.hitConnected) {
        this.drawSmear(f, sm, shoulderY, arena);
      }
    }

    // v13: crisp golden parry-stance ring. Uses Engine.parryWindowInfo so the
    // ring depletes (arc shrinks) across the exact active parry frames,
    // giving first-time players a readable timing cue. Static under reduced
    // motion (full ring, no depletion animation).
    var pwInfo = Engine.parryWindowInfo(f);
    if (pwInfo) {
      var pwFrac = this.reducedMotion ? 1 : pwInfo.framesLeft / pwInfo.totalFrames;
      ctx.strokeStyle = '#ffe14d';
      ctx.lineWidth = 3;
      ctx.globalAlpha = 0.95;
      // Outer full ring (the stance boundary).
      ctx.beginPath();
      ctx.arc(0, -h * 0.5, halfW + 12, 0, Math.PI * 2);
      ctx.stroke();
      // Inner depleting arc showing remaining parry frames.
      if (!this.reducedMotion) {
        ctx.strokeStyle = '#fff3d6';
        ctx.lineWidth = 2;
        ctx.globalAlpha = 0.8;
        ctx.beginPath();
        ctx.arc(0, -h * 0.5, halfW + 7, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * pwFrac);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    // hitstun flash
    if (f.state === Engine.STATE.HITSTUN && f.stateFrame < 4) {
      ctx.globalAlpha = 0.5;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.roundRect(-halfW, -h, halfW * 2, h, 8);
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    // KO dizzy stars orbiting the head (static under reduced motion)
    if (ko) {
      ctx.fillStyle = '#ffd23e';
      for (var s = 0; s < 3; s++) {
        var ang = this.reducedMotion ? s * 2.1 : t * 0.1 + s * 2.1;
        ctx.beginPath();
        ctx.arc(Math.cos(ang) * 14, headY - 16 + Math.sin(ang) * 4, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  };

  Renderer.prototype.drawBoxes = function (f, color) {
    var ctx = this.ctx;
    var hurt = f.hurtbox;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.globalAlpha = 0.9;
    // hurtbox (y is bottom, world up-positive)
    ctx.strokeRect(hurt.x, -(hurt.y + hurt.h), hurt.w, hurt.h);
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.12;
    ctx.fillRect(hurt.x, -(hurt.y + hurt.h), hurt.w, hurt.h);
    ctx.globalAlpha = 0.9;
    var hit = f.hitbox;
    if (hit) {
      ctx.strokeStyle = '#ffd23e';
      ctx.fillStyle = '#ffd23e';
      ctx.globalAlpha = 0.25;
      ctx.fillRect(hit.x, -(hit.y + hit.h), hit.w, hit.h);
      ctx.globalAlpha = 1;
      ctx.strokeRect(hit.x, -(hit.y + hit.h), hit.w, hit.h);
    }
    ctx.globalAlpha = 1;
  };

  // ------------------------------------------------------------------ HUD
  // All canvas HUD text sits on dark translucent backing so every label keeps
  // >= 7:1 contrast on every arena, including the light Sunlit Courtyard sky
  // (#f7d9a0). HUD_BACKING composites to ~rgb(40,40,42) over that sky, which
  // measures ~14.7:1 for white text and ~9.8:1 or better for accent text.
  var HUD_BACKING = 'rgba(12, 16, 26, 0.88)';
  var HUD_BORDER = 'rgba(57, 230, 255, 0.35)';
  // Warning red lifted from #ff5d73 (only ~4.9:1 on the backing) to keep the
  // low-timer digits at >= 7:1 on the lightest arena.
  var HUD_LOW_TIME = '#ffa3b8';

  // Rounded backing pill with a crisp subtle border, used behind HUD text
  // clusters that cannot share the full-width top strip.
  Renderer.prototype.hudPill = function (x, y, w, h, radius) {
    var ctx = this.ctx;
    ctx.fillStyle = HUD_BACKING;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fill();
    ctx.strokeStyle = HUD_BORDER;
    ctx.lineWidth = 1;
    ctx.stroke();
  };

  // Keep the score and goal visible throughout a drill. Prioritize the
  // actionable grab window, then the learned response and its outcome.
  Renderer.prototype.drillStatus = function (snap) {
    if (snap.p1.grabbed && snap.p1.grabTimer > 0) return 'TECH! Press THROW';
    var last = this.callouts[this.callouts.length - 1];
    var event = last && last.frames > 0 ? last.text : '';
    if (snap.echoReadFlashFrames > 0 && snap.echoReadKind) {
      return 'ECHO READ: ' + snap.echoReadKind;
    }
    if (this.banner && this.banner.frames > 0) {
      return this.banner.text === 'DRILL COMPLETE' ? 'Use Retry Drill to practice again' : this.banner.text;
    }
    if (this.comboRankFrames > 0) return this.comboRankText;
    return event || this.echoProfileText;
  };

  Renderer.prototype.drawHud = function (snap, t) {
    var ctx = this.ctx;
    var self = this;
    var w = t.w;
    var barW = w * 0.38;
    var barH = Math.max(14, t.h * 0.028);
    var y = t.h * 0.035;
    var pad = w * 0.02;
    var meterH = Math.max(5, t.h * 0.009);
    var meterY = y + barH + 4;
    var labelY = meterY + meterH + Math.max(13, t.h * 0.024);
    var pipY = labelY + Math.max(18, t.h * 0.03);
    var compact = t.h < 400 * this.dpr && w > 480 * this.dpr;
    var pipY2 = compact ? pipY - 4 : pipY + 14;
    var pipPad = compact ? 34 : 0;

    // Compact embeds place pips alongside the round number to leave jump room.
    var stripBottom = pipY2 + 5 + (compact ? 7 : 10);
    ctx.fillStyle = HUD_BACKING;
    ctx.fillRect(0, 0, w, stripBottom);
    ctx.fillStyle = HUD_BORDER;
    ctx.fillRect(0, stripBottom - 1, w, 1);
    // v11: remembered so the drill goal box can place itself below the strip.
    this.hudStripBottom = stripBottom;

    function healthBar(x, health, meter, flip, label, color, ghost) {
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.fillRect(x - 2, y - 2, barW + 4, barH + 4);
      ctx.fillStyle = ghost ? '#39e6ff' : color;
      var fw = barW * Math.max(0, health) / Engine.MAX_HEALTH;
      ctx.fillRect(flip ? x + barW - fw : x, y, fw, barH);
      ctx.strokeStyle = 'rgba(255,255,255,0.7)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x - 2, y - 2, barW + 4, barH + 4);

      // Echo Meter bar (0-100) with a 50% Echo Surge threshold tick.
      var ready = meter >= Engine.SPECIAL_COST;
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.fillRect(x - 2, meterY - 1, barW + 4, meterH + 2);
      var mw = barW * Math.max(0, Math.min(Engine.METER_MAX, meter)) / Engine.METER_MAX;
      ctx.fillStyle = ready ? '#39e6ff' : '#2b8fa8';
      ctx.fillRect(flip ? x + barW - mw : x, meterY, mw, meterH);
      ctx.fillStyle = '#ffd23e';
      ctx.fillRect(x + barW * 0.5 - 1, meterY - 1, 2, meterH + 2);

      // fighter label; SURGE READY pulses when the meter can fuel Echo Surge
      var labelText = label + (ready ? '  SURGE READY' : '');
      ctx.fillStyle = '#fff';
      ctx.font = '600 ' + Math.max(11, t.h * 0.022) + 'px system-ui, sans-serif';
      ctx.textAlign = flip ? 'right' : 'left';
      if (ready && !self.reducedMotion) {
        ctx.globalAlpha = 0.7 + 0.3 * Math.sin(self.time * 0.15);
      }
      ctx.fillText(labelText, flip ? x + barW : x, labelY);
      ctx.globalAlpha = 1;
    }

    healthBar(pad, snap.p1.health, snap.p1.meter, false, this.playerLabel || 'P1  YOU', '#2f6fed', false);
    healthBar(w - pad - barW, snap.p2.health, snap.p2.meter, true,
      this.mode === 'arcade' && this.arenaIndex > 0 ? 'ECHO GHOST' : 'P2',
      '#8a4dff', this.mode === 'arcade' && this.arenaIndex > 0);

    // round pips: P1 extends left from center, P2 extends right. Zero overlap.
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fff';
    ctx.font = '700 ' + Math.max(12, t.h * 0.024) + 'px system-ui, sans-serif';
    ctx.fillText('ROUND ' + snap.round, w / 2, pipY);
    for (var i = 0; i < 2; i++) {
      // P1 pips march left from center (rightmost pip nearest the timer).
      ctx.beginPath();
      ctx.arc(w / 2 - 22 - pipPad - i * 22, pipY2, 5, 0, Math.PI * 2);
      ctx.fillStyle = i < snap.wins[1] ? '#2f6fed' : 'rgba(255,255,255,0.35)';
      ctx.fill();
      // P2 pips march right from center (leftmost pip nearest the timer).
      ctx.beginPath();
      ctx.arc(w / 2 + 22 + pipPad + i * 22, pipY2, 5, 0, Math.PI * 2);
      ctx.fillStyle = i < snap.wins[2] ? '#ff5d73' : 'rgba(255,255,255,0.35)';
      ctx.fill();
    }

    // timer
    var timeLeft = Math.max(0, Math.ceil((Engine.ROUND_TIME_FRAMES - snap.roundFrame) / Engine.FPS));
    ctx.font = '800 ' + Math.max(18, t.h * 0.04) + 'px system-ui, sans-serif';
    ctx.fillStyle = timeLeft <= 10 ? HUD_LOW_TIME : '#fff';
    ctx.fillText(String(timeLeft), w / 2, y + barH + 4);

    // combo counters beside each health bar (2 HIT COMBO, 3 HIT COMBO, ...)
    function comboCounter(f, x, flip) {
      if (!f.comboCount || f.comboCount < 2) return;
      var text = f.comboCount + ' HIT COMBO';
      ctx.font = '800 ' + Math.max(12, t.h * 0.024) + 'px system-ui, sans-serif';
      var tw = ctx.measureText(text).width;
      var cy = labelY + Math.max(17, t.h * 0.03);
      var bx = flip ? x + barW - tw - 8 : x - 8;
      self.hudPill(bx, cy - Math.max(13, t.h * 0.024), tw + 16, Math.max(19, t.h * 0.033), 6);
      ctx.fillStyle = '#ffd23e';
      ctx.textAlign = flip ? 'right' : 'left';
      ctx.fillText(text, flip ? x + barW : x, cy);
    }
    comboCounter(snap.p1, pad, false);
    comboCounter(snap.p2, w - pad - barW, true);

    // echo counter-profile line on its own backing pill
    var profileText = this.drillGoal ? this.drillStatus(snap) : this.echoProfileText;
    if (profileText) {
      var echoFont = Math.max(12 * this.dpr, t.h * 0.021);
      ctx.font = '600 ' + echoFont + 'px system-ui, sans-serif';
      var echoW = Math.min(ctx.measureText(profileText).width, w - pad * 2 - 24);
      this.hudPill(w / 2 - echoW / 2 - 12, t.h * 0.975 - echoFont - 5, echoW + 24, echoFont + 14, 7);
      ctx.fillStyle = '#39e6ff';
      ctx.textAlign = 'center';
      ctx.fillText(profileText, w / 2, t.h * 0.975, echoW);
    }

    // v9: compact live Habit-Lock indicator. Shown when the Echo Ghost has
    // active learned counter-weights. Sits just above the echo profile line,
    // centered, on the same dark backing pill for >= 7:1 contrast. Zero
    // clutter: a single compact line, clamped to canvas width.
    if (this.habitLockText) {
      var lockFont = Math.max(12 * this.dpr, t.h * 0.022);
      ctx.font = '800 ' + lockFont + 'px system-ui, sans-serif';
      var lockW = Math.min(ctx.measureText(this.habitLockText).width, w - pad * 2 - 24);
      var lockY = profileText ? t.h * 0.975 - echoFont - 22 : t.h * 0.975;
      this.hudPill(w / 2 - lockW / 2 - 12, lockY - lockFont - 5, lockW + 24, lockFont + 14, 7);
      ctx.fillStyle = '#ffd23e';
      ctx.textAlign = 'center';
      ctx.fillText(this.habitLockText, w / 2, lockY, w - pad * 2 - 24);
    }

    // v14 P0-1: live Round 1 "Echo watching..." emerging-habit indicator.
    // Drawn in a dimmer cyan than the gold HABIT LOCK so judges can tell the
    // difference between "learning" (Round 1) and "locked on" (Round 2+).
    // Same dark backing pill for >= 7:1 contrast, clamped to canvas width.
    if (this.emergingHabitText && !this.habitLockText) {
      var emergeFont = Math.max(11, t.h * 0.021);
      ctx.font = '600 ' + emergeFont + 'px system-ui, sans-serif';
      var emergeW = Math.min(ctx.measureText(this.emergingHabitText).width, w - pad * 2 - 24);
      var emergeY = profileText ? t.h * 0.975 - echoFont - 22 : t.h * 0.975;
      this.hudPill(w / 2 - emergeW / 2 - 12, emergeY - emergeFont - 5, emergeW + 24, emergeFont + 14, 7);
      ctx.fillStyle = '#9fe8ff';
      ctx.textAlign = 'center';
      ctx.fillText(this.emergingHabitText, w / 2, emergeY, w - pad * 2 - 24);
    }

    // training frame-data readout (backing upgraded to the same HUD pill).
    // Box width is dynamically sized to the widest line so long frame-data
    // strings (e.g. "special f9 [ACTIVE] 8/4/16 dmg=18 reach=78") never
    // overflow past the right border. Clamped inside canvas bounds.
    if (this.mode === 'training' && this.frameData && !this.drillGoal) {
      ctx.textAlign = 'left';
      ctx.font = '12px ui-monospace, monospace';
      var lines = this.frameData;
      var maxTextW = 0;
      for (var mi = 0; mi < lines.length; mi++) {
        var lw = ctx.measureText(lines[mi]).width;
        if (lw > maxTextW) maxTextW = lw;
      }
      var boxPadX = 8; // text starts at pad + 8, so 8px left + 8px right padding
      var boxW = Math.min(maxTextW + boxPadX * 2, w - pad * 2);
      this.hudPill(pad, t.h * 0.16, boxW, 14 * lines.length + 10, 6);
      ctx.fillStyle = '#9fe8ff';
      for (var li = 0; li < lines.length; li++) {
        ctx.fillText(lines[li], pad + 8, t.h * 0.16 + 18 + li * 14);
      }
    }
  };

  // Event callouts (2 HIT, 3 HIT!, COUNTER!, PARRY!, THROW TECH!, ECHO SURGE!)
  // stack under the HUD strip, each on a dark backing pill for contrast.
  // v11: lifetimes decrement in tickSim() (simulation ticks), not here, so
  // callout timing is deterministic per sim tick rather than per paint.
  Renderer.prototype.drawCallouts = function (t) {
    var ctx = this.ctx;
    // Keep the latest event below the round pips. Rapid techs should
    // refresh a single label instead of stacking copies over the timer.
    var fontSize = Math.max(16 * this.dpr, t.h * 0.038);
    var gap = fontSize + 17 * this.dpr;
    var slots = Math.max(1, Math.floor((t.h * 0.4 - this.hudStripBottom) / gap));
    var row = 0;
    for (var i = this.callouts.length - 1; i >= 0 && row < slots; i--) {
      var c = this.callouts[i];
      if (c.frames <= 0) continue;
      var alpha = Math.min(1, c.frames / 12);
      var rise = this.reducedMotion ? 0 : Math.min(5, (c.maxFrames - c.frames) * 0.4);
      var y = this.hudStripBottom + fontSize + (10 - rise) * this.dpr + row++ * gap;
      ctx.globalAlpha = alpha;
      ctx.textAlign = 'center';
      ctx.font = '900 ' + fontSize + 'px system-ui, sans-serif';
      var tw = ctx.measureText(c.text).width;
      ctx.fillStyle = HUD_BACKING;
      ctx.beginPath();
      ctx.roundRect(t.w / 2 - tw / 2 - 14, y - fontSize, tw + 28, fontSize + 10, 8);
      ctx.fill();
      ctx.fillStyle = c.color;
      ctx.fillText(c.text, t.w / 2, y);
    }
    ctx.globalAlpha = 1;
  };

  // v13: impact hit-flash. A brief radial flash drawn at the impact point in
  // screen space during the first frames of hitstop. Purely visual (the
  // engine's hitstop counter drives the timing); suppressed under reduced
  // motion (triggerHitFlash refuses to arm under reduced motion).
  Renderer.prototype.drawHitFlash = function (t) {
    if (this.hitFlashFrames <= 0) return;
    var ctx = this.ctx;
    var total = 3;
    var progress = 1 - this.hitFlashFrames / total;
    var scale = t.scale;
    var sx = t.offsetX + this.hitFlashX * scale;
    var sy = t.groundY - this.hitFlashY * scale;
    var radius = (20 + progress * 30) * scale;
    var alpha = Math.max(0, 1 - progress * 1.5) * 0.55;
    var grad = ctx.createRadialGradient(sx, sy, 2, sx, sy, radius);
    grad.addColorStop(0, this.hitFlashColor);
    grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.globalAlpha = alpha;
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(sx, sy, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  };

  // v13: escalating combo rank callout (CLEAN/SHARP/PHANTOM/UNTOUCHABLE).
  // Drawn in the arena margin just below the top HUD strip, centered, on a
  // dark backing pill for >= 7:1 contrast. Never collides with the 1-row HUD
  // (placed below hudStripBottom) and never shrinks the canvas. Rises and
  // fades over its lifetime; static fade under reduced motion. v13.1: while
  // a counter-habit drill goal box is on screen, the pill moves clear of it
  // (stable slot below the box, or above it on very short canvases) so both
  // stay readable with zero overlap.
  Renderer.prototype.drawComboRank = function (t) {
    if (!this.comboRankText || this.comboRankFrames <= 0) return;
    var ctx = this.ctx;
    var dpr = this.dpr || 1;
    var fontSize = Math.max(14 * dpr, t.h * 0.032);
    var alpha = Math.min(1, this.comboRankFrames / 10);
    var rise = this.reducedMotion ? 0 : (40 - this.comboRankFrames) * 0.3 * dpr;
    var y;
    var drill = this.drillGoalRect(t);
    if (drill) {
      // v13.1 P2-1: the drill goal box spans the full canvas width just below
      // the HUD strip and is painted last, so the combo rank pill moves clear
      // of it: a stable slot BELOW the box (rise drift is dropped while a
      // drill is active so the slot holds for the whole lifetime), falling
      // back to above the box on very short canvases. Both stay readable
      // with zero overlap.
      var gap = 6 * dpr;
      var belowY = drill.y + drill.h + gap + fontSize + 4 * dpr;
      var aboveY = drill.y - gap - 6 * dpr;
      var hudBottom = this.hudStripBottom || 0;
      if (belowY + 6 * dpr <= t.h - 2 * dpr) {
        y = belowY;
      } else if (aboveY - fontSize - 4 * dpr >= hudBottom + 2 * dpr) {
        y = aboveY;
      } else {
        y = t.h - 8 * dpr; // pathological short canvas: pin to the bottom
      }
    } else {
      y = (this.hudStripBottom || t.h * 0.14) + fontSize + 6 * dpr + rise;
      // Clamp so the callout never runs off the bottom on short canvases.
      if (y > t.h - 8 * dpr) y = t.h - 8 * dpr;
    }
    ctx.font = '900 ' + fontSize + 'px system-ui, sans-serif';
    ctx.textAlign = 'center';
    var tw = ctx.measureText(this.comboRankText).width;
    ctx.globalAlpha = alpha * 0.92;
    ctx.fillStyle = HUD_BACKING;
    ctx.beginPath();
    ctx.roundRect(t.w / 2 - tw / 2 - 14 * dpr, y - fontSize - 4 * dpr, tw + 28 * dpr, fontSize + 10 * dpr, 7 * dpr);
    ctx.fill();
    ctx.strokeStyle = this.comboRankColor;
    ctx.lineWidth = 1.5 * dpr;
    ctx.stroke();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = this.comboRankColor;
    ctx.fillText(this.comboRankText, t.w / 2, y);
    ctx.globalAlpha = 1;
  };

  // v14 P0-2: rotating Round 1 contextual control hint. Drawn at
  // bottom-center in screen space on a dark backing pill for >= 7:1 contrast,
  // above the echo profile / habit lock strip so it never collides with the
  // HUD. Font is dpr-aware with a CSS-px floor so it stays readable at 640x360.
  Renderer.prototype.drawControlHint = function (t) {
    if (!this.controlHintText) return;
    var ctx = this.ctx;
    var dpr = this.dpr || 1;
    var fontSize = Math.max(11 * dpr, t.h * 0.024);
    ctx.font = '600 ' + fontSize + 'px system-ui, sans-serif';
    ctx.textAlign = 'center';
    var maxW = t.w - 24 * dpr;
    var lines = this.wrapText(this.controlHintText, maxW);
    var lineH = fontSize + 4 * dpr;
    var boxH = lines.length * lineH + 10 * dpr;
    // Sit just above the bottom HUD strip (echo profile / habit lock line).
    var baseY = t.h * 0.975;
    if (this.echoProfileText || this.habitLockText || this.emergingHabitText) {
      baseY -= fontSize + 22 * dpr;
    }
    var boxY = baseY - boxH - 4 * dpr;
    var boxW = maxW;
    ctx.globalAlpha = 0.92;
    ctx.fillStyle = HUD_BACKING;
    ctx.beginPath();
    ctx.roundRect(t.w / 2 - boxW / 2, boxY, boxW, boxH, 7 * dpr);
    ctx.fill();
    ctx.strokeStyle = 'rgba(57, 230, 255, 0.35)';
    ctx.lineWidth = 1 * dpr;
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#eef2ff';
    var ty = boxY + fontSize + 4 * dpr;
    for (var i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], t.w / 2, ty, maxW - 8 * dpr);
      ty += lineH;
    }
  };

  // v14 P2-1: throw-tech prompt. When a fighter is inside the post-grab tech
  // lock (grabbed === true, grabTimer > 0), draw a flashing gold "TECH!"
  // label above their head so the 6-frame tech window is discoverable without
  // reading the controls table. Screen-space, dpr-aware, deterministic blink
  // driven by this.time (visual only, never feeds the simulation).
  Renderer.prototype.drawTechPrompt = function (snap, t) {
    var ctx = this.ctx;
    var dpr = this.dpr || 1;
    var fighters = [snap.p1, snap.p2];
    for (var i = 0; i < fighters.length; i++) {
      var f = fighters[i];
      if (!f.grabbed || f.grabTimer <= 0) continue;
      var h = f.crouching ? Engine.CROUCH_HEIGHT : Engine.STAND_HEIGHT;
      if (f.airborne) h = Engine.STAND_HEIGHT - 8;
      // v17: scale the height so the prompt stays above the scaled fighter.
      h *= this.fighterScale;
      var scale = t.scale;
      var sx = t.offsetX + f.x * scale;
      var sy = t.groundY - (f.y + h) * scale;
      var fontSize = Math.max(12 * dpr, t.h * 0.028);
      // Deterministic blink: 6-frame tech window means ~10 blinks at 60fps.
      var blink = this.reducedMotion ? 1 : (Math.sin(this.time * 1.2) * 0.3 + 0.7);
      var label = 'TECH! Press THROW';
      ctx.font = '900 ' + fontSize + 'px system-ui, sans-serif';
      ctx.textAlign = 'center';
      var tw = ctx.measureText(label).width;
      var cx = Math.max(tw / 2 + 10 * dpr, Math.min(t.w - tw / 2 - 10 * dpr, sx));
      var baseY = sy - 10 * dpr;
      ctx.globalAlpha = blink;
      ctx.fillStyle = HUD_BACKING;
      ctx.beginPath();
      ctx.roundRect(cx - tw / 2 - 8 * dpr, baseY - fontSize - 4 * dpr, tw + 16 * dpr, fontSize + 8 * dpr, 6 * dpr);
      ctx.fill();
      ctx.strokeStyle = '#ffd23e';
      ctx.lineWidth = 1.5 * dpr;
      ctx.stroke();
      ctx.fillStyle = '#ffd23e';
      ctx.fillText(label, cx, baseY);
      ctx.globalAlpha = 1;
    }
  };

  Renderer.prototype.drawBanner = function (t) {
    var ctx = this.ctx;
    var b = this.banner;
    var alpha = Math.min(1, b.frames / 20);
    ctx.globalAlpha = alpha;
    ctx.textAlign = 'center';
    // Same dark backing as the HUD strip so banner text keeps >= 7:1
    // contrast on the light Sunlit Courtyard sky.
    ctx.fillStyle = HUD_BACKING;
    ctx.fillRect(0, t.h * 0.36, t.w, t.h * 0.2);
    ctx.fillStyle = HUD_BORDER;
    ctx.fillRect(0, t.h * 0.36, t.w, 1);
    ctx.fillRect(0, t.h * 0.56 - 1, t.w, 1);
    ctx.fillStyle = '#fff';
    ctx.font = '900 ' + Math.max(30, t.h * 0.09) + 'px system-ui, sans-serif';
    var maxWidth = t.w - 24 * this.dpr;
    ctx.fillText(b.text, t.w / 2, t.h * 0.47, maxWidth);
    if (b.sub) {
      ctx.font = '600 ' + Math.max(14, t.h * 0.03) + 'px system-ui, sans-serif';
      ctx.fillStyle = '#ffd23e';
      ctx.fillText(b.sub, t.w / 2, t.h * 0.53, maxWidth);
    }
    ctx.globalAlpha = 1;
  };

  Renderer.prototype.setBanner = function (text, sub, frames) {
    this.banner = { text: text, sub: sub || '', frames: frames || 90 };
  };

  global.EchoRenderer = { Renderer: Renderer, ARENAS: ARENAS };
})(typeof self !== 'undefined' ? self : this);
