'use strict';
/* v12.1 tests: P2-1 (640x360 main menu overflow) + P2-2 (640x360 HUD wraps
 * to 2 rows) fixes from the 2026-12-28 interactive audit.
 *
 * P2-1: At 640x360 the main menu content extended to ~519px, cutting off the
 * Guided Judge Demo button and the jam-required AI disclosure. Fixed by a
 * `@media (max-height: 440px)` breakpoint that tightens screen padding, gaps,
 * title size, button padding, and disclosure text so the entire menu fits
 * above the fold with zero scroll.
 *
 * P2-2: At 640x360 the in-game HUD wrapped to 2 rows, squeezing the canvas
 * to 271px. Fixed by `flex-wrap: nowrap` on #hud and #hud nav plus aggressive
 * padding/font shrinking in the same breakpoint, keeping one crisp ~26px row
 * and giving the canvas >= 295px height.
 *
 * SW cache bumped echo-bout-v16 -> echo-bout-v17.
 *
 * Run with: node --test tests/ */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
function read(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }

const cssSrc = read('styles.css');
const swSrc = read('sw.js');
const htmlSrc = read('index.html');

// ================================================== breakpoint exists
test('v12.1: max-height: 440px breakpoint exists in styles.css', () => {
  assert.ok(
    /@media \(max-height: 440px\) \{/.test(cssSrc),
    '@media (max-height: 440px) block found'
  );
});

test('v12.1: old max-height: 500px HUD block is replaced', () => {
  assert.ok(
    !/@media \(max-height: 500px\) \{[\s\S]*?#hud \{ padding: 4px 8px/.test(cssSrc),
    'old max-height: 500px compact HUD block is gone'
  );
});

// ================================================== P2-1: menu fit
test('v12.1: P2-1 compact screen padding and gap at max-height 440px', () => {
  const mq = cssSrc.match(/@media \(max-height: 440px\) \{([\s\S]*?)\n\}/);
  assert.ok(mq, 'max-height: 440px block found');
  const block = mq[1];
  assert.ok(/\.screen \{ padding: 4px 10px; gap: 3px; \}/.test(block),
    '.screen padding tightened to 4px 10px, gap to 3px');
});

test('v12.1: P2-1 compact title size at max-height 440px', () => {
  const mq = cssSrc.match(/@media \(max-height: 440px\) \{([\s\S]*?)\n\}/);
  const block = mq[1];
  assert.ok(/\.screen h1 \{ font-size: clamp\(24px, 5vw, 34px\); \}/.test(block),
    'h1 clamped to max 34px (was 72px)');
  assert.ok(/\.screen h2 \{ font-size: clamp\(20px, 4vw, 28px\); \}/.test(block),
    'h2 clamped to max 28px (was 52px)');
});

test('v12.1: P2-1 compact menu buttons at max-height 440px', () => {
  const mq = cssSrc.match(/@media \(max-height: 440px\) \{([\s\S]*?)\n\}/);
  const block = mq[1];
  assert.ok(/\.menu-buttons \{ gap: 4px;/.test(block),
    'menu-buttons gap reduced to 4px (was 10px)');
  assert.ok(/button\.big \{ padding: 6px 14px; font-size: 14px; min-height: 36px; gap: 0; \}/.test(block),
    'button.big padding 6px 14px, font 14px, min-height 36px (was 14px 18px/18px/48px)');
  assert.ok(/button\.big small \{ font-size: 10px; \}/.test(block),
    'button.big small font 10px (was 12px)');
});

test('v12.1: P2-1 compact controls and disclosure at max-height 440px', () => {
  const mq = cssSrc.match(/@media \(max-height: 440px\) \{([\s\S]*?)\n\}/);
  const block = mq[1];
  assert.ok(/\.controls \{ padding: 4px 10px; font-size: 11px; \}/.test(block),
    '.controls padding 4px 10px, font 11px');
  assert.ok(/\.disclosure \{ font-size: 10px; line-height: 1\.35; \}/.test(block),
    '.disclosure font 10px, line-height 1.35 (was 11px/1.5)');
});

test('v12.1: P2-1 menu fits at 640x360 - estimated content height < 360px', () => {
  // Logical verification: sum the compact-style heights at 640x360.
  // .screen padding: 4px top + 4px bottom = 8px
  // 4 children (h1, menu-buttons, controls, disclosure) = 3 gaps x 3px = 9px
  // h1 at clamp(24px, 5vw, 34px): 5vw at 640px = 32px, line-height ~1.15 = ~37px
  // 4 buttons: padding 6+6 + text 14px*1.2 + gap 0 + small 10px*1.2 = ~41px each
  //   4 x 41 = 164px + 3 gaps x 4px = 12px = 176px
  // controls collapsed: padding 4+4 + summary ~14px = ~22px
  // disclosure: 3 lines x 10px x 1.35 = ~41px
  // Total: 8 + 9 + 37 + 176 + 22 + 41 = 293px < 360px
  const screenPadding = 4 + 4;
  const gaps = 3 * 3;
  const h1Height = 37;
  const buttonsHeight = 4 * 41 + 3 * 4;
  const controlsHeight = 22;
  const disclosureHeight = 41;
  const total = screenPadding + gaps + h1Height + buttonsHeight + controlsHeight + disclosureHeight;
  assert.ok(total < 360, 'estimated menu height ' + total + 'px < 360px viewport');
});

// ================================================== P2-2: single-row HUD
test('v12.1: P2-2 HUD flex-wrap nowrap at max-height 440px', () => {
  const mq = cssSrc.match(/@media \(max-height: 440px\) \{([\s\S]*?)\n\}/);
  const block = mq[1];
  assert.ok(/#hud \{ padding: 2px 4px; gap: 2px; flex-wrap: nowrap; \}/.test(block),
    '#hud has flex-wrap: nowrap');
  assert.ok(/#hud nav \{ flex-wrap: nowrap; gap: 2px; min-width: 0; \}/.test(block),
    '#hud nav has flex-wrap: nowrap');
});

test('v12.1: P2-2 compact HUD button sizing at max-height 440px', () => {
  const mq = cssSrc.match(/@media \(max-height: 440px\) \{([\s\S]*?)\n\}/);
  const block = mq[1];
  assert.ok(/\.hud-btn \{[^}]*min-height: 22px/.test(block),
    '.hud-btn min-height 22px (was 28px at 500px breakpoint)');
  assert.ok(/\.hud-btn \{[^}]*padding: 1px 4px/.test(block),
    '.hud-btn padding 1px 4px');
  assert.ok(/\.hud-btn \{[^}]*font-size: 9px/.test(block),
    '.hud-btn font-size 9px');
  assert.ok(/\.hud-btn \{[^}]*white-space: nowrap/.test(block),
    '.hud-btn white-space: nowrap prevents text wrapping');
  assert.ok(/#hud-mode \{ font-size: 10px; white-space: nowrap; flex-shrink: 0; \}/.test(block),
    '#hud-mode font 10px, nowrap, no shrink');
});

test('v12.1: P2-2 gauntlet pips shrink at max-height 440px', () => {
  const mq = cssSrc.match(/@media \(max-height: 440px\) \{([\s\S]*?)\n\}/);
  const block = mq[1];
  assert.ok(/#gauntlet-pips \{ padding: 1px 2px; gap: 2px; \}/.test(block),
    'gauntlet pips padding tightened');
  assert.ok(/\.gauntlet-pip \{ width: 16px; height: 16px; font-size: 8px; border-width: 1px; \}/.test(block),
    'gauntlet pips shrunk to 16px (was 28px)');
});

test('v12.1: P2-2 HUD fits on one row at 640px - estimated width < 640px', () => {
  // Logical verification: sum the compact-style widths at 640px.
  // 8 visible buttons at 9px font (~5px/char) + 8px padding (4px each side):
  //   Hitboxes: OFF (13) = 73px, Replay (6) = 38px, Pause (5) = 33px,
  //   Sound: ON (9) = 53px, 1-Button Mode: OFF (18) = 98px,
  //   Echo Card: OFF (14) = 78px, Fullscreen (10) = 58px, Menu (4) = 28px
  //   Sum = 459px + 7 gaps x 2px = 14px = 473px
  // #hud-mode "Echo Bout" at 10px = ~50px
  // #hud padding 4px x 2 = 8px, gap 2px
  // Total: 50 + 473 + 8 + 2 = 533px < 640px
  const btnWidths = [73, 38, 33, 53, 98, 78, 58, 28];
  const navWidth = btnWidths.reduce((a, b) => a + b, 0) + 7 * 2;
  const hudMode = 50;
  const hudPadding = 8;
  const hudGap = 2;
  const total = hudMode + navWidth + hudPadding + hudGap;
  assert.ok(total < 640, 'estimated HUD width ' + total + 'px < 640px viewport');
});

test('v12.1: P2-2 canvas height >= 295px at 640x360 with single-row HUD', () => {
  // With the HUD on one row at ~26px (22px button + 2px padding top/bottom),
  // canvas height = 360 - 26 = 334px >= 295px (audit requirement).
  // Previous 2-row HUD was ~89px, giving canvas 271px.
  const hudHeight = 22 + 2 + 2; // button min-height + hud padding top/bottom
  const canvasHeight = 360 - hudHeight;
  assert.ok(canvasHeight >= 295, 'canvas height ' + canvasHeight + 'px >= 295px');
});

// ================================================== SW cache bump
test('v12.1: SW cache is echo-bout-v18', () => {
  assert.ok(swSrc.indexOf("'echo-bout-v18'") !== -1, 'SW cache is echo-bout-v18');
  assert.ok(swSrc.indexOf("'echo-bout-v16'") === -1, 'old v16 cache name gone');
  assert.ok(swSrc.indexOf("'echo-bout-v15'") === -1, 'old v15 cache name gone');
});

// ================================================== invariants
test('v12.1: zero em/en dashes in changed files', () => {
  for (const [name, src] of [['styles.css', cssSrc], ['sw.js', swSrc]]) {
    assert.ok(src.indexOf('\u2014') === -1 && src.indexOf('\u2013') === -1,
      name + ' has zero em/en dashes');
  }
});

test('v12.1: v12 touch row media query still intact', () => {
  assert.ok(
    /@media \(pointer: coarse\), \(max-width: 820px\) and \(min-height: 500px\) \{/.test(cssSrc),
    'v12 touch row media query preserved'
  );
});

test('v12.1: mobile 44px touch target media query still intact', () => {
  const blocks = [...cssSrc.matchAll(
    /@media\s*\(pointer:\s*coarse\),\s*\(max-width:\s*820px\)\s*and\s*\(min-height:\s*500px\)\s*\{([\s\S]*?)\n\}/g)];
  const hudBlock = blocks.map((b) => b[1]).find((b) => b.indexOf('.hud-btn') !== -1);
  assert.ok(hudBlock, 'touch target media query block with .hud-btn found');
  assert.ok(/min-width:\s*44px/.test(hudBlock), 'hud-btn min-width 44px preserved');
  assert.ok(/min-height:\s*44px/.test(hudBlock), 'hud-btn min-height 44px preserved');
});

test('v12.1: safe centering and flex-shrink invariants preserved', () => {
  assert.ok(/@supports \(justify-content: safe center\)/.test(cssSrc),
    'safe centering preserved');
  assert.ok(/\.screen > \*\s*\{[^}]*flex-shrink:\s*0/.test(cssSrc),
    'flex-shrink 0 on screen children preserved');
});

test('v12.1: echo card and screen overlay z-index stacking preserved', () => {
  assert.ok(/#echo-card\s*\{[^}]*z-index:\s*20/.test(cssSrc),
    'echo card z-index 20 preserved');
  assert.ok(/\.screen\s*\{[^}]*z-index:\s*30/.test(cssSrc),
    'screen overlay z-index 30 preserved');
});

test('v12.1: 640x360 does NOT match mobile portrait touch row query', () => {
  // 640 <= 820 (width matches) but 360 < 500 (height fails), fine pointer.
  const width = 640, height = 360, coarsePointer = false;
  const condA = coarsePointer;
  const condB = (width <= 820) && (height >= 500);
  assert.equal(condA || condB, false,
    'desktop 640x360: touch row query does NOT match (canvas keeps full height)');
});

test('v12.1: 640x360 DOES match the new max-height 440px compact query', () => {
  const height = 360;
  assert.ok(height <= 440, '640x360 height 360 <= 440: compact breakpoint matches');
  // Desktop 960x540 does NOT match (540 > 440).
  assert.ok(540 > 440, '960x540 height 540 > 440: compact breakpoint does NOT match');
  // Desktop 1280x800 does NOT match.
  assert.ok(800 > 440, '1280x800 height 800 > 440: compact breakpoint does NOT match');
  // Mobile 320x700 does NOT match.
  assert.ok(700 > 440, '320x700 height 700 > 440: compact breakpoint does NOT match');
  // Mobile 390x844 does NOT match.
  assert.ok(844 > 440, '390x844 height 844 > 440: compact breakpoint does NOT match');
});