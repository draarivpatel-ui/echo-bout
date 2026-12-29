'use strict';
/*
 * v16: Post-match Adaptation Breakdown copy reorder.
 *
 * Problem: when the Echo read the player (ECHO READ! fired) but no counter
 * connected (strict mode, zero linked habits), the Match Complete overlay
 * led with "Top exploited move: none linked -> no Echo counter connected
 * this match" on line 1. Judges skimming the card saw a negative first and
 * missed the genuine adaptation evidence on line 2.
 *
 * Fix: when strict mode has echoReads > 0 but zero linked counters, lines 1
 * and 2 swap. The ECHO READ! count leads and the softened "none connected"
 * note follows. All other cases (linked counter, zero reads, legacy mode)
 * keep their original line order and copy.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const EchoAI = require(path.join(ROOT, 'src', 'echo_ai.js'));

function read(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }

// A profile with a strong Dash-Jab habit (same shape v10/v11 tests use).
function dashJabProfile() {
  return {
    totalFrames: 600, attackCount: 30, attackCadence: 1.5,
    lightRatio: 0.5, heavyRatio: 0.2, throwRatio: 0.05, specialRatio: 0.02,
    jumpRatio: 0.02, blockRatio: 0.05, dashRatio: 0.2,
    favoriteRange: 70, rangeBuckets: { close: 20, mid: 8, far: 2 },
    dashJabRatio: 0.40, jumpInRatio: 0.05, punishableRatio: 0.1, aggression: 0.7
  };
}

test('v16: strict + reads>0 + no linked swaps lines 1 and 2', () => {
  const p = dashJabProfile();
  const r = EchoAI.adaptationBreakdown(
    { echoReads: 4 }, p, [p], { 1: 0, 2: 2 }, 2, []
  );
  assert.ok(r.lines[0].indexOf('ECHO READ! triggered 4 times') === 0,
    'line 1 leads with read count: ' + r.lines[0]);
  assert.ok(r.lines[1].indexOf('none connected') !== -1,
    'line 2 carries the softened none-connected note: ' + r.lines[1]);
  assert.ok(r.lines[0].indexOf('none linked') === -1,
    'old negative copy absent from line 1');
  assert.ok(r.lines[1].indexOf('none linked') === -1,
    'old negative copy absent from line 2');
});

test('v16: strict + reads>0 + no linked still returns 4 lines and null drill', () => {
  const p = dashJabProfile();
  const r = EchoAI.adaptationBreakdown(
    { echoReads: 4 }, p, [p], { 1: 0, 2: 2 }, 2, []
  );
  assert.equal(r.lines.length, 4, 'exactly 4 lines');
  assert.equal(r.drill, null, 'no drill without a linked counter');
  assert.ok(r.lines[2].indexOf('Adaptation shift: ') === 0,
    'line 3 is the adaptation shift: ' + r.lines[2]);
  assert.ok(r.lines[3].indexOf('no counter linked') !== -1,
    'line 4 is the honest drill note: ' + r.lines[3]);
});

test('v16: strict + reads=0 + no linked keeps original line order', () => {
  const p = dashJabProfile();
  const r = EchoAI.adaptationBreakdown(
    { echoReads: 0 }, p, [p], { 1: 0, 2: 2 }, 2, []
  );
  assert.ok(r.lines[0].indexOf('none linked') !== -1,
    'line 1 keeps original none-linked copy: ' + r.lines[0]);
  assert.ok(r.lines[1].indexOf('ECHO READ! triggered 0 times') !== -1,
    'line 2 keeps read count: ' + r.lines[1]);
});

test('v16: strict + linked counter keeps original line order', () => {
  const p = dashJabProfile();
  const r = EchoAI.adaptationBreakdown(
    { echoReads: 4 }, p, [p], { 1: 0, 2: 2 }, 2, ['Dash-Jab']
  );
  assert.ok(r.lines[0].indexOf('Top exploited move: Dash-Jab') === 0,
    'line 1 leads with exploited move: ' + r.lines[0]);
  assert.ok(r.lines[1].indexOf('ECHO READ! triggered 4 times') !== -1,
    'line 2 keeps read count: ' + r.lines[1]);
  assert.ok(r.drill && r.drill.habit === 'Dash-Jab',
    'drill offered for the linked habit');
});

test('v16: legacy mode (no linkedHabits arg) is untouched', () => {
  const p = dashJabProfile();
  const r = EchoAI.adaptationBreakdown(
    { echoReads: 4 }, p, [p], { 1: 0, 2: 2 }, 2
  );
  assert.ok(r.lines[0].indexOf('Top exploited move: Dash-Jab') === 0,
    'legacy line 1 leads with profile estimate: ' + r.lines[0]);
  assert.ok(r.lines[1].indexOf('ECHO READ! triggered 4 times') !== -1,
    'legacy line 2 keeps read count: ' + r.lines[1]);
  assert.ok(r.drill && r.drill.habit === 'Dash-Jab',
    'legacy drill estimate preserved');
});

test('v16: singular read count pluralizes correctly on the swapped line 1', () => {
  const p = dashJabProfile();
  const one = EchoAI.adaptationBreakdown(
    { echoReads: 1 }, p, [p], { 1: 0, 2: 2 }, 2, []
  );
  assert.ok(one.lines[0].indexOf('triggered 1 time this match') !== -1,
    'singular: ' + one.lines[0]);
  assert.ok(one.lines[0].indexOf('1 times') === -1, 'no bad plural');
  const two = EchoAI.adaptationBreakdown(
    { echoReads: 2 }, p, [p], { 1: 0, 2: 2 }, 2, []
  );
  assert.ok(two.lines[0].indexOf('triggered 2 times') !== -1,
    'plural: ' + two.lines[0]);
});

test('v16: swapped lines have no em/en dashes', () => {
  const p = dashJabProfile();
  const r = EchoAI.adaptationBreakdown(
    { echoReads: 4 }, p, [p], { 1: 0, 2: 2 }, 2, []
  );
  for (const line of r.lines) {
    assert.ok(!line.includes('\u2014'), 'no em dash: ' + line);
    assert.ok(!line.includes('\u2013'), 'no en dash: ' + line);
  }
});

test('v16: SW cache is echo-bout-v25 and v22/v23 are gone', () => {
  const sw = read('sw.js');
  assert.ok(sw.indexOf("'echo-bout-v25'") !== -1, 'cache is echo-bout-v25');
  assert.ok(sw.indexOf("'echo-bout-v22'") === -1, 'old v22 cache name gone');
  assert.ok(sw.indexOf("'echo-bout-v23'") === -1, 'old v23 cache name gone');
});

test('v16: echo_ai.js documents the v16 swap in the adaptationBreakdown comment', () => {
  const src = read('src/echo_ai.js');
  assert.ok(/v16: when strict mode has reads > 0 but zero linked counters/.test(src),
    'function comment documents the v16 swap');
  assert.ok(/v16: when the Echo read the player but no counter connected/.test(src),
    'inline comment explains the reorder');
});
