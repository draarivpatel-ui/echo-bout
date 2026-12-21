#!/usr/bin/env node
'use strict';
/* Echo Bout — npm run check
 * 1) Syntax-checks every JS file (node --check)
 * 2) Static hygiene: zero external URLs in runtime files, .nojekyll present
 *    and empty, required files present, index.html references are local.
 * Exit code 0 = all good, 1 = problems found.
 */
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const JS_FILES = [
  'src/engine.js', 'src/echo_ai.js', 'src/renderer.js', 'src/app.js', 'sw.js',
  'scripts/check.js', 'scripts/smoke.js',
  'tests/engine.test.js', 'tests/echo.test.js', 'tests/hygiene.test.js'
];
const RUNTIME_FILES = [
  'index.html', 'styles.css', 'manifest.webmanifest', 'sw.js',
  'src/engine.js', 'src/echo_ai.js', 'src/renderer.js', 'src/app.js'
];
const REQUIRED = RUNTIME_FILES.concat(['README.md', 'package.json', '.nojekyll']);

let failures = 0;
function ok(name, cond, detail) {
  if (cond) {
    console.log('  PASS ' + name);
  } else {
    failures++;
    console.log('  FAIL ' + name + (detail ? ' — ' + detail : ''));
  }
}

console.log('== Syntax check ==');
for (const f of JS_FILES) {
  const p = path.join(ROOT, f);
  if (!fs.existsSync(p)) { ok('exists ' + f, false); continue; }
  try {
    execFileSync(process.execPath, ['--check', p], { stdio: 'pipe' });
    ok('syntax ' + f, true);
  } catch (e) {
    ok('syntax ' + f, false, String(e.stderr || e.message).split('\n').slice(0, 3).join(' '));
  }
}

console.log('== Hygiene ==');
for (const f of REQUIRED) {
  ok('exists ' + f, fs.existsSync(path.join(ROOT, f)));
}
const nojekyll = path.join(ROOT, '.nojekyll');
ok('.nojekyll is 0 bytes', fs.existsSync(nojekyll) && fs.statSync(nojekyll).size === 0);

for (const f of RUNTIME_FILES) {
  const p = path.join(ROOT, f);
  if (!fs.existsSync(p)) continue;
  const src = fs.readFileSync(p, 'utf8').replace(/data:[^"')\s]*/g, 'DATA_URI');
  ok('no external URL in ' + f, !/https?:\/\//i.test(src) && !/["'(]\/\/[a-z0-9-]+\.[a-z]{2,}\//i.test(src));
}

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const refs = [...html.matchAll(/(?:src|href)\s*=\s*"([^"]+)"/gi)].map((m) => m[1]);
ok('index.html refs are local', refs.every((r) => r.startsWith('data:') || (!/^[a-z]+:/i.test(r) && !r.startsWith('//'))),
  refs.filter((r) => !r.startsWith('data:') && (/^[a-z]+:/i.test(r) || r.startsWith('//'))).join(', '));

for (const f of ['src/engine.js', 'src/echo_ai.js']) {
  const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
  ok('DOM-free ' + f, !/\bdocument\b|\bwindow\b|requestAnimationFrame|getContext/.test(src));
}

console.log(failures === 0 ? '\nCHECK OK' : '\nCHECK FAILED (' + failures + ' problems)');
process.exit(failures === 0 ? 0 : 1);
