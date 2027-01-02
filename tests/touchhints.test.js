'use strict';

var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('node:fs');
var path = require('node:path');

var ROOT = path.join(__dirname, '..');
var appSrc = fs.readFileSync(path.join(ROOT, 'src/app.js'), 'utf8');
var htmlSrc = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

test('touch_hints: app.js defines isTouchMode, getActiveRound1Hints, and touchRound1Hints', function () {
  assert.ok(appSrc.includes('App.prototype.isTouchMode'), 'isTouchMode method present');
  assert.ok(appSrc.includes('App.prototype.getActiveRound1Hints'), 'getActiveRound1Hints method present');
  assert.ok(appSrc.includes('this.touchRound1Hints'), 'touchRound1Hints array present');
  assert.ok(appSrc.includes("matchMedia('(pointer: coarse)')"), 'pointer: coarse check present');
  assert.ok(appSrc.includes('self.touchUsed = true'), 'touchUsed flag set on touch button press');
});

test('touch_hints: touchRound1Hints names actual touch buttons (Arrows, L, H, D, T, S)', function () {
  assert.ok(appSrc.includes('Arrows move · L=light · H=heavy · D=dash/parry · T=throw · S=surge'));
  assert.ok(appSrc.includes('Hold BACK arrow to guard. Hold DOWN arrow to crouch-block lows.'));
  assert.ok(appSrc.includes('Tap T (Throw) to beat guards. Tap T again within 6 frames to tech their throw.'));
  assert.ok(appSrc.includes('Tap D (Dash) through an attack to parry it.'));
  assert.ok(appSrc.includes('Build Echo Meter by fighting. At 50% tap S to unleash Echo Surge.'));
});

test('touch_hints: keyboard round1Hints preserved unchanged', function () {
  assert.ok(appSrc.includes('A / D move   ·   J light   ·   K heavy   ·   E throw up close'));
  assert.ok(appSrc.includes('Hold BACK to guard. Hold DOWN to crouch-block lows.'));
  assert.ok(appSrc.includes('Press THROW (E) to beat guards. Press THROW again within 6 frames to tech their throw.'));
  assert.ok(appSrc.includes('DASH (L) through an attack to parry it.'));
  assert.ok(appSrc.includes('Build Echo Meter by fighting. At 50% press Q to unleash Echo Surge.'));
});

test('touch_hints: onTouchUse dynamically switches active keyboard hint to touch hint', function () {
  assert.ok(appSrc.includes('this.input.onTouchUse = function ()'));
  assert.ok(appSrc.includes('var touchList = selfApp.getActiveRound1Hints()'));
  assert.ok(appSrc.includes('selfApp.renderer.controlHintText = selfApp.currentHint'));
});

test('touch_hints: index.html menu and pause Controls tables use on-screen button names in Touch column', function () {
  assert.ok(htmlSrc.includes('<th>Action</th><th>Keyboard</th><th>Touch</th><th>Gamepad</th>'));
  assert.ok(htmlSrc.includes('<th>Action</th><th>Keyboard</th><th>Touch</th>'));
  assert.ok(htmlSrc.includes('<td>Pause button (top)</td>'));
  assert.ok(htmlSrc.includes('<td>Replay button (top)</td>'));
  assert.ok(htmlSrc.includes('<td>Sound button (top)</td>'));
  assert.ok(htmlSrc.includes('<td>Menu button (top)</td>'));
  assert.ok(!htmlSrc.includes('HUD Pause'));
  assert.ok(!htmlSrc.includes('HUD Mute'));
});

test('touch_hints: 1-Button Mode on touch has its own hints naming button 1 without L/H/D/T/S', function () {
  assert.ok(appSrc.includes('this.touchOneButtonHints = ['));
  assert.ok(appSrc.includes('Arrows move · 1=light · forward+1=heavy · down+1=dash/parry'));
  assert.ok(appSrc.includes('return (this.input && this.input.oneButton) ? this.touchOneButtonHints : this.touchRound1Hints;'));
});

test('touch_hints: Training Lab and Slow-Mo Replay banners adapt for touch mode', function () {
  assert.ok(appSrc.includes("this.isTouchMode() ? 'Hitboxes ON, tap Replay for slow-mo' : 'Hitboxes ON, R = slow-mo replay'"));
  assert.ok(appSrc.includes("this.isTouchMode() ? '0.25x, tap Replay to exit' : '0.25x, any key to exit'"));
});
