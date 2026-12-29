'use strict';
/* v10 tests: Post-Match Adaptation Breakdown & "Break the Mirror"
 * Counter-Habit Drill, 3-jam metadata parity, and SW echo-bout-v24.
 * Covers: adaptationBreakdown purity (top exploited move, ECHO READ!
 * count, adaptation shift across rounds, drill CTA), counterHabitDrill
 * presets for all 7 tracked habits, drill end-to-end vs EchoGhost,
 * jam name parity across index.html / package.json / app.js / README,
 * zero eyebrow above the title, SW v14 lifecycle preservation, app
 * wiring (zero innerHTML), card CSS contrast and touch targets, and the
 * v10.1 Echo Card vs match-end overlay overlap regression (CSS stacking
 * + JS hide-on-overlay).
 * Run with: node --test tests/ */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Engine = require('../src/engine.js');
const EchoAI = require('../src/echo_ai.js');

const ROOT = path.join(__dirname, '..');
function read(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }

function blank() {
  return { left: false, right: false, up: false, down: false, light: false, heavy: false, dash: false, throw: false, special: false };
}

// A profile with a strong dash-jab habit (top exploited move: Dash-Jab).
function dashJabProfile() {
  return {
    totalFrames: 600, attackCount: 30, attackCadence: 1.5,
    lightRatio: 0.5, heavyRatio: 0.2, throwRatio: 0.05, specialRatio: 0.02,
    jumpRatio: 0.02, blockRatio: 0.05, dashRatio: 0.2,
    favoriteRange: 70, rangeBuckets: { close: 20, mid: 8, far: 2 },
    dashJabRatio: 0.40, jumpInRatio: 0.05, punishableRatio: 0.1, aggression: 0.7
  };
}

// A profile with a strong jump-in habit.
function jumpHabitProfile() {
  return {
    totalFrames: 600, attackCount: 20, attackCadence: 1.2,
    lightRatio: 0.3, heavyRatio: 0.3, throwRatio: 0.1, specialRatio: 0.05,
    jumpRatio: 0.08, blockRatio: 0.1, dashRatio: 0.05,
    favoriteRange: 80, rangeBuckets: { close: 10, mid: 8, far: 2 },
    dashJabRatio: 0.05, jumpInRatio: 0.35, punishableRatio: 0.1, aggression: 0.6
  };
}

// A blank/unadapted profile: every ratio below the 0.05 detection floor.
function blankProfile() {
  return {
    totalFrames: 600, attackCount: 10, attackCadence: 0.5,
    lightRatio: 0.03, heavyRatio: 0.03, throwRatio: 0.02, specialRatio: 0.01,
    jumpRatio: 0.01, blockRatio: 0.02, dashRatio: 0.02,
    favoriteRange: 100, rangeBuckets: { close: 3, mid: 4, far: 3 },
    dashJabRatio: 0.02, jumpInRatio: 0.02, punishableRatio: 0.1, aggression: 0.3
  };
}

function stats(over) {
  return Object.assign({
    p1Hits: 10, p2Hits: 5, p1Parries: 2, p2Parries: 1,
    p1Throws: 3, p2Throws: 1, p1Techs: 1, p2Techs: 0,
    p1Surges: 1, p2Surges: 0, p1Blocks: 8, p2Blocks: 4,
    echoReads: 0
  }, over || {});
}

// ============================================ v10: exports
test('v10: adaptationBreakdown, counterHabitDrill, topHabitInfo, HABIT_COUNTERS are exported', () => {
  assert.equal(typeof EchoAI.adaptationBreakdown, 'function');
  assert.equal(typeof EchoAI.counterHabitDrill, 'function');
  assert.equal(typeof EchoAI.topHabitInfo, 'function');
  assert.ok(Array.isArray(EchoAI.HABIT_COUNTERS));
  assert.equal(EchoAI.HABIT_COUNTERS.length, 7, '7 tracked habits');
});

