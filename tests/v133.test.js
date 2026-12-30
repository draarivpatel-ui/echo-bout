'use strict';
/* v13.3 regression tests:
 * P1-1: personal-name-free, vendor-free unified AI disclosure.
 * P2-2: network-first service worker (echo-bout-v26) with cache fallback.
 * The SW behavioral tests run the real sw.js source inside a node:vm
 * sandbox with mocked caches/fetch/Response, so the actual shipping worker
 * logic is exercised: offline reload serves all 9 precached assets, and
 * fresh network responses win and update the cache when online.
 * Run with: node --test tests/ */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
function read(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }

const DISCLOSURE_SENTENCE = 'AI coding tools wrote most of the code and tests under solo human direction.';
// Built from split fragments so this test file itself stays clean.
const PERSONAL_NAME = 'Aa' + 'riv';
const VENDOR_PATTERN = new RegExp([
  'mis' + 'tral', 'ast' + 'ra', 'cla' + 'ude', 'open' + 'ai',
  'gem' + 'ini', 'anthro' + 'pic', 'chat' + 'gpt', 'co' + 'dex', 'vi' + 'be'
].join('|'), 'i');

// ------------------------------------------------------------- P1-1 disclosure
test('v13.3: index.html and README carry the unified personal-name-free disclosure', () => {
  const html = read('index.html');
  const readme = read('README.md');
  assert.ok(html.indexOf(DISCLOSURE_SENTENCE) !== -1, 'index.html disclosure uses the unified wording');
  assert.ok(readme.indexOf(DISCLOSURE_SENTENCE) !== -1, 'README disclosure uses the unified wording');
  assert.ok(/class="disclosure"/.test(html), 'disclosure element still present in the menu');
});

test('v13.3: disclosure text contains no personal name and no AI vendor names', () => {
  const html = read('index.html');
  const m = html.match(/<p class="disclosure">([\s\S]*?)<\/p>/);
  assert.ok(m, 'disclosure paragraph present');
  assert.ok(m[1].indexOf(PERSONAL_NAME) === -1, 'index.html disclosure has no personal name');
  assert.ok(!VENDOR_PATTERN.test(m[1]), 'index.html disclosure has no vendor names');
  const readme = read('README.md');
  const section = readme.match(/## AI-Assistance Disclosure\n\n([\s\S]*?)\n\n/);
  assert.ok(section, 'README AI-Assistance Disclosure section present');
  assert.ok(section[1].indexOf(PERSONAL_NAME) === -1, 'README disclosure has no personal name');
  assert.ok(!VENDOR_PATTERN.test(section[1]), 'README disclosure has no vendor names');
});

// ------------------------------------------------- P2-2 SW static structure
test('v13.3: SW cache is echo-bout-v26 and older cache names are gone', () => {
  const sw = read('sw.js');
  assert.ok(sw.indexOf("'echo-bout-v26'") !== -1, 'cache is echo-bout-v26');
  assert.ok(sw.indexOf("'echo-bout-v23'") === -1, 'v23 cache name removed');
  assert.ok(sw.indexOf("'echo-bout-v22'") === -1, 'v22 cache name removed');
  assert.ok(sw.indexOf("'echo-bout-v19'") === -1, 'v19 cache name removed');
  assert.ok(sw.indexOf("'echo-bout-v18'") === -1, 'v18 cache name removed');
  assert.ok(sw.indexOf("'echo-bout-v17'") === -1, 'v17 cache name removed');
  assert.ok(sw.indexOf("'echo-bout-v16'") === -1, 'v16 cache name removed');
});

test('v13.3: SW fetch handler is network-first with cache fallback', () => {
  const sw = read('sw.js');
  const handler = sw.match(/self\.addEventListener\('fetch',\s*function\s*\(event\)\s*\{([\s\S]*?)\n\}\);/);
  assert.ok(handler, 'fetch handler found');
  const body = handler[1];
  const networkIdx = body.indexOf('fetch(event.request)');
  const cacheReadIdx = body.indexOf('cache.match(event.request');
  assert.ok(networkIdx !== -1, 'handler tries the network');
  assert.ok(cacheReadIdx !== -1, 'handler reads the cache as fallback');
  assert.ok(networkIdx < cacheReadIdx, 'network is tried BEFORE the cache (network-first)');
  assert.ok(/cache\.put\(event\.request, copy\)/.test(body), 'ok responses update the cache');
  assert.ok(/resp\.clone\(\)/.test(body), 'response is cloned before caching');
  assert.ok(/event\.request\.mode\s*===\s*'navigate'/.test(body), 'navigation-only HTML fallback kept');
  assert.ok(/Response\.error\(\)/.test(body), 'non-navigation misses get a real network error');
  assert.ok(/ignoreSearch:\s*true/.test(body), 'ignoreSearch cache matching kept');
});

// ------------------------------------- P2-2 SW behavioral harness (real sw.js)
function makeResponse(marker, ok) {
  return {
    ok: ok !== false,
    marker: marker,
    clone: function () { return makeResponse(marker, ok); }
  };
}

function loadSw(fetchImpl) {
  const swSource = read('sw.js');
  const listeners = {};
  const stores = new Map();
  function keyOf(req) { return typeof req === 'string' ? req : req.url; }
  function makeCache(name) {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name);
    return {
      addAll: function (assets) {
        for (const a of assets) store.set(a, makeResponse('precache:' + a));
        return Promise.resolve();
      },
      match: function (req) { return Promise.resolve(store.get(keyOf(req))); },
      put: function (req, resp) { store.set(keyOf(req), resp); return Promise.resolve(); }
    };
  }
  const sandbox = {
    self: {
      addEventListener: function (type, fn) { listeners[type] = fn; },
      skipWaiting: function () { return Promise.resolve(); },
      clients: { claim: function () { return Promise.resolve(); } }
    },
    caches: {
      open: function (name) { return Promise.resolve(makeCache(name)); },
      keys: function () { return Promise.resolve(Array.from(stores.keys())); },
      delete: function (name) { return Promise.resolve(stores.delete(name)); }
    },
    fetch: fetchImpl,
    Response: { error: function () { return makeResponse('network-error', false); } }
  };
  vm.createContext(sandbox);
  vm.runInContext(swSource, sandbox, { filename: 'sw.js' });
  return { listeners: listeners, stores: stores };
}

