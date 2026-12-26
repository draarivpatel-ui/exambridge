const CACHE_PREFIX = "exambridge-cache-";
const CACHE_NAME = CACHE_PREFIX + "v10";
const CACHE_ASSETS = [
  "./",
  "index.html",
  "styles.css",
  "manifest.webmanifest",
  "src/exambridge_engine.js",
  "src/presets.js",
  "src/app.js",
  "assets/icon-192.png",
  "assets/icon-512.png"
];

self.addEventListener("install", function onInstall(event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function cacheAssets(cache) {
      return cache.addAll(CACHE_ASSETS);
    }).then(function skip() {
      return self.skipWaiting();
    })
  );
});

self.addEventListener("activate", function onActivate(event) {
  event.waitUntil(
    caches.keys().then(function removeOld(keys) {
      return Promise.all(keys.map(function removeKey(key) {
        // Only retire this app's own older caches; never touch other caches on the origin.
        if (key.indexOf(CACHE_PREFIX) === 0 && key !== CACHE_NAME) {
          return caches.delete(key);
        }
        return Promise.resolve(false);
      }));
    }).then(function claim() {
      return self.clients.claim();
    })
  );
});

self.addEventListener("fetch", function onFetch(event) {
  if (event.request.method !== "GET") {
    return;
  }
  event.respondWith(
    caches.open(CACHE_NAME).then(function ownCache(cache) {
      // Only ever read from ExamBridge's own cache, never another app's cache on this origin.
      // ignoreSearch lets one cached copy serve any query-string variant of the same URL.
      return cache.match(event.request, { ignoreSearch: true });
    }).then(function cachedMatch(cached) {
      if (cached) {
        return cached;
      }
      return fetch(event.request).then(function networkResponse(response) {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then(function store(cache) {
            cache.put(event.request, copy);
          });
        }
        return response;
      }).catch(function offlineFallback() {
        if (event.request.mode === "navigate") {
          return caches.open(CACHE_NAME).then(function ownFallback(cache) {
            return cache.match("index.html");
          });
        }
        return Response.error();
      });
    })
  );
});