// ============================================ v10: adaptationBreakdown lines
test('v10: adaptationBreakdown returns exactly 4 lines plus a drill slot', () => {
  const r = EchoAI.adaptationBreakdown(stats(), dashJabProfile(), [dashJabProfile()], { 1: 2, 2: 1 }, 1);
  assert.ok(Array.isArray(r.lines));
  assert.equal(r.lines.length, 4);
  assert.ok('drill' in r, 'drill slot present');
});

test('v10: line 1 shows the top exploited move with percent and Echo counter', () => {
  const r = EchoAI.adaptationBreakdown(stats(), dashJabProfile(), [dashJabProfile()], { 1: 2, 2: 1 }, 1);
  assert.ok(r.lines[0].indexOf('Top exploited move: Dash-Jab 40%') === 0,
    'line 1 names Dash-Jab 40%: ' + r.lines[0]);
  assert.ok(r.lines[0].indexOf('Echo parry-read the dashes') !== -1,
    'line 1 names the counter: ' + r.lines[0]);
});

test('v10: line 1 falls back to baseline when no habit was exploited', () => {
  const r = EchoAI.adaptationBreakdown(stats(), blankProfile(), [blankProfile()], { 1: 2, 2: 1 }, 1);
  assert.ok(r.lines[0].indexOf('none detected') !== -1, 'baseline line 1: ' + r.lines[0]);
  assert.equal(r.drill, null, 'no drill for a blank profile');
});

test('v10: line 2 reports the ECHO READ! count with correct pluralization', () => {
  const many = EchoAI.adaptationBreakdown(stats({ echoReads: 7 }), dashJabProfile(), [], { 1: 2, 2: 1 }, 1);
  assert.ok(many.lines[1].indexOf('ECHO READ! triggered 7 times') !== -1, many.lines[1]);
  const one = EchoAI.adaptationBreakdown(stats({ echoReads: 1 }), dashJabProfile(), [], { 1: 2, 2: 1 }, 1);
  assert.ok(one.lines[1].indexOf('ECHO READ! triggered 1 time ') !== -1 ||
    one.lines[1].indexOf('triggered 1 time this match') !== -1, one.lines[1]);
  assert.ok(one.lines[1].indexOf('1 times') === -1, 'no bad plural: ' + one.lines[1]);
  const zero = EchoAI.adaptationBreakdown(stats({ echoReads: 0 }), dashJabProfile(), [], { 1: 2, 2: 1 }, 1);
  assert.ok(zero.lines[1].indexOf('triggered 0 times') !== -1, zero.lines[1]);
});

test('v10: line 3 shows the adaptation shift across rounds', () => {
  const rounds = [dashJabProfile(), jumpHabitProfile(), dashJabProfile()];
  const r = EchoAI.adaptationBreakdown(stats(), dashJabProfile(), rounds, { 1: 2, 2: 1 }, 1);
  assert.ok(r.lines[2].indexOf('Adaptation shift: ') === 0, r.lines[2]);
  assert.ok(r.lines[2].indexOf('R1 Dash-Jab 40%') !== -1, 'R1 present: ' + r.lines[2]);
  assert.ok(r.lines[2].indexOf('R2 Jump-In 35%') !== -1, 'R2 present: ' + r.lines[2]);
  assert.ok(r.lines[2].indexOf('R3 Dash-Jab 40%') !== -1, 'R3 present: ' + r.lines[2]);
  assert.ok(r.lines[2].indexOf(' -> ') !== -1, 'shift chain uses ->: ' + r.lines[2]);
});

test('v10: line 3 handles a single recorded round', () => {
  const r = EchoAI.adaptationBreakdown(stats(), dashJabProfile(), [dashJabProfile()], { 1: 1, 2: 0 }, 1);
  assert.ok(r.lines[2].indexOf('R1 Dash-Jab 40%') !== -1, r.lines[2]);
  assert.ok(r.lines[2].indexOf('single round') !== -1, r.lines[2]);
});

