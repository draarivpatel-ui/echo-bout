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
  var HITSTOP_LIGHT = 2;          // impact freeze frames on clean light hit (v6: crisp)
  var HITSTOP_HEAVY = 4;          // impact freeze frames on clean heavy hit (v6: crisp)
  var HITSTOP_BLOCK = 3;          // impact freeze frames on blocked strike
  var HITSTOP_THROW = 7;          // impact freeze frames on a clean throw
  var HITSTOP_TECH = 4;           // impact freeze frames on a throw tech
  var HITSTOP_SPECIAL = 5;        // impact freeze frames on Echo Surge connect (v6: crisp)
  var HITSTOP_PARRY = 4;          // impact freeze frames on a successful parry (v6: new)
  var HITSTOP_WHIFF = 0;          // whiffed strikes never freeze (v6: explicit zero)
  var KO_SLOWMO_FRAMES = 18;      // v7: dramatic KO slow-motion finish (0.3s at 60fps)
  var KO_SLOWMO_SCALE = 3;        // v7: physics steps at 1/3 speed during KO slow-mo
  var MAX_PARTICLES = 80;         // cap on simultaneously live hit-spark particles
  var THROW_TECH_WINDOW = 6;      // post-grab tech lock: defender may tech on
                                  // frames 0..5 after grab contact (6 true frames)
  var SPECIAL_COST = 50;          // Echo Surge costs 50% of the 0-100 Echo Meter
  var METER_MAX = 100;
  var ECHO_READ_COOLDOWN = 30;    // v14 P1-2: lowered from 45 to 30 so reads chain visibly (0.5s at 60fps)
  var ECHO_READ_FLASH_FRAMES = 30; // v9: frames the cyan telegraph ring + callout stay visible
  var INPUT_BUFFER_FRAMES = 8;    // v14 P1-1: attack inputs buffered during recovery/stun
  // Echo Meter gains (deterministic integers, capped to [0, METER_MAX]).
  var METER_HIT_LIGHT = 6;
  var METER_HIT_HEAVY = 10;
  var METER_HIT_THROW = 8;
  var METER_HIT_SPECIAL = 4;
  var METER_HIT_TAKEN = 3;        // defender builds a little meter when hit
  var METER_BLOCK = 5;            // defender gains for blocking
  var METER_BLOCK_CHIP = 2;       // attacker gains a little on a blocked strike
  var METER_PARRY = 15;           // parry reward
  var METER_WHIFF = 2;            // whiffed attack still builds a little meter
  var METER_TECH = 5;             // both fighters gain on a throw tech
  // Deterministic combo damage scaling: first hit full, then 0.85, 0.72,
  // 0.60, and 0.50 minimum for every later hit in the same combo.
  var COMBO_SCALING = [1.0, 0.85, 0.72, 0.60, 0.50];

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
    },
    throw: {
      name: 'Throw',
      startup: 3, active: 2, recovery: 12,
      damage: 12, chip: 0,
      hitstun: 26, blockstun: 0,
      reach: 44, hitHeight: 50, hitBoxHeight: 30, hitBoxWidth: 26,
      moveForward: 0.8,
      height: 'grab' // unblockable: beats standing guard, crouch-block and parry
      // stance; whiffs on airborne opponents and on late (post-parry) dash frames
    },
    special: {
      name: 'Echo Surge',
      startup: 8, active: 4, recovery: 16,
      damage: 18, chip: 4,
      hitstun: 26, blockstun: 16,
      reach: 78, hitHeight: 44, hitBoxHeight: 24, hitBoxWidth: 44,
      moveForward: 3.2, // lunging signature strike
      height: 'low' // beats standing guard; crouch-block stops it (chip 4)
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
    this.meter = 0;             // Echo Meter, 0-100, built from attacks/blocks/parries
    this.grabHold = 0;          // attacker: frames left in the post-grab tech lock
    this.grabbed = false;       // defender: held inside a throw tech lock
    this.grabTimer = 0;         // defender: frames left to tech the grab
    this.throwStartFrame = -1;  // frame the current/most recent throw started (P2-2 tech credit)
    this.bufferedMove = null;   // v14 P1-1: attack buffered during recovery/stun
    this.bufferFrames = 0;      // v14 P1-1: frames until the buffered input expires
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
    this.meter = 0;
    this.grabHold = 0; this.grabbed = false; this.grabTimer = 0;
    this.throwStartFrame = -1;
    this.bufferedMove = null; this.bufferFrames = 0;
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
  // Inputs: {left,right,up,down,light,heavy,dash,throw,special} booleans
  // (edge-triggered buttons should be true only on the frame pressed; held
  // directions may stay true).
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
    // v7: KO slow-motion finish state (deterministic frame counter, zero Math.random)
    this.koSlowmoFrames = 0;     // frames remaining in the 18f KO slow-mo finish
    this.koFlashFrames = 0;      // frames remaining for the impact flash/ring
    this.reducedMotion = !!opts.reducedMotion; // v7: bypass slow-mo under prefers-reduced-motion
    this.pendingRoundEnd = null; // v7: {winner, reason} deferred until slow-mo completes
    this.matchSeed = opts.seed != null ? opts.seed : 12345; // v7: exposed for share summary
    // v7: per-match stats for the Post-Match Habit Breakdown card.
    // Tracked deterministically from combat resolution, zero Math.random.
    this.stats = {
      p1Hits: 0, p2Hits: 0,           // clean strikes landed
      p1Parries: 0, p2Parries: 0,     // successful parries
      p1Throws: 0, p2Throws: 0,       // completed throws (damage dealt)
      p1Techs: 0, p2Techs: 0,         // throw techs
      p1Surges: 0, p2Surges: 0,       // Echo Surges landed
      p1Blocks: 0, p2Blocks: 0,       // strikes blocked
      echoReads: 0                    // v9: ECHO READ! counters fired by the Echo Ghost
    };
    // v9: ECHO READ! counter-telegraph state. When the Echo Ghost executes an
    // adapted counter triggered by a learned habit weight, the app calls
    // tryEchoRead(kind). A deterministic cooldown prevents consecutive-frame
    // spam; the flash counter drives the renderer's cyan pulse ring + callout.
    this.echoReadCooldown = 0;   // frames until the next echoRead may fire
    this.echoReadFlashFrames = 0; // frames remaining for the telegraph visual
    this.echoReadKind = '';       // counter kind of the most recent echoRead
  }

  Match.prototype.emit = function (type, data) {
    var e = { type: type, frame: this.frame };
    if (data) for (var k in data) e[k] = data[k];
    this.events.push(e);
  };

  // v9: ECHO READ! counter-telegraph. Called by the app when the Echo Ghost
  // executes an adapted counter triggered by a learned habit weight (anti-air,
  // parry, guard, throw tech). Fully deterministic: a pure frame cooldown
  // gates firing, zero Math.random. Returns true if the event fired.
  Match.prototype.tryEchoRead = function (kind) {
    if (this.phase !== 'fight') return false;
    if (this.echoReadCooldown > 0) return false;
    if (!kind) return false;
    this.echoReadCooldown = ECHO_READ_COOLDOWN;
    this.echoReadFlashFrames = ECHO_READ_FLASH_FRAMES;
    this.echoReadKind = kind;
    this.stats.echoReads++;
    this.emit('echoRead', { kind: kind, count: this.stats.echoReads });
    return true;
  };

  Match.prototype.step = function (in1, in2) {
    this.events = [];
    this.frame++;
    this.phaseFrame++;

    // Particles animate every frame, even during hitstop, intro, and roundEnd,
    // so impact visuals stay alive while fighter physics is frozen. During KO
    // slow-mo they advance on slow-mo sub-ticks inside stepKoSlowmo instead
    // (P2-1: they were previously updated here AND in stepKoSlowmo, aging KO
    // hit-sparks at 2x speed instead of slow-mo).
    if (this.phase !== 'koSlowmo') this.updateParticles();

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

    // v7: KO slow-motion finish. Physics steps at 1/3 speed for
    // KO_SLOWMO_FRAMES frames so the round-winning blow lands with dramatic
    // weight. Fully deterministic: a pure frame counter, zero Math.random.
    // Bypassed entirely under prefers-reduced-motion (reducedMotion flag).
    if (this.phase === 'koSlowmo') {
      this.stepKoSlowmo();
      return this.snapshot();
    }

    // ---- fight phase ----
    this.roundFrame++;

    // v9: decrement ECHO READ! cooldown and telegraph flash timers.
    if (this.echoReadCooldown > 0) this.echoReadCooldown--;
    if (this.echoReadFlashFrames > 0) this.echoReadFlashFrames--;

    // Hitstop: freeze both fighters on impact for a few frames to sell
    // weight. Pure counter, zero Math.random, fully deterministic. Particles
    // and the frame counter keep advancing above so sparks stay alive.
    if (this.hitstopFrames > 0) {
      this.hitstopFrames--;
      return this.snapshot();
    }

    // P0-1: post-grab tech lock. A connected throw enters a grab lock of
    // THROW_TECH_WINDOW frames instead of resolving damage instantly, so the
    // defender gets a true 6-frame tech lock (frames 0..5 after contact) to
    // press Throw and tech. Both fighters are frozen while the lock runs.
    if (this.p1.grabHold > 0 || this.p2.grabHold > 0) {
      this.stepGrabLock(in1 || {}, in2 || {});
      this.updateFacing();
      this.checkRoundEnd();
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

  // v7: advance the KO slow-motion finish by one frame. Physics runs at
  // 1/KO_SLOWMO_SCALE speed (velocities and gravity divided by the scale),
  // so the KO knockback plays out in dramatic slow motion. After
  // KO_SLOWMO_FRAMES frames the deferred round end resolves.
  Match.prototype.stepKoSlowmo = function () {
    this.koSlowmoFrames--;
    if (this.koFlashFrames > 0) this.koFlashFrames--;
    this.settleFighterSlowmo(this.p1);
    this.settleFighterSlowmo(this.p2);
    // P2-1: particles advance only on slow-mo sub-ticks (every
    // KO_SLOWMO_SCALE frames) so hit-sparks slow down with the physics
    // instead of aging at double speed. Deterministic: a pure modulo on
    // the slow-mo frame counter, zero Math.random.
    if (this.koSlowmoFrames % KO_SLOWMO_SCALE === 0) this.updateParticles();
    if (this.koSlowmoFrames <= 0) {
      this.koSlowmoFrames = 0;
      var pending = this.pendingRoundEnd;
      this.pendingRoundEnd = null;
      if (pending) this.endRound(pending.winner, pending.reason);
    }
  };

  // v7: settle a fighter during KO slow-mo at 1/KO_SLOWMO_SCALE speed.
  // Same physics as settleFighter but with velocities and gravity scaled
  // down, so the knockback arc stretches across the slow-mo duration.
  Match.prototype.settleFighterSlowmo = function (f) {
    if (f.airborne) {
      f.vy -= GRAVITY / KO_SLOWMO_SCALE;
      f.y += f.vy / KO_SLOWMO_SCALE;
      if (f.y <= 0) { f.y = 0; f.vy = 0; f.airborne = false; }
    }
    f.x += f.vx / KO_SLOWMO_SCALE;
    f.vx *= 0.9;
    f.x = clamp(f.x, FIGHTER_HALF_WIDTH, STAGE_WIDTH - FIGHTER_HALF_WIDTH);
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

    // v14 P1-1: deterministic input buffering. Attack buttons pressed during
    // non-actionable states (attack recovery, hitstun, blockstun) are buffered
    // for up to INPUT_BUFFER_FRAMES frames and fire the instant the fighter
    // returns to an actionable state, so inputs are never dropped. Zero
    // Math.random, fully deterministic: a pure frame counter.
    if (f.bufferFrames > 0) {
      f.bufferFrames--;
      if (f.bufferFrames <= 0) f.bufferedMove = null;
    }
    var inRecovery = f.state === STATE.ATTACK && f.move &&
      f.moveFrame >= MOVES[f.move].startup + MOVES[f.move].active;
    if (f.state === STATE.HITSTUN || f.state === STATE.BLOCKSTUN || inRecovery) {
      if (input.light) { f.bufferedMove = 'light'; f.bufferFrames = INPUT_BUFFER_FRAMES; }
      else if (input.heavy) { f.bufferedMove = 'heavy'; f.bufferFrames = INPUT_BUFFER_FRAMES; }
      else if (input.throw) { f.bufferedMove = 'throw'; f.bufferFrames = INPUT_BUFFER_FRAMES; }
      else if (input.special) { f.bufferedMove = 'special'; f.bufferFrames = INPUT_BUFFER_FRAMES; }
    }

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
          // The attacker's combo drops when the defender recovers.
          opp.comboCount = 0;
          // v14 P1-1: fire a buffered attack the moment stun ends.
          if (f.bufferedMove && f.bufferFrames > 0) {
            var bufferedStun = f.bufferedMove;
            f.bufferedMove = null;
            f.bufferFrames = 0;
            this.startAttack(f, bufferedStun, opp);
          }
        }
        f.x = clamp(f.x, FIGHTER_HALF_WIDTH, STAGE_WIDTH - FIGHTER_HALF_WIDTH);
        return;

      case STATE.ATTACK:
        f.moveFrame++;
        m = MOVES[f.move];
        // slight forward drift on startup
        if (f.moveFrame <= m.startup) f.x += f.facing * m.moveForward;
        // P2-3 fix: emit whiff at the active -> recovery transition (the first
        // recovery frame) instead of waiting until recovery -> idle. This makes
        // whiff audio fire the instant the hitbox disappears, not 17 frames
        // later for Heavy (283 ms delay at 60 Hz).
        if (f.moveFrame === m.startup + m.active && !f.hitConnected) {
          this.emit('whiff', { id: f.id, move: f.move });
          f.meter = clamp(f.meter + METER_WHIFF, 0, METER_MAX);
        }
        if (f.moveFrame >= m.startup + m.active + m.recovery) {
          // v14 P1-1: fire a buffered attack instead of dropping to idle.
          if (f.bufferedMove && f.bufferFrames > 0) {
            var bufferedAtk = f.bufferedMove;
            f.bufferedMove = null;
            f.bufferFrames = 0;
            f.state = f.airborne ? STATE.JUMP : STATE.IDLE;
            f.stateFrame = 0;
            f.move = null; f.moveFrame = 0; f.hitConnected = false;
            this.startAttack(f, bufferedAtk, opp);
          } else {
            f.state = f.airborne ? STATE.JUMP : STATE.IDLE;
            f.stateFrame = 0;
            f.move = null; f.moveFrame = 0; f.hitConnected = false;
            f.bufferedMove = null;
            f.bufferFrames = 0;
          }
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
      if (input.light && f.canAct()) this.startAttack(f, 'light', opp);
      else if (input.heavy && f.canAct()) this.startAttack(f, 'heavy', opp);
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
    } else if (input.special && f.canAct()) {
      // Echo Surge: only fires with a full 50% meter (startAttack verifies).
      this.startAttack(f, 'special', opp);
    } else if (input.throw && f.canAct()) {
      this.startAttack(f, 'throw', opp);
    } else if (input.light && f.canAct()) {
      this.startAttack(f, 'light', opp);
    } else if (input.heavy && f.canAct()) {
      this.startAttack(f, 'heavy', opp);
    }

    f.x = clamp(f.x, FIGHTER_HALF_WIDTH, STAGE_WIDTH - FIGHTER_HALF_WIDTH);
  };

  Match.prototype.startAttack = function (f, moveKey, opp) {
    if (moveKey === 'special') {
      // Echo Surge requires 50% meter; without it the input is swallowed.
      if (f.meter < SPECIAL_COST) return false;
      f.meter -= SPECIAL_COST;
    }
    f.state = STATE.ATTACK;
    f.stateFrame = 0;
    f.move = moveKey;
    f.moveFrame = 0;
    f.hitConnected = false;
    f.attacksThrown++;
    if (moveKey === 'throw') f.throwStartFrame = this.frame; // P2-2: tech credit tracking
    this.emit('attack', { id: f.id, move: moveKey });
    if (moveKey === 'special') this.emit('special', { id: f.id });
    // Throw tech: if the opponent is already inside a throw that started
    // within the last THROW_TECH_WINDOW frames, both throws tech cleanly.
    if (moveKey === 'throw' && opp && opp.state === STATE.ATTACK &&
        opp.move === 'throw' && opp.moveFrame <= THROW_TECH_WINDOW) {
      // P2-2: f pressed Throw in response to opp's throw inside the tech
      // gap, so f is the tech-er and the only one credited. Both fighters
      // are credited only on a true same-frame throw clash (opp's throw
      // also started on this exact frame); the throw initiator is never
      // credited otherwise.
      var techEr = opp.throwStartFrame === this.frame ? [f, opp] : [f];
      this.techThrows(f, opp, (f.x + opp.x) / 2, Math.max(f.y, opp.y) + 50, techEr);
    }
    return true;
  };

  // Both fighters threw within the 6-frame tech gap: no damage, both
  // reset to neutral, pushed apart, small meter reward for both.
  // P2-2: `techEr` lists the fighter(s) credited with the tech in the match
  // stats: the responder who pressed Throw to escape, or both fighters on
  // a true same-frame throw clash. The throw initiator is never credited.
  Match.prototype.techThrows = function (a, b, x, y, techEr) {
    var pair = [a, b];
    for (var i = 0; i < pair.length; i++) {
      var f = pair[i];
      f.state = STATE.IDLE;
      f.stateFrame = 0;
      f.move = null;
      f.moveFrame = 0;
      f.hitConnected = true; // neither throw may connect later
      f.parryActive = false;
      f.comboCount = 0;
      f.grabHold = 0;
      f.grabbed = false;
      f.grabTimer = 0;
      f.meter = clamp(f.meter + METER_TECH, 0, METER_MAX);
    }
    var dx = b.x - a.x;
    var minDist = FIGHTER_HALF_WIDTH * 2 + 10;
    if (Math.abs(dx) < minDist) {
      var push = (minDist - Math.abs(dx)) / 2;
      var s = dx >= 0 ? 1 : -1;
      a.x = clamp(a.x - s * push, FIGHTER_HALF_WIDTH, STAGE_WIDTH - FIGHTER_HALF_WIDTH);
      b.x = clamp(b.x + s * push, FIGHTER_HALF_WIDTH, STAGE_WIDTH - FIGHTER_HALF_WIDTH);
    }
    this.hitstopFrames = HITSTOP_TECH;
    this.spawnParticles(x, y, 12, ['#39e6ff', '#ffffff', '#9fe8ff'], 2, 5, 12, 20);
    this.lastHit = { by: 0, move: 'throw', blocked: false, parried: false, tech: true, frame: this.frame, shakeDir: 0 };
    this.emit('throwTech', { a: a.id, b: b.id });
    // v7: stats tracking (P2-2: credit only the actual tech-er listed in
    // `techEr`, never the throw initiator; missing list credits nobody).
    var credited = techEr || [];
    for (var j = 0; j < credited.length; j++) {
      if (credited[j].id === 1) this.stats.p1Techs++; else this.stats.p2Techs++;
    }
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

  // Combo damage scale for the attacker's next clean hit (0-based comboCount).
  Match.prototype.comboScale = function (attacker) {
    var idx = Math.min(attacker.comboCount, COMBO_SCALING.length - 1);
    return COMBO_SCALING[idx];
  };

  Match.prototype.resolveCombat = function (attacker, defender) {
    var hb = attacker.hitbox();
    if (!hb) return;
    var hurt = defender.hurtbox();
    if (!rectsOverlap(hb, hurt)) return;

    var m = MOVES[hb.move];

    // Throws use their own resolution: unblockable grab rules + tech check.
    if (hb.move === 'throw') {
      this.resolveThrow(attacker, defender, hb, m);
      return;
    }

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
      defender.meter = clamp(defender.meter + METER_PARRY, 0, METER_MAX);
      attacker.comboCount = 0;
      this.hitstopFrames = HITSTOP_PARRY;
      this.spawnParticles(contactX, contactY, 10, ['#ffe14d', '#fff3d6', '#ffffff'], 2, 5, 14, 20);
      this.lastHit = { by: defender.id, move: hb.move, blocked: false, parried: true, frame: this.frame, shakeDir: defender.facing };
      this.emit('parry', { by: defender.id, against: attacker.id, move: hb.move });
      // v7: stats tracking
      if (defender.id === 1) this.stats.p1Parries++; else this.stats.p2Parries++;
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
      attacker.comboCount = 0; // blocked strikes do not continue combos
      defender.meter = clamp(defender.meter + METER_BLOCK, 0, METER_MAX);
      attacker.meter = clamp(attacker.meter + METER_BLOCK_CHIP, 0, METER_MAX);
      this.hitstopFrames = HITSTOP_BLOCK;
      // Cool blue/cyan guard sparks.
      this.spawnParticles(contactX, contactY, 7, ['#39e6ff', '#9fe8ff', '#ffffff'], 1.5, 4, 10, 16);
      this.lastHit = { by: attacker.id, move: hb.move, blocked: true, parried: false, frame: this.frame, shakeDir: attacker.facing };
      this.emit('block', { by: attacker.id, on: defender.id, move: hb.move, chip: chip });
      // v7: stats tracking
      if (defender.id === 1) this.stats.p1Blocks++; else this.stats.p2Blocks++;
    } else {
      // Counter hit: striking an opponent during their own attack.
      var counter = defender.state === STATE.ATTACK;
      // Deterministic combo damage scaling: 1.0, 0.85, 0.72, 0.60, min 0.50.
      var dmg = Math.max(1, Math.round(m.damage * this.comboScale(attacker)));
      defender.health = Math.max(0, defender.health - dmg);
      defender.state = STATE.HITSTUN;
      defender.stunFrames = m.hitstun;
      defender.stateFrame = 0;
      defender.vx = attacker.facing * 3.4;
      defender.blocking = false;
      defender.crouching = false;
      defender.comboCount = 0; // the victim's own combo drops when they are hit
      attacker.totalDamageDealt += dmg;
      attacker.meter = clamp(attacker.meter +
        (hb.move === 'heavy' ? METER_HIT_HEAVY :
          (hb.move === 'special' ? METER_HIT_SPECIAL : METER_HIT_LIGHT)), 0, METER_MAX);
      defender.meter = clamp(defender.meter + METER_HIT_TAKEN, 0, METER_MAX);
      attacker.comboCount++;
      this.hitstopFrames = hb.move === 'heavy' ? HITSTOP_HEAVY :
        (hb.move === 'special' ? HITSTOP_SPECIAL : HITSTOP_LIGHT);
      // Bright radial hit-spark burst: biggest and coolest on Echo Surge.
      if (hb.move === 'special') {
        this.spawnParticles(contactX, contactY, 16, ['#39e6ff', '#9fe8ff', '#ffffff'], 2.5, 7, 16, 26);
      } else if (hb.move === 'heavy') {
        this.spawnParticles(contactX, contactY, 12, ['#ffd23e', '#ff9f43', '#ffffff'], 2, 6, 15, 22);
      } else {
        this.spawnParticles(contactX, contactY, 8, ['#fff3d6', '#ffd23e', '#ffffff'], 1.5, 4.5, 12, 18);
      }
      this.lastHit = { by: attacker.id, move: hb.move, blocked: false, parried: false, frame: this.frame, damage: dmg, combo: attacker.comboCount, counter: counter, shakeDir: attacker.facing };
      this.emit('hit', { by: attacker.id, on: defender.id, move: hb.move, damage: dmg, health: defender.health, combo: attacker.comboCount, counter: counter });
      if (counter) this.emit('counter', { by: attacker.id, on: defender.id, move: hb.move });
      if (attacker.comboCount >= 2) this.emit('combo', { by: attacker.id, count: attacker.comboCount });
      // v7: stats tracking
      if (attacker.id === 1) {
        this.stats.p1Hits++;
        if (hb.move === 'special') this.stats.p1Surges++;
      } else {
        this.stats.p2Hits++;
        if (hb.move === 'special') this.stats.p2Surges++;
      }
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

  // Throw resolution: unblockable close-range command grab.
  // - Beats standing guard, crouch-block and parry stance (the parry punish
  //   never triggers against a throw; parry-active dashers get grabbed).
  // - Whiffs on airborne opponents and on late (post-parry) dash
  //   frames, which carry the defender out of grab range.
  // - P0-1: on contact the throw enters a GRAB LOCK of THROW_TECH_WINDOW
  //   frames instead of dealing damage instantly. The defender may press
  //   Throw on any of those frames (frames 0..5 after contact; frame 0 is
  //   the contact frame itself, handled by the pre-contact check in
  //   startAttack) to tech cleanly. If the lock expires, completeThrow
  //   applies the full damage, knockback and Echo Meter gain.
  Match.prototype.resolveThrow = function (attacker, defender, hb, m) {
    if (defender.airborne) return; // whiffs on airborne opponents
    if (defender.state === STATE.DASH && !defender.parryActive) return; // late dash evades

    var hurt = defender.hurtbox();
    var ox1 = Math.max(hb.x, hurt.x);
    var oy1 = Math.max(hb.y, hurt.y);
    var ox2 = Math.min(hb.x + hb.w, hurt.x + hurt.w);
    var oy2 = Math.min(hb.y + hb.h, hurt.y + hurt.h);
    var contactX = (ox1 + ox2) / 2;
    var contactY = (oy1 + oy2) / 2;

    // Tech: the defender is also inside a throw started within the gap.
    if (defender.state === STATE.ATTACK && defender.move === 'throw' &&
        defender.moveFrame <= THROW_TECH_WINDOW) {
      // P2-2: credit the later throw press (the responder who teched);
      // both fighters only on a true same-frame throw clash.
      var techEr;
      if (attacker.throwStartFrame === defender.throwStartFrame) {
        techEr = [attacker, defender];
      } else if (defender.throwStartFrame > attacker.throwStartFrame) {
        techEr = [defender];
      } else {
        techEr = [attacker];
      }
      this.techThrows(attacker, defender, contactX, contactY, techEr);
      return;
    }

    // Grab contact: freeze both fighters inside the post-grab tech lock.
    // No damage yet; the throw completes only if the lock expires.
    attacker.hitConnected = true;
    attacker.grabHold = THROW_TECH_WINDOW;
    defender.grabbed = true;
    // The contact frame itself is gap 0 (techable pre-contact via
    // startAttack), so the lock covers the following THROW_TECH_WINDOW - 1
    // frames: gaps 1..5. Gap 6+ is too late and the throw completes.
    defender.grabTimer = THROW_TECH_WINDOW - 1;
    defender.state = STATE.HITSTUN;
    defender.stunFrames = THROW_TECH_WINDOW;
    defender.stateFrame = 0;
    defender.vx = 0;
    defender.blocking = false;
    defender.crouching = false;
    defender.parryActive = false;
  };

  // Advance the post-grab tech lock by one frame (called from step while
  // either fighter holds a grab lock). The defender techs by pressing Throw
  // on any frame with grabTimer remaining; otherwise the throw completes
  // when the attacker's grabHold runs out.
  Match.prototype.stepGrabLock = function (in1, in2) {
    var attacker = this.p1.grabHold > 0 ? this.p1 : this.p2;
    var defender = attacker === this.p1 ? this.p2 : this.p1;
    var defInput = attacker === this.p1 ? in2 : in1;
    if (defender.grabTimer > 0 && defInput.throw) {
      // P2-2: the defender pressed Throw inside the post-grab tech lock.
      // The defender is the sole tech-er; the attacker initiated the throw
      // that was teched and earns no tech credit.
      this.techThrows(attacker, defender,
        (attacker.x + defender.x) / 2, Math.max(attacker.y, defender.y) + 50,
        [defender]);
      return;
    }
    if (defender.grabTimer > 0) defender.grabTimer--;
    attacker.grabHold--;
    if (attacker.grabHold <= 0) {
      attacker.grabHold = 0;
      this.completeThrow(attacker, defender);
    }
  };

  // The tech lock expired: the throw completes cleanly with full damage,
  // knockback, hitstop and Echo Meter gain.
  Match.prototype.completeThrow = function (attacker, defender) {
    var m = MOVES.throw;
    var contactX = (attacker.x + defender.x) / 2;
    var contactY = Math.max(attacker.y, defender.y) + 50;
    defender.grabbed = false;
    defender.grabTimer = 0;
    defender.health = Math.max(0, defender.health - m.damage);
    defender.state = STATE.HITSTUN;
    defender.stunFrames = m.hitstun;
    defender.stateFrame = 0;
    defender.vx = attacker.facing * 4.2;
    defender.blocking = false;
    defender.crouching = false;
    defender.parryActive = false;
    defender.dashFrame = DASH_FRAMES;
    defender.comboCount = 0;
    attacker.totalDamageDealt += m.damage;
    attacker.comboCount = 0; // throws are combo enders
    attacker.meter = clamp(attacker.meter + METER_HIT_THROW, 0, METER_MAX);
    defender.meter = clamp(defender.meter + METER_HIT_TAKEN, 0, METER_MAX);
    this.hitstopFrames = HITSTOP_THROW;
    this.spawnParticles(contactX, contactY, 10, ['#ffd23e', '#ff9f43', '#ffffff'], 2, 5, 12, 18);
    this.lastHit = { by: attacker.id, move: 'throw', blocked: false, parried: false, frame: this.frame, damage: m.damage, shakeDir: attacker.facing };
    this.emit('throw', { by: attacker.id, on: defender.id, damage: m.damage, health: defender.health });
    // v7: stats tracking
    if (attacker.id === 1) this.stats.p1Throws++; else this.stats.p2Throws++;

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
      var winner = p1dead && p2dead ? 0 : (p2dead ? 1 : 2);
      // v7: dramatic KO slow-motion finish. On a round-winning KO blow,
      // enter the koSlowmo phase for KO_SLOWMO_FRAMES frames (physics at
      // 1/3 speed) before resolving the round end. Bypassed entirely under
      // prefers-reduced-motion: the round ends immediately at full speed.
      if (!this.reducedMotion) {
        this.phase = 'koSlowmo';
        this.phaseFrame = 0;
        this.koSlowmoFrames = KO_SLOWMO_FRAMES;
        this.koFlashFrames = KO_SLOWMO_FRAMES;
        this.pendingRoundEnd = { winner: winner, reason: 'ko' };
        this.emit('koSlowmo', { winner: winner });
      } else {
        this.endRound(winner, 'ko');
      }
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
    // v7: clean reset of KO slow-mo state for the next round
    this.koSlowmoFrames = 0;
    this.koFlashFrames = 0;
    this.pendingRoundEnd = null;
    // v9: clean reset of ECHO READ! cooldown + telegraph for the next round
    this.echoReadCooldown = 0;
    this.echoReadFlashFrames = 0;
    this.echoReadKind = '';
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
      // v7: KO slow-mo state for renderer impact flash/ring
      koSlowmoFrames: this.koSlowmoFrames,
      koFlashFrames: this.koFlashFrames,
      koSlowmoActive: this.phase === 'koSlowmo',
      matchSeed: this.matchSeed,
      // v7: per-match stats for the Post-Match Habit Breakdown card
      stats: {
        p1Hits: this.stats.p1Hits, p2Hits: this.stats.p2Hits,
        p1Parries: this.stats.p1Parries, p2Parries: this.stats.p2Parries,
        p1Throws: this.stats.p1Throws, p2Throws: this.stats.p2Throws,
        p1Techs: this.stats.p1Techs, p2Techs: this.stats.p2Techs,
        p1Surges: this.stats.p1Surges, p2Surges: this.stats.p2Surges,
        p1Blocks: this.stats.p1Blocks, p2Blocks: this.stats.p2Blocks,
        echoReads: this.stats.echoReads
      },
      // v9: ECHO READ! telegraph state for the renderer
      echoReadCooldown: this.echoReadCooldown,
      echoReadFlashFrames: this.echoReadFlashFrames,
      echoReadKind: this.echoReadKind,
      particles: this.particles.map(function (p) {
        return {
          x: p.x, y: p.y, vx: p.vx, vy: p.vy,
          life: p.life, maxLife: p.maxLife, color: p.color, size: p.size
        };
      }),
      p1: snapFighter(this.p1),
      p2: snapFighter(this.p2),
      lastHit: this.lastHit,
      shakeDir: this.lastHit && typeof this.lastHit.shakeDir === 'number' ? this.lastHit.shakeDir : 0,
      events: this.events.slice()
    };
  };

  function snapFighter(f) {
    return {
      id: f.id, x: f.x, y: f.y, vx: f.vx, vy: f.vy,
      facing: f.facing, health: f.health, state: f.state,
      stateFrame: f.stateFrame, move: f.move, moveFrame: f.moveFrame,
      hitConnected: f.hitConnected,
      airborne: f.airborne, crouching: f.crouching, blocking: f.blocking,
      parryActive: f.parryActive, comboCount: f.comboCount,
      dashFrame: f.dashFrame,
      attacksThrown: f.attacksThrown, totalDamageDealt: f.totalDamageDealt,
      meter: f.meter,
      grabHold: f.grabHold, grabbed: f.grabbed, grabTimer: f.grabTimer,
      bufferedMove: f.bufferedMove, bufferFrames: f.bufferFrames,
      hurtbox: f.hurtbox(), hitbox: f.hitbox()
    };
  }

  // --------------------------------------------------------------- echo recorder
  // Records one player's per-frame inputs + context during a round so the
  // Echo AI can be trained deterministically from the distribution.
  // v11 (truthful reads): when the caller passes the engine's per-frame
  // events, ONLY accepted moves are counted. A rejected input (for example
  // an Echo Surge pressed with zero meter, swallowed by startAttack) never
  // reaches the recorded profile, so the breakdown can never diagnose a
  // habit the player never actually performed. Without events (legacy
  // unit-test usage) raw inputs are assumed accepted.
  function RoundRecorder(playerId) {
    this.playerId = playerId;
    this.frames = [];       // {input, selfX, oppX, selfState, oppState, selfHealth, oppHealth}
    this.attacks = [];      // {frame, move, range, opponentState}
    this.jumps = 0;
    this.dashes = 0;
    this.blocks = 0;
    this.totalFrames = 0;
  }

  RoundRecorder.prototype.record = function (input, self, opp, events) {
    this.totalFrames++;
    var accepted = null;
    if (events) {
      accepted = { light: false, heavy: false, throw: false, special: false, jump: false, dash: false };
      for (var e = 0; e < events.length; e++) {
        var ev = events[e];
        if (ev.id !== this.playerId) continue;
        if (ev.type === 'attack') accepted[ev.move] = true;
        else if (ev.type === 'jump') accepted.jump = true;
        else if (ev.type === 'dash') accepted.dash = true;
      }
    }
    function btn(name) { return accepted ? !!accepted[name] : !!input[name]; }
    // Jump and dash inputs are named up/dash on the input object but
    // jump/dash on the engine events; map them explicitly.
    var upAccepted = accepted ? !!accepted.jump : !!input.up;
    var dashAccepted = accepted ? !!accepted.dash : !!input.dash;
    // Crouch-block counts only when the down input was actually accepted
    // (the fighter ends the frame crouched), never while stunned.
    var downAccepted = accepted ? (!!input.down && self.state === STATE.CROUCH) : !!input.down;
    var recInput = {
      left: !!input.left, right: !!input.right,
      up: upAccepted, down: downAccepted,
      light: btn('light'), heavy: btn('heavy'), dash: dashAccepted,
      throw: btn('throw'), special: btn('special')
    };
    this.frames.push({
      input: recInput,
      selfX: self.x, oppX: opp.x, selfY: self.y, oppY: opp.y,
      selfState: self.state, oppState: opp.state,
      range: Math.abs(opp.x - self.x)
    });
    if (recInput.up) this.jumps++;
    if (recInput.dash) this.dashes++;
    if (recInput.down) this.blocks++;
    var range = Math.abs(opp.x - self.x);
    if (recInput.light) this.attacks.push({ frame: this.totalFrames, move: 'light', range: range, opponentState: opp.state });
    if (recInput.heavy) this.attacks.push({ frame: this.totalFrames, move: 'heavy', range: range, opponentState: opp.state });
    if (recInput.throw) this.attacks.push({ frame: this.totalFrames, move: 'throw', range: range, opponentState: opp.state });
    if (recInput.special) this.attacks.push({ frame: this.totalFrames, move: 'special', range: range, opponentState: opp.state });
  };

  // ----------------------------------------------------- v13 presentation helpers
  // Pure, DOM-free, zero-simulation-impact helpers exported for the renderer
  // and unit tests. They only READ state; they never mutate the simulation,
  // so determinism and replays stay bit-exact.

  // v13: escalating combo rank tiers for the arena-margin callout.
  // comboCount -> rank label. Below 2 hits there is no rank callout.
  var COMBO_RANK_TIERS = [
    { min: 2, rank: 'CLEAN' },
    { min: 3, rank: 'SHARP' },
    { min: 4, rank: 'PHANTOM' },
    { min: 6, rank: 'UNTOUCHABLE' }
  ];

  // v13: map a combo count to its rank tier label ('' when below 2 hits).
  // Pure function of the count; zero side effects.
  function comboRankTier(comboCount) {
    var n = Math.floor(comboCount || 0);
    if (n < 2) return '';
    var tier = '';
    for (var i = 0; i < COMBO_RANK_TIERS.length; i++) {
      if (n >= COMBO_RANK_TIERS[i].min) tier = COMBO_RANK_TIERS[i].rank;
    }
    return tier;
  }

  // v13: strike telegraph info derived purely from a fighter snapshot.
  // Returns null when the fighter is not winding up a strike (not attacking,
  // already active, already connected, or recovering), else:
  //   { move, framesUntilActive, totalStartup, direction, progress }
  // progress is 0 at startup start -> 1 on the first active frame, so the
  // renderer can draw an arc that tightens as the strike approaches.
  function strikeTelegraphInfo(f) {
    if (!f || f.state !== STATE.ATTACK || !f.move) return null;
    var m = MOVES[f.move];
    if (!m) return null;
    if (f.hitConnected) return null;
    if (f.moveFrame >= m.startup) return null; // active or recovery: no telegraph
    var remaining = m.startup - f.moveFrame;
    return {
      move: f.move,
      framesUntilActive: remaining,
      totalStartup: m.startup,
      direction: f.facing,
      progress: m.startup > 0 ? f.moveFrame / m.startup : 1
    };
  }

  // v13: parry stance indicator derived purely from a fighter snapshot.
  // Returns null when the fighter is not in an active parry stance, else:
  //   { framesLeft, totalFrames, active: true }
  // framesLeft counts down the remaining parry-active dash frames so the
  // renderer can draw a golden ring that depletes across the exact stance.
  function parryWindowInfo(f) {
    if (!f || !f.parryActive || f.state !== STATE.DASH) return null;
    var dashFrame = f.dashFrame || 0;
    var framesLeft = PARRY_WINDOW - dashFrame;
    if (framesLeft <= 0) return null;
    return { framesLeft: framesLeft, totalFrames: PARRY_WINDOW, active: true };
  }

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
    HITSTOP_THROW: HITSTOP_THROW,
    HITSTOP_TECH: HITSTOP_TECH,
    HITSTOP_SPECIAL: HITSTOP_SPECIAL,
    HITSTOP_PARRY: HITSTOP_PARRY,
    HITSTOP_WHIFF: HITSTOP_WHIFF,
    KO_SLOWMO_FRAMES: KO_SLOWMO_FRAMES,
    KO_SLOWMO_SCALE: KO_SLOWMO_SCALE,
    MAX_PARTICLES: MAX_PARTICLES,
    THROW_TECH_WINDOW: THROW_TECH_WINDOW,
    SPECIAL_COST: SPECIAL_COST,
    METER_MAX: METER_MAX,
    ECHO_READ_COOLDOWN: ECHO_READ_COOLDOWN,
    ECHO_READ_FLASH_FRAMES: ECHO_READ_FLASH_FRAMES,
    INPUT_BUFFER_FRAMES: INPUT_BUFFER_FRAMES,
    COMBO_SCALING: COMBO_SCALING,
    MOVES: MOVES,
    STATE: STATE,
    makeRng: makeRng,
    rectsOverlap: rectsOverlap,
    clamp: clamp,
    comboRankTier: comboRankTier,
    strikeTelegraphInfo: strikeTelegraphInfo,
    parryWindowInfo: parryWindowInfo,
    COMBO_RANK_TIERS: COMBO_RANK_TIERS,
    Fighter: Fighter,
    Match: Match,
    RoundRecorder: RoundRecorder
  };
});
