/* الملكة service worker: network-only on purpose — authenticated shop data
   must never be cached. Exists so the app is installable (fullscreen PWA). */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => { e.respondWith(fetch(e.request)); });