test('v10: line 3 handles zero recorded rounds', () => {
  const r = EchoAI.adaptationBreakdown(stats(), dashJabProfile(), [], { 1: 1, 2: 0 }, 1);
  assert.ok(r.lines[2].indexOf('no rounds recorded') !== -1, r.lines[2]);
  const r2 = EchoAI.adaptationBreakdown(stats(), dashJabProfile(), null, { 1: 1, 2: 0 }, 1);
  assert.ok(r2.lines[2].indexOf('no rounds recorded') !== -1, r2.lines[2]);
});

test('v10: line 4 is the drill call-to-action when a habit was exploited', () => {
  const r = EchoAI.adaptationBreakdown(stats(), dashJabProfile(), [dashJabProfile()], { 1: 2, 2: 1 }, 1);
  assert.ok(r.lines[3].indexOf('Train Counter-Habit') !== -1, r.lines[3]);
  assert.ok(r.lines[3].indexOf('Dash-Jab') !== -1, r.lines[3]);
  assert.ok(r.lines[3].indexOf('40%') !== -1, r.lines[3]);
  assert.ok(r.drill !== null, 'drill preset present');
});

test('v10: line 4 notes the baseline when nothing was exploited', () => {
  const r = EchoAI.adaptationBreakdown(stats(), blankProfile(), [blankProfile()], { 1: 2, 2: 1 }, 1);
  assert.ok(r.lines[3].indexOf('no strong habit') !== -1, r.lines[3]);
  assert.equal(r.drill, null);
});

test('v10: adaptationBreakdown lines have zero em/en dashes', () => {
  const profiles = [dashJabProfile(), jumpHabitProfile(), blankProfile()];
  for (const p of profiles) {
    const r = EchoAI.adaptationBreakdown(stats({ echoReads: 3 }), p, [p, p], { 1: 2, 2: 1 }, 1);
    for (const line of r.lines) {
      assert.ok(!line.includes('\u2014'), 'no em dash in: ' + line);
      assert.ok(!line.includes('\u2013'), 'no en dash in: ' + line);
    }
  }
});

test('v10: adaptationBreakdown is fully deterministic (same input, same output)', () => {
  const a = EchoAI.adaptationBreakdown(stats({ echoReads: 5 }), dashJabProfile(),
    [dashJabProfile(), jumpHabitProfile()], { 1: 2, 2: 1 }, 1);
  const b = EchoAI.adaptationBreakdown(stats({ echoReads: 5 }), dashJabProfile(),
    [dashJabProfile(), jumpHabitProfile()], { 1: 2, 2: 1 }, 1);
  assert.deepEqual(a, b);
});

test('v10: adaptationBreakdown tolerates null stats and null profile', () => {
  const r = EchoAI.adaptationBreakdown(null, null, null, null, null);
  assert.equal(r.lines.length, 4);
  assert.ok(r.lines[1].indexOf('triggered 0 times') !== -1, r.lines[1]);
  assert.equal(r.drill, null);
});

// ============================================ v10: counterHabitDrill presets
test('v10: counterHabitDrill maps every tracked habit to its own preset', () => {
  for (const h of EchoAI.HABIT_COUNTERS) {
    const p = blankProfile();
    p[h.key] = 0.9; // force this habit past its adaptation threshold
    const drill = EchoAI.counterHabitDrill(p);
    assert.ok(drill !== null, h.name + ' produces a drill');
    assert.equal(drill.habit, h.name, 'drill habit is ' + h.name);
    assert.equal(drill.title, 'BREAK THE MIRROR: ' + h.name);
    assert.ok(drill.goal.length > 10, h.name + ' has a real drill goal');
    assert.equal(drill.counter, h.counter, h.name + ' counter text matches');
  }
});

