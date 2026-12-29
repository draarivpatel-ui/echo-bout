/*
 * Echo Bout: sw.js
 * Offline cache for http/https deployments (GitHub Pages subpath safe:
 * all paths are relative). On file:// the app simply skips registration.
 *
 * Strategy (v13.3, P2-2 fix): NETWORK-FIRST with cache fallback. Every GET
 * tries the network first so returning players and judges always receive the
 * freshest build, and each 200 response updates the cache so offline play
 * stays current. When the network fails, the cache serves the request;
 * page navigations fall back to the cached HTML shell.
 */
'use strict';

var CACHE = 'echo-bout-v19';
var ASSETS = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './src/engine.js',
  './src/echo_ai.js',
  './src/audio.js',
  './src/renderer.js',
  './src/app.js'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) {
      return cache.addAll(ASSETS);
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        // Only prune our own echo-bout-* caches; never touch other apps' caches.
        if (k.indexOf('echo-bout-') === 0 && k !== CACHE) return caches.delete(k);
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (event) {
  if (event.request.method !== 'GET') return;
  var cachePut = null;
  // Network-first: fresh network responses win whenever the network is
  // reachable, and every ok (200) response is written back into the cache.
  var responsePromise = fetch(event.request).then(function (resp) {
    if (resp && resp.ok) {
      var copy = resp.clone();
      cachePut = caches.open(CACHE).then(function (cache) {
        return cache.put(event.request, copy);
      });
    }
    return resp;
  }).catch(function () {
    // Network failed: serve from the cache. Page navigations fall back to the
    // cached HTML shell ONLY; non-navigation misses (scripts, styles, images)
    // get a network error so callers see the real failure instead of an HTML
    // MIME-type mismatch.
    return caches.open(CACHE).then(function (cache) {
      return cache.match(event.request, { ignoreSearch: true });
    }).then(function (hit) {
      if (hit) return hit;
      if (event.request.mode === 'navigate') {
        return caches.open(CACHE).then(function (cache) {
          return cache.match('./index.html');
        });
      }
      return Response.error();
    });
  });
  // event.waitUntil() is called SYNCHRONOUSLY during fetch dispatch (not inside
  // a .then callback), chaining the runtime cache write so the worker stays
  // alive until the put finishes even after respondWith resolves.
  event.waitUntil(responsePromise.then(function () { return cachePut; }));
  event.respondWith(responsePromise);
});
