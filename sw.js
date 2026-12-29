const CACHE_PREFIX = "exambridge-cache-";
const CACHE_NAME = CACHE_PREFIX + "v25";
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
  const cachePromise = caches.open(CACHE_NAME);
  // Stale-while-revalidate: start the background refresh synchronously so
  // event.waitUntil is always called during event dispatch, never inside an
  // async .then() callback where real browsers throw InvalidStateError.
  const refresh = fetch(event.request).then(function networkResponse(response) {
    if (response && response.ok) {
      const copy = response.clone();
      return cachePromise.then(function store(cache) {
        return cache.put(event.request, copy);
      }).then(function donePut() {
        return response;
      });
    }
    return response;
  });
  event.waitUntil(refresh.then(function ignoreFresh() {
    return undefined;
  }, function keepStale() {
    return undefined;
  }));
  event.respondWith(
    cachePromise.then(function ownCache(cache) {
      // Only ever read from ExamBridge's own cache, never another app's cache on this origin.
      // ignoreSearch lets one cached copy serve any query-string variant of the same URL.
      return cache.match(event.request, { ignoreSearch: true }).then(function cachedMatch(cached) {
        if (cached) {
          return cached;
        }
        return refresh.catch(function offlineFallback() {
          if (event.request.mode === "navigate") {
            return cache.match("index.html");
          }
          return Response.error();
        });
      });
    })
  );
});
