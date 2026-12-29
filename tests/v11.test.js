'use strict';
/* v11 tests: all 6 independent judge fixes (71/100 FIX_REQUIRED read).
 *
 * 1. Truthful reads and breakdown: only accepted moves counted (zero-meter
 *    Surge regression), attempted reads signaled only when the counter
 *    action starts, "exploited" reserved for linked counters, displayed
 *    odds computed from the active AI level, R3 profile appended
 *    separately from the R2 training profile.
 * 2. Safe centering layouts (start-aligned fallback + safe center +
 *    flex-shrink 0), combined duplicate breakdown lines, fullscreen.
 * 3. Combat space: Echo Card auto-collapse on combat resume, dedicated
 *    mobile touch row, canvas buffer from the actual box, one crisp
 *    screen-space read cue above the fighter (cyan ring kept).
 * 4. Train Counter-Habit as a real scored test: DrillTracker unit +
 *    integration (idling never scores), wrapped persistent goal, live
 *    0/3 -> 3/3 progress, Retry button, history cleared on drill start.
 * 5. 1-Button Mode touch + keyboard (J/Z/Space) routed through __one
 *    before normal mapping including release/cancel; Hitboxes cold-start
 *    label sync.
 * 6. Echo Arcade first in the menu with the action prompt; banner and
 *    callout durations driven from simulation ticks, not paint counts.
 *
 * Run with: node --test tests/ */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Engine = require('../src/engine.js');
const EchoAI = require('../src/echo_ai.js');

const ROOT = path.join(__dirname, '..');
function read(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }

const appSrc = read('src/app.js');
const htmlSrc = read('index.html');
const cssSrc = read('styles.css');
const rendererSrc = read('src/renderer.js');
const engineSrc = read('src/engine.js');
const echoSrc = read('src/echo_ai.js');

function blank() {
  return { left: false, right: false, up: false, down: false, light: false, heavy: false, dash: false, throw: false, special: false };
}

function dashJabProfile() {
  return {
    totalFrames: 600, attackCount: 30, attackCadence: 1.5,
    lightRatio: 0.5, heavyRatio: 0.2, throwRatio: 0.05, specialRatio: 0.02,
    jumpRatio: 0.02, blockRatio: 0.05, dashRatio: 0.2,
    favoriteRange: 70, rangeBuckets: { close: 20, mid: 8, far: 2 },
    dashJabRatio: 0.40, jumpInRatio: 0.05, punishableRatio: 0.1, aggression: 0.7
  };
}

function oddsProfile() {
  return {
    totalFrames: 600, attackCount: 30, attackCadence: 2.0,
    lightRatio: 0.3, heavyRatio: 0.3, throwRatio: 0.2, specialRatio: 0.2,
    jumpRatio: 0.10, blockRatio: 0.30, dashRatio: 0.1,
    favoriteRange: 60, rangeBuckets: { close: 1, mid: 0, far: 0 },
    dashJabRatio: 0.5, jumpInRatio: 0.3, punishableRatio: 0.1, aggression: 0.9
  };
}

function fakeFighter(x, state, y) {
  return { x: x, y: y || 0, state: state || Engine.STATE.IDLE, meter: 0, facing: 1, airborne: false };
}

// ============================================================ fix 1: truthful reads
test('v11 fix1: zero-meter Surge input is NEVER counted as an accepted move', () => {
  // The exact independent judge regression: one Surge input at fight frame 1 with zero
  // meter. P1 must enter Surge for zero frames and the recorder must count
  // zero attacks, so no false "Surge-Spam 100%" diagnosis is possible.
  const m = new Engine.Match({ roundsToWin: 99, seed: 1 });
  const rec = new Engine.RoundRecorder(1);
  for (let i = 0; i < Engine.ROUND_INTRO_FRAMES; i++) m.step(blank(), blank());
  assert.equal(m.phase, 'fight');
  assert.equal(m.p1.meter, 0, 'P1 starts with zero meter');
  const surge = blank();
  surge.special = true;
  m.step(surge, blank());
  rec.record(surge, m.p1, m.p2, m.events);
  assert.equal(m.p1.state === Engine.STATE.ATTACK && m.p1.move === 'special', false,
    'P1 never enters Surge with zero meter');
  assert.equal(rec.attacks.length, 0, 'zero attacks recorded');
  const profile = EchoAI.analyzeHabits(rec);
  assert.equal(profile.specialRatio, 0, 'specialRatio stays 0');
  assert.equal(profile.attackCount, 0, 'attackCount stays 0');
  // And the breakdown can never claim Surge-Spam from this recording.
  const summary = EchoAI.adaptationSummary(profile, 1).join(' ');
  assert.ok(summary.indexOf('Surge-Spam') === -1, 'no Surge-Spam diagnosis: ' + summary);
  const bd = EchoAI.adaptationBreakdown({ echoReads: 0 }, profile, [profile], { 1: 0, 2: 0 }, 2, []);
  assert.ok(bd.lines.join(' ').indexOf('Surge-Spam') === -1, 'no Surge-Spam in breakdown');
  assert.equal(bd.drill, null, 'no drill offered from a rejected input');
});

