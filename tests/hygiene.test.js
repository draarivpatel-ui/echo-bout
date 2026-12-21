'use strict';
/* Hygiene tests: zero external URLs, zero DOM in simulation modules,
 * required files present, .nojekyll, local-only script tags.
 * Run with: node --test tests/ */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const RUNTIME_FILES = [
  'index.html',
  'styles.css',
  'manifest.webmanifest',
  'sw.js',
  'src/engine.js',
  'src/echo_ai.js',
  'src/renderer.js',
  'src/app.js'
];

function read(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }

// Strip inline data: URIs (they are embedded, not external fetches).
function stripDataUris(src) { return src.replace(/data:[^"')\s]*/g, 'DATA_URI'); }

test('all required runtime files exist', () => {
  for (const f of RUNTIME_FILES) {
    assert.ok(fs.existsSync(path.join(ROOT, f)), f + ' exists');
  }
  assert.ok(fs.existsSync(path.join(ROOT, 'README.md')), 'README.md exists');
  assert.ok(fs.existsSync(path.join(ROOT, 'package.json')), 'package.json exists');
});

test('.nojekyll exists and is exactly 0 bytes', () => {
  const p = path.join(ROOT, '.nojekyll');
  assert.ok(fs.existsSync(p));
  assert.equal(fs.statSync(p).size, 0);
});

test('zero external URLs in runtime files (http/https/protocol-relative)', () => {
  for (const f of RUNTIME_FILES) {
    const src = stripDataUris(read(f));
    assert.ok(!/https?:\/\//i.test(src), f + ' contains no http(s) URL');
    assert.ok(!/["'(]\/\/[a-z0-9-]+\.[a-z]{2,}\//i.test(src), f + ' contains no protocol-relative URL');
    assert.ok(!/@import\s/i.test(src), f + ' contains no CSS @import');
  }
});

test('index.html loads only local scripts and styles', () => {
  const html = read('index.html');
  const refs = [...html.matchAll(/(?:src|href)\s*=\s*"([^"]+)"/gi)].map((m) => m[1]);
  assert.ok(refs.length >= 5, 'found script/link refs: ' + refs.join(', '));
  for (const ref of refs) {
    assert.ok(
      ref.startsWith('data:') || !/^[a-z]+:/i.test(ref) && !ref.startsWith('//'),
      'local ref: ' + ref
    );
  }
});

test('simulation modules are DOM-free (engine.js, echo_ai.js)', () => {
  for (const f of ['src/engine.js', 'src/echo_ai.js']) {
    const src = read(f);
    assert.ok(!/\bdocument\b/.test(src), f + ' never references document');
    assert.ok(!/\bwindow\b/.test(src), f + ' never references window');
    assert.ok(!/requestAnimationFrame|canvas|getContext|localStorage|navigator\./.test(src),
      f + ' has no browser API usage');
  }
});

test('simulation modules export through UMD for browser + Node', () => {
  const engine = read('src/engine.js');
  assert.ok(/module\.exports/.test(engine), 'engine supports CommonJS');
  assert.ok(/global\.EchoEngine/.test(engine), 'engine supports browser global');
  const echo = read('src/echo_ai.js');
  assert.ok(/module\.exports/.test(echo) && /global\.EchoAI/.test(echo));
});

test('no CDN fonts or external stylesheets', () => {
  const css = read('styles.css');
  assert.ok(!/font-face/i.test(css), 'no @font-face');
  assert.ok(!/url\(/i.test(css), 'no url() references in CSS');
  const html = read('index.html');
  assert.ok(!/fonts\.googleapis|fonts\.gstatic|cdn\./i.test(html));
});

test('service worker caches only relative paths', () => {
  const sw = read('sw.js');
  const assets = [...sw.matchAll(/'\.\/([^']*)'/g)].map((m) => m[1]);
  assert.ok(assets.length >= 6, 'precache list present');
  for (const a of assets) {
    assert.ok(!/^[a-z]+:/i.test(a) && !a.startsWith('//'), 'relative asset: ' + a);
  }
});

test('README contains AI-assistance disclosure and jam attribution', () => {
  const readme = read('README.md');
  assert.ok(/AI-assist/i.test(readme), 'AI disclosure present');
  assert.ok(/Forbidden Finds Jam/i.test(readme), 'jam named');
  assert.ok(/Mistral/i.test(readme), 'tool disclosed');
});

test('package.json wires npm test and npm run check', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.scripts.test, 'node --test tests/');
  assert.ok(pkg.scripts.check, 'check script present');
  assert.ok(!pkg.dependencies || Object.keys(pkg.dependencies).length === 0, 'zero dependencies');
});