test('v10: counterHabitDrill preset carries level, seed, ratioPct, and the profile', () => {
  const p = dashJabProfile();
  const drill = EchoAI.counterHabitDrill(p);
  assert.equal(drill.level, 2);
  assert.equal(drill.seed, 5150, 'default deterministic seed');
  assert.equal(drill.ratioPct, 40, 'ratioPct rounds 0.40 to 40');
  assert.equal(drill.profile, p, 'drill carries the exact exploited profile');
  const custom = EchoAI.counterHabitDrill(p, 999);
  assert.equal(custom.seed, 999, 'custom seed honored');
});

test('v10: counterHabitDrill returns null for null and blank profiles', () => {
  assert.equal(EchoAI.counterHabitDrill(null), null);
  assert.equal(EchoAI.counterHabitDrill(blankProfile()), null);
});

test('v10: topHabitInfo picks the highest-ratio habit past its adaptation threshold', () => {
  const p = blankProfile();
  p.dashJabRatio = 0.30; // past the 0.15 dash-jab threshold
  p.jumpInRatio = 0.45;  // past the 0.05 jump-in threshold
  const top = EchoAI.topHabitInfo(p);
  assert.equal(top.name, 'Jump-In');
  assert.equal(top.ratio, 0.45);
  assert.equal(EchoAI.topHabitInfo(null), null);
  assert.equal(EchoAI.topHabitInfo(blankProfile()), null, 'below all thresholds returns null');
  // A high raw ratio below its own threshold is NOT exploited (Light-Spam
  // needs 0.6 before the Echo locks on).
  const q = blankProfile();
  q.lightRatio = 0.5;
  assert.equal(EchoAI.topHabitInfo(q), null, 'light 0.5 is below the 0.6 lock-on threshold');
});

test('v10: drill preset end-to-end makes EchoGhost fire the exploited counter', () => {
  // The drill must actually drill the pattern: an EchoGhost built from the
  // drill preset punishes the exploited habit (dash-jab -> parry/guard read).
  const drill = EchoAI.counterHabitDrill(dashJabProfile());
  const ai = new EchoAI.EchoGhost(drill.profile, { level: drill.level, seed: drill.seed });
  const self = { x: 440, y: 0, state: Engine.STATE.IDLE, meter: 0, facing: 1 };
  const opp = { x: 500, y: 0, state: Engine.STATE.DASH, airborne: false };
  let found = false;
  for (let i = 0; i < 20 && !found; i++) {
    ai.step(self, opp);
    const c = ai.consumePendingCounter();
    if (c === 'PARRY' || c === 'GUARD') found = true;
  }
  assert.ok(found, 'drill EchoGhost fires PARRY/GUARD against the dash-jab pattern');
});

// ============================================ v10: 3-jam metadata parity
const JAMS = ['Forbidden Finds Jam 1', 'itch.io 2026 Annual Jam', 'AI Browser Game Jam 6'];

test('v10: index.html meta description names all 3 target jams', () => {
  const html = read('index.html');
  const m = html.match(/<meta name="description" content="([^"]*)">/);
  assert.ok(m, 'meta description present');
  for (const jam of JAMS) {
    assert.ok(m[1].indexOf(jam) !== -1, 'meta description names: ' + jam);
  }
});

test('v10: index.html disclosure names all 3 jams and keeps AI disclosure honest', () => {
  const html = read('index.html');
  const m = html.match(/<p class="disclosure">([\s\S]*?)<\/p>/);
  assert.ok(m, 'disclosure paragraph present');
  for (const jam of JAMS) {
    assert.ok(m[1].indexOf(jam) !== -1, 'disclosure names: ' + jam);
  }
  assert.ok(/AI-assisted|AI coding tools/i.test(m[1]), 'AI disclosure present');
  assert.ok(m[1].indexOf('AI coding tools wrote most of the code and tests under solo human direction.') !== -1,
    'truthful vendor-free disclosure wording (unified with the README since v13.1)');
});

test('v10: package.json description names all 3 target jams', () => {
  const pkg = JSON.parse(read('package.json'));
  for (const jam of JAMS) {
    assert.ok(pkg.description.indexOf(jam) !== -1, 'package.json names: ' + jam);
  }
});

