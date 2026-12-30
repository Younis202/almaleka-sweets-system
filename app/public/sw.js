/* الملكة service worker: network-only on purpose — authenticated shop data
   must never be cached. Exists so the app is installable (fullscreen PWA).
   Activate purges every cache a previous worker/browser may hold, so a
   stale bundle can never survive an update (Younis, 2026-12-31). */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  const keys = await caches.keys();
  await Promise.all(keys.map((k) => caches.delete(k)));
  await self.clients.claim();
})()));
self.addEventListener("fetch", (e) => { e.respondWith(fetch(e.request, { cache: "no-store" })); });
