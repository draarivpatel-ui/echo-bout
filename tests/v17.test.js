'use strict';
/*
 * v17: Compact mobile HUD + small-viewport fighter presence scale.
 *
 * Change 1 (styles.css): at narrow phone widths (<=480px) the top HUD stays
 * on ONE row. #hud-mode and #gauntlet-pips stay fixed on the left; the nav
 * scrolls horizontally inside its own box (overflow-x: auto, min-width: 0,
 * flex: 1 1 auto). Zero document overflow, all touch targets stay >= 44px,
 * zero text clipping (white-space: nowrap on buttons).
 *
 * Change 2 (src/renderer.js): dynamic fighter presence scale computed from
 * canvas CSS height in worldTransform(). Below 500 CSS px tall (640x360
 * itch.io iframe) fighters render up to 1.3x larger anchored at the feet.
 * At >= 500 CSS px (desktop 1280x800, mobile 390x844 portrait) the scale is
 * exactly 1.0: zero visual change. applyFighterScale(f) is the shared helper
 * used by drawFighter, drawStrikeTelegraphs, and drawEchoReadTelegraph so
 * all fighter-anchored visuals scale together. Screen-space labels
 * (drawEchoReadCue, drawTechPrompt) multiply fighter height by fighterScale.
 * drawBoxes (hitbox overlay) intentionally does NOT scale: it always shows
 * true simulation geometry. The simulation never sees fighterScale.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
function read(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }

const cssSrc = read('styles.css');
const rendererSrc = read('src/renderer.js');
const swSrc = read('sw.js');

// ================================================== Change 1: compact mobile HUD

// Extract the LAST @media (max-width: 480px) block body from styles.css.
// There are two such blocks (the original small-phone tweaks and the v17
// compact HUD block at the end of the file). This returns only the v17 one.
function lastCompactHudBlock() {
  const idx = cssSrc.lastIndexOf('@media (max-width: 480px)');
  assert.ok(idx !== -1, 'found @media (max-width: 480px) in styles.css');
  const rest = cssSrc.slice(idx);
  // Find the matching closing brace: the block ends at the first "\n}" that
  // is followed only by whitespace until end of file.
  const closeIdx = rest.indexOf('\n}');
  assert.ok(closeIdx !== -1, 'found closing brace of the compact HUD block');
  return rest.slice(0, closeIdx);
}

test('v17: styles.css has a max-width: 480px compact HUD media query', () => {
  const body = lastCompactHudBlock();
  assert.ok(/#hud \{[\s\S]*?flex-wrap: nowrap/.test(body),
    'compact HUD block sets #hud flex-wrap: nowrap');
});

test('v17: compact HUD nav scrolls horizontally inside its own box', () => {
  const body = lastCompactHudBlock();
  const navMatch = body.match(/#hud nav \{([\s\S]*?)\}/);
  assert.ok(navMatch, 'found #hud nav rule inside the compact HUD block');
  const navBody = navMatch[1];
  assert.ok(/flex-wrap: nowrap/.test(navBody), 'nav is nowrap');
  assert.ok(/overflow-x: auto/.test(navBody), 'nav scrolls horizontally');
  assert.ok(/min-width: 0/.test(navBody), 'nav can shrink below content size');
  assert.ok(/flex: 1 1 auto/.test(navBody), 'nav fills remaining HUD width');
});

test('v17: compact HUD hides scrollbars for a clean native feel', () => {
  const body = lastCompactHudBlock();
  assert.ok(/scrollbar-width: none/.test(body),
    'scrollbar-width: none present in compact HUD block');
  assert.ok(/#hud nav::-webkit-scrollbar \{ display: none; \}/.test(body),
    'webkit scrollbar hidden on #hud nav');
});

test('v17: hud-mode and gauntlet-pips stay fixed (flex-shrink: 0)', () => {
  const body = lastCompactHudBlock();
  assert.ok(/#hud-mode \{ flex-shrink: 0; white-space: nowrap; \}/.test(body),
    'hud-mode does not shrink and never wraps');
  assert.ok(/#gauntlet-pips \{ flex-shrink: 0; \}/.test(body),
    'gauntlet-pips does not shrink');
});

test('v17: hud buttons never shrink or clip text in the compact HUD', () => {
  const body = lastCompactHudBlock();
  assert.ok(/\.hud-btn \{ flex-shrink: 0; white-space: nowrap; \}/.test(body),
    'hud-btn flex-shrink: 0 + white-space: nowrap');
});

test('v17: compact HUD block is the LAST media query in styles.css', () => {
  // Ensures the nowrap rules override the base flex-wrap: wrap on #hud.
  const lastMediaIdx = cssSrc.lastIndexOf('@media (max-width: 480px)');
  const maxHeightIdx = cssSrc.lastIndexOf('@media (max-height: 440px)');
  assert.ok(lastMediaIdx > maxHeightIdx,
    'max-width: 480px block comes after max-height: 440px block');
  // Nothing but whitespace after the closing brace of the last block.
  const tail = cssSrc.slice(lastMediaIdx);
  const closeIdx = tail.lastIndexOf('}');
  assert.ok(tail.slice(closeIdx + 1).trim() === '',
    'nothing after the compact HUD block');
});

test('v17: touch targets stay >= 44px (coarse-pointer rule untouched)', () => {
  // The coarse-pointer / narrow-portrait rule that sets 44px min targets
  // must still be present and must NOT be overridden by the v17 block.
  assert.ok(/\.hud-btn \{ min-width: 44px; min-height: 44px; padding: 10px 12px; \}/.test(cssSrc),
    '44px touch target rule still present');
  // The v17 block must not override .hud-btn min-width or min-height.
  // (min-width: 0 on #hud nav is fine: that is the scroll container.)
  const body = lastCompactHudBlock();
  const hudBtnMatch = body.match(/\.hud-btn \{([\s\S]*?)\}/);
  assert.ok(hudBtnMatch, 'found .hud-btn rule in compact HUD block');
  assert.ok(!/min-width/.test(hudBtnMatch[1]),
    'v17 .hud-btn rule does not override min-width');
  assert.ok(!/min-height/.test(hudBtnMatch[1]),
    'v17 .hud-btn rule does not override min-height');
});

// ================================================== Change 2: fighter presence scale

test('v17: renderer constructor initializes fighterScale to 1', () => {
  assert.ok(/this\.fighterScale = 1;/.test(rendererSrc),
    'fighterScale initialized in constructor');
});

test('v17: worldTransform computes fighterScale from CSS pixel height', () => {
  const m = rendererSrc.match(
    /Renderer\.prototype\.worldTransform\s*=\s*function\s*\(\)\s*\{([\s\S]*?)\n  \};/
  );
  assert.ok(m, 'worldTransform method found');
  const body = m[1];
  assert.ok(/cssH = h \/ \(this\.dpr \|\| 1\)/.test(body),
    'computes CSS height from device pixels and dpr');
  assert.ok(/cssH >= 500 \? 1 :/.test(body),
    'scale is exactly 1.0 at >= 500 CSS px');
  assert.ok(/Math\.min\(1\.3,/.test(body),
    'scale caps at 1.3x on very small canvases');
  assert.ok(/this\.fighterScale = /.test(body),
    'assigns this.fighterScale');
});

test('v17: applyFighterScale helper translates to feet and scales', () => {
  const m = rendererSrc.match(
    /Renderer\.prototype\.applyFighterScale\s*=\s*function\s*\(f\)\s*\{([\s\S]*?)\n  \};/
  );
  assert.ok(m, 'applyFighterScale method found');
  const body = m[1];
  assert.ok(/this\.ctx\.translate\(f\.x, -f\.y\)/.test(body),
    'translates to the fighter feet');
  assert.ok(/this\.fighterScale !== 1/.test(body),
    'only scales when fighterScale differs from 1');
  assert.ok(/this\.ctx\.scale\(this\.fighterScale, this\.fighterScale\)/.test(body),
    'applies uniform scale');
});

test('v17: drawFighter uses applyFighterScale instead of raw translate', () => {
  const m = rendererSrc.match(
    /Renderer\.prototype\.drawFighter\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/
  );
  assert.ok(m, 'drawFighter method found');
  assert.ok(/this\.applyFighterScale\(f\)/.test(m[1]),
    'drawFighter calls applyFighterScale(f)');
});

test('v17: drawStrikeTelegraphs scales with the fighter via applyFighterScale', () => {
  const m = rendererSrc.match(
    /Renderer\.prototype\.drawStrikeTelegraphs\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/
  );
  assert.ok(m, 'drawStrikeTelegraphs method found');
  const body = m[1];
  assert.ok(/this\.applyFighterScale\(f\)/.test(body),
    'telegraphs use applyFighterScale');
  assert.ok(/ctx\.save\(\)/.test(body) && /ctx\.restore\(\)/.test(body),
    'wrapped in save/restore');
  assert.ok(/reducedMotion/.test(body),
    'reduced-motion path preserved');
});

test('v17: drawEchoReadTelegraph scales with the ghost via applyFighterScale', () => {
  const m = rendererSrc.match(
    /Renderer\.prototype\.drawEchoReadTelegraph\s*=\s*function\s*\(snap\)\s*\{([\s\S]*?)\n  \};/
  );
  assert.ok(m, 'drawEchoReadTelegraph method found');
  const body = m[1];
  assert.ok(/this\.applyFighterScale\(ghost\)/.test(body),
    'echo read ring uses applyFighterScale(ghost)');
  assert.ok(/ctx\.arc/.test(body), 'cyan ring kept');
  assert.ok(!/fillText/.test(body),
    'ring method still draws no world-scaled label');
});

test('v17: drawDashTrail scales ellipse sizes by fighterScale', () => {
  const m = rendererSrc.match(
    /Renderer\.prototype\.drawDashTrail\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/
  );
  assert.ok(m, 'drawDashTrail method found');
  const body = m[1];
  assert.ok(/var S = this\.fighterScale;/.test(body),
    'captures fighterScale as S');
  assert.ok(/h \* 0\.45 \* S/.test(body),
    'ellipse y-offset scales by S');
  assert.ok(/reducedMotion/.test(body),
    'reduced-motion path preserved');
});

test('v17: drawEchoReadCue multiplies fighter height by fighterScale', () => {
  const m = rendererSrc.match(
    /Renderer\.prototype\.drawEchoReadCue\s*=\s*function\s*\(snap, t\)\s*\{([\s\S]*?)\n  \};/
  );
  assert.ok(m, 'drawEchoReadCue method found');
  const body = m[1];
  assert.ok(/h \*= this\.fighterScale;/.test(body),
    'height scaled before screen projection');
  // The v11-pinned screen-space projection pattern must be preserved.
  assert.ok(/t\.groundY - \(ghost\.y \+ h\) \* scale/.test(body),
    'screen-space projection pattern unchanged');
  assert.ok(/Math\.max\(12 \* dpr/.test(body),
    'font 12 CSS px floor preserved');
});

test('v17: drawTechPrompt multiplies fighter height by fighterScale', () => {
  const m = rendererSrc.match(
    /Renderer\.prototype\.drawTechPrompt\s*=\s*function\s*\(snap, t\)\s*\{([\s\S]*?)\n  \};/
  );
  assert.ok(m, 'drawTechPrompt method found');
  assert.ok(/h \*= this\.fighterScale;/.test(m[1]),
    'height scaled before screen projection');
});

test('v17: drawBoxes does NOT scale (hitbox overlay shows true geometry)', () => {
  const m = rendererSrc.match(
    /Renderer\.prototype\.drawBoxes\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/
  );
  assert.ok(m, 'drawBoxes method found');
  assert.ok(!/applyFighterScale/.test(m[1]),
    'drawBoxes does not call applyFighterScale');
  assert.ok(!/fighterScale/.test(m[1]),
    'drawBoxes does not reference fighterScale');
});

test('v17: fighterScale is purely visual (simulation modules unchanged)', () => {
  // engine.js and echo_ai.js must not reference fighterScale at all.
  const engineSrc = read('src/engine.js');
  const echoSrc = read('src/echo_ai.js');
  assert.ok(!/fighterScale/.test(engineSrc),
    'engine.js has zero fighterScale references');
  assert.ok(!/fighterScale/.test(echoSrc),
    'echo_ai.js has zero fighterScale references');
});

test('v17: fighterScale formula produces expected values', () => {
  // Mirror the formula from worldTransform and verify boundary behavior.
  function computeScale(cssH) {
    return cssH >= 500 ? 1 : Math.min(1.3, 1 + (500 - cssH) / 500 * 0.6);
  }
  assert.equal(computeScale(800), 1, 'desktop 1280x800: scale 1.0');
  assert.equal(computeScale(752), 1, 'desktop canvas ~752px: scale 1.0');
  assert.equal(computeScale(656), 1, 'mobile portrait canvas ~656px: scale 1.0');
  assert.equal(computeScale(500), 1, 'threshold 500px: scale 1.0');
  assert.ok(computeScale(499) > 1, 'just below threshold: scale > 1');
  assert.ok(Math.abs(computeScale(334) - 1.1992) < 0.001,
    '640x360 canvas ~334px: scale ~1.20, got ' + computeScale(334));
  assert.equal(computeScale(0), 1.3, 'zero height caps at 1.3');
  assert.equal(computeScale(100), 1.3, 'very small caps at 1.3');
});

// ================================================== SW version bump

test('v17: SW cache is echo-bout-v27 and v23 is gone', () => {
  assert.ok(swSrc.indexOf("'echo-bout-v27'") !== -1, 'cache is echo-bout-v27');
  assert.ok(swSrc.indexOf("'echo-bout-v23'") === -1, 'old v23 cache name gone');
});

// ================================================== hygiene

test('v17: zero em/en dashes in changed files', () => {
  for (const rel of ['styles.css', 'src/renderer.js', 'sw.js', 'tests/v17.test.js']) {
    const src = read(rel);
    assert.ok(!src.includes('\u2014'), rel + ' has no em dash');
    assert.ok(!src.includes('\u2013'), rel + ' has no en dash');
  }
});

test('v17: zero Math.random() in src/', () => {
  for (const rel of ['src/engine.js', 'src/echo_ai.js', 'src/audio.js',
    'src/renderer.js', 'src/app.js']) {
    const src = read(rel);
    assert.ok(!/Math\.random\s*\(/.test(src), rel + ' has no Math.random()');
  }
});