test('v10: app.js share text names all 3 target jams with no em/en dashes', () => {
  const app = read('src/app.js');
  const m = app.match(/lines\.push\('Reactive Echo Ghost fighting game([^']*)'\);/);
  assert.ok(m, 'share text line found');
  for (const jam of JAMS) {
    assert.ok(m[1].indexOf(jam) !== -1, 'share text names: ' + jam);
  }
  assert.ok(!m[1].includes('\u2014') && !m[1].includes('\u2013'), 'share text has no em/en dashes');
});

test('v10: README names all 3 target jams', () => {
  const readme = read('README.md');
  for (const jam of JAMS) {
    assert.ok(readme.indexOf(jam) !== -1, 'README names: ' + jam);
  }
});

test('v10: zero eyebrow or subtext above the title (h1 is first in the menu)', () => {
  const html = read('index.html');
  assert.ok(/<section id="menu" class="screen">\s*<h1>/.test(html),
    'menu section opens directly with the h1 title');
});

// ============================================ v10: SW echo-bout-v24
test('v10: sw.js cache is echo-bout-v24 and v16 is gone', () => {
  const sw = read('sw.js');
  assert.ok(sw.indexOf("'echo-bout-v24'") !== -1, 'cache is echo-bout-v24');
  assert.ok(sw.indexOf("'echo-bout-v16'") === -1, 'v16 cache name removed');
  assert.ok(sw.indexOf("'echo-bout-v15'") === -1, 'v15 cache name removed');
  assert.ok(sw.indexOf("'echo-bout-v11'") === -1, 'v11 cache name removed');
});