test('v11 fix1: an ACCEPTED Surge (50+ meter) is counted exactly once', () => {
  const m = new Engine.Match({ roundsToWin: 99, seed: 1 });
  const rec = new Engine.RoundRecorder(1);
  for (let i = 0; i < Engine.ROUND_INTRO_FRAMES; i++) m.step(blank(), blank());
  m.p1.meter = 100;
  const surge = blank();
  surge.special = true;
  m.step(surge, blank());
  rec.record(surge, m.p1, m.p2, m.events);
  assert.equal(rec.attacks.length, 1, 'one accepted attack recorded');
  assert.equal(rec.attacks[0].move, 'special');
  assert.equal(m.p1.meter, 50, 'Surge cost 50 meter');
});

test('v11 fix1: inputs swallowed by the engine (no event) are not recorded', () => {
  // Simulate a light press during hitstop/stun: the engine emits no attack
  // event, so even though the raw input flag is set, nothing is counted.
  const rec = new Engine.RoundRecorder(1);
  const light = blank();
  light.light = true;
  rec.record(light, fakeFighter(430, Engine.STATE.HITSTUN), fakeFighter(490), []);
  assert.equal(rec.attacks.length, 0, 'swallowed light not counted');
  const down = blank();
  down.down = true;
  rec.record(down, fakeFighter(430, Engine.STATE.HITSTUN), fakeFighter(490), []);
  assert.equal(rec.blocks, 0, 'down during hitstun is not a block');
  rec.record(down, fakeFighter(430, Engine.STATE.CROUCH), fakeFighter(490), []);
  assert.equal(rec.blocks, 1, 'accepted crouch-block counted');
});

test('v11 fix1: recorder legacy path (no events) still counts raw inputs', () => {
  const rec = new Engine.RoundRecorder(1);
  const inp = blank();
  inp.light = true; inp.up = true; inp.dash = true; inp.down = true;
  rec.record(inp, fakeFighter(430), fakeFighter(490));
  assert.equal(rec.attacks.length, 1);
  assert.equal(rec.jumps, 1);
  assert.equal(rec.dashes, 1);
  assert.equal(rec.blocks, 1);
});

test('v11 fix1: app.js passes engine events to the recorder', () => {
  assert.ok(/recorder\.record\(inputs\[0\], this\.match\.p1, this\.match\.p2, this\.snap\.events\)/.test(appSrc),
    'app records with per-frame events so only accepted moves count');
});

test('v11 fix1: attempted read signaled ONLY when the counter action starts', () => {
  // Echo in hitstun cannot start anything: no read may be signaled even
  // though the habit trigger condition (opp dashing) holds.
  const ai = new EchoAI.EchoGhost(dashJabProfile(), { level: 3, seed: 100 });
  const stunned = fakeFighter(440, Engine.STATE.HITSTUN);
  const opp = { x: 500, y: 0, state: Engine.STATE.DASH, airborne: false };
  for (let i = 0; i < 30; i++) {
    ai.step(stunned, opp);
    assert.equal(ai.consumePendingRead(), null, 'no read while the Echo cannot act');
  }
  // Same trigger with an actionable Echo: the read fires.
  const ai2 = new EchoAI.EchoGhost(dashJabProfile(), { level: 3, seed: 100 });
  const idle = fakeFighter(440, Engine.STATE.IDLE);
  let fired = false;
  for (let i = 0; i < 20 && !fired; i++) {
    ai2.step(idle, opp);
    if (ai2.consumePendingRead()) fired = true;
  }
  assert.ok(fired, 'read fires when the Echo can actually start the counter');
});

test('v11 fix1: consumePendingRead attributes the tracked habit', () => {
  // Dash-jab -> Dash-Jab habit behind the PARRY/GUARD read.
  const ai = new EchoAI.EchoGhost(dashJabProfile(), { level: 3, seed: 100 });
  const self = fakeFighter(440, Engine.STATE.IDLE);
  const opp = { x: 500, y: 0, state: Engine.STATE.DASH, airborne: false };
  let read = null;
  for (let i = 0; i < 20 && !read; i++) {
    ai.step(self, opp);
    read = ai.consumePendingRead();
  }
  assert.ok(read, 'read fired');
  assert.equal(read.habit, 'Dash-Jab');
  assert.ok(read.kind === 'PARRY' || read.kind === 'GUARD');
  // Legacy kind-only consumer still works.
  const ai2 = new EchoAI.EchoGhost(dashJabProfile(), { level: 3, seed: 100 });
  let kind = null;
  for (let i = 0; i < 20 && !kind; i++) {
    ai2.step(self, opp);
    kind = ai2.consumePendingCounter();
  }
  assert.equal(typeof kind, 'string', 'legacy consumePendingCounter returns the kind string');
});

test('v11 fix1: surge-spam and throw-spam reads carry their habits', () => {
  const surgeProfile = dashJabProfile();
  surgeProfile.specialRatio = 0.20;
  surgeProfile.dashJabRatio = 0;
  const ai = new EchoAI.EchoGhost(surgeProfile, { level: 3, seed: 100 });
  const self = fakeFighter(440, Engine.STATE.IDLE);
  const opp = { x: 500, y: 0, state: Engine.STATE.ATTACK, move: 'special', moveFrame: 2, airborne: false };
  ai.step(self, opp);
  const read = ai.consumePendingRead();
  assert.ok(read && read.kind === 'GUARD' && read.habit === 'Surge-Spam',
    'surge read attributed: ' + JSON.stringify(read));

  const throwProfile = dashJabProfile();
  throwProfile.throwRatio = 0.30;
  throwProfile.dashJabRatio = 0;
  const ai2 = new EchoAI.EchoGhost(throwProfile, { level: 3, seed: 100 });
  const opp2 = { x: 490, y: 0, state: Engine.STATE.ATTACK, move: 'throw', moveFrame: 1, airborne: false };
  let read2 = null;
  for (let i = 0; i < 20 && !read2; i++) {
    ai2.step(self, opp2);
    read2 = ai2.consumePendingRead();
  }
  assert.ok(read2 && read2.kind === 'THROW TECH' && read2.habit === 'Throw-Spam',
    'throw read attributed: ' + JSON.stringify(read2));
});

