/*
 * Echo Bout: engine.js
 * Pure deterministic fixed-timestep (60 Hz) fighting-game simulation.
 * ZERO DOM dependencies: runs identically in browser (global EchoEngine)
 * and Node (module.exports) so full bouts can be unit-tested headlessly.
 */
(function (global, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    global.EchoEngine = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var FPS = 60;
  var FRAME_MS = 1000 / FPS;

  // ---------------------------------------------------------------- constants
  var STAGE_WIDTH = 960;          // logical simulation units
  var GROUND_Y = 0;               // fighters stand on y = 0 (y grows upward)
  var GRAVITY = 0.9;              // units / frame^2
  var JUMP_VELOCITY = 15.5;
  var WALK_SPEED = 3.1;
  var BACK_WALK_SPEED = 2.4;
  var DASH_SPEED = 7.5;
  var DASH_FRAMES = 12;
  var PARRY_WINDOW = 8;           // first N frames of a dash count as parry stance
  var PARRY_PUNISH_FRAMES = 26;   // extra recovery attacker suffers when parried
  var CROUCH_HEIGHT = 44;
  var STAND_HEIGHT = 80;
  var FIGHTER_HALF_WIDTH = 17;
  var ROUND_INTRO_FRAMES = 100;   // "READY" + "FIGHT" banner
  var READY_FRAME = 60;           // "READY" cue within intro (ROUND_INTRO_FRAMES - 40)
  var ROUND_TIME_FRAMES = 60 * 60; // 60 second rounds
  var MAX_HEALTH = 100;
  var HITSTOP_LIGHT = 5;          // impact freeze frames on clean light hit
  var HITSTOP_HEAVY = 8;          // impact freeze frames on clean heavy hit
  var HITSTOP_BLOCK = 3;          // impact freeze frames on blocked strike
  var MAX_PARTICLES = 80;         // cap on simultaneously live hit-spark particles

  // Frame data. startup = invulnerable whiff frames before hitbox goes active,
  // active = frames the hitbox exists, recovery = punishable whiff frames.
  var MOVES = {
    light: {
      name: 'Light Strike',
      startup: 4, active: 3, recovery: 8,
      damage: 6, chip: 0,
      hitstun: 13, blockstun: 9,
      reach: 50, hitHeight: 58, hitBoxHeight: 18, hitBoxWidth: 30,
      moveForward: 1.2,
      height: 'high' // stopped by any guard (standing back-guard or crouch-block)
    },
    heavy: {
      name: 'Heavy Strike',
      startup: 10, active: 4, recovery: 17,
      damage: 14, chip: 2,
      hitstun: 22, blockstun: 13,
      reach: 66, hitHeight: 40, hitBoxHeight: 26, hitBoxWidth: 38,
      moveForward: 2.0,
      height: 'low' // beats standing back-guard; only crouch-block or parry stops it
    }
  };

  var STATE = {
    IDLE: 'idle',
    WALK_F: 'walkF',
    WALK_B: 'walkB',
    CROUCH: 'crouch',
    JUMP: 'jump',
    ATTACK: 'attack',
    HITSTUN: 'hitstun',
    BLOCKSTUN: 'blockstun',
    DASH: 'dash',
    KO: 'ko'
  };

  // ------------------------------------------------------------- deterministic RNG
  // mulberry32: seeded, reproducible across platforms.
  function makeRng(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ------------------------------------------------------------------- fighter
  function Fighter(id, x, facing) {
    this.id = id;
    this.x = x;
    this.y = 0;
    this.vx = 0;
    this.vy = 0;
    this.facing = facing; // +1 faces right, -1 faces left
    this.health = MAX_HEALTH;
    this.state = STATE.IDLE;
    this.stateFrame = 0;      // frames spent in current state
    this.move = null;         // active move key ('light' | 'heavy')
    this.moveFrame = 0;       // frames since attack start
    this.hitConnected = false;
    this.stunFrames = 0;
    this.airborne = false;
    this.crouching = false;
    this.blocking = false;
    this.parryActive = false;
    this.dashFrame = 0;
    this.comboCount = 0;
    this.totalDamageDealt = 0;
    this.attacksThrown = 0;
  }

  Fighter.prototype.reset = function (x, facing) {
    this.x = x; this.y = 0; this.vx = 0; this.vy = 0;
    this.facing = facing;
    this.health = MAX_HEALTH;
    this.state = STATE.IDLE;
    this.stateFrame = 0;
    this.move = null; this.moveFrame = 0; this.hitConnected = false;
    this.stunFrames = 0;
    this.airborne = false; this.crouching = false; this.blocking = false;
    this.parryActive = false; this.dashFrame = 0;
    this.comboCount = 0;
    this.totalDamageDealt = 0;
    this.attacksThrown = 0;
  };

  Fighter.prototype.hurtbox = function () {
    // {x, y, w, h} in world coords; y is the BOTTOM of the box.
    var h = this.crouching ? CROUCH_HEIGHT : STAND_HEIGHT;
    if (this.airborne) h = STAND_HEIGHT - 8;
    return {
      x: this.x - FIGHTER_HALF_WIDTH,
      y: this.y,
      w: FIGHTER_HALF_WIDTH * 2,
      h: h
    };
  };

  Fighter.prototype.hitbox = function () {
    // Active hitbox while attacking, else null. World coords, y = bottom.
    if (this.state !== STATE.ATTACK || !this.move) return null;
    var m = MOVES[this.move];
    if (this.moveFrame < m.startup || this.moveFrame >= m.startup + m.active) return null;
    if (this.hitConnected) return null;
    var w = m.hitBoxWidth;
    var x = this.facing === 1 ? this.x + FIGHTER_HALF_WIDTH : this.x - FIGHTER_HALF_WIDTH - w;
    return {
      x: x,
      y: this.y + m.hitHeight - m.hitBoxHeight,
      w: w,
      h: m.hitBoxHeight,
      move: this.move
    };
  };

  Fighter.prototype.canAct = function () {
    return this.state === STATE.IDLE || this.state === STATE.WALK_F ||
      this.state === STATE.WALK_B || this.state === STATE.CROUCH ||
      this.state === STATE.JUMP;
  };

  Fighter.prototype.isAttackActive = function () {
    if (this.state !== STATE.ATTACK || !this.move) return false;
    var m = MOVES[this.move];
    return this.moveFrame >= m.startup && this.moveFrame < m.startup + m.active && !this.hitConnected;
  };

  Fighter.prototype.isAttackRecovery = function () {
    if (this.state !== STATE.ATTACK || !this.move) return false;
    var m = MOVES[this.move];
    return this.moveFrame >= m.startup + m.active;
  };

  // ------------------------------------------------------------------ geometry
  function rectsOverlap(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

  // --------------------------------------------------------------------- match
  // A Match owns two fighters and the round state machine.
  // step(p1Input, p2Input) advances exactly one frame (1/60 s).
  // Inputs: {left,right,up,down,light,heavy,dash} booleans (edge-triggered
  // buttons should be true only on the frame pressed; held directions may stay true).
  function Match(opts) {
    opts = opts || {};
    this.p1 = new Fighter(1, opts.p1x != null ? opts.p1x : STAGE_WIDTH / 2 - 120, 1);
    this.p2 = new Fighter(2, opts.p2x != null ? opts.p2x : STAGE_WIDTH / 2 + 120, -1);
    this.frame = 0;
    this.roundFrame = 0;
    this.phase = 'intro'; // intro -> fight -> roundEnd -> (next round) / matchEnd
    this.phaseFrame = 0;
    this.round = 1;
    this.winner = null;       // fighter id when phase === 'roundEnd'/'matchEnd'
    this.matchWinner = null;
    this.roundsToWin = opts.roundsToWin || 2;
    this.wins = { 1: 0, 2: 0 };
    this.lastHit = null;      // {by, move, blocked, parried, frame}
    this.events = [];         // per-frame event log (cleared each step)
    this.rng = makeRng(opts.seed != null ? opts.seed : 12345);
    this.timeoutWinner = null;
    this.hitstopFrames = 0;      // impact freeze frames remaining (deterministic counter)
    this.particles = [];         // live hit-spark particles (deterministic, seeded RNG)
  }

  Match.prototype.emit = function (type, data) {
    var e = { type: type, frame: this.frame };
    if (data) for (var k in data) e[k] = data[k];
    this.events.push(e);
  };

  Match.prototype.step = function (in1, in2) {
    this.events = [];
    this.frame++;
    this.phaseFrame++;

    // Particles animate every frame, even during hitstop, intro, and roundEnd,
    // so impact visuals stay alive while fighter physics is frozen.
    this.updateParticles();

    if (this.phase === 'intro') {
      // roundFrame deliberately NOT incremented during intro: the round
      // timer holds at 60 until FIGHT begins (no 59 -> 60 snap).
      if (this.phaseFrame === READY_FRAME) this.emit('ready');
      if (this.phaseFrame >= ROUND_INTRO_FRAMES) {
        this.phase = 'fight';
        this.phaseFrame = 0;
        this.roundFrame = 0;
        this.emit('fight');
      }
      return this.snapshot();
    }

    if (this.phase === 'roundEnd' || this.phase === 'matchEnd') {
      // Let KO animation settle; fighters drift to ground.
      this.settleFighter(this.p1);
      this.settleFighter(this.p2);
      return this.snapshot();
    }

    // ---- fight phase ----
    this.roundFrame++;

    // Hitstop: freeze both fighters on impact for a few frames to sell
    // weight. Pure counter, zero Math.random, fully deterministic. Particles
    // and the frame counter keep advancing above so sparks stay alive.
    if (this.hitstopFrames > 0) {
      this.hitstopFrames--;
      return this.snapshot();
    }

    this.updateFighter(this.p1, in1 || {}, this.p2, in2 || {});
    this.updateFighter(this.p2, in2 || {}, this.p1, in1 || {});
    this.resolvePush();
    this.resolveCombat(this.p1, this.p2);
    this.resolveCombat(this.p2, this.p1);
    this.updateFacing();
    this.checkRoundEnd();
    return this.snapshot();
  };

  Match.prototype.settleFighter = function (f) {
    if (f.airborne) {
      f.vy -= GRAVITY;
      f.y += f.vy;
      if (f.y <= 0) { f.y = 0; f.vy = 0; f.airborne = false; }
    }
    f.stateFrame++;
  };

  Match.prototype.updateFacing = function () {
    // Fighters always face each other when actionable.
    if (this.p1.canAct() && this.p2.x !== this.p1.x) {
      this.p1.facing = this.p2.x >= this.p1.x ? 1 : -1;
    }
    if (this.p2.canAct() && this.p1.x !== this.p2.x) {
      this.p2.facing = this.p1.x >= this.p2.x ? 1 : -1;
    }
  };

  Match.prototype.updateFighter = function (f, input, opp, oppInput) {
    f.stateFrame++;
    var m;

    switch (f.state) {
      case STATE.HITSTUN:
      case STATE.BLOCKSTUN:
        f.stunFrames--;
        f.x += f.vx;
        f.vx *= 0.85;
        if (f.airborne) {
          f.vy -= GRAVITY; f.y += f.vy;
          if (f.y <= 0) { f.y = 0; f.vy = 0; f.airborne = false; }
        }
        if (f.stunFrames <= 0) {
          f.state = f.airborne ? STATE.JUMP : STATE.IDLE;
          f.stateFrame = 0;
          f.blocking = false;
        }
        f.x = clamp(f.x, FIGHTER_HALF_WIDTH, STAGE_WIDTH - FIGHTER_HALF_WIDTH);
        return;

      case STATE.ATTACK:
        f.moveFrame++;
        m = MOVES[f.move];
        // slight forward drift on startup
        if (f.moveFrame <= m.startup) f.x += f.facing * m.moveForward;
        if (f.moveFrame >= m.startup + m.active + m.recovery) {
          f.state = f.airborne ? STATE.JUMP : STATE.IDLE;
          f.stateFrame = 0;
          f.move = null; f.moveFrame = 0; f.hitConnected = false;
        }
        f.x = clamp(f.x, FIGHTER_HALF_WIDTH, STAGE_WIDTH - FIGHTER_HALF_WIDTH);
        if (f.airborne) {
          f.vy -= GRAVITY; f.y += f.vy;
          if (f.y <= 0) { f.y = 0; f.vy = 0; f.airborne = false; }
        }
        return;

      case STATE.DASH:
        f.dashFrame++;
        f.x += f.facing * DASH_SPEED * (1 - f.dashFrame / (DASH_FRAMES + 4));
        f.parryActive = f.dashFrame <= PARRY_WINDOW;
        if (f.dashFrame >= DASH_FRAMES) {
          f.state = STATE.IDLE; f.stateFrame = 0; f.parryActive = false;
        }
        f.x = clamp(f.x, FIGHTER_HALF_WIDTH, STAGE_WIDTH - FIGHTER_HALF_WIDTH);
        return;

      case STATE.KO:
        if (f.airborne) {
          f.vy -= GRAVITY; f.y += f.vy;
          if (f.y <= 0) { f.y = 0; f.vy = 0; f.airborne = false; }
        }
        f.x += f.vx; f.vx *= 0.9;
        f.x = clamp(f.x, FIGHTER_HALF_WIDTH, STAGE_WIDTH - FIGHTER_HALF_WIDTH);
        return;
    }

    // ---- actionable states: idle / walk / crouch / jump ----
    f.blocking = false;
    f.crouching = false;

    if (f.airborne) {
      // air control: light drift only
      if (input.left) f.vx = -WALK_SPEED * 0.6;
      else if (input.right) f.vx = WALK_SPEED * 0.6;
      else f.vx *= 0.9;
      f.x += f.vx;
      f.vy -= GRAVITY;
      f.y += f.vy;
      if (f.y <= 0) {
        f.y = 0; f.vy = 0; f.vx = 0; f.airborne = false;
        f.state = STATE.IDLE; f.stateFrame = 0;
        this.emit('land', { id: f.id });
      } else {
        f.state = STATE.JUMP;
      }
      // air attacks
      if (input.light && f.canAct()) this.startAttack(f, 'light');
      else if (input.heavy && f.canAct()) this.startAttack(f, 'heavy');
      f.x = clamp(f.x, FIGHTER_HALF_WIDTH, STAGE_WIDTH - FIGHTER_HALF_WIDTH);
      return;
    }

    // ground actions
    if (input.down) {
      f.crouching = true;
      f.blocking = true; // holding down guards (crouch-block)
      f.state = STATE.CROUCH;
    } else if (input.left || input.right) {
      var dir = input.left ? -1 : 1;
      var forward = dir === f.facing;
      f.x += dir * (forward ? WALK_SPEED : BACK_WALK_SPEED);
      f.state = forward ? STATE.WALK_F : STATE.WALK_B;
      // Holding back (away from opponent) = standing guard: stops highs,
      // but lows (heavy) blow through it; crouch-block (down) stops all.
      if (!forward) f.blocking = true;
    } else {
      f.state = STATE.IDLE;
    }

    if (input.up) {
      f.vy = JUMP_VELOCITY;
      f.airborne = true;
      f.state = STATE.JUMP;
      f.stateFrame = 0;
      this.emit('jump', { id: f.id });
    } else if (input.dash && f.canAct()) {
      f.state = STATE.DASH;
      f.stateFrame = 0;
      f.dashFrame = 0;
      f.parryActive = true;
      this.emit('dash', { id: f.id });
    } else if (input.light && f.canAct()) {
      this.startAttack(f, 'light');
    } else if (input.heavy && f.canAct()) {
      this.startAttack(f, 'heavy');
    }

    f.x = clamp(f.x, FIGHTER_HALF_WIDTH, STAGE_WIDTH - FIGHTER_HALF_WIDTH);
  };

  Match.prototype.startAttack = function (f, moveKey) {
    f.state = STATE.ATTACK;
    f.stateFrame = 0;
    f.move = moveKey;
    f.moveFrame = 0;
    f.hitConnected = false;
    f.attacksThrown++;
    this.emit('attack', { id: f.id, move: moveKey });
  };

  Match.prototype.resolvePush = function () {
    // Bodies cannot overlap: push both apart evenly.
    var dx = this.p2.x - this.p1.x;
    var minDist = FIGHTER_HALF_WIDTH * 2;
    if (Math.abs(dx) < minDist && this.p1.y === this.p2.y) {
      var push = (minDist - Math.abs(dx)) / 2;
      var s = dx >= 0 ? 1 : -1;
      this.p1.x -= s * push;
      this.p2.x += s * push;
      this.p1.x = clamp(this.p1.x, FIGHTER_HALF_WIDTH, STAGE_WIDTH - FIGHTER_HALF_WIDTH);
      this.p2.x = clamp(this.p2.x, FIGHTER_HALF_WIDTH, STAGE_WIDTH - FIGHTER_HALF_WIDTH);
    }
  };

  Match.prototype.resolveCombat = function (attacker, defender) {
    var hb = attacker.hitbox();
    if (!hb) return;
    var hurt = defender.hurtbox();
    if (!rectsOverlap(hb, hurt)) return;

    var m = MOVES[hb.move];
    attacker.hitConnected = true;

    // Contact point: center of the hitbox/hurtbox overlap region.
    var ox1 = Math.max(hb.x, hurt.x);
    var oy1 = Math.max(hb.y, hurt.y);
    var ox2 = Math.min(hb.x + hb.w, hurt.x + hurt.w);
    var oy2 = Math.min(hb.y + hb.h, hurt.y + hurt.h);
    var contactX = (ox1 + ox2) / 2;
    var contactY = (oy1 + oy2) / 2;

    // Parry: defender in parry stance windows beats the strike entirely.
    if (defender.parryActive && defender.state === STATE.DASH) {
      // Attacker suffers extended punish recovery; defender recovers instantly.
      attacker.state = STATE.BLOCKSTUN;
      attacker.stunFrames = PARRY_PUNISH_FRAMES;
      attacker.stateFrame = 0;
      attacker.move = null;
      attacker.moveFrame = 0;
      attacker.hitConnected = true;
      attacker.vx = -attacker.facing * 2.2;
      defender.state = STATE.IDLE;
      defender.stateFrame = 0;
      defender.parryActive = false;
      defender.dashFrame = DASH_FRAMES;
      this.spawnParticles(contactX, contactY, 10, ['#ffe14d', '#fff3d6', '#ffffff'], 2, 5, 14, 20);
      this.lastHit = { by: defender.id, move: hb.move, blocked: false, parried: true, frame: this.frame };
      this.emit('parry', { by: defender.id, against: attacker.id, move: hb.move });
      return;
    }

    // Guard rules: any guard stops 'high' strikes; 'low' strikes (heavy)
    // only stop vs crouch-block. Parry (checked above) beats everything.
    var blocked = defender.blocking && (m.height === 'high' || defender.crouching);

    if (blocked) {
      var chip = m.chip;
      defender.health = Math.max(0, defender.health - chip);
      defender.state = STATE.BLOCKSTUN;
      defender.stunFrames = m.blockstun;
      defender.stateFrame = 0;
      defender.vx = attacker.facing * 1.8;
      attacker.totalDamageDealt += chip;
      this.hitstopFrames = HITSTOP_BLOCK;
      // Cool blue/cyan guard sparks.
      this.spawnParticles(contactX, contactY, 7, ['#39e6ff', '#9fe8ff', '#ffffff'], 1.5, 4, 10, 16);
      this.lastHit = { by: attacker.id, move: hb.move, blocked: true, parried: false, frame: this.frame };
      this.emit('block', { by: attacker.id, on: defender.id, move: hb.move, chip: chip });
    } else {
      defender.health = Math.max(0, defender.health - m.damage);
      defender.state = STATE.HITSTUN;
      defender.stunFrames = m.hitstun;
      defender.stateFrame = 0;
      defender.vx = attacker.facing * 3.4;
      defender.blocking = false;
      defender.crouching = false;
      attacker.totalDamageDealt += m.damage;
      attacker.comboCount++;
      this.hitstopFrames = hb.move === 'heavy' ? HITSTOP_HEAVY : HITSTOP_LIGHT;
      // Bright radial hit-spark burst: bigger and hotter on heavy strikes.
      if (hb.move === 'heavy') {
        this.spawnParticles(contactX, contactY, 12, ['#ffd23e', '#ff9f43', '#ffffff'], 2, 6, 15, 22);
      } else {
        this.spawnParticles(contactX, contactY, 8, ['#fff3d6', '#ffd23e', '#ffffff'], 1.5, 4.5, 12, 18);
      }
      this.lastHit = { by: attacker.id, move: hb.move, blocked: false, parried: false, frame: this.frame, damage: m.damage };
      this.emit('hit', { by: attacker.id, on: defender.id, move: hb.move, damage: m.damage, health: defender.health });
    }

    if (defender.health <= 0) {
      defender.state = STATE.KO;
      defender.stateFrame = 0;
      defender.vx = attacker.facing * 5;
      defender.vy = 6;
      defender.airborne = true;
      this.emit('ko', { id: defender.id, by: attacker.id });
    }
  };

  // ---------------------------------------------------- hit-spark particles
  // Deterministic radial particle bursts spawned on hit/block/parry contact.
  // All randomness comes from the match's seeded mulberry32 RNG, so replays
  // and echo-ghost recordings stay bit-exact. Zero Math.random.
  Match.prototype.spawnParticles = function (x, y, count, colors, speedMin, speedMax, lifeMin, lifeMax) {
    for (var i = 0; i < count; i++) {
      if (this.particles.length >= MAX_PARTICLES) break;
      var angle = this.rng() * Math.PI * 2;
      var speed = speedMin + this.rng() * (speedMax - speedMin);
      var life = Math.floor(lifeMin + this.rng() * (lifeMax - lifeMin + 1));
      this.particles.push({
        x: x,
        y: y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed + 1.5, // slight upward bias
        life: life,
        maxLife: life,
        color: colors[Math.floor(this.rng() * colors.length)],
        size: 1.5 + this.rng() * 2.5
      });
    }
  };

  Match.prototype.updateParticles = function () {
    var alive = [];
    for (var i = 0; i < this.particles.length; i++) {
      var p = this.particles[i];
      p.life--;
      if (p.life <= 0) continue;
      p.x += p.vx;
      p.y += p.vy;
      p.vy -= 0.35; // gravity pulls sparks back down
      p.vx *= 0.96; // drag slows them out
      alive.push(p);
    }
    this.particles = alive;
  };

  Match.prototype.checkRoundEnd = function () {
    if (this.phase !== 'fight') return;
    var p1dead = this.p1.health <= 0;
    var p2dead = this.p2.health <= 0;
    if (p1dead || p2dead) {
      this.endRound(p1dead && p2dead ? 0 : (p2dead ? 1 : 2), 'ko');
    } else if (this.roundFrame >= ROUND_TIME_FRAMES) {
      // time out: higher health wins, tie -> both (draw)
      var w = this.p1.health === this.p2.health ? 0 : (this.p1.health > this.p2.health ? 1 : 2);
      this.endRound(w, 'time');
    }
  };

  Match.prototype.endRound = function (winnerId, reason) {
    this.phase = 'roundEnd';
    this.phaseFrame = 0;
    this.winner = winnerId;
    this.timeoutWinner = reason === 'time' ? winnerId : null;
    if (winnerId === 1) this.wins[1]++;
    else if (winnerId === 2) this.wins[2]++;
    this.emit('roundEnd', { winner: winnerId, reason: reason });
    if (this.wins[1] >= this.roundsToWin || this.wins[2] >= this.roundsToWin || this.round >= 3) {
      this.phase = 'matchEnd';
      this.matchWinner = this.wins[1] === this.wins[2] ? 0 : (this.wins[1] > this.wins[2] ? 1 : 2);
      this.emit('matchEnd', { winner: this.matchWinner });
    }
  };

  // Advance to the next round (called by app/echo director between rounds).
  Match.prototype.nextRound = function () {
    if (this.phase !== 'roundEnd') return false;
    this.round++;
    this.p1.reset(STAGE_WIDTH / 2 - 120, 1);
    this.p2.reset(STAGE_WIDTH / 2 + 120, -1);
    this.phase = 'intro';
    this.phaseFrame = 0;
    this.roundFrame = 0;
    this.winner = null;
    this.hitstopFrames = 0;
    this.particles = [];
    this.emit('roundStart', { round: this.round });
    return true;
  };

  Match.prototype.snapshot = function () {
    return {
      frame: this.frame,
      roundFrame: this.roundFrame,
      phase: this.phase,
      round: this.round,
      wins: { 1: this.wins[1], 2: this.wins[2] },
      winner: this.winner,
      matchWinner: this.matchWinner,
      hitstopFrames: this.hitstopFrames,
      particles: this.particles.map(function (p) {
        return {
          x: p.x, y: p.y, vx: p.vx, vy: p.vy,
          life: p.life, maxLife: p.maxLife, color: p.color, size: p.size
        };
      }),
      p1: snapFighter(this.p1),
      p2: snapFighter(this.p2),
      lastHit: this.lastHit,
      events: this.events.slice()
    };
  };

  function snapFighter(f) {
    return {
      id: f.id, x: f.x, y: f.y, vx: f.vx, vy: f.vy,
      facing: f.facing, health: f.health, state: f.state,
      stateFrame: f.stateFrame, move: f.move, moveFrame: f.moveFrame,
      airborne: f.airborne, crouching: f.crouching, blocking: f.blocking,
      parryActive: f.parryActive, comboCount: f.comboCount,
      attacksThrown: f.attacksThrown, totalDamageDealt: f.totalDamageDealt,
      hurtbox: f.hurtbox(), hitbox: f.hitbox()
    };
  }

  // --------------------------------------------------------------- echo recorder
  // Records one player's per-frame inputs + context during a round so the
  // Echo AI can be trained deterministically from the distribution.
  function RoundRecorder(playerId) {
    this.playerId = playerId;
    this.frames = [];       // {input, selfX, oppX, selfState, oppState, selfHealth, oppHealth}
    this.attacks = [];      // {frame, move, range, opponentState}
    this.jumps = 0;
    this.dashes = 0;
    this.blocks = 0;
    this.totalFrames = 0;
  }

  RoundRecorder.prototype.record = function (input, self, opp) {
    this.totalFrames++;
    this.frames.push({
      input: {
        left: !!input.left, right: !!input.right, up: !!input.up, down: !!input.down,
        light: !!input.light, heavy: !!input.heavy, dash: !!input.dash
      },
      selfX: self.x, oppX: opp.x, selfY: self.y, oppY: opp.y,
      selfState: self.state, oppState: opp.state,
      range: Math.abs(opp.x - self.x)
    });
    if (input.up) this.jumps++;
    if (input.dash) this.dashes++;
    if (input.down) this.blocks++;
    if (input.light) this.attacks.push({ frame: this.totalFrames, move: 'light', range: Math.abs(opp.x - self.x), opponentState: opp.state });
    if (input.heavy) this.attacks.push({ frame: this.totalFrames, move: 'heavy', range: Math.abs(opp.x - self.x), opponentState: opp.state });
  };

  return {
    FPS: FPS,
    FRAME_MS: FRAME_MS,
    STAGE_WIDTH: STAGE_WIDTH,
    GROUND_Y: GROUND_Y,
    GRAVITY: GRAVITY,
    JUMP_VELOCITY: JUMP_VELOCITY,
    WALK_SPEED: WALK_SPEED,
    DASH_SPEED: DASH_SPEED,
    DASH_FRAMES: DASH_FRAMES,
    PARRY_WINDOW: PARRY_WINDOW,
    PARRY_PUNISH_FRAMES: PARRY_PUNISH_FRAMES,
    STAND_HEIGHT: STAND_HEIGHT,
    CROUCH_HEIGHT: CROUCH_HEIGHT,
    FIGHTER_HALF_WIDTH: FIGHTER_HALF_WIDTH,
    ROUND_INTRO_FRAMES: ROUND_INTRO_FRAMES,
    READY_FRAME: READY_FRAME,
    ROUND_TIME_FRAMES: ROUND_TIME_FRAMES,
    MAX_HEALTH: MAX_HEALTH,
    HITSTOP_LIGHT: HITSTOP_LIGHT,
    HITSTOP_HEAVY: HITSTOP_HEAVY,
    HITSTOP_BLOCK: HITSTOP_BLOCK,
    MAX_PARTICLES: MAX_PARTICLES,
    MOVES: MOVES,
    STATE: STATE,
    makeRng: makeRng,
    rectsOverlap: rectsOverlap,
    clamp: clamp,
    Fighter: Fighter,
    Match: Match,
    RoundRecorder: RoundRecorder
  };
});
