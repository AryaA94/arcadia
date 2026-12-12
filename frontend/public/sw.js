/*
 * Noise Floor service worker. Deliberately small:
 *  - the built, hashed files under /assets are cached after first use (they never change);
 *  - page loads go to the network first, and fall back to an offline page when there is none;
 *  - the API, game files and everything else are never cached, so scores and games are always live.
 */
const VERSION = "nf-v1";
const SHELL = ["/offline.html", "/icon-192.png", "/favicon.svg"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return; // never touch the API or game frames

  if (url.pathname.startsWith("/assets/")) {
    e.respondWith(
      caches.open(VERSION).then(async (c) => {
        const hit = await c.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) c.put(req, res.clone());
        return res;
      }),
    );
    return;
  }

  // Only top-level page loads (not the sandboxed game iframes) get the offline fallback.
  if (req.mode === "navigate" && req.destination === "document") {
    e.respondWith(fetch(req).catch(() => caches.match("/offline.html")));
  }
});