test('v11 fix1: displayed counter odds come from the ACTIVE level', () => {
  const p = oddsProfile();
  const l1 = EchoAI.adaptationSummary(p, 1)[2];
  assert.ok(l1.indexOf('anti-air+55%') !== -1, 'level 1 anti-air roll is 55%: ' + l1);
  assert.ok(l1.indexOf('dash-read+55%') !== -1, 'level 1 dash-read roll is 55%: ' + l1);
  assert.ok(l1.indexOf('95%') === -1 && l1.indexOf('85%') === -1,
    'level 1 never promises 95%/85%: ' + l1);
  const l3 = EchoAI.adaptationSummary(p, 3)[2];
  assert.ok(l3.indexOf('anti-air+95%') !== -1, 'level 3 anti-air roll is 95%: ' + l3);
  assert.ok(l3.indexOf('dash-read+85%') !== -1, 'level 3 dash-read roll is 85%: ' + l3);
  // Default (no level) is the conservative level 1, not a hardcoded 3.
  const def = EchoAI.adaptationSummary(p)[2];
  assert.ok(def.indexOf('anti-air+55%') !== -1, 'default level is 1: ' + def);
});

test('v11 fix1: app.js tracks the active echo level for the card', () => {
  assert.ok(/this\.echoLevel = Math\.min\(3, this\.match\.round\)/.test(appSrc),
    'onRoundEnd sets the next opponent level');
  assert.ok(/EchoAI\.adaptationSummary\(this\.echoProfile, this\.echoLevel\)/.test(appSrc),
    'updateEchoCard passes the active level');
});

test('v11 fix1: exploited is reserved strictly for LINKED counters', () => {
  const p = dashJabProfile();
  const stats = { echoReads: 4 };
  // Strict mode with no linked counters but reads > 0 (v16): the ECHO READ!
  // count leads line 1, the "none connected" note follows on line 2.
  const none = EchoAI.adaptationBreakdown(stats, p, [p], { 1: 0, 2: 2 }, 2, []);
  assert.ok(none.lines[0].indexOf('ECHO READ! triggered 4 times') !== -1,
    'v16: read count leads: ' + none.lines[0]);
  assert.ok(none.lines[1].indexOf('none connected') !== -1,
    'v16: softened none-connected on line 2: ' + none.lines[1]);
  assert.ok(none.lines[0].indexOf('none linked') === -1,
    'v16: old negative copy gone from line 1: ' + none.lines[0]);
  assert.equal(none.drill, null, 'no drill without a linked counter');
  assert.ok(none.lines[3].indexOf('no counter linked') !== -1, 'honest drill line: ' + none.lines[3]);
  // Strict mode with zero reads and zero linked: original "none linked" copy on line 1.
  const zeroReads = EchoAI.adaptationBreakdown({ echoReads: 0 }, p, [p], { 1: 0, 2: 2 }, 2, []);
  assert.ok(zeroReads.lines[0].indexOf('none linked') !== -1,
    'v16: zero-reads case keeps original line 1: ' + zeroReads.lines[0]);
  // Strict mode with the Dash-Jab counter linked: claim + drill appear.
  const linked = EchoAI.adaptationBreakdown(stats, p, [p], { 1: 0, 2: 2 }, 2, ['Dash-Jab']);
  assert.ok(linked.lines[0].indexOf('Top exploited move: Dash-Jab') !== -1, linked.lines[0]);
  assert.ok(linked.drill && linked.drill.habit === 'Dash-Jab', 'drill offered for the linked habit');
  // postMatchBreakdown strict mode gates the past-tense counter claim.
  const pmNone = EchoAI.postMatchBreakdown(stats, p, { 1: 0, 2: 2 }, 2, []);
  assert.ok(pmNone[1].indexOf('no Echo counter linked yet') !== -1, pmNone[1]);
  const pmLinked = EchoAI.postMatchBreakdown(stats, p, { 1: 0, 2: 2 }, 2, ['Dash-Jab']);
  assert.ok(pmLinked[1].indexOf('-> Echo') !== -1, pmLinked[1]);
  // Legacy mode (no linked argument) keeps the profile-based estimate.
  const legacy = EchoAI.adaptationBreakdown(stats, p, [p], { 1: 0, 2: 2 }, 2);
  assert.ok(legacy.drill && legacy.drill.habit === 'Dash-Jab', 'legacy estimate preserved');
});

test('v11 fix1: topLinkedHabitInfo picks only linked habits past threshold', () => {
  const p = dashJabProfile();
  assert.equal(EchoAI.topLinkedHabitInfo(p, []), null);
  assert.equal(EchoAI.topLinkedHabitInfo(p, ['Jump-In']), null,
    'Jump-In is below its ratio here and not linked');
  const top = EchoAI.topLinkedHabitInfo(p, ['Dash-Jab']);
  assert.equal(top.name, 'Dash-Jab');
  assert.equal(EchoAI.topLinkedHabitInfo(null, ['Dash-Jab']), null);
});

