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

  // White noise buffer for percussive sounds.
  function noiseBuffer(duration) {
    var len = Math.floor(ctx.sampleRate * duration);
    var buf = ctx.createBuffer(1, len, ctx.sampleRate);
    var data = buf.getChannelData(0);
    for (var i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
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
      playNoise(0.4, 400, 0.5, 'lowpass');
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
    }
  };

  global.EchoAudio = SFX;
})(typeof self !== 'undefined' ? self : this);
