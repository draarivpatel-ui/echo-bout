/*
 * Echo Bout: audio.js
 * Procedural zero-dependency Web Audio retro fighting SFX.
 * All sounds are synthesized at runtime with oscillators and noise buffers.
 * Lazily initialized on first user gesture. Wrapped in try/catch so
 * headless browsers and autoplay policies never throw.
 */
(function (global) {
  'use strict';

  var ctx = null;
  var masterGain = null;
  var muted = false;
  var initialized = false;

  function tryInit() {
    if (initialized) return true;
    initialized = true;
    try {
      var AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) return false;
      ctx = new AC();
      masterGain = ctx.createGain();
      masterGain.gain.value = 0.3;
      masterGain.connect(ctx.destination);
      return true;
    } catch (e) {
      ctx = null;
      return false;
    }
  }

  function resumeCtx() {
    if (ctx && ctx.state === 'suspended') {
      try { ctx.resume(); } catch (e) { /* ignore */ }
    }
  }

  function now() { return ctx ? ctx.currentTime : 0; }

  // Deterministic seeded PRNG (mulberry32) for noise buffers: the same call
  // sequence always produces bit-identical noise, so audio is reproducible
  // across runs. Zero Math.random anywhere in this file.
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  var noiseSeed = 0x9E3779B9;

  // White noise buffer for percussive sounds (deterministic per call index).
  function noiseBuffer(duration) {
    var len = Math.floor(ctx.sampleRate * duration);
    var buf = ctx.createBuffer(1, len, ctx.sampleRate);
    var data = buf.getChannelData(0);
    noiseSeed = (noiseSeed + 0x6D2B79F5) | 0;
    var rng = mulberry32(noiseSeed);
    for (var i = 0; i < len; i++) data[i] = rng() * 2 - 1;
    return buf;
  }

  function playNoise(duration, filterFreq, gainVal, type) {
    if (!ctx || muted) return;
    try {
      resumeCtx();
      var src = ctx.createBufferSource();
      src.buffer = noiseBuffer(duration);
      var filter = ctx.createBiquadFilter();
      filter.type = type || 'bandpass';
      filter.frequency.value = filterFreq;
      filter.Q.value = 0.8;
      var g = ctx.createGain();
      g.gain.setValueAtTime(gainVal, now());
      g.gain.exponentialRampToValueAtTime(0.001, now() + duration);
      src.connect(filter);
      filter.connect(g);
      g.connect(masterGain);
      src.start(now());
      src.stop(now() + duration);
    } catch (e) { /* never throw */ }
  }

  function playTone(freq, duration, type, gainVal, slideTo) {
    if (!ctx || muted) return;
    try {
      resumeCtx();
      var osc = ctx.createOscillator();
      osc.type = type || 'square';
      osc.frequency.setValueAtTime(freq, now());
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, now() + duration);
      var g = ctx.createGain();
      g.gain.setValueAtTime(gainVal, now());
      g.gain.exponentialRampToValueAtTime(0.001, now() + duration);
      osc.connect(g);
      g.connect(masterGain);
      osc.start(now());
      osc.stop(now() + duration);
    } catch (e) { /* never throw */ }
  }

  var SFX = {
    init: function () { return tryInit(); },
    isMuted: function () { return muted; },
    setMuted: function (m) { muted = !!m; },
    toggleMute: function () { muted = !muted; return muted; },

    hit: function () {
      if (!tryInit()) return;
      playNoise(0.08, 1800, 0.5, 'bandpass');
      playTone(150, 0.06, 'square', 0.3, 80);
    },
    heavyHit: function () {
      if (!tryInit()) return;
      playNoise(0.15, 800, 0.7, 'lowpass');
      playTone(80, 0.12, 'sawtooth', 0.5, 40);
    },
    block: function () {
      if (!tryInit()) return;
      playTone(2400, 0.04, 'square', 0.15, 1800);
      playNoise(0.03, 3000, 0.2, 'highpass');
    },
    whiff: function () {
      if (!tryInit()) return;
      playNoise(0.12, 600, 0.15, 'bandpass');
    },
    ko: function () {
      if (!tryInit()) return;
      playTone(120, 0.5, 'sawtooth', 0.6, 30);
      playTone(60, 0.6, 'sawtooth', 0.45, 25);
      playNoise(0.4, 400, 0.5, 'lowpass');
    },
    throw: function () {
      if (!tryInit()) return;
      // grab whoosh into a heavy body thud
      playNoise(0.1, 900, 0.25, 'bandpass');
      playTone(220, 0.09, 'triangle', 0.3, 110);
      playNoise(0.08, 300, 0.35, 'lowpass');
    },
    tech: function () {
      if (!tryInit()) return;
      // clean metallic clink of two grabs cancelling out
      playTone(1600, 0.05, 'square', 0.2, 2400);
      playTone(2400, 0.07, 'square', 0.15, 1200);
      playNoise(0.04, 4000, 0.15, 'highpass');
    },
    special: function () {
      if (!tryInit()) return;
      // rising Echo Surge charge into a deep impact boom
      playTone(200, 0.22, 'sawtooth', 0.3, 900);
      playTone(90, 0.25, 'sawtooth', 0.5, 40);
      playNoise(0.22, 500, 0.5, 'lowpass');
    },
    combo: function () {
      if (!tryInit()) return;
      // bright two-note ping for combo milestones
      playTone(880, 0.07, 'square', 0.18);
      playTone(1320, 0.09, 'square', 0.15);
    },
    bell: function () {
      if (!tryInit()) return;
      playTone(880, 0.3, 'sine', 0.3);
      playTone(1320, 0.25, 'sine', 0.15);
    },
    click: function () {
      if (!tryInit()) return;
      playTone(600, 0.03, 'square', 0.1, 400);
    },
    parry: function () {
      if (!tryInit()) return;
      playTone(1200, 0.1, 'square', 0.2, 2400);
      playTone(1800, 0.08, 'sine', 0.15, 3000);
    },
    // v9: ECHO READ! chime. A short, distinct two-tone ascending ping that
    // cuts through combat audio: bright sine at 2000 Hz sliding up to 3200 Hz,
    // then a confirming fifth at 2667 Hz. Deterministic (fixed frequencies,
    // zero Math.random), silent when muted.
    echoRead: function () {
      if (!tryInit()) return;
      playTone(2000, 0.06, 'sine', 0.22, 3200);
      playTone(2667, 0.08, 'sine', 0.18, 2667);
      playTone(3200, 0.05, 'triangle', 0.12, 3200);
    },
    // v13: metallic parry clang. A bright inharmonic metallic strike: two
    // detuned square partials at a non-octave ratio (2637 Hz and 3951 Hz,
    // roughly a minor sixth apart) plus a short highpass noise transient for
    // the initial contact. Gains stay modest (peak ~0.25 into the 0.3 master)
    // so zero clipping. Deterministic, silent when muted.
    parryClang: function () {
      if (!tryInit()) return;
      playTone(2637, 0.09, 'square', 0.16, 2637);
      playTone(3951, 0.07, 'square', 0.12, 3951);
      playTone(5274, 0.05, 'sine', 0.08, 5274);
      playNoise(0.03, 6000, 0.12, 'highpass');
    },
    // v13: escalating combo chime. The pitch rises with the combo rank tier:
    // CLEAN (2 hits) plays a single mid ping, SHARP (3) adds a fifth, PHANTOM
    // (4) adds an octave, UNTOUCHABLE (6+) adds a bright major third on top.
    // tier is 0-3 (index into the rank ladder). Deterministic, silent when
    // muted, gains stay modest to avoid clipping.
    comboChime: function (tier) {
      if (!tryInit()) return;
      var t = Math.max(0, Math.min(3, Math.floor(tier || 0)));
      // Base frequencies per tier: A5, C6, E6, A6.
      var base = [880, 1046.5, 1318.5, 1760][t];
      playTone(base, 0.07, 'square', 0.14);
      if (t >= 1) playTone(base * 1.5, 0.08, 'square', 0.11);
      if (t >= 2) playTone(base * 2, 0.09, 'triangle', 0.09);
      if (t >= 3) playTone(base * 2.5, 0.1, 'sine', 0.07);
    }
  };

  global.EchoAudio = SFX;
})(typeof self !== 'undefined' ? self : this);
