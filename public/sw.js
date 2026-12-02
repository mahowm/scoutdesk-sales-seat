/* ScoutDesk install worker. Navigations and app data stay on the network. */
importScripts("/pwa-policy.js");

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(SCOUTDESK_CACHE).then(function (cache) {
      return cache.addAll([
        "/icons/icon-192.png",
        "/icons/icon-512.png",
        "/icons/icon-maskable-512.png",
        "/apple-touch-icon.png",
      ]);
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (key) {
        return key.indexOf("scoutdesk-static-") === 0 && key !== SCOUTDESK_CACHE;
      }).map(function (key) {
        return caches.delete(key);
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener("fetch", function (event) {
  var request = event.request;
  if (!requestShouldBeCached(request.url, request.mode, self.location.origin, request.method)) return;
  event.respondWith(
    caches.open(SCOUTDESK_CACHE).then(function (cache) {
      return cache.match(request).then(function (hit) {
        if (hit) return hit;
        return fetch(request).then(function (response) {
          if (response && response.ok) cache.put(request, response.clone());
          return response;
        });
      });
    })
  );
});
