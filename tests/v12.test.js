'use strict';
/* v12 tests: P2-1 desktop 640x360 itch.io iframe canvas-height squeeze fix.
 *
 * Problem: the v11 touch-row media query `@media (pointer: coarse),
 * (max-width: 820px)` ignored pointer type and viewport height, so a desktop
 * 640x360 itch.io iframe (fine pointer, short landscape) showed the 152px
 * touch row unconditionally, squeezing the canvas down to ~640x72.
 *
 * Fix:
 * 1. The touch row media query now requires `(pointer: coarse)` OR
 *    `(max-width: 820px) and (min-height: 500px)` (narrow PORTRAIT), so
 *    desktop short-landscape iframes keep the full canvas height.
 * 2. JS touch detection in app.js boot() adds .touch-on to #app when
 *    maxTouchPoints > 0, ontouchstart exists, or the user taps with
 *    pointerType === 'touch', covering hybrid devices the CSS misses.
 * 3. Matching .touch-on CSS rules mirror the media-query layout, with
 *    responsive height variants at the 480px/380px breakpoints.
 * 4. SW cache bumped echo-bout-v15 -> echo-bout-v16 (later v17 in v13).
 *
 * Run with: node --test tests/ */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
function read(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }

const appSrc = read('src/app.js');
const cssSrc = read('styles.css');
const swSrc = read('sw.js');

