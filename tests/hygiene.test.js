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
  'src/audio.js',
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
  assert.ok(fs.existsSync(path.join(ROOT, 'LICENSE')), 'LICENSE exists');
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
});

test('zero em dashes (U+2014) and en dashes (U+2013) anywhere in the repo', () => {
  function walkDir(dir, out) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walkDir(full, out);
      else out.push(full);
    }
    return out;
  }
  const files = walkDir(ROOT, []);
  for (const fp of files) {
    let content;
    try { content = fs.readFileSync(fp, 'utf8'); } catch (e) { continue; }
    const rel = path.relative(ROOT, fp);
    assert.ok(!content.includes('\u2014'), rel + ' contains no em dash (U+2014)');
    assert.ok(!content.includes('\u2013'), rel + ' contains no en dash (U+2013)');
  }
});

test('no inline onclick handlers in index.html', () => {
  const html = read('index.html');
  assert.ok(!/onclick\s*=/i.test(html), 'index.html has no inline onclick');
});

test('no tagline element under h1/h2 titles', () => {
  const html = read('index.html');
  assert.ok(!/class="tagline"/i.test(html), 'no .tagline element in HTML');
  const css = read('styles.css');
  assert.ok(!/\.tagline/i.test(css), 'no .tagline rule in CSS');
});

test('package.json wires npm test and npm run check', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.scripts.test, 'node --test tests/');
  assert.ok(pkg.scripts.check, 'check script present');
  assert.ok(!pkg.dependencies || Object.keys(pkg.dependencies).length === 0, 'zero dependencies');
});

test('README per-file test counts match the actual test files (docs never drift)', () => {
  const readme = read('README.md');
  const line = readme.match(/Test breakdown:([^\n]+)/);
  assert.ok(line, 'README has a Test breakdown line');
  // Parse the claimed per-file counts: `tests/name.test.js` 12, ...
  const claimed = {};
  const claimRe = /(tests\/[a-z0-9]+\.test\.js)`?\s+(\d+)/g;
  let cm;
  while ((cm = claimRe.exec(line[1])) !== null) claimed[cm[1]] = Number(cm[2]);
  // Count actual top-level tests per file (lines opening with the test call).
  const files = fs.readdirSync(path.join(ROOT, 'tests'))
    .filter((f) => f.endsWith('.test.js'))
    .sort();
  assert.ok(files.length > 0, 'test files found');
  let totalActual = 0;
  for (const f of files) {
    const rel = 'tests/' + f;
    const src = read(rel);
    const actual = (src.match(/^test\(/gm) || []).length;
    assert.ok(claimed[rel] != null, rel + ' has a claimed count in README');
    assert.equal(claimed[rel], actual, rel + ': README says ' + claimed[rel] + ' but file has ' + actual);
    totalActual += actual;
  }
  // Every claimed file must exist (no stale entries for deleted files).
  for (const rel of Object.keys(claimed)) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), 'claimed file exists: ' + rel);
  }
  const totalMatch = line[1].match(/\((\d+)\s+total\)/);
  assert.ok(totalMatch, 'README states the total count');
  assert.equal(Number(totalMatch[1]), totalActual,
    'README total ' + totalMatch[1] + ' matches actual ' + totalActual);
});

test('origin date and jam wording are honest (Made in December 2026, not built for Forbidden Finds)', () => {
  const html = read('index.html');
  const readme = read('README.md');
  for (const [name, text] of [['index.html', html], ['README.md', readme]]) {
    assert.ok(text.includes('Made in December 2026.'), name + ' states Made in December 2026.');
    assert.ok(!/Built for Forbidden Finds/i.test(text), name + ' does not claim Built for Forbidden Finds');
    assert.ok(!/Created for Forbidden Finds/i.test(text), name + ' does not claim Created for Forbidden Finds');
    assert.ok(!/written for this jam/i.test(text), name + ' does not claim written for this jam');
  }
  assert.ok(html.includes('All game code is original.'), 'index.html states All game code is original.');
  assert.ok(readme.includes('All game code is original.'), 'README.md states All game code is original.');
});