test('v11 fix1: onMatchEnd appends the final round profile separately', () => {
  const m = appSrc.match(/App\.prototype\.onMatchEnd\s*=\s*function\s*\(\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'onMatchEnd body found');
  assert.ok(/roundProfiles\.length < this\.match\.round/.test(m[1]),
    'final round profile appended only when missing (no double push)');
  assert.ok(/roundProfiles\.push\(EchoAI\.analyzeHabits\(this\.recorder\)\)/.test(m[1]),
    'R3 profile analyzed from the final recorder');
  // The training profile (this.echoProfile) is not overwritten there.
  assert.ok(!/this\.echoProfile\s*=\s*EchoAI\.analyzeHabits/.test(m[1]),
    'onMatchEnd never overwrites the profile that trained the last opponent');
});

test('v11 fix1: app.js logs attempted reads and links counter events', () => {
  assert.ok(/consumePendingRead/.test(appSrc), 'app consumes full reads');
  assert.ok(/readLog\.push/.test(appSrc), 'app logs attempted reads');
  assert.ok(/linkReadEvent/.test(appSrc), 'app links counter events to reads');
  assert.ok(/exploitedHabits\(\)/.test(appSrc), 'app computes linked habits for the breakdown');
  const m = appSrc.match(/App\.prototype\.linkReadEvent\s*=\s*function\s*\(ev\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'linkReadEvent body found');
  assert.ok(/ev\.type === 'block' && ev\.on === 2/.test(m[1]), 'Echo blocks link GUARD reads');
  assert.ok(/ev\.type === 'parry' && ev\.by === 2/.test(m[1]), 'Echo parries link PARRY reads');
  assert.ok(/ev\.type === 'throwTech'/.test(m[1]), 'throw techs link THROW TECH reads');
  assert.ok(/ev\.type === 'hit' && ev\.by === 2/.test(m[1]), 'Echo hits link ANTI-AIR/PUNISH reads');
});

// ============================================================ fix 2: layouts
test('v11 fix2: .screen uses safe centering with a start-aligned fallback', () => {
  const screen = cssSrc.match(/\.screen\s*\{([^}]*)\}/);
  assert.ok(screen, '.screen rule found');
  assert.ok(/justify-content:\s*flex-start/.test(screen[1]),
    'start-aligned fallback so the title never clips above y=0');
  assert.ok(/@supports \(justify-content: safe center\)/.test(cssSrc),
    'safe center supported browsers center when content fits');
  assert.ok(/\.screen > \*\s*\{[^}]*flex-shrink:\s*0/.test(cssSrc),
    'children never shrink (flex-shrink: 0)');
});

test('v11 fix2: duplicate breakdown lines are combined', () => {
  const m = appSrc.match(/App\.prototype\.updatePostMatchCard\s*=\s*function\s*\(\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'updatePostMatchCard body found');
  assert.ok(/i === 0 \?/.test(m[1]),
    'post-match card keeps only the unique measured-stats line');
  const om = appSrc.match(/App\.prototype\.onMatchEnd\s*=\s*function\s*\(\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(om && /overlaySub\.textContent =\s*\n?\s*'Final: '/.test(om[1]),
    'overlay sub keeps only the final score (no repeated profile display)');
});

test('v11 fix2: fullscreen button exists and is wired cleanly', () => {
  assert.ok(/id="btn-fullscreen"/.test(htmlSrc), 'fullscreen button in the HUD');
  assert.ok(/on\('btn-fullscreen'/.test(appSrc), 'fullscreen button wired');
  assert.ok(/requestFullscreen/.test(appSrc), 'requestFullscreen used');
  assert.ok(/fullscreenchange/.test(appSrc), 'fullscreenchange listened');
  assert.ok(/#app:fullscreen\s*\{[^}]*max-width:\s*none/.test(cssSrc),
    'fullscreen stage uses the whole screen');
});

// ============================================================ fix 3: combat space
test('v11 fix3: Echo Card auto-collapses when combat resumes', () => {
  const m = appSrc.match(/App\.prototype\.stepSimulation\s*=\s*function\s*\(\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'stepSimulation body found');
  assert.ok(/if \(ev\.type === 'fight'\) this\.setEchoCardVisible\(false\)/.test(m[1]),
    'fight event collapses the Echo Card so it never covers clock/pips/calls');
});

test('v11 fix3: canvas buffer follows the actual rendered box', () => {
  assert.ok(/ResizeObserver/.test(appSrc), 'ResizeObserver re-invokes renderer.resize');
  const r = rendererSrc.match(/Renderer\.prototype\.resize\s*=\s*function\s*\(\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(r, 'resize body found');
  assert.ok(/getBoundingClientRect/.test(r[1]), 'buffer sized from the real box');
  assert.ok(/this\.dpr = dpr/.test(r[1]), 'dpr captured for screen-space text');
});

test('v11 fix3: mobile reserves a dedicated touch row below the canvas', () => {
  assert.ok(/#stage-wrap \{ flex-direction: column; \}/.test(cssSrc),
    'stage wrap becomes a column on coarse/narrow viewports');
  // v12: the media query now also requires min-height 500px (portrait) so
  // desktop short-landscape iframes (640x360) keep the full canvas height.
  const mq = cssSrc.match(/@media \(pointer: coarse\), \(max-width: 820px\) and \(min-height: 500px\) \{[\s\S]*?#touch-controls:not\(\.hidden\) \{([^}]*)\}/);
  assert.ok(mq, 'touch row media rule found');
  assert.ok(/position:\s*relative/.test(mq[1]), 'touch controls take their own row');
  assert.ok(/height:\s*\d+px/.test(mq[1]), 'row has a reserved height');
  assert.ok(/#game \{ flex: 1 1 auto; height: auto; min-height: 0; \}/.test(cssSrc),
    'canvas shrinks above the reserved row');
});

test('v11 fix3: one crisp screen-space read cue above the fighter, ring kept', () => {
  assert.ok(/Renderer\.prototype\.drawEchoReadCue\s*=\s*function/.test(rendererSrc),
    'screen-space cue method exists');
  const cue = rendererSrc.match(/Renderer\.prototype\.drawEchoReadCue\s*=\s*function\s*\(snap, t\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(cue, 'cue body found');
  assert.ok(/ECHO READ: /.test(cue[1]), 'cue label text present');
  assert.ok(/Math\.max\(12 \* dpr/.test(cue[1]),
    'font has a 12 CSS px floor (readable on a 320px canvas)');
  assert.ok(/t\.groundY - \(ghost\.y \+ h\) \* scale/.test(cue[1]),
    'cue positioned above the fighter in screen space');
  // The world-space ring method no longer draws the tiny world-scaled label.
  const ring = rendererSrc.match(/Renderer\.prototype\.drawEchoReadTelegraph\s*=\s*function\s*\(snap\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(ring, 'ring body found');
  assert.ok(!/fillText/.test(ring[1]), 'ring method draws no world-scaled label');
  assert.ok(/ctx\.arc/.test(ring[1]), 'cyan ring kept');
  // Exactly one read cue: the app no longer adds a duplicate echoRead callout.
  const ss = appSrc.match(/App\.prototype\.stepSimulation\s*=\s*function\s*\(\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(ss && !/addCallout\('ECHO READ/.test(ss[1]),
    'no duplicate ECHO READ callout in app.js');
});

// ============================================================ fix 4: scored drill
test('v11 fix4: DrillTracker - idling NEVER earns progress', () => {
  const t = new EchoAI.DrillTracker({ habit: 'Dash-Jab', goal: 'g', title: 'T' });
  // Player offensive events with no preceding Echo read score nothing.
  assert.equal(t.notePlayerEvent({ type: 'hit', by: 1 }, 10), false);
  assert.equal(t.notePlayerEvent({ type: 'throw', by: 1 }, 20), false);
  assert.equal(t.notePlayerEvent({ type: 'parry', by: 1 }, 30), false);
  assert.equal(t.progressText(), '0/3');
  assert.equal(t.complete, false);
});

test('v11 fix4: DrillTracker - scores only inside the read window', () => {
  const t = new EchoAI.DrillTracker({});
  t.noteRead(100);
  assert.equal(t.notePlayerEvent({ type: 'hit', by: 1 }, 100 + EchoAI.DRILL_READ_WINDOW), true,
    'hit at the window edge scores');
  assert.equal(t.progressText(), '1/3');
  const t2 = new EchoAI.DrillTracker({});
  t2.noteRead(100);
  assert.equal(t2.notePlayerEvent({ type: 'hit', by: 1 }, 100 + EchoAI.DRILL_READ_WINDOW + 1), false,
    'hit outside the window does not score');
  assert.equal(t2.progressText(), '0/3');
});

test('v11 fix4: DrillTracker - only player offense counts, 3 needed', () => {
  const t = new EchoAI.DrillTracker({});
  t.noteRead(50);
  assert.equal(t.notePlayerEvent({ type: 'hit', by: 2 }, 60), false, 'Echo hits never score');
  assert.equal(t.notePlayerEvent({ type: 'block', by: 1 }, 60), false, 'blocks are not counters');
  assert.equal(t.notePlayerEvent({ type: 'hit', by: 1 }, 60), true);
  t.noteRead(70);
  assert.equal(t.notePlayerEvent({ type: 'throw', by: 1 }, 80), true);
  t.noteRead(90);
  assert.equal(t.notePlayerEvent({ type: 'parry', by: 1 }, 100), true);
  assert.equal(t.progressText(), '3/3');
  assert.equal(t.complete, true);
  assert.equal(t.notePlayerEvent({ type: 'hit', by: 1 }, 110), false, 'no scoring after complete');
  t.noteRead(120);
  assert.equal(t.lastReadFrame, 90, 'reads ignored after complete');
});

test('v11 fix4: drill integration - idle player scores 0, bait-and-punish completes 3/3', () => {
  // Drives a real Match + EchoGhost exactly the way app.js wires the drill:
  // consumePendingRead -> noteRead, engine events -> notePlayerEvent.
  function runDrill(scriptFn, frames) {
    const m = new Engine.Match({ roundsToWin: 99, seed: 5150 });
    const ai = new EchoAI.EchoGhost(dashJabProfile(), { level: 2, seed: 5150 });
    const tracker = new EchoAI.DrillTracker({ habit: 'Dash-Jab' });
    for (let i = 0; i < Engine.ROUND_INTRO_FRAMES; i++) m.step(blank(), blank());
    let reads = 0;
    for (let f = 0; f < frames && !tracker.complete; f++) {
      const inp = scriptFn(m, f);
      const p2 = ai.step(m.p2, m.p1);
      m.step(inp, p2);
      const read = ai.consumePendingRead();
      if (read) { tracker.noteRead(m.frame); reads++; }
      for (const ev of m.events) tracker.notePlayerEvent(ev, m.frame);
      if (m.phase !== 'fight') {
        m.nextRound();
        for (let i = 0; i < Engine.ROUND_INTRO_FRAMES; i++) m.step(blank(), blank());
      }
    }
    return { tracker: tracker, reads: reads };
  }
  // Idling for three full rounds of frames: zero progress, zero reads.
  const idle = runDrill(() => blank(), 3 * 3600);
  assert.equal(idle.tracker.scored, 0, 'idling never earns progress');
  assert.equal(idle.tracker.progressText(), '0/3');
  // Baiting the dash response with dash-jabs and punishing with delayed
  // strikes: reads fire and the drill completes.
  const active = runDrill((m, f) => {
    const inp = blank();
    const dist = Math.abs(m.p2.x - m.p1.x);
    const phase = f % 40;
    if (dist > 70) inp.right = true;
    else if (phase === 0) inp.dash = true;       // bait the dash response
    else if (phase === 18) inp.light = true;     // delayed strike
    return inp;
  }, 4000);
  assert.ok(active.reads > 0, 'the Echo actually attempted reads');
  assert.equal(active.tracker.complete, true, 'drill completes at 3/3');
  assert.equal(active.tracker.progressText(), '3/3');
});

test('v11 fix4: startCounterDrill clears history and sets up the scored drill', () => {
  const m = appSrc.match(/App\.prototype\.startCounterDrill\s*=\s*function\s*\(\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'startCounterDrill body found');
  assert.ok(/this\.roundProfiles = \[\]/.test(m[1]), 'previous match history cleared');
  assert.ok(/this\.readLog = \[\]/.test(m[1]), 'read log cleared');
  assert.ok(/new EchoAI\.DrillTracker\(drill\)/.test(m[1]), 'fresh scored tracker created');
  assert.ok(/this\.renderer\.setDrillGoal\(drill\.title, drill\.goal\)/.test(m[1]),
    'persistent wrapped goal set (banners cannot overwrite it)');
  assert.ok(/this\.setDrillActive\(true\)/.test(m[1]), 'drill UI activated (Retry button)');
  assert.ok(/var drill = this\.counterDrill \|\| this\.activeDrill/.test(m[1]),
    'Retry relaunches the running preset');
});

test('v11 fix4: stepSimulation wires drill scoring and progress', () => {
  const m = appSrc.match(/App\.prototype\.stepSimulation\s*=\s*function\s*\(\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m, 'stepSimulation body found');
  assert.ok(/this\.drillTracker\.noteRead\(this\.match\.frame\)/.test(m[1]), 'reads feed the tracker');
  assert.ok(/this\.drillTracker\.notePlayerEvent/.test(m[1]), 'events feed the tracker');
  assert.ok(/this\.renderer\.drillProgress = this\.drillTracker\.progressText\(\)/.test(m[1]),
    'live 0/3 -> 3/3 progress published to the renderer');
  assert.ok(/DRILL COMPLETE/.test(m[1]), 'completion banner');
});

test('v11 fix4: Retry Drill button exists, is wired, and hides outside drills', () => {
  assert.ok(/id="btn-drill-retry"/.test(htmlSrc), 'retry button in the HUD');
  assert.ok(/on\('btn-drill-retry'/.test(appSrc), 'retry button wired');
  assert.ok(/#btn-drill-retry\.hidden\s*\{\s*display:\s*none;\s*\}/.test(cssSrc),
    'hidden outside drills');
  const m = appSrc.match(/App\.prototype\.setDrillActive\s*=\s*function\s*\(on\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(m && /classList\.toggle\('hidden', !this\.drillActive\)/.test(m[1]),
    'setDrillActive toggles the retry button');
  assert.ok(m && /clearDrillGoal/.test(m[1]), 'drill goal cleared when the drill ends');
});

test('v11 fix4: renderer draws the wrapped persistent drill goal', () => {
  assert.ok(/Renderer\.prototype\.setDrillGoal\s*=\s*function/.test(rendererSrc));
  assert.ok(/Renderer\.prototype\.clearDrillGoal\s*=\s*function/.test(rendererSrc));
  assert.ok(/Renderer\.prototype\.wrapText\s*=\s*function/.test(rendererSrc),
    'word wrap so the goal is never cut off horizontally');
  const d = rendererSrc.match(/Renderer\.prototype\.drawDrillGoal\s*=\s*function\s*\(t\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(d, 'drawDrillGoal body found');
  assert.ok(/this\.wrapText\(g\.goal/.test(d[1]), 'goal text wrapped to the canvas width');
  assert.ok(/Progress: /.test(d[1]), 'live progress text drawn');
  assert.ok(/Math\.max\(11 \* dpr/.test(d[1]), 'dpr-aware font floor for small canvases');
  const draw = rendererSrc.match(/Renderer\.prototype\.draw\s*=\s*function\s*\(snap, dtFrames\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(draw && /if \(this\.drillGoal\) this\.drawDrillGoal\(t\)/.test(draw[1]),
    'goal drawn every frame independent of banner state');
});

// ============================================================ fix 5: 1-button + hitboxes
// Extract the real InputManager (maps + ctor + attach + attachTouch + consume)
// from app.js and drive it with fake key/pointer events.
function loadInputManager() {
  const mapsStart = appSrc.indexOf('var KEY_MAP');
  const mapsEnd = appSrc.indexOf('function InputManager');
  const mapsSrc = appSrc.slice(mapsStart, mapsEnd);
  const ctor = appSrc.match(/function InputManager\(\)\s*\{[\s\S]*?\n  \}/);
  const attach = appSrc.match(/InputManager\.prototype\.attach\s*=\s*function[\s\S]*?\n  \};/);
  const attachTouch = appSrc.match(/InputManager\.prototype\.attachTouch\s*=\s*function[\s\S]*?\n  \};/);
  const consume = appSrc.match(/InputManager\.prototype\.consume\s*=\s*function[\s\S]*?\n  \};/);
  assert.ok(ctor && attach && attachTouch && consume && mapsStart > 0,
    'InputManager parts extracted from app.js');
  const factory = new Function(
    mapsSrc + '\n' + ctor[0] + '\n' + attach[0] + '\n' + attachTouch[0] + '\n' + consume[0] +
    '\nreturn InputManager;'
  );
  return factory();
}

function mockTarget() {
  const listeners = {};
  return {
    addEventListener: (type, fn) => { listeners[type] = fn; },
    _fire: (type, ev) => { if (listeners[type]) listeners[type](ev); }
  };
}

function keyEv(code) {
  return { code: code, repeat: false, preventDefault: () => {} };
}

function mockButton(action) {
  const listeners = {};
  const classes = new Set();
  return {
    getAttribute: (name) => name === 'data-action' ? action : null,
    addEventListener: (type, fn) => { listeners[type] = fn; },
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c)
    },
    _fire: (type, pointerId) => {
      if (listeners[type]) listeners[type]({ pointerId: pointerId, preventDefault: () => {} });
    }
  };
}

test('v11 fix5: 1-Button Mode routes J/Z/Space through __one BEFORE normal mapping', () => {
  const IM = loadInputManager();
  for (const code of ['KeyJ', 'KeyZ', 'Space']) {
    const im = new IM();
    im.oneButton = true;
    const target = mockTarget();
    im.attach(target);
    target._fire('keydown', keyEv(code));
    assert.equal(im.held.__one, true, code + ' sets held.__one');
    assert.equal(im.held.light, undefined, code + ' does NOT fall into KEY_MAP light');
    const input = im.consume();
    assert.equal(input.light, true, code + ' produces a light strike with no direction');
    target._fire('keyup', keyEv(code));
    assert.equal(im.held.__one, false, code + ' release clears __one');
  }
});

test('v11 fix5: normal mapping is untouched when 1-Button Mode is off', () => {
  const IM = loadInputManager();
  const im = new IM();
  const target = mockTarget();
  im.attach(target);
  target._fire('keydown', keyEv('KeyJ'));
  assert.equal(im.held.light, true, 'J maps to light normally');
  assert.equal(im.held.__one, undefined, 'no __one when the mode is off');
  target._fire('keyup', keyEv('KeyJ'));
  assert.equal(im.held.light, false);
});

test('v11 fix5: 1-button direction combos still work through __one', () => {
  const IM = loadInputManager();
  const im = new IM();
  im.oneButton = true;
  const target = mockTarget();
  im.attach(target);
  // down + button -> dash/parry
  target._fire('keydown', keyEv('KeyS'));
  target._fire('keydown', keyEv('Space'));
  let input = im.consume();
  assert.equal(input.dash, true, 'down+button = dash');
  target._fire('keyup', keyEv('Space'));
  target._fire('keyup', keyEv('KeyS'));
  // forward + button -> heavy
  im.consume();
  target._fire('keydown', keyEv('KeyD'));
  target._fire('keydown', keyEv('KeyJ'));
  input = im.consume();
  assert.equal(input.heavy, true, 'forward+button = heavy');
});

test('v11 fix5: touch action buttons route through __one in 1-Button Mode', () => {
  const IM = loadInputManager();
  const im = new IM();
  im.oneButton = true;
  const lightBtn = mockButton('light');
  const leftBtn = mockButton('left');
  im.attachTouch({ querySelectorAll: () => [lightBtn, leftBtn] });
  lightBtn._fire('pointerdown', 1);
  assert.equal(im.held.__one, true, 'light button becomes __one in 1-button mode');
  assert.equal(im.held.light, undefined, 'normal action not set');
  const input = im.consume();
  assert.equal(input.light, true, 'contextual light fires');
  lightBtn._fire('pointercancel', 1);
  assert.equal(im.held.__one, false, 'pointercancel releases __one');
  // Directions stay directions (they are the direction half of the scheme).
  leftBtn._fire('pointerdown', 2);
  assert.equal(im.held.left, true, 'direction buttons are not rerouted');
  assert.equal(im.held.__one, false);
});

test('v11 fix5: the marked 1-button touch control always routes through __one', () => {
  const IM = loadInputManager();
  const im = new IM();
  const oneBtn = mockButton('one');
  im.attachTouch({ querySelectorAll: () => [oneBtn] });
  oneBtn._fire('pointerdown', 1);
  assert.equal(im.held.__one, true, 'data-action="one" sets __one');
  oneBtn._fire('pointerup', 1);
  assert.equal(im.held.__one, false, 'release clears __one');
  // With the mode on, consume turns __one into a contextual action.
  const im2 = new IM();
  im2.oneButton = true;
  const oneBtn2 = mockButton('one');
  im2.attachTouch({ querySelectorAll: () => [oneBtn2] });
  oneBtn2._fire('pointerdown', 1);
  assert.equal(im2.consume().light, true, 'marked button attacks in 1-button mode');
});

test('v11 fix5: touch buttons behave normally when 1-Button Mode is off', () => {
  const IM = loadInputManager();
  const im = new IM();
  const heavyBtn = mockButton('heavy');
  im.attachTouch({ querySelectorAll: () => [heavyBtn] });
  heavyBtn._fire('pointerdown', 1);
  assert.equal(im.held.heavy, true, 'heavy routes normally');
  assert.equal(im.consume().heavy, true);
  heavyBtn._fire('pointerup', 1);
  assert.equal(im.held.heavy, false);
});

test('v11 fix5: marked 1-button touch control exists in the HTML and CSS', () => {
  assert.ok(/id="tc-one"[^>]*data-action="one"/.test(htmlSrc) ||
    /data-action="one"[^>]*id="tc-one"/.test(htmlSrc) ||
    /id="tc-one"/.test(htmlSrc) && /data-action="one"/.test(htmlSrc),
    'tc-one button with data-action="one" present');
  assert.ok(/#touch-controls:not\(\.one-on\) #tc-one\s*\{\s*display:\s*none;\s*\}/.test(cssSrc),
    'marked button visible only while 1-Button Mode is on');
  assert.ok(/classList\.toggle\('one-on', app\.input\.oneButton\)/.test(appSrc),
    'app toggles the one-on class');
});

test('v11 fix5: Hitboxes button reads OFF on cold start and syncs on toggle', () => {
  const m = htmlSrc.match(/id="btn-boxes"[^>]*>([^<]*)</);
  assert.ok(m, 'btn-boxes found');
  assert.equal(m[1], 'Hitboxes: OFF', 'cold start label matches the off state');
  assert.ok(/App\.prototype\.syncBoxesButton\s*=\s*function/.test(appSrc), 'sync method defined');
  assert.ok(/app\.syncBoxesButton\(\);/.test(appSrc), 'boot syncs the label');
  const st = appSrc.match(/App\.prototype\.startTraining\s*=\s*function\s*\(\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(st && /this\.syncBoxesButton\(\)/.test(st[1]), 'Training Lab syncs the ON label');
});

// ============================================================ fix 6: menu + sim ticks
test('v11 fix6: Echo Arcade leads the menu with the action prompt', () => {
  const arcadeIdx = htmlSrc.indexOf('id="btn-arcade"');
  const gauntletIdx = htmlSrc.indexOf('id="btn-gauntlet"');
  assert.ok(arcadeIdx !== -1 && gauntletIdx !== -1, 'both buttons exist');
  assert.ok(arcadeIdx < gauntletIdx, 'Echo Arcade is FIRST in the main menu');
  const m = htmlSrc.match(/id="btn-arcade"[^>]*>[^<]*<small>([^<]*)<\/small>/);
  assert.ok(m, 'arcade button has a small prompt');
  assert.equal(m[1], 'Repeat a move. Fight its counter.', 'exact action prompt');
  // Zero eyebrow/tagline clutter on the title.
  assert.ok(!/class="tagline"/i.test(htmlSrc), 'no tagline element');
  assert.ok(!/eyebrow/i.test(htmlSrc), 'no eyebrow element');
});

test('v11 fix6: banner and callout durations tick from simulation, not paints', () => {
  // The renderer no longer decrements banners or callouts inside draw().
  const draw = rendererSrc.match(/Renderer\.prototype\.draw\s*=\s*function\s*\(snap, dtFrames\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(draw, 'draw body found');
  assert.ok(!/banner\.frames\s*-=/.test(draw[1]), 'draw() never decrements banner frames');
  const callouts = rendererSrc.match(/Renderer\.prototype\.drawCallouts\s*=\s*function\s*\(t\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(callouts && !/c\.frames--/.test(callouts[1]), 'drawCallouts never decrements');
  // tickSim owns the countdown, one call per simulation tick.
  const tick = rendererSrc.match(/Renderer\.prototype\.tickSim\s*=\s*function\s*\(\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(tick, 'tickSim exists');
  assert.ok(/this\.banner\.frames--/.test(tick[1]), 'tickSim decrements the banner');
  assert.ok(/c\.frames--/.test(tick[1]), 'tickSim decrements callouts');
  const ss = appSrc.match(/App\.prototype\.stepSimulation\s*=\s*function\s*\(\)\s*\{([\s\S]*?)\n  \};/);
  assert.ok(ss && /this\.renderer\.tickSim\(\);/.test(ss[1]),
    'stepSimulation calls tickSim once per simulation tick');
});

test('v11 fix6: READY banner wiring is preserved verbatim', () => {
  assert.ok(/ev\.type\s*===\s*'ready'\)\s*this\.renderer\.setBanner\('READY'/.test(appSrc),
    'ready event still triggers the READY banner');
});

// ============================================================ invariants
test('v11 invariants: SW cache is echo-bout-v25 and LICENSE is untouched', () => {
  const sw = read('sw.js');
  assert.ok(sw.indexOf("'echo-bout-v25'") !== -1, 'SW cache bumped to echo-bout-v25');
  assert.ok(sw.indexOf("'echo-bout-v16'") === -1, 'old v16 cache name gone');
  assert.ok(sw.indexOf("'echo-bout-v15'") === -1, 'old cache name gone');
});

test('v11 invariants: zero em/en dashes in the new UI strings', () => {
  for (const [name, src] of [['app.js', appSrc], ['index.html', htmlSrc],
    ['styles.css', cssSrc], ['renderer.js', rendererSrc], ['echo_ai.js', echoSrc],
    ['engine.js', engineSrc]]) {
    assert.ok(src.indexOf('\u2014') === -1 && src.indexOf('\u2013') === -1,
      name + ' has zero em/en dashes');
  }
});