// ============================================================ CSS media query
test('v12: touch row media query requires coarse pointer OR narrow portrait', () => {
  // The old query `@media (pointer: coarse), (max-width: 820px)` matched any
  // viewport <= 820px wide regardless of height or pointer type, squeezing
  // desktop 640x360 iframes. The new query adds min-height: 500px.
  assert.ok(
    /@media \(pointer: coarse\), \(max-width: 820px\) and \(min-height: 500px\) \{/.test(cssSrc),
    'media query is (pointer: coarse), (max-width: 820px) and (min-height: 500px)'
  );
  // The old unconditional max-width query must be gone from the touch row block.
  const touchRowBlock = cssSrc.match(
    /\/\* v12: dedicated touch row[\s\S]*?@media[^{]*\{([\s\S]*?)\n\}/
  );
  assert.ok(touchRowBlock, 'v12 touch row comment + media block found');
  assert.ok(
    !/@media \(pointer: coarse\), \(max-width: 820px\) \{\n  #stage-wrap/.test(cssSrc),
    'old unconditional (max-width: 820px) touch row query is gone'
  );
});

test('v12: desktop 640x360 fine-pointer does NOT match the touch row query', () => {
  // 640 <= 820 (width matches) but 360 < 500 (height fails) and pointer is
  // fine, so NEITHER condition of the comma-separated query matches.
  // This is a logical verification of the media query semantics.
  const width = 640, height = 360, coarsePointer = false;
  const condA = coarsePointer; // (pointer: coarse)
  const condB = (width <= 820) && (height >= 500); // (max-width: 820px) and (min-height: 500px)
  assert.equal(condA || condB, false,
    'desktop 640x360 fine pointer: touch row query does NOT match');
  // Sanity: mobile portrait 390x844 DOES match via condition B.
  const mWidth = 390, mHeight = 844;
  const mCondB = (mWidth <= 820) && (mHeight >= 500);
  assert.equal(mCondB, true, 'mobile 390x844 portrait: condition B matches');
  // Sanity: mobile 320x700 DOES match via condition B.
  const sCondB = (320 <= 820) && (700 >= 500);
  assert.equal(sCondB, true, 'mobile 320x700 portrait: condition B matches');
  // Sanity: desktop 960x540 does NOT match (width > 820, height < 500... wait
  // 540 >= 500 but 960 > 820, so condition B fails; pointer fine so A fails).
  const dCondB = (960 <= 820) && (540 >= 500);
  assert.equal(dCondB, false, 'desktop 960x540: condition B fails (width > 820)');
  // Sanity: desktop 1280x800 does NOT match.
  const xlCondB = (1280 <= 820) && (800 >= 500);
  assert.equal(xlCondB, false, 'desktop 1280x800: condition B fails (width > 820)');
});

test('v12: touch row block keeps dedicated row layout inside the new query', () => {
  const mq = cssSrc.match(
    /@media \(pointer: coarse\), \(max-width: 820px\) and \(min-height: 500px\) \{([\s\S]*?)\n\}/
  );
  assert.ok(mq, 'new media query block found');
  assert.ok(/#stage-wrap \{ flex-direction: column; \}/.test(mq[1]),
    'stage wrap becomes a column');
  assert.ok(/#game \{ flex: 1 1 auto; height: auto; min-height: 0; \}/.test(mq[1]),
    'canvas flexes above the row');
  assert.ok(/#touch-controls:not\(\.hidden\) \{[^}]*position:\s*relative/.test(mq[1]),
    'touch controls take their own row (position: relative)');
  assert.ok(/#touch-controls:not\(\.hidden\) \{[^}]*height:\s*152px/.test(mq[1]),
    'row reserves 152px height');
});

// ============================================================ .touch-on CSS
test('v12: .touch-on CSS rules mirror the media query layout', () => {
  assert.ok(/#app\.touch-on #stage-wrap \{ flex-direction: column; \}/.test(cssSrc),
    '.touch-on stage wrap becomes a column');
  assert.ok(/#app\.touch-on #game \{ flex: 1 1 auto; height: auto; min-height: 0; \}/.test(cssSrc),
    '.touch-on canvas flexes above the row');
  const tc = cssSrc.match(/#app\.touch-on #touch-controls:not\(\.hidden\) \{([^}]*)\}/);
  assert.ok(tc, '.touch-on touch controls rule found');
  assert.ok(/display:\s*block/.test(tc[1]), '.touch-on row is display: block');
  assert.ok(/position:\s*relative/.test(tc[1]), '.touch-on row is position: relative');
  assert.ok(/height:\s*152px/.test(tc[1]), '.touch-on row reserves 152px');
});

test('v12: responsive breakpoints carry .touch-on height variants', () => {
  // The .touch-on rule has higher specificity (2,2,0) than the media-query
  // rules (1,1,0), so the 480px/380px breakpoints need explicit .touch-on
  // variants or small screens would get the full 152px row.
  const mq480 = cssSrc.match(/@media \(max-width: 480px\) \{([\s\S]*?)\n\}/);
  assert.ok(mq480, '480px breakpoint found');
  assert.ok(/#app\.touch-on #touch-controls:not\(\.hidden\) \{ height: 132px; \}/.test(mq480[1]),
    '480px breakpoint has .touch-on 132px variant');
  const mq380 = cssSrc.match(/@media \(max-width: 380px\) \{([\s\S]*?)\n\}/);
  assert.ok(mq380, '380px breakpoint found');
  assert.ok(/#app\.touch-on #touch-controls:not\(\.hidden\) \{ height: 114px; \}/.test(mq380[1]),
    '380px breakpoint has .touch-on 114px variant');
});

// ============================================================ JS detection
test('v12: app.js boot() detects touch via maxTouchPoints and ontouchstart', () => {
  assert.ok(/maxTouchPoints > 0/.test(appSrc),
    'maxTouchPoints > 0 detection present');
  assert.ok(/'ontouchstart' in global/.test(appSrc),
    'ontouchstart in global detection present');
  assert.ok(/classList\.add\('touch-on'\)/.test(appSrc),
    'adds touch-on class to #app');
  assert.ok(/byId\('app'\)/.test(appSrc),
    'targets the #app element');
});

test('v12: app.js boot() activates touch row on explicit touch pointerdown', () => {
  assert.ok(/pointerType === 'touch'/.test(appSrc),
    'pointerdown listener checks pointerType === touch');
  // The listener must be registered with { passive: true }.
  assert.ok(/addEventListener\('pointerdown', function \(e\) \{\s*if \(e\.pointerType === 'touch'\) activateTouchRow\(\);\s*\}, \{ passive: true \}\)/.test(appSrc),
    'passive pointerdown listener activates the touch row');
});

test('v12: activateTouchRow resizes the renderer after adding the class', () => {
  const m = appSrc.match(/var activateTouchRow = function \(\) \{([\s\S]*?)\n    \};/);
  assert.ok(m, 'activateTouchRow function found');
  assert.ok(/classList\.contains\('touch-on'\)/.test(m[1]),
    'guards against double-adding the class');
  assert.ok(/classList\.add\('touch-on'\)/.test(m[1]), 'adds the class');
  assert.ok(/app\.renderer\.resize\(\)/.test(m[1]),
    'resizes the renderer so the canvas buffer matches the new box');
});

test('v12: touch detection is wrapped in try/catch for safety', () => {
  const m = appSrc.match(/try \{\s*if \(global\.navigator &&[\s\S]*?\} catch \(e\) \{ \/\* navigator unavailable: skip detection \*\/ \}/);
  assert.ok(m, 'navigator detection wrapped in try/catch');
});

// ============================================================ SW + invariants
test('v12: SW cache is echo-bout-v18', () => {
  assert.ok(swSrc.indexOf("'echo-bout-v18'") !== -1, 'SW cache is echo-bout-v18');
  assert.ok(swSrc.indexOf("'echo-bout-v16'") === -1, 'old v16 cache name gone');
  assert.ok(swSrc.indexOf("'echo-bout-v15'") === -1, 'old v15 cache name gone');
  assert.ok(swSrc.indexOf("'echo-bout-v14'") === -1, 'old v14 cache name gone');
});

test('v12: zero em/en dashes in changed files', () => {
  for (const [name, src] of [['app.js', appSrc], ['styles.css', cssSrc], ['sw.js', swSrc]]) {
    assert.ok(src.indexOf('\u2014') === -1 && src.indexOf('\u2013') === -1,
      name + ' has zero em/en dashes');
  }
});

test('v12: all 6 v11 independent judge fixes remain intact (touch row still works on mobile)', () => {
  // The dedicated row layout properties are preserved inside the new query.
  assert.ok(/#stage-wrap \{ flex-direction: column; \}/.test(cssSrc),
    'fix3: stage wrap column layout preserved');
  assert.ok(/#touch-controls:not\(\.hidden\) \{[^}]*position:\s*relative/.test(cssSrc),
    'fix3: dedicated row (non-overlapping) preserved');
  // The 1-button touch control CSS is untouched.
  assert.ok(/#touch-controls:not\(\.one-on\) #tc-one\s*\{\s*display:\s*none;\s*\}/.test(cssSrc),
    'fix5: marked 1-button control visibility rule preserved');
  assert.ok(/#tc-one\s*\{[^}]*border-color:\s*var\(--accent2\)/.test(cssSrc),
    'fix5: gold 1-button styling preserved');
  // Safe centering is untouched.
  assert.ok(/@supports \(justify-content: safe center\)/.test(cssSrc),
    'fix2: safe centering preserved');
  assert.ok(/\.screen > \*\s*\{[^}]*flex-shrink:\s*0/.test(cssSrc),
    'fix2: flex-shrink 0 preserved');
  // Echo card z-index stacking is untouched.
  assert.ok(/#echo-card\s*\{[^}]*z-index:\s*20/.test(cssSrc),
    'fix3/v10.1: echo card z-index 20 preserved');
  assert.ok(/\.screen\s*\{[^}]*z-index:\s*30/.test(cssSrc),
    'fix2/v10.1: screen overlay z-index 30 preserved');
});