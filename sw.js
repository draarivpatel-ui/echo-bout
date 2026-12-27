/*
 * Echo Bout: sw.js
 * Offline cache for http/https deployments (GitHub Pages subpath safe:
 * all paths are relative). On file:// the app simply skips registration.
 */
'use strict';

var CACHE = 'echo-bout-v12';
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
  var responsePromise = caches.open(CACHE).then(function (cache) {
    return cache.match(event.request, { ignoreSearch: true });
  }).then(function (hit) {
    return hit || fetch(event.request).then(function (resp) {
      if (resp && resp.ok) {
        var copy = resp.clone();
        cachePut = caches.open(CACHE).then(function (cache) {
          return cache.put(event.request, copy);
        });
      }
      return resp;
    }).catch(function () {
      // Serve the cached HTML shell ONLY for page navigations. Non-navigation
      // misses (scripts, styles, images) get a network error so callers see
      // the real failure instead of an HTML MIME-type mismatch.
      if (event.request.mode === 'navigate') {
        return caches.open(CACHE).then(function (cache) {
          return cache.match('./index.html');
        });
      }
      return Response.error();
    });
  });
  // P2-1 fix: event.waitUntil() is called SYNCHRONOUSLY during fetch dispatch
  // (not inside a .then callback), chaining the runtime cache write so the
  // worker stays alive until the put finishes even after respondWith resolves.
  event.waitUntil(responsePromise.then(function () { return cachePut; }));
  event.respondWith(responsePromise);
});
