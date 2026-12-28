'use strict';
/* Accessibility v3 tests: WCAG contrast math for the canvas HUD backing and
 * HUD button borders, aria-live status region wiring, prefers-reduced-motion
 * support, and mobile touch-target rules. Run with: node --test tests/ */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
function read(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }

const rendererSrc = read('src/renderer.js');
const appSrc = read('src/app.js');
const cssSrc = read('styles.css');
const htmlSrc = read('index.html');

// ------------------------------------------------------- WCAG contrast math
function channelLin(c) {
  c /= 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
function luminance(rgb) {
  return 0.2126 * channelLin(rgb[0]) + 0.7152 * channelLin(rgb[1]) + 0.0722 * channelLin(rgb[2]);
}
function contrastRatio(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}
function hexRgb(hex) {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
function composite(fg, alpha, bg) {
  return [0, 1, 2].map((i) => alpha * fg[i] + (1 - alpha) * bg[i]);
}

// --------------------------------------- P0.1: canvas HUD backing contrast
// The backing color is read from renderer.js so the test tracks the source.
const backingMatch = rendererSrc.match(/HUD_BACKING = 'rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)'/);
const lowTimeMatch = rendererSrc.match(/HUD_LOW_TIME = '(#[0-9a-fA-F]{6})'/);

// Worst-case backdrop: the lightest arena sky (Sunlit Courtyard top stop).
const WORST_SKY = hexRgb('#f7d9a0');

function hudBackdrop(sky) {
  assert.ok(backingMatch, 'HUD_BACKING constant found in renderer.js');
  const fg = [Number(backingMatch[1]), Number(backingMatch[2]), Number(backingMatch[3])];
  return composite(fg, Number(backingMatch[4]), sky || WORST_SKY);
}

test('P0.1: renderer.js defines dark translucent HUD backing rgba(12, 16, 26, 0.88)', () => {
  assert.ok(backingMatch, 'HUD_BACKING constant found');
  assert.deepEqual(backingMatch.slice(1, 4).map(Number), [12, 16, 26]);
  assert.equal(Number(backingMatch[4]), 0.88);
});

test('P0.1: white HUD text >= 7:1 on backing over the lightest arena sky', () => {
  const ratio = contrastRatio(hexRgb('#ffffff'), hudBackdrop());
  assert.ok(ratio >= 7, 'white on backing = ' + ratio.toFixed(2) + ':1 (need >= 7)');
});

test('P0.1: echo profile accent text >= 7:1 on the backing', () => {
  const ratio = contrastRatio(hexRgb('#39e6ff'), hudBackdrop());
  assert.ok(ratio >= 7, 'echo accent on backing = ' + ratio.toFixed(2) + ':1 (need >= 7)');
});

test('P0.1: banner sub-text >= 7:1 on the backing', () => {
  const ratio = contrastRatio(hexRgb('#ffd23e'), hudBackdrop());
  assert.ok(ratio >= 7, 'banner sub on backing = ' + ratio.toFixed(2) + ':1 (need >= 7)');
});

test('P0.1: training readout text >= 7:1 on the backing', () => {
  const ratio = contrastRatio(hexRgb('#9fe8ff'), hudBackdrop());
  assert.ok(ratio >= 7, 'training text on backing = ' + ratio.toFixed(2) + ':1 (need >= 7)');
});

test('P0.1: low-timer warning color >= 7:1 on the backing', () => {
  assert.ok(lowTimeMatch, 'HUD_LOW_TIME constant found');
  const ratio = contrastRatio(hexRgb(lowTimeMatch[1]), hudBackdrop());
  assert.ok(ratio >= 7, 'low-timer ' + lowTimeMatch[1] + ' on backing = ' +
    ratio.toFixed(2) + ':1 (need >= 7)');
});

test('P0.1: white HUD text >= 7:1 on the backing over every arena sky stop', () => {
  const skies = ['#f7d9a0', '#f2b56b', '#0b1026', '#1b1040', '#2b1d3a', '#6b3a4a'];
  for (const sky of skies) {
    const ratio = contrastRatio(hexRgb('#ffffff'), hudBackdrop(hexRgb(sky)));
    assert.ok(ratio >= 7, 'white on backing over ' + sky + ' = ' + ratio.toFixed(2) + ':1');
  }
});

test('P0.1: drawHud paints the backing strip before any HUD text', () => {
  const m = rendererSrc.match(/Renderer\.prototype\.drawHud\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'drawHud body found');
  const body = m[1];
  const stripIdx = body.indexOf('HUD_BACKING');
  const textIdx = body.indexOf("fillText('ROUND ");
  assert.ok(stripIdx !== -1, 'backing strip painted in drawHud');
  assert.ok(textIdx !== -1, 'round counter text drawn');
  assert.ok(stripIdx < textIdx, 'backing painted before text');
});

test('P0.1: banner backing uses the same dark HUD backing', () => {
  const m = rendererSrc.match(/Renderer\.prototype\.drawBanner\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'drawBanner body found');
  assert.ok(/HUD_BACKING/.test(m[1]), 'banner band uses HUD_BACKING');
  assert.ok(!/rgba\(0,0,0,0\.35\)/.test(m[1]), 'old weak banner backing removed');
});

test('P0.1: round-win pips on the backing keep >= 3:1 (non-text UI contrast)', () => {
  const bg = hudBackdrop();
  for (const pip of ['#2f6fed', '#ff5d73']) {
    const ratio = contrastRatio(hexRgb(pip), bg);
    assert.ok(ratio >= 3, 'filled pip ' + pip + ' on backing = ' + ratio.toFixed(2) + ':1');
  }
  const emptyMatch = rendererSrc.match(/rgba\(255,\s*255,\s*255,\s*(0\.\d+)\)/);
  assert.ok(emptyMatch, 'empty pip alpha found in renderer.js');
  const empty = composite([255, 255, 255], Number(emptyMatch[1]), bg);
  const ratio = contrastRatio(empty, bg);
  assert.ok(ratio >= 3, 'empty pip (alpha ' + emptyMatch[1] + ') on backing = ' +
    ratio.toFixed(2) + ':1 (need >= 3)');
});

// ------------------------------------- P1: HUD button border + focus contrast
// DOM side: page background #0b1026 with the HUD bar panel rgba(10,14,35,0.88).
const PAGE_BG = hexRgb('#0b1026');
const PANEL = composite([10, 14, 35], 0.88, PAGE_BG);

test('P1: HUD button border contrast >= 3.5:1 against the bar background', () => {
  const m = cssSrc.match(/\.hud-btn\s*\{[^}]*border:\s*1px solid rgba\(57,\s*230,\s*255,\s*([\d.]+)\)/);
  assert.ok(m, 'hud-btn border rule found in styles.css');
  const alpha = Number(m[1]);
  const border = composite([57, 230, 255], alpha, PANEL);
  const ratio = contrastRatio(border, PANEL);
  assert.ok(ratio >= 3.5, 'border alpha ' + alpha + ' vs panel = ' +
    ratio.toFixed(2) + ':1 (need >= 3.5)');
});

test('P1: HUD button border contrast >= 3:1 against its own button background', () => {
  const m = cssSrc.match(/\.hud-btn\s*\{[^}]*border:\s*1px solid rgba\(57,\s*230,\s*255,\s*([\d.]+)\)/);
  assert.ok(m, 'hud-btn border rule found');
  const btnBgMatch = cssSrc.match(/\.hud-btn\s*\{[^}]*background:\s*rgba\(57,\s*230,\s*255,\s*([\d.]+)\)/);
  assert.ok(btnBgMatch, 'hud-btn background rule found');
  const border = composite([57, 230, 255], Number(m[1]), PANEL);
  const btnBg = composite([57, 230, 255], Number(btnBgMatch[1]), PANEL);
  const ratio = contrastRatio(border, btnBg);
  assert.ok(ratio >= 3, 'border vs button background = ' + ratio.toFixed(2) + ':1 (need >= 3)');
});

test('P1: HUD button :focus-visible outline contrast >= 3:1', () => {
  const m = cssSrc.match(/\.hud-btn:focus-visible\s*\{([^}]*)\}/);
  assert.ok(m, 'hud-btn:focus-visible rule found');
  assert.ok(/outline:\s*2px solid var\(--accent\)/.test(m[1]), 'focus outline uses accent color');
  assert.ok(!/outline:\s*none/.test(m[1]), 'focus outline is not suppressed');
  const ratio = contrastRatio(hexRgb('#39e6ff'), PANEL);
  assert.ok(ratio >= 3, 'focus outline vs panel = ' + ratio.toFixed(2) + ':1 (need >= 3)');
});

// --------------------------------------------- P1: mobile touch targets 44px
test('P1: coarse/narrow media query lifts HUD buttons to >= 44x44px', () => {
  const blocks = [...cssSrc.matchAll(
    /@media\s*\(pointer:\s*coarse\),\s*\(max-width:\s*820px\)\s*and\s*\(min-height:\s*500px\)\s*\{([\s\S]*?)\n\}/g)];
  const hudBlock = blocks.map((b) => b[1]).find((b) => b.indexOf('.hud-btn') !== -1);
  assert.ok(hudBlock, 'media query block containing .hud-btn found');
  assert.ok(/min-width:\s*44px/.test(hudBlock), 'hud-btn min-width 44px');
  assert.ok(/min-height:\s*44px/.test(hudBlock), 'hud-btn min-height 44px');
});

// ------------------------------------------- P1: aria-live status region
test('P1: index.html has a visually-hidden aria-live="polite" status region', () => {
  assert.ok(/id="sr-status"/.test(htmlSrc), '#sr-status exists');
  assert.ok(/aria-live="polite"/.test(htmlSrc), 'aria-live="polite" present');
  assert.ok(/role="status"/.test(htmlSrc), 'role="status" present');
  assert.ok(/aria-atomic="true"/.test(htmlSrc), 'aria-atomic present');
  const m = htmlSrc.match(/<div id="sr-status"[^>]*>/);
  assert.ok(m && /class="sr-only"/.test(m[0]), 'sr-status uses the sr-only class');
});

test('P1: styles.css defines the .sr-only visually-hidden pattern', () => {
  const m = cssSrc.match(/\.sr-only\s*\{([^}]*)\}/);
  assert.ok(m, '.sr-only rule found');
  assert.ok(/position:\s*absolute/.test(m[1]), 'absolutely positioned');
  assert.ok(/width:\s*1px/.test(m[1]) && /height:\s*1px/.test(m[1]), '1x1 px box');
  assert.ok(/overflow:\s*hidden/.test(m[1]), 'overflow hidden');
  assert.ok(/clip:/.test(m[1]), 'clip pattern present');
});

