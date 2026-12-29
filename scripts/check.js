#!/usr/bin/env node
'use strict';
/* Echo Bout: npm run check
 * 1) Syntax-checks every JS file (node --check)
 * 2) Static hygiene: zero external URLs in runtime files, .nojekyll present
 *    and empty, required files present, index.html references are local.
 * 3) Zero em/en dashes (U+2013/U+2014) anywhere in the repo.
 * Exit code 0 = all good, 1 = problems found.
 */
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const JS_FILES = [
  'src/engine.js', 'src/echo_ai.js', 'src/audio.js', 'src/renderer.js', 'src/app.js', 'sw.js',
  'scripts/check.js', 'scripts/smoke.js',
  'tests/engine.test.js', 'tests/echo.test.js', 'tests/hygiene.test.js', 'tests/app.test.js',
  'tests/a11y.test.js', 'tests/v6.test.js', 'tests/v7.test.js', 'tests/v8.test.js', 'tests/v9.test.js',
  'tests/v10.test.js', 'tests/v11.test.js', 'tests/v12.test.js', 'tests/v121.test.js', 'tests/v13.test.js',
  'tests/v131.test.js', 'tests/v133.test.js', 'tests/v134.test.js',
  'tests/v14.test.js', 'tests/v15.test.js', 'tests/v16.test.js', 'tests/v17.test.js', 'tests/judge.test.js'
];
const RUNTIME_FILES = [
  'index.html', 'styles.css', 'manifest.webmanifest', 'sw.js',
  'src/engine.js', 'src/echo_ai.js', 'src/audio.js', 'src/renderer.js', 'src/app.js'
];
const REQUIRED = RUNTIME_FILES.concat(['README.md', 'package.json', '.nojekyll', 'LICENSE']);

let failures = 0;
function ok(name, cond, detail) {
  if (cond) {
    console.log('  PASS ' + name);
  } else {
    failures++;
    console.log('  FAIL ' + name + (detail ? ': ' + detail : ''));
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

console.log('== Dash hygiene (zero U+2013/U+2014) ==');
function walkDir(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkDir(full, out);
    else out.push(full);
  }
  return out;
}
const allFiles = walkDir(ROOT, []);
let dashFound = false;
for (const fp of allFiles) {
  let content;
  try { content = fs.readFileSync(fp, 'utf8'); } catch (e) { continue; }
  const rel = path.relative(ROOT, fp);
  const lines = content.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].includes('\u2014') || lines[i].includes('\u2013')) {
      ok('no dash in ' + rel + ':' + (i + 1), false, 'found em/en dash');
      dashFound = true;
    }
  }
}
ok('zero em/en dashes repo-wide', !dashFound);

console.log(failures === 0 ? '\nCHECK OK' : '\nCHECK FAILED (' + failures + ' problems)');
process.exit(failures === 0 ? 0 : 1);