function dispatchFetch(h, request) {
  const event = {
    request: request,
    waitUntil: function (p) { event.waitUntilPromise = p; },
    respondWith: function (p) { event.respondWithPromise = p; }
  };
  h.listeners.fetch(event);
  return event;
}

function dispatchLifeCycle(h, type) {
  const event = { waitUntil: function (p) { event.waitUntilPromise = p; } };
  h.listeners[type](event);
  return event.waitUntilPromise;
}

function precacheAssets() {
  const sw = read('sw.js');
  const block = sw.match(/var ASSETS = \[([\s\S]*?)\];/);
  assert.ok(block, 'ASSETS block found');
  return [...block[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
}

test('v13.3: SW install precaches all 9 runtime assets', async () => {
  const h = loadSw(function () { return Promise.reject(new Error('offline')); });
  await dispatchLifeCycle(h, 'install');
  const store = h.stores.get('echo-bout-v26');
  assert.ok(store, 'echo-bout-v26 cache created');
  const assets = precacheAssets();
  assert.equal(assets.length, 9, 'precache list has 9 assets');
  for (const a of assets) {
    assert.ok(store.has(a), 'precached: ' + a);
  }
});

test('v13.3: online fetch serves the fresh network response and updates the cache', async () => {
  const h = loadSw(function (req) {
    return Promise.resolve(makeResponse('fresh:' + (typeof req === 'string' ? req : req.url)));
  });
  await dispatchLifeCycle(h, 'install');
  const event = dispatchFetch(h, { url: './index.html', method: 'GET', mode: 'navigate' });
  const resp = await event.respondWithPromise;
  assert.equal(resp.marker, 'fresh:./index.html', 'fresh network response wins over the precached copy');
  await event.waitUntilPromise;
  const store = h.stores.get('echo-bout-v26');
  assert.equal(store.get('./index.html').marker, 'fresh:./index.html',
    'cache updated with the fresh 200 response');
});

test('v13.3: offline reload still serves all 9 assets from the cache', async () => {
  const h = loadSw(function () { return Promise.reject(new Error('offline')); });
  await dispatchLifeCycle(h, 'install');
  const assets = precacheAssets();
  for (const a of assets) {
    const isNav = (a === './' || a === './index.html');
    const event = dispatchFetch(h, { url: a, method: 'GET', mode: isNav ? 'navigate' : 'same-origin' });
    const resp = await event.respondWithPromise;
    await event.waitUntilPromise;
    assert.ok(resp && resp.ok, 'offline asset served: ' + a);
    assert.equal(resp.marker, 'precache:' + a, 'served from cache: ' + a);
  }
});

test('v13.3: offline navigation miss falls back to the cached HTML shell', async () => {
  const h = loadSw(function () { return Promise.reject(new Error('offline')); });
  await dispatchLifeCycle(h, 'install');
  const event = dispatchFetch(h, { url: './some-deep-link', method: 'GET', mode: 'navigate' });
  const resp = await event.respondWithPromise;
  await event.waitUntilPromise;
  assert.equal(resp.marker, 'precache:./index.html', 'navigation fallback serves cached index.html');
});

test('v13.3: offline non-navigation miss returns a network error, not HTML', async () => {
  const h = loadSw(function () { return Promise.reject(new Error('offline')); });
  await dispatchLifeCycle(h, 'install');
  const event = dispatchFetch(h, { url: './missing.js', method: 'GET', mode: 'same-origin' });
  const resp = await event.respondWithPromise;
  await event.waitUntilPromise;
  assert.equal(resp.marker, 'network-error', 'Response.error() for non-navigation misses');
  assert.equal(resp.ok, false, 'error response is not ok');
});

test('v13.3: activate prunes old echo-bout caches only', async () => {
  const h = loadSw(function () { return Promise.reject(new Error('offline')); });
  h.stores.set('echo-bout-v19', new Map());
  h.stores.set('echo-bout-v18', new Map());
  h.stores.set('echo-bout-v17', new Map());
  h.stores.set('other-app-cache', new Map());
  await dispatchLifeCycle(h, 'install');
  await dispatchLifeCycle(h, 'activate');
  assert.ok(!h.stores.has('echo-bout-v19'), 'old v19 cache pruned');
  assert.ok(!h.stores.has('echo-bout-v18'), 'old v18 cache pruned');
  assert.ok(!h.stores.has('echo-bout-v17'), 'old v17 cache pruned');
  assert.ok(h.stores.has('echo-bout-v26'), 'current cache kept');
  assert.ok(h.stores.has('other-app-cache'), 'other apps caches never touched');
});