test('P1: app.js announces match start, round flow, winner, pause and mute', () => {
  assert.ok(/App\.prototype\.announce\s*=\s*function/.test(appSrc), 'announce() defined');
  assert.ok(/getElementById\('sr-status'\)/.test(appSrc), 'announce targets #sr-status');
  assert.ok(/announce\('Echo Arcade match started/.test(appSrc), 'match start announced');
  assert.ok(/announce\('Training Lab started/.test(appSrc), 'training start announced');
  assert.ok(/'Ready\.'/.test(appSrc), 'READY transition announced');
  assert.ok(/'Fight!'/.test(appSrc), 'FIGHT transition announced');
  assert.ok(/announce\('Round ' \+ nextRound/.test(appSrc), 'round transition announced');
  assert.ok(/Player 1 wins the round/.test(appSrc), 'round win announced');
  assert.ok(/'Match over\. '/.test(appSrc), 'match winner announced');
  assert.ok(/announce\('Game paused\.'\)/.test(appSrc), 'pause announced');
  assert.ok(/announce\('Game resumed\.'\)/.test(appSrc), 'resume announced');
  assert.ok(/'Sound off\.'/.test(appSrc) && /'Sound on\.'/.test(appSrc), 'mute toggle announced');
});

// ---------------------------------------- P1: prefers-reduced-motion support
test('P1: app.js respects prefers-reduced-motion via matchMedia', () => {
  assert.ok(/matchMedia\('\(prefers-reduced-motion: reduce\)'\)/.test(appSrc),
    'matchMedia query present in app.js');
  assert.ok(/setReducedMotion/.test(appSrc), 'renderer.setReducedMotion wired in app.js');
});

test('P1: renderer suppresses screen shake under reduced motion', () => {
  const m = rendererSrc.match(/Renderer\.prototype\.addShake\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'addShake body found');
  assert.ok(/reducedMotion/.test(m[1]), 'addShake early-returns under reducedMotion');
  const s = rendererSrc.match(/Renderer\.prototype\.setReducedMotion\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(s, 'setReducedMotion defined');
  assert.ok(/shakeFrames = 0/.test(s[1]), 'setReducedMotion clears active shake');
});

test('P1: renderer thins hit-spark particles under reduced motion (visual only)', () => {
  const m = rendererSrc.match(/Renderer\.prototype\.drawParticles\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'drawParticles body found');
  assert.ok(/reducedMotion/.test(m[1]), 'drawParticles checks reducedMotion');
});

test('P1: reduced motion never touches core simulation physics (v7: only gates KO slow-mo entry)', () => {
  // v7: the engine has a reducedMotion flag that ONLY gates entry into the
  // koSlowmo phase (KO slow-motion finish). Core physics, hitstop, damage,
  // and RNG are never branched on reducedMotion. Verify the flag is only
  // read in checkRoundEnd, not in updateFighter/resolveCombat/step physics.
  const src = read('src/engine.js');
  // The flag may be referenced (v7 KO slow-mo bypass) but must not appear
  // in the core physics functions.
  const updateFighterMatch = src.match(/Match\.prototype\.updateFighter\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(updateFighterMatch, 'updateFighter body found');
  assert.ok(!/reducedMotion/.test(updateFighterMatch[1]), 'updateFighter has no reducedMotion branches');
  const resolveCombatMatch = src.match(/Match\.prototype\.resolveCombat\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(resolveCombatMatch, 'resolveCombat body found');
  assert.ok(!/reducedMotion/.test(resolveCombatMatch[1]), 'resolveCombat has no reducedMotion branches');
  // echo_ai.js must remain completely free of reduced-motion references.
  const echoSrc = read('src/echo_ai.js');
  assert.ok(!/matchMedia|prefers-reduced-motion|reducedMotion|setReducedMotion/.test(echoSrc),
    'echo_ai.js has no reduced-motion branches (AI policy untouched)');
});

// ---------------------------------------------------- SW cache version bump
test('SW: cache version is echo-bout-v16 with navigation-only fallback intact', () => {
  const sw = read('sw.js');
  assert.ok(/'echo-bout-v16'/.test(sw), 'cache name is echo-bout-v16');
  assert.ok(!/'echo-bout-v15'/.test(sw), 'old v15 cache name gone');
  assert.ok(!/'echo-bout-v14'/.test(sw), 'old v14 cache name gone');
  assert.ok(!/'echo-bout-v11'/.test(sw), 'old v11 cache name gone');
  assert.ok(!/'echo-bout-v9'/.test(sw), 'old v9 cache name gone');
  assert.ok(!/'echo-bout-v8'/.test(sw), 'old v8 cache name gone');
  assert.ok(/event\.request\.mode\s*===\s*'navigate'/.test(sw), 'navigation-only fallback kept');
  assert.ok(/k\.indexOf\('echo-bout-'\)\s*===\s*0/.test(sw), 'scoped cache pruning kept');
});