test('v10: sw.js preserves skipWaiting, clients.claim, scoped cleanup, sync waitUntil', () => {
  const sw = read('sw.js');
  assert.ok(/self\.skipWaiting\(\)/.test(sw), 'skipWaiting preserved');
  assert.ok(/self\.clients\.claim\(\)/.test(sw), 'clients.claim preserved');
  assert.ok(/k\.indexOf\('echo-bout-'\)\s*===\s*0\s*&&\s*k\s*!==\s*CACHE/.test(sw),
    'scoped echo-bout- cleanup preserved');
  // synchronous waitUntil during fetch dispatch (not inside a .then)
  const fetchSrc = sw.slice(sw.indexOf("self.addEventListener('fetch'"));
  assert.ok(/event\.waitUntil\(responsePromise/.test(fetchSrc), 'sync waitUntil preserved');
  assert.ok(fetchSrc.indexOf('event.waitUntil') < fetchSrc.indexOf('event.respondWith'),
    'waitUntil called before respondWith');
});

test('v10: sw.js precache list keeps relative iframe-safe paths', () => {
  const sw = read('sw.js');
  const assets = [...sw.matchAll(/'\.\/([^']*)'/g)].map((m) => m[1]);
  assert.ok(assets.length >= 9, 'precache list present: ' + assets.length);
  for (const a of assets) {
    assert.ok(!/^[a-z]+:/i.test(a) && !a.startsWith('//') && !a.startsWith('/'),
      'relative asset: ' + a);
  }
});

// ============================================ v10: app wiring + UI
test('v10: index.html has the adaptation card with 4 lines and aria wiring', () => {
  const html = read('index.html');
  assert.ok(/id="adaptation-card"/.test(html), 'adaptation-card exists');
  assert.ok(/id="adaptation-card"[^>]*aria-live="polite"/.test(html), 'aria-live polite');
  assert.ok(/id="adaptation-card"[^>]*aria-label="[^"]+"/.test(html), 'aria-label present');
  for (let i = 1; i <= 4; i++) {
    assert.ok(html.indexOf('id="adaptation-line' + i + '"') !== -1, 'adaptation-line' + i + ' exists');
  }
  assert.ok(/id="adaptation-title"/.test(html), 'adaptation-title exists');
});

test('v10: index.html has the Train Counter-Habit button', () => {
  const html = read('index.html');
  assert.ok(/<button id="btn-train-counter" type="button"/.test(html), 'button exists');
  assert.ok(/Train Counter-Habit/.test(html), 'button label present');
});

test('v10: app.js wires btn-train-counter and defines the drill methods', () => {
  const app = read('src/app.js');
  assert.ok(/on\('btn-train-counter'/.test(app), 'btn-train-counter wired via addEventListener');
  assert.ok(/App\.prototype\.startCounterDrill\s*=\s*function/.test(app), 'startCounterDrill defined');
  assert.ok(/App\.prototype\.updateAdaptationCard\s*=\s*function/.test(app), 'updateAdaptationCard defined');
});

test('v10: app.js onMatchEnd computes the adaptation breakdown', () => {
  const app = read('src/app.js');
  const m = app.match(/App\.prototype\.onMatchEnd\s*=\s*function\s*\(\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'onMatchEnd body found');
  assert.ok(/adaptationBreakdown\(/.test(m[1]), 'onMatchEnd calls adaptationBreakdown');
  assert.ok(/updateAdaptationCard\(\)/.test(m[1]), 'onMatchEnd refreshes the card');
});

test('v10: app.js onRoundEnd records per-round profiles for the shift line', () => {
  const app = read('src/app.js');
  const m = app.match(/App\.prototype\.onRoundEnd\s*=\s*function\s*\(\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'onRoundEnd body found');
  assert.ok(/roundProfiles\.push\(/.test(m[1]), 'onRoundEnd pushes the round profile');
});

test('v10: startCounterDrill launches Training Lab vs an EchoGhost of the exploited profile', () => {
  const app = read('src/app.js');
  const m = app.match(/App\.prototype\.startCounterDrill\s*=\s*function\s*\(\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'startCounterDrill body found');
  assert.ok(/this\.mode\s*=\s*'training'/.test(m[1]), 'launches Training Lab mode');
  assert.ok(/new EchoAI\.EchoGhost\(drill\.profile/.test(m[1]),
    'drill opponent is an EchoGhost carrying the exploited profile');
  assert.ok(/drill\.seed/.test(m[1]), 'deterministic drill seed used');
  assert.ok(/drill\.title/.test(m[1]) && /drill\.goal/.test(m[1]), 'banner shows drill title and goal');
});

test('v10: updateAdaptationCard and startCounterDrill use zero innerHTML', () => {
  const app = read('src/app.js');
  for (const name of ['updateAdaptationCard', 'startCounterDrill']) {
    const m = app.match(new RegExp('App\\.prototype\\.' + name + '\\s*=\\s*function\\s*\\(\\)\\s*\\{([\\s\\S]*?)\\n  \\};'));
    assert.ok(m, name + ' body found');
    assert.ok(!/innerHTML/.test(m[1]), name + ' uses zero innerHTML');
    assert.ok(!/\u2014|\u2013/.test(m[1]), name + ' has no em/en dashes');
  }
});

test('v10: app.js test hooks expose the adaptation breakdown and drill', () => {
  const app = read('src/app.js');
  for (const hook of ['getAdaptationLines', 'getCounterDrill', 'getRoundProfiles', 'isDrillActive', 'startCounterDrill']) {
    assert.ok(app.indexOf(hook) !== -1, 'hook present: ' + hook);
  }
});

test('v10: restart inside a drill relaunches the drill preset', () => {
  const app = read('src/app.js');
  const m = app.match(/App\.prototype\.restart\s*=\s*function\s*\(\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'restart body found');
  // v11: the running preset lives in activeDrill (counterDrill is consumed
  // on drill start so stale presets cannot replay old shift percentages).
  assert.ok(/drillActive\s*&&\s*this\.activeDrill/.test(m[1]), 'restart checks drill state');
  assert.ok(/this\.startCounterDrill\(\)/.test(m[1]), 'restart relaunches the drill');
});

// ============================================ v10: card CSS contrast + targets
function channelLin(c) {
  c /= 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
function luminance(rgb) {
  return 0.2126 * channelLin(rgb[0]) + 0.7152 * channelLin(rgb[1]) + 0.0722 * channelLin(rgb[2]);
}
function wcagContrast(a, b) {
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

test('v10: adaptation card text colors keep WCAG AA contrast on the card backing', () => {
  const css = read('styles.css');
  const cardMatch = css.match(/#adaptation-card\s*\{[^}]*background:\s*rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/);
  assert.ok(cardMatch, 'adaptation card backing found in styles.css');
  // Worst case: the card backing composited over the lightest arena sky.
  const sky = hexRgb('#f7d9a0');
  const backing = composite(
    [Number(cardMatch[1]), Number(cardMatch[2]), Number(cardMatch[3])],
    Number(cardMatch[4]),
    sky
  );
  const colors = ['#eef2ff', '#ffd23e', '#9fe8ff', '#39e6ff'];
  for (const c of colors) {
    const ratio = wcagContrast(hexRgb(c), backing);
    assert.ok(ratio >= 4.5, c + ' on card backing = ' + ratio.toFixed(2) + ':1 (need >= 4.5)');
  }
});

test('v10: Train Counter-Habit button keeps a >= 44px touch target', () => {
  const css = read('styles.css');
  const bigMatch = css.match(/button\.big\s*\{([^}]*)\}/);
  assert.ok(bigMatch, 'button.big rule found');
  const mh = bigMatch[1].match(/min-height:\s*(\d+)px/);
  assert.ok(mh, 'button.big min-height present');
  assert.ok(Number(mh[1]) >= 44, 'button.big min-height ' + mh[1] + 'px >= 44px');
  assert.ok(/#btn-train-counter\.hidden\s*\{\s*display:\s*none;\s*\}/.test(css),
    'drill button hides cleanly when no preset exists');
  assert.ok(/#adaptation-card\.hidden\s*\{\s*display:\s*none;\s*\}/.test(css),
    'adaptation card hides cleanly');
});

test('v10: adaptation card CSS introduces no animation (reduced-motion safe)', () => {
  const css = read('styles.css');
  const m = css.match(/#adaptation-card\s*\{([^}]*)\}/);
  assert.ok(m, 'adaptation card rule found');
  assert.ok(!/animation|transition/.test(m[1]), 'no animation/transition on the card');
});

// ===================== v10.1: Echo Card vs match-end overlay overlap regression
// Bug caught on the live match-end screen: with "Echo Card: ON", the floating
// HOW ECHO LEARNED YOU card (z-index 20) painted above the match-end overlay
// (.screen had no z-index) and obscured the Adaptation Breakdown card's first
// line ("Top exploited move: ..."). Fixed on two layers: CSS stacking
// (.screen z-index 30 > #echo-card 20) and JS hide-on-overlay
// (syncEchoCardDom keeps the card hidden while #overlay / #menu is open).
function zIndexOf(ruleBody) {
  const m = ruleBody && ruleBody.match(/z-index:\s*(\d+)/);
  return m ? Number(m[1]) : null;
}

test('v10.1: .screen overlays stack above #echo-card and #touch-controls (CSS z-index)', () => {
  const css = read('styles.css');
  const screen = css.match(/^\.screen\s*\{([^}]*)\}/m);
  const echoCard = css.match(/^#echo-card\s*\{([^}]*)\}/m);
  const touch = css.match(/^#touch-controls\s*\{([^}]*)\}/m);
  assert.ok(screen, '.screen rule found');
  assert.ok(echoCard, '#echo-card rule found');
  assert.ok(touch, '#touch-controls rule found');
  const zScreen = zIndexOf(screen[1]);
  const zEcho = zIndexOf(echoCard[1]);
  const zTouch = zIndexOf(touch[1]);
  assert.ok(zScreen !== null, '.screen declares a numeric z-index');
  assert.ok(zEcho !== null, '#echo-card declares a numeric z-index');
  assert.ok(zScreen > zEcho,
    '.screen z-index ' + zScreen + ' must exceed #echo-card z-index ' + zEcho +
    ' so the match-end overlay always sits above the floating Echo Card');
  assert.ok(zTouch === null || zScreen > zTouch,
    '.screen also stacks above #touch-controls (z-index ' + zTouch + ')');
});

test('v10.1: app.js isScreenOverlayOpen covers the main menu and the match-end overlay', () => {
  const app = read('src/app.js');
  const m = app.match(/App\.prototype\.isScreenOverlayOpen\s*=\s*function\s*\(\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'isScreenOverlayOpen body found');
  assert.ok(m[1].indexOf("'menu'") !== -1, 'checks the main menu (#menu)');
  assert.ok(m[1].indexOf("'overlay'") !== -1, 'checks the match-end / gauntlet overlay (#overlay)');
  assert.ok(/classList\.contains\('hidden'\)/.test(m[1]), 'detects open overlays via the hidden class');
});

test('v10.1: syncEchoCardDom hides the card while any screen overlay is open', () => {
  const app = read('src/app.js');
  const m = app.match(/App\.prototype\.syncEchoCardDom\s*=\s*function\s*\(\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'syncEchoCardDom body found');
  assert.ok(/isScreenOverlayOpen\(\)/.test(m[1]), 'consults overlay state before showing the card');
  assert.ok(/echoCardVisible/.test(m[1]) && /echoCardLines/.test(m[1]),
    'still requires the HUD toggle and summary lines (normal in-fight visibility preserved)');
  assert.ok(/classList\.toggle\('hidden'/.test(m[1]), 'writes the hidden class on #echo-card');
});

test('v10.1: setEchoCardVisible routes DOM visibility through syncEchoCardDom', () => {
  const app = read('src/app.js');
  const m = app.match(/App\.prototype\.setEchoCardVisible\s*=\s*function\s*\([^)]*\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'setEchoCardVisible body found');
  assert.ok(/syncEchoCardDom\(\)/.test(m[1]), 'delegates DOM visibility to syncEchoCardDom');
});

test('v10.1: onMatchEnd never force-shows the Echo Card and syncs it hidden after the overlay opens', () => {
  const app = read('src/app.js');
  const m = app.match(/App\.prototype\.onMatchEnd\s*=\s*function\s*\(\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'onMatchEnd body found');
  assert.ok(!/setEchoCardVisible\(true\)/.test(m[1]),
    'onMatchEnd no longer force-shows the floating Echo Card (the v10 overlap bug)');
  const overlayIdx = m[1].indexOf("classList.remove('hidden')");
  const syncIdx = m[1].indexOf('syncEchoCardDom()');
  assert.ok(overlayIdx !== -1, 'onMatchEnd opens the match-end overlay');
  assert.ok(syncIdx > overlayIdx,
    'syncEchoCardDom runs after the overlay opens so the card is hidden behind it');
});

test('v10.1: onGauntletEnd syncs the Echo Card hidden with the summary overlay open', () => {
  const app = read('src/app.js');
  const m = app.match(/App\.prototype\.onGauntletEnd\s*=\s*function\s*\(\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'onGauntletEnd body found');
  assert.ok(/syncEchoCardDom\(\)/.test(m[1]),
    'gauntlet summary overlay keeps the floating Echo Card hidden');
});

test('v10.1: onRoundEnd still auto-shows the Echo Card during active play (visibility preserved)', () => {
  const app = read('src/app.js');
  const m = app.match(/App\.prototype\.onRoundEnd\s*=\s*function\s*\(\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'onRoundEnd body found');
  assert.ok(/setEchoCardVisible\(true\)/.test(m[1]),
    'round-end auto-show preserved so the card still appears during active fighting');
});
